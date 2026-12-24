// node:tls. TLS 1.3 from eider-tls, which checks certificates as `fetch` does.
const net = require('net');
const { http: host, callable, check, readDER } = globalThis.__bao_internal;

// ---- Certificates
const NAMES = { __proto__: null, 550403: 'CN', 550404: 'SN', 550405: 'serialNumber', 550406: 'C', 550407: 'L', 550408: 'ST', 550409: 'street', '55040a': 'O', '55040b': 'OU', '55040c': 'title', '55042a': 'GN', '2a864886f70d010901': 'emailAddress', '0992268993f22c640119': 'DC', '0992268993f22c640101': 'UID' };
const textOf = ({ tag, body }) => (tag === 0x1e ? Buffer.from(body).swap16().toString('utf16le') : Buffer.from(body).toString(tag === 0x0c ? 'utf8' : 'latin1'));
const nameOf = (body) => {
  const out = Object.create(null);
  for (const set of readDER(body)) for (const pair of readDER(set.body)) {
    const [id, value] = readDER(pair.body), hex = Buffer.from(id.body).toString('hex'), key = NAMES[hex] ?? hex, text = textOf(value);
    out[key] = key in out ? [out[key], text].flat() : text;
  }
  return out;
};
const timeOf = ({ tag, body }) => {
  let text = Buffer.from(body).toString('latin1');
  if (tag === 0x17) text = (text < '5' ? '20' : '19') + text;
  const [, y, mo, d, h, mi, s] = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?Z$/.exec(text) ?? [];
  if (!y) return '';
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][mo - 1]} ${String(+d).padStart(2)} ${h}:${mi}:${s ?? '00'} ${y} GMT`;
};
const ipText = (body) => {
  if (body.length === 4) return body.join('.');
  if (body.length !== 16) return '<invalid>';
  return new URL(`http://[${Array.from({ length: 8 }, (_, i) => (body[2 * i] * 256 + body[2 * i + 1]).toString(16)).join(':')}]/`).hostname.slice(1, -1);
};
// A name with a separator in it is quoted, so that it cannot pass for two.
const quoted = (text) => (/[^\x20-\x7e]|[,"'\\]/.test(text) ? JSON.stringify(text) : text);
const otherNames = (body) => readDER(readDER(body)[0].body).map(({ tag, body: value }) => {
  if (tag === 0x81) return `email:${quoted(Buffer.from(value).toString('latin1'))}`;
  if (tag === 0x82) return `DNS:${quoted(Buffer.from(value).toString('latin1'))}`;
  if (tag === 0x86) return `URI:${quoted(Buffer.from(value).toString('latin1'))}`;
  return tag === 0x87 ? `IP Address:${ipText(value)}` : undefined;
}).filter(Boolean).join(', ');
const pairs = (bytes) => bytes.toString('hex').toUpperCase().replace(/..(?!$)/g, '$&:');
const parseCertificate = (raw) => {
  const parts = readDER(readDER(readDER(raw)[0].body)[0].body);
  if (parts[0].tag === 0xa0) parts.shift();
  const [serial, , issuer, validity, subject, key, ...rest] = parts, [from, to] = readDER(validity.body);
  const extensions = rest.find(({ tag }) => tag === 0xa3), out = { subject: nameOf(subject.body), issuer: nameOf(issuer.body), ca: false };
  for (const { body } of extensions ? readDER(readDER(extensions.body)[0].body) : []) {
    const inner = readDER(body), id = Buffer.from(inner[0].body).toString('hex'), value = inner.at(-1).body;
    if (id === '551d11') out.subjectaltname = otherNames(value);
    if (id === '551d13') out.ca = readDER(readDER(value)[0].body)[0]?.tag === 1;
  }
  const { createHash } = require('crypto'), print = (name) => pairs(createHash(name).update(raw).digest());
  let number = Buffer.from(serial.body).toString('hex').toUpperCase().replace(/^(?:00)+(?=.)/, '');
  return Object.assign(out, { valid_from: timeOf(from), valid_to: timeOf(to), fingerprint: print('sha1'), fingerprint256: print('sha256'), fingerprint512: print('sha512'), serialNumber: number, pubkey: keyOf(key), raw });
};
// The key with its algorithm (SPKI), as programs that pin a key hash it.
const keyOf = ({ body }) => { const n = body.length, size = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]; return Buffer.concat([Buffer.from([0x30, ...size]), body]); };
const certificatesOf = (bytes) => {
  const out = [], all = Buffer.from(bytes);
  for (let at = 0; at + 4 <= all.length;) { const n = all.readUInt32BE(at); out.push(Buffer.from(all.subarray(at + 4, at + 4 + n))); at += 4 + n; }
  return out;
};

// Whether a certificate is for `name`, by the rules of Node: undefined if it is.
const matches = (host, pattern) => {
  if (!pattern) return false;
  const parts = pattern.toLowerCase().replace(/\.$/, '').split('.');
  if (parts.length !== host.length || parts.includes('') || /[^\x21-\x7e]/.test(pattern)) return false;
  for (let i = host.length - 1; i > 0; i--) if (host[i] !== parts[i]) return false;
  const star = parts[0].split('*');
  if (star.length === 1 || parts[0].includes('xn--')) return host[0] === parts[0];
  if (star.length > 2 || parts.length <= 2) return false;
  return star[0].length + star[1].length <= host[0].length && host[0].startsWith(star[0]) && host[0].endsWith(star[1]);
};
const checkServerIdentity = (name, certificate) => {
  const { subject, subjectaltname: names } = certificate, dns = [], ips = [];
  for (const [, kind, value] of names ? String(names).matchAll(/(?:^|, )([A-Za-z ]+):("(?:[^"\\]|\\.)*"|[^,]*)/gy) : []) {
    const text = value[0] === '"' ? JSON.parse(value) : value;
    if (kind === 'DNS') dns.push(text); else if (kind === 'IP Address') ips.push(net.isIPv6(text) ? new URL(`http://[${text}]/`).hostname.slice(1, -1) : text);
  }
  name = String(name).replace(/\.$/, '');
  let reason = 'Cert does not contain a DNS name', fine = false;
  if (net.isIP(name)) {
    fine = ips.includes(net.isIPv6(name) ? new URL(`http://[${name}]/`).hostname.slice(1, -1) : name);
    reason = `IP: ${name} is not in the cert's list: ${ips.join(', ')}`;
  } else if (dns.length || subject?.CN) {
    const parts = name.toLowerCase().split('.');
    fine = (dns.length ? dns : [subject.CN].flat()).some((pattern) => matches(parts, pattern));
    reason = dns.length ? `Host: ${name}. is not in the cert's altnames: ${names}` : `Host: ${name}. is not cert's CN: ${subject.CN}`;
  }
  if (fine) return undefined;
  return Object.assign(check.make(Error, 'ERR_TLS_CERT_ALTNAME_INVALID', `Hostname/IP does not match certificate's altnames: ${reason}`), { reason, host: name, cert: certificate });
};

const peerCertificate = (certificates, detailed) => {
  if (!certificates.length) return {};
  const all = certificates.map(parseCertificate);
  if (detailed) all.forEach((one, i) => { one.issuerCertificate = all[i + 1] ?? one; });
  return all[0];
};
// What a server's socket says of the client. A certificate that is not from an authority of `ca`
// ends the handshake, so the ones that get here are good.
const describe = (socket, certificates) => Object.assign(socket, {
  encrypted: true, authorized: certificates.length > 0, authorizationError: certificates.length ? null : 'UNABLE_TO_GET_ISSUER_CERT',
  getPeerCertificate: (detailed) => peerCertificate(certificates, detailed), getProtocol: () => 'TLSv1.3',
});
// The options, with those of `secureContext` for what they do not say themselves.
const merged = (options) => {
  const { secureContext } = options, own = Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined));
  return secureContext ? { ...secureContext.context, ...own } : own;
};
const notYet = (what) => { throw Object.assign(new Error(`tls: bao does not support ${what}`), { code: 'ERR_METHOD_NOT_IMPLEMENTED' }); };

class TLSSocket extends net.Socket {
  #certificates = [];
  constructor(socket, options = {}) {
    if (socket instanceof net.Socket) throw Object.assign(new Error('bao cannot start TLS on a socket that is open already'), { code: 'ERR_METHOD_NOT_IMPLEMENTED' });
    super(options ?? socket);
    this.encrypted = true;
    this.authorized = false;
    this.alpnProtocol = false;
  }
  _secure(options) {
    this.servername = options.servername ?? options.host ?? 'localhost';
    if (options.checkServerIdentity !== undefined) check.function(options.checkServerIdentity, 'options.checkServerIdentity');
    this._own = options.checkServerIdentity;
    this._checks = options.rejectUnauthorized !== false && process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0';
    return ['1', this.servername, host.trustText({ ...merged(options), rejectUnauthorized: this._checks })];
  }
  // The chain and the name have been verified by now, unless the program does not want that. Its
  // own check comes on top.
  _accepts(bytes) {
    this.#certificates = certificatesOf(bytes);
    if (!this._own || !this._checks) return true;
    let error;
    try { error = this._own(this.servername, this.getPeerCertificate(true)); } catch (thrown) { error = thrown ?? new Error('The certificate was refused'); }
    if (error === undefined || error === null || error === false) return true;
    this.authorizationError = error.code ?? error.message;
    this.destroy(error instanceof Error ? error : new Error(String(error)));
    return false;
  }
  _connected() {
    this.authorized = this._checks;
    this.emit('connect');
    this.emit('secureConnect');
  }
  getProtocol() { return 'TLSv1.3'; }
  getCipher() { return { name: 'TLS_AES_128_GCM_SHA256', standardName: 'TLS_AES_128_GCM_SHA256', version: 'TLSv1.3' }; }
  getPeerCertificate(detailed) { return peerCertificate(this.#certificates, detailed); }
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
  _tls(options) { return host.tlsText(merged(options)); }
  // The connection is announced before the handshake is over; what is written waits for it.
  _announce(socket) {
    socket.encrypted = true;
    socket.authorized = false;
    socket.on('bao:open', (bytes) => { describe(socket, certificatesOf(bytes)); this.emit('secureConnection', socket); });
    socket.on('error', (error) => this.emit('tlsClientError', error, socket));
  }
  // They would leave the old certificate in use.
  setSecureContext() { notYet('setSecureContext'); }
  addContext() { notYet('addContext'); }
}
module.exports = {
  Server: callable(Server), createServer: (options, listener) => new Server(options, listener),
  TLSSocket: callable(TLSSocket), connect, createSecureContext: (options = {}) => { host.refuseTls(options); return { context: { ...options } }; }, _describe: describe, _merged: merged, checkServerIdentity, rootCertificates: [],
  DEFAULT_MIN_VERSION: 'TLSv1.3', DEFAULT_MAX_VERSION: 'TLSv1.3', getCiphers: () => ['tls_aes_128_gcm_sha256', 'tls_aes_256_gcm_sha384', 'tls_chacha20_poly1305_sha256'],
};
