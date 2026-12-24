// node:net, over the connections of js/sockets.js.
const EventEmitter = require('events');
const { Duplex } = require('stream');
const { connections, writePiece, dropConnection, PIECE, TOLD, CONNECT, UNLISTEN, MORE, RESECURE, codeOf, nextId, splitAddress, http: host, check, callable } = globalThis.__bao_internal;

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
const systemError = (message, syscall, fields) => {
  const refused = message.startsWith('tls: ') && codeOfRefusal(message);
  if (refused) return Object.assign(new Error(message), { code: refused });
  const code = codeOf(message) ?? (/resolve|not known|no address|lookup/i.test(message) ? 'ENOTFOUND' : undefined);
  const where = fields?.path ?? (fields?.address ? `${fields.address}:${fields.port}` : '');
  return Object.assign(new Error(code ? `${syscall} ${code} ${where}`.trim() : message), code && { code, syscall }, fields);
};
// (port, host, callback), (path, callback) or (options, callback)
// The path of a Unix socket as the system gets it. One that is too long for a socket only
// because of the directory is given by way of that directory.
const socketPath = (path) => {
  if (path.startsWith('/')) return path;
  const full = require('path').resolve(path);
  return Buffer.byteLength(full) > 107 ? `/proc/self/cwd/${path}` : full;
};
const normalize = (args) => {
  const callback = typeof args.at(-1) === 'function' ? args.at(-1) : undefined, [first, second] = args;
  if (first !== null && typeof first === 'object') return [{ ...first }, callback];
  if (typeof first === 'string' && !/^\d+$/.test(first)) return [{ path: first }, callback];
  return [{ port: first, ...(typeof second === 'string' && { host: second }) }, callback];
};

class Socket extends Duplex {
  #id = 0; #open = false; #closed = false; #timer; #timeout = 0; #ref = true; #asked = false; #head; #last = 0;
  constructor(options = {}) {
    super({ allowHalfOpen: options.allowHalfOpen ?? false, signal: options.signal, highWaterMark: options.highWaterMark, emitClose: true });
    this.connecting = false;
    this.bytesRead = this.bytesWritten = 0;
    this.server = options.server;
    if (options.id) this.attach(options.id, options.peer, options.head);
  }
  // Goes on with a socket of the system instead of a new connection.
  static GIVEN = Symbol('given');
  // Uses a connection that is there already. With `head`, the program first writes the head of
  // an HTTP answer, which that function gets (node:http's upgrades).
  attach(id, peer, head) {
    this.#id = id;
    this.#head = head && { text: '', send: head };
    if (peer) ({ address: this.remoteAddress, port: this.remotePort, family: this.remoteFamily } = peer);
    connections.set(id, (kind, bytes) => this.#told(kind, bytes));
  }
  connect(...args) {
    const [options, callback] = normalize(args);
    if (callback) this.once('connect', callback);
    const given = options[Socket.GIVEN];
    if (options.path === undefined && given === undefined) {
      if (options.port === undefined || options.port === null) throw check.missing(['options', 'port', 'path']);
      check.port(options.port, 'Port');
    }
    if (options.host !== undefined && options.host !== null) check.string(options.host, 'options.host');
    this.connecting = true;
    const host = String(options.path ?? options.host ?? 'localhost');
    // The parts below end with a NUL, and a name does not start with a control character.
    if (/^[\x01-\x1f]|\0/.test(host)) throw check.invalidValue(options.path === undefined ? 'options.host' : 'options.path', host);
    this._to = options.path ? { path: options.path } : { address: host, port: Number(options.port) };
    if (given === undefined) {
      this.remoteAddress = isIP(host) ? host : undefined;
      this.remotePort = options.path ? undefined : Number(options.port);
      this.remoteFamily = isIP(host) ? `IPv${isIP(host)}` : undefined;
    }
    this.#id = nextId();
    connections.set(this.#id, (kind, bytes) => this.#told(kind, bytes));
    __bao_queue(this.#id, CONNECT, Number(options.port ?? 0), [given !== undefined ? `\x01${given}` : options.path === undefined ? host : socketPath(host), ...this._secure(options), ''].join('\0'));
    if (!this.#ref) __bao_hold(this.#id, false);
    return this;
  }
  _secure() { return ['', '', '', '']; }
  _accepts() { return true; }
  _connected() { this.emit('connect'); }
  #told(kind, bytes) {
    this.#touch();
    if (kind === TOLD.opened) {
      this.connecting = false;
      this.#open = true;
      if (this.destroyed) return;
      if (this._to) {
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
      if (!this.destroyed) this.push(Buffer.from(bytes.buffer));
    } else if (kind === TOLD.ended) {
      this.#asked = false;
      if (!this.destroyed) this.push(null);
      this.read(0);
    } else {
      this.#closed = true;
      const failed = kind === TOLD.failed, code = failed ? 0 : bytes[0] * 256 + bytes[1];
      const text = __bao_decode(failed ? bytes : bytes.subarray(2), false);
      this.connecting = false;
      if (failed) this.destroy(systemError(text, 'connect', this._to));
      else if (code === 1 && !this.destroyed && !text.includes('closed without close_notify')) this.destroy(systemError(text, 'read'));
      else if (!this.destroyed && !this.readableEnded && !this.readable) this.destroy();
      else if (!this.destroyed && !this._readableState.ended) this.push(null); // what came is still to be read
      else if (!this.destroyed && this.readableEnded && this.writableFinished) this.destroy();
      this.read(0);
    }
  }
  _read() {
    if (this.#asked) return;
    this.#asked = true;
    if (this.#open) __bao_queue(this.#id, MORE);
  }
  _write(chunk, encoding, callback) { this._writev([{ chunk, encoding }], callback); }
  _writev(chunks, callback) {
    if (this.connecting || !this.#id) return void this.once('bao:open', () => this._writev(chunks, callback));
    let data = chunks.length === 1 ? chunks[0].chunk : Buffer.concat(chunks.map(({ chunk }) => chunk));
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
    this.bytesWritten += data.length;
    writePiece(this.#id, PIECE.binary, data).then(() => { this.#touch(); callback(); }, () => callback(this.destroyed ? null : systemError('Broken pipe', 'write')));
  }
  _final(callback) {
    if (this.connecting) return void this.once('bao:open', () => this._final(callback));
    if (!this.#id || this.#closed) return callback();
    writePiece(this.#id, PIECE.end).then(() => callback(), () => callback());
  }
  emit(name, ...args) { return name === 'close' && !args.length ? super.emit('close', !!this.hadError) : super.emit(name, ...args); }
  _destroy(error, callback) {
    this.hadError = !!error;
    clearTimeout(this.#timer);
    if (this.#id && !this.#closed) dropConnection(this.#id);
    this.#closed = true;
    this.server?._gone?.(this);
    callback(error);
  }
  #touch() {
    if (this.#timeout) this.#last = performance.now();
  }
  setTimeout(ms, callback) {
    clearTimeout(this.#timer);
    this.#timeout = this.timeout = ms;
    if (callback) ms ? this.once('timeout', callback) : this.removeListener('timeout', callback);
    if (!ms || this.destroyed) return this;
    this.#last = performance.now();
    const look = () => {
      const left = this.#last + ms - performance.now();
      if (left <= 1) this.#last = performance.now();
      this.#timer = setTimeout(look, left <= 1 ? ms : left).unref();
      if (left <= 1) this.emit('timeout');
    };
    this.#timer = setTimeout(look, ms).unref();
    return this;
  }
  setNoDelay() { return this; }
  setKeepAlive() { return this; }
  ref() { this.#ref = true; if (this.#id && !this.#closed) __bao_hold(this.#id, true); return this; }
  unref() { this.#ref = false; if (this.#id && !this.#closed) __bao_hold(this.#id, false); return this; }
  address() { return {}; }
  destroySoon() { if (this.writable) this.end(); if (this.writableFinished) this.destroy(); else this.once('finish', () => this.destroy()); }
  resetAndDestroy() { return this.destroy(); }
  get pending() { return !this.#id || this.connecting; }
  get readyState() { return this.connecting ? 'opening' : this.readable && this.writable ? 'open' : this.readable ? 'readOnly' : this.writable ? 'writeOnly' : 'closed'; }
}

class Server extends EventEmitter {
  #id = 0; #address = null; #sockets = new Set(); #closing = false; #leaving = 0; #options; #ref = true;
  constructor(options, listener) {
    super();
    if (typeof options === 'function') [options, listener] = [{}, options];
    this.#options = options ?? {};
    if (listener) this.on('connection', listener);
  }
  listen(...args) {
    if (this.#id) throw Object.assign(new Error('Listen method has been called more than once without closing.'), { code: 'ERR_SERVER_ALREADY_LISTEN' });
    const [options, callback] = normalize(args);
    if (callback) this.once('listening', callback);
    this.#id = nextId();
    this.#closing = false;
    try {
      const { address } = bind(options, (name, port) => __bao_listen(this.#id, name, port, this._tls(this.#options)));
      this.#address = address;
      globalThis.__bao_internal.sharing?.opened(this, address);
    } catch (error) {
      this.#id = 0;
      process.nextTick(() => this.emit('error', error));
      return this;
    }
    const id = this.#id, local = this.#address;
    connections.set(id, (kind, bytes) => {
      if (kind === TOLD.closed) {
        if (this.#leaving === id) this.#leaving = 0;
        return this.#over();
      }
      const text = __bao_decode(bytes, false), at = text.indexOf('\0');
      const socket = new Socket({ id: Number(text.slice(0, at)), peer: splitAddress(text.slice(at + 1)), allowHalfOpen: this.#options.allowHalfOpen, server: this });
      if (this.maxConnections !== undefined && this.#sockets.size >= this.maxConnections) return void socket.destroy();
      Object.assign(socket, { localAddress: local.address, localPort: local.port });
      this.#sockets.add(socket);
      this._announce(socket);
      if (!this.#options.pauseOnConnect) socket.read(0);
    });
    if (!this.#ref) __bao_hold(this.#id, false);
    process.nextTick(() => { if (this.#id) this.emit('listening'); });
    return this;
  }
  _tls() {}
  _announce(socket) { this.emit('connection', socket); }
  // Changes how the connections from now on speak TLS: nothing for not at all.
  _resecure(text) { if (this.#id) __bao_queue(this.#id, RESECURE, 0, text); }
  _gone(socket) { this.#sockets.delete(socket); this.#over(); }
  #over() {
    if (!this.#closing || this.#leaving || this.#sockets.size) return;
    this.#closing = false;
    process.nextTick(() => this.emit('close'));
  }
  close(callback) {
    if (!this.#id) {
      if (callback) process.nextTick(callback, Object.assign(new Error('Server is not running.'), { code: 'ERR_SERVER_NOT_RUNNING' }));
      return this;
    }
    if (callback) this.once('close', callback);
    __bao_queue(this.#id, UNLISTEN);
    this.#leaving = this.#id; // connections may still come, until it has CLOSED
    this.#id = 0;
    if (typeof this.#address === 'string') host.removeSocket(socketPath(this.#address));
    this.#address = null;
    this.#closing = true;
    this.#over();
    return this;
  }
  get listening() { return this.#id !== 0; }
  address() { return this.#address; }
  getConnections(callback) { process.nextTick(callback, null, this.#sockets.size); return this; }
  ref() { this.#ref = true; if (this.#id) __bao_hold(this.#id, true); return this; }
  unref() { this.#ref = false; if (this.#id) __bao_hold(this.#id, false); return this; }
  [Symbol.asyncDispose]() { return new Promise((resolve) => this.close(() => resolve())); }
}

// Runs `open(host, port)`, which answers the real port, for what `listen` was given.
const bind = ({ port = 0, host, path, reusePort }, open) => {
  const { sharing } = globalThis.__bao_internal; // in a worker of node:cluster
  port = Number(port ?? 0) || (path ? 0 : sharing?.port() ?? 0);
  if (path === undefined && !(port >= 0 && port < 65536)) throw Object.assign(new RangeError(`options.port should be >= 0 and < 65536. Received ${port}.`), { code: 'ERR_SOCKET_BAD_PORT' });
  const attempt = (name) => {
    try { return open((sharing || reusePort) && !path ? `+${name}` : name, port); } catch (error) { throw systemError(error.message, 'listen', path ? { path } : { address: host ?? '::', port }); }
  };
  if (path) { attempt(socketPath(String(path))); return { host: path, address: path }; }
  const at = (name) => ({ host: name, address: { address: name, family: name.includes(':') ? 'IPv6' : 'IPv4', port: attempt(name) } });
  if (host) return at(host === 'localhost' ? '127.0.0.1' : host);
  try { return at('::'); } catch (error) {
    if (error.code === 'EADDRINUSE') throw error;
    return at('0.0.0.0'); // no IPv6 here
  }
};

const connect = (...args) => {
  const [options, callback] = normalize(args), socket = new Socket(options);
  if (options.timeout) socket.setTimeout(options.timeout);
  return socket.connect(options, callback);
};
let selects = true, attempt = 500;
const familySettings = {
  getDefaultAutoSelectFamily: () => selects,
  setDefaultAutoSelectFamily(on) { if (typeof on !== 'boolean') throw check.invalidType('value', 'boolean', on); selects = on; },
  getDefaultAutoSelectFamilyAttemptTimeout: () => attempt,
  setDefaultAutoSelectFamilyAttemptTimeout(ms) {
    check.int32(ms, 'value', 1);
    attempt = Math.max(ms, 10);
  },
};
const CallableSocket = callable(Socket);
module.exports = {
  Socket: CallableSocket, Stream: CallableSocket, Server: callable(Server), createServer: (options, listener) => new Server(options, listener), connect, createConnection: connect,
  isIP, isIPv4, isIPv6, ...familySettings,
};
Object.defineProperty(module.exports, '_tls', { value: { codeOfRefusal } }); // for node:tls
Object.assign(globalThis.__bao_internal, { netBind: bind, netNormalize: normalize, socketPath });
