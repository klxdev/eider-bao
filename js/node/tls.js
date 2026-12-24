// node:tls. TLS 1.3 from eider-tls, which checks certificates as `fetch` does.
const net = require('net');
const { http: host } = globalThis.__bao_internal;
const pem = (value) => [value].flat().map((v) => (typeof v === 'string' ? v : Buffer.from(v).toString())).join('\n');

class TLSSocket extends net.Socket {
  constructor(socket, options = {}) {
    if (socket instanceof net.Socket) throw Object.assign(new Error('bao cannot start TLS on a socket that is open already'), { code: 'ERR_METHOD_NOT_IMPLEMENTED' });
    super(options ?? socket);
    this.encrypted = true;
    this.authorized = false;
    this.alpnProtocol = false;
  }
  _secure(options) {
    this.servername = options.servername ?? options.host ?? 'localhost';
    this._checks = options.rejectUnauthorized !== false && process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0';
    return ['1', this.servername, !this._checks ? 'insecure' : options.ca ? pem(options.ca) : ''];
  }
  _connected() {
    this.authorized = this._checks;
    this.emit('connect');
    this.emit('secureConnect');
  }
  getProtocol() { return 'TLSv1.3'; }
  getCipher() { return { name: 'TLS_AES_128_GCM_SHA256', standardName: 'TLS_AES_128_GCM_SHA256', version: 'TLSv1.3' }; }
  getPeerCertificate() { return {}; }
  isSessionReused() { return false; }
  getSession() {}
  setServername(name) { this.servername = name; }
}
const connect = (...args) => {
  const callback = typeof args.at(-1) === 'function' ? args.pop() : undefined;
  let options = {};
  for (const arg of args) {
    if (arg !== null && typeof arg === 'object') options = { ...options, ...arg };
    else if (typeof arg === 'string' && !/^\d+$/.test(arg)) options.host = arg;
    else if (arg !== undefined) options.port = arg;
  }
  const socket = new TLSSocket(options.socket, options);
  if (callback) socket.once('secureConnect', callback);
  return socket.connect(options);
};
class Server extends net.Server {
  constructor(options, listener) {
    super(typeof options === 'function' ? {} : options);
    if (typeof options === 'function') listener = options;
    if (listener) this.on('secureConnection', listener);
  }
  _tls(options) { return host.tlsText(options); }
  // The connection is announced before the handshake is over; what is written waits for it.
  _announce(socket) {
    socket.encrypted = true;
    socket.authorized = false;
    socket.on('bao:open', () => this.emit('secureConnection', socket));
    socket.on('error', (error) => this.emit('tlsClientError', error, socket));
  }
  setSecureContext() {}
  addContext() {}
}
module.exports = {
  Server, createServer: (options, listener) => new Server(options, listener),
  TLSSocket, connect, createSecureContext: (options) => ({ context: options }), checkServerIdentity() {}, rootCertificates: [],
  DEFAULT_MIN_VERSION: 'TLSv1.3', DEFAULT_MAX_VERSION: 'TLSv1.3', getCiphers: () => ['tls_aes_128_gcm_sha256', 'tls_aes_256_gcm_sha384', 'tls_chacha20_poly1305_sha256'],
};
