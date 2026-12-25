// node:https: node:http over TLS.
const http = require('http');
const tls = require('tls');
const { storeHTTPOptions, _connectionListener, setupConnectionsTracking, httpServerPreClose, equip } = require('_http_server');
const { callable, check } = globalThis.__bao_internal;

const numbers = new WeakMap(); // their own checks of certificates, and their contexts
let last = 0;
const numberOf = (thing) => { if (!numbers.has(thing)) numbers.set(thing, ++last); return numbers.get(thing); };
// A value in a way that no other has: with its kind and its length.
const exact = (value) => {
  if (value === undefined || value === null || value === false || value === '') return '';
  if (Array.isArray(value)) return `a${value.length}:${value.map(exact).join(':')}`;
  if (ArrayBuffer.isView(value)) { const text = `v1:${Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64')}`; return `${text.length}:${text}`; }
  if (typeof value === 'object') { const text = ['buf', 'pem', 'passphrase'].map((name) => exact(value[name])).join(':'); return `o${text.length}:${text}`; }
  return typeof value === 'string' ? `s${value.length}:${value}` : String(value);
};
class Agent extends http.Agent {
  constructor(options) {
    super({ defaultPort: 443, protocol: 'https:', ...options });
  }
  // A connection serves only requests that trust the same servers.
  getName(options = {}) {
    const { key, pfx, servername } = options, own = (thing) => (thing ? numberOf(thing) : '');
    return [
      super.getName(options), exact(options.ca), exact(options.cert), options.clientCertEngine, options.ciphers,
      exact(key), ...(key ? [exact(options.passphrase)] : []), exact(pfx), ...(pfx ? [exact(options.passphrase)] : []),
      options.rejectUnauthorized, servername === options.host ? '' : servername, options.minVersion, options.maxVersion, options.secureProtocol,
      exact(options.crl), options.honorCipherOrder, options.ecdhCurve, typeof options.dhparam === 'string' ? options.dhparam : exact(options.dhparam), options.secureOptions, options.sessionIdContext,
      options.sigalgs && JSON.stringify(options.sigalgs), options.privateKeyIdentifier, options.privateKeyEngine,
      own(options.secureContext), own(options.checkServerIdentity), exact(options.ALPNProtocols), options.allowPartialTrustChain, options.minDHSize, own(options.pskCallback), exact(options.session), '',
    ].map((part) => part ?? '').join(':');
  }
  // As Node: (options), (port, options) or (port, host, options), each with a callback.
  createConnection(...args) {
    const callback = typeof args.at(-1) === 'function' ? args.pop() : undefined, [port, host] = args;
    const options = { ...args.find((arg) => arg !== null && typeof arg === 'object') };
    if (port === null || typeof port !== 'object') options.port = port;
    if (typeof host === 'string') options.host = host;
    return tls.connect(options);
  }
}
class Server extends tls.Server {
  constructor(options, listener) {
    if (typeof options === 'function') [options, listener] = [{}, options];
    if (options !== undefined && options !== null) check.object(options, 'options');
    options = { ...options };
    if (!options.ALPNProtocols && !options.ALPNCallback) options.ALPNProtocols = ['http/1.1'];
    super({ ...options, allowHalfOpen: true, noDelay: options.noDelay ?? true });
    storeHTTPOptions.call(this, options);
    if (listener) this.on('request', listener);
    this.on('secureConnection', _connectionListener);
    this.on('listening', setupConnectionsTracking);
    this.on('tlsClientError', (error, socket) => { if (!this.emit('clientError', error, socket)) socket.destroy(error); });
  }
  close(callback) { httpServerPreClose(this); return super.close(callback); }
}
equip(Server);
let globalAgent = new Agent({ keepAlive: true, scheduling: 'lifo', timeout: 5000 });
const request = (input, options, callback) => {
  if (typeof input === 'string' || input instanceof URL) {
    if (typeof options === 'function') [options, callback] = [undefined, options];
    return new http.ClientRequest(input, { ...options, _defaultAgent: globalAgent }, callback);
  }
  return new http.ClientRequest({ ...input, _defaultAgent: globalAgent }, options);
};
module.exports = {
  Agent: callable(Agent), Server: callable(Server), request, createServer: (options, listener) => new Server(options, listener),
  get(...args) { const sent = request(...args); sent.end(); return sent; },
  get globalAgent() { return globalAgent; },
  set globalAgent(agent) { globalAgent = agent; },
};
