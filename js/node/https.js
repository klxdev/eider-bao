// node:https: node:http over TLS.
const http = require('http');
const tls = require('tls');
const { http: host, callable } = globalThis.__bao_internal;

const checkers = new WeakMap(); // their own checks of certificates, and their contexts, numbered
let lastChecker = 0;
class Agent extends http.Agent {
  constructor(options) {
    super(options);
    this.defaultPort = 443;
    this.protocol = 'https:';
  }
  // A connection serves only requests that trust the same servers.
  getName(options = {}) {
    if (options.secureContext && !checkers.has(options.secureContext)) checkers.set(options.secureContext, ++lastChecker);
    if (options.checkServerIdentity && !checkers.has(options.checkServerIdentity)) checkers.set(options.checkServerIdentity, ++lastChecker);
    const trust = [checkers.get(options.secureContext) ?? '', checkers.get(options.checkServerIdentity) ?? '', options.rejectUnauthorized ?? '', options.ca ?? '', options.cert ?? '', options.key ?? ''].flat();
    return `${super.getName(options)}:${options.servername ?? ''}:${trust.map((part) => JSON.stringify(String(part))).join(':')}`;
  }
  createConnection(options, callback) { return tls.connect(options, callback); }
}
class Server extends http.Server {
  _tls(options) {
    return host.tlsText(tls._merged(options));
  }
}
const globalAgent = new Agent({ keepAlive: true, timeout: 5000 });
const request = (input, options, callback) => {
  if (typeof input === 'string' || input instanceof URL) {
    if (typeof options === 'function') [options, callback] = [undefined, options];
    return new http.ClientRequest(input, { _agent: globalAgent, ...options }, callback);
  }
  return new http.ClientRequest({ _agent: globalAgent, ...input }, options, callback);
};
module.exports = {
  Agent: callable(Agent), Server: callable(Server), globalAgent, request, createServer: (options, listener) => new Server(options, listener),
  get(...args) { const sent = request(...args); sent.end(); return sent; },
};
