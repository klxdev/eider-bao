// node:_http_server. HTTP/1.1 on the connections of node:net, or of anything that is a Duplex.
const net = require('net');
const { Duplex } = require('stream');
const { OutgoingMessage, kOutHeaders, kNeedDrain, kUniqueHeaders, parseUniqueHeadersOption, validateHeaderName, validateHeaderValue } = require('_http_outgoing');
const { IncomingMessage } = require('_http_incoming');
const { parsers, freeParser, HTTPParser, kIncomingMessage, chunkExpression, continueExpression, validationOf, prepareError, _checkInvalidHeaderChar: isInvalid, CRLF } = require('_http_common');
const { channel } = require('diagnostics_channel');
const { check, timed } = globalThis.__bao_internal;
const kTimed = Symbol('timed');

const STATUS_CODES = {
  100: 'Continue', 101: 'Switching Protocols', 102: 'Processing', 103: 'Early Hints', 200: 'OK', 201: 'Created', 202: 'Accepted', 203: 'Non-Authoritative Information', 204: 'No Content', 205: 'Reset Content', 206: 'Partial Content', 207: 'Multi-Status', 208: 'Already Reported', 226: 'IM Used',
  300: 'Multiple Choices', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 305: 'Use Proxy', 307: 'Temporary Redirect', 308: 'Permanent Redirect',
  400: 'Bad Request', 401: 'Unauthorized', 402: 'Payment Required', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable', 407: 'Proxy Authentication Required', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 411: 'Length Required', 412: 'Precondition Failed', 413: 'Payload Too Large', 414: 'URI Too Long', 415: 'Unsupported Media Type', 416: 'Range Not Satisfiable', 417: 'Expectation Failed', 418: "I'm a Teapot", 421: 'Misdirected Request', 422: 'Unprocessable Entity', 423: 'Locked', 424: 'Failed Dependency', 425: 'Too Early', 426: 'Upgrade Required', 428: 'Precondition Required', 429: 'Too Many Requests', 431: 'Request Header Fields Too Large', 451: 'Unavailable For Legal Reasons',
  500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout', 505: 'HTTP Version Not Supported', 506: 'Variant Also Negotiates', 507: 'Insufficient Storage', 508: 'Loop Detected', 509: 'Bandwidth Limit Exceeded', 510: 'Not Extended', 511: 'Network Authentication Required',
};
const make = (code, message, Type = Error) => check.make(Type, code, message);
const kServerResponse = Symbol('ServerResponse'), kConnections = Symbol('http.server.connections'), kConnectionsCheckingInterval = Symbol('http.server.connectionsCheckingInterval'), kState = Symbol('state');
const told = { start: channel('http.server.request.start'), created: channel('http.server.response.created'), finish: channel('http.server.response.finish') };

// ---- The answer

function ServerResponse(request, options) {
  if (!(this instanceof ServerResponse)) return new ServerResponse(request, options);
  OutgoingMessage.call(this, options);
  if (request.method === 'HEAD') this._hasBody = false;
  this.req = request;
  this.sendDate = true;
  this._sent100 = this._expect_continue = false;
  if (request.httpVersionMajor < 1 || (request.httpVersionMajor === 1 && request.httpVersionMinor < 1)) {
    this.useChunkedEncodingByDefault = chunkExpression.test(request.headers.te);
    this.shouldKeepAlive = false;
  }
  if (options?.rejectNonStandardBodyWrites) this.rejectNonStandardBodyWrites = true;
  if (told.created.hasSubscribers) told.created.publish({ request, response: this });
  this[kTimed] = timed('http', 'HttpRequest', () => ({ req: { method: request.method, url: request.url, headers: request.headers } }));
}
Object.setPrototypeOf(ServerResponse.prototype, OutgoingMessage.prototype);
Object.setPrototypeOf(ServerResponse, OutgoingMessage);
function onResponseClose() {
  const response = this._httpMessage;
  if (!response) return;
  response.destroyed = response._closed = true;
  response.emit('close');
}
const linkOf = (value) => {
  const one = (link) => { if (typeof link !== 'string' || isInvalid(link) || !/^(?:<[^>]*>)(?:\s*;\s*[^;"\s]+(?:=(")?[^;"\s]*\1)?)*$/.test(link)) throw check.invalidValue('hints', link, 'must be an array or string of format "</styles.css>; rel=preload; as=style"'); return link; };
  if (typeof value === 'string') return one(value);
  if (Array.isArray(value)) return value.map(one).join(', ');
  throw check.invalidValue('hints', value, 'must be an array or string of format "</styles.css>; rel=preload; as=style"');
};
const responseMembers = {
  statusCode: 200,
  statusMessage: undefined,
  _finish() {
    this[kTimed]?.({ res: { statusCode: this.statusCode, statusMessage: this.statusMessage, headers: this.getHeaders() } });
    OutgoingMessage.prototype._finish.call(this);
  },
  assignSocket(socket) {
    if (socket._httpMessage) throw make('ERR_HTTP_SOCKET_ASSIGNED', 'Socket already assigned');
    socket._httpMessage = this;
    if (!socket[kState]) socket.on('close', onResponseClose);
    this.socket = socket;
    this.emit('socket', socket);
    this._flush();
  },
  detachSocket(socket) {
    if (!socket[kState]) socket.removeListener('close', onResponseClose);
    socket._httpMessage = null;
    this.socket = null;
  },
  // Lines ahead of the answer.
  _ahead(status, headers, callback) {
    let head = `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? 'unknown'}\r\n`;
    const add = (name, value) => { validateHeaderName(name); for (const one of [value].flat()) { validateHeaderValue(name, one); head += `${name}: ${one}\r\n`; } };
    if (Array.isArray(headers)) { if (headers.length % 2 && !Array.isArray(headers[0])) throw check.invalidValue('headers', headers); if (Array.isArray(headers[0])) for (const [name, value] of headers) add(name, value); else for (let i = 0; i < headers.length; i += 2) add(headers[i], headers[i + 1]); }
    else for (const name of Object.keys(headers ?? {})) add(name, headers[name]);
    this._writeRaw(`${head}\r\n`, 'latin1', callback);
  },
  writeContinue(callback) { this._ahead(100, undefined, callback); this._sent100 = true; },
  writeProcessing(callback) { this._ahead(102, undefined, callback); },
  writeInformation(status, headers, callback) {
    if (typeof headers === 'function') [headers, callback] = [undefined, headers];
    if (this._header) throw make('ERR_HTTP_HEADERS_SENT', 'Cannot write headers after they are sent to the client');
    check.integer(status, 'statusCode', 100, 199);
    if (status === 101) throw make('ERR_HTTP_INVALID_STATUS_CODE', `Invalid status code: ${status}`, RangeError);
    if (headers !== undefined && headers !== null && !Array.isArray(headers)) check.object(headers, 'headers');
    this._ahead(status, headers, callback);
    if (status === 100) this._sent100 = true;
  },
  writeEarlyHints(hints, callback) {
    check.object(hints, 'hints');
    if (hints.link === null || hints.link === undefined) return;
    const link = linkOf(hints.link);
    if (!link.length) return;
    this._ahead(103, { Link: link, ...Object.fromEntries(Object.entries(hints).filter(([name]) => name !== 'link')) }, callback);
  },
  _implicitHeader() { this.writeHead(this.statusCode); },
  writeHead(status, message, headers) {
    if (this._header) throw make('ERR_HTTP_HEADERS_SENT', 'Cannot write headers after they are sent to the client');
    const given = status;
    status |= 0;
    if (status < 100 || status > 999) throw make('ERR_HTTP_INVALID_STATUS_CODE', `Invalid status code: ${typeof given === 'string' ? given : globalThis.__bao_internal.inspect(given)}`, RangeError);
    if (typeof message === 'string') this.statusMessage = message;
    else { this.statusMessage ||= STATUS_CODES[status] || 'unknown'; headers ??= message; }
    this.statusCode = status;
    if (Array.isArray(headers) && !Array.isArray(headers[0]) && headers.length % 2) throw check.invalidValue('headers', headers);
    if (this[kOutHeaders]) {
      if (Array.isArray(headers)) {
        // These replace what was set before, but not each other.
        const pairs = Array.isArray(headers[0]) ? headers : Array.from({ length: headers.length / 2 }, (_, i) => [headers[2 * i], headers[2 * i + 1]]);
        for (const [name] of pairs) this.removeHeader(String(name));
        for (const [name, value] of pairs) if (name) this.appendHeader(name, value);
      } else if (headers) for (const name of Object.keys(headers)) if (name) this.setHeader(name, headers[name]);
      headers = this[kOutHeaders];
    }
    if (isInvalid(this.statusMessage)) throw make('ERR_INVALID_CHAR', 'Invalid character in statusMessage', TypeError);
    if (status === 204 || status === 304 || status < 200) this._hasBody = false; // RFC 9110, 6.4.1
    // The client may still send the body that it was not asked for.
    if (this._expect_continue && !this._sent100) this.shouldKeepAlive = false;
    this._storeHeader(`HTTP/1.1 ${status} ${this.statusMessage}\r\n`, headers);
    return this;
  },
};
responseMembers.writeHeader = responseMembers.writeHead;
for (const [name, property] of Object.entries(Object.getOwnPropertyDescriptors(responseMembers))) Object.defineProperty(ServerResponse.prototype, name, { ...property, enumerable: false });
Object.defineProperty(ServerResponse.prototype, 'constructor', { value: ServerResponse, writable: true, configurable: true });

// ---- The server

// Options that http and https have in common, onto the server.
function storeHTTPOptions(options) {
  this[kIncomingMessage] = options.IncomingMessage ?? IncomingMessage;
  this[kServerResponse] = options.ServerResponse ?? ServerResponse;
  const integer = (name) => { if (options[name] !== undefined) check.integer(options[name], name, 0); return options[name]; };
  const boolean = (name, fallback) => { if (options[name] !== undefined) check.boolean(options[name], `options.${name}`); return options[name] ?? fallback; };
  this.maxHeaderSize = integer('maxHeaderSize');
  const { insecure, loose } = validationOf(options);
  this.insecureHTTPParser = insecure;
  this._loose = loose;
  this.requestTimeout = integer('requestTimeout') ?? 300000;
  this.headersTimeout = integer('headersTimeout') ?? Math.min(60000, this.requestTimeout || 60000);
  if (this.requestTimeout > 0 && this.headersTimeout > 0 && this.headersTimeout > this.requestTimeout) throw check.outOfRange('headersTimeout', '<= requestTimeout', options.headersTimeout);
  this.keepAliveTimeout = integer('keepAliveTimeout') ?? 5000;
  this.keepAliveTimeoutBuffer = integer('keepAliveTimeoutBuffer') ?? 1000;
  this.connectionsCheckingInterval = integer('connectionsCheckingInterval') ?? 30000;
  this.requireHostHeader = boolean('requireHostHeader', true);
  this.joinDuplicateHeaders = boolean('joinDuplicateHeaders');
  this.rejectNonStandardBodyWrites = boolean('rejectNonStandardBodyWrites', false);
  this.optimizeEmptyRequests = boolean('optimizeEmptyRequests', false);
  if (options.shouldUpgradeCallback !== undefined) check.function(options.shouldUpgradeCallback, 'options.shouldUpgradeCallback');
  this.shouldUpgradeCallback = options.shouldUpgradeCallback ?? function (request) { return this.listenerCount('upgrade') > 0; };
  this[kUniqueHeaders] = parseUniqueHeadersOption(options.uniqueHeaders);
  this[kConnections] = new Set();
  this.httpAllowHalfOpen = false;
  this.timeout = 0;
  this.maxHeadersCount = null;
  this.maxRequestsPerSocket = 0;
}
// Looks from time to time for clients that take too long.
function setupConnectionsTracking() {
  this[kCut] = false;
  this[kConnections] ??= new Set();
  if (this[kConnectionsCheckingInterval]) clearInterval(this[kConnectionsCheckingInterval]);
  this[kConnectionsCheckingInterval] = setInterval(checkConnections.bind(this), this.connectionsCheckingInterval).unref();
}
function checkConnections() {
  const now = performance.now(), { headersTimeout, requestTimeout } = this;
  if (!headersTimeout && !requestTimeout) return;
  for (const state of this[kConnections]) {
    if (!state.began) continue;
    const time = now - state.began;
    if ((headersTimeout > 0 && !state.headed && time > headersTimeout) || (requestTimeout > 0 && time > requestTimeout)) onError.call(state.socket, make('ERR_HTTP_REQUEST_TIMEOUT', 'Request timeout'));
  }
}
const kCut = Symbol('cut');
function httpServerPreClose(server) {
  // One that has yet to ask for something may be about to.
  for (const state of [...server[kConnections] ?? []]) if (state.used) closeIdle(state);
  clearInterval(server[kConnectionsCheckingInterval]);
}
// What is still being sent of an answer that is complete goes out first.
const closeIdle = ({ socket, parser }) => {
  if ((socket._httpMessage && !socket._httpMessage.finished) || parser.busy) return;
  if (socket.writableLength) socket.destroySoon(); else socket.destroy();
};
const serverMembers = {
  setTimeout(ms, callback) {
    this.timeout = ms;
    if (callback) this.on('timeout', callback);
    return this;
  },
  closeAllConnections() { this[kCut] = true; for (const { socket } of [...this[kConnections] ?? []]) socket.destroy(); },
  closeIdleConnections() {
    for (const state of [...this[kConnections] ?? []]) closeIdle(state);
  },
  [Symbol.for('nodejs.rejection')](error, event, ...args) {
    if (event !== 'request') return net.Server.prototype[Symbol.for('nodejs.rejection')].call(this, error, event, ...args);
    const [, response] = args;
    if (!response.headersSent && !response.writableEnded) {
      for (const name of response.getHeaderNames()) response.removeHeader(name);
      response.statusCode = 500;
      response.end(STATUS_CODES[500]);
    } else response.destroy();
  },
};
const equip = (Type) => { for (const key of Reflect.ownKeys(serverMembers)) Object.defineProperty(Type.prototype, key, { value: serverMembers[key], writable: true, configurable: true }); };

class Server extends net.Server {
  constructor(options, listener) {
    if (typeof options === 'function') [options, listener] = [{}, options];
    else if (options === undefined || options === null) options = {};
    else check.object(options, 'options');
    super({ ...options, allowHalfOpen: true, noDelay: options.noDelay ?? true });
    storeHTTPOptions.call(this, options);
    if (listener) this.on('request', listener);
    this.on('connection', connectionListener);
    this.on('listening', setupConnectionsTracking);
  }
  close(callback) { httpServerPreClose(this); return super.close(callback); }
}
equip(Server);

// ---- A connection

const hangUp = (message) => Object.assign(new Error(message), { code: 'ECONNRESET' });
function connectionListener(socket) {
  const server = this;
  // It was on its way when the server closed them all.
  if (server[kCut] && !server.listening) return void socket.destroy();
  socket.server = server; // also when it is a program that says there is a connection
  const parser = parsers.alloc();
  const state = {
    server, socket, parser, incoming: [], outgoing: [], waiting: 0, requests: 0, keeping: false, paused: false,
    began: performance.now(), headed: false, // the message that is coming in
  };
  server[kConnections]?.add(state);
  socket[kState] = state;
  if (server.timeout && typeof socket.setTimeout === 'function') socket.setTimeout(server.timeout);
  socket.on('timeout', onTimeout);
  parser.initialize(HTTPParser.REQUEST, undefined, server.maxHeaderSize || 0, server.insecureHTTPParser ?? server._loose);
  parser.socket = socket;
  socket.parser = parser;
  if (typeof server.maxHeadersCount === 'number') parser.maxHeaderPairs = server.maxHeadersCount << 1;
  parser.onIncoming = (request, keeps) => onIncoming(state, request, keeps);
  Object.assign(state, {
    data: (bytes) => {
      state.began ||= performance.now();
      onExecuted(state, parser.execute(bytes), bytes);
    },
    end: () => {
      const error = parser.finish();
      if (error) return onError.call(socket, error);
      if (!server.httpAllowHalfOpen) { abortAll(state); socket.end(); }
      else if (state.outgoing.length) state.outgoing.at(-1)._last = true;
      else if (socket._httpMessage) socket._httpMessage._last = true;
      else socket.end();
    },
    close: () => {
      for (const response of state.outgoing.splice(0)) { response.destroyed = response._closed = true; response.emit('close'); }
      server[kConnections]?.delete(state);
      if (socket.parser === parser) freeParser(parser, null, socket);
      abortAll(state);
    },
    drain: () => onDrain(state),
  });
  socket.on('close', onResponseClose);
  for (const name of ['data', 'end', 'close', 'drain']) socket.on(name, state[name]);
  socket.on('error', onError);
  socket.setEncoding = noEncoding;
}
function noEncoding() { throw make('ERR_HTTP_SOCKET_ENCODING', 'Changing the socket encoding is not allowed per RFC7230 Section 3.'); }
const abortAll = (state) => { while (state.incoming.length) state.incoming.shift().destroy(hangUp('aborted')); };
function onTimeout() {
  const { server } = this[kState], request = this.parser?.incoming, response = this._httpMessage;
  const heard = [request && !request.complete && request.emit('timeout', this), response?.emit('timeout', this), server.emit('timeout', this)];
  if (!heard.some(Boolean)) this.destroy();
}
const ANSWERS = { HPE_HEADER_OVERFLOW: 431, HPE_CHUNK_EXTENSIONS_OVERFLOW: 413, ERR_HTTP_REQUEST_TIMEOUT: 408 };
function onError(error) {
  // Only the first counts.
  this.removeListener('error', onError);
  if (!this.listenerCount('error')) this.on('error', () => {});
  const state = this[kState];
  if (state?.server.emit('clientError', error, this)) return;
  if (this.writable && !this._httpMessage?._headerSent) {
    const status = ANSWERS[error.code] ?? 400;
    if (state) for (const name of ['data', 'end']) this.removeListener(name, state[name]);
    this.end(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\n\r\n`, 'latin1', () => this.destroy(error));
    this.resume?.();
    return;
  }
  this.destroy(error);
}
const onExecuted = (state, taken, bytes) => {
  const { socket, parser, server } = state;
  if (taken instanceof Error) {
    prepareError(taken, parser, bytes);
    return onError.call(socket, taken);
  }
  const request = parser.incoming;
  if (request?.upgrade && socket.parser === parser) return leave(state, request, bytes.subarray(taken));
  if (!parser.busy) { state.began = 0; state.headed = false; }
  else {
    // The next one has begun behind one that is all there.
    if (state.headed && parser.inHead) { state.headed = false; state.began = performance.now(); }
    if (state.keeping) stopKeeping(state);
  }
  if (state.paused || state.waiting >= limitOf(socket)) pause(state);
};
const stopKeeping = (state) => { state.keeping = false; state.socket.setTimeout(state.server.timeout || 0); };
const limitOf = (socket) => socket.writableHighWaterMark || 65536;
const pause = (state) => { state.paused = true; state.socket.pause?.(); };
// HTTP is over on this connection: the program has it from here on.
const leave = (state, request, rest) => {
  const { server, socket, parser } = state, event = request.method === 'CONNECT' ? 'connect' : 'upgrade';
  const free = () => {
    for (const name of ['data', 'end', 'close', 'drain']) socket.removeListener(name, state[name]);
    socket.removeListener('close', onResponseClose);
    socket.removeListener('error', onError);
    socket.removeListener('timeout', onTimeout);
    delete socket.setEncoding;
    server[kConnections]?.delete(state);
    freeParser(parser, request, socket);
  };
  if (!server.listenerCount(event)) { free(); return socket.destroy(); }
  if (request.complete) {
    free();
    if (socket._readableState) socket._readableState.flowing = null;
    return server.emit(event, request, socket, rest);
  }
  // The body of the request comes first; what follows it is for the program.
  if (state.after) return;
  // Whoever reads what follows without having looked at the body does not want the body.
  let wanted = false;
  const goOn = () => { if (!wanted) return; if (!request.complete && !request._consumed) request._dump(); socket.resume(); };
  const after = state.after = new Duplex({
    allowHalfOpen: true,
    read() { wanted = true; goOn(); },
    write(chunk, encoding, callback) { socket.write(chunk, encoding, callback); },
    final(callback) { socket.end(callback); },
    destroy(error, callback) { socket.destroy(error); callback(error); },
  });
  for (const name of ['remoteAddress', 'remotePort', 'remoteFamily', 'localAddress', 'localPort', 'encrypted']) if (name in socket) after[name] = socket[name];
  after.setTimeout = (...args) => { socket.setTimeout(...args); return after; };
  after.setNoDelay = (...args) => { socket.setNoDelay(...args); return after; };
  after.setKeepAlive = (...args) => { socket.setKeepAlive(...args); return after; };
  for (const name of ['data', 'end', 'close']) socket.removeListener(name, state[name]);
  socket.removeListener('close', onResponseClose);
  socket.removeListener('error', onError);
  socket.removeListener('timeout', onTimeout);
  server[kConnections]?.delete(state);
  const forward = (bytes) => { if (!after.push(bytes)) socket.pause(); };
  const feed = (bytes) => {
    const taken = parser.execute(bytes);
    if (taken instanceof Error) { request.destroy(taken); return after.destroy(taken); }
    if (request.complete) finish(bytes.subarray(taken)); else if (socket.isPaused?.()) goOn();
  };
  const finish = (left) => {
    socket.removeListener('data', feed);
    socket.on('data', forward);
    freeParser(parser, null, socket);
    if (left.length) forward(left); else socket.resume();
  };
  socket.on('data', feed);
  socket.on('end', () => { if (!request.complete) request.destroy(hangUp('aborted')); after.push(null); });
  socket.on('error', (error) => after.destroy(error));
  socket.on('close', () => { if (!request.complete) request.destroy(hangUp('aborted')); after.destroy(); });
  return server.emit(event, request, after, Buffer.alloc(0));
};
const onDrain = (state) => {
  const { socket } = state;
  if (state.paused && state.waiting < limitOf(socket)) { state.paused = false; socket.resume?.(); }
  const response = socket._httpMessage;
  if (response && !response.finished && response[kNeedDrain]) { response[kNeedDrain] = false; response.emit('drain'); }
};
// A request has begun. Answers what the parser is to do with the rest of it (js/bao/http1.js).
const onIncoming = (state, request, keeps) => {
  const { server, socket } = state;
  state.headed = state.used = true;
  if (state.keeping) stopKeeping(state);
  if (request.upgrade) {
    if (request.method === 'CONNECT') return 2;
    if (server.shouldUpgradeCallback(request)) return 0;
    request.upgrade = false;
  }
  state.incoming.push(request);
  const response = new server[kServerResponse](request, { highWaterMark: socket.writableHighWaterMark, rejectNonStandardBodyWrites: server.rejectNonStandardBodyWrites });
  response._keepAliveTimeout = server.keepAliveTimeout;
  response._maxRequestsPerSocket = server.maxRequestsPerSocket;
  response._state = state;
  response._loose = server._loose;
  response._onPendingData = onPending;
  response._answered = answered;
  request._parser = state.parser;
  if (server[kUniqueHeaders]) response[kUniqueHeaders] = server[kUniqueHeaders];
  response.shouldKeepAlive &&= keeps;
  if (told.start.hasSubscribers) told.start.publish({ request, response, socket, server });
  // Answers go out in the order of the requests.
  if (socket._httpMessage) { state.outgoing.push(response); response._waits = true; } else response.assignSocket(socket);

  if (request.httpVersionMajor === 1 && request.httpVersionMinor === 1) {
    if (server.requireHostHeader && request.headers.host === undefined) {
      response.writeHead(400, ['Connection', 'close']);
      response.end();
      return 3;
    }
    const most = server.maxRequestsPerSocket;
    if (typeof most === 'number' && most > 0) {
      state.requests++;
      response.maxRequestsOnConnectionReached = most <= state.requests;
      if (most < state.requests) {
        server.emit('dropRequest', request, socket);
        response.writeHead(503);
        response.end();
        return 3;
      }
    }
    const { expect } = request.headers;
    if (expect !== undefined) {
      if (continueExpression.test(expect)) {
        response._expect_continue = true;
        if (server.listenerCount('checkContinue')) { server.emit('checkContinue', request, response); return 3; }
        response.writeContinue();
      } else {
        if (server.listenerCount('checkExpectation')) server.emit('checkExpectation', request, response);
        else { response.writeHead(417); response.end(); }
        return 3;
      }
    }
  }
  if (server.optimizeEmptyRequests && request.headers['content-length'] === undefined && request.headers['transfer-encoding'] === undefined) { request._dumpAndCloseReadable(); request._read(); }
  // What the program throws is for it to hear, but the connection goes on.
  try { server.emit('request', request, response); } catch (error) { process.nextTick(() => { throw error; }); }
  return 3;
};
function onPending(size) {
  const state = this._state;
  state.waiting += size;
  if (state.paused && state.waiting < limitOf(state.socket)) { state.paused = false; state.socket.resume?.(); }
}
function answered() { onAnswered(this._state, this.req, this); }
const onAnswered = (state, request, response) => {
  const { server, socket } = state;
  if (told.finish.hasSubscribers) told.finish.publish({ request, response, socket, server });
  const at = state.incoming.indexOf(request);
  if (at >= 0) state.incoming.splice(at, 1);
  // Nobody has read the body, and nobody will.
  if (request._unheard) {
    if (state.parser.incoming === request) state.parser.incoming = null;
    request._dumpAndCloseReadable();
  } else if (!request._consumed) request._dump();
  response.detachSocket(socket);
  process.nextTick(() => {
    if (response._closed) return;
    response.destroyed = response._closed = true;
    response.emit('close');
  });
  if (response._last) {
    if (typeof socket.destroySoon === 'function') socket.destroySoon(); else socket.end();
    return;
  }
  const next = state.outgoing.shift();
  if (next) { next._waits = false; next.assignSocket(socket); return; }
  if (server.keepAliveTimeout > 0 && typeof socket.setTimeout === 'function') {
    // A little longer than clients are told, so that none uses a connection that is just closing.
    socket.setTimeout(server.keepAliveTimeout + (server.keepAliveTimeoutBuffer || 0));
    state.keeping = true;
  }
};

module.exports = {
  STATUS_CODES, Server, ServerResponse, setupConnectionsTracking, storeHTTPOptions, _connectionListener: connectionListener, equip,
  kServerResponse, httpServerPreClose, kConnectionsCheckingInterval,
};
