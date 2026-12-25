// node:tls. TLS 1.3 from eider-tls, which checks certificates as `fetch` does.
const net = require('net');
const { Duplex } = require('stream');
const { X509Certificate, readGreeting, chained, checkServerIdentity } = require('bao:certificates');
const { http: host, callable, check, nextId } = globalThis.__bao_internal;
const ADOPT = 22, SOCKET_PAIR = 53;

const notYet = (what) => { throw Object.assign(new Error(`tls: bao does not support ${what}`), { code: 'ERR_METHOD_NOT_IMPLEMENTED' }); };
const VERSIONS = ['TLSv1', 'TLSv1.1', 'TLSv1.2', 'TLSv1.3'];
const checkOptions = (options) => {
  for (const name of ['ciphers', 'passphrase', 'ecdhCurve', 'sigalgs']) if (options[name] !== undefined && options[name] !== null) check.string(options[name], `options.${name}`);
  for (const name of ['handshakeTimeout', 'sessionTimeout']) if (options[name] !== undefined && options[name] !== null) check.number(options[name], `options.${name}`);
  if (options.SNICallback !== undefined && options.SNICallback !== null) check.function(options.SNICallback, 'options.SNICallback');
  if (options.ticketKeys !== undefined && options.ticketKeys !== null) {
    check.view(options.ticketKeys, 'options.ticketKeys');
    if (options.ticketKeys.byteLength !== 48) throw check.invalidValue('options.ticketKeys', options.ticketKeys.byteLength, 'must be exactly 48 bytes');
  }
  for (const [name, what] of [['minVersion', 'minimum'], ['maxVersion', 'maximum']]) {
    const version = options[name];
    if (version !== undefined && version !== null && !VERSIONS.includes(version)) throw check.make(TypeError, 'ERR_TLS_INVALID_PROTOCOL_VERSION', `${typeof version === 'string' ? `'${version}'` : version} is not a valid ${what} TLS protocol version`);
  }
  if (options.maxVersion && options.maxVersion !== 'TLSv1.3') notYet(`the option \`maxVersion\` with less than TLSv1.3, the only version it has`);
  host.refuseTls(options);
};
// The key without the encryption that it may have.
const openKey = (key, passphrase) => {
  const { createPrivateKey } = require('crypto');
  return [key].flat().map((one) => {
    const secret = one?.passphrase ?? passphrase, text = one?.pem ?? one;
    return /ENCRYPTED/.test(host.pemText(text)) ? createPrivateKey({ key: text, passphrase: secret }).export({ type: 'pkcs8', format: 'pem' }) : text;
  });
};
class SecureContext {
  constructor(options) { this.context = options; }
}
const PEM = ['string', 'Buffer', 'TypedArray', 'DataView'];
// Keys and certificates: text or bytes, or a list of those. `false` stands for none.
const checkPem = (options) => {
  for (const name of ['cert', 'key', 'ca']) {
    const value = options[name], isPem = (one) => typeof one === 'string' || ArrayBuffer.isView(one) || one instanceof ArrayBuffer;
    if (!value) continue;
    for (const one of Array.isArray(value) ? value : [value]) if (!isPem(one) && !(Array.isArray(value) && name === 'key' && isPem(one?.pem))) throw check.invalidType(`options.${name}`, PEM, one);
  }
};
const createSecureContext = (options = {}) => {
  options ??= {};
  checkOptions(options);
  checkPem(options);
  options = { ...options };
  for (const name of ['key', 'cert', 'ca']) if (!options[name]) delete options[name];
  if (options.key) options.key = openKey(options.key, options.passphrase);
  const cert = host.pemText(options.cert), key = host.pemText(options.key);
  if (cert) {
    const first = new X509Certificate(cert);
    if (key && !first.checkPrivateKey(require('crypto').createPrivateKey(key))) throw Object.assign(new Error('error:05800074:x509 certificate routines::key values mismatch'), { code: 'ERR_OSSL_X509_KEY_VALUES_MISMATCH', library: 'x509 certificate routines', reason: 'key values mismatch' });
  } else if (key) require('crypto').createPrivateKey(key);
  return new SecureContext(options);
};
// The options, with those of `secureContext` for what they do not say themselves.
const merged = (options) => {
  const { secureContext } = options, own = Object.fromEntries(Object.entries(options).filter(([name, value]) => value !== undefined && value !== null && !(value === false && (name === 'key' || name === 'cert' || name === 'ca'))));
  if (own.key) own.key = openKey(own.key, own.passphrase);
  return secureContext ? { ...secureContext.context, ...own } : own;
};

// ---- Protocols (ALPN): a list of names, or bytes with each name after its length.
const protocolBytes = (protocols) => {
  if (Array.isArray(protocols)) {
    return Buffer.concat(protocols.map((one, i) => {
      const name = typeof one === 'string' || one instanceof String ? Buffer.from(String(one)) : Buffer.from(one.buffer, one.byteOffset, one.byteLength);
      if (name.length > 255) throw check.outOfRange(`The byte length of the protocol at index ${i} exceeds the maximum length.`, '<= 255', name.length);
      return Buffer.concat([Buffer.from([name.length]), name]);
    }));
  }
  return ArrayBuffer.isView(protocols) ? Buffer.from(Buffer.from(protocols.buffer, protocols.byteOffset, protocols.byteLength)) : undefined;
};
const convertALPNProtocols = (protocols, out) => { const bytes = protocolBytes(protocols); if (bytes) out.ALPNProtocols = bytes; };
const namesIn = (bytes) => { const out = []; for (let at = 0; at < bytes.length; at += 1 + bytes[at]) out.push(bytes.toString('latin1', at + 1, at + 1 + bytes[at])); return out; };
const protocolText = (protocols) => {
  const names = namesIn(protocolBytes(protocols) ?? Buffer.alloc(0));
  if (names.some((name) => !name || /[\0\x01]/.test(name))) throw check.invalidValue('options.ALPNProtocols', protocols);
  return Buffer.from(names.join('\x01'), 'latin1').toString();
};
const serverText = (options) => `${host.tlsText(options)}${protocolText(options.ALPNProtocols)}\0`;

// ---- Certificates of the other end
const peerCertificate = (chain, detailed) => {
  if (!chain.length) return {};
  const all = chain.map((raw) => new X509Certificate(raw).toLegacyObject());
  if (detailed) all.forEach((one, i) => { one.issuerCertificate = all[i + 1] ?? one; });
  return all[0];
};
// What a server's socket says of the client. A certificate that is not from an authority of `ca`
// ends the handshake, so the ones that get here are good.
const describe = (socket, chain) => Object.assign(socket, {
  encrypted: true, _secureEstablished: true, authorized: chain.length > 0, authorizationError: chain.length ? null : 'UNABLE_TO_GET_ISSUER_CERT',
  getPeerCertificate: (detailed) => peerCertificate(chain, detailed), getPeerX509Certificate: () => chained(chain), getProtocol: () => 'TLSv1.3',
});

// ---- TLS over a stream that is open already: one end of a pair of sockets is for the TLS
// library, and what comes out of the other goes to the stream. Answers the library's end.
const under = (stream, over) => {
  const [mine, theirs] = String(Buffer.from(globalThis.__bao_file(SOCKET_PAIR, ''))).split(' ').map(Number), id = nextId();
  const near = new net.Socket({ allowHalfOpen: true });
  near.attach(id);
  globalThis.__bao_queue(id, ADOPT, mine * 4 + 2);
  near.unref(); // `over` and the stream keep the program alive
  near.on('error', () => stream.destroy());
  // A stream in memory keeps no program alive, so one that is over in one direction
  // does not wait for the other.
  if (!(stream instanceof net.Socket)) for (const event of ['end', 'finish']) over.once(event, () => over.unref());
  stream.on('error', (error) => { if (!over.destroyed) over.destroy(error); });
  stream.on('close', () => { if (stream.readableEnded) near.end(); else near.destroy(); });
  stream.allowHalfOpen = true; // the last bytes of TLS go out after the other side has ended
  stream.pipe(near);
  near.pipe(stream);
  // The stream closes with it, when the last bytes are out.
  over.once('close', () => { if (stream.writableFinished || !stream.writable) stream.destroy(); else stream.once('finish', () => stream.destroy()); });
  return theirs;
};

let warned = false;
const allowsAnybody = () => {
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0') return false;
  if (!warned) process.emitWarning("Setting the NODE_TLS_REJECT_UNAUTHORIZED environment variable to '0' makes TLS connections and HTTPS requests insecure by disabling certificate verification.");
  return (warned = true);
};
class TLSSocket extends net.Socket {
  #chain = []; #own; #options; #parent; #started = false; #under = false;
  // The connections of a server are plain sockets here when the core does the handshake.
  static [Symbol.hasInstance](one) { return Function.prototype[Symbol.hasInstance].call(this, one) || (one instanceof net.Socket && one.encrypted === true && one._secureEstablished !== undefined); }
  constructor(socket, options) {
    const stream = socket instanceof Duplex ? socket : undefined;
    options = { ...options };
    super({ allowHalfOpen: options.allowHalfOpen ?? stream?.allowHalfOpen, signal: options.signal, highWaterMark: options.highWaterMark });
    checkOptions(options);
    if (options.ALPNProtocols) protocolText(options.ALPNProtocols);
    this.encrypted = true;
    this.authorized = false;
    this.authorizationError = null;
    this.alpnProtocol = this.servername = null;
    this.secureConnecting = true;
    this.#options = options;
    this.server = options.server;
    if (!stream) return;
    this.#parent = stream;
    this._parent = stream;
    for (const name of ['remoteAddress', 'remotePort', 'remoteFamily', 'localAddress', 'localPort', 'localFamily']) this[name] = stream[name];
    if (options.isServer) this.#serve();
    else process.nextTick(() => { if (!this.#started && !this.destroyed) this.connect(options); });
  }
  connect(...args) {
    const [options, callback] = globalThis.__bao_internal.netNormalize(args);
    this.#started = true;
    // The core speaks TLS over TCP only: a Unix socket is a stream like others.
    const path = options.path ?? this.#options.path;
    if (!this.#parent && path) this.#parent = this._parent = net.connect({ path });
    if (!this.#parent) return super.connect({ ...this.#options, ...options }, callback);
    this.#under = true;
    return super.connect({ ...this.#options, ...options, path: undefined, port: undefined, host: options.host ?? this.#options.host, [net.Socket.GIVEN]: under(this.#parent, this) }, callback);
  }
  #serve() {
    this.on('bao:open', (bytes) => this.#opened(bytes));
    const run = (options) => {
      if (this.destroyed) return;
      const id = nextId(), text = serverText(options);
      this.#under = true;
      const socket = under(this.#parent, this);
      this.#own = options;
      this.attach(id);
      globalThis.__bao_queue(id, ADOPT, socket * 4 + 3, text);
      this.emit('bao:started');
      if (this.#wanted) this._read();
    };
    const { chooser } = this.#options, choose = chooser ?? (needsHello(this.#options) ? chooserOf(this.#options) : undefined);
    try {
      if (!choose) return void run(merged(this.#options));
    } catch (error) { return void this.destroy(error); }
    helloOf(this.#parent, this.#options.handshakeTimeout).then((hello) => choose(hello)).then(run).catch((error) => this.destroy(error));
  }
  // Until the options are known there is no connection to read from or write to.
  #wanted = false;
  get #waits() { return this.#options?.isServer && !this.#own; }
  _read() { if (this.#waits) this.#wanted = true; else super._read(); }
  _writev(chunks, callback) { if (this.#waits) this.once('bao:started', () => super._writev(chunks, callback)); else super._writev(chunks, callback); }
  _final(callback) { if (this.#waits) this.once('bao:started', () => super._final(callback)); else super._final(callback); }
  _destroy(error, callback) {
    // Without a handshake nothing else ends the stream below.
    if (#parent in this && this.#parent && !this.#under) this.#parent.destroy(); // a signal may end it before there is one
    super._destroy(error, callback);
  }
  #opened(bytes) {
    const { alpn, note, chain } = readGreeting(bytes);
    this.#chain = chain;
    this.secureConnecting = false;
    this.alpnProtocol = alpn || false;
    this.servername = note || false;
    this.authorized = chain.length > 0;
    this.authorizationError = chain.length ? null : 'UNABLE_TO_GET_ISSUER_CERT';
    this.emit('secure');
  }
  _secure(options) {
    this.#own = merged(options);
    this.servername = String(options.servername || options.host || 'localhost');
    if (/[\0\x01]/.test(this.servername)) throw check.invalidValue('options.servername', this.servername);
    if (options.checkServerIdentity !== undefined) check.function(options.checkServerIdentity, 'options.checkServerIdentity');
    // Certificates of one's own authorities may have the name only in their subject, as Node's check allows.
    this._own = options.checkServerIdentity ?? (options.ca || options.secureContext ? checkServerIdentity : undefined);
    // The variable is for programs that say nothing themselves.
    this._checks = options.rejectUnauthorized !== undefined ? options.rejectUnauthorized !== false : !allowsAnybody();
    return ['1', this.servername, host.trustText({ ...this.#own, rejectUnauthorized: this._checks, unnamed: this._own !== undefined }), protocolText(options.ALPNProtocols)];
  }
  // The chain and the name have been verified by now, unless the program does not want that: then
  // it is told what is wrong with them. Its own check takes the place
  // of the one for the name; the host has verified the chain then too.
  _accepts(bytes) {
    const { alpn, note, chain } = readGreeting(bytes);
    this.#chain = chain;
    this.secureConnecting = false;
    this.alpnProtocol = alpn || false;
    this.authorized = !note;
    if (note) this.authorizationError = codeOfRefusal(note) ?? note;
    if (this.authorizationError === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' && chain.length === 1) { const only = new X509Certificate(chain[0]); if (only.issuer === only.subject) this.authorizationError = 'DEPTH_ZERO_SELF_SIGNED_CERT'; }
    if (!this._own || note) return true;
    let error;
    try { error = this._own(this.servername, this.getPeerCertificate(true)); } catch (thrown) { error = thrown ?? new Error('The certificate was refused'); }
    if (error && !(error instanceof Error)) error = new Error(String(error));
    if (error === undefined || error === null || error === false) return true;
    this.authorized = false;
    this.authorizationError = error.code ?? error.message;
    if (!this._checks) return true;
    this.destroy(error);
    return false;
  }
  _connected() {
    this.emit('connect');
    this.emit('secure');
    this.emit('secureConnect');
  }
  get _secureEstablished() { return !this.secureConnecting; }
  getProtocol() { return this.secureConnecting ? null : 'TLSv1.3'; }
  getCipher() { return { name: 'TLS_AES_128_GCM_SHA256', standardName: 'TLS_AES_128_GCM_SHA256', version: 'TLSv1.3' }; }
  getPeerCertificate(detailed) { return peerCertificate(this.#chain, detailed); }
  getPeerX509Certificate() { return chained(this.#chain); }
  getX509Certificate() { const cert = host.pemText(this.#own?.cert); return cert ? new X509Certificate(cert) : undefined; }
  getCertificate() { return this.getX509Certificate()?.toLegacyObject() ?? {}; }
  isSessionReused() { return false; }
  getSession() {}
  getTLSTicket() {}
  getEphemeralKeyInfo() { return {}; }
  getFinished() {}
  getPeerFinished() {}
  getSharedSigalgs() { return []; }
  setMaxSendFragment() { return false; }
  disableRenegotiation() {}
  enableTrace() {}
  renegotiate(options, callback) {
    check.object(options, 'options');
    if (callback !== undefined) { check.function(callback, 'callback'); process.nextTick(callback, Object.assign(new Error('error:0A00010A:SSL routines::wrong ssl version'), { code: 'ERR_SSL_WRONG_SSL_VERSION' })); }
    return false;
  }
  setServername(name) {
    check.string(name, 'name');
    if (this.#options.isServer) throw check.make(Error, 'ERR_TLS_SNI_FROM_SERVER', 'Cannot issue SNI from a TLS server-side socket');
    this.#options.servername = this.servername = name;
  }
}
const { codeOfRefusal } = net._tls;

const connect = (...args) => {
  const callback = typeof args.at(-1) === 'function' ? args.pop() : undefined;
  let options = {};
  for (const arg of args) {
    if (arg !== null && typeof arg === 'object') options = { ...options, ...arg };
    else if (typeof arg === 'string' && !/^\d+$/.test(arg)) options.host = arg;
    else if (arg !== undefined) options.port = arg;
  }
  const { socket: stream, ...rest } = options, socket = new TLSSocket(stream, rest);
  if (callback) socket.once('secureConnect', callback);
  if (options.timeout) socket.setTimeout(options.timeout);
  return socket.connect(rest);
};

// ---- What a client says first, from a stream that keeps it: the name it asks for (SNI) and its
// protocols. A server needs it when it has several certificates.
const readHello = (data) => {
  // Records, whose contents make up the message.
  const parts = [];
  let size = 0, want = 4;
  for (let at = 0; size < want;) {
    if (data.length > at && data[at] !== 22) throw new Error('tls: the client does not speak TLS');
    if (data.length < at + 5) return undefined;
    const n = data.readUInt16BE(at + 3);
    if (!n || n > 16640) throw new Error('tls: the client does not speak TLS');
    if (data.length < at + 5 + n) return undefined;
    parts.push(data.subarray(at + 5, at + 5 + n));
    size += n;
    at += 5 + n;
    if (size >= 4) {
      const start = Buffer.concat(parts);
      if (start[0] !== 1) throw new Error('tls: the client does not speak TLS');
      want = 4 + start.readUIntBE(1, 3);
      if (want > 65536) throw new Error('tls: what the client says first is too long');
    }
  }
  const all = Buffer.concat(parts).subarray(4, want), hello = { servername: '', protocols: [] };
  let at = 34;
  at += 1 + all[at]; // the session
  at += 2 + all.readUInt16BE(at); // the ciphers
  at += 1 + all[at]; // compression
  if (at + 2 > all.length) return hello;
  for (at += 2; at + 4 <= all.length;) {
    const kind = all.readUInt16BE(at), body = all.subarray(at + 4, at + 4 + all.readUInt16BE(at + 2));
    if (kind === 0 && body[2] === 0) hello.servername = body.toString('latin1', 5, 5 + body.readUInt16BE(3));
    if (kind === 16) hello.protocols = namesIn(body.subarray(2));
    at += 4 + body.length;
  }
  return hello;
};
const helloOf = (stream, ms = 120000) => new Promise((resolve, reject) => {
  let data = Buffer.alloc(0);
  const timer = setTimeout(() => fail(check.make(Error, 'ERR_TLS_HANDSHAKE_TIMEOUT', 'TLS handshake timeout')), ms).unref();
  const done = () => { clearTimeout(timer); stream.off('data', more).off('end', ended).off('close', ended).off('error', fail); };
  const fail = (error) => { done(); reject(error); };
  const ended = () => fail(Object.assign(new Error('Client network socket disconnected before secure TLS connection was established'), { code: 'ECONNRESET' }));
  const more = (chunk) => {
    data = Buffer.concat([data, chunk]);
    let hello;
    try { hello = readHello(data); } catch (error) { return fail(Object.assign(error, { code: 'ERR_SSL_WRONG_VERSION_NUMBER' })); }
    if (!hello) return;
    done();
    stream.pause();
    stream.unshift(data);
    resolve(hello);
  };
  stream.on('data', more).on('end', ended).on('close', ended).on('error', fail);
});
const needsHello = (options) => !!(options.SNICallback || options.ALPNCallback || !(options.cert ?? options.secureContext?.context.cert));
// The options for a client, from what it says.
const chooserOf = (options, contexts = []) => async ({ servername, protocols }) => {
  const own = merged(options), found = contexts.findLast(([pattern]) => pattern.test(servername))?.[1];
  let context = found;
  if (servername && options.SNICallback) {
    context = await new Promise((resolve, reject) => options.SNICallback(servername, (error, answer) => (error ? reject(error) : resolve(answer)))) ?? found;
    if (context && !(context instanceof SecureContext)) throw check.make(TypeError, 'ERR_TLS_INVALID_CONTEXT', 'context must be a SecureContext');
  }
  const chosen = { ...own, ...(context && Object.fromEntries(Object.entries(context.context).filter(([, value]) => value !== undefined))) };
  if (!chosen.cert || !chosen.key) throw Object.assign(new Error('error:0A0000C1:SSL routines::no shared cipher'), { code: 'ERR_SSL_NO_SHARED_CIPHER', library: 'SSL routines', reason: 'no shared cipher' });
  if (options.ALPNCallback && protocols.length) {
    const answer = options.ALPNCallback({ servername, protocols });
    if (answer !== undefined && !protocols.includes(answer)) throw check.make(TypeError, 'ERR_TLS_ALPN_CALLBACK_INVALID_RESULT', `ALPN callback returned a value (${answer}) that did not match any of the client's offered protocols (${protocols.join(', ')})`);
    if (answer === undefined) throw Object.assign(new Error('error:0A0000EB:SSL routines::no application protocol'), { code: 'ERR_SSL_NO_APPLICATION_PROTOCOL' });
    chosen.ALPNProtocols = [answer];
  }
  return chosen;
};

class Server extends net.Server {
  #options; #contexts = []; #asks = false; #announced;
  constructor(options, listener) {
    if (typeof options === 'function') [options, listener] = [{}, options];
    if (options !== undefined && (options === null || typeof options !== 'object')) throw check.invalidType('options', 'Object', options);
    super(options);
    this.#options = { ...options };
    checkOptions(this.#options);
    if (this.#options.ALPNCallback !== undefined) {
      check.function(this.#options.ALPNCallback, 'options.ALPNCallback');
      if (this.#options.ALPNProtocols) throw check.make(TypeError, 'ERR_TLS_ALPN_CALLBACK_WITH_PROTOCOLS', 'The ALPNCallback and ALPNProtocols TLS options are mutually exclusive');
    }
    checkPem(this.#options);
    if (this.#options.cert || this.#options.key) createSecureContext(this.#options);
    if (this.#options.ALPNProtocols) this.ALPNProtocols = protocolBytes(this.#options.ALPNProtocols);
    this.ALPNCallback = this.#options.ALPNCallback;
    // A program may hand over a connection from elsewhere, too.
    this.on('connection', (socket) => { if (socket !== this.#announced) this.#secure(socket); });
    if (listener) this.on('secureConnection', listener);
  }
  #secure(socket) {
    const secure = new TLSSocket(socket, { isServer: true, server: this, handshakeTimeout: this.#options.handshakeTimeout, allowHalfOpen: this.#options.allowHalfOpen, chooser: chooserOf(this.#options, this.#contexts) });
    secure.once('secure', () => this.emit('secureConnection', secure));
    secure.on('error', (error) => { if (secure.secureConnecting) this.emit('tlsClientError', error, secure); });
  }
  // With one certificate the core shakes hands by itself. Otherwise connections come here plain,
  // and `_announce` looks at what the client asks for.
  _tls() {
    this.#asks = this.#contexts.length > 0 || needsHello(this.#options);
    return this.#asks ? '' : serverText(merged(this.#options));
  }
  // It is announced to the program when the handshake is over.
  _announce(socket) {
    this.#announced = socket;
    this.emit('connection', socket);
    this.#announced = undefined;
    if (this.#asks) return this.#secure(socket);
    socket.encrypted = true;
    socket.authorized = socket._secureEstablished = false;
    let shaken = false;
    const late = setTimeout(() => { this.emit('tlsClientError', check.make(Error, 'ERR_TLS_HANDSHAKE_TIMEOUT', 'TLS handshake timeout'), socket); socket.destroy(); }, this.#options.handshakeTimeout || 120000).unref();
    socket.once('close', () => clearTimeout(late));
    socket.on('bao:open', (bytes) => {
      const { alpn, note, chain } = readGreeting(bytes);
      shaken = true;
      clearTimeout(late);
      Object.assign(describe(socket, chain), { alpnProtocol: alpn || false, servername: note || false });
      this.emit('secureConnection', socket);
    });
    socket.on('error', (error) => { if (!shaken) this.emit('tlsClientError', error, socket); });
  }
  setSecureContext(options) {
    check.object(options, 'options');
    createSecureContext(options);
    for (const name of ['cert', 'key', 'ca', 'passphrase', 'secureContext']) delete this.#options[name];
    Object.assign(this.#options, options);
    this._resecure(this._tls());
  }
  addContext(name, context) {
    if (!name) throw check.make(TypeError, 'ERR_TLS_REQUIRED_SERVER_NAME', '"servername" is required parameter for Server.addContext');
    const pattern = new RegExp(`^${name.replace(/([.^$+?\-\\[\]{}])/g, '\\$1').replaceAll('*', '[^.]*')}$`);
    this.#contexts.push([pattern, context instanceof SecureContext ? context : createSecureContext(context)]);
    this._resecure(this._tls());
  }
  getTicketKeys() { return notYet('ticket keys'); }
  setTicketKeys() { notYet('ticket keys'); }
}

// ---- Authorities
const listOf = (text) => text.match(/-----BEGIN CERTIFICATE-----[^]*?-----END CERTIFICATE-----/g) ?? [];
let system;
const systemList = () => (system ??= Object.freeze(listOf(host.systemAuthorities())));
const getCACertificates = (type = 'default') => {
  check.string(type, 'type');
  check.oneOf(type, 'type', ['default', 'system', 'bundled', 'extra']);
  if (type === 'extra') return listOf(host.extraAuthorities());
  if (type === 'default' && host.getAuthorities()) return listOf(host.getAuthorities());
  return systemList();
};
const setDefaultCACertificates = (certificates) => {
  check.array(certificates, 'certs');
  const text = certificates.map((one, i) => {
    if (typeof one !== 'string' && !ArrayBuffer.isView(one)) throw check.invalidType(`certs[${i}]`, ['string', 'ArrayBufferView'], one);
    return new X509Certificate(one).toString();
  }).join('');
  // Without any, nobody is trusted: text that is not empty says so.
  host.setAuthorities(text || '\n');
};

module.exports = {
  Server: callable(Server), createServer: (options, listener) => new Server(options, listener), SecureContext: callable(SecureContext),
  TLSSocket: callable(TLSSocket), connect, createSecureContext, _describe: describe, _merged: merged, checkServerIdentity, convertALPNProtocols, getCACertificates, setDefaultCACertificates,
  get rootCertificates() { return systemList(); },
  DEFAULT_MIN_VERSION: 'TLSv1.3', DEFAULT_MAX_VERSION: 'TLSv1.3', DEFAULT_ECDH_CURVE: 'auto', DEFAULT_CIPHERS: 'TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256:TLS_AES_128_GCM_SHA256', CLIENT_RENEG_LIMIT: 3, CLIENT_RENEG_WINDOW: 600,
  getCiphers: () => ['tls_aes_128_gcm_sha256', 'tls_aes_256_gcm_sha384', 'tls_chacha20_poly1305_sha256'],
};
