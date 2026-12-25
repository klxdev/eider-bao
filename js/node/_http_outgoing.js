// node:_http_outgoing. A message that goes out: the answer of a server, the request of a client.
// As in Node it is a Stream with the methods of a Writable, but not one: what is written goes to
// the socket's queue at once, or waits here until there is a socket.
const Stream = require('stream');
const { _checkIsHttpToken: isToken, _checkInvalidHeaderChar: isInvalid, chunkExpression } = require('_http_common');
const { check } = globalThis.__bao_internal;

const make = (code, message, Type = Error) => check.make(Type, code, message);
const validateHeaderName = (name, label) => {
  if (typeof name !== 'string' || !name || !isToken(name)) throw make('ERR_INVALID_HTTP_TOKEN', `${label || 'Header name'} must be a valid HTTP token ["${name}"]`, TypeError);
};
const validateHeaderValue = (name, value, loose) => {
  if (value === undefined) throw make('ERR_HTTP_INVALID_HEADER_VALUE', `Invalid value "${value}" for header "${name}"`, TypeError);
  if (isInvalid(value, loose)) throw make('ERR_INVALID_CHAR', `Invalid character in header content ["${name}"]`, TypeError);
};
const checkValue = (name, value, loose) => { if (Array.isArray(value)) for (const one of value) validateHeaderValue(name, one, loose); else validateHeaderValue(name, value, loose); };
const sent = (what) => make('ERR_HTTP_HEADERS_SENT', `Cannot ${what} headers after they are sent to the client`);

// The time in the Date header, which changes once a second.
let date = '', until = 0;
const dateNow = () => {
  const now = Date.now();
  if (now >= until) { date = new Date(now).toUTCString(); until = now - (now % 1000) + 1000; }
  return date;
};

const kOutHeaders = Symbol('kOutHeaders'), kCorked = Symbol('corked'), kChunks = Symbol('chunks'), kErrored = Symbol('errored'), kUnique = Symbol('uniqueHeaders'), kNeedDrain = Symbol('needDrain');
const nothing = () => {};

function OutgoingMessage(options) {
  Stream.call(this);
  this.outputData = [];
  this.outputSize = 0;
  this.writable = true;
  this.destroyed = false;
  this._last = false;
  this.chunkedEncoding = false;
  this.shouldKeepAlive = true;
  this.maxRequestsOnConnectionReached = false;
  this._defaultKeepAlive = true;
  this.useChunkedEncodingByDefault = true;
  this.sendDate = false;
  this._removedConnection = this._removedContLen = this._removedTE = false;
  this.strictContentLength = false;
  this._bytes = 0; // of the body so far
  this._contentLength = null;
  this._hasBody = true;
  this._trailer = '';
  this[kNeedDrain] = false;
  this.finished = false;
  this._headerSent = false;
  this[kCorked] = 0;
  this._closed = false;
  this.socket = null;
  this._header = null;
  this[kOutHeaders] = null;
  this._keepAliveTimeout = 0;
  this._onPendingData = nothing;
  this[kErrored] = null;
  this._done = false;
  this._loose = false; // whether header values may have control characters
  this[kChunks] = null; // pieces of the body that will be one chunk
  this._chunked = 0; // their bytes
  this._told = false; // whether somebody waits for a write
  this._limit = options?.highWaterMark ?? 65536;
}
Object.setPrototypeOf(OutgoingMessage.prototype, Stream.prototype);
Object.setPrototypeOf(OutgoingMessage, Stream);

// The names whose lines say how the message is sent.
const FRAMING = { connection: 1, 'content-length': 2, 'transfer-encoding': 3, date: 4, expect: 5, trailer: 6, 'keep-alive': 7 };

// One write of a body, on its way to the socket.
const write = (message, chunk, encoding, callback, last) => {
  if (typeof callback !== 'function') callback = nothing;
  if (chunk === null) throw make('ERR_STREAM_NULL_VALUES', 'May not write null values to stream', TypeError);
  if (typeof chunk !== 'string' && !(chunk instanceof Uint8Array)) throw check.invalidType('chunk', ['string', 'Buffer', 'Uint8Array'], chunk);
  let error;
  if (message.finished) error = make('ERR_STREAM_WRITE_AFTER_END', 'write after end');
  else if (message.destroyed) error = make('ERR_STREAM_DESTROYED', 'Cannot call write after a stream was destroyed');
  if (error) {
    if (!message.destroyed) fail(message, error, callback); else process.nextTick(callback, error);
    return false;
  }
  if (encoding && typeof chunk === 'string' && !Buffer.isEncoding(encoding)) throw make('ERR_UNKNOWN_ENCODING', `Unknown encoding: ${encoding}`, TypeError);
  const size = typeof chunk === 'string' ? Buffer.byteLength(chunk, encoding) : chunk.byteLength;
  if (!message._header) {
    if (last) message._contentLength = size;
    message._implicitHeader();
  }
  if (message.strictContentLength && message._contentLength !== null && message._hasBody && !message.chunkedEncoding && !message._removedContLen && (last ? message._bytes + size !== message._contentLength : message._bytes + size > message._contentLength)) throw mismatch(message._bytes + size, message._contentLength);
  message._bytes += size;
  if (!message._hasBody) {
    if (message.rejectNonStandardBodyWrites) throw make('ERR_HTTP_BODY_NOT_ALLOWED', 'Adding content for this request method or response status is not allowed.');
    process.nextTick(callback);
    return true;
  }
  if (!message.chunkedEncoding) {
    const { socket } = message;
    if (!last && socket && !socket.writableCorked) { socket.cork(); process.nextTick(uncork, socket); }
    return message._send(chunk, encoding, callback);
  }
  if (!size && !message[kChunks]) return last ? true : message._send('', 'latin1', callback);
  // What is written in one go is one chunk.
  if (!message[kChunks]) {
    message[kChunks] = [];
    if (!last) process.nextTick(sendCorked, message);
  }
  // As text only if its length is its size: that is what sockets count.
  message[kChunks].push({ chunk: typeof chunk === 'string' && size !== chunk.length ? Buffer.from(chunk, encoding) : chunk, encoding, callback });
  message._chunked += size;
  return message.writableLength < message.writableHighWaterMark;
};
const sendCorked = (message) => { if (!message[kCorked]) sendChunks(message); };
const sendChunks = (message) => {
  const parts = message[kChunks], size = message._chunked;
  if (!parts) return;
  message[kChunks] = null;
  message._chunked = 0;
  const heard = parts.filter(({ callback }) => callback !== nothing);
  const callback = heard.length > 1 ? (error) => { for (const one of heard) one.callback(error); } : heard[0]?.callback;
  const head = `${size.toString(16)}\r\n`;
  if (parts.every(({ chunk, encoding }) => typeof chunk === 'string' && (!encoding || encoding === 'utf8' || encoding === 'utf-8'))) {
    let text = head;
    for (const { chunk } of parts) text += chunk;
    goesAhead(message, message._send(`${text}\r\n`, 'utf8', callback));
    return;
  }
  const { socket } = message;
  socket?.cork();
  message._send(head, 'latin1');
  for (const { chunk, encoding } of parts) message._send(chunk, encoding);
  const goesOn = message._send('\r\n', 'latin1', callback);
  socket?.uncork();
  goesAhead(message, goesOn);
};
// The message was told to wait, but the socket takes more than that.
const goesAhead = (message, goesOn) => {
  if (!goesOn || !message[kNeedDrain] || !message.socket || message.finished) return;
  process.nextTick(() => { if (message[kNeedDrain] && !message.destroyed && !message.finished) { message[kNeedDrain] = false; message.emit('drain'); } });
};
const uncork = (socket) => socket.uncork();
const mismatch = (is, was) => make('ERR_HTTP_CONTENT_LENGTH_MISMATCH', `Response body's content-length of ${is} byte(s) does not match the content-length of ${was} byte(s) set in header`);
const fail = (message, error, callback) => process.nextTick(() => {
  callback?.(error);
  if (typeof message.emit === 'function' && !message.destroyed) message.emit('error', error);
});

const members = {
  _renderHeaders() {
    if (this._header) throw make('ERR_HTTP_HEADERS_SENT', 'Cannot render headers after they are sent to the client');
    const out = {};
    for (const [, [name, value]] of this[kOutHeaders] ?? []) out[name] = value;
    return out;
  },
  cork() { this[kCorked]++; this.socket?.cork(); },
  uncork() {
    this[kCorked]--;
    if (!this[kCorked]) sendChunks(this);
    this.socket?.uncork();
  },
  setTimeout(ms, callback) {
    if (callback) this.on('timeout', callback);
    if (!this.socket) this.once('socket', function (socket) { socket.setTimeout(ms); });
    else this.socket.setTimeout(ms);
    return this;
  },
  destroy(error) {
    if (this.destroyed) return this;
    this.destroyed = true;
    this[kErrored] = error;
    if (this.socket) this.socket.destroy(error);
    else this.once('socket', function (socket) { socket.destroy(error); });
    process.nextTick(() => { if (!this._closed && !this.socket && !this._waits) { this._closed = true; this.emit('close'); } });
    return this;
  },
  // Sends the head before the first piece of the body, together with it when that is text.
  _send(data, encoding, callback, bytes) {
    if (!this._headerSent) {
      this._headerSent = true;
      const header = this._header ?? '';
      if (typeof data === 'string' && (!encoding || encoding === 'utf8' || encoding === 'latin1') && (encoding === 'latin1' || !/[^\0-\x7f]/.test(header))) data = header + data;
      else this._writeRaw(header, 'latin1');
    }
    return this._writeRaw(data, encoding, callback);
  },
  _writeRaw(data, encoding, callback) {
    const { socket } = this;
    if (socket?.destroyed) { if (callback) process.nextTick(callback, socket.errored ?? make('ERR_STREAM_DESTROYED', 'Cannot call write after a stream was destroyed')); return false; }
    if (typeof encoding === 'function') [encoding, callback] = [undefined, encoding];
    if (socket && socket._httpMessage === this && socket.writable) {
      if (this.outputData.length) this._flushOutput(socket);
      return socket.write(data, encoding, callback);
    }
    this.outputData.push({ data, encoding, callback });
    this.outputSize += data.length;
    this._onPendingData(data.length);
    return this.outputSize < this._limit;
  },
  _flushOutput(socket) {
    const waiting = this.outputData;
    if (!waiting.length) return undefined;
    this.outputData = [];
    socket.cork();
    let goesOn;
    for (const { data, encoding, callback } of waiting) goesOn = socket.write(data, encoding, callback);
    socket.uncork();
    this._onPendingData(-this.outputSize);
    this.outputSize = 0;
    return goesOn;
  },
  // Now that there is a socket.
  _flush() {
    const { socket } = this;
    if (!socket?.writable) return;
    const goesOn = this._flushOutput(socket);
    if (this.finished) this._finish();
    else if (goesOn && this[kNeedDrain]) { this[kNeedDrain] = false; this.emit('drain'); }
  },
  _finish() { this.emit('prefinish'); },
  _implicitHeader() { throw make('ERR_METHOD_NOT_IMPLEMENTED', 'The _implicitHeader() method is not implemented'); },

  // Makes the head: `headers` is a Map of ours, an object, or an array, flat or of pairs.
  _storeHeader(first, headers) {
    let text = first, connection = false, length = false, coding = false, dated = false, expect = false, trailer = false;
    const add = (name, value, checks) => {
      if (checks) validateHeaderName(name);
      const known = name.length > 3 && name.length < 18 ? FRAMING[name.toLowerCase()] : undefined;
      if (Array.isArray(value)) {
        // Cookies are one line, whatever the program thinks; others go as they come.
        if ((value.length < 2 || name.toLowerCase() !== 'cookie') && !this[kUnique]?.has(name.toLowerCase())) { for (const one of value) line(name, one, checks, known); return; }
        value = value.join('; ');
      }
      line(name, value, checks, known);
    };
    const line = (name, value, checks, known) => {
      if (checks) validateHeaderValue(name, value, this._loose);
      text += `${name}: ${value}\r\n`;
      if (known === undefined) return;
      if (known === 1) {
        connection = true;
        this._removedConnection = false;
        if (/(?:^|\W)close(?:$|\W)/i.test(value)) this._last = true; else this.shouldKeepAlive = true;
      } else if (known === 2) { length = true; this._contentLength = +value; this._removedContLen = false; }
      else if (known === 3) { coding = true; this._removedTE = false; if (chunkExpression.test(value)) this.chunkedEncoding = true; }
      else if (known === 4) dated = true;
      else if (known === 5) expect = true;
      else if (known === 6) trailer = true;
      else this._defaultKeepAlive = false;
    };
    if (headers) {
      if (headers === this[kOutHeaders]) for (const [name, value] of headers.values()) add(name, value, false);
      else if (Array.isArray(headers)) {
        if (Array.isArray(headers[0])) for (const [name, value] of headers) add(name, value, true);
        else {
          if (headers.length % 2) throw check.invalidValue('headers', headers);
          for (let i = 0; i < headers.length; i += 2) add(headers[i], headers[i + 1], true);
        }
      } else for (const name in headers) if (Object.hasOwn(headers, name)) add(name, headers[name], true);
    }
    if (this.sendDate && !dated) text += `Date: ${dateNow()}\r\n`;
    // An answer without a body has no chunks either (RFC 9112, 6.3).
    if (this.chunkedEncoding && (this.statusCode === 204 || this.statusCode === 304)) this.chunkedEncoding = this.shouldKeepAlive = false;
    if (this._removedConnection) this._last = !this.shouldKeepAlive;
    else if (!connection) {
      const stays = this.shouldKeepAlive && (length || this.useChunkedEncodingByDefault || this.agent);
      if (stays && this.maxRequestsOnConnectionReached) text += 'Connection: close\r\n';
      else if (stays) {
        text += 'Connection: keep-alive\r\n';
        if (this._keepAliveTimeout && this._defaultKeepAlive) text += `Keep-Alive: timeout=${Math.floor(this._keepAliveTimeout / 1000)}${~~this._maxRequestsPerSocket > 0 ? `, max=${this._maxRequestsPerSocket}` : ''}\r\n`;
      } else { this._last = true; text += 'Connection: close\r\n'; }
    }
    if (!length && !coding) {
      if (!this._hasBody) this.chunkedEncoding = false;
      else if (!this.useChunkedEncodingByDefault) this._last = true;
      else if (!trailer && !this._removedContLen && typeof this._contentLength === 'number') text += `Content-Length: ${this._contentLength}\r\n`;
      else if (!this._removedTE) { text += 'Transfer-Encoding: chunked\r\n'; this.chunkedEncoding = true; }
      else this._last = true; // only the end of the connection says where it ends
    }
    if (!this.chunkedEncoding && trailer) throw make('ERR_HTTP_TRAILER_INVALID', 'Trailers are invalid with this transfer encoding');
    this._header = `${text}\r\n`;
    this._headerSent = false;
    // Otherwise the head waits for the first piece of the body.
    if (expect) this._send('');
  },

  setHeader(name, value) {
    if (this._header) throw sent('set');
    validateHeaderName(name);
    checkValue(name, value, this._loose);
    (this[kOutHeaders] ??= new Map()).set(name.toLowerCase(), [name, value]);
    return this;
  },
  setHeaders(headers) {
    if (this._header) throw sent('set');
    if (!headers || Array.isArray(headers) || typeof headers.keys !== 'function' || typeof headers.get !== 'function') throw check.invalidType('headers', ['Headers', 'Map'], headers);
    // A Headers object says each cookie by itself.
    const cookies = [];
    for (const [name, value] of headers) if (name === 'set-cookie') cookies.push(...[value].flat()); else this.setHeader(name, value);
    if (cookies.length) this.setHeader('set-cookie', cookies);
    return this;
  },
  appendHeader(name, value) {
    if (this._header) throw sent('append');
    validateHeaderName(name);
    checkValue(name, value, this._loose);
    const field = name.toLowerCase(), headers = this[kOutHeaders] ??= new Map(), old = headers.get(field);
    if (!old) headers.set(field, [name, value]);
    else old[1] = [old[1], value].flat();
    return this;
  },
  getHeader(name) {
    check.string(name, 'name');
    return this[kOutHeaders]?.get(name.toLowerCase())?.[1];
  },
  getHeaderNames() { return this[kOutHeaders] ? [...this[kOutHeaders].keys()] : []; },
  getRawHeaderNames() { return this[kOutHeaders] ? [...this[kOutHeaders].values()].map(([name]) => name) : []; },
  getHeaders() {
    const out = Object.create(null);
    for (const [field, [, value]] of this[kOutHeaders] ?? []) out[field] = value;
    return out;
  },
  hasHeader(name) {
    check.string(name, 'name');
    return !!this[kOutHeaders]?.has(name.toLowerCase());
  },
  removeHeader(name) {
    check.string(name, 'name');
    if (this._header) throw sent('remove');
    const field = name.toLowerCase();
    if (field === 'connection') this._removedConnection = true;
    else if (field === 'content-length') this._removedContLen = true;
    else if (field === 'transfer-encoding') this._removedTE = true;
    else if (field === 'date') this.sendDate = false;
    this[kOutHeaders]?.delete(field);
  },
  addTrailers(headers) {
    this._trailer = '';
    const pairs = Array.isArray(headers) ? headers : Object.keys(headers).map((name) => [name, headers[name]]);
    for (const [name, value] of pairs) {
      validateHeaderName(name, 'Trailer name');
      const values = Array.isArray(value) && !this[kUnique]?.has(name.toLowerCase()) ? value : [Array.isArray(value) ? value.join('; ') : value];
      for (const one of values) {
        if (isInvalid(one)) throw make('ERR_INVALID_CHAR', `Invalid character in trailer content ["${name}"]`, TypeError);
        this._trailer += `${name}: ${one}\r\n`;
      }
    }
  },

  write(chunk, encoding, callback) {
    if (typeof encoding === 'function') [encoding, callback] = [null, encoding];
    const goesOn = write(this, chunk, encoding, callback, false);
    if (typeof callback === 'function') this._told = true;
    if (!goesOn) this[kNeedDrain] = true;
    return goesOn;
  },
  end(chunk, encoding, callback) {
    let lastWrite;
    if (typeof chunk === 'function') [chunk, encoding, callback] = [null, null, chunk];
    else if (typeof encoding === 'function') [encoding, callback] = [null, encoding];
    if (chunk !== null && chunk !== undefined) {
      if (this.finished) { fail(this, make('ERR_STREAM_WRITE_AFTER_END', 'write after end'), typeof callback === 'function' ? callback : nothing); return this; }
      this.socket?.cork();
      // Its last piece tells when all is out.
      try { write(this, chunk, encoding, (error) => lastWrite?.(error), true); } catch (error) { this.socket?.uncork(); throw error; }
    } else if (this.finished) {
      if (typeof callback === 'function') {
        if (this._endFailed) process.nextTick(callback, this._endFailed);
        else if (!this.writableFinished) (this._ends ??= []).push(callback);
        else callback(make('ERR_STREAM_ALREADY_FINISHED', 'Cannot call end after a stream was finished'));
      }
      return this;
    } else {
      if (!this._header) { this._contentLength = 0; this._implicitHeader(); }
      this.socket?.cork();
    }
    sendChunks(this);
    if (typeof callback === 'function') (this._ends ??= []).unshift(callback);
    if (this.strictContentLength && this._hasBody && !this.chunkedEncoding && !this._removedContLen && this._contentLength !== null && this._bytes !== this._contentLength) { this.socket?.uncork(); throw mismatch(this._bytes, this._contentLength); }
    const done = (error) => {
      if (this._done || this._endFailed) return;
      if (!error && this[kErrored]) return;
      const ends = this._ends;
      this._ends = undefined;
      if (error) this._endFailed = error; else this._done = true;
      if (ends) for (const one of ends) one(error ?? null);
      if (error) return;
      this._answered?.();
      this.emit('finish');
    };
    // A connection of ours takes a little more in any case, and sends all before it ends.
    // But whoever waits for a write hears of that first.
    const quick = !this._told && this.socket?._quick === true && this.socket._httpMessage === this;
    if (this._hasBody && this.chunkedEncoding) this._send(`0\r\n${this._trailer}\r\n`, 'latin1', quick ? undefined : done);
    else if (!quick && chunk && this._header && this._hasBody && !this._removedTE) lastWrite = done;
    else if (!quick) this._send('', 'latin1', done);
    else if (!this._headerSent) this._send('', 'latin1');
    if (quick) process.nextTick(done);
    if (this.socket) {
      // All of it goes now, even if the program has it corked still.
      this.socket.uncork();
      while (this[kCorked] > 0) { this[kCorked]--; this.socket.uncork(); }
    }
    this[kCorked] = 0;
    this.finished = true;
    if (!this.outputData.length && this.socket && this.socket._httpMessage === this) this._finish();
    return this;
  },
  flushHeaders() {
    if (!this._header) this._implicitHeader();
    this._send('');
  },
  pipe() { this.emit('error', make('ERR_STREAM_CANNOT_PIPE', 'Cannot pipe, not readable')); },
  [Symbol.for('nodejs.rejection')](error) { this.destroy(error); },
  [Symbol.asyncDispose]() {
    if (!this.destroyed) this.destroy(this.finished ? null : Object.assign(new Error('The operation was aborted'), { name: 'AbortError', code: 'ABORT_ERR' }));
    return new Promise((resolve) => { if (this._closed) resolve(); else this.once('close', () => resolve()); });
  },

  get errored() { return this[kErrored]; },
  get closed() { return this._closed; },
  get headersSent() { return !!this._header; },
  get connection() { return this.socket; },
  set connection(value) { this.socket = value; },
  get writableEnded() { return this.finished; },
  get writableFinished() { return this._done; },
  get writableObjectMode() { return false; },
  get writableLength() { return this.outputSize + (this[kChunks] ? this._chunked + this._chunked.toString(16).length + 4 : 0) + (this.socket ? this.socket.writableLength : 0); },
  get writableHighWaterMark() { return this.socket ? this.socket.writableHighWaterMark : this._limit; },
  get writableCorked() { return this[kCorked]; },
  get writableNeedDrain() { return !this.destroyed && !this.finished && this[kNeedDrain]; },
};
for (const key of Reflect.ownKeys(members)) Object.defineProperty(OutgoingMessage.prototype, key, { ...Object.getOwnPropertyDescriptor(members, key), enumerable: false });
Object.defineProperty(OutgoingMessage.prototype, 'constructor', { value: OutgoingMessage, writable: true, configurable: true });

const parseUniqueHeadersOption = (names) => (Array.isArray(names) ? new Set(names.map((name) => name.toLowerCase())) : null);
module.exports = { OutgoingMessage, kOutHeaders, kHighWaterMark: Symbol('kHighWaterMark'), kUniqueHeaders: kUnique, kNeedDrain, kErrored, parseUniqueHeadersOption, validateHeaderName, validateHeaderValue };
