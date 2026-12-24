// node:http. The server is the one under Bao.serve (core/serve.ei): requests come whole, answers
// go out whole or in pieces. The client speaks HTTP/1.1 over node:net.
const EventEmitter = require('events');
const net = require('net');
const { Readable, Writable } = require('stream');
const { http: host, connections, leaving, writePiece, dropConnection, PIECE, netBind, netNormalize, splitAddress, callable, check, socketPath } = globalThis.__bao_internal;

const SERVE = 4; // core/loop.ei
const METHODS = ['ACL', 'BIND', 'CHECKOUT', 'CONNECT', 'COPY', 'DELETE', 'GET', 'HEAD', 'LINK', 'LOCK', 'M-SEARCH', 'MERGE', 'MKACTIVITY', 'MKCALENDAR', 'MKCOL', 'MOVE', 'NOTIFY', 'OPTIONS', 'PATCH', 'POST', 'PROPFIND', 'PROPPATCH', 'PURGE', 'PUT', 'QUERY', 'REBIND', 'REPORT', 'SEARCH', 'SOURCE', 'SUBSCRIBE', 'TRACE', 'UNBIND', 'UNLINK', 'UNLOCK', 'UNSUBSCRIBE'];
const STATUS_CODES = {
  100: 'Continue', 101: 'Switching Protocols', 102: 'Processing', 103: 'Early Hints', 200: 'OK', 201: 'Created', 202: 'Accepted', 203: 'Non-Authoritative Information', 204: 'No Content', 205: 'Reset Content', 206: 'Partial Content', 207: 'Multi-Status', 208: 'Already Reported', 226: 'IM Used',
  300: 'Multiple Choices', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 305: 'Use Proxy', 307: 'Temporary Redirect', 308: 'Permanent Redirect',
  400: 'Bad Request', 401: 'Unauthorized', 402: 'Payment Required', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable', 407: 'Proxy Authentication Required', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 411: 'Length Required', 412: 'Precondition Failed', 413: 'Payload Too Large', 414: 'URI Too Long', 415: 'Unsupported Media Type', 416: 'Range Not Satisfiable', 417: 'Expectation Failed', 418: "I'm a Teapot", 421: 'Misdirected Request', 422: 'Unprocessable Entity', 423: 'Locked', 424: 'Failed Dependency', 425: 'Too Early', 426: 'Upgrade Required', 428: 'Precondition Required', 429: 'Too Many Requests', 431: 'Request Header Fields Too Large', 451: 'Unavailable For Legal Reasons',
  500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout', 505: 'HTTP Version Not Supported', 506: 'Variant Also Negotiates', 507: 'Insufficient Storage', 508: 'Loop Detected', 509: 'Bandwidth Limit Exceeded', 510: 'Not Extended', 511: 'Network Authentication Required',
};
const coded = (code, message, Type = Error) => Object.assign(new Type(message), { code });
const inherit = (Type, Parent, members) => {
  Object.setPrototypeOf(Type.prototype, Parent.prototype);
  Object.setPrototypeOf(Type, Parent);
  for (const [name, property] of Object.entries(Object.getOwnPropertyDescriptors(members))) Object.defineProperty(Type.prototype, name, { ...property, enumerable: false });
};
const validateHeaderName = (name, label = 'Header name') => {
  if (typeof name !== 'string' || !/^[!#$%&'*+\-.^`|~\w]+$/.test(name)) throw coded('ERR_INVALID_HTTP_TOKEN', `${label} must be a valid HTTP token ["${name}"]`, TypeError);
};
const validateHeaderValue = (name, value) => {
  if (value === undefined) throw coded('ERR_HTTP_INVALID_HEADER_VALUE', `Invalid value "undefined" for header "${name}"`, TypeError);
  if (/[^\t\x20-\x7e\x80-\xff]/.test(value)) throw coded('ERR_INVALID_CHAR', `Invalid character in header content ["${name}"]`, TypeError);
};

// ---- What came in

// Of these only the first counts; others are joined, and Set-Cookie is always a list.
const SINGLE = new Set(['age', 'authorization', 'content-length', 'content-type', 'etag', 'expires', 'from', 'host', 'if-modified-since', 'if-unmodified-since', 'last-modified', 'location', 'max-forwards', 'proxy-authorization', 'referer', 'retry-after', 'server', 'user-agent']);
const headersOf = (raw) => {
  const headers = {};
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const name = raw[i].toLowerCase(), value = raw[i + 1];
    if (name === 'set-cookie') (headers[name] ??= []).push(value);
    else if (!Object.hasOwn(headers, name)) headers[name] = value;
    else if (!SINGLE.has(name)) headers[name] += (name === 'cookie' ? '; ' : ', ') + value;
  }
  return headers;
};
function IncomingMessage(socket) {
  if (!(this instanceof IncomingMessage)) return new IncomingMessage(socket);
  Readable.call(this, { autoDestroy: true });
  this.socket = this.connection = socket;
  this.httpVersion = '1.1';
  this.httpVersionMajor = this.httpVersionMinor = 1;
  this.complete = this.aborted = false;
  this.rawHeaders = [];
  this.rawTrailers = [];
  this.trailers = {};
  this.url = '';
  this.method = this.statusCode = this.statusMessage = null;
}
inherit(IncomingMessage, Readable, {
  _read() { this._more?.(); },
  _destroy(error, callback) {
    if (!this.readableEnded && !this.complete) this.aborted = true;
    this._stop?.(error);
    // Programs that do not listen do not hear of it, as in Node.
    process.nextTick(() => callback(this.listenerCount('error') ? error : null));
  },
  get headers() { return (this._headers ??= headersOf(this.rawHeaders)); },
  set headers(value) { this._headers = value; },
  get headersDistinct() {
    const out = Object.create(null);
    for (let i = 0; i + 1 < this.rawHeaders.length; i += 2) (out[this.rawHeaders[i].toLowerCase()] ??= []).push(this.rawHeaders[i + 1]);
    return out;
  },
  setTimeout(ms, callback) { this.socket?.setTimeout?.(ms, callback); return this; },
});

// ---- What goes out

function OutgoingMessage(options) {
  Writable.call(this, { decodeStrings: true, ...options });
  this._fields = new Map(); // by lower-case name: [name, value]
  this.headersSent = false;
  this.sendDate = true;
  this.shouldKeepAlive = true;
  this.finished = false;
  this._parts = [];
  this._size = 0;
}
inherit(OutgoingMessage, Writable, {
  setHeader(name, value) {
    if (this.headersSent) throw coded('ERR_HTTP_HEADERS_SENT', 'Cannot set headers after they are sent to the client');
    validateHeaderName(name);
    if (Array.isArray(value)) for (const one of value) validateHeaderValue(name, one);
    else validateHeaderValue(name, value);
    this._fields.set(name.toLowerCase(), [name, value]);
    return this;
  },
  setHeaders(headers) { for (const [name, value] of headers) this.setHeader(name, value); return this; },
  appendHeader(name, value) {
    const old = this._fields.get(name.toLowerCase());
    return this.setHeader(name, old ? [old[1], value].flat() : value);
  },
  getHeader(name) { return this._fields.get(String(name).toLowerCase())?.[1]; },
  hasHeader(name) { return this._fields.has(String(name).toLowerCase()); },
  removeHeader(name) {
    if (this.headersSent) throw coded('ERR_HTTP_HEADERS_SENT', 'Cannot remove headers after they are sent to the client');
    this._fields.delete(String(name).toLowerCase());
  },
  getHeaders() { return Object.assign(Object.create(null), Object.fromEntries([...this._fields].map(([name, [, value]]) => [name, value]))); },
  getHeaderNames() { return [...this._fields.keys()]; },
  getRawHeaderNames() { return [...this._fields.values()].map(([name]) => name); },
  addTrailers() {},
  // Name and value of each header line.
  _lines() {
    const out = [];
    for (const [name, value] of this._fields.values()) for (const one of Array.isArray(value) && name.toLowerCase() !== 'cookie' ? value : [Array.isArray(value) ? value.join('; ') : value]) out.push([name, String(one)]);
    return out;
  },
  end(chunk, encoding, callback) {
    if (typeof chunk === 'function') [chunk, callback] = [undefined, chunk];
    else if (typeof encoding === 'function') [encoding, callback] = [undefined, encoding];
    if (!this.headersSent && !this.destroyed && !this.writableEnded) this._implicitHeader();
    if (chunk !== undefined && chunk !== null && !this.writableEnded) {
      // The last piece is often the only one: no need to go through the queue then.
      if (!this._begun && !this.writableLength && !this.destroyed && (typeof chunk === 'string' || chunk instanceof Uint8Array)) this._keep(typeof chunk === 'string' ? Buffer.from(chunk, encoding ?? 'utf8') : chunk);
      else this.write(chunk, encoding);
    }
    this._last = true;
    this.finished = true;
    return Writable.prototype.end.call(this, callback ?? undefined);
  },
  write(chunk, encoding, callback) {
    if (!this.headersSent && !this.destroyed) this._implicitHeader();
    return Writable.prototype.write.call(this, chunk, encoding, callback);
  },
  _implicitHeader() { this.headersSent = true; },
  _keep(chunk) { this._parts.push(chunk); this._size += chunk.length; },
  setTimeout(ms, callback) { this.socket?.setTimeout?.(ms, callback); return this; },
  get _hasBody() { return !this._bare && this.statusCode !== 204 && this.statusCode !== 304; },
  // The headers as Node would have sent them, for those who look.
  get _header() {
    if (!this.headersSent) return null;
    const own = this._fields.has('date') ? '' : `Date: ${new Date().toUTCString()}\r\n`;
    return `HTTP/1.1 ${this.statusCode ?? 200} ${this.statusMessage ?? 'OK'}\r\n${this._lines().map(([name, value]) => `${name}: ${value}\r\n`).join('')}${own}Connection: keep-alive\r\n\r\n`;
  },
  get connection() { return this.socket; },
  set connection(value) { this.socket = value; },
});

const WHOLE_UP_TO = 1048576; // an answer with a Content-Length up to this is sent in one piece
function ServerResponse(request, options) {
  if (!(this instanceof ServerResponse)) return new ServerResponse(request, options);
  OutgoingMessage.call(this, options);
  this.req = request;
  this.statusCode = 200;
  this.statusMessage = undefined;
  this.socket = request?.socket;
  this._id = request?._id;
  this._bare = request?.method === 'HEAD';
}
inherit(ServerResponse, OutgoingMessage, {
  writeHead(status, message, headers) {
    if (this.headersSent) throw coded('ERR_HTTP_HEADERS_SENT', 'Cannot write headers after they are sent to the client');
    status |= 0;
    if (status < 100 || status > 999) throw coded('ERR_HTTP_INVALID_STATUS_CODE', `Invalid status code: ${status}`, RangeError);
    if (typeof message !== 'string') [message, headers] = [undefined, headers ?? message];
    this.statusCode = status;
    this.statusMessage = message ?? (this.statusMessage || STATUS_CODES[status] || 'unknown');
    if (Array.isArray(headers)) {
      if (Array.isArray(headers[0])) for (const [name, value] of headers) this.appendHeader(name, value);
      else {
        for (let i = 0; i + 1 < headers.length; i += 2) this.removeHeader(headers[i]);
        for (let i = 0; i + 1 < headers.length; i += 2) this.appendHeader(headers[i], headers[i + 1]);
      }
    } else if (headers) for (const name of Object.keys(headers)) if (headers[name] !== undefined) this.setHeader(name, headers[name]);
    this.headersSent = true;
    return this;
  },
  // Middleware replaces writeHead to change headers at the last moment.
  _implicitHeader() { this.writeHead(this.statusCode); },
  _head() {
    if (this._bare === false && (this.statusCode === 204 || this.statusCode === 304)) this._bare = true;
    let out = '';
    for (const [name, value] of this._lines()) out += `${name}\0${value}\0`;
    const kept = this.req?.socket?.server?._keeps;
    if (kept && !this.hasHeader('connection') && !this.hasHeader('keep-alive') && !/\bclose\b/i.test(this.req.headers.connection ?? '')) out += `Keep-Alive\0timeout=${kept}\0`;
    return /[^\0-\x7f]/.test(out) ? Buffer.from(out, 'latin1') : out;
  },
  _begin() {
    if (this._begun || this._id === undefined) return;
    this._begun = true;
    this._line = -this._id;
    connections.set(this._line, (kind, bytes) => {
      this._line = undefined;
      if (!this.writableFinished) this.destroy();
    });
    __bao_respond(this._id, this.statusCode + host.STREAMED, this._head());
    for (const part of this._parts.splice(0)) writePiece(this._line, PIECE.binary, part).catch(() => {});
  },
  flushHeaders() {
    if (!this.headersSent) this._implicitHeader();
    if (!this._bare && !this.writableEnded) this._begin();
  },
  _write(chunk, encoding, callback) { this._writev([{ chunk, encoding }], callback); },
  _writev(chunks, callback) {
    const bare = this._bare || this.statusCode === 204 || this.statusCode === 304;
    if (bare) return callback();
    if (!this._begun) {
      for (const { chunk } of chunks) this._keep(chunk);
      if (this._last && !this._writableState.buffer.length) return callback(); // _final sends it all
      if (this._fields.has('content-length') && this._size <= WHOLE_UP_TO) return callback();
      this._begin();
      return callback();
    }
    if (this._line === undefined) return callback();
    writePiece(this._line, PIECE.binary, chunks.length === 1 ? chunks[0].chunk : Buffer.concat(chunks.map(({ chunk }) => chunk))).then(() => callback(), () => { this.destroy(); callback(); });
  },
  _final(callback) {
    if (this._id === undefined) return callback();
    if (this._begun) {
      if (this._line !== undefined) writePiece(this._line, PIECE.end).catch(() => {});
      return callback();
    }
    this._begun = true;
    const head = this._head();
    __bao_respond(this._id, this.statusCode, head, this._bare || !this._parts.length ? undefined : this._parts.length === 1 ? this._parts[0] : Buffer.concat(this._parts));
    callback();
  },
  _destroy(error, callback) {
    if (this._line !== undefined && !this.writableFinished) dropConnection(this._line);
    else if (!this._begun && this._id !== undefined) {
      // The client gets no answer.
      this._begun = true;
      __bao_respond(this._id, 500 + host.CUT, '');
    }
    callback(error);
  },
  // The host has asked for the body already.
  writeContinue(callback) { if (callback) process.nextTick(callback); }, writeProcessing() {}, writeEarlyHints(hints, callback) { callback?.(); },
  assignSocket(socket) { this.socket = socket; },
  detachSocket() { this.socket = null; },
  get writableFinished() { return this._writableState.finished; },
});

// What `request.socket` is for the server: who is at the other end.
class RequestSocket extends EventEmitter {
  constructor(peer, server, secure, certificate) {
    super();
    if (peer) ({ address: this.remoteAddress, port: this.remotePort, family: this.remoteFamily } = peer);
    const local = server.address();
    this.localAddress = local?.address;
    this.localPort = local?.port;
    this.server = server;
    this.readable = this.writable = true;
    this.destroyed = false;
    if (secure) { this.encrypted = true; require('tls')._describe(this, certificate ? [Buffer.from(certificate, 'hex')] : []); }
  }
  setTimeout() { return this; }
  setNoDelay() { return this; }
  setKeepAlive() { return this; }
  ref() { return this; }
  unref() { return this; }
  address() { return this.server.address() ?? {}; }
  cork() {} uncork() {} pause() { return this; } resume() { return this; }
  destroy(error) {
    if (this.destroyed) return this;
    this.destroyed = true;
    this._response?.destroy(error);
    process.nextTick(() => this.emit('close', !!error));
    return this;
  }
  end() { return this.destroy(); }
}

class Server extends EventEmitter {
  #start; #pending = new Set(); #cut = false; #id = 0; #address = null; #options;
  constructor(options, listener) {
    super();
    if (typeof options === 'function') [options, listener] = [{}, options];
    this.#options = options ?? {};
    this.timeout = this.maxHeadersCount = 0;
    for (const [name, value] of [['keepAliveTimeout', 5000], ['requestTimeout', 300000], ['headersTimeout', 60000]]) {
      const given = this.#options[name];
      if (given !== undefined) check.integer(given, name, 0);
      this[name] = given ?? value;
    }
    this.maxRequestsPerSocket = 0;
    if (listener) this.on('request', listener);
  }
  _tls() {}
  listen(...args) {
    if (this.#id) throw coded('ERR_SERVER_ALREADY_LISTEN', 'Listen method has been called more than once without closing.');
    const [options, callback] = netNormalize(args);
    if (callback) this.once('listening', callback);
    const id = host.lastServer();
    this.#cut = false;
    try {
      const tls = this._tls(this.#options);
      let listening;
      this.#address = netBind(options, (name, port) => (listening = __bao_serve(id, name, port, host.receive)) % 65536).address;
      // Programs set the times right after this, and expect them to count.
      this.#start = () => {
        this.#start = undefined;
        const kept = Number(this.keepAliveTimeout) || 0;
        this._keeps = Math.floor(kept / 1000);
        // A little longer than clients are told, so that none uses a connection that is just closing.
        globalThis.__bao_queue(id, SERVE, listening, `${tls || '\0\0\0\0'}134217728\0${kept > 0 ? Math.ceil(kept / 1000) + 1 : 1000000000}\0\0`);
      };
      process.nextTick(() => this.#start?.());
      this.#id = id;
      globalThis.__bao_internal.sharing?.opened(this, this.#address);
      host.servers.set(id, { raw: (...request) => this.#receive(!!tls, ...request) });
    } catch (error) { process.nextTick(() => this.emit('error', error)); return this; }
    process.nextTick(() => { if (this.#id === id) this.emit('listening'); });
    return this;
  }
  #receive(secure, id, method, target, headers, body) {
    if (this.#cut && !this.#id) return void __bao_respond(id, 500 + host.CUT, '');
    const raw = headers.split('\0'), [from, certificate] = raw.pop().split('\x01'), peer = splitAddress(from);
    const socket = new RequestSocket(peer, this, secure, certificate);
    const request = new (this.#options.IncomingMessage ?? IncomingMessage)(socket);
    Object.assign(request, { method, url: target, rawHeaders: raw, _id: id });
    if (raw.length > 1 && raw[0] === 'host') raw[0] = 'Host';
    if (request.headers.upgrade !== undefined && /\bupgrade\b/i.test(request.headers.connection ?? '') && this.listenerCount('upgrade')) return this.#upgrade(id, request, peer, secure, certificate);
    const response = new (this.#options.ServerResponse ?? ServerResponse)(request);
    socket._response = response;
    request.complete = true;
    if (body) request.push(Buffer.from(body.buffer, body.byteOffset, body.byteLength));
    request.push(null);
    this.#pending.add(response);
    leaving.set(id, () => { response._begun = true; response.destroy(); return true; });
    response.on('close', () => {
      this.#pending.delete(response);
      leaving.delete(id);
      socket.destroyed = !response.writableFinished;
      if (!request.destroyed) request.destroy();
      socket.emit('close', false);
    });
    if (request.headers.expect !== undefined && /^100-continue$/i.test(request.headers.expect) && this.listenerCount('checkContinue')) return this.emit('checkContinue', request, response);
    if (request.headers.expect !== undefined && !/^100-continue$/i.test(request.headers.expect) && this.listenerCount('checkExpectation')) return this.emit('checkExpectation', request, response);
    if (!this.emit('request', request, response)) response.end();
  }
  #upgrade(id, request, peer, secure, certificate) {
    const respond = (head, rest) => {
      const [first, ...lines] = head.split('\r\n'), status = Number(first.split(' ')[1]);
      const headers = lines.map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim()]);
      const joined = Buffer.from(headers.filter(([name]) => status === 101 || !/^(content-length|connection|transfer-encoding)$/i.test(name)).map(([name, value]) => `${name}\0${value}\0`).join(''), 'latin1');
      if (status === 101) { __bao_respond(id, 101 + host.RAW, joined); return true; }
      connections.delete(-id);
      __bao_respond(id, status, joined, rest);
      return false;
    };
    const socket = new net.Socket({ id: -id, peer, head: respond, allowHalfOpen: true });
    if (secure) require('tls')._describe(socket, certificate ? [Buffer.from(certificate, 'hex')] : []);
    request.socket = request.connection = socket;
    request.complete = true;
    request.push(null);
    this.emit('upgrade', request, socket, Buffer.alloc(0));
  }
  close(callback) {
    if (!this.#id) {
      if (callback) process.nextTick(callback, coded('ERR_SERVER_NOT_RUNNING', 'Server is not running.'));
      return this;
    }
    if (callback) this.once('close', callback);
    this.#start?.();
    const id = this.#id;
    this.#id = 0;
    if (typeof this.#address === 'string') host.removeSocket(socketPath(this.#address));
    host.stop(id).then(() => { host.servers.delete(id); this.emit('close'); });
    return this;
  }
  // Connections without a request end by themselves when the server is closed.
  // A request that was on its way when it was closed is cut off when it comes.
  closeAllConnections() {
    this.#cut = true;
    if (this.#id) setImmediate(() => { if (this.#id) this.#cut = false; });
    for (const response of this.#pending) response.destroy();
  }
  closeIdleConnections() {}
  get listening() { return this.#id !== 0; }
  address() { return this.#id ? this.#address : null; }
  setTimeout(ms, callback) { this.timeout = ms; return this; }
  getConnections(callback) { process.nextTick(callback, null, 0); return this; }
  ref() { return this; }
  unref() { return this; }
  [Symbol.asyncDispose]() { return new Promise((resolve) => this.close(() => resolve())); }
}

// ---- The client

class Agent extends EventEmitter {
  constructor(options = {}) {
    super();
    this.options = { ...options };
    this.keepAlive = !!options.keepAlive;
    this.keepAliveMsecs = options.keepAliveMsecs ?? 1000;
    this.maxSockets = options.maxSockets ?? Infinity;
    this.maxFreeSockets = options.maxFreeSockets ?? 256;
    this.maxTotalSockets = options.maxTotalSockets ?? Infinity;
    this.scheduling = options.scheduling ?? 'lifo';
    this.defaultPort = 80;
    this.protocol = 'http:';
    this.sockets = {};
    this.freeSockets = {};
    this.requests = {};
  }
  getName(options = {}) { return `${options.host || 'localhost'}:${options.port || ''}:${options.localAddress || ''}${options.family === 4 || options.family === 6 ? `:${options.family}` : ''}${options.socketPath ? `:${options.socketPath}` : ''}`; }
  createConnection(options, callback) { return net.connect(options, callback); }
  addRequest(request, options, port, localAddress) {
    if (typeof options === 'string') options = { host: options, port, localAddress }; // the old form
    options = { ...options, ...this.options };
    if (options.socketPath) options.path = options.socketPath;
    else delete options.path;
    const name = this.getName(options), free = this.freeSockets[name];
    while (free?.length) {
      const socket = free.pop();
      if (!free.length) delete this.freeSockets[name];
      if (socket.destroyed || !socket.writable) continue;
      socket.ref();
      request.reusedSocket = true;
      this.#use(socket, name, request);
      return;
    }
    if ((this.sockets[name]?.length ?? 0) >= this.maxSockets) { (this.requests[name] ??= []).push([request, options]); return; }
    let given = false;
    const done = (error, socket) => {
      if (given) return;
      given = true;
      if (error) return request.destroy(error);
      socket.on('close', () => this.#gone(socket, name));
      this.#use(socket, name, request);
    };
    const socket = this.createConnection(options, done);
    if (socket) done(null, socket);
  }
  #use(socket, name, request) { (this.sockets[name] ??= []).push(socket); request.onSocket(socket); }
  #drop(list, name, socket) {
    const at = list[name]?.indexOf(socket) ?? -1;
    if (at < 0) return;
    list[name].splice(at, 1);
    if (!list[name].length) delete list[name];
  }
  #gone(socket, name) {
    this.#drop(this.sockets, name, socket);
    this.#drop(this.freeSockets, name, socket);
    this.#next(name);
  }
  #next(name) {
    const waiting = this.requests[name]?.shift();
    if (!this.requests[name]?.length) delete this.requests[name];
    if (waiting) this.addRequest(...waiting);
  }
  // A request is over and its connection can be used again.
  _release(socket, options) {
    options = { ...options, ...this.options };
    if (options.socketPath) options.path = options.socketPath;
    const name = this.getName(options);
    this.#drop(this.sockets, name, socket);
    if (this.requests[name]?.length) {
      const [request] = this.requests[name].shift();
      return this.#use(socket, name, request);
    }
    if (!this.keepAlive || (this.freeSockets[name]?.length ?? 0) >= this.maxFreeSockets) return void socket.end();
    socket.unref();
    (this.freeSockets[name] ??= []).push(socket);
    this.emit('free', socket, options);
  }
  destroy() { for (const list of [this.freeSockets, this.sockets]) for (const all of Object.values(list)) for (const socket of [...all]) socket.destroy(); }
}

// Reads one answer off a socket after another.
class AnswerReader {
  #buffer = Buffer.alloc(0); #state = 'head'; #left = 0; #events;
  constructor(events) { this.#events = events; }
  get rest() { return this.#buffer; }
  feed(data) {
    this.#buffer = this.#buffer.length ? Buffer.concat([this.#buffer, data]) : data;
    while (this.#step());
  }
  #line() {
    const at = this.#buffer.indexOf('\n');
    if (at < 0) {
      if (this.#buffer.length > 262144) throw coded('HPE_HEADER_OVERFLOW', 'Parse Error: Header overflow');
      return null;
    }
    const line = this.#buffer.latin1Slice(0, at > 0 && this.#buffer[at - 1] === 13 ? at - 1 : at);
    this.#buffer = this.#buffer.subarray(at + 1);
    return line;
  }
  #lines = [];
  #step() {
    if (this.#state === 'head' || this.#state === 'trailer') {
      const line = this.#line();
      if (line === null) return false;
      if (line !== '') { this.#lines.push(line); return true; }
      const lines = this.#lines;
      this.#lines = [];
      if (this.#state === 'trailer') return this.#end();
      if (!lines.length) return true;
      const first = /^HTTP\/(\d)\.(\d) (\d{3}) ?(.*)$/.exec(lines[0]);
      if (!first) throw coded('HPE_INVALID_CONSTANT', 'Parse Error: Expected HTTP/');
      const raw = [];
      for (const text of lines.slice(1)) {
        const at = text.indexOf(':');
        if (at <= 0) throw coded('HPE_INVALID_HEADER_TOKEN', 'Parse Error: Invalid header token');
        raw.push(text.slice(0, at), text.slice(at + 1).trim());
      }
      const headers = headersOf(raw), length = this.#events.head(Number(first[3]), first[4], raw, headers, `${first[1]}.${first[2]}`);
      if (length === 'next') return true;
      if (length === 'stop') { this.#state = 'stopped'; return false; }
      if (length === 'none') return this.#end();
      if (/\bchunked\s*$/i.test(headers['transfer-encoding'] ?? '')) this.#state = 'size';
      else if (headers['content-length'] !== undefined) {
        if (!/^\d+$/.test(headers['content-length'])) throw coded('HPE_INVALID_CONTENT_LENGTH', 'Parse Error: Invalid character in Content-Length');
        this.#left = Number(headers['content-length']);
        if (!this.#left) return this.#end();
        this.#state = 'length';
      } else this.#state = 'close';
      return true;
    }
    if (this.#state === 'size') {
      const line = this.#line();
      if (line === null) return false;
      if (!/^[\da-f]+\s*(;|$)/i.test(line)) throw coded('HPE_INVALID_CHUNK_SIZE', 'Parse Error: Invalid character in chunk size');
      this.#left = parseInt(line, 16);
      this.#state = this.#left ? 'chunk' : 'trailer';
      return true;
    }
    if (this.#state === 'chunk end') {
      if (this.#line() === null) return false;
      this.#state = 'size';
      return true;
    }
    if (!this.#buffer.length || this.#state === 'stopped') return false;
    const take = this.#state === 'close' ? this.#buffer.length : Math.min(this.#left, this.#buffer.length);
    this.#events.data(this.#buffer.subarray(0, take));
    this.#buffer = this.#buffer.subarray(take);
    if (this.#state === 'close') return false;
    this.#left -= take;
    if (this.#left) return false;
    if (this.#state === 'length') return this.#end();
    this.#state = 'chunk end';
    return true;
  }
  #end() { this.#state = 'stopped'; this.#events.end(); return false; }
  // The connection is over: whether that is a proper end.
  finish() {
    if (this.#state === 'close') { this.#end(); return true; }
    return this.#state === 'stopped';
  }
}

function ClientRequest(input, options, callback) {
  if (!(this instanceof ClientRequest)) return new ClientRequest(input, options, callback);
  OutgoingMessage.call(this, { autoDestroy: false });
  if (typeof input === 'string' || input instanceof URL) {
    const url = new URL(input);
    input = {
      protocol: url.protocol, hostname: url.hostname.replace(/^\[|\]$/g, ''), path: url.pathname + url.search, ...(url.port && { port: Number(url.port) }),
      ...((url.username || url.password) && { auth: `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}` }),
    };
  } else [options, callback] = [undefined, typeof options === 'function' ? options : callback];
  if (typeof options === 'function') [options, callback] = [undefined, options];
  options = { ...input, ...options };
  const agent = options.agent === false ? new (options._agent?.constructor ?? Agent)() : options.agent ?? options._agent ?? module.exports.globalAgent;
  const protocol = options.protocol ?? agent.protocol ?? 'http:';
  if (agent.protocol && protocol !== agent.protocol) throw coded('ERR_INVALID_PROTOCOL', `Protocol "${protocol}" not supported. Expected "${agent.protocol}"`, TypeError);
  const defaultPort = options.defaultPort ?? agent.defaultPort ?? 80;
  this.agent = agent;
  this.protocol = protocol;
  this.host = options.hostname ?? options.host ?? 'localhost';
  this.path = options.path ?? '/';
  if (/[^\x21-\xff]/.test(this.path)) throw coded('ERR_UNESCAPED_CHARACTERS', 'Request path contains unescaped characters', TypeError);
  this.method = String(options.method ?? 'GET').toUpperCase();
  validateHeaderName(this.method, 'Method');
  this.aborted = this.reusedSocket = false;
  this.res = null;
  this._options = { ...options, host: this.host, port: Number(options.port || defaultPort) };
  if (Array.isArray(options.headers)) for (let i = 0; i + 1 < options.headers.length; i += 2) this.appendHeader(options.headers[i], options.headers[i + 1]);
  else for (const [name, value] of Object.entries(options.headers ?? {})) if (value !== undefined) this.setHeader(name, value);
  if (!this.hasHeader('host') && options.setHost !== false) {
    const name = net.isIPv6(this.host) ? `[${this.host}]` : this.host;
    this.setHeader('Host', this._options.port === defaultPort ? name : `${name}:${this._options.port}`);
  }
  if (protocol === 'https:') this._options.servername ??= net.isIP(this.host) ? this.host : String(this.getHeader('host') ?? this.host).replace(/:\d+$/, '');
  if (options.auth && !this.hasHeader('authorization')) this.setHeader('Authorization', `Basic ${Buffer.from(options.auth).toString('base64')}`);
  if (callback) this.once('response', callback);
  if (options.timeout) this.setTimeout(options.timeout);
  if (options.signal) {
    const stop = () => this.destroy(Object.assign(new Error('The operation was aborted', { cause: options.signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' }));
    if (options.signal.aborted) process.nextTick(stop);
    else { options.signal.addEventListener('abort', stop, { once: true }); this.once('close', () => options.signal.removeEventListener('abort', stop)); }
  }
  if (options.createConnection) {
    const connection = { ...this._options, ...(options.socketPath ? { path: options.socketPath } : {}) };
    if (!options.socketPath) delete connection.path;
    const given = (error, socket) => (error ? this.destroy(error) : this.onSocket(socket));
    const socket = options.createConnection(connection, given);
    if (socket) this.onSocket(socket);
    this._own = true;
  } else agent.addRequest(this, this._options);
}
inherit(ClientRequest, OutgoingMessage, {
  onSocket(socket) {
    if (this.destroyed) return void (this._own ? socket.destroy() : this.agent._release(socket, this._options));
    this.socket = socket;
    process.nextTick(() => {
      if (this.destroyed) return;
      this.emit('socket', socket);
      if (this._timeout) this._watch();
      this._ready?.();
    });
    const reader = new AnswerReader({
      head: (status, message, raw, headers, version) => {
        if (status === 100) { this.emit('continue'); return 'next'; }
        if (status > 100 && status < 200 && status !== 101) { this.emit('information', { statusCode: status, statusMessage: message, headers, rawHeaders: raw, httpVersion: version }); return 'next'; }
        const response = this.res = new IncomingMessage(socket);
        Object.assign(response, { statusCode: status, statusMessage: message, rawHeaders: raw, httpVersion: version, req: this });
        response._headers = headers;
        if (status === 101 || (this.method === 'CONNECT' && status < 300)) {
          this._upgraded = true;
          return 'stop';
        }
        this._keepOpen = !/\bclose\b/i.test(headers.connection ?? '') && version === '1.1' && !/\bclose\b/i.test(this.getHeader('connection') ?? '');
        response._more = () => socket.resume();
        response._stop = (error) => { if (!response.complete) socket.destroy(error); };
        if (!this.emit('response', response)) response.resume();
        return this.method === 'HEAD' || status === 204 || status === 304 ? 'none' : undefined;
      },
      data: (chunk) => { if (!this.res.push(chunk)) socket.pause(); },
      end: () => { this.res.complete = true; this.res.push(null); this._answered = true; over(); },
    });
    const listeners = {
      data: (chunk) => {
        try { reader.feed(chunk); } catch (error) { return void socket.destroy(error); }
        if (this._upgraded) {
          detach();
          const type = this.method === 'CONNECT' ? 'connect' : 'upgrade';
          socket.pause();
          this.res.complete = true;
          if (!this.emit(type, this.res, socket, reader.rest)) socket.destroy();
          else socket.resume();
          this.emit('close');
        }
      },
      end: () => {
        if (!reader.finish()) socket.destroy(this.res ? undefined : coded('ECONNRESET', 'socket hang up'));
      },
      error: (error) => {
        this._failed = true;
        if (this.res && !this.res.complete) this.res.destroy(coded('ECONNRESET', 'aborted'));
        else this.destroy(error);
      },
      close: () => {
        if (this._answered || this._failed) return;
        reader.finish();
        if (this.res && !this.res.complete) {
          this.res.aborted = true;
          this.res.emit('aborted');
          this.res.destroy(coded('ECONNRESET', 'aborted'));
        } else if (!this.res) this.destroy(coded('ECONNRESET', 'socket hang up'));
      },
      timeout: () => this.emit('timeout'),
    };
    const detach = () => { for (const [name, listener] of Object.entries(listeners)) socket.removeListener(name, listener); };
    // The connection is free when the answer has come and the request is all sent.
    const over = () => {
      if (!this._answered || this._over) return;
      if (!this.writableFinished && this._keepOpen) return void this.once('finish', over);
      this._over = true;
      detach();
      socket.setTimeout(0);
      if (this._own || !this._keepOpen) { socket.on('error', () => {}); socket.end(); if (!this._keepOpen) socket.resume(); }
      else {
        const idle = () => socket.destroy();
        socket.once('error', idle);
        socket.removeListener('error', idle);
        socket.on('error', () => {});
        this.agent._release(socket, this._options);
      }
      process.nextTick(() => { if (!this.destroyed) this.destroy(); });
    };
    for (const [name, listener] of Object.entries(listeners)) socket.on(name, listener);
  },
  _headText() {
    this.headersSent = true;
    if (this._last && !this.hasHeader('content-length') && !this.hasHeader('transfer-encoding')) {
      if (this._size || !['GET', 'HEAD', 'DELETE', 'OPTIONS', 'TRACE', 'CONNECT'].includes(this.method)) this._fields.set('content-length', ['Content-Length', this._size]);
    } else if (!this._last && !this.hasHeader('content-length') && !this.hasHeader('transfer-encoding')) this._fields.set('transfer-encoding', ['Transfer-Encoding', 'chunked']);
    if (!this.hasHeader('connection')) this._fields.set('connection', ['Connection', this.agent.keepAlive && !this._own ? 'keep-alive' : 'close']);
    this._chunked = /\bchunked\b/i.test(this.getHeader('transfer-encoding') ?? '');
    return Buffer.from(`${this.method} ${this.path} HTTP/1.1\r\n${this._lines().map(([name, value]) => `${name}: ${value}\r\n`).join('')}\r\n`, 'latin1');
  },
  // Runs `send` once there is a connection.
  _when(send) {
    if (this.socket) return send();
    this._ready = () => { this._ready = undefined; send(); };
  },
  _frame(chunks) {
    const size = chunks.reduce((n, c) => n + c.length, 0);
    if (!size) return [];
    return this._chunked ? [Buffer.from(`${size.toString(16)}\r\n`), ...chunks, Buffer.from('\r\n')] : chunks;
  },
  flushHeaders() {
    if (this._begun) return;
    this._begun = true;
    this._when(() => { this.socket.write(this._headText()); });
  },
  _write(chunk, encoding, callback) { this._writev([{ chunk, encoding }], callback); },
  _writev(chunks, callback) {
    chunks = chunks.map(({ chunk }) => chunk);
    if (!this._begun && this._last && !this._writableState.buffer.length) { for (const chunk of chunks) this._keep(chunk); return callback(); }
    this._when(() => {
      const parts = this._begun ? [] : [this._headText(), ...this._frame(this._parts.splice(0))];
      this._begun = true;
      this.socket.write(Buffer.concat([...parts, ...this._frame(chunks)]), () => callback());
    });
  },
  _final(callback) {
    this._when(() => {
      const parts = this._begun ? [] : [this._headText(), ...this._frame(this._parts.splice(0))];
      this._begun = true;
      if (this._chunked) parts.push(Buffer.from('0\r\n\r\n'));
      if (parts.length) this.socket.write(Buffer.concat(parts));
      callback();
    });
  },
  _destroy(error, callback) {
    if (!this._answered) {
      this.socket?.destroy(this._failed ? undefined : error);
      if (!this.res && !error && !this._upgraded && !(this.aborted && !this.socket)) error = coded('ECONNRESET', 'socket hang up');
      if (this.res && !this.res.destroyed) this.res.destroy(error);
    }
    this._failed = true;
    callback(error);
  },
  abort() { if (this.aborted) return; this.aborted = true; process.nextTick(() => this.emit('abort')); this.destroy(); },
  setTimeout(ms, callback) {
    if (callback) this.once('timeout', callback);
    this._timeout = ms;
    if (this.socket) this._watch();
    return this;
  },
  _watch() { this.socket.setTimeout(this._timeout); },
  setNoDelay() {}, setSocketKeepAlive() {},
});

const request = (...args) => new ClientRequest(...args);
const get = (...args) => { const sent = request(...args); sent.end(); return sent; };
module.exports = {
  METHODS, STATUS_CODES, IncomingMessage, OutgoingMessage, ServerResponse, Server: callable(Server), ClientRequest, Agent: callable(Agent), createServer: (options, listener) => new Server(options, listener),
  request, get, validateHeaderName, validateHeaderValue, maxHeaderSize: 16384, globalAgent: new Agent({ keepAlive: true, scheduling: 'lifo', timeout: 5000 }),
  WebSocket: globalThis.WebSocket, CloseEvent: globalThis.CloseEvent, MessageEvent: globalThis.MessageEvent, setMaxIdleHTTPParsers() {},
};
