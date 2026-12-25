// node:http2: the protocol (RFC 9113) over the sockets of node:net and node:tls. A session is a
// connection. It reads and writes frames, and each request is a stream in it.
const EventEmitter = require('events');
const net = require('net');
const tls = require('tls');
const { Duplex } = require('stream');
const { Encoder, Decoder } = require('bao:hpack');
const { check, context } = globalThis.__bao_internal;
const { inspect } = require('util');

const DATA = 0, HEADERS = 1, PRIORITY = 2, RST_STREAM = 3, SETTINGS = 4, PUSH_PROMISE = 5, PING = 6, GOAWAY = 7, WINDOW_UPDATE = 8, CONTINUATION = 9, ALTSVC = 10, ORIGIN = 12;
const END_STREAM = 1, ACK = 1, END_HEADERS = 4, PADDED = 8, PRIORITIZED = 32;
const SERVER = 0, CLIENT = 1;
const ERRORS = ['NO_ERROR', 'PROTOCOL_ERROR', 'INTERNAL_ERROR', 'FLOW_CONTROL_ERROR', 'SETTINGS_TIMEOUT', 'STREAM_CLOSED', 'FRAME_SIZE_ERROR', 'REFUSED_STREAM', 'CANCEL', 'COMPRESSION_ERROR', 'CONNECT_ERROR', 'ENHANCE_YOUR_CALM', 'INADEQUATE_SECURITY', 'HTTP_1_1_REQUIRED'];
const [NO_ERROR, PROTOCOL_ERROR, INTERNAL_ERROR, FLOW_CONTROL_ERROR, , STREAM_CLOSED, FRAME_SIZE_ERROR, REFUSED_STREAM, CANCEL, COMPRESSION_ERROR, , ENHANCE_YOUR_CALM] = ERRORS.keys();
const PREFACE = 'PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n';
const MOST = 4294967295, WINDOW = 65535, WIDEST = 2147483647;

// ---- Constants
const HEADER_NAMES = ':status :method :authority :scheme :path :protocol accept-encoding accept-language accept-ranges accept access-control-allow-credentials access-control-allow-headers access-control-allow-methods access-control-allow-origin access-control-expose-headers access-control-request-headers access-control-request-method age authorization cache-control connection content-disposition content-encoding content-length content-type cookie date etag forwarded host if-modified-since if-none-match if-range last-modified link location range referer server set-cookie strict-transport-security transfer-encoding te upgrade-insecure-requests upgrade user-agent vary x-content-type-options x-frame-options keep-alive proxy-connection x-xss-protection alt-svc content-security-policy early-data expect-ct origin purpose timing-allow-origin x-forwarded-for priority accept-charset access-control-max-age allow content-language content-location content-md5 content-range dnt expect expires from if-match if-unmodified-since max-forwards prefer proxy-authenticate proxy-authorization refresh retry-after trailer tk via warning www-authenticate http2-settings';
const METHODS = 'ACL BASELINE-CONTROL BIND CHECKIN CHECKOUT CONNECT COPY DELETE GET HEAD LABEL LINK LOCK MERGE MKACTIVITY MKCALENDAR MKCOL MKREDIRECTREF MKWORKSPACE MOVE OPTIONS ORDERPATCH PATCH POST PRI PROPFIND PROPPATCH PUT REBIND REPORT SEARCH TRACE UNBIND UNCHECKOUT UNLINK UNLOCK UPDATE UPDATEREDIRECTREF VERSION-CONTROL';
const STATUSES = 'CONTINUE=100 SWITCHING_PROTOCOLS=101 PROCESSING=102 EARLY_HINTS=103 OK=200 CREATED=201 ACCEPTED=202 NON_AUTHORITATIVE_INFORMATION=203 NO_CONTENT=204 RESET_CONTENT=205 PARTIAL_CONTENT=206 MULTI_STATUS=207 ALREADY_REPORTED=208 IM_USED=226 MULTIPLE_CHOICES=300 MOVED_PERMANENTLY=301 FOUND=302 SEE_OTHER=303 NOT_MODIFIED=304 USE_PROXY=305 TEMPORARY_REDIRECT=307 PERMANENT_REDIRECT=308 BAD_REQUEST=400 UNAUTHORIZED=401 PAYMENT_REQUIRED=402 FORBIDDEN=403 NOT_FOUND=404 METHOD_NOT_ALLOWED=405 NOT_ACCEPTABLE=406 PROXY_AUTHENTICATION_REQUIRED=407 REQUEST_TIMEOUT=408 CONFLICT=409 GONE=410 LENGTH_REQUIRED=411 PRECONDITION_FAILED=412 PAYLOAD_TOO_LARGE=413 URI_TOO_LONG=414 UNSUPPORTED_MEDIA_TYPE=415 RANGE_NOT_SATISFIABLE=416 EXPECTATION_FAILED=417 TEAPOT=418 MISDIRECTED_REQUEST=421 UNPROCESSABLE_ENTITY=422 LOCKED=423 FAILED_DEPENDENCY=424 TOO_EARLY=425 UPGRADE_REQUIRED=426 PRECONDITION_REQUIRED=428 TOO_MANY_REQUESTS=429 REQUEST_HEADER_FIELDS_TOO_LARGE=431 UNAVAILABLE_FOR_LEGAL_REASONS=451 INTERNAL_SERVER_ERROR=500 NOT_IMPLEMENTED=501 BAD_GATEWAY=502 SERVICE_UNAVAILABLE=503 GATEWAY_TIMEOUT=504 HTTP_VERSION_NOT_SUPPORTED=505 VARIANT_ALSO_NEGOTIATES=506 INSUFFICIENT_STORAGE=507 LOOP_DETECTED=508 BANDWIDTH_LIMIT_EXCEEDED=509 NOT_EXTENDED=510 NETWORK_AUTHENTICATION_REQUIRED=511';
const upper = (name) => name.replace(/^:/, '').toUpperCase().replaceAll('-', '_');
const constants = {
  NGHTTP2_ERR_FRAME_SIZE_ERROR: -522, NGHTTP2_SESSION_SERVER: SERVER, NGHTTP2_SESSION_CLIENT: CLIENT,
  NGHTTP2_STREAM_STATE_IDLE: 1, NGHTTP2_STREAM_STATE_OPEN: 2, NGHTTP2_STREAM_STATE_RESERVED_LOCAL: 3, NGHTTP2_STREAM_STATE_RESERVED_REMOTE: 4, NGHTTP2_STREAM_STATE_HALF_CLOSED_LOCAL: 5, NGHTTP2_STREAM_STATE_HALF_CLOSED_REMOTE: 6, NGHTTP2_STREAM_STATE_CLOSED: 7,
  NGHTTP2_FLAG_NONE: 0, NGHTTP2_FLAG_END_STREAM: 1, NGHTTP2_FLAG_END_HEADERS: 4, NGHTTP2_FLAG_ACK: 1, NGHTTP2_FLAG_PADDED: 8, NGHTTP2_FLAG_PRIORITY: 32,
  DEFAULT_SETTINGS_HEADER_TABLE_SIZE: 4096, DEFAULT_SETTINGS_ENABLE_PUSH: 1, DEFAULT_SETTINGS_MAX_CONCURRENT_STREAMS: MOST, DEFAULT_SETTINGS_INITIAL_WINDOW_SIZE: WINDOW, DEFAULT_SETTINGS_MAX_FRAME_SIZE: 16384, DEFAULT_SETTINGS_MAX_HEADER_LIST_SIZE: 65535, DEFAULT_SETTINGS_ENABLE_CONNECT_PROTOCOL: 0,
  MAX_MAX_FRAME_SIZE: 16777215, MIN_MAX_FRAME_SIZE: 16384, MAX_INITIAL_WINDOW_SIZE: WIDEST,
  NGHTTP2_SETTINGS_HEADER_TABLE_SIZE: 1, NGHTTP2_SETTINGS_ENABLE_PUSH: 2, NGHTTP2_SETTINGS_MAX_CONCURRENT_STREAMS: 3, NGHTTP2_SETTINGS_INITIAL_WINDOW_SIZE: 4, NGHTTP2_SETTINGS_MAX_FRAME_SIZE: 5, NGHTTP2_SETTINGS_MAX_HEADER_LIST_SIZE: 6, NGHTTP2_SETTINGS_ENABLE_CONNECT_PROTOCOL: 8,
  PADDING_STRATEGY_NONE: 0, PADDING_STRATEGY_ALIGNED: 1, PADDING_STRATEGY_MAX: 2, PADDING_STRATEGY_CALLBACK: 1,
  ...Object.fromEntries(ERRORS.map((name, code) => [`NGHTTP2_${name}`, code])), NGHTTP2_DEFAULT_WEIGHT: 16,
  ...Object.fromEntries(HEADER_NAMES.split(' ').map((name) => [`HTTP2_HEADER_${upper(name)}`, name])),
  ...Object.fromEntries(METHODS.split(' ').map((name) => [`HTTP2_METHOD_${upper(name)}`, name])),
  ...Object.fromEntries(STATUSES.split(' ').map((one) => { const [name, code] = one.split('='); return [`HTTP_STATUS_${name}`, Number(code)]; })),
};
const sensitiveHeaders = Symbol('nodejs.http2.sensitiveHeaders');

// ---- Errors
const PROBLEMS = {
  __proto__: null,
  ALTSVC_INVALID_ORIGIN: [TypeError, 'HTTP/2 ALTSVC frames require a valid origin'], ALTSVC_LENGTH: [TypeError, 'HTTP/2 ALTSVC frames are limited to 16382 bytes'],
  CONNECT_AUTHORITY: [Error, ':authority header is required for CONNECT requests'], CONNECT_PATH: [Error, 'The :path header is forbidden for CONNECT requests'], CONNECT_SCHEME: [Error, 'The :scheme header is forbidden for CONNECT requests'],
  GOAWAY_SESSION: [Error, 'New streams cannot be created after receiving a GOAWAY'], HEADERS_AFTER_RESPOND: [Error, 'Cannot specify additional headers after response initiated'], HEADERS_SENT: [Error, 'Response has already been initiated.'],
  HEADER_SINGLE_VALUE: [TypeError, (name) => `Header field "${name}" must only have a single value`], INFO_STATUS_NOT_ALLOWED: [RangeError, 'Informational status codes cannot be used'],
  INVALID_CONNECTION_HEADERS: [TypeError, (name) => `HTTP/1 Connection specific headers are forbidden: "${name}"`], INVALID_HEADER_VALUE: [TypeError, (value, name) => `Invalid value "${value}" for header "${name}"`],
  INVALID_INFO_STATUS: [RangeError, (code) => `Invalid informational status code: ${code}`], INVALID_ORIGIN: [TypeError, 'HTTP/2 ORIGIN frames require a valid origin'], INVALID_PACKED_SETTINGS_LENGTH: [RangeError, 'Packed settings length must be a multiple of six'],
  INVALID_PSEUDOHEADER: [TypeError, (name) => `"${name}" is an invalid pseudoheader or is used incorrectly`], INVALID_SESSION: [Error, 'The session has been destroyed'], INVALID_STREAM: [Error, 'The stream has been destroyed'],
  MAX_PENDING_SETTINGS_ACK: [Error, 'Maximum number of pending settings acknowledgements'], NESTED_PUSH: [Error, 'A push stream cannot initiate another push stream.'], NO_MEM: [Error, 'Out of memory'],
  NO_SOCKET_MANIPULATION: [Error, 'HTTP/2 sockets should not be directly manipulated (e.g. read and written)'], ORIGIN_LENGTH: [TypeError, 'HTTP/2 ORIGIN frames are limited to 16382 bytes'],
  OUT_OF_STREAMS: [Error, 'No stream ID is available because maximum stream ID has been reached'], PAYLOAD_FORBIDDEN: [Error, (code) => `Responses with ${code} status must not have a payload`],
  PING_CANCEL: [Error, 'HTTP2 ping cancelled'], PING_LENGTH: [RangeError, 'HTTP2 ping payload must be 8 bytes'], PSEUDOHEADER_NOT_ALLOWED: [TypeError, 'Cannot set HTTP/2 pseudo-headers'], PUSH_DISABLED: [Error, 'HTTP/2 client has disabled push streams'],
  SEND_FILE: [Error, 'Directories cannot be sent'], SEND_FILE_NOSEEK: [Error, 'Offset or length can only be specified for regular files'], SESSION_ERROR: [Error, (code) => `Session closed with error code ${code}`], SETTINGS_CANCEL: [Error, 'HTTP2 session settings canceled'],
  SOCKET_BOUND: [Error, 'The socket is already bound to an Http2Session'], SOCKET_UNBOUND: [Error, 'The socket has been disconnected from the Http2Session'], STATUS_101: [Error, 'HTTP status code 101 (Switching Protocols) is forbidden in HTTP/2'],
  STATUS_INVALID: [RangeError, (code) => `Invalid status code: ${code}`], STREAM_CANCEL: [Error, 'The pending stream has been canceled'], STREAM_ERROR: [Error, (code) => `Stream closed with error code ${ERRORS[code] ? `NGHTTP2_${ERRORS[code]}` : code}`],
  TOO_MANY_CUSTOM_SETTINGS: [Error, 'Number of custom settings exceeds MAX_ADDITIONAL_SETTINGS'], TOO_MANY_INVALID_FRAMES: [Error, 'Too many invalid HTTP/2 frames'], TOO_MANY_ORIGINS: [Error, 'Too many origins'],
  TRAILERS_ALREADY_SENT: [Error, 'Trailing headers have already been sent'], TRAILERS_NOT_READY: [Error, 'Trailing headers cannot be sent until after the wantTrailers event is emitted'], UNSUPPORTED_PROTOCOL: [Error, (protocol) => `protocol "${protocol}" is unsupported.`],
};
const problem = (name, ...args) => {
  const [Type, text] = PROBLEMS[name];
  return check.make(Type, `ERR_HTTP2_${name}`, typeof text === 'function' ? text(...args) : text);
};
// What nghttp2 says of a connection that broke the rules, with its numbers.
const BROKEN = { __proto__: null, [PROTOCOL_ERROR]: [-505, 'Protocol error'], [FLOW_CONTROL_ERROR]: [-505, 'Protocol error'], [FRAME_SIZE_ERROR]: [-505, 'Protocol error'], [COMPRESSION_ERROR]: [-523, 'Header compression/decompression error'], [ENHANCE_YOUR_CALM]: [-904, 'Flooding was detected in this HTTP/2 session, and it must be closed'], [INTERNAL_ERROR]: [-902, 'The user callback function failed'] };
const broken = (code, text) => {
  const [errno, message] = BROKEN[code] ?? BROKEN[PROTOCOL_ERROR];
  return Object.assign(check.make(Error, 'ERR_HTTP2_ERROR', text ?? message), { errno });
};

// ---- Settings
const SETTING = { __proto__: null, headerTableSize: 1, enablePush: 2, maxConcurrentStreams: 3, initialWindowSize: 4, maxFrameSize: 5, maxHeaderListSize: 6, enableConnectProtocol: 8 };
const PACKED = [['headerTableSize', 1], ['enablePush', 2], ['maxConcurrentStreams', 3], ['initialWindowSize', 4], ['maxFrameSize', 5], ['maxHeaderListSize', 6], ['enableConnectProtocol', 8]];
const RANGES = { __proto__: null, headerTableSize: [0, MOST], initialWindowSize: [0, WIDEST], maxFrameSize: [16384, 16777215], maxConcurrentStreams: [0, MOST], maxHeaderListSize: [0, MOST], maxHeaderSize: [0, MOST] };
const badSetting = (name, value, Type = RangeError) => check.make(Type, 'ERR_HTTP2_INVALID_SETTING_VALUE', `Invalid value for setting "${name}": ${value}`);
const checkSettings = (settings) => {
  if (settings === undefined) return {};
  check.object(settings, 'settings');
  for (const [name, [min, max]] of Object.entries(RANGES)) {
    const value = settings[name];
    if (value !== undefined && (typeof value !== 'number' || !(value >= min && value <= max))) throw badSetting(name, value);
  }
  for (const name of ['enablePush', 'enableConnectProtocol']) if (settings[name] !== undefined && typeof settings[name] !== 'boolean') throw badSetting(name, settings[name], TypeError);
  if (settings.customSettings) {
    const all = Object.entries(settings.customSettings);
    if (all.length > 10) throw problem('TOO_MANY_CUSTOM_SETTINGS');
    for (const [id, value] of all) {
      if (!(Number(id) >= 0 && Number(id) <= 65535)) throw badSetting(id, value);
      if (typeof value !== 'number' || !(value >= 0 && value <= MOST)) throw badSetting(id, value);
    }
  }
  return settings;
};
const packed = (settings) => {
  const all = [];
  for (const [name, id] of PACKED) {
    const value = name === 'maxHeaderListSize' ? settings.maxHeaderSize ?? settings.maxHeaderListSize : settings[name];
    if (value !== undefined) all.push([id, Number(value)]);
  }
  for (const [id, value] of Object.entries(settings.customSettings ?? {})) if (!all.some(([known]) => known === Number(id))) all.push([Number(id), value]);
  const out = Buffer.allocUnsafe(all.length * 6);
  all.forEach(([id, value], i) => { out.writeUInt16BE(id, i * 6); out.writeUInt32BE(value, i * 6 + 2); });
  return out;
};
const unpacked = (bytes) => {
  const settings = {};
  for (let at = 0; at < bytes.length; at += 6) {
    const id = bytes.readUInt16BE(at), value = bytes.readUInt32BE(at + 2), name = Object.keys(SETTING).find((one) => SETTING[one] === id);
    if (!name) (settings.customSettings ??= {})[id] = value;
    else settings[name] = name.startsWith('enable') ? value !== 0 : value;
    if (id === 6) settings.maxHeaderSize = value;
  }
  return settings;
};
const getDefaultSettings = () => ({ __proto__: null, headerTableSize: 4096, enablePush: true, initialWindowSize: WINDOW, maxFrameSize: 16384, maxConcurrentStreams: MOST, maxHeaderSize: 65535, maxHeaderListSize: 65535, enableConnectProtocol: false });
const getPackedSettings = (settings) => packed(checkSettings(settings));
const getUnpackedSettings = (bytes, options = {}) => {
  if (!ArrayBuffer.isView(bytes) || bytes instanceof DataView) throw check.invalidType('buf', ['Buffer', 'TypedArray'], bytes);
  if (bytes.length % 6) throw problem('INVALID_PACKED_SETTINGS_LENGTH');
  const settings = unpacked(Buffer.from(bytes));
  if (options?.validate) checkSettings(settings);
  return settings;
};
const initialSettings = () => ({ headerTableSize: 4096, enablePush: true, initialWindowSize: WINDOW, maxFrameSize: 16384, maxConcurrentStreams: MOST, maxHeaderListSize: MOST, maxHeaderSize: MOST, enableConnectProtocol: false });

// ---- Headers
const SINGLE = new Set(':status :method :authority :scheme :path :protocol access-control-allow-credentials access-control-max-age access-control-request-method age authorization content-language content-length content-location content-md5 content-range content-type date dnt etag expires from host if-match if-modified-since if-none-match if-range if-unmodified-since last-modified location max-forwards proxy-authorization range referer retry-after tk upgrade-insecure-requests user-agent x-content-type-options'.split(' '));
const FORBIDDEN = new Set(['connection', 'upgrade', 'http2-settings', 'keep-alive', 'proxy-connection', 'transfer-encoding']);
const isForbidden = (name, value) => FORBIDDEN.has(name) || (name === 'te' && value !== 'trailers');
const TOKEN = /^[!#$%&'*+\-.^_`|~\dA-Za-z]+$/, UNSAFE = /[^\t\x20-\x7e\x80-\xff]/;
const REQUEST = new Set([':method', ':authority', ':scheme', ':path', ':protocol']), RESPONSE = new Set([':status']), NONE = new Set();
const badToken = (name) => check.make(TypeError, 'ERR_INVALID_HTTP_TOKEN', `Header name must be a valid HTTP token ["${name}"]`);
const bytesOf = (text) => (/[^\0-\xff]/.test(text) ? Buffer.from(text, 'latin1').latin1Slice() : text);
// Headers as [name, value, secret], the ones with a colon first; throws for what cannot be sent.
const pairsOf = (headers, allowed, strict = true) => {
  const first = [], rest = [], seen = new Set(), secret = new Set((headers[sensitiveHeaders] ?? []).map((name) => String(name).toLowerCase()));
  const put = (key, given) => {
    let value = given;
    if (value === undefined || key === '') return;
    const name = key.toLowerCase(), single = strict && SINGLE.has(name);
    if (Array.isArray(value)) {
      if (!value.length) return;
      if (value.length === 1) value = String(value[0]);
      else if (single) throw problem('HEADER_SINGLE_VALUE', name);
    } else value = String(value);
    if (single) { if (seen.has(name)) throw problem('HEADER_SINGLE_VALUE', name); seen.add(name); }
    if (name[0] === ':') {
      if (!allowed.has(name)) throw problem('INVALID_PSEUDOHEADER', name);
      first.push([name, bytesOf(value), secret.has(name)]);
      return;
    }
    if (!TOKEN.test(name)) throw badToken(key);
    if (isForbidden(name, value)) throw problem('INVALID_CONNECTION_HEADERS', name);
    for (const one of Array.isArray(value) ? value : [value]) rest.push([name, bytesOf(String(one)), secret.has(name)]);
  };
  if (Array.isArray(headers)) for (let i = 0; i + 1 < headers.length; i += 2) put(String(headers[i]), headers[i + 1]);
  else for (const key of Object.keys(headers)) put(key, headers[key]);
  return [...first, ...rest].filter(([, value]) => !UNSAFE.test(value)); // as nghttp2 leaves them out
};
const objectOf = (pairs, strict = true) => {
  const headers = { __proto__: null }, secret = [];
  for (const [name, given, hidden] of pairs) {
    if (hidden) secret.push(name);
    const value = name === ':status' ? Number(given) : given, before = headers[name];
    if (before === undefined) headers[name] = name === 'set-cookie' ? [value] : value;
    else if (strict && SINGLE.has(name)) continue;
    else if (name === 'cookie') headers[name] = `${before}; ${value}`;
    else if (name === 'set-cookie') before.push(value);
    else headers[name] = `${before}, ${value}`;
  }
  headers[sensitiveHeaders] = secret;
  return headers;
};
// Headers that a program gave, as an object of its own.
const copyOf = (headers) => {
  if (!Array.isArray(headers)) return { __proto__: null, ...headers };
  const all = { __proto__: null };
  for (let i = 0; i + 1 < headers.length; i += 2) {
    const name = String(headers[i]), before = all[name];
    all[name] = before === undefined ? headers[i + 1] : [before, headers[i + 1]].flat();
  }
  if (headers[sensitiveHeaders]) all[sensitiveHeaders] = headers[sensitiveHeaders];
  return all;
};
const pairedOf = (raw) => { const all = { __proto__: null }; for (let i = 0; i < raw.length; i += 2) all[raw[i]] = raw[i + 1]; return all; };
const has = (headers, wanted) => Object.keys(headers).some((name) => name.toLowerCase() === wanted && headers[name] !== undefined);
const NOTHING_SENT = new Set([204, 205, 304]);
const MEANINGLESS = new Set(['GET', 'HEAD', 'DELETE']); // requests that usually have no body

let day;
const now = () => {
  if (!day) { day = new Date().toUTCString(); setTimeout(() => { day = undefined; }, 1000 - new Date().getMilliseconds()).unref(); }
  return day;
};

// ---- Diagnostics
const diagnostics = require('diagnostics_channel'), channels = {};
const tell = (name, message) => { const channel = channels[name] ??= diagnostics.channel(`http2.${name}`); if (channel.hasSubscribers) channel.publish(message()); };
const tellOf = (stream, name, more) => tell(`${stream[$].owner.type === SERVER ? 'server' : 'client'}.stream.${name}`, () => ({ stream, ...more?.() }));

// ---- Timeouts, of sessions and streams: `timeout` when nothing has happened for so long.
const idle = {
  set(target, ms, callback) {
    check.number(ms, 'msecs');
    if (!(ms >= 0 && Number.isFinite(ms))) throw check.outOfRange('msecs', 'a non-negative finite number', ms);
    if (callback !== undefined) check.function(callback, 'callback');
    const state = target[$];
    clearTimeout(state.timer);
    state.timer = undefined;
    state.idle = ms;
    target.timeout = ms;
    if (ms === 0) { if (callback) target.removeListener('timeout', callback); return target; }
    if (callback) target.once('timeout', callback);
    idle.start(target);
    return target;
  },
  start(target) {
    const state = target[$];
    state.touched = performance.now();
    const look = () => {
      const left = state.touched + state.idle - performance.now();
      state.timer = left > 1 ? setTimeout(look, left).unref() : undefined;
      if (!state.timer) target._onTimeout();
    };
    state.timer = setTimeout(look, state.idle).unref();
  },
  touch(target) {
    const state = target?.[$];
    if (!state?.idle) return;
    if (state.timer) state.touched = performance.now(); else idle.start(target);
  },
  stop(target) { const state = target[$]; clearTimeout(state.timer); state.timer = undefined; state.idle = 0; if (target.timeout) target.timeout = 0; },
};

const $ = Symbol('state');
const hide = (target, state) => Object.defineProperty(target, $, { value: state });
const later = (target, ...event) => process.nextTick(() => target.emit(...event));

// ---- Streams

class Http2Stream extends Duplex {
  constructor(session, options) {
    super({ highWaterMark: options.highWaterMark, allowHalfOpen: true, autoDestroy: false, decodeStrings: false });
    this.cork(); // until it has a number
    hide(this, {
      stores: context.now, memory: 0, session, owner: session, id: undefined, rst: NO_ERROR, closed: false, aborted: false, endAfterHeaders: false, head: false, headersSent: false, trailers: false, trailersReady: false, sent: undefined, sentTrailers: undefined, sentInfo: undefined,
      localEnd: false, remoteEnd: false, gone: false, sendWindow: 0, window: 0, unread: 0, held: 0, out: undefined, didRead: false, wants: false, expected: undefined, received: 0, idle: 0, weight: 16, reset: false,
    });
    this.on('pause', () => { if (!this.destroyed) this[$].wants = false; });
  }
  get bufferSize() { return this.writableLength; }
  get endAfterHeaders() { return this[$].endAfterHeaders; }
  get sentHeaders() { return this[$].sent; }
  get sentTrailers() { return this[$].sentTrailers; }
  get sentInfoHeaders() { return this[$].sentInfo; }
  get pending() { return this[$].id === undefined; }
  get id() { return this[$].id; }
  get session() { return this[$].session; }
  get headersSent() { return this[$].headersSent; }
  get aborted() { return this[$].aborted; }
  get headRequest() { return this[$].head; }
  get rstCode() { return this[$].closed ? this[$].rst : undefined; }
  get closed() { return this[$].closed; }
  get state() {
    const s = this[$];
    if (s.id === undefined || this.destroyed) return {};
    return { state: s.gone ? 7 : s.localEnd ? s.remoteEnd ? 7 : 5 : s.remoteEnd ? 6 : 2, weight: 16, sumDependencyWeight: 0, localClose: Number(s.localEnd), remoteClose: Number(s.remoteEnd), localWindowSize: s.window };
  }
  setTimeout(ms, callback) { if (this.destroyed) return undefined; return idle.set(this, ms, callback); }
  _onTimeout() { if (!this.destroyed) this.emit('timeout'); }

  // It has a number from now on, and its headers are on their way.
  _begin(id) {
    const s = this[$], session = s.session;
    s.id = id;
    s.sendWindow = session[$].remote.initialWindowSize;
    s.window = session[$].local.initialWindowSize;
    session[$].streams.set(id, this);
    this.uncork();
    this.emit('ready');
  }
  _write(chunk, encoding, callback) { this.#put([{ chunk, encoding }], false, callback); }
  _writev(chunks, callback) { this.#put(chunks, true, callback); }
  #put(chunks, many, callback) {
    const s = this[$];
    if (s.id === undefined) return void this.once('ready', () => this.#put(chunks, many, callback));
    if (this.destroyed || !s.session) return callback();
    idle.touch(this);
    if (!s.headersSent && !s.closed) this._respondNow();
    tellOf(this, 'bodyChunkSent', () => ({ writev: many, data: !many ? chunks[0].chunk : chunks.every(({ chunk }) => typeof chunk !== 'string') ? chunks.map(({ chunk }) => chunk) : chunks, encoding: many ? '' : chunks[0].encoding }));
    const parts = chunks.map(({ chunk, encoding }) => (typeof chunk === 'string' ? Buffer.from(chunk, encoding) : chunk)), data = parts.length === 1 ? parts[0] : Buffer.concat(parts);
    if (s.head || s.localEnd) return callback(); // nothing may be sent
    s.out = { data, at: 0, callback };
    s.session[$].ready.add(this);
    schedule(s.session);
  }
  _respondNow() {}
  _final(callback) {
    const s = this[$];
    if (s.id === undefined && !s.closed) return void this.once('ready', () => this._final(callback));
    if (s.closed || this.destroyed || !s.session || (s.pushed && s.head && !s.headersSent)) return callback();
    if (!s.headersSent && !s.closed) this._respondNow();
    if (!s.localEnd) {
      if (s.trailers && !s.head) {
        s.trailersReady = true;
        process.nextTick(() => { if (!this.destroyed && !s.closed && !this.emit('wantTrailers')) this.sendTrailers({}); });
      } else endLocal(this);
    }
    callback();
  }
  _read() {
    const s = this[$];
    if (this.destroyed) return void this.push(null);
    if (!s.didRead) s.didRead = true;
    s.wants = true;
    if (s.held && s.session) { const held = s.held; s.held = 0; consume(this, held); }
  }
  sendTrailers(headers) {
    const s = this[$];
    if (this.destroyed || s.closed) throw problem('INVALID_STREAM');
    if (s.sentTrailers) throw problem('TRAILERS_ALREADY_SENT');
    if (!s.trailersReady) throw problem('TRAILERS_NOT_READY');
    check.object(headers, 'headers');
    const all = copyOf(headers), pairs = pairsOf(all, NONE, s.session[$].strict);
    s.sentTrailers = all;
    s.trailers = false;
    if (!pairs.length) return void endLocal(this);
    idle.touch(this);
    if (sendHeaders(s.session, HEADERS, END_STREAM, s.id, pairs, undefined, this) === false) return;
    s.localEnd = true;
    maybeClosed(this);
  }
  priority() {
    deprecated('http2Stream.priority is longer supported after priority signalling was deprecated in RFC 9113');
    if (this.destroyed) throw problem('INVALID_STREAM');
  }
  close(code = NO_ERROR, callback) {
    check.uint32(code, 'code');
    if (callback !== undefined) check.function(callback, 'callback');
    if (this[$].closed) return;
    if (callback !== undefined) this.once('close', callback);
    closeStream(this, code, WHEN_DONE);
  }
  _destroy(error, callback) {
    const s = this[$], { session } = s, own = session[$], sessionCode = own.goawayCode || own.destroyCode;
    let code = s.closed ? s.rst : sessionCode;
    if (!s.closed && error) code = sessionCode || (error.name === 'AbortError' ? CANCEL : INTERNAL_ERROR);
    code ??= NO_ERROR;
    sendRest(this);
    if (!s.closed) closeStream(this, code, s.id === undefined ? NEVER : AT_ONCE);
    if (s.memory) { own.memory -= s.memory; s.memory = 0; }
    idle.stop(this);
    // An error of the program's own, or one of the protocol; to cancel is none.
    if (!error && code !== NO_ERROR && code !== CANCEL) error = problem('STREAM_ERROR', code);
    const { out } = s;
    s.out = undefined;
    own.ready.delete(this);
    own.streams.delete(s.id);
    own.pending.delete(this);
    if (s.owner.type === SERVER && !s.announced && !s.pushed) error = undefined; // nobody has seen it
    if (error) tellOf(this, 'error', () => ({ error }));
    s.session = undefined;
    out?.callback();
    callback(error);
    maybeDone(session);
    sendWaiting(session);
  }
  [inspect.custom](depth, options, show = inspect) {
    if (depth < 0) return this;
    return `Http2Stream ${show({ id: this.id ?? '<pending>', closed: this.closed, destroyed: this.destroyed, state: this.state, readableState: this._readableState, writableState: this._writableState }, { ...options, depth: options?.depth === undefined || options.depth === null ? null : options.depth - 1 })}`;
  }
}

let warned = false;
const deprecated = (text = 'Priority signaling has been deprecated as of RFC 9113.') => {
  if (warned) return;
  warned = true;
  process.emitWarning(text, 'DeprecationWarning', 'DEP0194');
};

// Listeners of a stream run where it was made, for AsyncLocalStorage.
const within = (stream, run) => {
  const before = context.now;
  context.now = stream[$].stores;
  try { return run(); } finally { context.now = before; }
};
// Whether the other side is told that the stream is reset.
const NEVER = 0, WHEN_DONE = 1, AT_ONCE = 2;
const closeStream = (stream, code, how) => {
  const s = stream[$], w = stream._writableState;
  if (s.closed) return;
  s.closed = true;
  s.rst = code;
  idle.stop(stream);
  stream.removeAllListeners('timeout');
  const ending = w.ending;
  if (!ending) {
    if (!s.aborted) { s.aborted = true; stream.emit('aborted'); }
    if (stream.destroyed) w.ending = true; else stream.end();
  }
  tellOf(stream, 'close');
  if (how === NEVER) return;
  const reset = () => {
    const go = () => { if (s.session && !s.gone && !s.reset) { s.reset = true; sendRest(stream); if (!s.session[$].quiet) rst(s.session, s.id, code); if (!s.remoteEnd && !stream.destroyed && !stream._readableState.ended) stream.push(null); gone(stream, code, true); } };
    if (s.id === undefined) stream.once('ready', go); else go();
  };
  if (!ending || stream.writableFinished || code !== NO_ERROR || how === AT_ONCE) reset();
  else stream.once('finish', reset);
};
// What has been written and has room goes out before the end of the stream does.
const sendRest = (stream) => {
  const s = stream[$], { out, session } = s;
  if (session && s.fin && !out && !s.localEnd) return finish(stream);
  if (!out || !session || s.id === undefined || s.localEnd) return;
  const own = session[$];
  while (out.at < out.data.length) {
    const room = Math.min(out.data.length - out.at, s.sendWindow, own.sendWindow, own.remote.maxFrameSize);
    if (room <= 0) return;
    frame(session, DATA, 0, s.id, out.data.subarray(out.at, out.at + room));
    out.at += room;
    s.sendWindow -= room;
    own.sendWindow -= room;
  }
};
// Nothing more is sent.
const endLocal = (stream) => {
  const s = stream[$];
  if (s.localEnd || !s.session) return;
  s.fin = true; // sent with the next frames, so that pushes that come before it go out before it
  s.session[$].ready.add(stream);
  schedule(s.session);
};
const finish = (stream) => {
  const s = stream[$];
  s.fin = false;
  if (s.localEnd) return;
  s.localEnd = true;
  frame(s.session, DATA, END_STREAM, s.id);
  tellOf(stream, 'bodySent');
  maybeClosed(stream);
};
const maybeClosed = (stream) => {
  const s = stream[$];
  if (!s.localEnd) return;
  if (s.remoteEnd) return gone(stream, NO_ERROR);
  // A server that has answered and never looked at the request does not want the rest of it.
  if (s.owner.type === SERVER) setImmediate(() => { if (stream.readableFlowing === null && !stream.listenerCount('readable') && !stream.destroyed) stream.close(); });
};
// The stream is over for the protocol. The program still reads what has come.
const gone = (stream, code, reset = false) => {
  const s = stream[$];
  if (s.gone) return;
  s.gone = true;
  process.nextTick(() => within(stream, () => {
    if (stream.destroyed) return;
    const ours = s.closed;
    if (!ours) closeStream(stream, code, NEVER);
    const over = () => { if (reset) stream.destroy(); else whenWritten(stream, code); };
    if (stream._readableState.endEmitted) return void over();
    if (code !== NO_ERROR) { // one that this side closed still ends for its reader
      if (!ours) return void stream.destroy();
      stream.read(0);
      return void setImmediate(() => stream.destroy());
    }
    s.remoteEnd = true;
    if (!stream._readableState.ended) stream.push(null);
    stream.once('end', over);
    // A server whose program does not look at the request goes on without it.
    if (s.owner.type === SERVER && !s.didRead && stream.readableFlowing === null) stream.resume();
    else setImmediate(() => { if (!stream.destroyed && !stream.readableLength) within(stream, () => stream.read(0)); });
  }));
};
const whenWritten = (stream, code) => {
  if (code !== NO_ERROR || stream.writableFinished) stream.destroy();
  else stream.once('finish', () => stream.destroy());
};

// Gives back the room that data took. The connection's is given back when it comes, the stream's
// when the program has read it.
const consume = (stream, size) => {
  const s = stream[$], { session } = s;
  s.unread += size;
  if (s.remoteEnd || s.gone || !session) return;
  if (s.unread * 2 < session[$].local.initialWindowSize || s.giving) return;
  s.giving = true; // for all that came at once
  process.nextTick(() => {
    s.giving = false;
    if (s.remoteEnd || s.gone || !s.session) return;
    s.window += s.unread;
    grow(session, s.id, s.unread);
    s.unread = 0;
  });
};
const grow = (session, id, size) => { const payload = Buffer.allocUnsafe(4); payload.writeUInt32BE(size); frame(session, WINDOW_UPDATE, 0, id, payload); };
const rst = (session, id, code) => { const payload = Buffer.allocUnsafe(4); payload.writeUInt32BE(code); frame(session, RST_STREAM, 0, id, payload); };

// ---- What is sent

const frame = (session, type, flags, id, payload) => {
  const own = session[$], size = payload?.length ?? 0, head = Buffer.allocUnsafe(9);
  if (own.over) return;
  head.writeUIntBE(size, 0, 3);
  head[3] = type;
  head[4] = flags;
  head.writeUInt32BE(id, 5);
  own.out.push(head);
  if (size) own.out.push(payload);
  own.framesSent++;
  schedule(session);
};
const sendHeaders = (session, type, flags, id, pairs, before, stream) => {
  const own = session[$], block = own.encoder.encode(pairs), most = own.remote.maxFrameSize;
  // More than the program allows itself, as nghttp2 counts it.
  if (pairs.reduce((all, [name, value]) => all + name.length + value.length + 12, 12) > (own.options.maxSendHeaderBlockLength ?? 65536)) {
    process.nextTick(() => {
      const listens = stream.emit('frameError', type, FRAME_SIZE_ERROR, id);
      if (!listens) session.emit('frameError', type, FRAME_SIZE_ERROR, id);
      if (session.type === CLIENT && type === HEADERS) gone(stream, REFUSED_STREAM); else { stream.close(FRAME_SIZE_ERROR); session.close(); }
    });
    return false;
  }
  const all = before ? Buffer.concat([before, block]) : block;
  let at = Math.min(all.length, most);
  frame(session, type, flags | (at === all.length ? END_HEADERS : 0), id, all.subarray(0, at));
  while (at < all.length) {
    const next = Math.min(all.length, at + most);
    frame(session, CONTINUATION, next === all.length ? END_HEADERS : 0, id, all.subarray(at, next));
    at = next;
  }
};
// Everything of one turn goes to the socket at once.
const schedule = (session) => {
  const own = session[$];
  if (own.scheduled || own.connecting || own.over) return;
  own.scheduled = true;
  process.nextTick(flush, session);
};
const flush = (session) => {
  const own = session[$], { socket } = own;
  own.scheduled = false;
  if (own.over || own.connecting || !socket) return;
  const done = [];
  if (!own.full) {
    // One piece of each stream in turn, as long as there is room.
    for (let some = true, size = 0; some && size < 262144;) {
      some = false;
      for (const stream of own.ready) {
        const s = stream[$], { out } = s;
        if (!out) { own.ready.delete(stream); if (s.fin) finish(stream); continue; }
        const left = out.data.length - out.at, room = Math.min(left, s.sendWindow, own.sendWindow, own.remote.maxFrameSize);
        if (room <= 0 && left > 0) continue;
        some = true;
        size += room + 9;
        const last = room === left, w = stream._writableState;
        const ends = last && w.ending && w.length === out.data.length && !s.trailers;
        const part = out.data.subarray(out.at, out.at + room);
        out.at += room;
        s.sendWindow -= room;
        own.sendWindow -= room;
        if (room || ends) frame(session, DATA, ends ? END_STREAM : 0, s.id, part);
        if (ends) { s.localEnd = true; tellOf(stream, 'bodySent'); maybeClosed(stream); }
        if (last) { own.ready.delete(stream); s.out = undefined; done.push(out.callback); }
      }
    }
  }
  if (own.out.length) {
    const data = own.out.length === 1 ? own.out[0] : Buffer.concat(own.out);
    own.out = [];
    own.writing++;
    const room = socket.write(data, () => {
      own.writing--;
      for (const callback of done) callback();
      idle.touch(session);
      maybeDone(session);
    });
    process.nextTick(maybeDone, session);
    if (!room && !own.full) {
      own.full = true;
      socket.once('drain', () => { own.full = false; if (own.ready.size) schedule(session); });
    }
  } else for (const callback of done) callback();
  if (own.ready.size && !own.full && [...own.ready].some((stream) => stream[$].sendWindow > 0) && own.sendWindow > 0) schedule(session);
};
// Requests that the other side has no room for yet.
const sendWaiting = (session) => {
  const own = session[$];
  while (own.waiting.length && !own.over && own.ours < own.remote.maxConcurrentStreams) {
    const { stream, go } = own.waiting.shift();
    if (!stream.destroyed) go();
  }
};

// ---- What comes

const fail = (session, code, text) => { if (!session.destroyed) session.destroy(broken(code, text), code); return false; };
const receive = (session, bytes) => {
  const own = session[$];
  if (own.over) return;
  idle.touch(session);
  own.input = own.input ? Buffer.concat([own.input, bytes]) : bytes;
  let at = 0;
  const { input } = own;
  if (own.preface) {
    const some = input.latin1Slice(0, Math.min(PREFACE.length, input.length));
    if (!PREFACE.startsWith(some)) return void fail(session, PROTOCOL_ERROR, 'Received bad client magic byte string');
    if (some.length < PREFACE.length) return;
    own.preface = false;
    at = PREFACE.length;
  }
  while (input.length - at >= 9) {
    const size = input.readUIntBE(at, 3), type = input[at + 3], flags = input[at + 4], id = input.readUInt32BE(at + 5) & WIDEST;
    if (size > own.local.maxFrameSize) return void fail(session, FRAME_SIZE_ERROR);
    if (input.length - at - 9 < size) break;
    own.framesReceived++;
    const payload = input.subarray(at + 9, at + 9 + size);
    at += 9 + size;
    if (own.block ? type !== CONTINUATION || id !== own.block.id : type === CONTINUATION) return void fail(session, PROTOCOL_ERROR);
    if (!own.greeted && type !== SETTINGS) return void fail(session, PROTOCOL_ERROR, 'Remote peer returned unexpected data while we expected SETTINGS frame.  Perhaps, peer does not support HTTP/2 properly.');
    if (handlers[type] && handlers[type](session, flags, id, payload) === false) return;
    if (own.over) return;
  }
  own.input = at < input.length ? input.subarray(at) : undefined;
};
// Frames that are wrong but harm nobody: too many of them end the session.
const invalid = (session) => {
  const own = session[$];
  if (own.invalid++ > (own.options.maxSessionInvalidFrames ?? 1000)) { session.destroy(problem('TOO_MANY_INVALID_FRAMES'), ENHANCE_YOUR_CALM); return false; }
  return true;
};
const unpad = (session, flags, payload) => {
  if (!(flags & PADDED)) return payload;
  const padding = payload[0];
  if (!payload.length || padding >= payload.length) { fail(session, PROTOCOL_ERROR); return undefined; }
  return payload.subarray(1, payload.length - padding);
};
const handlers = {
  [DATA](session, flags, id, payload) {
    const own = session[$], stream = own.streams.get(id), size = payload.length;
    if (id === 0) return fail(session, PROTOCOL_ERROR);
    own.window -= size;
    if (own.window < 0) return fail(session, FLOW_CONTROL_ERROR);
    own.unread += size;
    const kept = Math.min(own.debt, own.unread);
    own.debt -= kept;
    own.unread -= kept;
    if (own.unread && own.unread * 2 >= own.wide) { own.window += own.unread; grow(session, 0, own.unread); own.unread = 0; }
    const data = unpad(session, flags, payload);
    if (!data) return false;
    if (!stream) {
      if (id > own.last && !isOurs(session, id) || isOurs(session, id) && id >= own.next) return fail(session, PROTOCOL_ERROR);
      return true;
    }
    const s = stream[$];
    if (s.gone) return true;
    if (s.remoteEnd) { streamError(stream, STREAM_CLOSED); return invalid(session); }
    if (session.type === CLIENT && !s.answered) { streamError(stream, PROTOCOL_ERROR); return invalid(session); }
    s.window -= size;
    if (s.window < 0) return fail(session, FLOW_CONTROL_ERROR);
    idle.touch(stream);
    s.received += data.length;
    if (s.expected !== undefined && (s.received > s.expected || (flags & END_STREAM && s.received !== s.expected))) { streamError(stream, PROTOCOL_ERROR); return invalid(session); }
    if (flags & END_STREAM) s.remoteEnd = true;
    const taken = size - data.length;
    if (taken) consume(stream, taken);
    if (data.length && !stream.destroyed && !s.closed) {
      own.bytes += data.length;
      const goesOn = within(stream, () => stream.push(Buffer.from(data)));
      if (goesOn || s.wants) { s.wants = goesOn; consume(stream, data.length); } else s.held += data.length;
    } else if (!data.length && !(flags & END_STREAM)) return invalid(session);
    if (flags & END_STREAM) { if (!stream.destroyed) within(stream, () => stream.push(null)); maybeClosed(stream); }
    return true;
  },
  [HEADERS](session, flags, id, payload) {
    if (id === 0) return fail(session, PROTOCOL_ERROR);
    let block = unpad(session, flags, payload);
    if (!block) return false;
    if (flags & PRIORITIZED) {
      if (block.length < 5) return fail(session, FRAME_SIZE_ERROR);
      if ((block.readUInt32BE(0) & WIDEST) === id) return fail(session, PROTOCOL_ERROR);
      block = block.subarray(5);
    }
    return headersPart(session, { id, flags, parts: [], size: 0, count: 0 }, block, flags);
  },
  [CONTINUATION](session, flags, id, payload) { return headersPart(session, session[$].block, payload, flags); },
  [PRIORITY](session, flags, id, payload) {
    if (id === 0) return fail(session, PROTOCOL_ERROR);
    if (payload.length !== 5) return fail(session, FRAME_SIZE_ERROR);
    return true;
  },
  [RST_STREAM](session, flags, id, payload) {
    const own = session[$];
    if (payload.length !== 4) return fail(session, FRAME_SIZE_ERROR);
    if (id === 0 || (isOurs(session, id) ? id >= own.next : id > own.last)) return fail(session, PROTOCOL_ERROR);
    const code = payload.readUInt32BE(0), stream = own.streams.get(id);
    if (session.type === SERVER) {
      // Clients that begin and cancel without end keep a server busy for nothing.
      const { streamResetBurst = 1000, streamResetRate = 33 } = own.options, time = performance.now() / 1000;
      own.resets = Math.max(0, (own.resets ?? 0) - (time - (own.resetAt ?? time)) * streamResetRate) + 1;
      own.resetAt = time;
      if (own.resets > streamResetBurst) return fail(session, ENHANCE_YOUR_CALM);
    }
    if (!stream) return true;
    stream[$].remoteEnd = stream[$].localEnd = true;
    gone(stream, code, true);
    return true;
  },
  [SETTINGS](session, flags, id, payload) {
    const own = session[$];
    if (id !== 0) return fail(session, PROTOCOL_ERROR);
    if (flags & ACK) {
      if (payload.length) return fail(session, FRAME_SIZE_ERROR);
      const asked = own.asked.shift();
      if (!asked) return fail(session, PROTOCOL_ERROR);
      own.unacked--;
      own.localView = undefined;
      const before = own.local.initialWindowSize;
      Object.assign(own.local, asked.settings, asked.settings.customSettings && { customSettings: { ...own.local.customSettings, ...asked.settings.customSettings } });
      if (asked.settings.headerTableSize !== undefined) own.decoder.setLimit(own.local.headerTableSize);
      for (const stream of own.streams.values()) stream[$].window += own.local.initialWindowSize - before;
      asked.callback?.(null, session.localSettings, performance.now() - asked.start);
      session.emit('localSettings', session.localSettings);
      return true;
    }
    if (payload.length % 6) return fail(session, FRAME_SIZE_ERROR);
    if (payload.length / 6 > (own.options.maxSettings ?? 32)) return fail(session, ENHANCE_YOUR_CALM, 'SETTINGS frame contained more than the maximum allowed number of entries');
    const settings = unpacked(payload), before = own.remote.initialWindowSize;
    for (let at = 0; at < payload.length; at += 6) {
      const which = payload.readUInt16BE(at), value = payload.readUInt32BE(at + 2);
      if (((which === 2 || which === 8) && value > 1) || (which === 5 && (value < 16384 || value > 16777215))) return fail(session, PROTOCOL_ERROR);
      if (which === 4 && value > WIDEST) return fail(session, FLOW_CONTROL_ERROR);
    }
    if (settings.customSettings) { // only those that the program wants to know
      const known = own.options.remoteCustomSettings ?? [];
      const all = Object.entries(settings.customSettings).filter(([which]) => known.includes(Number(which)));
      if (all.length) settings.customSettings = { ...own.remote.customSettings, ...Object.fromEntries(all) }; else delete settings.customSettings;
    }
    if (own.remote.enableConnectProtocol && settings.enableConnectProtocol === false) return fail(session, PROTOCOL_ERROR);
    own.greeted = true;
    own.remoteView = undefined;
    Object.assign(own.remote, settings);
    if (settings.headerTableSize !== undefined) own.encoder.setLimit(settings.headerTableSize);
    if (settings.initialWindowSize !== undefined) for (const stream of own.streams.values()) {
      const s = stream[$];
      s.sendWindow += settings.initialWindowSize - before;
      if (s.sendWindow > WIDEST) return fail(session, FLOW_CONTROL_ERROR);
    }
    frame(session, SETTINGS, ACK, 0);
    session.emit('remoteSettings', session.remoteSettings);
    sendWaiting(session);
    schedule(session);
    return true;
  },
  [PUSH_PROMISE](session, flags, id, payload) {
    const own = session[$];
    if (session.type === SERVER || id === 0 || own.local.enablePush === false) return fail(session, PROTOCOL_ERROR);
    const block = unpad(session, flags, payload);
    if (!block) return false;
    if (block.length < 4) return fail(session, FRAME_SIZE_ERROR);
    const promised = block.readUInt32BE(0) & WIDEST;
    if (promised % 2 || promised <= own.last) return fail(session, PROTOCOL_ERROR);
    return headersPart(session, { id, promised, flags, parts: [], size: 0, count: 0 }, block.subarray(4), flags);
  },
  [PING](session, flags, id, payload) {
    const own = session[$];
    if (id !== 0) return fail(session, PROTOCOL_ERROR);
    if (payload.length !== 8) return fail(session, FRAME_SIZE_ERROR);
    if (flags & ACK) {
      const ping = own.pings.shift();
      if (!ping) return fail(session, PROTOCOL_ERROR);
      ping.callback(null, performance.now() - ping.start, Buffer.from(new Uint8Array(payload).buffer));
      return true;
    }
    const copy = Buffer.from(payload);
    frame(session, PING, ACK, 0, copy);
    session.emit('ping', copy);
    return true;
  },
  [GOAWAY](session, flags, id, payload) {
    const own = session[$];
    if (id !== 0) return fail(session, PROTOCOL_ERROR);
    if (payload.length < 8) return fail(session, FRAME_SIZE_ERROR);
    const last = payload.readUInt32BE(0) & WIDEST, code = payload.readUInt32BE(4), more = payload.length > 8 ? Buffer.from(payload.subarray(8)) : undefined;
    if ((last > 0 && last !== WIDEST && !isOurs(session, last)) || (own.goawayLast !== undefined && last > own.goawayLast)) return fail(session, PROTOCOL_ERROR);
    own.goawayCode = code;
    own.goawayLast = last;
    // What the other side has not looked at can be asked again elsewhere.
    for (const stream of [...own.streams.values()]) if (isOurs(session, stream.id) && stream.id > last) { stream[$].remoteEnd = stream[$].localEnd = true; gone(stream, REFUSED_STREAM); }
    session.emit('goaway', code, last, more);
    if (code === NO_ERROR) session.close();
    else session.destroy(problem('SESSION_ERROR', code), NO_ERROR);
    return true;
  },
  [WINDOW_UPDATE](session, flags, id, payload) {
    const own = session[$];
    if (payload.length !== 4) return fail(session, FRAME_SIZE_ERROR);
    const size = payload.readUInt32BE(0) & WIDEST;
    if (id === 0) {
      if (size === 0) return fail(session, PROTOCOL_ERROR);
      own.sendWindow += size;
      if (own.sendWindow > WIDEST) return fail(session, FLOW_CONTROL_ERROR);
    } else {
      const stream = own.streams.get(id);
      if (!stream) return isOurs(session, id) ? id < own.next || fail(session, PROTOCOL_ERROR) : id <= own.last || fail(session, PROTOCOL_ERROR);
      if (size === 0) { streamError(stream, PROTOCOL_ERROR); return invalid(session); }
      stream[$].sendWindow += size;
      if (stream[$].sendWindow > WIDEST) { streamError(stream, FLOW_CONTROL_ERROR); return true; }
    }
    if (own.ready.size) schedule(session);
    return true;
  },
  [ALTSVC](session, flags, id, payload) {
    if (session.type === SERVER || payload.length < 2) return true;
    const size = payload.readUInt16BE(0);
    if (size + 2 > payload.length || (id === 0) !== (size > 0)) return true;
    later(session, 'altsvc', payload.latin1Slice(2 + size), payload.latin1Slice(2, 2 + size), id);
    return true;
  },
  [ORIGIN](session, flags, id, payload) {
    if (session.type === SERVER || id !== 0 || flags || !session.encrypted) return true;
    const origins = [];
    for (let at = 0; at + 2 <= payload.length;) { const size = payload.readUInt16BE(at); if (at + 2 + size > payload.length) return true; origins.push(payload.latin1Slice(at + 2, at + 2 + size)); at += 2 + size; }
    if (!origins.length) return true;
    void session.originSet;
    const own = session[$];
    for (const origin of origins) own.origins.add(origin);
    if (own.origins.size > (own.options.maxOriginSetSize ?? 128)) { session.destroy(problem('TOO_MANY_ORIGINS')); return false; }
    session.emit('origin', origins);
    return true;
  },
};
const isOurs = (session, id) => id % 2 === (session.type === CLIENT ? 1 : 0);
const streamError = (stream, code) => {
  const s = stream[$];
  if (s.gone) return;
  s.reset = true;
  rst(s.session, s.id, code);
  s.remoteEnd = s.localEnd = true;
  gone(stream, code);
};

const headersPart = (session, block, part, flags) => {
  const own = session[$];
  block.parts.push(part);
  block.size += part.length;
  own.block = block;
  // Headers without end, or in very many pieces, are an attack.
  if (++block.count > 9 && block.size < block.count * 1024 || block.size > Math.max(262144, own.local.maxHeaderListSize === MOST ? 0 : own.local.maxHeaderListSize * 2)) return fail(session, ENHANCE_YOUR_CALM);
  if (!(flags & END_HEADERS)) return true;
  own.block = undefined;
  const most = own.options.settings?.maxHeaderSize ?? own.options.settings?.maxHeaderListSize ?? 65535;
  let pairs;
  try { pairs = own.decoder.decode(block.parts.length === 1 ? part : Buffer.concat(block.parts), most); } catch { return fail(session, COMPRESSION_ERROR); }
  // Fields that nobody may send are left out, as nghttp2 does.
  const { tooLong } = pairs, loose = own.options.strictFieldWhitespaceValidation === false;
  pairs = pairs.filter(([name, value]) => name[0] === ':' || (TOKEN.test(name) && !UNSAFE.test(value) && (loose || !/^[ \t]|[ \t]$/.test(value))));
  pairs.tooLong = tooLong;
  return block.promised ? promisedStream(session, block, pairs) : headersCame(session, block, pairs);
};
// Whether the headers of a request, of an answer (`:status`) or at the end are as the protocol wants.
const wellFormed = (pairs, allowed, last) => {
  const seen = new Set();
  let regular = false;
  for (const [name, value] of pairs) {
    if (name[0] === ':' && UNSAFE.test(value)) return false;
    if (name[0] !== ':') { regular = true; if (/[A-Z]/.test(name) || isForbidden(name, value.toLowerCase())) return false; continue; }
    if (regular || last || !allowed.has(name) || seen.has(name)) return false;
    seen.add(name);
  }
  if (last) return true;
  if (allowed === RESPONSE) return seen.has(':status');
  const value = (name) => pairs.find((pair) => pair[0] === name)?.[1];
  if (value(':method') === 'CONNECT' && !seen.has(':protocol')) return seen.has(':authority') && !seen.has(':path') && !seen.has(':scheme');
  return seen.has(':method') && seen.has(':scheme') && !!value(':path') && (value(':path')[0] === '/' || value(':path') === '*' || !/^https?$/.test(value(':scheme')));
};
const lengthOf = (pairs) => {
  const all = pairs.filter(([name]) => name === 'content-length').map(([, value]) => value);
  if (!all.length) return undefined;
  return all.length === 1 && /^\d+$/.test(all[0]) ? Number(all[0]) : NaN;
};
// Headers stay in memory as long as their stream; `maxSessionMemory` (in megabytes) bounds them.
const sizeOf = (pairs) => pairs.reduce((all, [name, value]) => all + name.length + value.length + 64, 0);
const fits = (own, size) => own.memory + size <= (own.options.maxSessionMemory ?? 10) * 1e6;
const weigh = (stream, pairs) => {
  const own = stream[$].owner[$], size = sizeOf(pairs);
  if (!fits(own, size)) { streamError(stream, ENHANCE_YOUR_CALM); return false; }
  own.memory += size;
  stream[$].memory += size;
  return true;
};
const rawOf = (pairs) => pairs.flatMap(([name, value]) => [name, value]);
const headersCame = (session, { id, flags }, pairs) => {
  const own = session[$], ends = (flags & END_STREAM) !== 0, { strict } = own;
  let stream = own.streams.get(id);
  if (stream) {
    const s = stream[$];
    if (s.gone) return true;
    if (s.remoteEnd) { streamError(stream, STREAM_CLOSED); return invalid(session); }
    const answer = session.type === CLIENT && !s.answered, info = answer && /^1/.test(pairs.find(([name]) => name === ':status')?.[1] ?? '');
    if (pairs.tooLong) { streamError(stream, session.type === CLIENT ? ENHANCE_YOUR_CALM : ENHANCE_YOUR_CALM); return true; }
    if (!wellFormed(pairs, RESPONSE, !answer) || (!answer && !ends) || (info && ends)) { streamError(stream, PROTOCOL_ERROR); return invalid(session); }
    if (tooMany(session, pairs)) { streamError(stream, ENHANCE_YOUR_CALM); return true; }
    if (!weigh(stream, pairs)) return true;
    idle.touch(stream);
    const headers = objectOf(pairs, strict), status = headers[':status'];
    if (status === 421 && answer && own.origins) own.origins.delete(`https://${s.sent?.[':authority']}`); // not the one to ask
    if (answer && !info) {
      s.answered = true;
      const length = lengthOf(pairs);
      if (Number.isNaN(length)) { streamError(stream, PROTOCOL_ERROR); return invalid(session); }
      if (s.method !== 'HEAD' && status !== 304 && s.method !== 'CONNECT') s.expected = length;
      if (ends && s.expected) { streamError(stream, PROTOCOL_ERROR); return invalid(session); }
    }
    if (ends) { s.remoteEnd = true; if (answer) s.endAfterHeaders = true; within(stream, () => stream.push(null)); }
    const raw = rawOf(pairs), name = !answer ? 'trailers' : info ? status === 100 ? 'continue' : 'headers' : s.promised ? 'push' : 'response';
    process.nextTick(() => within(stream, () => {
      if (name === 'response' || name === 'push') tellOf2(stream, 'finish', () => ({ headers, flags }));
      if (name === 'continue') stream.emit('continue');
      stream.emit(name === 'continue' ? 'headers' : name, headers, flags, raw);
    }));
    if (ends) maybeClosed(stream);
    return true;
  }
  if (session.type === CLIENT) return (isOurs(session, id) ? id < own.next : id <= own.last) || fail(session, PROTOCOL_ERROR);
  if (isOurs(session, id)) return fail(session, PROTOCOL_ERROR);
  if (id <= own.last) return fail(session, STREAM_CLOSED);
  own.last = id;
  if (own.closed && !own.pendingClose) { rst(session, id, REFUSED_STREAM); return true; }
  const open = own.theirs, rejected = (code) => {
    rst(session, id, code);
    if (++own.rejected > (own.options.maxSessionRejectedStreams ?? 100)) return fail(session, ENHANCE_YOUR_CALM);
    return true;
  };
  if (open >= (own.announced.maxConcurrentStreams ?? MOST)) return own.local.maxConcurrentStreams <= open ? fail(session, PROTOCOL_ERROR) : rejected(REFUSED_STREAM);
  if (pairs.tooLong || tooMany(session, pairs) || !fits(own, sizeOf(pairs))) return rejected(ENHANCE_YOUR_CALM);
  const length = lengthOf(pairs);
  const isExtended = pairs.some(([name]) => name === ':protocol');
  if (!wellFormed(pairs, REQUEST) || Number.isNaN(length) || (ends && length) || (isExtended && !own.local.enableConnectProtocol)) { rst(session, id, PROTOCOL_ERROR); return invalid(session); }
  const headers = objectOf(pairs, strict), raw = rawOf(pairs);
  stream = new ServerHttp2Stream(session, own.options);
  const s = stream[$];
  s.expected = length;
  s.method = headers[':method'];
  s.authority = headers[':authority'] ?? headers.host;
  s.scheme = headers[':scheme'];
  stream._begin(id);
  weigh(stream, pairs);
  if (ends) { s.remoteEnd = s.endAfterHeaders = true; stream.push(null); }
  if (s.method === 'HEAD') s.head = true;
  tell('server.stream.created', () => ({ stream, headers }));
  process.nextTick(() => {
    if (stream.destroyed) return;
    s.announced = true;
    tell('server.stream.start', () => ({ stream, headers }));
    if (!session.emit('stream', stream, headers, flags, raw)) stream.close();
  });
  return true;
};
const tellOf2 = (stream, name, more) => { if (stream[$].session) tellOf(stream, name, more); };
const tooMany = (session, pairs) => pairs.length > Math.max(session.type === SERVER ? 4 : 1, session[$].options.maxHeaderListPairs ?? 128);
const promisedStream = (session, { id, promised, flags }, pairs) => {
  const own = session[$], parent = own.streams.get(id);
  own.last = promised;
  if (!parent || parent[$].gone) { rst(session, promised, CANCEL); return true; }
  if (!wellFormed(pairs, REQUEST)) { rst(session, promised, PROTOCOL_ERROR); return invalid(session); }
  if (own.reserved >= (own.options.maxReservedRemoteStreams ?? 200)) { rst(session, promised, CANCEL); return true; }
  const headers = objectOf(pairs, own.strict), stream = new ClientHttp2Stream(session, own.options), s = stream[$];
  s.promised = s.localEnd = s.headersSent = s.announced = true;
  s.head = headers[':method'] === 'HEAD';
  stream._begin(promised);
  stream.end();
  process.nextTick(() => {
    tell('client.stream.created', () => ({ stream, headers }));
    tell('client.stream.start', () => ({ stream, headers }));
    if (!session.emit('stream', stream, headers, flags, rawOf(pairs))) stream.close();
  });
  return true;
};

// ---- Sessions

const bound = new WeakMap(); // sockets and their sessions
// What programs get as the socket: it cannot be read from or written to behind the session's back.
const HANDS_OFF = new Set(['emit', 'end', 'pause', 'read', 'resume', 'write', 'setEncoding', 'setKeepAlive', 'setNoDelay']);
const boundTo = (session) => (session.destroyed ? undefined : session[$].socket);
const socketProxy = (session) => new Proxy(session, {
  get(target, name) {
    if (name === 'setTimeout' || name === 'ref' || name === 'unref' || name === 'destroy') return target[name].bind(target);
    if (HANDS_OFF.has(name)) throw problem('NO_SOCKET_MANIPULATION');
    const socket = boundTo(target);
    if (!socket) throw problem('SOCKET_UNBOUND');
    const value = socket[name];
    return typeof value === 'function' ? value.bind(socket) : value;
  },
  has(target, name) { const socket = boundTo(target); if (!socket) throw problem('SOCKET_UNBOUND'); return name in socket; },
  getPrototypeOf(target) { const socket = boundTo(target); if (!socket) throw problem('SOCKET_UNBOUND'); return Reflect.getPrototypeOf(socket); },
  set(target, name, value) {
    if (name === 'setTimeout' || name === 'ref' || name === 'unref') { target[name] = value; return true; }
    if (HANDS_OFF.has(name)) throw problem('NO_SOCKET_MANIPULATION');
    const socket = boundTo(target);
    if (!socket) throw problem('SOCKET_UNBOUND');
    socket[name] = value;
    return true;
  },
});
class Http2Session extends EventEmitter {
  constructor(type, options, socket) {
    super();
    if (!(socket instanceof Duplex)) throw check.invalidType('socket', 'Duplex', socket);
    if (bound.has(socket)) throw problem('SOCKET_BOUND');
    bound.set(socket, this);
    const own = {
      type, options, socket, strict: options.strictSingleValueFields !== false, connecting: true, closed: false, destroyed: false, over: false, destroyCode: undefined, goawayCode: undefined, goawayLast: undefined,
      streams: new Map(), pending: new Set(), waiting: [], ready: new Set(), next: type === CLIENT ? 1 : 2, last: 0,
      encoder: new Encoder(), decoder: new Decoder(), out: [], input: undefined, preface: type === SERVER, greeted: false, block: undefined, scheduled: false, full: false, writing: 0,
      local: initialSettings(), remote: initialSettings(), announced: {}, asked: [], pings: [], sendWindow: WINDOW, window: WINDOW, wide: WINDOW, unread: 0, debt: 0, memory: 0, unacked: 0, lost: false, invalid: 0, rejected: 0, idle: 0, bytes: 0, framesSent: 0, framesReceived: 0, origins: undefined, proxy: undefined,
      get ours() { return count(this, type === CLIENT ? 1 : 0); }, get theirs() { return count(this, type === CLIENT ? 0 : 1); }, get reserved() { return count(this, 0); },
    };
    hide(this, own);
    own.proxy = socketProxy(this);
    socket.on('error', (error) => {
      if (error.code === 'ECONNRESET' && own.goawayCode !== undefined) return void this.destroy();
      this.destroy(error);
    });
    socket.on('close', () => {
      if (own.gone) return;
      const error = own.connecting && !own.destroyed ? check.make(Error, 'ERR_SOCKET_CLOSED', 'Socket is closed') : undefined;
      for (const stream of [...own.streams.values(), ...own.pending]) stream.close(CANCEL);
      own.lost = !own.destroyed;
      this.close();
      closeSession(this, NO_ERROR, error);
    });
    const start = () => {
      if (own.destroyed) return;
      if (socket.destroyed) return;
      own.connecting = false;
      if (type === CLIENT) own.out.push(Buffer.from(PREFACE, 'latin1'));
      const { settings } = options;
      own.unacked++;
      ask(this, settings === undefined ? {} : checkSettings(settings));
      if (options.connectionWindowSize !== undefined) this.setLocalWindowSize(options.connectionWindowSize);
      own.out.unshift(...(type === CLIENT ? [own.out.splice(own.out.findIndex((part) => part.length === 24 && part[0] === 80), 1)[0]] : []));
      socket.on('data', (bytes) => receive(this, Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)));
      socket.on('end', () => { if (!own.destroyed && !own.over) { if (socket.allowHalfOpen) socket.end(); } });
      if (type === CLIENT) for (const stream of [...own.pending]) if (own.closed) stream.destroy(problem('GOAWAY_SESSION')); else stream._go();
      schedule(this);
      if (type === CLIENT) this.emit('connect', this, socket); else later(this, 'connect', this, socket);
    };
    if (socket.connecting || socket.secureConnecting) socket.once(socket instanceof tls.TLSSocket ? 'secureConnect' : 'connect', start);
    else if (type === SERVER) start(); else process.nextTick(start);
  }
  get encrypted() { const { socket, connecting } = this[$]; return connecting || !socket ? undefined : !!socket.encrypted; }
  get alpnProtocol() { const { socket, connecting } = this[$]; return connecting || !socket ? undefined : socket.encrypted ? String(socket.alpnProtocol || 'h2') : 'h2c'; }
  get originSet() {
    const own = this[$];
    if (!this.encrypted || this.destroyed) return undefined;
    if (!own.origins) {
      const { socket } = own, port = socket.remotePort;
      own.origins = new Set([`https://${typeof socket.servername === 'string' && socket.servername && !net.isIP(socket.servername) ? socket.servername : net.isIPv6(socket.remoteAddress) ? `[${socket.remoteAddress}]` : socket.remoteAddress}${port && port !== 443 ? `:${port}` : ''}`]);
    }
    return [...own.origins];
  }
  get connecting() { return this[$].connecting; }
  get closed() { return this[$].closed; }
  get destroyed() { return this[$].destroyed; }
  get type() { return this[$].type; }
  get socket() { return this[$].gone ? undefined : this[$].proxy; }
  get goawayCode() { return this[$].goawayCode; }
  get goawayLastStreamID() { return this[$].goawayLast; }
  get pendingSettingsAck() { return this[$].unacked > 0; }
  get localSettings() { const own = this[$]; return own.destroyed || own.connecting ? {} : own.localView ??= { ...own.local }; }
  get remoteSettings() { const own = this[$]; return own.destroyed || own.connecting ? {} : own.remoteView ??= { ...own.remote }; }
  get state() {
    const own = this[$];
    if (own.destroyed || own.connecting) return {};
    return {
      effectiveLocalWindowSize: own.wide, effectiveRecvDataLength: own.wide - own.window, nextStreamID: own.next, localWindowSize: own.window, lastProcStreamID: own.last, remoteWindowSize: own.sendWindow,
      outboundQueueSize: own.out.length, deflateDynamicTableSize: own.encoder.size, inflateDynamicTableSize: own.decoder.size,
    };
  }
  setNextStreamID(id) {
    if (this.destroyed) throw problem('INVALID_SESSION');
    check.number(id, 'id');
    if (!(id > 0 && id <= MOST)) throw check.outOfRange('id', '> 0 and <= 4294967295', id);
    this[$].next = id;
  }
  setLocalWindowSize(size) {
    if (this.destroyed) throw problem('INVALID_SESSION');
    check.int32(size, 'windowSize', 0);
    const own = this[$], more = size - own.wide;
    own.wide = size;
    const kept = Math.min(own.debt, Math.max(more, 0));
    own.debt -= kept;
    if (more < 0) own.debt -= more; // a smaller one is reached by giving less back
    else if (more > kept) { own.window += more - kept; grow(this, 0, more - kept); }
  }
  ping(payload, callback) {
    if (this.destroyed) throw problem('INVALID_SESSION');
    if (typeof payload === 'function') [payload, callback] = [undefined, payload];
    if (payload !== undefined) { check.view(payload, 'payload'); if (payload.byteLength !== 8) throw problem('PING_LENGTH'); }
    check.function(callback, 'callback');
    const own = this[$];
    if (own.pings.length >= (own.options.maxOutstandingPings ?? 10)) { process.nextTick(callback, problem('PING_CANCEL')); return false; }
    const bytes = Buffer.alloc(8);
    if (payload) bytes.set(new Uint8Array(payload.buffer, payload.byteOffset, 8)); else bytes.writeDoubleBE(performance.now());
    if (own.connecting) { this.once('connect', () => this.ping(payload, callback)); return undefined; }
    own.pings.push({ callback, start: performance.now() });
    frame(this, PING, 0, 0, bytes);
    return true;
  }
  settings(settings, callback) {
    if (this.destroyed) throw problem('INVALID_SESSION');
    check.object(settings, 'settings');
    checkSettings(settings);
    if (callback !== undefined) check.function(callback, 'callback');
    this[$].unacked++;
    if (this[$].connecting) return void this.once('connect', () => ask(this, settings, callback));
    ask(this, settings, callback);
  }
  goaway(code = NO_ERROR, last = 0, more) {
    if (this.destroyed) throw problem('INVALID_SESSION');
    if (more !== undefined) check.view(more, 'opaqueData');
    check.number(code, 'code');
    check.number(last, 'lastStreamID');
    const go = () => sendGoaway(this, code, last, more);
    if (this[$].connecting) this.once('connect', go); else go();
  }
  destroy(error = NO_ERROR, code) {
    if (this.destroyed) return;
    if (typeof error === 'number') [code, error] = [error, error === NO_ERROR ? undefined : problem('SESSION_ERROR', error)];
    if (code === undefined && error) code = INTERNAL_ERROR;
    closeSession(this, code, error);
  }
  close(callback) {
    const own = this[$];
    if (own.closed || own.destroyed) return;
    own.closed = true;
    if (typeof callback === 'function') this.once('close', callback);
    this.goaway();
    maybeDone(this);
  }
  ref() { this[$].socket?.ref?.(); }
  unref() { this[$].socket?.unref?.(); }
  setTimeout(ms, callback) { return this.destroyed ? this : idle.set(this, ms, callback); }
  _onTimeout() { if (!this.destroyed) this.emit('timeout'); }
  // An asynchronous listener failed.
  [Symbol.for('nodejs.rejection')](error, event, stream) { if (event === 'stream') stream.destroy(error); else this.destroy(error); }
  [Symbol.asyncDispose]() { return new Promise((resolve) => { if (this[$].gone) resolve(); else this.close(() => resolve()); }); }
  [inspect.custom](depth, options, show = inspect) {
    if (depth < 0) return this;
    return `Http2Session ${show({ type: this.type, closed: this.closed, destroyed: this.destroyed, state: this.state, localSettings: this.localSettings, remoteSettings: this.remoteSettings }, { ...options, depth: options?.depth === undefined || options.depth === null ? null : options.depth - 1 })}`;
  }
}
// Streams of one side that are not over: a side's have odd numbers or even ones.
const count = (own, odd) => { let all = 0; for (const [id, stream] of own.streams) if (id % 2 === odd && !stream[$].gone) all++; return all; };
const sendGoaway = (session, code, last, more) => {
  const own = session[$], payload = Buffer.alloc(8 + (more?.byteLength ?? 0));
  payload.writeUInt32BE(last > 0 ? last : own.last, 0);
  payload.writeUInt32BE(code >>> 0, 4);
  if (more) payload.set(new Uint8Array(more.buffer, more.byteOffset, more.byteLength), 8);
  frame(session, GOAWAY, 0, 0, payload);
};
const ask = (session, settings, callback) => {
  const own = session[$];
  if (own.destroyed) return;
  if (own.asked.length >= (own.options.maxOutstandingSettings ?? 10)) return void session.destroy(problem('MAX_PENDING_SETTINGS_ACK'));
  const known = { ...settings };
  if (known.maxHeaderSize !== undefined) known.maxHeaderListSize = known.maxHeaderSize;
  if (known.maxHeaderListSize !== undefined) known.maxHeaderSize = known.maxHeaderListSize;
  for (const name of Object.keys(known)) if (known[name] === undefined) delete known[name];
  own.asked.push({ settings: known, callback, start: performance.now() });
  Object.assign(own.announced, known);
  if (known.customSettings) { own.local.customSettings = { ...own.local.customSettings, ...known.customSettings }; own.localView = undefined; }
  frame(session, SETTINGS, 0, 0, packed(settings));
};
// Closed, and nothing is left to do or to send.
const maybeDone = (session) => {
  const own = session[$];
  if (own.destroyed || !own.closed || own.streams.size || own.pending.size || own.out.length || own.ready.size) return;
  session.destroy();
};
const closeSession = (session, code, error) => {
  const own = session[$], { socket } = own;
  if (own.destroyed) return;
  own.destroyed = true;
  own.destroyCode = code;
  own.quiet = true;
  idle.stop(session);
  session.removeAllListeners('timeout');
  const cancel = problem('STREAM_CANCEL');
  if (error) cancel.cause = error;
  for (const stream of [...own.pending]) stream.destroy(cancel);
  for (const stream of [...own.streams.values()]) {
    if (own.type === SERVER && !stream[$].announced) process.nextTick(() => stream.destroy(error)); // once the program knows it
    else stream.destroy(error);
  }
  for (const { callback } of own.pings.splice(0)) callback(problem('PING_CANCEL'));
  for (const { callback } of own.asked.splice(0)) callback?.(problem('SETTINGS_CANCEL'));
  const over = () => {
    own.gone = true;
    own.socket = undefined;
    bound.delete(socket);
    process.nextTick(() => {
      own.lost = true;
      if (error) session.emit('error', error);
      session.emit('close');
    });
  };
  if (socket.destroyed || own.connecting) {
    own.over = true;
    if (!socket.destroyed) socket.destroy();
    return over();
  }
  if (!own.closed || code) sendGoaway(session, code ?? NO_ERROR, 0);
  // The last frames go out before the socket ends.
  own.scheduled = true;
  flush(session);
  own.over = true;
  let done = false;
  const close = () => { if (!done) { done = true; over(); } };
  socket.once('close', close);
  if (own.closed && !error) { socket.resume(); socket.end(); }
  else if (socket.writableLength) socket.end(() => socket.destroy());
  else socket.destroy();
};

// ---- A server's side

const checkStatus = (headers, raw) => {
  const status = headers[':status'] === undefined ? (headers[':status'] = 200) : raw ? headers[':status'] | 0 : (headers[':status'] |= 0);
  if (status < 200 || status > 599) throw problem('STATUS_INVALID', status);
  return status;
};
class ServerHttp2Stream extends Http2Stream {
  constructor(session, options) { super(session, options); }
  get pushAllowed() { const s = this[$]; return !this.destroyed && !s.closed && !!s.session && !s.session.closed && !s.session.destroyed && s.session[$].remote.enablePush; }
  _respondNow() { this.respond(); }
  _answer(headers, options, file) {
    const s = this[$];
    if (this.destroyed || s.closed) throw problem('INVALID_STREAM');
    if (s.headersSent) throw problem('HEADERS_SENT');
    if (options !== undefined) check.object(options, 'options');
    const own = s.session[$], raw = Array.isArray(headers) ? headers : undefined;
    if (raw && raw.length % 2) throw check.invalidValue('headers', headers);
    const all = copyOf(headers ?? {}), status = checkStatus(all, raw);
    if (file && NOTHING_SENT.has(status)) throw problem('PAYLOAD_FORBIDDEN', status);
    if (options?.sendDate !== false && !has(all, 'date')) all.date = now();
    return { all, status, own, options: { ...options }, raw };
  }
  _sendAnswer(all, options, raw) {
    const s = this[$], status = all[':status'] | 0;
    let given = all;
    if (raw) { given = [...raw]; if (!has(pairedOf(raw), ':status')) given.unshift(':status', status); if (!has(pairedOf(raw), 'date') && all.date !== undefined) given.push('date', all.date); given[sensitiveHeaders] = raw[sensitiveHeaders]; }
    const pairs = pairsOf(given, RESPONSE, s.session[$].strict);
    s.sent = all;
    s.headersSent = true;
    idle.touch(this);
    const ends = !!options.endStream || s.head || NOTHING_SENT.has(status);
    if (options.waitForTrailers && !ends) s.trailers = true;
    if (ends) s.localEnd = true;
    sendHeaders(s.session, HEADERS, ends ? END_STREAM : 0, s.id, pairs, undefined, this);
    tell('server.stream.finish', () => ({ stream: this, headers: all, flags: ends ? 5 : 4 }));
    if (ends) { if (!this.writableEnded) this.end(); maybeClosed(this); }
  }
  respond(headers, options) {
    const { all, options: chosen, raw } = this._answer(headers, options);
    this._sendAnswer(all, chosen, raw);
  }
  additionalHeaders(headers) {
    const s = this[$];
    if (this.destroyed || s.closed) throw problem('INVALID_STREAM');
    if (s.headersSent) throw problem('HEADERS_AFTER_RESPOND');
    check.object(headers, 'headers');
    const all = copyOf(headers);
    if (all[':status'] !== undefined) {
      const status = all[':status'] |= 0;
      if (status === 101) throw problem('STATUS_101');
      if (status < 100 || status >= 200) throw problem('INVALID_INFO_STATUS', headers[':status']);
    }
    const pairs = pairsOf(all, RESPONSE, s.session[$].strict);
    idle.touch(this);
    (s.sentInfo ??= []).push(all);
    sendHeaders(s.session, HEADERS, 0, s.id, pairs, undefined, this);
  }
  pushStream(headers, options, callback) {
    if (!this.pushAllowed) throw problem('PUSH_DISABLED');
    const s = this[$], { session } = s, own = session[$];
    if (s.pushed) throw problem('NESTED_PUSH');
    idle.touch(this);
    if (typeof options === 'function') [options, callback] = [undefined, options];
    check.function(callback, 'callback');
    check.object(options ?? {}, 'options');
    check.object(headers, 'headers');
    const all = copyOf(headers), ends = !!options?.endStream;
    all[':method'] ??= 'GET';
    all[':authority'] ??= s.authority;
    all[':scheme'] ??= s.scheme;
    all[':path'] ??= '/';
    const pairs = pairsOf(all, REQUEST, own.strict), head = all[':method'] === 'HEAD';
    if (own.next > WIDEST) return void process.nextTick(callback, problem('OUT_OF_STREAMS'));
    const id = own.next, number = Buffer.allocUnsafe(4);
    if (own.ours >= own.remote.maxConcurrentStreams) return void process.nextTick(callback, problem('STREAM_CANCEL'));
    own.next += 2;
    number.writeUInt32BE(id);
    const stream = new ServerHttp2Stream(session, own.options), t = stream[$];
    t.pushed = t.remoteEnd = t.announced = true;
    t.head = head;
    t.sent = all;
    t.authority = all[':authority'];
    t.scheme = all[':scheme'];
    stream.push(null);
    sendHeaders(session, PUSH_PROMISE, 0, s.id, pairs, number, stream);
    stream._begin(id);
    tell('server.stream.created', () => ({ stream, headers: all }));
    if (ends || head) { t.head = true; stream.end(); }
    process.nextTick(callback, null, stream, all, 0);
    tell('server.stream.start', () => ({ stream, headers: all }));
  }
  respondWithFD(fd, headers, options) {
    const { all, options: chosen } = this._answer(headers, options, true), handle = typeof fd === 'object' && fd !== null && typeof fd.fd === 'number';
    if (!handle && typeof fd !== 'number') throw check.invalidType('fd', ['number', 'FileHandle'], fd);
    checkFile(chosen);
    idle.touch(this);
    if (chosen.statCheck === undefined) return sendFile(this, handle ? fd.fd : fd, all, chosen, false, handle && fd);
    require('fs').fstat(handle ? fd.fd : fd, (error, stat) => {
      if (this.destroyed || this.closed) return;
      if (error) return void this.destroy(error);
      if (chosen.statCheck.call(this, stat, all, { offset: chosen.offset ?? 0, length: chosen.length ?? -1 }) === false) return;
      sendFile(this, handle ? fd.fd : fd, all, chosen, false, handle && fd);
    });
  }
  respondWithFile(path, headers, options) {
    const { all, options: chosen } = this._answer(headers, options, true), fs = require('fs');
    checkFile(chosen);
    if (typeof path !== 'string' && !Buffer.isBuffer(path) && !(path instanceof URL)) throw check.invalidType('path', ['string', 'Buffer', 'URL'], path);
    idle.touch(this);
    const failed = (error) => {
      if (chosen.onError) return void chosen.onError(error);
      this.destroy(error);
    };
    fs.open(path, 'r', (error, fd) => {
      if (error) { if (!this.destroyed && !this.closed) failed(error); return; }
      const leave = () => fs.close(fd, () => {});
      if (this.destroyed || this.closed) return leave();
      fs.fstat(fd, (wrong, stat) => {
        if (this.destroyed || this.closed) return leave();
        if (wrong) { leave(); return failed(wrong); }
        const plain = stat.isFile();
        if (!plain) {
          if (chosen.offset > 0 || chosen.length >= 0 || stat.isDirectory()) { leave(); return failed(problem(stat.isDirectory() ? 'SEND_FILE' : 'SEND_FILE_NOSEEK')); }
        }
        const span = { offset: chosen.offset ?? 0, length: chosen.length ?? -1 };
        if (chosen.statCheck?.call(this, stat, all, span) === false || this[$].headersSent) return leave();
        Object.assign(chosen, span);
        if (plain) {
          chosen.length = Math.max(0, span.length < 0 ? stat.size - span.offset : Math.min(stat.size - span.offset, span.length));
          all['content-length'] = chosen.length;
        }
        sendFile(this, fd, all, chosen, true);
      });
    });
  }
}
const checkFile = (options) => {
  for (const [name, type] of [['offset', 'number'], ['length', 'number'], ['statCheck', 'function']]) if (options[name] !== undefined && typeof options[name] !== type) throw check.invalidValue(`options.${name}`, options[name]);
};
const sendFile = (stream, fd, headers, options, own, handle) => {
  const fs = require('fs'), { offset = 0, length = -1 } = options;
  const leave = () => { if (own) fs.close(fd, () => {}); };
  try { stream._sendAnswer(headers, options); } catch (error) { leave(); return void stream.destroy(error); }
  if (stream.writableEnded) return leave();
  let at = offset > 0 ? offset : null, left = length < 0 ? Infinity : length;
  const next = () => {
    if (stream.destroyed || stream.closed) return leave();
    if (left <= 0) { leave(); return void stream.end(); }
    const buffer = Buffer.allocUnsafe(Math.min(left, 65536));
    fs.read(fd, buffer, 0, buffer.length, at, (error, size) => {
      if (error) { leave(); return void stream.close(INTERNAL_ERROR); }
      if (!size) { leave(); return void stream.end(); }
      if (at !== null) at += size;
      left -= size;
      if (stream.destroyed || stream.closed) return leave();
      stream.write(buffer.subarray(0, size), next);
    });
  };
  if (own && at === null && length >= 0) at = 0;
  next();
};

class ServerHttp2Session extends Http2Session {
  constructor(options, socket, server) {
    super(SERVER, options, socket);
    this[$].server = server;
    server?.[$]?.sessions.add(this);
    this.once('close', () => server?.[$]?.sessions.delete(this));
  }
  get server() { return this[$].server; }
  altsvc(alt, where) {
    if (this.destroyed) throw problem('INVALID_SESSION');
    let id = 0, origin;
    if (typeof where === 'string') origin = originOf(where);
    else if (typeof where === 'number') { if (!(Number.isInteger(where) && where > 0 && where <= MOST)) throw check.outOfRange('originOrStream', '> 0 && < 4294967296', where); id = where; }
    else if (where !== undefined) {
      if (where !== null && typeof where === 'object') origin = where.origin;
      if (typeof origin !== 'string') throw check.invalidType('originOrStream', ['string', 'number', 'URL', 'Object'], where);
    }
    if (origin !== undefined && (origin === 'null' || !origin)) throw problem('ALTSVC_INVALID_ORIGIN');
    check.string(alt, 'alt');
    if (!/^[\x09\x20-\x7e\x80-\xff]*$/.test(alt) || /[^\x21\x23-\x5b\x5d-\x7e\x09\x20\x22\x5c]/.test(alt)) throw check.make(TypeError, 'ERR_INVALID_CHAR', 'Invalid character in alt');
    origin ??= '';
    if (alt.length + origin.length > 16382) throw problem('ALTSVC_LENGTH');
    if (id ? !this[$].streams.has(id) : !origin) return;
    const size = Buffer.allocUnsafe(2);
    size.writeUInt16BE(origin.length);
    frame(this, ALTSVC, 0, id, Buffer.concat([size, Buffer.from(origin, 'latin1'), Buffer.from(alt, 'latin1')]));
  }
  origin(...origins) {
    if (this.destroyed) throw problem('INVALID_SESSION');
    if (!origins.length) return;
    const parts = [];
    let all = 0;
    for (const given of origins) {
      let origin = given;
      if (typeof origin === 'string') origin = originOf(origin);
      else if (origin !== null && typeof origin === 'object') origin = origin.origin;
      check.string(origin, 'origin');
      if (origin === 'null') throw problem('INVALID_ORIGIN');
      const size = Buffer.allocUnsafe(2);
      size.writeUInt16BE(origin.length & 65535);
      parts.push(size, Buffer.from(origin, 'latin1'));
      all += origin.length + 2;
      if (all > 16382) throw problem('ORIGIN_LENGTH');
    }
    frame(this, ORIGIN, 0, 0, Buffer.concat(parts));
  }
}
const originOf = (text) => new URL(text).origin;

// ---- A client's side

class ClientHttp2Stream extends Http2Stream {}

class ClientHttp2Session extends Http2Session {
  constructor(options, socket) { super(CLIENT, options, socket); }
  request(given, options) {
    const own = this[$];
    if (this.destroyed && !own.lost) throw problem('INVALID_SESSION');
    if (this.closed && !own.lost) throw problem('GOAWAY_SESSION');
    idle.touch(this);
    if (given !== undefined && !Array.isArray(given) && (given === null || typeof given !== 'object')) throw check.invalidType('headers', ['Array', 'Object'], given);
    if (options !== undefined) check.object(options, 'options');
    options = { ...options };
    const headers = copyOf(given ?? {}), more = {};
    const set = (name, value) => { if (headers[name] === undefined) headers[name] = more[name] = value; };
    set(':method', 'GET');
    const connect = headers[':method'] === 'CONNECT', extended = headers[':protocol'] !== undefined;
    if (!connect || extended) {
      if (headers.host === undefined) set(':authority', own.authority);
      set(':scheme', own.protocol.slice(0, -1));
      set(':path', '/');
    } else {
      if (headers[':authority'] === undefined) throw problem('CONNECT_AUTHORITY');
      if (headers[':scheme'] !== undefined) throw problem('CONNECT_SCHEME');
      if (headers[':path'] !== undefined) throw problem('CONNECT_PATH');
    }
    for (const [name, type] of [['endStream', 'boolean'], ['weight', undefined], ['parent', 'number'], ['exclusive', 'boolean'], ['silent', 'boolean']]) if (type && options[name] !== undefined && options[name] !== null && typeof options[name] !== type || type && options[name] === null) throw check.invalidType(`options.${name}`, type, options[name]);
    if (options.weight !== undefined || options.parent !== undefined || options.exclusive !== undefined || options.silent !== undefined) deprecated();
    const { signal } = options;
    if (signal !== undefined) check.signal(signal, 'options.signal');
    if (options.endStream === undefined) options.endStream = MEANINGLESS.has(headers[':method']);
    let raw = headers;
    if (Array.isArray(given)) {
      if (given.length % 2) throw check.invalidValue('headers', given);
      raw = [...Object.entries(more).flat(), ...given];
      raw[sensitiveHeaders] = given[sensitiveHeaders];
    }
    const pairs = pairsOf(raw, REQUEST, own.strict);
    const stream = new ClientHttp2Stream(this, own.options), s = stream[$];
    s.sent = headers;
    s.method = headers[':method'];
    s.head = false;
    s.headersSent = true;
    if (own.lost || own.next > WIDEST) { setImmediate(() => stream.destroy(problem(own.lost ? 'INVALID_SESSION' : 'OUT_OF_STREAMS'))); return stream; }
    if (options.waitForTrailers) s.trailers = true;
    if (options.endStream) stream.end();
    own.pending.add(stream);
    tell('client.stream.created', () => ({ stream, headers }));
    if (signal) {
      const stop = () => stream.destroy(Object.assign(new Error('The operation was aborted', { cause: signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' }));
      if (signal.aborted) process.nextTick(stop);
      else { signal.addEventListener('abort', stop, { once: true }); stream.once('close', () => signal.removeEventListener('abort', stop)); }
    }
    const go = () => {
      if (stream.destroyed || own.destroyed) return;
      if (own.next > WIDEST) return void stream.destroy(problem('OUT_OF_STREAMS'));
      const id = own.next;
      own.next += 2;
      own.pending.delete(stream);
      if (options.endStream) s.localEnd = true;
      sendHeaders(this, HEADERS, options.endStream ? END_STREAM : 0, id, pairs, undefined, stream);
      stream._begin(id);
      tell('client.stream.start', () => ({ stream, headers }));
    };
    stream._go = () => { if (own.ours < own.remote.maxConcurrentStreams && !own.waiting.length) go(); else own.waiting.push({ stream, go }); };
    if (!own.connecting) stream._go();
    return stream;
  }
}

const connect = (authority, options, listener) => {
  if (typeof options === 'function') [options, listener] = [undefined, options];
  if (options !== undefined && options !== null) check.object(options, 'options');
  options = checkOptions({ ...options });
  if (typeof authority === 'string') authority = new URL(authority);
  if (authority === null || typeof authority !== 'object') throw check.invalidType('authority', ['string', 'URL', 'Object'], authority);
  const protocol = authority.protocol || options.protocol || 'https:', port = String(authority.port !== undefined && authority.port !== '' ? authority.port : protocol === 'http:' ? 80 : 443);
  let host = 'localhost';
  if (authority.hostname) host = authority.hostname.replace(/^\[|\]$/g, '');
  else if (authority.host) host = authority.host;
  let socket;
  if (typeof options.createConnection === 'function') socket = options.createConnection(authority, options);
  else if (protocol === 'http:') socket = net.connect({ port, host, ...options });
  else if (protocol === 'https:') socket = tls.connect({ ...options, port, host, ALPNProtocols: options.ALPNProtocols ?? ['h2'], ...(options.servername === undefined && !net.isIP(host) && { servername: host }) });
  else throw problem('UNSUPPORTED_PROTOCOL', protocol);
  const session = new ClientHttp2Session(options, socket), own = session[$], name = options.servername || host;
  own.authority = `${net.isIPv6(name) ? `[${name}]` : name}:${port}`;
  own.protocol = protocol;
  if (typeof listener === 'function') session.once('connect', listener);
  return session;
};
Object.defineProperty(connect, Symbol.for('nodejs.util.promisify.custom'), {
  value: (authority, options) => new Promise((resolve, reject) => {
    const session = connect(authority, options, () => { session.removeListener('error', reject); resolve(session); });
    session.once('error', reject);
  }),
});

// ---- Servers

const checkOptions = (options) => {
  if (options.settings !== undefined) check.object(options.settings, 'options.settings');
  for (const name of ['maxSessionInvalidFrames', 'maxSessionRejectedStreams', 'streamResetBurst', 'streamResetRate']) if (options[name] !== undefined) check.uint32(options[name], `options.${name}`);
  if (options.connectionWindowSize !== undefined) check.integer(options.connectionWindowSize, 'options.connectionWindowSize', 1, WIDEST);
  if (options.maxOriginSetSize !== undefined) { check.number(options.maxOriginSetSize, 'options.maxOriginSetSize'); if (!(options.maxOriginSetSize >= 0)) throw check.outOfRange('options.maxOriginSetSize', '>= 0', options.maxOriginSetSize); }
  if (options.unknownProtocolTimeout !== undefined) check.uint32(options.unknownProtocolTimeout, 'options.unknownProtocolTimeout');
  if (options.remoteCustomSettings) {
    if (options.remoteCustomSettings.length > 10) throw problem('TOO_MANY_CUSTOM_SETTINGS');
    options.remoteCustomSettings = [...options.remoteCustomSettings];
  }
  return options;
};
const serverOptions = (options) => {
  check.object(options, 'options');
  options = checkOptions({ ...options });
  options.unknownProtocolTimeout ??= 10000;
  options.Http2ServerRequest ??= Http2ServerRequest;
  options.Http2ServerResponse ??= Http2ServerResponse;
  return options;
};
const serve = (server, options, listener) => {
  hide(server, { options, sessions: new Set() });
  server.timeout = 0;
  if (typeof listener === 'function') server.on('request', listener);
  server.on('newListener', (name) => { if (name === 'request' && !server[$].compat) { server[$].compat = true; server.on('stream', compatStream); } });
  if (typeof listener === 'function') { server[$].compat = true; server.on('stream', compatStream); }
};
const takeConnection = (server, socket) => {
  const { options } = server[$];
  if (socket.encrypted && socket.alpnProtocol !== 'h2') {
    if (options.allowHTTP1 && takeHttp1(server, socket)) return;
    if (server.emit('unknownProtocol', socket)) return;
    const timer = setTimeout(() => { if (!socket.destroyed) socket.destroy(); }, options.unknownProtocolTimeout).unref();
    socket.once('close', () => clearTimeout(timer));
    socket.end('HTTP/1.0 403 Forbidden\r\nContent-Type: text/plain\r\n\r\nMissing ALPN Protocol, expected `h2` to be available.\nIf this is a HTTP request: The server was not configured with the `allowHTTP1` option or a listener for the `unknownProtocol` event.\n');
    return;
  }
  begin(server, socket, options);
};
const begin = (server, socket, options) => {
  const session = new ServerHttp2Session(options, socket, server);
  session.on('stream', (stream, headers, flags, raw) => { if (server && !server.emit('stream', stream, headers, flags, raw) && session.listenerCount('stream') < 2) stream.close(); });
  if (!server) { session.removeAllListeners('stream'); return session; }
  session.on('error', (error) => server.emit('sessionError', error, session));
  if (options.origins && socket.encrypted) session.once('connect', () => session.origin(...options.origins));
  if (server.timeout) session.setTimeout(server.timeout);
  session.on('timeout', () => { if (session.destroyed) return; if (server.listenerCount('timeout')) server.emit('timeout', session); else if (session.listenerCount('timeout') < 2) session.destroy(); });
  socket[$server] = server;
  server.emit('session', session);
  return session;
};
const $server = '_server';
// HTTP/1 on a port of HTTP/2: node:http's server answers, behind a socket of its own.
const takeHttp1 = (server, socket) => {
  const own = server[$];
  own.http1 ??= new Promise((resolve, reject) => {
    const inner = require('http').createServer({ ...own.options.http1Options, ...(own.options.Http1IncomingMessage && { IncomingMessage: own.options.Http1IncomingMessage }), ...(own.options.Http1ServerResponse && { ServerResponse: own.options.Http1ServerResponse }) });
    for (const name of ['request', 'upgrade', 'checkContinue', 'checkExpectation', 'connect', 'clientError']) if (name === 'request' || server.listenerCount(name)) inner.on(name, (...args) => { if (name === 'request' || name === 'upgrade') for (const [key, value] of [['encrypted', true], ['alpnProtocol', false]]) Object.defineProperty(args[0].socket, key, { value, configurable: true }); server.emit(name, ...args); });
    const path = require('path').join(require('os').tmpdir(), `bao-http1-${process.pid}-${Math.random().toString(36).slice(2)}`);
    inner.on('error', reject).listen(path, () => resolve({ inner, path }));
    inner.unref?.();
  });
  own.http1.then(({ path }) => {
    const through = net.connect(path);
    through.on('error', () => socket.destroy());
    socket.on('error', () => through.destroy());
    socket.on('close', () => through.destroy());
    through.on('close', () => socket.end());
    socket.pipe(through).pipe(socket);
  }, () => socket.destroy());
  return true;
};
const closeAll = (server) => {
  const own = server[$];
  for (const session of own.sessions) session.close();
  own.http1?.then(({ inner }) => { inner.close(); inner.closeAllConnections?.(); }, () => {});
  own.http1 = undefined;
};
const shared = {
  setTimeout(ms, callback) {
    this.timeout = check.number(ms ?? 0, 'msecs', 0);
    if (callback !== undefined) { check.function(callback, 'callback'); this.on('timeout', callback); }
    return this;
  },
  updateSettings(settings) {
    check.object(settings, 'settings');
    checkSettings(settings);
    this[$].options.settings = { ...this[$].options.settings, ...settings };
  },
};
class Http2Server extends net.Server {
  constructor(options, listener) {
    options = serverOptions(options);
    super({ ...options, allowHalfOpen: true });
    serve(this, options, listener);
    this.on('connection', (socket) => takeConnection(this, socket));
  }
  close(callback) { super.close(callback); closeAll(this); return this; }
  [Symbol.for('nodejs.rejection')](error, event, ...args) { rejected(this, error, event, args); }
}
class Http2SecureServer extends tls.Server {
  constructor(options, listener) {
    options = serverOptions(options);
    if (!options.ALPNCallback) options.ALPNProtocols = options.allowHTTP1 ? ['h2', 'http/1.1'] : ['h2'];
    super(options);
    serve(this, options, listener);
    this.on('secureConnection', (socket) => takeConnection(this, socket));
    this.on('tlsClientError', (error, socket) => { socket.destroy(); });
  }
  close(callback) { super.close(callback); closeAll(this); return this; }
  [Symbol.for('nodejs.rejection')](error, event, ...args) { rejected(this, error, event, args); }
}
for (const Type of [Http2Server, Http2SecureServer]) for (const name of Object.keys(shared)) Object.defineProperty(Type.prototype, name, { value: shared[name], writable: true, configurable: true });
// An asynchronous listener failed.
const rejected = (server, error, event, args) => {
  if (event === 'stream') {
    const [stream] = args;
    if (stream.headersSent) stream.destroy(error);
    else { stream.respond({ ':status': 500 }); stream.end(); }
  } else if (event === 'request') {
    const [, response] = args;
    if (!response.headersSent) { for (const name of response.getHeaderNames()) response.removeHeader(name); response.statusCode = 500; response.end('Internal Server Error'); } else response.destroy(error);
  } else server.emit('error', error);
};
const createServer = (options, listener) => { if (typeof options === 'function') [options, listener] = [{}, options]; return new Http2Server(options === undefined ? {} : options, listener); };
const createSecureServer = (options = {}, listener) => { return new Http2SecureServer(options, listener); };
const performServerHandshake = (socket, options = {}) => begin(undefined, socket, checkOptions({ ...options }));

// ---- Requests and responses as node:http has them

const checkName = (name) => {
  if (typeof name !== 'string') throw check.invalidType('name', 'string', name);
  const trimmed = name.trim().toLowerCase();
  if (!TOKEN.test(trimmed) && trimmed[0] !== ':') throw badToken(name);
  return trimmed;
};
const checkHeader = (name, value) => {
  if (name[0] === ':') throw problem('PSEUDOHEADER_NOT_ALLOWED');
  if (!TOKEN.test(name)) throw badToken(name);
  if (value === undefined || value === null) throw problem('INVALID_HEADER_VALUE', value, name);
  if (isForbidden(name, value)) return connectionHeader(name);
  if (/[^\t\x20-\x7e\x80-\xff]/.test(String(value))) throw check.make(TypeError, 'ERR_INVALID_CHAR', `Invalid character in header content ["${name}"]`);
  return true;
};
let headerWarned = false;
const connectionHeader = (name) => {
  if (name !== 'connection') throw problem('INVALID_CONNECTION_HEADERS', name);
  if (!headerWarned) process.emitWarning('The provided connection header is not valid, the value will be dropped from the header and will never be in use.', 'UnsupportedWarning');
  headerWarned = true;
  return true;
};
const own = Symbol('compat');
// The socket of a request: what is done to it is done to its stream.
const streamSocket = (stream) => new Proxy(stream, {
  has(target, name) { const socket = target.session?.[$].socket; return name in target || (!!socket && name in socket); },
  get(target, name) {
    if (['on', 'once', 'end', 'emit', 'destroy'].includes(name)) return target[name].bind(target);
    if (name === 'writable' || name === 'destroyed') return target[name];
    if (name === 'readable') { if (target.destroyed) return false; return target.readable; }
    if (name === 'setTimeout') { const { session } = target; return session ? session.setTimeout.bind(session) : target.setTimeout.bind(target); }
    if (['write', 'read', 'pause', 'resume'].includes(name)) throw problem('NO_SOCKET_MANIPULATION');
    const from = target.session ? target.session[$].socket : target, value = from[name];
    return typeof value === 'function' ? value.bind(from) : value;
  },
  getPrototypeOf(target) { return Reflect.getPrototypeOf(target.session ? target.session[$].socket : target); },
  set(target, name, value) {
    if (['writable', 'readable', 'destroyed', 'on', 'once', 'end', 'emit', 'destroy'].includes(name)) target[name] = value;
    else if (name === 'setTimeout') { if (target.session) target.session.setTimeout = value; else target.setTimeout = value; } else if (['write', 'read', 'pause', 'resume'].includes(name)) throw problem('NO_SOCKET_MANIPULATION');
    else (target.session ? target.session[$].socket : target)[name] = value;
    return true;
  },
});
const { Readable, Stream } = require('stream');
class Http2ServerRequest extends Readable {
  constructor(stream, headers, options, rawHeaders) {
    super({ autoDestroy: false, ...options });
    Object.defineProperty(this, own, { value: { closed: false, didRead: false, stream, headers, rawHeaders, trailers: {}, rawTrailers: [], url: headers[':path'], aborted: false, method: headers[':method'] } });
    stream[own] = Object.assign(stream[own] ?? {}, { request: this });
    stream.on('trailers', (trailers, flags, raw) => { const s = this[own]; if (s) { Object.assign(s.trailers, trailers); s.rawTrailers.push(...raw); } });
    stream.on('end', () => { const s = this[own]; if (!s.closed || !this._readableState.ended) this.push(null); if (!s.didRead && this.readableFlowing === null) this.resume(); });
    stream.on('error', () => {}); // those of the stream stay there
    stream.on('aborted', () => { const s = this[own]; if (!s.aborted) { s.aborted = true; this.emit('aborted'); } });
    stream.on('close', () => { const s = this[own]; if (s.closed) return; s.closed = true; if (!this._readableState.ended) this.push(null); s.proxy = undefined; this.emit('close'); });
    stream.on('timeout', () => this.emit('timeout'));
    this.on('pause', () => { if (this[own].didRead) stream.pause(); });
    this.on('resume', () => process.nextTick(() => stream.resume()));
  }
  get aborted() { return this[own].aborted; }
  get complete() { const s = this[own]; return s.aborted || this.readableEnded || s.closed || s.stream.destroyed; }
  get stream() { return this[own].stream; }
  get headers() { return this[own].headers; }
  get rawHeaders() { return this[own].rawHeaders; }
  get trailers() { return this[own].trailers; }
  get rawTrailers() { return this[own].rawTrailers; }
  get httpVersionMajor() { return 2; }
  get httpVersionMinor() { return 0; }
  get httpVersion() { return '2.0'; }
  get socket() { const s = this[own]; return s.proxy ??= streamSocket(s.stream); }
  get connection() { return this.socket; }
  _read() {
    const s = this[own], { stream } = s;
    if (s.closed) return void process.nextTick(() => this.emit('error', problem('INVALID_STREAM')));
    if (!s.didRead) {
      s.didRead = true;
      stream.on('data', (chunk) => { if (!this.push(chunk)) stream.pause(); });
    } else process.nextTick(() => stream.resume());
  }
  get method() { return this[own].method; }
  set method(method) { if (typeof method !== 'string') throw check.invalidType('method', 'string', method); if (!method.trim()) throw check.invalidValue('method', method); this[own].method = method; }
  get authority() { const { headers } = this[own]; return headers[':authority'] ?? headers.host; }
  get scheme() { return this[own].headers[':scheme']; }
  get url() { return this[own].url; }
  set url(url) { this[own].url = url; }
  setTimeout(ms, callback) { if (!this[own].closed) this[own].stream.setTimeout(ms, callback); return this; }
}
class Http2ServerResponse extends Stream {
  constructor(stream, options) {
    super(options);
    Object.defineProperty(this, own, { value: { closed: false, ending: false, destroyed: false, stream, status: 200, sendDate: true, headers: { __proto__: null }, trailers: { __proto__: null } } });
    this.writable = true;
    this.req = stream[own]?.request;
    stream[own] = Object.assign(stream[own] ?? {}, { response: this });
    stream.on('drain', () => { if (!this[own].closed) this.emit('drain'); });
    stream.on('aborted', () => {});
    stream.on('close', () => { const s = this[own]; if (s.closed) return; s.closed = true; s.proxy = undefined; this.emit('finish'); this.emit('close'); });
    stream.on('wantTrailers', () => stream.sendTrailers(this[own].trailers));
    stream.on('timeout', () => this.emit('timeout'));
  }
  get _header() { return this.headersSent; }
  get writableEnded() { return this[own].ending; }
  get finished() { return this[own].ending; }
  get socket() { const s = this[own]; return s.closed ? undefined : s.proxy ??= this.req?.socket ?? streamSocket(s.stream); }
  get connection() { return this.socket; }
  get stream() { return this[own].stream; }
  get headersSent() { return this[own].stream.headersSent; }
  get sendDate() { return this[own].sendDate; }
  set sendDate(on) { this[own].sendDate = !!on; }
  get statusCode() { return this[own].status; }
  set statusCode(code) {
    code |= 0;
    if (code >= 100 && code < 200) throw problem('INFO_STATUS_NOT_ALLOWED');
    if (code < 100 || code > 599) throw problem('STATUS_INVALID', code);
    this[own].status = code;
  }
  get writableCorked() { return this[own].stream.writableCorked; }
  get writableHighWaterMark() { return this[own].stream.writableHighWaterMark; }
  get writableObjectMode() { return false; }
  get writableFinished() { return this[own].stream.writableFinished; }
  get writableLength() { return this[own].stream.writableLength; }
  get writableNeedDrain() { return this[own].stream.writableNeedDrain; }
  setTrailer(name, value) { name = checkName(name); checkHeader(name, value); this[own].trailers[name] = value; }
  addTrailers(headers) { for (const [name, value] of Object.entries(headers)) this.setTrailer(name, value); }
  getHeader(name) { return this[own].headers[checkString(name)]; }
  getHeaderNames() { return Object.keys(this[own].headers); }
  getHeaders() { return { __proto__: null, ...this[own].headers }; }
  hasHeader(name) { return checkString(name) in this[own].headers; }
  removeHeader(name) {
    name = checkString(name);
    if (this[own].stream.headersSent) throw problem('HEADERS_SENT');
    if (name === 'date') this[own].sendDate = false;
    delete this[own].headers[name];
  }
  setHeader(name, value) {
    if (typeof name !== 'string') throw check.invalidType('name', 'string', name);
    if (this[own].stream.headersSent) throw problem('HEADERS_SENT');
    this._put(name, value);
    return this;
  }
  _put(given, value) {
    const name = given.trim().toLowerCase();
    checkHeader(name, value);
    if (isForbidden(name, value)) return;
    this[own].headers[name] = value;
  }
  appendHeader(name, value) {
    if (typeof name !== 'string') throw check.invalidType('name', 'string', name);
    if (this[own].stream.headersSent) throw problem('HEADERS_SENT');
    const before = this[own].headers[name.trim().toLowerCase()];
    this._put(name, before === undefined ? value : [before, value].flat());
    return this;
  }
  get statusMessage() { ignoredMessage(); return ''; }
  set statusMessage(text) { ignoredMessage(); }
  flushHeaders() { const s = this[own]; if (!s.closed && !s.stream.headersSent) this.writeHead(s.status); }
  writeHead(status, message, headers) {
    const s = this[own];
    if (s.closed || s.stream.closed || s.stream.destroyed) return this;
    if (s.stream.headersSent) throw problem('HEADERS_SENT');
    if (typeof message === 'string') ignoredMessage();
    if (headers === undefined && typeof message === 'object') headers = message;
    if (Array.isArray(headers)) {
      if (Array.isArray(headers[0])) headers = headers.flatMap(([name, value]) => [name, value]);
      {
        if (headers.length % 2) throw check.invalidValue('headers', headers);
        for (let i = 0; i < headers.length; i += 2) delete s.headers[String(headers[i]).trim().toLowerCase()];
        for (let i = 0; i < headers.length; i += 2) this.appendHeader(headers[i], headers[i + 1]);
      }
    } else if (headers && typeof headers === 'object') for (const name of Object.keys(headers)) this._put(name, headers[name]);
    this.statusCode = status;
    this._begin();
    return this;
  }
  _begin(endStream = false) {
    const s = this[own];
    s.headers[':status'] = s.status;
    s.stream.respond(s.headers, { endStream, waitForTrailers: true, sendDate: s.sendDate });
  }
  cork() { this[own].stream.cork(); }
  uncork() { this[own].stream.uncork(); }
  write(chunk, encoding, callback) {
    const s = this[own];
    if (typeof encoding === 'function') [encoding, callback] = ['utf8', encoding];
    let error;
    if (s.ending) error = check.make(Error, 'ERR_STREAM_WRITE_AFTER_END', 'write after end');
    else if (s.closed) error = problem('INVALID_STREAM');
    else if (s.destroyed || s.stream.destroyed) return false;
    if (error) {
      if (typeof callback === 'function') process.nextTick(callback, error);
      else this.destroy(error);
      return false;
    }
    if (!s.stream.headersSent) this.writeHead(s.status);
    return s.stream.write(chunk, encoding, callback);
  }
  end(chunk, encoding, callback) {
    const s = this[own], { stream } = s;
    if (typeof chunk === 'function') [chunk, callback] = [undefined, chunk];
    else if (typeof encoding === 'function') [encoding, callback] = ['utf8', encoding];
    if ((s.closed || s.ending) && stream.headRequest === s.headRequest) {
      if (typeof callback === 'function') process.nextTick(callback);
      return this;
    }
    if (chunk !== null && chunk !== undefined) this.write(chunk, encoding);
    s.headRequest = stream.headRequest;
    s.ending = true;
    if (typeof callback === 'function') { if (stream.writableEnded) this.once('finish', callback); else stream.once('finish', callback); }
    if (!stream.headersSent && !stream.destroyed) {
      if (this.statusCode === 0) s.status = 200;
      this._begin(!Object.keys(s.trailers).length);
      if (!stream.writableEnded) stream.end();
    } else stream.end();
    return this;
  }
  destroy(error) { const s = this[own]; if (s.destroyed) return; s.destroyed = true; s.stream.destroy(error); }
  setTimeout(ms, callback) { if (!this[own].closed) this[own].stream.setTimeout(ms, callback); }
  createPushResponse(headers, callback) {
    check.function(callback, 'callback');
    const s = this[own];
    if (s.closed) return void process.nextTick(callback, problem('INVALID_STREAM'));
    s.stream.pushStream(headers, {}, (error, stream, all) => {
      if (error) return void callback(error);
      callback(null, new Http2ServerResponse(stream));
    });
  }
  writeInformation(status, headers) {
    const s = this[own];
    if (s.stream.headersSent) return false;
    if (!Number.isInteger(status) || status < 100 || status > 199 || status === 101) throw problem('STATUS_INVALID', status);
    s.stream.additionalHeaders({ ...headers, ':status': status });
    return true;
  }
  writeContinue() {
    const s = this[own];
    if (s.closed || s.stream.headersSent) return false;
    s.stream.additionalHeaders({ ':status': 100 });
    return true;
  }
  writeEarlyHints(hints) {
    check.object(hints, 'hints');
    const headers = { __proto__: null }, link = linkOf(hints.link);
    for (const name of Object.keys(hints)) if (name !== 'link') { checkHeader(name.toLowerCase(), hints[name]); headers[name] = hints[name]; }
    if (!link) return false;
    const s = this[own];
    if (s.closed || s.stream.headersSent) return false;
    s.stream.additionalHeaders({ ...headers, ':status': 103, link });
    return true;
  }
}
const LINK = /^(?:<[^>]*>)(?:\s*;\s*[^;"\s]+(?:=(")?[^;"\s]*\1)?)*$/;
const linkOf = (link) => {
  const wrong = () => check.invalidValue('hints', link, 'must be an array or string of format "</styles.css>; rel=preload; as=style"');
  const one = (value) => { if (typeof value !== 'string' || !LINK.test(value)) throw wrong(); return value; };
  if (typeof link === 'string') return one(link);
  if (Array.isArray(link)) return link.map(one).join(', ');
  throw wrong();
};
const checkString = (name) => { if (typeof name !== 'string') throw check.invalidType('name', 'string', name); return name.trim().toLowerCase(); };
let messageWarned = false;
const ignoredMessage = () => {
  if (messageWarned) return;
  messageWarned = true;
  process.emitWarning('Status message is not supported by HTTP/2 (RFC7540 8.1.2.4)', 'UnsupportedWarning');
};
function compatStream(stream, headers, flags, rawHeaders) {
  const { options } = this[$], request = new options.Http2ServerRequest(stream, headers, undefined, rawHeaders), response = new options.Http2ServerResponse(stream);
  if (headers[':method'] === 'CONNECT') {
    if (!this.emit('connect', request, response)) { response.statusCode = 405; response.end(); }
    return;
  }
  if (headers.expect !== undefined) {
    if (headers.expect === '100-continue') {
      if (this.listenerCount('checkContinue')) return void this.emit('checkContinue', request, response);
      response.writeContinue();
    } else if (this.listenerCount('checkExpectation')) return void this.emit('checkExpectation', request, response);
    else { response.statusCode = 417; response.end(); return; }
  }
  this.emit('request', request, response);
}

module.exports = { connect, constants, createServer, createSecureServer, getDefaultSettings, getPackedSettings, getUnpackedSettings, performServerHandshake, sensitiveHeaders, Http2ServerRequest, Http2ServerResponse };
