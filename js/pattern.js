// URLPattern: each part of a URL against a pattern with :names, *, (regular expressions),
// {groups} and the modifiers ?, + and *.
const PARTS = ['protocol', 'username', 'password', 'hostname', 'port', 'pathname', 'search', 'hash'];
const DEFAULT_PORTS = { __proto__: null, http: '80', https: '443', ws: '80', wss: '443', ftp: '21' };
const escapeRegExp = (text) => text.replace(/[.+*?^${}()[\]|/\\]/g, '\\$&');
const patternFail = (message) => { throw new TypeError(`URLPattern: ${message}`); };
const NAME_START = /[\p{ID_Start}$_]/u, NAME_PART = /[\p{ID_Continue}$\u200c\u200d]/u;

// The tokens: { type, value }, where type is char, name, regexp, open, close, star, modifier or end.
const tokenize = (text, strict = true) => {
  const out = [], chars = [...text];
  for (let i = 0; i < chars.length;) {
    const start = i, c = chars[i++];
    const add = (type, value) => out.push({ type, value, at: chars.slice(0, start).join('').length });
    if (c === '*') add('star', c);
    else if (c === '+' || c === '?') add('modifier', c);
    else if (c === '{') add('open', c);
    else if (c === '}') add('close', c);
    else if (c === '\\') {
      if (i >= chars.length) { if (strict) patternFail('a backslash at the end'); add('char', c); } else add('escaped', chars[i++]);
    } else if (c === ':') {
      let name = '';
      while (i < chars.length && (name ? NAME_PART : NAME_START).test(chars[i])) name += chars[i++];
      if (name) add('name', name);
      else if (strict) patternFail('a colon without a name');
      else add('char', c);
    } else if (c === '(') {
      let depth = 1, body = '';
      while (i < chars.length) {
        const d = chars[i++];
        if (d === '\\') { body += d + (chars[i++] ?? ''); continue; }
        if (d === ')' && --depth === 0) break;
        if (d === '(') { depth++; if (chars[i] !== '?') patternFail('a capturing group inside a regular expression'); }
        body += d;
      }
      if (depth || !body || body.startsWith('?')) {
        if (strict) patternFail('a regular expression that is not valid');
        i = start + 1;
        add('char', c);
      } else add('regexp', body);
    } else add('char', c);
  }
  out.push({ type: 'end', value: '', at: text.length });
  return out;
};

// How literal text of each part is written in a URL.
const encoded = (part, text, protocol) => {
  if (!text) return text;
  const url = (value) => { try { return new URL(value); } catch { return patternFail(`${JSON.stringify(text)} cannot be in the ${part}`); } };
  switch (part) {
    case 'protocol': return url(`${text}://x`).protocol.slice(0, -1);
    case 'username': case 'password': { const u = url('http://x'); u[part] = text; return u[part]; }
    case 'hostname': if (/[\s#%/:<>?@\\^|]/.test(text) && !text.startsWith('[')) patternFail(`${JSON.stringify(text)} cannot be in the hostname`); return /[^\0-\x7f]/.test(text) ? url(`http://${text}`).hostname : text.toLowerCase();
    case 'port': if (!/^\d+$/.test(text) || Number(text) > 65535) patternFail(`${JSON.stringify(text)} is not a port`); return String(Number(text));
    case 'pathname': return protocol === 'opaque' ? text : url(`http://x/-${text}`).pathname.slice(2);
    case 'search': { const u = url('http://x'); u.search = text; return u.search.slice(1); }
    default: { const u = url('http://x'); u.hash = text; return u.hash.slice(1); }
  }
};

const parsePattern = (text, part, { delimiter = '', prefixes = '', ignoreCase = false, protocol } = {}) => {
  const tokens = tokenize(text), pieces = [], names = new Set();
  const segment = delimiter ? `[^${escapeRegExp(delimiter)}]+?` : '.+?';
  let at = 0, literal = '', unnamed = 0;
  const take = (type) => (tokens[at].type === type ? tokens[at++] : undefined);
  const modifier = () => (take('modifier') ?? take('star'))?.value ?? '';
  const flush = () => { if (literal) pieces.push({ text: encoded(part, literal, protocol), modifier: '' }); literal = ''; };
  const add = (prefix, name, regexp, star, suffix, mod) => {
    if (!name && !regexp && !star) {
      if (!mod) { literal += prefix; return; }
      flush();
      if (prefix) pieces.push({ text: encoded(part, prefix, protocol), modifier: mod });
      return;
    }
    flush();
    const source = star ? '.*' : regexp ? regexp.value === '.*' ? '.*' : regexp.value : segment;
    const key = name ? name.value : String(unnamed++);
    if (names.has(key)) patternFail(`the name ${key} is there twice`);
    names.add(key);
    pieces.push({ name: key, source, prefix: encoded(part, prefix, protocol), suffix: encoded(part, suffix, protocol), modifier: mod });
  };
  const plain = () => { let out = ''; for (let t; (t = take('char') ?? take('escaped'));) out += t.value; return out; };
  while (tokens[at].type !== 'end') {
    const char = take('char'), name = take('name'), regexp = take('regexp'), star = !name && !regexp ? take('star') : undefined;
    if (name || regexp || star) {
      let prefix = char?.value ?? '';
      if (prefix && !prefixes.includes(prefix)) { literal += prefix; prefix = ''; }
      add(prefix, name, regexp, star, '', modifier());
      continue;
    }
    const fixed = char ?? take('escaped');
    if (fixed) { literal += fixed.value; continue; }
    if (take('open')) {
      const prefix = plain(), inner = take('name'), pattern = take('regexp'), any = !inner && !pattern ? take('star') : undefined, suffix = plain();
      if (!take('close')) patternFail('a { without its }');
      if (!inner && !pattern && !any) add(prefix + suffix, undefined, undefined, undefined, '', modifier());
      else add(prefix, inner, pattern, any, suffix, modifier());
      continue;
    }
    patternFail(`unexpected ${JSON.stringify(tokens[at].value)} in ${JSON.stringify(text)}`);
  }
  flush();
  let source = '^';
  for (const p of pieces) {
    if (p.name === undefined) { source += p.modifier ? `(?:${escapeRegExp(p.text)})${p.modifier}` : escapeRegExp(p.text); continue; }
    const [before, after] = [escapeRegExp(p.prefix), escapeRegExp(p.suffix)];
    if (!before && !after) source += !p.modifier || p.modifier === '?' ? `(${p.source})${p.modifier}` : `((?:${p.source})${p.modifier})`;
    else if (!p.modifier || p.modifier === '?') source += `(?:${before}(${p.source})${after})${p.modifier}`;
    else source += `(?:${before}((?:${p.source})(?:${after}${before}(?:${p.source}))*)${after})${p.modifier === '*' ? '?' : ''}`;
  }
  let regexp;
  try { regexp = new RegExp(`${source}$`, ignoreCase ? 'vi' : 'v'); } catch (error) { patternFail(error.message); }
  return { text: normalized(pieces, segment, prefixes), regexp, names: [...names], hasRegExp: pieces.some((p) => p.name !== undefined && p.source !== '.*' && p.source !== segment) };
};
const escapePattern = (text) => text.replace(/[+*?:{}()\\]/g, '\\$&');
const normalized = (pieces, segment, prefixes) => pieces.map((p, i) => {
  if (p.name === undefined) return p.modifier ? `{${escapePattern(p.text)}}${p.modifier}` : escapePattern(p.text);
  const custom = !/^\d+$/.test(p.name), next = pieces[i + 1];
  const nextChar = next && (next.name === undefined ? !next.modifier && next.text[0] : next.prefix ? '' : /^\d+$/.test(next.name) ? '0' : '');
  let group = !!p.suffix || (!!p.prefix && (p.prefix.length > 1 || !prefixes.includes(p.prefix)));
  if (!group && custom && p.source === segment && !p.modifier && nextChar) group = NAME_PART.test(nextChar);
  if (!group && !p.prefix && i && pieces[i - 1].name === undefined && !pieces[i - 1].modifier && prefixes.includes(pieces[i - 1].text.at(-1)) && prefixes) group = true;
  let body = escapePattern(p.prefix) + (custom ? `:${p.name}` : '');
  if (p.source === '.*') body += custom || (i && pieces[i - 1].name !== undefined && !p.prefix && !group) ? '(.*)' : '*';
  else if (p.source === segment) body += custom ? '' : `(${segment})`;
  else body += `(${p.source})`;
  body += escapePattern(p.suffix);
  return (group ? `{${body}}` : body) + p.modifier;
}).join('');

// Splits a pattern written as one string into its parts.
const splitPattern = (text) => {
  const tokens = tokenize(text, false), out = {};
  let depth = 0, state = 'start', from = 0, i = 0;
  const char = (value, k = i) => (tokens[k]?.type === 'char' || tokens[k]?.type === 'escaped') && tokens[k].value === value;
  const isSearch = (k = i) => {
    if (char('?', k)) return true;
    if (tokens[k].type !== 'modifier' || tokens[k].value !== '?') return false;
    return !(k && ['name', 'regexp', 'close', 'star'].includes(tokens[k - 1].type)); // otherwise it is a modifier
  };
  const end = (part, next, skip) => { out[part] = text.slice(tokens[from].at, tokens[i].at); state = next; i += skip; from = i; };
  // With a protocol, or only a path, query or fragment?
  let colon = -1;
  for (let k = 0, d = 0; k < tokens.length; k++) {
    if (tokens[k].type === 'open') d++;
    else if (tokens[k].type === 'close') d--;
    else if (!d && char(':', k)) { colon = k; break; }
    else if (!d && (isSearch(k) || char('#', k) || (char('/', k) && k === 0))) break;
  }
  if (colon >= 0) {
    i = colon;
    out.protocol = text.slice(0, tokens[i].at);
    i++;
    const slashes = char('/') && char('/', i + 1);
    if (slashes) i += 2;
    from = i;
    let special = true;
    try { const { regexp } = parsePattern(out.protocol, 'protocol'); special = Object.keys(DEFAULT_PORTS).concat('file').some((name) => regexp.test(name)); } catch { /* reported later */ }
    state = slashes || special ? 'authority' : 'pathname';
    if (state === 'authority') {
      for (let k = i, d = 0; tokens[k].type !== 'end'; k++) {
        if (tokens[k].type === 'open') d++;
        else if (tokens[k].type === 'close') d--;
        else if (!d && (char('/', k) || isSearch(k) || char('#', k))) break;
        else if (!d && char('@', k)) {
          const split = tokens.findIndex((t, n) => n >= from && n < k && char(':', n));
          out.username = text.slice(tokens[from].at, tokens[split < 0 ? k : split].at);
          if (split >= 0) out.password = text.slice(tokens[split + 1].at, tokens[k].at);
          i = from = k + 1;
          break;
        }
      }
      state = 'hostname';
    }
  } else state = isSearch() ? (i = from = 1, 'search') : char('#') ? (i = from = 1, 'hash') : 'pathname';
  let bracket = 0;
  for (; tokens[i].type !== 'end';) {
    if (tokens[i].type === 'open') depth++;
    else if (tokens[i].type === 'close') depth--;
    else if (!depth) {
      if (state === 'hostname') {
        if (char('[')) bracket++; else if (char(']')) bracket--;
        else if (char(':') && !bracket) { end('hostname', 'port', 1); continue; }
      }
      if (state === 'hostname' || state === 'port') {
        if (char('/')) { end(state, 'pathname', 0); continue; }
      }
      if (state !== 'search' && state !== 'hash' && isSearch()) { end(state, 'search', 1); continue; }
      if (state !== 'hash' && char('#')) { end(state, 'hash', 1); continue; }
    }
    i++;
  }
  end(state, 'done', 0);
  if (out.hostname !== undefined && out.port === undefined) out.port = '';
  if (out.protocol !== undefined && out.hostname === undefined) out.hostname = out.port = '';
  // What is left out before a part that is there is empty.
  if (out.protocol !== undefined && out.pathname === undefined && (out.search ?? out.hash) !== undefined) out.pathname = '/';
  if (out.pathname !== undefined && out.search === undefined && out.hash !== undefined) out.search = '';
  return out;
};

class URLPattern {
  #parts = {};
  constructor(input = {}, base, options) {
    if (isObject(base) && options === undefined) [base, options] = [undefined, base];
    let init;
    if (isObject(input)) {
      if (base !== undefined) patternFail('a base goes with a string only');
      init = { ...input };
      base = init.baseURL;
    } else {
      init = splitPattern(String(input));
      if (init.protocol === undefined && base === undefined) patternFail('a pattern that is relative needs a base');
    }
    if (base !== undefined) {
      let url;
      try { url = new URL(base); } catch { patternFail('the base is not a valid URL'); }
      // What comes before the first part that is given is the base's.
      const order = ['protocol', 'hostname', 'port', 'pathname', 'search', 'hash'], given = order.findIndex((part) => init[part] !== undefined);
      const plain = (part) => escapePattern(url[part].replace(part === 'protocol' ? /:$/ : part === 'search' ? /^\?/ : part === 'hash' ? /^#/ : /^$/, ''));
      for (const part of given < 0 ? order.slice(0, 5) : order.slice(0, given)) init[part] = plain(part);
      if (init.pathname !== undefined && given === 3 && !/^(\/|\{\/|\\\/|\*|$)/.test(init.pathname)) init.pathname = plain('pathname').replace(/[^/]*$/, '') + init.pathname;
    }
    const strip = { protocol: /:$/, search: /^\?/, hash: /^#/ };
    for (const part of PARTS) if (init[part] !== undefined) init[part] = String(init[part]).replace(strip[part] ?? /^$/, '');
    if (init.protocol in DEFAULT_PORTS && init.port === DEFAULT_PORTS[init.protocol]) init.port = '';
    const ignoreCase = !!options?.ignoreCase;
    this.#parts.protocol = parsePattern(init.protocol ?? '*', 'protocol');
    const special = [...Object.keys(DEFAULT_PORTS), 'file'].some((name) => this.#parts.protocol.regexp.test(name));
    for (const part of PARTS.slice(1)) {
      this.#parts[part] = parsePattern(init[part] ?? '*', part, part === 'hostname' ? { delimiter: '.' }
        : part === 'pathname' ? (special ? { delimiter: '/', prefixes: '/', ignoreCase } : { ignoreCase, protocol: 'opaque' })
          : part === 'search' || part === 'hash' ? { ignoreCase } : {});
    }
  }
  #match(input, base) {
    let values;
    if (isObject(input)) {
      if (base !== undefined) patternFail('a base goes with a string only');
      let from = {};
      if (input.baseURL !== undefined) { try { from = URLPattern.values(new URL(input.baseURL)); } catch { return null; } }
      const order = ['protocol', 'hostname', 'port', 'pathname', 'search', 'hash'], given = order.findIndex((part) => input[part] !== undefined);
      values = Object.fromEntries(PARTS.map((part) => [part, '']));
      for (const part of given < 0 ? order.slice(0, 5) : order.slice(0, given)) values[part] = from[part] ?? '';
      try {
        for (const part of PARTS) if (input[part] !== undefined) values[part] = encoded(part, String(input[part]).replace({ protocol: /:$/, search: /^\?/, hash: /^#/ }[part] ?? /^$/, ''));
      } catch { return null; }
      if (given === 3 && from.pathname && !values.pathname.startsWith('/')) values.pathname = from.pathname.replace(/[^/]*$/, '') + values.pathname;
      if (values.port === DEFAULT_PORTS[values.protocol]) values.port = '';
      return { values, inputs: [input] };
    }
    const url = input instanceof URL ? input : URL.parse(String(input), base);
    return url && { values: URLPattern.values(url), inputs: base === undefined ? [input] : [input, base] };
  }
  static values(url) {
    return { protocol: url.protocol.slice(0, -1), username: url.username, password: url.password, hostname: url.hostname, port: url.port, pathname: url.pathname, search: url.search.slice(1), hash: url.hash.slice(1) };
  }
  test(input = {}, base) {
    const found = this.#match(input, base);
    return !!found && PARTS.every((part) => this.#parts[part].regexp.test(found.values[part]));
  }
  exec(input = {}, base) {
    const found = this.#match(input, base);
    if (!found) return null;
    const out = { inputs: found.inputs };
    for (const part of PARTS) {
      const { regexp, names } = this.#parts[part], match = regexp.exec(found.values[part]);
      if (!match) return null;
      out[part] = { input: found.values[part], groups: Object.fromEntries(names.map((name, i) => [name, match[i + 1]])) };
    }
    return out;
  }
  get hasRegExpGroups() { return PARTS.some((part) => this.#parts[part].hasRegExp); }
  get [Symbol.toStringTag]() { return 'URLPattern'; }
  static {
    for (const part of PARTS) Object.defineProperty(this.prototype, part, { get() { return this.#parts[part].text; }, enumerable: true, configurable: true });
  }
}

// Messages between two ports. A port whose other end is in another thread keeps this one alive
// while something listens for its messages; one that has both here does not.
class MessageEvent extends Event {
  #init; #ports;
  constructor(type, init) { super(type, init); this.#init = init ?? {}; this.#ports = Object.freeze([...(init?.ports ?? [])]); }
  get data() { return this.#init.data ?? null; }
  get origin() { return this.#init.origin ?? ''; }
  get lastEventId() { return this.#init.lastEventId ?? ''; }
  get source() { return this.#init.source ?? null; }
  get ports() { return this.#ports; }
}
class ErrorEvent extends Event {
  #init;
  constructor(type, init = {}) { super(type, init); this.#init = init; }
  get message() { return this.#init.message ?? ''; }
  get filename() { return this.#init.filename ?? ''; }
  get lineno() { return this.#init.lineno ?? 0; }
  get colno() { return this.#init.colno ?? 0; }
  get error() { return this.#init.error; }
}
// A port is a handle of an end, which has the messages: transferring the port gives the end to a
// new one, and the old one has none from then on. An end that was closed has no `other`; one whose
// other end is in another thread has a number, `remote` (js/workers.js).
let makingPort = null;
const deliver = (end) => {
  if (end.closed || !end.started || !end.queue.length) return;
  end.port.dispatchEvent(trustedEvent(new MessageEvent('message', end.queue.shift())));
};
class MessagePort extends EventTarget {
  #end; #handler = null; #run; #kept = 0; #loose = false; #wrapped = new Map();
  constructor() {
    if (!makingPort) throw new TypeError('Illegal constructor: use a MessageChannel');
    super();
    this.#end = makingPort;
    makingPort.port = this;
    makingPort = null;
  }
  static pair() {
    const [a, b] = [0, 1].map(() => ({ queue: [], started: false, closed: false }));
    a.other = b;
    b.other = a;
    return [a, b].map((end) => { makingPort = end; return new MessagePort(); });
  }
  static of(end) { makingPort = end; return new MessagePort(); }
  static end(port) { return port.#end; }
  static takeEnd(port) { const end = port.#end; port.#end = null; port.#hold(); return end; }
  static hold(port) { port?.#hold(); }
  static usable(port) { return !!port.#end; }
  static move(port) {
    const end = takeEnd(port);
    end.started = false;
    return portOf(end);
  }
  postMessage(message, options) {
    if (!arguments.length) throw new TypeError('MessagePort: a message is needed');
    const transfer = [...(typeof options?.[Symbol.iterator] === 'function' ? options : options?.transfer ?? [])], end = this.#end, other = end?.other;
    if (transfer.includes(this)) throw new DOMException('A port cannot be sent through itself', 'DataCloneError');
    const sent = cloneWith(message, transfer);
    if (end?.remote) { if (!end.closed) __bao_post(end.remote, ...pack(sent)); return; }
    if (!other || other.closed) return;
    other.queue.push(sent);
    if (other.started) setImmediate(() => deliver(other));
  }
  start() {
    const end = this.#end;
    if (!end || end.started) return;
    end.started = true;
    for (const _ of end.queue) setImmediate(() => deliver(end));
  }
  // Both ends hear of it, as in Node. What was sent before still arrives at the other one.
  close() {
    const end = this.#end, other = end?.other;
    if (!end) return;
    this.#end = null;
    end.closed = true;
    this.#hold();
    if (end.remote) { remotes.delete(end.remote); __bao_post(end.remote); }
    setImmediate(() => this.dispatchEvent(trustedEvent(new Event('close'))));
    if (!other) return;
    end.other = other.other = undefined;
    setImmediate(() => other.port.dispatchEvent(trustedEvent(new Event('close'))));
  }
  #hold() {
    const wanted = !!this.#end?.remote && !this.#end.closed && !this.#loose && countListeners(this, 'message') > 0;
    if (wanted === !!this.#kept) return;
    // A timer that is never due.
    if (wanted) __bao_timer(this.#kept = ++lastOperation, 1e12);
    else { __bao_timer_stop(this.#kept); this.#kept = 0; }
  }
  addEventListener(...args) { super.addEventListener(...args); this.#hold(); }
  removeEventListener(...args) { super.removeEventListener(...args); this.#hold(); }
  get onmessage() { return this.#handler; }
  set onmessage(handler) {
    this.#handler = typeof handler === 'function' ? handler : null;
    this.#run ??= (event) => this.#handler.call(this, event);
    if (!this.#handler) return this.removeEventListener('message', this.#run);
    this.addEventListener('message', this.#run);
    this.start();
  }
  ref() { this.#loose = false; this.#hold(); return this; }
  unref() { this.#loose = true; this.#hold(); return this; }
  // As in Node, whose listeners get the data itself.
  #listen(type, listener, options) {
    const wrapper = (event) => listener.call(this, type === 'message' || type === 'messageerror' ? event.data : event);
    this.#wrapped.set(listener, wrapper);
    this.addEventListener(type, wrapper, options);
    if (type === 'message') this.start();
    return this;
  }
  on(type, listener) { return this.#listen(type, listener); }
  once(type, listener) { return this.#listen(type, listener, { once: true }); }
  off(type, listener) { this.removeEventListener(type, this.#wrapped.get(listener) ?? listener); return this; }
  addListener(type, listener) { return this.on(type, listener); }
  removeListener(type, listener) { return this.off(type, listener); }
  listenerCount(type) { return countListeners(this, type); }
  get [Symbol.toStringTag]() { return 'MessagePort'; }
}
for (const type of ['messageerror', 'close']) eventAttribute(MessagePort, type);
const { pair: portPair, usable: portUsable, move: movePort, of: portOf, end: endOf, takeEnd, hold: holdPort } = MessagePort;
for (const name of ['pair', 'usable', 'move', 'of', 'end', 'takeEnd', 'hold']) Reflect.deleteProperty(MessagePort, name);
class MessageChannel {
  constructor() { [this.port1, this.port2] = portPair(); }
}
const channels = new Map();
let heardBroadcast; // what another thread sent to all, by name
class BroadcastChannel extends EventTarget {
  #name; #closed = false; #loose = false; #kept = 0;
  constructor(name) {
    if (!arguments.length) throw new TypeError('BroadcastChannel: a name is needed');
    super();
    this.#name = `${name}`;
    if (!channels.has(this.#name)) channels.set(this.#name, new Set());
    channels.get(this.#name).add(this);
  }
  get name() { return this.#name; }
  postMessage(message) {
    if (!arguments.length) throw new TypeError('BroadcastChannel: a message is needed');
    if (this.#closed) throw new DOMException('The channel is closed', 'InvalidStateError');
    for (const other of channels.get(this.#name)) if (other !== this) other.#hear(structuredClone(message));
    for (const thread of __bao_threads()) __bao_broadcast(thread, this.#name, ...pack(cloneWith(message, [])));
  }
  #hear(data) {
    const origin = globalThis.location?.origin;
    setImmediate(() => { if (!this.#closed) this.dispatchEvent(trustedEvent(new MessageEvent('message', { data, origin }))); });
  }
  static { heardBroadcast = (name, data) => { const all = [...channels.get(name) ?? []]; all.forEach((channel, i) => channel.#hear(i ? structuredClone(data) : data)); }; }
  // As in Node, one that listens keeps the program alive until it is closed.
  #hold() {
    const wanted = !this.#closed && !this.#loose && countListeners(this, 'message') > 0;
    if (wanted === !!this.#kept) return;
    if (wanted) __bao_timer(this.#kept = ++lastOperation, 1e12);
    else { __bao_timer_stop(this.#kept); this.#kept = 0; }
  }
  addEventListener(...args) { super.addEventListener(...args); this.#hold(); }
  removeEventListener(...args) { super.removeEventListener(...args); this.#hold(); }
  ref() { this.#loose = false; this.#hold(); return this; }
  unref() { this.#loose = true; this.#hold(); return this; }
  close() { this.#closed = true; this.#hold(); channels.get(this.#name).delete(this); }
}
for (const type of ['message', 'messageerror']) eventAttribute(BroadcastChannel, type);
expose({ URLPattern, MessageEvent, ErrorEvent, MessagePort, MessageChannel, BroadcastChannel, reportError: (error) => uncaught(error) });
