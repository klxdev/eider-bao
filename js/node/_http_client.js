// node:_http_client. A request, and the reading of its answer.
const net = require('net');
const { finished } = require('stream');
const { OutgoingMessage, kOutHeaders, kNeedDrain, kErrored, kUniqueHeaders, parseUniqueHeadersOption } = require('_http_outgoing');
const { parsers, freeParser, HTTPParser, isLenient, validationOf, prepareError, _checkIsHttpToken: isToken } = require('_http_common');
const agents = require('_http_agent');
const { channel } = require('diagnostics_channel');
const { check, context, timed } = globalThis.__bao_internal;
const kTimed = Symbol('timed'), kPort = Symbol('port');
const kStores = Symbol('stores'); // of node:async_hooks, for the listeners of a request on a connection that others used before

const make = (code, message, Type = Error) => check.make(Type, code, message);
const hangUp = (message) => Object.assign(new Error(message), { code: 'ECONNRESET' });
const told = { created: channel('http.client.request.created'), start: channel('http.client.request.start'), error: channel('http.client.request.error'), finish: channel('http.client.response.finish') };
const kPath = Symbol('path');
const BARE = new Set(['GET', 'HEAD', 'DELETE', 'OPTIONS', 'TRACE', 'CONNECT']); // usually without a body

const fail = (request, error) => {
  if (told.error.hasSubscribers) told.error.publish({ request, error });
  request.emit('error', error);
};
const urlToOptions = (url) => {
  const { hostname, port, protocol, username, password, pathname, search } = url;
  return {
    __proto__: null, ...url, protocol, hostname: typeof hostname === 'string' && hostname.startsWith('[') ? hostname.slice(1, -1) : hostname, hash: url.hash, search, pathname,
    path: `${pathname || ''}${search || ''}`, href: url.href, ...(port !== '' && { port: Number(port) }),
    ...((username || password) && { auth: `${decodeURIComponent(username)}:${decodeURIComponent(password)}` }),
  };
};
const hostOf = (host, name) => {
  if (host !== null && host !== undefined && typeof host !== 'string') throw check.invalidType(`options.${name}`, ['string', 'undefined', 'null'], host);
  return host;
};
const duration = (ms, name) => {
  check.number(ms, name);
  if (!(ms >= 0 && Number.isFinite(ms))) throw check.outOfRange(name, 'a non-negative finite number', ms);
  if (ms > 2147483647) { process.emitWarning(`${ms} does not fit into a 32-bit signed integer.\nTimer duration was truncated to 2147483647.`, 'TimeoutOverflowWarning'); return 2147483647; }
  return ms;
};

function ClientRequest(input, options, callback) {
  if (!(this instanceof ClientRequest)) return new ClientRequest(input, options, callback);
  OutgoingMessage.call(this);
  Object.defineProperty(this, kStores, { value: context.now });
  if (typeof input === 'string') input = urlToOptions(new URL(input));
  else if (input instanceof URL || (input?.href && input.protocol && input.auth === undefined && input.path === undefined)) input = urlToOptions(input);
  else { callback = options; options = input; input = null; }
  const given = typeof options === 'function' ? undefined : options;
  if (typeof options === 'function') { callback = options; options = input ?? { __proto__: null }; } else options = { __proto__: null, ...input, ...options };
  // A URL's path begins with a slash, which the name of a place to connect to has not.
  if (input && given?.path === undefined && String(options.method).toUpperCase() === 'CONNECT') options.path = options.path?.replace(/^\//, '');

  let { agent } = options;
  const usual = options._defaultAgent ?? require('http').globalAgent;
  if (agent === false) agent = new usual.constructor();
  else if (agent === null || agent === undefined) { if (typeof options.createConnection !== 'function') agent = usual; }
  else if (typeof agent.addRequest !== 'function') throw check.invalidType('options.agent', ['Agent-like Object', 'undefined', 'false'], agent);
  this.agent = agent;

  const protocol = options.protocol || usual.protocol, expected = this.agent?.protocol || usual.protocol;
  if (options.path) {
    const path = String(options.path);
    if (/[^\x21-\xff]/.test(path)) throw make('ERR_UNESCAPED_CHARACTERS', 'Request path contains unescaped characters', TypeError);
  }
  if (protocol !== expected) throw make('ERR_INVALID_PROTOCOL', `Protocol "${protocol}" not supported. Expected "${expected}"`, TypeError);
  const defaultPort = options.defaultPort || this.agent?.defaultPort, port = options.port = options.port || defaultPort || 80;
  const host = options.host = hostOf(options.hostname, 'hostname') || hostOf(options.host, 'host') || 'localhost';
  const setHost = options.setHost !== undefined ? !!options.setHost : options.setDefaultHeaders !== false;
  this._removedConnection = this._removedContLen = this._removedTE = options.setDefaultHeaders === false;
  this.socketPath = options.socketPath;
  if (options.timeout !== undefined) this.timeout = duration(options.timeout, 'timeout');
  if (options.signal) this._signal = options.signal;

  let { method } = options;
  if (method !== null && method !== undefined && typeof method !== 'string') throw check.invalidType('options.method', 'string', method);
  if (method) {
    if (!isToken(method)) throw make('ERR_INVALID_HTTP_TOKEN', `Method must be a valid HTTP token ["${method}"]`, TypeError);
    method = this.method = method.toUpperCase();
  } else method = this.method = 'GET';
  if (options.maxHeaderSize !== undefined) check.integer(options.maxHeaderSize, 'maxHeaderSize', 0);
  this.maxHeaderSize = options.maxHeaderSize;
  const { insecure, loose } = validationOf(options);
  this.insecureHTTPParser = insecure;
  this._loose = loose;
  if (options.joinDuplicateHeaders !== undefined) check.boolean(options.joinDuplicateHeaders, 'options.joinDuplicateHeaders');
  this.joinDuplicateHeaders = options.joinDuplicateHeaders;
  this[kPath] = options.path || '/';
  if (callback) this.once('response', callback);

  this.useChunkedEncodingByDefault = !BARE.has(method);
  this._ended = false;
  this.res = null;
  this.aborted = false;
  this.timeoutCb = null;
  this.upgradeOrConnect = false;
  this.parser = null;
  this.maxHeadersCount = null;
  this.reusedSocket = false;
  this.host = host;
  this[kPort] = port === defaultPort ? '' : port;
  this.protocol = protocol;
  this[kUniqueHeaders] = parseUniqueHeadersOption(options.uniqueHeaders ?? this.agent?.options?.uniqueHeaders);

  if (this.agent) {
    // Without keep-alive, and with as many connections as one likes, each request has its own.
    if (!this.agent.keepAlive && !Number.isFinite(this.agent.maxSockets)) { this._last = true; this.shouldKeepAlive = false; }
    else { this._last = false; this.shouldKeepAlive = true; }
  }

  if (Array.isArray(options.headers)) {
    // As they are, in their order.
    this._storeHeader(`${method} ${this.path} HTTP/1.1\r\n`, options.headers);
  } else {
    if (options.headers) for (const name of Object.keys(options.headers)) this.setHeader(name, options.headers[name]);
    if (host && !this.getHeader('host') && setHost) this.setHeader('Host', method === 'CONNECT' ? this.path : hostHeader(host, port, defaultPort)); // (RFC 9112, 3.2.3)
    if (options.auth && !this.getHeader('Authorization')) this.setHeader('Authorization', `Basic ${Buffer.from(options.auth).toString('base64')}`);
    if (this.getHeader('expect')) this._storeHeader(`${method} ${this.path} HTTP/1.1\r\n`, this[kOutHeaders]);
  }
  if (Array.isArray(this.getHeader('host'))) throw check.invalidType('options.headers.host', 'string', this.getHeader('host'));

  if (this._signal) {
    const { _signal: signal } = this;
    check.signal(signal, 'options.signal');
    const stop = () => this.destroy(Object.assign(new Error('The operation was aborted', { cause: signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' }));
    if (signal.aborted) stop();
    else { signal.addEventListener('abort', stop, { once: true }); this.once('close', () => signal.removeEventListener('abort', stop)); }
    options = { __proto__: null, ...options, signal: undefined };
  }
  this._waits = true; // a socket is on its way, and 'close' comes with it
  if (told.created.hasSubscribers) told.created.publish({ request: this });

  if (this.agent) { this.agent.addRequest(this, options); return; }
  this._last = true;
  this.shouldKeepAlive = false;
  const connection = { __proto__: null, ...options };
  if (options.socketPath) connection.path = options.socketPath; else delete connection.path;
  if (typeof options.createConnection !== 'function') { this.onSocket(net.createConnection(connection)); return; }
  let over = false;
  const done = (error, socket) => { if (over) return; over = true; if (error) process.nextTick(() => fail(this, error)); else this.onSocket(socket); };
  try {
    const socket = options.createConnection(connection, done);
    if (socket) done(null, socket);
  } catch (error) { done(error); }
}
Object.setPrototypeOf(ClientRequest.prototype, OutgoingMessage.prototype);
Object.setPrototypeOf(ClientRequest, OutgoingMessage);
const hostHeader = (host, port, usual) => {
  const at = host.indexOf(':'), name = at >= 0 && host.includes(':', at + 1) && !host.startsWith('[') ? `[${host}]` : host;
  return port && +port !== usual ? `${name}:${port}` : name;
};

// ---- What happens on the socket while the request has it

const forget = (socket) => { for (const [name, listener] of LISTENERS) socket.removeListener(name, listener); };
function onDrain() {
  const request = this._httpMessage;
  if (request && !request.finished && request[kNeedDrain]) { request[kNeedDrain] = false; request.emit('drain'); }
}
function onError(error) {
  const request = this._httpMessage, { parser } = this;
  this._why = error;
  if (request) { this._hadError = true; fail(request, error); }
  if (parser) { parser.finish(); freeParser(parser, request, this); }
  this.removeListener('data', onData);
  this.removeListener('end', onEnd);
  this.destroy();
}
function onEnd() {
  const request = this._httpMessage, { parser } = this;
  if (request && !request.res && !this._hadError) { this._hadError = true; fail(request, hangUp('socket hang up')); }
  if (parser) { parser.finish(); freeParser(parser, request, this); }
  this.end();
}
function onClose() {
  const request = this._httpMessage, { parser } = this;
  if (parser) { parser.finish(); freeParser(parser, request, this); }
  if (!request) return;
  request.destroyed = true;
  const { res } = request;
  if (res) {
    if (!res.complete) {
      const error = hangUp('aborted'), cause = this._why ?? this.errored ?? request[kErrored];
      if (cause) Object.defineProperty(error, 'cause', { value: cause, writable: true, enumerable: false, configurable: true });
      res.destroy(error);
    }
    request._closed = true;
    request.emit('close');
    if (!res.aborted && res.readable) res.push(null);
  } else {
    if (!this._hadError) { this._hadError = true; fail(request, hangUp('socket hang up')); }
    request._closed = true;
    request.emit('close');
  }
  if (request.outputData) request.outputData.length = 0;
}
function onData(bytes) {
  const request = this._httpMessage, { parser } = this;
  if (!parser) return;
  const taken = parser.execute(bytes);
  if (taken instanceof Error) {
    prepareError(taken, parser, bytes);
    freeParser(parser, request, this);
    this.removeListener('data', onData);
    this.removeListener('end', onEnd);
    this._hadError = true;
    this.destroy();
    fail(request, taken);
    return;
  }
  const res = parser.incoming;
  if (!res) return;
  if (res.upgrade) {
    request.res = res;
    const event = request.method === 'CONNECT' ? 'connect' : 'upgrade', rest = bytes.subarray(taken);
    if (!request.listenerCount(event)) return void request.destroy();
    forget(this);
    if (request.timeoutCb) this.removeListener('timeout', request.timeoutCb);
    this.removeListener('timeout', onAnswerTimeout);
    parser.finish();
    freeParser(parser, request, this);
    request.upgradeOrConnect = true;
    this.emit('agentRemove'); // it is the program's now
    this._httpMessage = null;
    if (this._readableState) this._readableState.flowing = null;
    request.emit(event, res, this, rest);
    request.destroyed = request._closed = true;
    request.emit('close');
  } else if (res.complete && !(res.statusCode < 200)) {
    this.removeListener('data', onData);
    this.removeListener('end', onEnd);
    this.removeListener('drain', onDrain);
    freeParser(parser, request, this);
  }
}
const LISTENERS = [['data', onData], ['end', onEnd], ['close', onClose], ['drain', onDrain], ['error', onError]];
function onRequestTimeout() { this._httpMessage?.emit('timeout'); }
function onAnswerTimeout() { this._httpMessage?.res?.emit('timeout'); }

// An answer has begun. Answers what the parser is to do with the rest of it (js/bao/http1.js).
function onIncoming(res, keeps) {
  const { socket } = this, request = socket._httpMessage;
  if (request.res) { socket.destroy(); return 1; } // nobody has asked for a second one
  request.res = res;
  if (request.method === 'CONNECT') { res.upgrade = true; return 2; }
  const { statusCode: status } = res;
  if (status < 200 && status !== 101) {
    request.res = null;
    if (status === 100) request.emit('continue');
    request.emit('information', { statusCode: status, statusMessage: res.statusMessage, httpVersion: res.httpVersion, httpVersionMajor: res.httpVersionMajor, httpVersionMinor: res.httpVersionMinor, headers: res.headers, rawHeaders: res.rawHeaders });
    return 1;
  }
  if (status === 101) { res.upgrade = true; return 2; }
  res.upgrade = false;
  if (request.shouldKeepAlive && !keeps) request.shouldKeepAlive = false; // the server knows better
  if (told.finish.hasSubscribers) told.finish.publish({ request, response: res });
  request[kTimed]?.({ res: { statusCode: status, statusMessage: res.statusMessage, headers: res.headers } });
  res.req = request;
  res.on('end', onAnswerEnd);
  request.on('finish', onRequestFinish);
  if (request.timeoutCb) socket.on('timeout', onAnswerTimeout);
  // Without anybody to read it, it is thrown away.
  let heard = false;
  try { heard = request.emit('response', res); } catch (error) { process.nextTick(() => { throw error; }); }
  if (request.aborted || !heard) res._dump();
  if (request.method === 'HEAD') return 1;
  return 3;
}
function onAnswerEnd() {
  const { req: request } = this, { socket } = request;
  if (socket) {
    if (request.timeoutCb) socket.removeListener('timeout', onRequestTimeout);
    socket.removeListener('timeout', onAnswerTimeout);
  }
  request._ended = true;
  if (!request.shouldKeepAlive) {
    if (socket.writable) { if (typeof socket.destroySoon === 'function') socket.destroySoon(); else socket.end(); }
    // On a busy computer the answer can be here before the word that the request has gone out. One without a
    // body has, as it was answered.
  } else if ((request.writableFinished || (request.writableEnded && !request._bytes)) && !this.aborted) release(request);
}
function onRequestFinish() { if (this.shouldKeepAlive && this._ended && !this.destroyed) release(this); }
// Request and answer are over: the connection can be used again.
const release = (request) => {
  const { socket, res } = request;
  if (request._released) return;
  request._released = true;
  if (request.timeoutCb) { socket.setTimeout(0, request.timeoutCb); request.timeoutCb = null; }
  forget(socket);
  socket._within?.(undefined);
  // It must not close the connection that is somebody else's by then.
  if (res) res.socket = Object.create(socket, { destroy: { value() { return this; } }, destroyed: { value: true } });
  request.destroyed = true;
  process.nextTick(() => {
    request._closed = true;
    request.emit('close');
    request.socket?.emit('free');
  });
};
const listenForTimeout = (request) => {
  if (request.timeoutCb) return;
  request.timeoutCb = onRequestTimeout;
  if (request.socket) request.socket.once('timeout', onRequestTimeout);
  else request.on('socket', (socket) => socket.once('timeout', onRequestTimeout));
};
const begin = (request, socket) => {
  const parser = parsers.alloc();
  request.socket = socket;
  parser.initialize(HTTPParser.RESPONSE, undefined, request.maxHeaderSize || 0, request.insecureHTTPParser ?? isLenient());
  parser.socket = socket;
  parser.outgoing = request;
  parser.onIncoming = onIncoming;
  parser.joinDuplicateHeaders = request.joinDuplicateHeaders;
  if (typeof request.maxHeadersCount === 'number') parser.maxHeaderPairs = request.maxHeadersCount << 1;
  request.parser = parser;
  socket.parser = parser;
  socket._httpMessage = request;
  socket._within?.(request[kStores]);
  for (const [name, listener] of LISTENERS) socket.on(name, listener);
  if (request.timeout !== undefined || request.agent?.options?.timeout) listenForTimeout(request);
  request.emit('socket', socket);
};
const setTime = (socket, ms) => { if (socket.connecting) socket.once('connect', function () { this.setTimeout(ms); }); else socket.setTimeout(ms); };

const members = {
  get path() { return this[kPath]; },
  set path(value) {
    const path = String(value);
    if (/[^\x21-\xff]/.test(path)) throw make('ERR_UNESCAPED_CHARACTERS', 'Request path contains unescaped characters', TypeError);
    this[kPath] = path;
  },
  _finish() {
    OutgoingMessage.prototype._finish.call(this);
    this[kTimed] = timed('http', 'HttpClient', () => ({ req: { method: this.method, url: `${this.protocol}//${this.host}${this[kPort] ? `:${this[kPort]}` : ''}${this.path}`, headers: this.getHeaders() } }));
    if (told.start.hasSubscribers) told.start.publish({ request: this });
  },
  _implicitHeader() {
    if (this._header) throw make('ERR_HTTP_HEADERS_SENT', 'Cannot render headers after they are sent to the client');
    this._storeHeader(`${this.method} ${this.path} HTTP/1.1\r\n`, this[kOutHeaders]);
  },
  abort() {
    if (this.aborted) return;
    this.aborted = true;
    process.nextTick(() => this.emit('abort'));
    this.destroy();
  },
  destroy(error) {
    if (this.destroyed) return this;
    this.destroyed = true;
    this.res?._dump();
    if (this.writableFinished && this.res?.complete && !this.res.upgrade) return this; // the connection is about to be somebody else's
    this[kErrored] = error ?? null;
    this.socket?.destroy(error);
    return this;
  },
  onSocket(socket, error) { process.nextTick(() => this._onSocket(socket, error)); },
  _onSocket(socket, error) {
    this._waits = false;
    if (!this.destroyed && !error) { begin(this, socket); this._flush(); return; }
    // Nobody waits for it any more, or there is none.
    const why = this[kErrored] ?? error ?? (this.aborted ? undefined : hangUp('socket hang up'));
    const over = (broken) => {
      if (this._closed) return;
      this.destroyed = this._closed = true;
      // What the socket broke with says more than that nobody wants it.
      const what = broken && broken.code !== 'ERR_STREAM_PREMATURE_CLOSE' ? broken : why;
      if (what) fail(this, what);
      this.emit('close');
    };
    if (socket && !error && this.agent && !socket.destroyed) { this.shouldKeepAlive = true; socket._httpMessage ??= this; socket.emit('free'); return over(); }
    if (!socket) return over();
    socket.on('error', () => {});
    finished(socket.destroy(error ?? this[kErrored]), over);
  },
  setTimeout(ms, callback) {
    if (this._ended) return this;
    listenForTimeout(this);
    ms = duration(ms, 'msecs');
    if (callback) this.once('timeout', callback);
    if (this.socket) setTime(this.socket, ms);
    else this.once('socket', (socket) => setTime(socket, ms));
    return this;
  },
  _later(name, ...args) {
    const run = (socket) => { if (socket.connecting) socket.once('connect', () => socket[name](...args)); else socket[name](...args); };
    if (this.socket) run(this.socket); else this.once('socket', run);
  },
  setNoDelay(on) { this._later('setNoDelay', on); },
  setSocketKeepAlive(on, delay) { this._later('setKeepAlive', on, delay); },
  clearTimeout(callback) { this.setTimeout(0, callback); },
};
for (const [name, property] of Object.entries(Object.getOwnPropertyDescriptors(members))) Object.defineProperty(ClientRequest.prototype, name, { ...property, enumerable: name === 'path' });
Object.defineProperty(ClientRequest.prototype, 'constructor', { value: ClientRequest, writable: true, configurable: true });

module.exports = { ClientRequest };
