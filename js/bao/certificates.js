// X.509 certificates, for node:crypto and node:tls.
const { check, readDER, der } = globalThis.__bao_internal;
const NAMES = { __proto__: null, 550403: 'CN', 550404: 'SN', 550405: 'serialNumber', 550406: 'C', 550407: 'L', 550408: 'ST', 550409: 'street', '55040a': 'O', '55040b': 'OU', '55040c': 'title', '55042a': 'GN', '2a864886f70d010901': 'emailAddress', '0992268993f22c640119': 'DC', '0992268993f22c640101': 'UID' };
const hexOf = (bytes) => Buffer.from(bytes).toString('hex');
// The kinds of text that a name can have. Anything else is not a name.
const textOf = ({ tag, body }) => (tag === 0x1e ? Buffer.from(body).swap16().toString('utf16le') : tag === 0x0c ? Buffer.from(body).toString() : [0x12, 0x13, 0x14, 0x16, 0x1a].includes(tag) ? Buffer.from(body).toString('latin1') : undefined);
const namePairs = (body) => readDER(body).flatMap((set) => readDER(set.body).map((pair) => {
  const [id, value] = readDER(pair.body);
  return [NAMES[hexOf(id.body)] ?? dotted(id.body), textOf(value)];
})).filter(([, text]) => text !== undefined);
const nameOf = (body) => {
  const out = Object.create(null);
  for (const [key, text] of namePairs(body)) out[key] = key in out ? [out[key], text].flat() : text;
  return out;
};
const nameLines = (body) => namePairs(body).map(([key, text]) => `${key}=${text.replace(/[\0-\x1f\x7f]/g, (c) => `\\${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`).replace(/[,+"\\<>;]/g, '\\$&')}`).join('\n');
const dotted = (body) => {
  const out = [];
  let n = 0;
  for (const byte of body) { n = n * 128 + (byte & 127); if (byte < 128) { out.push(n); n = 0; } }
  const first = Math.min(Math.floor(out[0] / 40), 2);
  return [first, out[0] - first * 40, ...out.slice(1)].join('.');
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
const ALGORITHMS = { __proto__: null, '1.2.840.113549.1.1.5': ['sha1WithRSAEncryption', 'sha1'], '1.2.840.113549.1.1.11': ['sha256WithRSAEncryption', 'sha256'], '1.2.840.113549.1.1.12': ['sha384WithRSAEncryption', 'sha384'], '1.2.840.113549.1.1.13': ['sha512WithRSAEncryption', 'sha512'],
  '1.2.840.10045.4.1': ['ecdsa-with-SHA1', 'sha1'], '1.2.840.10045.4.3.2': ['ecdsa-with-SHA256', 'sha256'], '1.2.840.10045.4.3.3': ['ecdsa-with-SHA384', 'sha384'], '1.2.840.10045.4.3.4': ['ecdsa-with-SHA512', 'sha512'], '1.3.101.112': ['ED25519', null], '1.2.840.113549.1.1.10': ['rsassaPss'] };
const ACCESS = { __proto__: null, '2b06010505073001': 'OCSP', '2b06010505073002': 'CA Issuers' };

// The parts of a certificate, which are read once.
const partsOf = (raw) => {
  const [tbs, algorithm, signature] = readDER(readDER(raw)[0].body), parts = readDER(tbs.body);
  if (parts[0].tag === 0xa0) parts.shift();
  const [serial, , issuer, validity, subject, key, ...rest] = parts, [from, to] = readDER(validity.body);
  const list = rest.find(({ tag }) => tag === 0xa3), extensions = {};
  for (const { body } of list ? readDER(readDER(list.body)[0].body) : []) { const inner = readDER(body); extensions[hexOf(inner[0].body)] = inner.at(-1).body; }
  return { tbs: der(tbs.tag, tbs.body), algorithm: dotted(readDER(algorithm.body)[0].body), signature: signature.body.subarray(1), serial: serial.body, issuer: issuer.body, subject: subject.body, from, to, key: Buffer.from(der(key.tag, key.body)), extensions };
};
const isAuthority = ({ extensions }) => (extensions['551d13'] ? readDER(readDER(extensions['551d13'])[0].body)[0]?.tag === 1 : false);
const accessOf = ({ extensions }) => {
  const value = extensions['2b06010505070101'];
  return value && readDER(readDER(value)[0].body).map(({ body }) => {
    const [method, place] = readDER(body);
    return [`${ACCESS[hexOf(method.body)] ?? dotted(method.body)} - ${place.tag === 0x86 ? 'URI' : place.tag === 0x82 ? 'DNS' : 'othername'}`, Buffer.from(place.body).toString('latin1')];
  });
};
const usesOf = ({ extensions }) => (extensions['551d25'] ? readDER(readDER(extensions['551d25'])[0].body).map(({ body }) => dotted(body)) : undefined);

const whole = ({ tag, body }) => Buffer.from(der(tag, body));
const rawName = (name) => ({
  rdns: readDER(name.body).map((set) => {
    const pairs = readDER(set.body).map((pair) => { const [id, value] = readDER(pair.body); return { oid: dotted(id.body), value: textOf(value) ?? Buffer.from(value.body).toString('latin1') }; });
    if (!pairs.length) throw new Error('an empty name');
    return pairs;
  }),
  raw: whole(name),
});
class X509Certificate {
  #raw; #parts; #key; #issuer; #shown;
  constructor(input, issuer) {
    if (typeof input !== 'string' && !ArrayBuffer.isView(input)) throw check.invalidType('buffer', ['string', 'Buffer', 'TypedArray', 'DataView'], input);
    let bytes = typeof input === 'string' ? Buffer.from(input) : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    if (bytes[0] !== 0x30) {
      const pem = /-----BEGIN (?:X509 |TRUSTED )?CERTIFICATE-----([^]*?)-----END/.exec(bytes.toString('latin1'));
      if (!pem) throw Object.assign(new Error('error:0480006C:PEM routines::no start line'), { code: 'ERR_OSSL_PEM_NO_START_LINE', library: 'PEM routines', reason: 'no start line' });
      bytes = Buffer.from(pem[1], 'base64');
    }
    try { this.#parts = partsOf(bytes); } catch { throw Object.assign(new Error('error:0688010A:asn1 encoding routines::nested asn1 error'), { code: 'ERR_OSSL_ASN1_NESTED_ASN1_ERROR' }); }
    // Without what may follow it
    const [{ tag, body }] = readDER(bytes);
    this.#raw = Buffer.from(der(tag, body));
    this.#issuer = issuer;
  }
  static parts(one) { return one.#parts; }
  static is(value) { return value !== null && typeof value === 'object' && #raw in value; }
  static chain(one) { const out = []; for (; one; one = one.#issuer) out.push(one.#raw); return out; }
  get raw() { return this.#shown ??= Buffer.from(this.#raw); }
  // What is in it, as it is: new objects each time
  #pieces() {
    if (!isCertificate(this)) throw check.make(TypeError, 'ERR_INVALID_THIS', 'Value of "this" must be of type X509Certificate');
    const [tbs, algorithm, signature] = readDER(readDER(this.#raw)[0].body), parts = readDER(tbs.body);
    return { tbs, algorithm, signature, version: parts[0].tag === 0xa0 ? readDER(parts.shift().body)[0].body : undefined, parts };
  }
  static #read(one, make) {
    if (!isCertificate(one)) throw check.make(TypeError, 'ERR_INVALID_THIS', 'Value of "this" must be of type X509Certificate');
    try { return make(one.#pieces()); } catch { throw check.make(Error, 'ERR_CRYPTO_INVALID_X509_CERTIFICATE', 'Invalid X.509 certificate'); }
  }
  get version() { return X509Certificate.#read(this, ({ version }) => { if (version && (version.length !== 1 || version[0] > 2)) throw 0; return (version?.[0] ?? 0) + 1; }); }
  get subjectName() { return X509Certificate.#read(this, ({ parts }) => rawName(parts[4])); }
  get issuerName() { return X509Certificate.#read(this, ({ parts }) => rawName(parts[2])); }
  get extensions() {
    return X509Certificate.#read(this, ({ parts }) => {
      const list = parts.find(({ tag }) => tag === 0xa3);
      return (list ? readDER(readDER(list.body)[0].body) : []).map(({ body }) => { const inner = readDER(body); return { oid: dotted(inner[0].body), critical: inner[1].tag === 1 && inner[1].body[0] !== 0, value: Buffer.from(inner.at(-1).body) }; });
    });
  }
  get tbs() { return X509Certificate.#read(this, ({ tbs }) => whole(tbs)); }
  get signature() {
    return X509Certificate.#read(this, ({ algorithm, signature }) => { const [id, parameters] = readDER(algorithm.body); return { algorithm: { oid: dotted(id.body), parameters: parameters && whole(parameters) }, value: Buffer.from(signature.body.subarray(1)) }; });
  }
  get subject() { return nameLines(this.#parts.subject) || undefined; }
  get issuer() { return nameLines(this.#parts.issuer) || undefined; }
  get issuerCertificate() { return this.#issuer; }
  get subjectAltName() { const value = this.#parts.extensions['551d11']; return value && otherNames(value); }
  get infoAccess() { return accessOf(this.#parts)?.map(([kind, place]) => `${kind}:${quoted(place)}`).join('\n'); }
  get validFrom() { return timeOf(this.#parts.from); }
  get validTo() { return timeOf(this.#parts.to); }
  get validFromDate() { return new Date(this.validFrom); }
  get validToDate() { return new Date(this.validTo); }
  get serialNumber() { return hexOf(this.#parts.serial).toUpperCase().replace(/^(?:00)+(?=.)/, ''); }
  get signatureAlgorithm() { return ALGORITHMS[this.#parts.algorithm]?.[0]; }
  get signatureAlgorithmOid() { return this.#parts.algorithm; }
  get keyUsage() { return usesOf(this.#parts); }
  get extKeyUsage() { return usesOf(this.#parts); }
  get ca() { return isAuthority(this.#parts); }
  #print(name) { return pairs(require('crypto').createHash(name).update(this.#raw).digest()); }
  get fingerprint() { return this.#print('sha1'); }
  get fingerprint256() { return this.#print('sha256'); }
  get fingerprint512() { return this.#print('sha512'); }
  get publicKey() { return this.#key ??= require('crypto').createPublicKey({ key: this.#parts.key, format: 'der', type: 'spki' }); }
  toString() { return `-----BEGIN CERTIFICATE-----\n${this.#raw.toString('base64').replace(/.{1,64}/g, '$&\n')}-----END CERTIFICATE-----\n`; }
  toJSON() { return own.toString.value.call(this); }
  toLegacyObject() { return legacy(this); }
  // The name in the certificate that `name` matches.
  checkHost(name, options = {}) {
    text(name, 'name');
    const { subject, wildcards } = checkOptions(options), { dns } = altNames(this.subjectAltName), host = name.toLowerCase().replace(/\.$/, '').split('.');
    const common = subject === 'always' || (subject === 'default' && !dns.length) ? [nameOf(this.#parts.subject).CN ?? []].flat() : [];
    return [...dns, ...common].find((pattern) => (wildcards || !pattern.includes('*')) && matches(host, pattern));
  }
  checkEmail(address, options = {}) {
    text(address, 'email');
    const { subject } = checkOptions(options), { email } = altNames(this.subjectAltName), same = (one) => { const at = one.lastIndexOf('@'), end = address.lastIndexOf('@'); return one.slice(0, at) === address.slice(0, end) && one.slice(at).toLowerCase() === address.slice(end).toLowerCase(); };
    const own = subject === 'always' || (subject === 'default' && !email.length) ? [nameOf(this.#parts.subject).emailAddress ?? []].flat() : [];
    return [...email, ...own].find(same) && address;
  }
  checkIP(ip) {
    text(ip, 'ip');
    if (!isIP(ip) || ip.includes('%')) throw check.invalidValue('ip', ip);
    return altNames(this.subjectAltName).ips.includes(plainIP(ip)) ? ip : undefined;
  }
  // By the names, the identifiers of the key, and what the other's key may be used for.
  checkIssued(other) {
    if (!(other instanceof X509Certificate)) throw check.invalidType('otherCert', 'X509Certificate', other);
    const mine = this.#parts, { subject, extensions } = other.#parts, id = mine.extensions['551d23'], uses = extensions['551d0f'];
    if (Buffer.compare(Buffer.from(mine.issuer), Buffer.from(subject))) return false;
    const wanted = id && readDER(readDER(id)[0].body).find(({ tag }) => tag === 0x80)?.body, has = extensions['551d0e'] && readDER(extensions['551d0e'])[0].body;
    if (wanted && has && hexOf(wanted) !== hexOf(has)) return false;
    return !uses || (readDER(uses)[0].body[1] & 4) !== 0;
  }
  checkPrivateKey(key) {
    const { createPublicKey } = require('crypto'), { isKey, parts, same } = globalThis.__bao_internal.keyObjects;
    if (!isKey(key)) throw check.invalidType('pkey', 'KeyObject', key);
    if (parts(key).type !== 'private') throw check.invalidValue('pkey', key);
    return same(createPublicKey(key), own.publicKey.get.call(this));
  }
  verify(key) {
    const { verify } = require('crypto'), { isKey, parts, kind: kindOf } = globalThis.__bao_internal.keyObjects;
    if (!isKey(key)) throw check.invalidType('pkey', 'KeyObject', key);
    if (parts(key).type !== 'public') throw check.invalidValue('pkey', key);
    const [name, digest] = ALGORITHMS[this.#parts.algorithm] ?? [];
    if (digest === undefined) throw Object.assign(new Error(`bao cannot check signatures of the kind ${name ?? this.#parts.algorithm} yet`), { code: 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM' });
    const kind = digest === null ? 'ed25519' : name.startsWith('ecdsa') ? 'ec' : 'rsa';
    return kindOf(key) === kind && verify(digest, this.#parts.tbs, key, this.#parts.signature);
  }
  [Symbol.for('nodejs.util.inspect.custom')](depth, options) {
    if (depth < 0) return this;
    const shown = Object.fromEntries(['subject', 'subjectAltName', 'infoAccess', 'validFrom', 'validTo', 'fingerprint', 'fingerprint256', 'fingerprint512', 'keyUsage', 'serialNumber'].map((name) => [name, own[name].get.call(this)]));
    return `X509Certificate ${require('util').inspect(shown, options)}`;
  }
}
const own = Object.getOwnPropertyDescriptors(X509Certificate.prototype); // also when a program changes them
const partsIn = X509Certificate.parts, isCertificate = X509Certificate.is, rawChain = X509Certificate.chain;
for (const name of ['parts', 'is', 'chain']) Reflect.deleteProperty(X509Certificate, name);
const text = (value, name) => { check.string(value, name); if (value.includes('\0')) throw check.invalidValue(name, value); };
const checkOptions = (options) => {
  check.object(options, 'options');
  const { subject = 'default', wildcards = true, partialWildcards = true, multiLabelWildcards = false, singleLabelSubdomains = false } = options;
  check.string(subject, 'options.subject');
  check.oneOf(subject, 'options.subject', ['default', 'always', 'never']);
  for (const [name, value] of Object.entries({ wildcards, partialWildcards, multiLabelWildcards, singleLabelSubdomains })) check.boolean(value, `options.${name}`);
  return { subject, wildcards };
};

// What `getPeerCertificate` answers.
const legacy = (one) => {
  const parts = partsIn(one), { subjectAltName, ca } = one, out = { subject: nameOf(parts.subject), issuer: nameOf(parts.issuer) };
  if (subjectAltName !== undefined) out.subjectaltname = subjectAltName;
  const access = accessOf(parts), uses = one.keyUsage;
  if (access) { out.infoAccess = Object.create(null); for (const [kind, place] of access) (out.infoAccess[kind] ??= []).push(place); }
  out.ca = ca;
  try {
    const key = one.publicKey, { n, e, x, y } = key.export({ format: 'jwk' });
    if (n) {
      const { modulusLength, publicExponent } = key.asymmetricKeyDetails;
      Object.assign(out, { modulus: hexOf(Buffer.from(n, 'base64url')).toUpperCase(), bits: modulusLength, exponent: `0x${publicExponent.toString(16)}` });
    } else if (y) {
      const curve = key.asymmetricKeyDetails.namedCurve, [bits, nist] = { prime256v1: [256, 'P-256'], secp384r1: [384, 'P-384'], secp521r1: [521, 'P-521'] }[curve] ?? [256];
      Object.assign(out, { bits, pubkey: Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]), asn1Curve: curve, ...(nist && { nistCurve: nist }) });
    }
  } catch { /* a kind of key that bao does not know */ }
  out.pubkey ??= parts.key;
  Object.assign(out, { valid_from: one.validFrom, valid_to: one.validTo, fingerprint: one.fingerprint, fingerprint256: one.fingerprint256, fingerprint512: one.fingerprint512 });
  if (uses) out.ext_key_usage = uses;
  return Object.assign(out, { serialNumber: one.serialNumber, raw: one.raw });
};

// What the core tells of the other end (`greeting` in core/sockets.ei).
const readGreeting = (bytes) => {
  const all = Buffer.from(bytes), first = all[0] ?? 0, second = all[1 + first] ?? 0, chain = [];
  let after = 2 + first + second;
  for (let i = 0; i < 3; i++) after += 1 + (all[after] ?? 0); // the addresses and the socket
  for (let at = after; at + 4 <= all.length;) { const n = all.readUInt32BE(at); chain.push(Buffer.from(all.subarray(at + 4, at + 4 + n))); at += 4 + n; }
  return { alpn: all.toString('latin1', 1, 1 + first), note: all.toString('utf8', 2 + first, 2 + first + second), chain };
};
// The first, with the ones that vouch for it behind it.
const chained = (chain) => chain.reduceRight((issuer, raw) => new X509Certificate(raw, issuer), undefined);

// ---- Names
const isIP = (name) => require('net').isIP(name);
const plainIP = (ip) => (isIP(ip) === 6 ? new URL(`http://[${ip}]/`).hostname.slice(1, -1) : ip);
const altNames = (names) => {
  const dns = [], ips = [], email = [];
  for (const [, kind, value] of names ? String(names).matchAll(/(?:^|, )([A-Za-z ]+):("(?:[^"\\]|\\.)*"|[^,]*)/gy) : []) {
    const one = value[0] === '"' ? JSON.parse(value) : value;
    if (kind === 'DNS') dns.push(one); else if (kind === 'email') email.push(one); else if (kind === 'IP Address') ips.push(plainIP(one));
  }
  return { dns, ips, email };
};
// Whether a host, as the parts of its name, is what a pattern means.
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
// Whether a certificate is for `name`, by the rules of Node: undefined if it is.
const checkServerIdentity = (name, certificate) => {
  const { subject, subjectaltname: names } = certificate, { dns, ips } = altNames(names);
  const ascii = require('url').domainToASCII(String(name)).replace(/\.$/, '');
  name = String(name).replace(/\.$/, '');
  const wrong = (reason) => Object.assign(check.make(Error, 'ERR_TLS_CERT_ALTNAME_INVALID', `Hostname/IP does not match certificate's altnames: ${reason}`), { reason, host: name, cert: certificate });
  if (!isIP(name) && /[\0\t\n\r #%/:<>?@[\]\\^|]/.test(name)) return wrong('Host contains a forbidden host code point');
  if (!isIP(name) && isIP(ascii)) return wrong('Host is a non-canonical IP address');
  let reason = 'Cert does not contain a DNS name', fine = false;
  if (isIP(name)) {
    fine = ips.includes(plainIP(name));
    reason = `IP: ${name} is not in the cert's list: ${ips.join(', ')}`;
  } else if (dns.length || subject?.CN) {
    const parts = ascii.toLowerCase().split('.');
    fine = (dns.length ? dns : [subject.CN].flat()).some((pattern) => matches(parts, pattern));
    reason = dns.length ? `Host: ${name}. is not in the cert's altnames: ${names}` : `Host: ${name}. is not cert's CN: ${subject.CN}`;
  }
  return fine ? undefined : wrong(reason);
};

module.exports = { X509Certificate, isCertificate, rawChain, readGreeting, chained, checkServerIdentity };
