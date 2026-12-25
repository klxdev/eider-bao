// node:net, over the connections of js/sockets.js.
const EventEmitter = require('events');
const { Duplex, addAbortSignal } = require('stream');
const { channel, tracingChannel } = require('diagnostics_channel');
const told = { client: channel('net.client.socket'), server: channel('net.server.socket'), listen: tracingChannel('net.server.listen') };
const { connections, writePiece, dropConnection, tuneConnection, PIECE, TOLD, CONNECT, UNLISTEN, MORE, RESECURE, codeOf, nextId, splitAddress, http: host, check, timed, callable, context } = globalThis.__bao_internal;

let selects = true, attempt = 500; // whether to try all addresses of a name, and how long each has
const ADOPT = 22; // core/loop.ei
const NAME = 7; // host/udp.cpp
const HINTS = 32 | 16 | 8; // of node:dns
const isIPv4 = (text) => /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?!$)|$)){4}$/.test(String(text));
// Eight groups, or fewer with one `::`; an IPv4 address may stand for the last two.
const isIPv6 = (text) => {
  const halves = String(text).replace(/%[\da-z.:-]+$/i, '').split('::');
  if (halves.length > 2) return false;
  let count = 0;
  for (const [i, half] of halves.entries()) {
    if (half === '' && halves.length === 2) continue;
    const groups = half.split(':');
    for (const [k, group] of groups.entries()) {
      if (/^[\da-f]{1,4}$/i.test(group)) count++;
      else if (i === halves.length - 1 && k === groups.length - 1 && isIPv4(group)) count += 2;
      else return false;
    }
  }
  return halves.length === 2 ? count < 8 : count === 8;
};
const isIP = (text) => (isIPv4(text) ? 4 : isIPv6(text) ? 6 : 0);
// What the TLS library says of a certificate, and the codes that programs know.
const REFUSALS = [['has expired', 'CERT_HAS_EXPIRED'], ['is not yet valid', 'CERT_NOT_YET_VALID'], ['unable to find a trusted issuer', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'], ['signature does not verify', 'CERT_SIGNATURE_FAILURE'],
  ['is not a certificate authority', 'INVALID_CA'], ['path length constraint', 'PATH_LENGTH_EXCEEDED'], ['not valid for the host name', 'ERR_TLS_CERT_ALTNAME_INVALID'], ['chain too long', 'CERT_CHAIN_TOO_LONG']];
// What the other end says when it gives up, with OpenSSL's names.
const ALERTS = { __proto__: null, bad_certificate: 'SSL/TLS', unsupported_certificate: 'SSL/TLS', certificate_revoked: 'SSL/TLS', certificate_expired: 'SSL/TLS', certificate_unknown: 'SSL/TLS', handshake_failure: 'SSL/TLS', illegal_parameter: 'SSL/TLS', certificate_required: 'TLSV13' };
const codeOfAlert = (message) => { const name = /\(alert ([a-z_]+)\)/.exec(message)?.[1]; return name && `ERR_SSL_${ALERTS[name] ?? 'TLSV1'}_ALERT_${name.toUpperCase()}`; };
const codeOfRefusal = (message) => codeOfAlert(message) ?? REFUSALS.find(([text]) => message.includes(text))?.[1];
const WHY = { __proto__: null, EADDRINUSE: 'address already in use', EACCES: 'permission denied', EADDRNOTAVAIL: 'address not available', EINVAL: 'invalid argument', ENOENT: 'no such file or directory', ENOTFOUND: 'unknown node or service' };
const wrongVersion = () => Object.assign(new Error('error:0A00010B:SSL routines::wrong version number'), { code: 'ERR_SSL_WRONG_VERSION_NUMBER', library: 'SSL routines', reason: 'wrong version number' });
const systemError = (message, syscall, fields) => {
  // The other end speaks something else.
  if (/^tls: (?:unknown record type|record of an unknown)/.test(message)) return wrongVersion();
  const refused = message.startsWith('tls: ') && codeOfRefusal(message);
  if (refused) return Object.assign(new Error(message), { code: refused });
  const code = codeOf(message) ?? (/^invalid argument/i.test(message) ? 'EINVAL' : /resolve|not known|no address|lookup/i.test(message) ? 'ENOTFOUND' : undefined);
  const where = fields?.address ? (fields.port === undefined ? fields.address : `${fields.address}:${fields.port}`) : '';
  const number = code === 'ENOTFOUND' ? 3008 : require('os').constants.errno[code], why = syscall === 'listen' ? `: ${WHY[code] ?? message}` : '';
  return Object.assign(new Error(code ? `${syscall} ${code}${why} ${where}`.trim() : message), code && { errno: number && -number, code, syscall }, fields);
};
// The path of a Unix socket as the system gets it. One that is too long for a socket only
// because of the directory is given by way of that directory.
const socketPath = (path) => {
  if (path.startsWith('/')) return path;
  const full = require('path').resolve(path);
  return Buffer.byteLength(full) > 107 ? `/proc/self/cwd/${path}` : full;
};
const blocked = (address) => check.make(Error, 'ERR_IP_BLOCKED', `IP(${address}) is blocked by net.BlockList`);
// (port, host, callback), (path, callback) or (options, callback)
const normalize = (args) => {
  if (Array.isArray(args[0])) return args[0]; // these are what this function made
  const callback = typeof args.at(-1) === 'function' ? args.at(-1) : undefined, [first, second] = args;
  if (first !== null && typeof first === 'object') return [{ ...first }, callback];
  if (typeof first === 'string' && !(Number(first) >= 0) && !/^[\s-]/.test(first)) return [{ path: first }, callback];
  return [{ port: typeof first === 'function' ? undefined : first, ...(typeof second === 'string' && { host: second }) }, callback];
};

// The address of a socket that was open already, or with `far` of its other end.
const nameOf = (fd, far) => {
  const text = __bao_udp(NAME, fd, undefined, undefined, far ? 1 : 0);
  if (typeof text === 'number') return undefined;
  const name = __bao_decode(text, false), [address, port] = name.split(' ');
  return name.startsWith('unix:') ? { path: name.slice(5) } : splitAddress(address.includes(':') ? `[${address}]:${port}` : `${address}:${port}`);
};
// A socket of the system by itself, as it comes from another program.
class Native {
  constructor(fd) { this.fd = fd; }
  close(callback) { if (this.fd >= 0) __bao_file(21, '', String(this.fd)); this.fd = -1; if (callback) process.nextTick(callback); }
  ref() {}
  unref() {}
}
class ServerHandle extends Native {
  #server;
  constructor(fd, server) { super(fd); this.#server = server; }
  close(callback) { this.fd = -1; this.#server.close(callback); }
  ref() { this.#server.ref(); }
  unref() { this.#server.unref(); }
}
// What programs know as `socket._handle`: there while the socket is in use.
class Handle {
  #tune; #socket;
  constructor(socket, tune) { this.#socket = socket; this.#tune = tune; this.reading = false; }
  get fd() { return this.#socket._fd; }
  get bytesRead() { return this.#socket.bytesRead; }
  get bytesWritten() { return this.#socket.bytesWritten; }
  get writeQueueSize() { return this.#socket.writableLength; }
  setNoDelay(on) { this.#tune(`n ${on ? 1 : 0}`); return 0; }
  setKeepAlive(on, delay = 0, interval = 0, count = 0) { this.#tune(`k ${on ? 1 : 0} ${delay} ${interval} ${count}`); return 0; }
  setTypeOfService(tos) { this.#tune(`t ${tos}`); return 0; }
  ref() { this.#socket.ref(); }
  unref() { this.#socket.unref(); }
  close(callback) { if (callback) this.#socket.once('close', callback); this.#socket.destroy(); }
}
// How often a second a dropped probe counts: Node takes milliseconds, the system seconds.
const seconds = (ms) => (ms === undefined ? undefined : Math.max(0, ~~(ms / 1000)));
const optional = (value, look, name, ...more) => { if (value !== undefined && value !== null) look(value, name, ...more); };
// `write` of a socket whose other side has ended, when this side then ends too.
function writeAfterEnd(chunk, encoding, callback) {
  if (!this.writableEnded) return Duplex.prototype.write.call(this, chunk, encoding, callback);
  if (typeof encoding === 'function') callback = encoding;
  const error = Object.assign(new Error('This socket has been ended by the other party'), { code: 'EPIPE' });
  if (typeof callback === 'function') process.nextTick(callback, error);
  this.destroy(error);
  return false;
}
function ended() { if (!this.allowHalfOpen) this.write = writeAfterEnd; }

class Socket extends Duplex {
  #id = 0; #open = false; #closed = false; #timer; #timeout = 0; #ref = true; #asked = false; #head; #last = 0;
  #sent = 0; #flying = 0; #ending = false; #noDelay = false; #keepAlive; #tos; #onread; #rest; #attempt = 0;
  #owner; // the server that counts this connection; `server` may be set to another
  constructor(options = {}) {
    if (typeof options === 'number') options = { fd: options };
    options ??= {};
    for (const name of ['objectMode', 'readableObjectMode', 'writableObjectMode']) if (options[name]) throw check.invalidValue(`options.${name}`, options[name], 'is not supported');
    if (options.fd !== undefined) check.int32(options.fd, 'options.fd', 0);
    optional(options.keepAliveInitialDelay, check.number, 'options.keepAliveInitialDelay');
    super({ allowHalfOpen: options.allowHalfOpen ?? false, highWaterMark: options.highWaterMark, readableHighWaterMark: options.readableHighWaterMark, writableHighWaterMark: options.writableHighWaterMark, readable: options.readable, writable: options.writable, emitClose: true });
    this.connecting = false;
    this.bytesRead = 0;
    this.server = this.#owner = options.server;
    this._handle = null;
    this._parent = null;
    this.#noDelay = !!options.noDelay;
    if (options.keepAlive) this.#keepAlive = [seconds(options.keepAliveInitialDelay) ?? 0, seconds(options.keepAliveInterval), options.keepAliveCount];
    if (options.onread && typeof options.onread === 'object' && (ArrayBuffer.isView(options.onread.buffer) || typeof options.onread.buffer === 'function') && typeof options.onread.callback === 'function') {
      const { buffer, callback } = options.onread;
      this.#onread = { next: typeof buffer === 'function' ? buffer : () => buffer, callback, buffer: typeof buffer === 'function' ? buffer() : buffer };
    }
    this.on('end', ended);
    if (options.id) {
      this.#fd = options.fd ?? -1;
      this.attach(options.id, options.peer, options.head);
    }
    else if (options.handle) this._handle = options.handle;
    else if (options.fd !== undefined) {
      const id = nextId(), way = options[Socket.WAY] ?? 2;
      this.#fd = options.fd;
      this.#way = way;
      if (way === 3) {
        const near = nameOf(options.fd), peer = nameOf(options.fd, true);
        this.attach(id, peer?.family ? peer : undefined);
        if (near?.family) this._isAt(near);
      } else this.attach(id);
      __bao_queue(id, ADOPT, options.fd * 4 + (way === 3 ? 2 : way), way === 3 ? 'taken' : undefined);
    }
    if (options.signal) {
      this.#signal = options.signal;
      addAbortSignal(options.signal, this);
    }
  }
  #signal; // one that has aborted ends the attempts for a name, though connect() makes the socket anew
  // Goes on with a socket of the system instead of a new connection.
  static GIVEN = Symbol('given');
  // What `fd` is for: 0 to read, 1 to write, 2 for both, 3 for a connection from another program.
  static WAY = Symbol('way');
  #fd = -1; #way; #lent = false;
  get _fd() { return this.#closed ? -1 : this.#fd; }
  // Another program reads from it, or writes to it. It does not keep this one going until something
  // is to be read here again.
  _lend() {
    this.pause();
    this.#lent = true;
    if (this.#id && !this.#closed) __bao_hold(this.#id, false);
  }
  // It goes on in another program.
  _leave() {
    if (this.#id && !this.#closed) { connections.delete(this.#id); dropConnection(this.#id, 'd'); }
    this.#closed = true;
    this._handle = null;
    this.setTimeout(0);
    this.#owner?._gone?.(this);
  }
  // Uses a connection that is there already. With `head`, the program first writes the head of
  // an HTTP answer, which that function gets (node:http's upgrades).
  attach(id, peer, head) {
    this.#id = id;
    this._handle ??= this.#handle();
    this.#head = head && { text: '', send: head };
    if (peer) ({ address: this.remoteAddress, port: this.remotePort, family: this.remoteFamily } = peer);
    connections.set(id, Object.assign((kind, bytes) => this.#told(kind, bytes), { of: this }));
  }
  #handle() { return new Handle(this, (how) => { if (this.#open && !this.#closed) tuneConnection(this.#id, how); }); }
  connect(...args) {
    const [options, callback] = normalize(args), given = options[Socket.GIVEN];
    options.path ??= undefined; // node:http says null for none
    if (options.path === undefined && given === undefined) {
      if (options.port === undefined || (options.port === null && !('port' in options))) throw check.make(TypeError, 'ERR_MISSING_ARGS', 'The "options" or "port" or "path" argument must be specified');
      if (typeof options.port !== 'number' && typeof options.port !== 'string') throw check.invalidType('options.port', ['number', 'string'], options.port);
      check.port(options.port, 'Port');
    }
    optional(options.path, check.string, 'options.path');
    optional(options.host, check.string, 'options.host');
    const host = String(options.path ?? options.host ?? 'localhost');
    // The parts below end with a NUL, and a name does not start with a control character.
    if (/^[\x01-\x1f]|\0/.test(host)) throw check.invalidValue(options.path === undefined ? 'options.host' : 'options.path', host, 'must be a string without null bytes');
    const { localAddress, localPort } = options;
    if (localAddress && !isIP(localAddress)) throw check.make(TypeError, 'ERR_INVALID_IP_ADDRESS', `Invalid IP address: ${localAddress}`);
    optional(localPort, check.number, 'options.localPort');
    optional(options.lookup, check.function, 'options.lookup');
    optional(options.autoSelectFamily, check.boolean, 'options.autoSelectFamily');
    optional(options.autoSelectFamilyAttemptTimeout, check.int32, 'options.autoSelectFamilyAttemptTimeout', 1);
    if (options.hints !== undefined && options.path === undefined && !options.lookup && options.hints & ~HINTS) throw check.invalidValue('hints', options.hints);
    if (options.blockList && !BlockList.isBlockList(options.blockList)) throw check.invalidType('options.blockList', 'net.BlockList', options.blockList);
    if (this.write === writeAfterEnd) delete this.write;
    if (this.destroyed || this.#closed) this.#again();
    if (callback) this.once('connect', callback);
    if (told.client.hasSubscribers) told.client.publish({ socket: this });
    this.connecting = true;
    this.#stores = context.now;
    this._handle ??= this.#handle();
    this._to = options.path ? { address: options.path } : { address: host, port: Number(options.port) };
    const secure = this._secure(options), local = localAddress || localPort ? `${localAddress ?? ''}\x01${localPort ?? 0}` : '';
    const go = (to) => {
      const id = this.#id = nextId();
      // No connection goes to port 0, and the event loop does not take it.
      if (this._to.port === 0) return void process.nextTick(() => { if (this.#id === id && !this.destroyed) this.#told(TOLD.failed, __bao_encode('Connection refused')); });
      connections.set(id, Object.assign((kind, bytes) => { if (this.#id === id) this.#told(kind, bytes); }, { of: this }));
      __bao_queue(id, CONNECT, Number(options.port ?? 0), [to, ...secure, local, ''].join('\0'));
      if (!this.#ref) __bao_hold(id, false);
    };
    if (given !== undefined) go(`\x01${given}`);
    else if (options.path !== undefined) go(socketPath(host));
    else if (isIP(host)) {
      if (options.blockList?.check(host, `ipv${isIP(host)}`)) process.nextTick(() => this.destroy(blocked(host)));
      else go(host);
    } else this.#find(host, options, go, secure[0] !== '');
    return this;
  }
  // As a new socket, after the connection before.
  #again() {
    this._undestroy();
    this.#id = this.#sent = this.#flying = this.bytesRead = 0;
    this.#open = this.#closed = this.#asked = this.#ending = false;
    this.#rest = undefined;
    this.#fd = -1;
    this._handle = null;
    for (const name of ['remoteAddress', 'remotePort', 'remoteFamily', 'localAddress', 'localPort', 'localFamily']) this[name] = undefined;
  }
  // Looks up the name and tries its addresses one after the other.
  #find(host, options, go, secure) {
    const { hints = 0, blockList } = options, family = Number(options.family ?? 0) || 0, port = Number(options.port), now = this.#attempt += 1;
    const all = (options.autoSelectFamily ?? selects) && !family && !options.localAddress;
    const wait = Math.max(options.autoSelectFamilyAttemptTimeout ?? attempt, 10);
    const over = () => this.destroyed || this.#attempt !== now;
    const found = (error, address, kind) => {
      if (over()) return;
      const list = Array.isArray(address) ? address : [{ address, family: kind }];
      if (error) {
        this.emit('lookup', error, undefined, undefined, host);
        return void this.destroy(error);
      }
      for (const one of list) {
        this.emit('lookup', null, one?.address, one?.family, host);
        if (over()) return;
      }
      const wrong = list.find((one) => !isIP(one?.address));
      if (wrong || !list.length) return void this.destroy(check.make(TypeError, 'ERR_INVALID_IP_ADDRESS', `Invalid IP address: ${wrong?.address}`));
      const odd = list.every((one) => ![4, 6, 'IPv4', 'IPv6'].includes(one.family)) && list[0];
      if (odd) return void this.destroy(Object.assign(check.make(RangeError, 'ERR_INVALID_ADDRESS_FAMILY', `Invalid address family: ${odd.family} ${host}:${port}`), { host, port }));
      const open = list.filter((one) => !blockList?.check(one.address, `ipv${isIP(one.address)}`));
      if (!open.length) return void this.destroy(blocked(list.at(-1).address));
      if (!this.#signal?.aborted) this.#try(all && !secure ? byTurns(open) : open, port, wait, go, secure, all);
    };
    const { lookup = require('dns').lookup } = options;
    process.nextTick(() => { if (!over()) (lookup ?? require('dns').lookup)(host, { family: options.family === undefined ? undefined : family, hints, all }, found); });
  }
  // The next one's turn comes when one fails or, unless it is the last, takes too long. The time
  // is for TCP alone, so over TLS there is no limit.
  #try(list, port, wait, go, secure, several) {
    const errors = [], tried = [];
    if (several) this.autoSelectFamilyAttemptedAddresses = tried;
    let timer;
    const next = () => {
      const { address } = list[tried.length];
      tried.push(`${address}:${port}`);
      this._to = { address, port };
      this.#timed = timed('net', 'connect', { host: address, port });
      const kind = isIP(address);
      if (list.length > 1) this.emit('connectionAttempt', address, port, kind);
      if (this.destroyed) return;
      go(address);
      const last = tried.length === list.length;
      if (!last && !secure) timer = setTimeout(() => {
        this.#leave();
        errors.push(Object.assign(new Error(`connect ETIMEDOUT ${address}:${port}`), { code: 'ETIMEDOUT', syscall: 'connect', address, port }));
        this.emit('connectionAttemptTimeout', address, port, kind);
        if (!this.destroyed) next();
      }, wait);
      this.#failed = (error) => {
        clearTimeout(timer);
        if (list.length > 1) this.emit('connectionAttemptFailed', address, port, kind, error);
        if (this.destroyed) return;
        errors.push(error);
        if (!last && !(secure && !error.syscall)) return next();
        this.destroy(errors.length === 1 ? error : Object.assign(new AggregateError(errors), { code: errors[0].code }));
      };
    };
    this.#settled = () => clearTimeout(timer);
    next();
  }
  #failed; #settled; #timed;
  _refused() {} // an error that is not the system's
  _secure() { return ['', '', '', '']; }
  _accepts() { return true; }
  _connected() { this.emit('connect'); }
  // Who is at the ends, as the event loop tells in its greeting.
  #placed(bytes) {
    let at = 0;
    const parts = [];
    while (parts.length < 5 && at < bytes.length) { parts.push(__bao_decode(bytes.subarray(at + 1, at + 1 + bytes[at]), false)); at += 1 + bytes[at]; }
    if (this.#fd < 0 && parts[4]) this.#fd = Number(parts[4]);
    if (!this._to) return;
    const [near, far] = [parts[2], parts[3]].map((text) => (text && !text.startsWith('unix:') ? splitAddress(text) : undefined));
    if (near?.family) this._isAt(near);
    if (far?.family) ({ address: this.remoteAddress, port: this.remotePort, family: this.remoteFamily } = far);
  }
  _isAt({ address, port, family }) { Object.assign(this, { localAddress: address, localPort: port, localFamily: family }); }
  // Its listeners run in the context that asked for the connection, or for what it is used for now.
  #stores;
  _within(stores) { this.#stores = stores; }
  #told(kind, bytes) {
    if (!this.#stores) return this.#take(kind, bytes);
    const before = context.now;
    context.now = this.#stores;
    try { this.#take(kind, bytes); } finally { context.now = before; }
  }
  #take(kind, bytes) {
    this.#touch();
    if (kind === TOLD.opened) {
      this.connecting = false;
      this.#open = true;
      this.#settled?.();
      this.#failed = undefined;
      if (this.destroyed) return;
      this.#placed(bytes);
      if (this.#noDelay) this._handle?.setNoDelay?.(true);
      if (this.#keepAlive) this._handle?.setKeepAlive?.(true, ...this.#keepAlive);
      if (this.#tos !== undefined) this._handle?.setTypeOfService?.(this.#tos);
      if (this._to) {
        this.#timed?.();
        if (!this._accepts(bytes)) return; // before anything is sent
        this._connected();
        this.emit('ready');
      }
      this.emit('bao:open', bytes);
      if (this.#asked) __bao_queue(this.#id, MORE);
      else if (!this.isPaused()) this.read(0); // to learn when the other side ends
    } else if (kind === TOLD.binary) {
      this.#asked = false;
      this.bytesRead += bytes.length;
      if (this.destroyed) return;
      if (this._idle) return void this.destroy(); // of an Agent, between two requests
      if (this.#onread) this.#hand(bytes);
      else this.push(Buffer.from(bytes.buffer));
    } else if (kind === TOLD.ended) {
      this.#asked = false;
      this.#over = true;
      this.#keep();
      if (!this.destroyed) this.push(null);
      this.read(0);
    } else {
      const failed = kind === TOLD.failed, code = failed ? 0 : bytes[0] * 256 + bytes[1];
      const text = __bao_decode(failed ? bytes : bytes.subarray(2), false);
      if (failed && this.#failed && !this.destroyed) return void this.#failed(this._refused(text) ?? systemError(text, 'connect', this._to));
      this.#closed = true;
      this.connecting = false;
      if (failed) this.destroy(this._refused(text) ?? systemError(text, 'connect', this._to));
      else if (code === 1 && !this.destroyed && !text.includes('closed without close_notify')) this.destroy(systemError(text, 'read'));
      else if (!this.destroyed && !this.readableEnded && !this.readable) this.destroy();
      else if (!this.destroyed && !this._readableState.ended) this.push(null); // what came is still to be read
      else if (!this.destroyed && this.readableEnded && this.writableFinished) this.destroy();
      this.read(0);
    }
  }
  // Fills the program's own buffer (`onread`), as often as it takes.
  #hand(bytes) {
    const at = this.#onread;
    this.#rest = undefined;
    for (let from = 0; from < bytes.length && !this.destroyed;) {
      const { buffer } = at, part = bytes.subarray(from, from + buffer.byteLength);
      new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength).set(part);
      from += part.length;
      const goesOn = at.callback.call(this, part.length, buffer);
      at.buffer = at.next();
      if (goesOn === false) this.pause();
      if (this.isPaused() && from < bytes.length) { this.#rest = bytes.subarray(from); break; }
    }
    this._readableState.reading = false;
    if (!this.isPaused() && !this.destroyed) this.read(0);
  }
  resume() {
    if (this.#rest) {
      const rest = this.#rest;
      this.#rest = undefined;
      process.nextTick(() => { if (!this.destroyed) this.#hand(rest); });
    }
    return super.resume();
  }
  _read() {
    if (this.#asked || this.#rest) return;
    this.#asked = true;
    if (this.#lent) { this.#lent = false; this.#keep(); }
    if (this.#open) __bao_queue(this.#id, MORE);
  }
  // Runs it when there is a connection, or tells `callback` that there won't be one.
  #whenOpen(run, callback) {
    const opened = () => { this.removeListener('close', closed); run(); };
    const closed = () => { this.removeListener('bao:open', opened); callback(check.make(Error, 'ERR_SOCKET_CLOSED_BEFORE_CONNECTION', 'Socket closed before the connection was established')); };
    this.once('bao:open', opened);
    this.once('close', closed);
  }
  _writev(chunks, callback) { this._write(chunks.length === 1 ? chunks[0].chunk : Buffer.concat(chunks.map(({ chunk }) => chunk)), 'buffer', callback); }
  _write(data, encoding, callback) {
    if (this.connecting || !this.#id) return void this.#whenOpen(() => this._write(data, encoding, callback), callback);
    if (this.#head) {
      this.#head.text += data.toString('latin1');
      const at = this.#head.text.indexOf('\r\n\r\n');
      if (at < 0) return callback();
      const { text, send } = this.#head;
      this.#head = undefined;
      data = Buffer.from(text.slice(at + 4), 'latin1');
      if (!send(text.slice(0, at), data)) { this.#closed = true; callback(); return void this.destroy(); }
      if (!data.length) return callback();
    }
    this.#touch();
    const size = data.length;
    this.#sent += size;
    this.#flying += size;
    if (this.#over) this.#keep();
    const done = () => { this.#flying -= size; if (this.#over) this.#keep(); };
    writePiece(this.#id, PIECE.binary, data).then(() => { done(); this.#touch(); callback(); }, () => { done(); callback(this.destroyed ? null : systemError('Broken pipe', 'write')); });
  }
  _final(callback) {
    if (this.connecting) return void this.#whenOpen(() => this._final(callback), () => callback());
    if (!this.#id || this.#closed) return callback();
    const id = this.#id;
    if (this.#way === 1) this.#fd = -1; // the pipe is closed then
    this.#ending = true;
    if (this.#over) this.#keep();
    const done = () => { if (this.#id === id) this.#ending = false; if (this.#over) this.#keep(); callback(); };
    writePiece(this.#id, PIECE.end).then(done, done);
  }
  // Nothing can come any more: only what is still being sent keeps the program alive.
  #over = false;
  #keep() { if (this.#id && !this.#closed) __bao_hold(this.#id, this.#ref && (!this.#over || this.#ending || this.#flying > 0)); }
  _destroy(error, callback) {
    this.hadError = !!error;
    this.connecting = false;
    clearTimeout(this.#timer);
    this.#settled?.();
    this.#attempt++;
    if (this.#id && !this.#closed) this.#leave(this.#resets ? 'r' : undefined);
    this.#resets = false;
    this.#closed = true;
    this._handle = null;
    this.#owner?._gone?.(this);
    callback(error);
  }
  #resets = false;
  // One that is not open yet can take minutes to fail, which the program does not wait for.
  #leave(how) {
    if (!this.#open) __bao_hold(this.#id, false);
    dropConnection(this.#id, how);
  }
  #touch() {
    if (!this.#timeout) return;
    this.#last = performance.now();
    if (!this.#timer) this.#watch(this.#timeout);
  }
  #due = 0; // when the timer looks
  _unrefTimer() { this.#touch(); }
  setTimeout(ms, callback) {
    if (this.destroyed) return this;
    check.number(ms, 'msecs');
    if (!(ms >= 0 && Number.isFinite(ms))) throw check.outOfRange('msecs', 'a non-negative finite number', ms);
    if (callback !== undefined) check.function(callback, 'callback');
    this.#timeout = this.timeout = ms;
    if (callback) ms ? this.once('timeout', callback) : this.removeListener('timeout', callback);
    if (!ms) return this;
    this.#last = performance.now();
    // A timer that is set already looks early enough: node:http changes the time with each request.
    if (this.#timer && this.#due <= this.#last + ms) return this;
    clearTimeout(this.#timer);
    this.#watch(ms);
    return this;
  }
  // Once it was quiet for so long, it is told again only after something has happened.
  #watch(ms) {
    if (this.destroyed) return;
    const look = () => {
      this.#timer = undefined;
      if (!this.#timeout) return;
      const now = performance.now(), left = this.#last + this.#timeout - now;
      if (left > 1) { this.#due = now + left; this.#timer = setTimeout(look, left).unref(); } else this.emit('timeout');
    };
    this.#due = performance.now() + ms;
    this.#timer = setTimeout(look, ms).unref();
  }
  // bao does not delay small pieces unless it is told to.
  setNoDelay(on = true) {
    on = !!on;
    if (on === this.#noDelay) return this;
    this.#noDelay = on;
    if (this._handle && !this.connecting) this._handle.setNoDelay?.(on);
    return this;
  }
  setKeepAlive(on, delay, interval, count) {
    if (on !== null && typeof on === 'object') ({ enable: on, initialDelay: delay, interval, count } = on);
    const wanted = on ? [seconds(delay) ?? 0, seconds(interval), count] : undefined;
    if (String(wanted) === String(this.#keepAlive)) return this;
    this.#keepAlive = wanted;
    if (this._handle && !this.connecting) this._handle.setKeepAlive?.(!!on, ...(wanted ?? []));
    return this;
  }
  setTypeOfService(tos) {
    if (typeof tos !== 'number' || Number.isNaN(tos)) throw check.invalidType('tos', 'number', tos);
    this.#tos = check.int32(tos, 'tos', 0, 255);
    if (this._handle && !this.connecting) this._handle.setTypeOfService?.(tos);
    return this;
  }
  getTypeOfService() { return this.#tos ?? 0; }
  ref() { this.#ref = true; this.#keep(); return this; }
  unref() { this.#ref = false; this.#keep(); return this; }
  address() { return this.localAddress === undefined ? {} : { address: this.localAddress, family: this.localFamily, port: this.localPort }; }
  destroySoon() { if (this.writable) this.end(); if (this.writableFinished) this.destroy(); else this.once('finish', () => this.destroy()); }
  // The other side is told that the connection broke, not that it ended.
  resetAndDestroy() {
    if (!this._handle) return this.destroy(check.make(Error, 'ERR_SOCKET_CLOSED', 'Socket is closed'));
    this.#resets = true;
    if (this.connecting) this.once('connect', () => this.destroy());
    else this.destroy();
    return this;
  }
  get bytesWritten() { return !(#sent in this) ? undefined : this.#sent - this.#flying + this.writableLength; }
  get bufferSize() { return this._handle ? this.writableLength : undefined; }
  get _bytesDispatched() { return #sent in this ? this.#sent : undefined; }
  // Whether a little more goes out at once: what node:http need not wait for.
  get _quick() { return this.#open && !this.#closed && !this.destroyed && this.writableLength < 65536; }
  get _connecting() { return this.connecting; }
  get pending() { return !this._handle || this.connecting; }
  get readyState() { return this.connecting ? 'opening' : this.readable && this.writable ? 'open' : this.readable ? 'readOnly' : this.writable ? 'writeOnly' : 'closed'; }
}
// The addresses of both families in turns, beginning with the first one's.
const byTurns = (list) => {
  const first = isIP(list[0].address), same = list.filter((one) => isIP(one.address) === first), other = list.filter((one) => isIP(one.address) !== first), out = [];
  for (let i = 0; i < Math.max(same.length, other.length); i++) out.push(...[same[i], other[i]].filter(Boolean));
  return out;
};

class Server extends EventEmitter {
  #id = 0; #address = null; #sockets = new Set(); #closing = false; #leaving = 0; #options; #ref = true; #given = false; #workers = new Set(); #waiting = 0;
  constructor(options, listener) {
    super(options !== null && typeof options === 'object' ? { captureRejections: options.captureRejections } : undefined);
    if (typeof options === 'function') [options, listener] = [{}, options];
    options = check.object(options ?? {}, 'options');
    this.#options = options;
    this._handle = null;
    this.allowHalfOpen = !!options.allowHalfOpen;
    this.pauseOnConnect = !!options.pauseOnConnect;
    this.noDelay = !!options.noDelay;
    this.keepAlive = !!options.keepAlive;
    this.keepAliveInitialDelay = seconds(options.keepAliveInitialDelay) ?? 0;
    optional(options.keepAliveInitialDelay, check.number, 'options.keepAliveInitialDelay');
    if (options.blockList && !BlockList.isBlockList(options.blockList)) throw check.invalidType('options.blockList', 'net.BlockList', options.blockList);
    if (listener) this.on('connection', listener);
  }
  // An asynchronous listener that fails breaks its connection.
  [Symbol.for('nodejs.rejection')](error, event, socket) { if (event === 'connection' || event === 'secureConnection') socket.destroy(error); else this.emit('error', error); }
  listen(...args) {
    if (this.#id) throw Object.assign(new Error('Listen method has been called more than once without closing.'), { code: 'ERR_SERVER_ALREADY_LISTEN' });
    const [options, callback] = normalize(args);
    // Another server's socket, or one from another program.
    const other = args[0] instanceof Native ? args[0] : args[0]?._handle instanceof Native ? args[0]._handle : undefined;
    if (other) options.fd = other.fd;
    checkListen(options, args);
    check.signal(options.signal, 'options.signal');
    if (callback) this.once('listening', callback);
    this.#id = nextId();
    this.#closing = false;
    const { listen } = told, { clusterServer } = globalThis.__bao_internal;
    if (listen.hasSubscribers) listen.asyncStart.publish({ server: this, options });
    const failed = (error) => {
      this.#id = 0;
      if (listen.hasSubscribers) listen.error.publish({ server: this, error });
      process.nextTick(() => this.emit('error', error));
    };
    const { signal } = options;
    if (signal) {
      const stop = () => this.close();
      if (signal.aborted) process.nextTick(stop);
      else { signal.addEventListener('abort', stop, { once: true }); this.once('close', () => signal.removeEventListener('abort', stop)); }
    }
    if (clusterServer && !options.exclusive && !other && !options.reusePort) this.#share(clusterServer, options, failed);
    else try { this.#open(options, options); } catch (error) { failed(error); }
    return this;
  }
  #open(options, asked) {
    const id = this.#id;
    let fd;
    const { address } = bind(options, (name, port) => { const both = __bao_listen(id, name, port, this._raw ? 'raw' : this._tls(this.#options)); fd = Math.floor(both / 65536); return both % 65536; });
    this.#given = options.fd !== undefined;
    connections.set(id, Object.assign((kind, bytes) => {
      if (kind === TOLD.closed) {
        if (this.#leaving === id) this.#leaving = 0;
        return this.#over();
      }
      const [line, far, near, fd] = __bao_decode(bytes, false).split('\0');
      if (this._raw) return void this._raw(new Native(Number(fd)));
      this.#arrived(Number(line), fd ? Number(fd) : undefined, far.startsWith('unix:') ? undefined : splitAddress(far), near.startsWith('unix:') ? undefined : splitAddress(near));
    }, { of: this }));
    this.#opened(address, new ServerHandle(fd, this), asked);
    if (!this.#ref) __bao_hold(id, false);
  }
  #opened(address, handle, { port }) {
    const id = this.#id, { listen } = told;
    this.#address = address;
    this._connectionKey = address === null || typeof address === 'string' ? `-1:${address}:-1` : `${address.family.slice(-1)}:${address.address}:${Number(port ?? 0)}`;
    this._handle = handle;
    if (listen.hasSubscribers) listen.asyncEnd.publish({ server: this });
    process.nextTick(() => { if (this.#id === id) this.emit('listening'); });
  }
  // In a worker of node:cluster: the primary process has the socket. It gives it to the workers, or
  // each of them connections in turn.
  #share(clusterServer, options, failed) {
    const { path, fd, backlog, readableAll, writableAll } = options, id = this.#id, port = path === undefined ? Number(options.port ?? 0) : -1;
    const host = options.host === 'localhost' ? '127.0.0.1' : options.host, address = path ?? (host || null);
    const asked = { address, port, addressType: port < 0 ? -1 : isIPv6(host) ? 6 : 4, fd, flags: options.ipv6Only ? 1 : 0, backlog, readableAll, writableAll };
    clusterServer(this, asked, (error, given, { sockname, leave }) => {
      if (this.#id !== id) { given?.close(); return void leave?.(); }
      if (error) {
        const wrong = require('bao:errno').failure(error, 'bind', { address, ...(port >= 0 && { port }) });
        wrong.message += port >= 0 ? ` ${address}:${port}` : ` ${address}`;
        return failed(wrong);
      }
      if (given) {
        try { this.#open({ fd: given.fd }, asked); } catch (wrong) { leave(); return failed(wrong); }
        this.#given = true;
        this.#shared = { leave };
        return;
      }
      this.#given = true;
      this.#shared = { leave, timer: setInterval(() => {}, 2 ** 30) };
      if (!this.#ref) this.#shared.timer.unref();
      this.#opened(sockname ?? path, new ServerHandle(-1, this), asked);
    });
  }
  #shared; // with the primary process: how to leave it, and what keeps this program going
  // A connection that the primary process hands over, or false when there is no room for it.
  _take({ fd }) {
    if (typeof this.maxConnections === 'number' && this.#sockets.size >= this.maxConnections && !this.dropMaxConnection) return false;
    const id = nextId(), tls = this._tls(this.#options), [peer, local] = [true, false].map((far) => { const at = nameOf(fd, far); return at?.family ? at : undefined; });
    __bao_queue(id, ADOPT, fd * 4 + (tls ? 3 : 2), tls || 'taken');
    this.#arrived(id, tls ? undefined : fd, peer, local);
    return true;
  }
  #arrived(id, fd, peer = { address: undefined, port: undefined, family: undefined }, local) {
    const { blockList } = this.#options;
    if (blockList && peer.address && blockList.check(peer.address, `ipv${isIP(peer.address)}`)) return void dropConnection(id);
    if (typeof this.maxConnections === 'number' && this.#sockets.size >= this.maxConnections) {
      dropConnection(id);
      return void this.emit('drop', local && { localAddress: local.address, localPort: local.port, localFamily: local.family, remoteAddress: peer.address, remotePort: peer.port, remoteFamily: peer.family });
    }
    const { noDelay, keepAlive, keepAliveInitialDelay, highWaterMark } = this.#options;
    const socket = this._make({ id, fd, peer, allowHalfOpen: this.allowHalfOpen, server: this, noDelay, keepAlive, keepAliveInitialDelay, highWaterMark });
    if (local?.family) socket._isAt(local);
    this.#sockets.add(socket);
    // Node would not have taken this one any more: the program is not to fall over what becomes of it.
    if (this.#leaving) socket.on('error', () => {});
    if (this.pauseOnConnect) socket.pause();
    if (told.server.hasSubscribers) told.server.publish({ socket });
    this._announce(socket);
    if (!this.pauseOnConnect) socket.read(0);
  }
  _tls() {}
  _make(options) { return new Socket(options); }
  _announce(socket) { this.emit('connection', socket); }
  // Changes how the connections from now on speak TLS: nothing for not at all.
  _resecure(text) { if (this.#id) __bao_queue(this.#id, RESECURE, 0, text); }
  _gone(socket) { this.#sockets.delete(socket); this.#over(); }
  #over() {
    if (!this.#closing || this.#leaving || this.#sockets.size || this.#waiting) return;
    this.#closing = false;
    process.nextTick(() => this.emit('close'));
  }
  close(callback) {
    if (typeof callback !== 'function') callback = undefined;
    if (!this.#id) {
      if (callback) process.nextTick(callback, Object.assign(new Error('Server is not running.'), { code: 'ERR_SERVER_NOT_RUNNING' }));
      return this;
    }
    if (callback) this.once('close', callback);
    const shared = this.#shared;
    this.#shared = undefined;
    shared?.leave();
    if (shared?.timer) clearInterval(shared.timer);
    else if (this._handle) { __bao_queue(this.#id, UNLISTEN); this.#leaving = this.#id; } // connections may still come, until it has CLOSED
    this.#id = 0;
    if (typeof this.#address === 'string' && !this.#given) host.removeSocket(socketPath(this.#address));
    this.#address = this._handle = null;
    this.#closing = true;
    this.#waiting = this.#workers.size;
    for (const list of this.#workers) list.close(() => { this.#waiting--; this.#over(); });
    this.#over();
    return this;
  }
  get listening() { return this.#id !== 0; }
  address() { return this.#address; }
  get _workers() { return [...this.#workers]; }
  // A program that has got connections of this server; `list` asks it for them (js/bao/channel.js).
  _setupWorker(list) { this.#workers.add(list); list.once('exit', () => this.#workers.delete(list)); }
  getConnections(callback) {
    let left = this.#workers.size, all = this.#sockets.size, failed = false;
    if (!left) process.nextTick(callback, null, all);
    for (const list of this.#workers) {
      list.getConnections((error, count) => {
        if (failed) return;
        if (error) { failed = true; return void callback(error); }
        all += count;
        if (--left === 0) callback(null, all);
      });
    }
    return this;
  }
  ref() { return this.#hold(true); }
  unref() { return this.#hold(false); }
  #hold(on) {
    this.#ref = on;
    if (this.#shared?.timer) this.#shared.timer[on ? 'ref' : 'unref'](); else if (this.#id) __bao_hold(this.#id, on);
    return this;
  }
  [Symbol.asyncDispose]() { return new Promise((resolve) => this.close(() => resolve())); }
}

// Runs `open(host, port)`, which answers the real port, for what `listen` was given.
const checkListen = (options, args) => {
  const wrong = (reason) => { throw check.invalidValue('options', args[0] !== null && typeof args[0] === 'object' ? args[0] : { port: args[0] }, reason); };
  const { port, path, fd } = options;
  if (Number.isInteger(fd) && fd >= 0) return;
  if (port !== undefined && port !== null && typeof port !== 'number' && typeof port !== 'string') wrong();
  if (typeof port === 'number' || typeof port === 'string') return void check.port(port, 'options.port');
  if (path !== undefined) { if (typeof path !== 'string') wrong(); return; }
  if (!('port' in options)) wrong('must have the property "port" or "path"');
};
const bind = ({ port, host, path, reusePort, fd, readableAll, writableAll }, open) => {
  if (typeof port === 'number' || typeof port === 'string') path = undefined;
  if (fd !== undefined) {
    try {
      const real = open(`#${fd}`, 0), { path: name, address, family } = nameOf(fd) ?? {};
      return { address: family ? { address, family, port: real } : name };
    } catch (error) { throw systemError(error.message, 'listen'); }
  }
  port = Number(port ?? 0);
  if (path === undefined && !(port >= 0 && port < 65536)) throw Object.assign(new RangeError(`options.port should be >= 0 and < 65536. Received ${port}.`), { code: 'ERR_SOCKET_BAD_PORT' });
  const attempt = (name) => {
    try { return open(reusePort && !path ? `+${name}` : name, port); } catch (error) { throw systemError(error.message, 'listen', path ? { address: path } : { address: host ?? '::', port }); }
  };
  if (path) {
    attempt(socketPath(String(path)));
    if (readableAll || writableAll) require('fs').chmodSync(socketPath(String(path)), 0o755 | (readableAll ? 0o444 : 0) | (writableAll ? 0o222 : 0));
    return { host: path, address: path };
  }
  const at = (name) => ({ host: name, address: { address: name, family: name.includes(':') ? 'IPv6' : 'IPv4', port: attempt(name) } });
  if (host) return at(host === 'localhost' ? '127.0.0.1' : host);
  try { return at('::'); } catch (error) {
    if (error.code === 'EADDRINUSE') throw error;
    return at('0.0.0.0'); // no IPv6 here
  }
};

const connect = (...args) => {
  const both = normalize(args), [options] = both, socket = new Socket(options);
  if (options.timeout) socket.setTimeout(options.timeout);
  return socket.connect(both); // as Node does, for programs that put a `connect` of their own in between
};

const familySettings = {
  getDefaultAutoSelectFamily: () => selects,
  setDefaultAutoSelectFamily(on) { if (typeof on !== 'boolean') throw check.invalidType('value', 'boolean', on); selects = on; },
  getDefaultAutoSelectFamilyAttemptTimeout: () => attempt,
  setDefaultAutoSelectFamilyAttemptTimeout(ms) {
    check.int32(ms, 'value', 1);
    attempt = Math.max(ms, 10);
  },
};
// An address as a number, and its family; an IPv4 address in an IPv6 one counts as the IPv4 one.
const numberOf = (address, family) => {
  if (family === 'ipv4') return { family, value: address.split('.').reduce((all, part) => all * 256n + BigInt(part), 0n) };
  let text = address.replace(/%.*$/, '');
  const four = /[\d.]+$/.exec(text)?.[0];
  if (four?.includes('.')) { const [a, b, c, d] = four.split('.').map(Number); text = `${text.slice(0, -four.length)}${(a * 256 + b).toString(16)}:${(c * 256 + d).toString(16)}`; }
  const [head, tail] = text.split('::').map((half) => (half ? half.split(':') : []));
  const groups = tail ? [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail] : head;
  const value = groups.reduce((all, group) => all * 65536n + BigInt(`0x${group}`), 0n);
  return value >> 32n === 0xffffn ? { family: 'ipv4', value: value & 0xffffffffn, mapped: true } : { family, value };
};
const familyOption = (family, name = 'family') => {
  check.string(family, name);
  const lower = family.toLowerCase();
  if (lower !== 'ipv4' && lower !== 'ipv6') throw check.invalidValue(name, family);
  return lower;
};
const inspected = Symbol.for('nodejs.util.inspect.custom');
class SocketAddress {
  #address; #port; #family; #flow;
  static isSocketAddress(value) { return typeof value === 'object' && value !== null && #address in value; }
  static parse(input) {
    check.string(input, 'input');
    try {
      const { hostname, port } = new URL(`http://${input}`), six = hostname.startsWith('[');
      const address = six ? hostname.slice(1, -1) : hostname;
      if (isIP(address)) return new SocketAddress({ address, port: Number(port || (/:80$/.test(input) ? 80 : 0)), family: six ? 'ipv6' : 'ipv4' });
    } catch { /* not an address */ }
    return undefined;
  }
  constructor(options = {}) {
    check.object(options, 'options');
    let { family = 'ipv4' } = options;
    if (typeof family?.toLowerCase === 'function') family = family.toLowerCase();
    if (family !== 'ipv4' && family !== 'ipv6') throw check.invalidValue('options.family', options.family);
    const { address = family === 'ipv4' ? '127.0.0.1' : '::', port = 0, flowlabel = 0 } = options;
    check.string(address, 'options.address');
    this.#port = check.port(port, 'options.port');
    this.#flow = check.uint32(flowlabel, 'options.flowlabel');
    if (family === 'ipv4' ? !isIPv4(address) : !isIPv6(address)) throw check.make(Error, 'ERR_INVALID_ADDRESS', 'Invalid address');
    this.#address = address;
    this.#family = family;
  }
  get address() { return this.#address; }
  get port() { return this.#port; }
  get family() { return this.#family; }
  get flowlabel() { return this.#family === 'ipv6' ? this.#flow : 0; }
  toJSON() { return { address: this.address, port: this.port, family: this.family, flowlabel: this.flowlabel }; }
  [inspected](depth, options, inspect) { return depth < 0 ? this : `SocketAddress ${inspect(this.toJSON(), options)}`; }
}
class BlockList {
  #rules = new Map(); // by their text: the family, and the first and the last address
  static isBlockList(value) { return typeof value === 'object' && value !== null && #rules in value; }
  #at(address, family, name = 'address') {
    if (SocketAddress.isSocketAddress(address)) return address;
    check.string(address, name);
    return new SocketAddress({ address, family: familyOption(family) });
  }
  #subnet(network, prefix, family) {
    let at = network;
    if (!SocketAddress.isSocketAddress(at)) { check.string(at, 'network'); family = familyOption(family); }
    check.int32(prefix, 'prefix', 0, (at.family ?? family) === 'ipv4' ? 32 : 128);
    at = this.#at(at, family, 'network');
    const { family: kind, value, mapped } = numberOf(at.address, at.family), rest = BigInt((kind === 'ipv4' ? 32 : 128) - Math.max(0, mapped ? prefix - 96 : prefix));
    const from = value >> rest << rest;
    return [`Subnet: ${this.#shown(at)}/${prefix}`, { family: kind, from, to: from + (1n << rest) - 1n }];
  }
  #range(start, end, family) {
    start = this.#at(start, family, 'start');
    end = this.#at(end, family, 'end');
    const from = numberOf(start.address, start.family), to = numberOf(end.address, end.family);
    if (from.value > to.value) throw check.invalidValue('start', start, 'must come before end');
    return [`Range: ${this.#shown(start)}-${end.address}`, { family: from.family, from: from.value, to: to.value }];
  }
  #shown({ family, address }) { return `${family === 'ipv4' ? 'IPv4' : 'IPv6'} ${address}`; }
  #address(address, family) {
    const at = this.#at(address, family), { family: kind, value } = numberOf(at.address, at.family);
    return [`Address: ${this.#shown(at)}`, { family: kind, from: value, to: value }];
  }
  addAddress(address, family = 'ipv4') { this.#rules.set(...this.#address(address, family)); }
  addRange(start, end, family = 'ipv4') { this.#rules.set(...this.#range(start, end, family)); }
  addSubnet(network, prefix, family = 'ipv4') { this.#rules.set(...this.#subnet(network, prefix, family)); }
  removeAddress(address, family = 'ipv4') { this.#rules.delete(this.#address(address, family)[0]); }
  removeRange(start, end, family = 'ipv4') { this.#rules.delete(this.#range(start, end, family)[0]); }
  removeSubnet(network, prefix, family = 'ipv4') { this.#rules.delete(this.#subnet(network, prefix, family)[0]); }
  addAddresses(addresses, family = 'ipv4') { for (const rule of check.array(addresses, 'addresses').map((one) => this.#address(one, family))) this.#rules.set(...rule); }
  addCIDRs(cidrs) {
    const rules = check.array(cidrs, 'cidrs').map((one, i) => {
      check.string(one, `cidrs[${i}]`);
      const [network, prefix, more] = one.split('/'), family = isIP(network) === 6 ? 'ipv6' : 'ipv4';
      if (!isIP(network) || more !== undefined || !/^\d+$/.test(prefix ?? '') || Number(prefix) > (family === 'ipv4' ? 32 : 128)) throw check.invalidValue(`cidrs[${i}]`, one, 'must be in CIDR notation');
      return this.#subnet(network, Number(prefix), family);
    });
    for (const rule of rules) this.#rules.set(...rule);
  }
  addCIDR(cidr) { check.string(cidr, 'cidr'); this.addCIDRs([cidr]); }
  clear() { this.#rules.clear(); }
  check(address, family = 'ipv4') {
    if (!SocketAddress.isSocketAddress(address)) {
      check.string(address, 'address');
      family = familyOption(family);
      if (family === 'ipv4' ? !isIPv4(address) : !isIPv6(address)) return false;
    }
    const at = this.#at(address, family), { family: kind, value } = numberOf(at.address, at.family);
    for (const rule of this.#rules.values()) if (rule.family === kind && value >= rule.from && value <= rule.to) return true;
    return false;
  }
  get rules() { return [...this.#rules.keys()].reverse(); }
  toJSON() { return this.rules; }
  fromJSON(data) {
    const wrong = () => check.invalidType('data', ['string', 'Array'], data);
    let list = data;
    if (typeof data === 'string') { try { list = JSON.parse(data); } catch { throw wrong(); } }
    if (!Array.isArray(list) || list.some((one) => typeof one !== 'string')) throw wrong();
    for (const rule of list) {
      const [, kind, family, first, second] = /^(Address|Range|Subnet): (IPv[46]) ([^-/]+)(?:[-/](.+))?$/.exec(rule) ?? [];
      if (kind === 'Address') this.addAddress(first, family);
      else if (kind === 'Range') this.addRange(first, second, family);
      else if (kind === 'Subnet') this.addSubnet(first, Number(second), family);
    }
  }
  [inspected](depth, options, inspect) { return depth < 0 ? '[BlockList]' : `BlockList ${inspect({ rules: this.rules }, options)}`; }
}
const CallableSocket = callable(Socket);
module.exports = {
  Socket: CallableSocket, Stream: CallableSocket, Server: callable(Server), createServer: (options, listener) => new Server(options, listener), connect, createConnection: connect,
  isIP, isIPv4, isIPv6, ...familySettings, BlockList, SocketAddress,
};
Object.defineProperty(module.exports, '_tls', { value: { codeOfRefusal, wrongVersion } }); // for node:tls
Object.assign(globalThis.__bao_internal, { netBind: bind, netNormalize: normalize, socketPath });
Object.assign(globalThis.__bao_internal, { Native });
