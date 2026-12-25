// bao:http1. Reads HTTP/1 messages, for both sides of node:http (RFC 9112). It is strict, as
// smuggling lives from readers that disagree: lines end with CR LF, a length is given once and in
// one way. `lenient` lets through what `insecureHTTPParser` stands for.
//
// The interface is the one that programs know from Node: `execute(bytes)` answers how many bytes
// it took, or an error with `code`, `reason` and `bytesParsed`; what it finds goes to the
// functions under the numbers below.
const ON = { begin: 0, headers: 1, head: 2, body: 3, complete: 4, execute: 5, timeout: 6 };
const METHODS = ['DELETE', 'GET', 'HEAD', 'POST', 'PUT', 'CONNECT', 'OPTIONS', 'TRACE', 'COPY', 'LOCK', 'MKCOL', 'MOVE', 'PROPFIND', 'PROPPATCH', 'SEARCH', 'UNLOCK', 'BIND', 'REBIND', 'UNBIND', 'ACL', 'REPORT', 'MKACTIVITY', 'CHECKOUT', 'MERGE', 'M-SEARCH', 'NOTIFY', 'SUBSCRIBE', 'UNSUBSCRIBE', 'PATCH', 'PURGE', 'MKCALENDAR', 'LINK', 'UNLINK', 'SOURCE', 'QUERY'];
const NUMBER = new Map(METHODS.map((name, i) => [name, i]));
const TOKEN = /^[!#$%&'*+\-.^_`|~\dA-Za-z]+$/;
const EXTENSIONS_UP_TO = 16384; // bytes of the extensions of a chunk
const PIECE_UP_TO = 65536; // of a body that came in chunks
const WORDS = [...METHODS, 'DESCRIBE', 'ANNOUNCE', 'SETUP', 'PLAY', 'PAUSE', 'TEARDOWN', 'GET_PARAMETER', 'SET_PARAMETER', 'REDIRECT', 'RECORD', 'FLUSH']; // with RTSP's, which only count for where a word goes wrong
const CR = 13, LF = 10;
const EMPTY = Buffer.alloc(0);
// All header lines at once, when nothing is wrong with them: which is nearly always.
const GOOD = /^(?:\r\n[!#$%&'*+\-.^_`|~\dA-Za-z]+:[\t\x20-\x7e\x80-\xff]*)*$/;

class ParseError extends Error {
  constructor(code, reason) {
    super(`Parse Error: ${reason}`);
    this.code = code;
    this.reason = reason;
  }
}
const wrong = (code, reason) => new ParseError(code, reason);

class HTTPParser {
  static REQUEST = 1;
  static RESPONSE = 2;
  static kOnMessageBegin = ON.begin;
  static kOnHeaders = ON.headers;
  static kOnHeadersComplete = ON.head;
  static kOnBody = ON.body;
  static kOnMessageComplete = ON.complete;
  static kOnExecute = ON.execute;
  static kOnTimeout = ON.timeout;
  static kLenientNone = 0;
  static kLenientHeaders = 1;
  static kLenientChunkedLength = 2;
  static kLenientKeepAlive = 4;
  static kLenientAll = 255;

  #kind = 0; #limit = 16384; #lenient = false;
  #state = 'start'; #held = EMPTY; #left = 0; #extensions = 0; #size = 0;
  #current; #paused = false; #failed; #body = []; #turn = 0;
  constructor(kind, resource, limit, lenient) { if (kind) this.initialize(kind, resource, limit, lenient); }
  initialize(kind, resource, limit, lenient = 0) {
    this.#turn++;
    this.#kind = kind;
    this.#limit = limit || globalThis.__bao_internal.http1Limit || 16384;
    this.#lenient = !!lenient;
    this.#state = 'start';
    this.#held = EMPTY;
    this.#left = this.#extensions = this.#size = 0;
    this.#current = this.#failed = undefined;
    this.#body = [];
    this.#paused = false;
  }
  // Whether a message has begun and is not over.
  get busy() { return this.#state !== 'start' || this.#held.length > 0; }
  get inHead() { return this.#state === 'head' || (this.#state === 'start' && this.#held.length > 0); }
  getCurrentBuffer() { return this.#current; }
  pause() { this.#paused = true; }
  resume() { this.#paused = false; }
  close() {}
  // Whatever is left of the bytes it has is not for it any more.
  free() { this.#turn++; this.#state = 'over'; this.#held = EMPTY; this.#body = []; }
  remove() {}
  consume() {}
  unconsume() {}

  // What came of the body goes on in one piece, however many chunks it had.
  #hand() {
    if (!this.#body.length) return;
    const parts = this.#body;
    this.#body = [];
    if (parts.length === 1) return void this[ON.body]?.(parts[0]);
    const all = Buffer.concat(parts);
    for (let at = 0; at < all.length; at += PIECE_UP_TO) this[ON.body]?.(all.subarray(at, at + PIECE_UP_TO));
  }
  // Bytes that come while it is at work, from a callback, are taken after those before them.
  execute(bytes, from, size) {
    if (this.#busy === this.#turn) {
      if (size !== undefined) bytes = bytes.subarray(from, from + size);
      this.#later.push(Buffer.from(bytes));
      return bytes.length;
    }
    const outer = this.#busy, turn = this.#busy = this.#turn;
    try {
      let taken = this.#run(bytes, from, size);
      while (this.#later.length && this.#turn === turn) {
        const next = this.#later.shift();
        if (typeof taken !== 'number') { this.#later = []; break; }
        const more = this.#run(next);
        if (typeof more !== 'number') taken = more;
      }
      return taken;
    } finally { this.#busy = outer; if (outer === undefined) this.#later = []; }
  }
  #busy; #later = [];
  #run(bytes, from, size) {
    if (this.#failed) return this.#failed;
    if (!ArrayBuffer.isView(bytes)) throw new TypeError('Argument must be a buffer');
    if (size !== undefined) bytes = bytes.subarray(from, from + size);
    const before = this.#held.length, all = before ? Buffer.concat([this.#held, bytes]) : Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.#held = EMPTY;
    this.#current = all;
    let at = 0;
    const turn = this.#turn; // it may be somebody else's by the end of a callback
    try {
      while (at < all.length && this.#state !== 'over' && this.#turn === turn) {
        const next = this.#step(all, at);
        if (next < 0) { this.#held = at ? Buffer.from(all.subarray(at)) : before ? all : Buffer.from(all); at = all.length; break; }
        at = next;
      }
      if (this.#turn !== turn) return Math.max(0, at - before);
      this.#hand();
    } catch (error) {
      if (!(error instanceof ParseError)) throw error;
      this.#hand();
      error.bytesParsed = Math.max(0, (error.at ?? at) - before);
      delete error.at;
      this.#failed = error;
      return error;
    } finally { this.#current = undefined; }
    return Math.max(0, at - before);
  }
  // No more bytes will come.
  finish() {
    if (this.#failed) return undefined; // it has been told
    if (this.#state === 'close') { this.#complete(); return undefined; }
    if (!this.busy || this.#state === 'over') return undefined;
    const error = wrong('HPE_INVALID_EOF_STATE', 'Invalid EOF state');
    error.bytesParsed = 0;
    return (this.#failed = error);
  }

  // Where the line at `at` ends (its LF), or -1 when it is not all there.
  #line(all, at, code, reason) {
    const end = all.indexOf(LF, at);
    const last = end < 0 ? all.length : end;
    const cr = all.indexOf(CR, at);
    if (cr >= 0 && cr < last - 1) {
      if (!this.#lenient) throw Object.assign(wrong('HPE_LF_EXPECTED', reason ?? 'Missing expected LF after header value'), { at: cr + 1 });
    }
    if (end < 0) return -1;
    if ((end === at || all[end - 1] !== CR) && !this.#lenient) throw Object.assign(wrong(code ?? 'HPE_CR_EXPECTED', 'Missing expected CR after header value'), { at: end });
    return end;
  }
  #text(all, at, end) { return all.latin1Slice(at, end > at && all[end - 1] === CR ? end - 1 : end); }

  // Takes one part of the message at `at`; answers where the next begins, or -1 for "not all there".
  #step(all, at) {
    switch (this.#state) {
      case 'start':
        // Empty lines before a message are nothing.
        while (at < all.length && (all[at] === CR || all[at] === LF)) at++;
        if (at === all.length) return at;
        return this.#head(all, at);
      case 'length': {
        const end = Math.min(all.length, at + this.#left);
        this.#left -= end - at;
        this.#body.push(all.subarray(at, end));
        if (!this.#left) this.#complete();
        return end;
      }
      case 'close':
        this.#body.push(all.subarray(at));
        return all.length;
      case 'size': {
        const end = this.#chunkLine(all, at);
        return end;
      }
      case 'chunk': {
        const end = Math.min(all.length, at + this.#left);
        this.#left -= end - at;
        if (!this.#left) this.#state = 'chunk end';
        this.#body.push(all.subarray(at, end));
        return end;
      }
      case 'chunk end':
        if (all[at] !== CR) {
          if (this.#lenient && all[at] === LF) { this.#state = 'size'; return at + 1; }
          throw Object.assign(wrong('HPE_STRICT', 'Expected LF after chunk data'), { at });
        }
        if (at + 1 === all.length) return -1;
        if (all[at + 1] !== LF) throw Object.assign(wrong('HPE_STRICT', 'Expected LF after chunk data'), { at: at + 1 });
        this.#state = 'size';
        return at + 2;
      case 'trailer': return this.#trailers(all, at);
    }
    return all.length;
  }

  // The start line and all header lines, once they are all there.
  #head(all, at) {
    const first = this.#kind === HTTPParser.REQUEST ? this.#checkMethod(all, at) : this.#checkVersion(all, at);
    // The usual case: the whole head at once, each line as it should be.
    const some = all.latin1Slice(at, Math.min(all.length, at + this.#limit + 4)), size = some.indexOf('\r\n\r\n');
    if (size < 0) {
      if (all.length - at > this.#limit) throw Object.assign(wrong('HPE_HEADER_OVERFLOW', 'Header overflow'), { at: all.length });
      if (!first) return -1;
      return this.#lenient ? this.#lenientHead(all, at) : this.#partial(all, at);
    }
    if (size + 4 > this.#limit) throw Object.assign(wrong('HPE_HEADER_OVERFLOW', 'Header overflow'), { at: all.length });
    return this.#open(some.slice(0, size), all, at, at + size + 4);
  }
  // Some mistakes show before the head is complete, and nobody should wait for the rest then.
  #partial(all, at) {
    for (let from = at, number = 0; from < all.length; number++) {
      const end = this.#line(all, from, number ? undefined : 'HPE_INVALID_VERSION');
      if (end < 0) break;
      const line = this.#text(all, from, end);
      if (number && line) this.#field(line, undefined, from);
      else if (!number) this.#start(line, at);
      from = end + 1;
    }
    return -1;
  }
  #lenientHead(all, at) {
    const found = /\r?\n\r?\n/.exec(all.latin1Slice(at));
    if (!found) return -1;
    return this.#open(all.latin1Slice(at, at + found.index), all, at, at + found.index + found[0].length);
  }
  #checkMethod(all, at) {
    let end = at;
    while (end < all.length && end - at < 12 && all[end] !== 32 && all[end] !== CR && all[end] !== LF) end++;
    const word = all.latin1Slice(at, end);
    if (end === all.length) {
      if (!METHODS.some((name) => name.startsWith(word))) throw this.#noMethod(word, at);
      return false;
    }
    if (!NUMBER.has(word)) throw this.#noMethod(word, at);
    if (all[end] !== 32) throw Object.assign(wrong('HPE_INVALID_METHOD', 'Expected space after method'), { at: end });
    return true;
  }
  #noMethod(word, at) {
    let good = 0;
    while (good < word.length && WORDS.some((name) => name.startsWith(word.slice(0, good + 1)))) good++;
    return Object.assign(wrong('HPE_INVALID_METHOD', 'Invalid method encountered'), { at: at + good });
  }
  #checkVersion(all, at) {
    const start = all.latin1Slice(at, Math.min(all.length, at + 5));
    if (start !== 'HTTP/'.slice(0, start.length)) throw wrong('HPE_INVALID_CONSTANT', 'Expected HTTP/, RTSP/ or ICE/');
    return start.length === 5;
  }
  #start(line, at) {
    if (this.#kind === HTTPParser.REQUEST) {
      const from = line.indexOf(' '), method = line.slice(0, from), to = line.indexOf(' ', from + 1);
      const url = line.slice(from + 1, to < 0 ? undefined : to), version = to < 0 ? '' : line.slice(to + 1);
      if (!url || /[\0-\x20\x7f]/.test(url)) throw Object.assign(wrong('HPE_INVALID_URL', 'Invalid characters in url'), { at });
      if (!version.startsWith('HTTP/')) throw Object.assign(wrong('HPE_INVALID_CONSTANT', 'Expected HTTP/, RTSP/ or ICE/'), { at });
      if (!/^HTTP\/(1\.[01]|0\.9|2\.0)$/.test(version)) throw Object.assign(wrong('HPE_INVALID_VERSION', 'Invalid HTTP version'), { at });
      return { major: version.charCodeAt(5) - 48, minor: version.charCodeAt(7) - 48, method: NUMBER.get(method), url };
    }
    const found = /^HTTP\/(\d)\.(\d) (\d+)(?: (.*))?$/.exec(line);
    if (!found) {
      if (!/^HTTP\/\d\.\d /.test(line)) throw Object.assign(wrong('HPE_INVALID_VERSION', 'Invalid HTTP version'), { at });
      throw Object.assign(wrong('HPE_INVALID_STATUS', 'Invalid status code'), { at });
    }
    if (!/^(1\.[01]|0\.9|2\.0)$/.test(`${found[1]}.${found[2]}`)) throw Object.assign(wrong('HPE_INVALID_VERSION', 'Invalid HTTP version'), { at });
    if (found[3].length !== 3) throw Object.assign(wrong('HPE_INVALID_STATUS', 'Invalid status code'), { at });
    return { major: Number(found[1]), minor: Number(found[2]), status: Number(found[3]), message: found[4] ?? '' };
  }
  // One header line, onto `raw` if there is one.
  #field(line, raw, at) {
    const colon = line.indexOf(':');
    const name = line.slice(0, colon < 0 ? line.length : colon);
    if (line.charCodeAt(0) === 32 || line.charCodeAt(0) === 9) {
      // A line that goes on: long out of use, but answers still have them.
      if (raw?.length && (this.#lenient || this.#kind === HTTPParser.RESPONSE)) { raw[raw.length - 1] = `${raw[raw.length - 1]} ${line.trim()}`.trim(); return; }
      if (!raw && this.#kind === HTTPParser.RESPONSE) return;
      throw Object.assign(wrong(raw && !raw.length ? 'HPE_INVALID_HEADER_TOKEN' : 'HPE_INVALID_HEADER_TOKEN', raw && !raw.length ? 'Unexpected space after start line' : 'Unexpected whitespace after header value'), { at });
    }
    if (colon <= 0 || !TOKEN.test(name)) {
      if (!(this.#lenient && colon > 0 && TOKEN.test(name.trimEnd()))) throw Object.assign(wrong('HPE_INVALID_HEADER_TOKEN', 'Invalid header token'), { at });
    }
    let from = colon + 1, to = line.length;
    while (from < to && (line.charCodeAt(from) === 32 || line.charCodeAt(from) === 9)) from++;
    while (to > from && (line.charCodeAt(to - 1) === 32 || line.charCodeAt(to - 1) === 9)) to--;
    const value = line.slice(from, to);
    if (!this.#lenient && /[\0-\x08\x0a-\x1f\x7f]/.test(value)) throw Object.assign(value.includes('\r') ? wrong('HPE_LF_EXPECTED', 'Missing expected LF after header value') : wrong('HPE_INVALID_HEADER_TOKEN', 'Invalid header value char'), { at });
    raw?.push(name.trimEnd(), value);
  }
  #open(text, all, at, next) {
    const raw = [];
    let start, end = text.indexOf('\r\n');
    if (end < 0) end = text.length;
    if (!this.#lenient && GOOD.test(text.slice(end))) {
      start = this.#start(text.slice(0, end), at);
      while (end < text.length) {
        const from = end + 2, colon = text.indexOf(':', from);
        end = text.indexOf('\r\n', colon);
        if (end < 0) end = text.length;
        raw.push(text.slice(from, colon), text.charCodeAt(colon + 1) === 32 && text.charCodeAt(colon + 2) > 32 && text.charCodeAt(end - 1) > 32 ? text.slice(colon + 2, end) : text.slice(colon + 1, end).replace(/^[\t ]+|[\t ]+$/g, ''));
      }
    } else start = this.#lines(text, raw, at);
    return this.#begin(start, raw, next);
  }
  // Line by line, to say what is wrong and where.
  #lines(text, raw, at) {
    const lines = text.split(this.#lenient ? /\r?\n/ : '\r\n'), start = this.#start(lines[0], at);
    if (!this.#lenient && text.length !== lines.length * 2 - 2 + lines.reduce((sum, line) => sum + line.length, 0)) throw wrong('HPE_CR_EXPECTED', 'Missing expected CR after header value');
    for (let i = 1, from = at + lines[0].length + 2; i < lines.length; from += lines[i].length + 2, i++) {
      if (lines[i].includes('\n')) throw Object.assign(wrong('HPE_CR_EXPECTED', 'Missing expected CR after header value'), { at: from });
      this.#field(lines[i], raw, from);
    }
    return start;
  }
  // More headers than wanted: an answer goes without the rest, but a request may hide what matters there.
  #count(raw) {
    const most = this.maxHeaderPairs;
    if (this.#kind === HTTPParser.REQUEST && typeof most === 'number' && most > 0 && raw.length > most) throw wrong('HPE_HEADER_OVERFLOW', 'Header overflow');
  }
  #begin(start, raw, next) {
    this.#count(raw);
    let length, coding, connection = '', upgrade = false;
    for (let i = 0; i < raw.length; i += 2) {
      const name = raw[i];
      switch (name.length) {
        case 7: if (name.toLowerCase() === 'upgrade') upgrade = true; break;
        case 10: if (name.toLowerCase() === 'connection') connection += `,${raw[i + 1].toLowerCase()}`; break;
        case 14:
          if (name.toLowerCase() !== 'content-length') break;
          if (!/^\d+$/.test(raw[i + 1])) throw Object.assign(wrong('HPE_INVALID_CONTENT_LENGTH', raw[i + 1] ? 'Invalid character in Content-Length' : 'Empty Content-Length'), { at: next - 4 });
          if (length !== undefined) throw Object.assign(wrong('HPE_UNEXPECTED_CONTENT_LENGTH', 'Content-Length already present'), { at: next - 4 });
          length = Number(raw[i + 1]);
          if (!Number.isSafeInteger(length)) throw wrong('HPE_INVALID_CONTENT_LENGTH', 'Content-Length overflow');
          break;
        case 17: if (name.toLowerCase() === 'transfer-encoding') coding = coding === undefined ? raw[i + 1] : `${coding}, ${raw[i + 1]}`; break;
      }
    }
    const words = connection ? connection.split(',').map((word) => word.trim()) : [];
    const chunked = coding !== undefined && /(?:^|,)\s*chunked\s*$/i.test(coding);
    if (coding !== undefined && !this.#lenient) {
      if (length !== undefined) throw Object.assign(wrong(chunked || this.#kind === HTTPParser.REQUEST ? 'HPE_INVALID_TRANSFER_ENCODING' : 'HPE_UNEXPECTED_CONTENT_LENGTH', "Transfer-Encoding can't be present with Content-Length"), { at: next - 4 });
      // `chunked` comes last, and once.
      if (/(?:^|,)\s*chunked\s*,/i.test(coding)) throw Object.assign(wrong('HPE_INVALID_TRANSFER_ENCODING', 'Request has invalid `Transfer-Encoding`'), { at: next - 4 });
    }
    const { major, minor, status } = start, old = major < 1 || (major === 1 && minor === 0);
    const request = this.#kind === HTTPParser.REQUEST;
    let keeps = old ? words.includes('keep-alive') : !words.includes('close');
    const bodiless = !request && (status < 200 || status === 204 || status === 304);
    if (!request && !bodiless && length === undefined && !chunked) keeps = false; // the end of the connection ends it
    upgrade = request ? start.method === NUMBER.get('CONNECT') || (upgrade && words.includes('upgrade')) : status === 101 || (upgrade && words.includes('upgrade') && status === 101);
    this.#extensions = 0;
    this.#state = 'head';
    this[ON.begin]?.();
    const how = this[ON.head]?.(major, minor, raw, start.method, start.url, status, start.message, upgrade, keeps) ?? 0;
    if (this.#state !== 'head') return next; // it was initialized again
    // Nobody can tell where this one ends.
    if (request && coding !== undefined && !chunked && !this.#lenient) throw Object.assign(wrong('HPE_INVALID_TRANSFER_ENCODING', 'Request has invalid `Transfer-Encoding`'), { at: next - 4 });
    // 1: there is no body, whatever the head says (an answer to HEAD). 2: and no HTTP after this.
    if (how === 2 || (upgrade && how !== 1 && how !== 3 && (length === undefined && !chunked))) { this.#state = 'over'; this[ON.complete]?.(); return next; }
    this.after = upgrade && how !== 3 ? 'over' : 'start';
    if (how === 1 || bodiless) { this.#complete(); return next; }
    if (chunked) this.#state = 'size';
    else if (length !== undefined) { if (length) { this.#left = length; this.#state = 'length'; } else this.#complete(); }
    else if (request) this.#complete();
    else this.#state = 'close';
    return next;
  }
  #complete(raw) {
    this.#hand();
    this.#state = this.after ?? 'start';
    this.after = undefined;
    if (raw?.length) this[ON.headers]?.(raw, '');
    this[ON.complete]?.();
  }
  #chunkLine(all, at) {
    let end = at;
    while (end < all.length && ((all[end] >= 48 && all[end] <= 57) || ((all[end] | 32) >= 97 && (all[end] | 32) <= 102))) end++;
    if (end === at) throw Object.assign(wrong('HPE_INVALID_CHUNK_SIZE', 'Invalid character in chunk size'), { at });
    if (end - at > 14) throw Object.assign(wrong('HPE_INVALID_CHUNK_SIZE', 'Chunk size overflow'), { at });
    if (end === all.length) return -1;
    if (this.#lenient) while (all[end] === 32) end++;
    if (all[end] !== CR && all[end] !== 59 && !(this.#lenient && all[end] === LF)) throw Object.assign(wrong('HPE_INVALID_CHUNK_SIZE', 'Invalid character in chunk size'), { at: end });
    const lf = all.indexOf(LF, end), stop = lf < 0 ? all.length : lf;
    if (this.#extensions + stop - end > EXTENSIONS_UP_TO) throw Object.assign(wrong('HPE_CHUNK_EXTENSIONS_OVERFLOW', 'Chunk extensions overflow'), { at: end });
    const cr = all.indexOf(CR, end);
    if (cr >= 0 && cr + 1 < all.length && cr + 1 !== lf && cr < stop) throw Object.assign(wrong('HPE_LF_EXPECTED', 'Expected LF after chunk size'), { at: cr + 1 });
    if (lf < 0) return -1;
    if (all[lf - 1] !== CR && !this.#lenient) throw Object.assign(wrong('HPE_CR_EXPECTED', 'Missing expected CR after chunk extension'), { at: lf });
    if (all[end] === 59) {
      this.#extensions += lf - end;
      if (!this.#lenient && /[\0-\x08\x0a-\x1f\x7f]/.test(this.#text(all, end, lf))) throw Object.assign(wrong('HPE_STRICT', 'Invalid character in chunk extensions'), { at: end });
    }
    this.#extensions = 0;
    this.#left = parseInt(all.latin1Slice(at, end), 16);
    this.#state = this.#left ? 'chunk' : 'trailer';
    return lf + 1;
  }
  #trailers(all, at) {
    const raw = [];
    for (let from = at; ;) {
      if (from - at > this.#limit || (from === at && all.length - at > this.#limit && all.indexOf(LF, at) < 0)) throw wrong('HPE_HEADER_OVERFLOW', 'Header overflow');
      const end = this.#line(all, from);
      if (end < 0) return -1;
      const line = this.#text(all, from, end);
      from = end + 1;
      if (!line) { this.#count(raw); this.#complete(raw); return from; }
      this.#field(line, raw, from);
    }
  }
}

module.exports = { HTTPParser, METHODS, TOKEN };
