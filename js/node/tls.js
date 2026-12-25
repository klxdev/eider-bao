// node:tls. TLS 1.3 from eider-tls, which checks certificates as `fetch` does.
const net = require('net');
const { Duplex } = require('stream');
const { X509Certificate, readGreeting, chained, checkServerIdentity } = require('bao:certificates');
const { http: host, callable, check, nextId } = globalThis.__bao_internal;
const ADOPT = 22, SOCKET_PAIR = 53;

const notYet = (what) => { throw Object.assign(new Error(`tls: bao does not support ${what}`), { code: 'ERR_METHOD_NOT_IMPLEMENTED' }); };
const VERSIONS = ['TLSv1', 'TLSv1.1', 'TLSv1.2', 'TLSv1.3'];
const opensslError = (number, library, reason, code) => Object.assign(new Error(`error:${number}:${library}::${reason}`), { code, library, reason });
// The names of OpenSSL's older ciphers and groups of them: what a program may ask for, though TLS 1.3 uses none.
const OLD_CIPHERS = new Set(['ECDHE-RSA', 'ECDHE-ECDSA', 'DHE-RSA', ''].flatMap((kind) => ['AES128-GCM-SHA256', 'AES256-GCM-SHA384', 'AES128-SHA256', kind.startsWith('ECDHE') ? 'AES256-SHA384' : 'AES256-SHA256', 'AES128-SHA', 'AES256-SHA', ...(kind ? ['CHACHA20-POLY1305'] : [])].map((name) => (kind ? `${kind}-${name}` : name)))
  .concat(['PSK', 'DHE-PSK', 'RSA-PSK', 'ECDHE-PSK'].flatMap((kind) => ['AES128-CBC-SHA', 'AES256-CBC-SHA', 'AES128-CBC-SHA256', 'AES256-CBC-SHA384', 'AES128-GCM-SHA256', 'AES256-GCM-SHA384', 'CHACHA20-POLY1305'].map((name) => `${kind}-${name}`))));
const CIPHER_GROUPS = /^(?:AECDH-NULL-SHA|[ae]?NULL|ALL|COMPLEMENTOFALL|DEFAULT|COMPLEMENTOFDEFAULT|HIGH|MEDIUM|LOW|[ak]?(?:RSA|ECDSA|PSK|DHE?|EDH|ECDHE?|EECDH|kEDH|kEECDH|DHEPSK|ECDHEPSK|RSAPSK)|AES(?:128|256)?|AESGCM|AESCCM|CHACHA20|SHA1?|SHA256|SHA384|TLSv1(?:\.[012])?|SSLv3|SUITEB\w+)$/;
const NEW_CIPHERS = ['TLS_AES_256_GCM_SHA384', 'TLS_CHACHA20_POLY1305_SHA256', 'TLS_AES_128_GCM_SHA256', 'TLS_AES_128_CCM_SHA256', 'TLS_AES_128_CCM_8_SHA256'];
const checkCiphers = (ciphers) => {
  const all = (ciphers || module.exports.DEFAULT_CIPHERS).split(':').filter(Boolean), suites = all.filter((one) => /^!?TLS_/.test(one)), old = all.filter((one) => !/^!?TLS_/.test(one));
  if (!all.length) throw check.invalidValue('options.ciphers', all);
  const none = () => opensslError('0A0000B9', 'SSL routines', 'no cipher match', 'ERR_SSL_NO_CIPHER_MATCH');
  if (suites.length && !suites.some((one) => NEW_CIPHERS.includes(one.trim()))) throw none();
  const names = old.flatMap((one) => one.split(/[ ,;]+/)).map((one) => one.replace(/@SECLEVEL=\d$/, '')).filter((one) => one && !/^[!@-]/.test(one));
  if (old.length && !names.some((one) => one.replace(/^\+/, '').split('+').every((part) => OLD_CIPHERS.has(part) || CIPHER_GROUPS.test(part)))) throw none();
};
// The ways to choose a version from before `minVersion`. One for a single older version gets TLS 1.3
// all the same: that is not less safe than what the program asks for.
const checkMethod = ({ secureProtocol: method, minVersion, maxVersion }) => {
  if (!method) return;
  for (const version of [minVersion, maxVersion]) if (version !== undefined && version !== null) throw check.make(TypeError, 'ERR_TLS_PROTOCOL_VERSION_CONFLICT', `TLS protocol version ${JSON.stringify(version)} conflicts with secureProtocol ${JSON.stringify(method)}`);
  check.string(method, 'options.secureProtocol');
  const no = (text) => check.make(TypeError, 'ERR_TLS_INVALID_PROTOCOL_METHOD', text), old = /^(SSLv[23])(?:_client|_server)?_method$/.exec(method);
  if (old) throw no(`${old[1]} methods disabled`);
  if (!/^(?:SSLv23|TLS|TLSv1|TLSv1_1|TLSv1_2)(?:_client|_server)?_method$/.test(method)) throw no(`Unknown method: ${method}`);
};
const noEngines = () => check.make(Error, 'ERR_CRYPTO_CUSTOM_ENGINE_NOT_SUPPORTED', 'Custom engines not supported by this OpenSSL');
const checkEngines = ({ privateKeyIdentifier: name, privateKeyEngine: engine, clientCertEngine: client, key }) => {
  const kinds = ['string', 'null', 'undefined'];
  if (name !== undefined && name !== null) {
    if (engine === undefined || engine === null) throw check.invalidValue('options.privateKeyEngine', engine);
    if (key) throw check.invalidValue('options.privateKeyIdentifier', name);
    if (typeof name !== 'string') throw check.invalidType('options.privateKeyIdentifier', kinds, name);
    if (typeof engine !== 'string') throw check.invalidType('options.privateKeyEngine', kinds, engine);
    throw noEngines();
  }
  if (typeof client === 'string') throw noEngines();
  if (client !== undefined && client !== null) throw check.invalidType('options.clientCertEngine', kinds, client);
};
const COMPRESSIONS = ['zlib', 'brotli', 'zstd'];
const checkOptions = (options) => {
  checkMethod(options);
  for (const name of ['ciphers', 'passphrase', 'ecdhCurve', 'sigalgs']) if (options[name] !== undefined && options[name] !== null) check.string(options[name], `options.${name}`);
  for (const name of ['handshakeTimeout', 'sessionTimeout']) if (options[name] !== undefined && options[name] !== null) check.number(options[name], `options.${name}`);
  if (options.ciphers !== undefined && options.ciphers !== null) checkCiphers(options.ciphers);
  if (options.sigalgs === '') throw check.invalidValue('options.sigalgs', '');
  if (options.sessionIdContext !== undefined && options.sessionIdContext !== null) check.string(options.sessionIdContext, 'options.sessionIdContext');
  if (options.sessionTimeout !== undefined && options.sessionTimeout !== null) check.int32(options.sessionTimeout, 'options.sessionTimeout', 0);
  if (options.certificateCompression !== undefined && options.certificateCompression !== null) {
    const list = options.certificateCompression;
    check.array(list, 'options.certificateCompression');
    if (list.length > 3) throw check.invalidValue('options.certificateCompression', list, 'can specify at most 3 algorithms');
    for (const [i, one] of list.entries()) if (!COMPRESSIONS.includes(one)) throw check.invalidValue(`options.certificateCompression[${i}]`, one, "must be 'zlib', 'brotli', or 'zstd'");
  }
  checkEngines(options);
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
    if (!/ENCRYPTED/.test(host.pemText(text))) return text;
    if (secret === undefined || secret === null) throw opensslError('1C800064', 'Provider routines', 'bad decrypt', 'ERR_OSSL_BAD_DECRYPT');
    return createPrivateKey({ key: text, passphrase: secret }).export({ type: 'pkcs8', format: 'pem' });
  });
};
// The options with what is in `pfx` as `key`, `cert` and `ca`. Of several, the first is used.
const withPfx = (options) => {
  if (options.pfx === undefined || options.pfx === null) return options;
  const { pfx, ...rest } = options, { parsePKCS12 } = require('crypto');
  const [found] = [pfx].flat().map((one) => {
    const passphrase = one?.passphrase ?? options.passphrase ?? undefined;
    let bundle = one?.buf ?? one;
    if (typeof bundle === 'string') bundle = Buffer.from(bundle);
    try { return parsePKCS12(bundle, passphrase === undefined ? {} : { passphrase }); } catch (error) {
      if (error.code === 'ERR_OSSL_PKCS12_MAC_VERIFY_FAILURE') throw new Error('mac verify failure');
      throw error.code === 'ERR_CRYPTO_OPERATION_FAILED' ? new Error('not enough data') : error;
    }
  });
  if (!found) return rest;
  if (!found.privateKey) throw new Error('Unable to load private key from PFX data');
  if (!found.certificate) throw new Error('Unable to load PFX certificate');
  const others = found.additionalCertificates.map(String);
  Object.assign(rest, { key: found.privateKey.export({ type: 'pkcs8', format: 'pem' }), cert: [found.certificate, ...others].join('') });
  if (others.length) rest.ca = [rest.ca || host.getAuthorities() || host.systemAuthorities(), others].flat();
  return rest;
};
// What OpenSSL's own object is in Node: here it holds the options.
class NativeContext {
  #options;
  constructor(options) { this.#options = options; }
  static options(context) { return context.#options; }
  get _external() { return this.#options && {}; }
  // One more authority, besides those of `ca` or the system's.
  addCACert(cert) {
    if (typeof cert !== 'string' && !ArrayBuffer.isView(cert)) throw check.invalidType('cert', PEM, cert);
    this.#options.ca = [this.#options.ca ?? (host.getAuthorities() || host.systemAuthorities()), cert].flat();
  }
  setOptions() { if (this === null || typeof this !== 'object' || !(#options in this)) throw new TypeError('Illegal invocation'); }
  close() {}
}
const optionsIn = NativeContext.options;
class SecureContext {
  constructor(options = {}) { this.context = new NativeContext(options); }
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
  options = withPfx(options ?? {});
  checkOptions(options);
  checkPem(options);
  options = { ...options };
  for (const name of ['key', 'cert', 'ca']) if (!options[name]) delete options[name];
  if (options.key) options.key = openKey(options.key, options.passphrase);
  const cert = host.pemText(options.cert), key = host.pemText(options.key);
  if (cert) {
    const first = new X509Certificate(cert);
    if (key && !first.checkPrivateKey(require('crypto').createPrivateKey(key))) throw opensslError('05800074', 'x509 certificate routines', 'key values mismatch', 'ERR_OSSL_X509_KEY_VALUES_MISMATCH');
  } else if (key) require('crypto').createPrivateKey(key);
  const made = new SecureContext(options);
  if (options.singleUse) made.singleUse = true;
  return made;
};
// The options, with those of `secureContext`, which has the last word on keys and authorities.
const merged = (options) => {
  const { secureContext } = options, own = Object.fromEntries(Object.entries(options).filter(([name, value]) => value !== undefined && value !== null && !(value === false && (name === 'key' || name === 'cert' || name === 'ca'))));
  if (own.key) own.key = openKey(own.key, own.passphrase);
  return secureContext ? { ...own, key: undefined, cert: undefined, ca: undefined, ...optionsIn(secureContext.context) } : own;
};

// ---- Protocols (ALPN): a list of names, or bytes with each name after its length.
const protocolBytes = (protocols) => {
  if (Array.isArray(protocols)) {
    return Buffer.concat(protocols.map((one, i) => {
      const name = typeof one === 'string' || one instanceof String ? Buffer.from(String(one)) : Buffer.from(one.buffer, one.byteOffset, one.byteLength);
      if (!name.length) throw check.invalidValue(`protocols[${i}]`, one, 'must be a non-empty string');
      if (name.length > 255) throw check.make(RangeError, 'ERR_OUT_OF_RANGE', `The byte length of the protocol at index ${i} exceeds the maximum length. It must be <= 255. Received ${name.length}`);
      return Buffer.concat([Buffer.from([name.length]), name]);
    }));
  }
  if (!ArrayBuffer.isView(protocols)) return undefined;
  const bytes = Buffer.from(Buffer.from(protocols.buffer, protocols.byteOffset, protocols.byteLength));
  for (let at = 0; at < bytes.length; at += 1 + bytes[at]) {
    if (!bytes[at]) throw check.invalidValue('ALPNProtocols', bytes, 'must not contain zero-length protocol');
    if (at + 1 + bytes[at] > bytes.length) throw check.invalidValue('ALPNProtocols', bytes, 'contains truncated protocol');
  }
  return bytes;
};
const convertALPNProtocols = (protocols, out) => { const bytes = protocolBytes(protocols); if (bytes) out.ALPNProtocols = bytes; };
const namesIn = (bytes) => { const out = []; for (let at = 0; at < bytes.length; at += 1 + bytes[at]) out.push(bytes.toString('latin1', at + 1, at + 1 + bytes[at])); return out; };
const protocolText = (protocols) => {
  const names = namesIn(protocolBytes(protocols) ?? Buffer.alloc(0));
  if (names.some((name) => !name || /[\0\x01]/.test(name))) throw check.invalidValue('options.ALPNProtocols', protocols);
  return Buffer.from(names.join('\x01'), 'latin1').toString();
};
const serverText = (options) => (options.requestCert && !options.ca && (options = { ...options, ca: host.getAuthorities() || host.systemAuthorities() }), `${host.tlsText(options)}${protocolText(options.ALPNProtocols)}\0`);

// ---- Certificates of the other end
const peerCertificate = (chain, detailed) => {
  if (!chain.length) return {};
  const all = chain.map((raw) => new X509Certificate(raw).toLegacyObject());
  if (detailed) all.forEach((one, i) => { one.issuerCertificate = all[i + 1] ?? one; });
  return all[0];
};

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
  // Once the stream is gone `over` hears of its end at once, which the program is to live to see.
  stream.on('close', () => { if (!over.destroyed) over.ref(); if (stream.readableEnded) near.end(); else near.destroy(); });
  stream.allowHalfOpen = true; // the last bytes of TLS go out after the other side has ended
  stream.pipe(near);
  near.pipe(stream);
  // The stream closes with it, when the last bytes are out.
  // One that is given up before it is safe leaves nothing to say.
  over.once('close', () => { if ((over.secureConnecting && !over.errored) || stream.writableFinished || !stream.writable) stream.destroy(); else stream.once('finish', () => stream.destroy()); });
  return theirs;
};

let warned = false;
const allowsAnybody = () => {
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0') return false;
  if (!warned) process.emitWarning("Setting the NODE_TLS_REJECT_UNAUTHORIZED environment variable to '0' makes TLS connections and HTTPS requests insecure by disabling certificate verification.");
  return (warned = true);
};
class TLSSocket extends net.Socket {
  #chain = []; #own; #options; #parent; #started = false; #under = false; #error = null; #ssl; #keyCert;
  // For a connection of a server whose handshake the core does: what net.Socket needs for it.
  static SHAKEN = Symbol('shaken');
  constructor(socket, options) {
    if (socket && !(socket instanceof Duplex)) throw check.invalidType('socket', 'Duplex', socket);
    const stream = socket || undefined, shaken = options?.[TLSSocket.SHAKEN];
    options = { ...options };
    super(shaken ?? { allowHalfOpen: stream ? stream.allowHalfOpen : options.allowHalfOpen, signal: options.signal, highWaterMark: options.highWaterMark });
    if (!shaken) checkOptions(options);
    if (options.ALPNProtocols) protocolText(options.ALPNProtocols);
    this.encrypted = true;
    this.authorized = false;
    this.authorizationError = null;
    this.alpnProtocol = this.servername = null;
    this.secureConnecting = true;
    this.#options = options;
    this.server = options.server;
    this.once('close', () => setImmediate(() => this._destroySSL()));
    // Until it is safe its errors are the server's business, which hears of them by an event.
    if (options.isServer) this.on('error', this.#hidden);
    if (shaken) {
      this.#own = shaken.own;
      return void this.once('bao:open', (bytes) => this.#opened(bytes));
    }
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
    super.connect({ ...this.#options, ...options, path: undefined, port: undefined, host: options.host ?? this.#options.host, [net.Socket.GIVEN]: under(this.#parent, this) }, callback);
    this.connecting = !!this.#parent.connecting;
    return this;
  }
  #hidden = (error) => { this.emit('_tlsError', error); };
  _released() { this.off('error', this.#hidden); }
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
    helloOf(this.#parent, this.#options.handshakeTimeout).then((hello) => choose(hello, this)).then((chosen) => run(this.#keyCert ? { ...chosen, ...this.#keyCert } : chosen)).catch((error) => this.destroy(error));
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
    // A certificate that is not from an authority of `ca` ends the handshake, so the ones that get here are good.
    this.authorizationError = chain.length || !this.#own?.requestCert ? null : this.#error = 'UNABLE_TO_GET_ISSUER_CERT';
    this.emit('secure');
  }
  _secure(options) {
    this.#own = merged(options);
    this.servername = String(options.servername || options.host || 'localhost');
    if (/[\0\x01]/.test(this.servername)) throw check.invalidValue('options.servername', this.servername);
    if (options.checkServerIdentity !== undefined) check.function(options.checkServerIdentity, 'options.checkServerIdentity');
    // Certificates of one's own authorities may have the name only in their subject, as Node's check allows.
    this._own = options.checkServerIdentity ?? (options.ca || options.secureContext || host.getAuthorities() ? checkServerIdentity : undefined);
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
    this.#error = this.authorizationError;
    if (this.authorizationError === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' && chain.length === 1) { const only = new X509Certificate(chain[0]); if (only.issuer === only.subject) this.authorizationError = 'DEPTH_ZERO_SELF_SIGNED_CERT'; }
    if (!this._own || note) return true;
    let error;
    try { error = this._own(this.servername, this.getPeerCertificate(true)); } catch (thrown) { error = thrown ?? new Error('The certificate was refused'); }
    if (error && !(error instanceof Error)) error = new Error(String(error));
    if (error === undefined || error === null || error === false) return true;
    this.authorized = false;
    this.authorizationError = error.code || error.message;
    if (!this._checks) return true;
    this.destroy(error);
    return false;
  }
  // The connection was there, but ended before it was safe.
  _refused(text) {
    if (!/closed without close_notify|closed during|Connection reset/i.test(text)) return undefined;
    if (this.#options.isServer) return hungUp();
    const { path, host: name, port, localAddress } = this.#options;
    return Object.assign(new Error('Client network socket disconnected before secure TLS connection was established'), { code: 'ECONNRESET', path, host: name, port, localAddress });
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
  // The TLS library makes its records as large as it likes.
  setMaxSendFragment(size) { check.int32(size, 'size'); return false; }
  exportKeyingMaterial(length, label, context) {
    check.uint32(length, 'length', true);
    check.string(label, 'label');
    if (context !== undefined) check.view(context, 'context');
    if (this.secureConnecting) throw check.make(Error, 'ERR_TLS_INVALID_STATE', 'TLS socket connection must be securely established');
    return notYet('exportKeyingMaterial');
  }
  // For a server that knows better which certificate to show, from `ALPNCallback`.
  setKeyCert(context) {
    const { key, cert } = optionsIn((context instanceof SecureContext ? context : module.exports.createSecureContext(context)).context);
    this.#keyCert = { key, cert };
  }
  setSession() {}
  _destroySSL() {
    this.#ssl = null;
    const { credentials } = this.#options;
    if (credentials?.singleUse && credentials.context) { credentials.context.close(); credentials.context = null; }
  }
  // The parts that programs use of what is OpenSSL's in Node.
  get ssl() {
    return this.#ssl === undefined ? (this.#ssl = { fd: -1, _secureContext: this.#options.credentials ?? this.#options.secureContext, verifyError: () => (this.#error ? Object.assign(new Error(this.#error), { code: this.#error }) : null) }) : this.#ssl;
  }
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
const { codeOfRefusal, wrongVersion } = net._tls;
const hungUp = () => Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });

const connect = (...args) => {
  const [given, callback] = globalThis.__bao_internal.netNormalize(args), more = args[1] !== null && typeof args[1] === 'object' ? args[1] : args[2];
  const options = withPfx({ ...given, ...(typeof more === 'object' ? more : undefined) });
  if ('checkServerIdentity' in options) check.function(options.checkServerIdentity, 'options.checkServerIdentity');
  if (options.minDHSize !== undefined) check.number(options.minDHSize, 'options.minDHSize', 1);
  const credentials = options.secureContext ?? module.exports.createSecureContext({ singleUse: !options.keepAlive, ...options, ciphers: options.ciphers ?? module.exports.DEFAULT_CIPHERS });
  if (options.servername && net.isIP(options.servername)) throw check.invalidValue('options.servername', options.servername, 'Setting the TLS ServerName to an IP address is not permitted.');
  if (!options.secureContext && options.key && credentials instanceof SecureContext) options.key = optionsIn(credentials.context).key; // it is open by now
  const { socket: stream, ...rest } = options, socket = new TLSSocket(stream, { ...rest, credentials });
  if (callback) socket.once('secureConnect', callback);
  if (options.timeout) socket.setTimeout(options.timeout);
  // With a signal that has fired it is over already, and `connect` would begin anew.
  return socket.destroyed ? socket : socket.connect(rest);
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
  const ended = () => fail(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
  const more = (chunk) => {
    data = Buffer.concat([data, chunk]);
    let hello;
    try { hello = readHello(data); } catch (error) { return fail(/does not speak/.test(error.message) ? wrongVersion() : error); }
    if (!hello) return;
    done();
    stream.pause();
    stream.unshift(data);
    resolve(hello);
  };
  stream.on('data', more).on('end', ended).on('close', ended).on('error', fail);
});
const needsHello = (options) => !!(options.SNICallback || options.ALPNCallback || !(options.secureContext ? optionsIn(options.secureContext.context) : options).cert);
// The options for a client, from what it says.
const chooserOf = (options, contexts = []) => async ({ servername, protocols }, socket) => {
  if (socket) socket.servername = servername || false;
  const own = merged(options), found = contexts.findLast(([pattern]) => pattern.test(servername))?.[1];
  let context = found;
  if (servername && options.SNICallback) {
    context = await new Promise((resolve, reject) => options.SNICallback(servername, (error, answer) => (error ? reject(error) : resolve(answer)))) ?? found;
    if (context && !(context instanceof SecureContext)) throw new Error('Invalid SNI context');
  }
  const chosen = { ...own, ...(context && Object.fromEntries(Object.entries(optionsIn(context.context)).filter(([, value]) => value !== undefined))) };
  if (!chosen.cert || !chosen.key) throw Object.assign(new Error('error:0A0000C1:SSL routines::no shared cipher'), { code: 'ERR_SSL_NO_SHARED_CIPHER', library: 'SSL routines', reason: 'no shared cipher' });
  if (options.ALPNCallback && protocols.length) {
    const answer = options.ALPNCallback.call(socket, { servername, protocols });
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
    this.#options = { ...withPfx(options ?? {}) };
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
    this.#watch(new TLSSocket(socket, { isServer: true, server: this, handshakeTimeout: this.#options.handshakeTimeout, chooser: chooserOf(this.#options, this.#contexts) }));
  }
  // Tells of a connection when its handshake is over, or of what went wrong before.
  #watch(socket) {
    let failed = false;
    const fail = (error) => {
      if (failed || !socket.secureConnecting) return;
      failed = true;
      this.emit('tlsClientError', error, socket);
    };
    socket.once('secure', () => {
      if (socket.destroyed) return;
      socket._released();
      this.emit('secureConnection', socket);
    });
    socket.on('error', (error) => fail(/closed without close_notify/.test(error.message) ? hungUp() : error));
    socket.once('close', () => fail(hungUp()));
    return fail;
  }
  // With one certificate the core shakes hands by itself. Otherwise connections come here plain,
  // and `_announce` looks at what the client asks for.
  _tls() {
    this.#asks = this.#contexts.length > 0 || needsHello(this.#options);
    return this.#asks ? '' : serverText(this.#shown = merged(this.#options));
  }
  #shown;
  _make(options) { return this.#asks ? super._make(options) : new TLSSocket(undefined, { isServer: true, server: this, [TLSSocket.SHAKEN]: { ...options, own: this.#shown } }); }
  // It is announced to the program when the handshake is over.
  _announce(socket) {
    this.#announced = socket;
    this.emit('connection', socket);
    this.#announced = undefined;
    if (this.#asks) return this.#secure(socket);
    const fail = this.#watch(socket);
    const late = setTimeout(() => { fail(check.make(Error, 'ERR_TLS_HANDSHAKE_TIMEOUT', 'TLS handshake timeout')); socket.destroy(); }, this.#options.handshakeTimeout || 120000).unref();
    for (const event of ['secure', 'close']) socket.once(event, () => clearTimeout(late));
  }
  setSecureContext(options) {
    check.object(options, 'options');
    options = withPfx(options);
    createSecureContext(options);
    for (const name of ['cert', 'key', 'ca', 'passphrase', 'secureContext']) delete this.#options[name];
    Object.assign(this.#options, options);
    this._resecure(this._tls());
  }
  addContext(name, context) {
    if (!name) throw check.make(TypeError, 'ERR_TLS_REQUIRED_SERVER_NAME', '"servername" is required parameter for Server.addContext');
    const pattern = new RegExp(`^${name.replace(/([.^$+?\-\\[\]{}])/g, '\\$1').replaceAll('*', '[^.]*')}$`, 'i');
    this.#contexts.push([pattern, context instanceof SecureContext ? context : createSecureContext(context)]);
    this._resecure(this._tls());
  }
  getTicketKeys() { return notYet('ticket keys'); }
  setTicketKeys(keys) {
    check.view(keys, 'buffer');
    if (keys.byteLength !== 48) throw check.make(Error, 'ERR_ASSERTION', 'Session ticket keys must be a 48-byte buffer');
    notYet('ticket keys');
  }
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
  for (const [i, one] of certificates.entries()) if (typeof one !== 'string' && !ArrayBuffer.isView(one)) throw check.invalidType(`certs[${i}]`, ['string', 'ArrayBufferView'], one);
  const all = certificates.flatMap((one) => listOf(host.pemText(one)));
  if (certificates.length && !all.length) throw check.make(Error, 'ERR_CRYPTO_OPERATION_FAILED', 'No valid certificates found in the provided array');
  const text = all.map((one) => {
    try { return new X509Certificate(one).toString(); } catch { throw opensslError('0488000D', 'PEM routines', 'ASN1 lib', 'ERR_OSSL_PEM_ASN1_LIB'); }
  }).join('');
  // Without any, nobody is trusted: text that is not empty says so.
  host.setAuthorities(text || '\n');
};

module.exports = {
  Server: callable(Server), createServer: (options, listener) => new Server(options, listener), SecureContext: callable(SecureContext),
  TLSSocket: callable(TLSSocket), connect, createSecureContext, checkServerIdentity, convertALPNProtocols, getCACertificates, setDefaultCACertificates,
  get rootCertificates() { return systemList(); },
  DEFAULT_MIN_VERSION: 'TLSv1.3', DEFAULT_MAX_VERSION: 'TLSv1.3', DEFAULT_ECDH_CURVE: 'auto', DEFAULT_CIPHERS: 'TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256:TLS_AES_128_GCM_SHA256', CLIENT_RENEG_LIMIT: 3, CLIENT_RENEG_WINDOW: 600,
  getCertificateCompressionAlgorithms: () => [],
  getCiphers: () => ['tls_aes_128_gcm_sha256', 'tls_aes_256_gcm_sha384', 'tls_chacha20_poly1305_sha256'],
};
