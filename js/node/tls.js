// node:tls, over AWS-LC's libssl (host/tls.cpp). A connection there takes the bytes that came and
// answers those to send; here is what brings them: a socket's own connection, or any stream.
const net = require('net');
const { Duplex } = require('stream');
const { X509Certificate, chained, checkServerIdentity } = require('bao:certificates');
const { http: host, callable, check } = globalThis.__bao_internal;
const { __bao_tls_problem: problem, __bao_tls_context: newContext, __bao_tls_configure: configure, __bao_tls_of: ofContext, __bao_tls_open: open, __bao_tls_set: set, __bao_tls_get: get, __bao_tls_step: step, __bao_tls_close: close } = globalThis;

// The lists of host/tls.cpp: parts of a context and of a connection, what is known of one, and what happens.
const CONTEXT = { ca: 1, system: 2, cert: 3, key: 4, ciphers: 5, suites: 6, groups: 7, sigalgs: 8, crl: 9, sessionContext: 10, timeout: 11, ticketKeys: 12, options: 13, partialChain: 14, compression: 15, least: 16, most: 17 };
const OF = { cert: 0, issuer: 1, ticketKeys: 2, least: 3, most: 4, ciphers: 5 };
const PART = { name: 1, protocols: 2, session: 3, verify: 4, askStatus: 5, logKeys: 6, tellSessions: 7, psk: 8, hint: 9, fragment: 10, context: 11, keyCert: 12, status: 13, found: 14, answered: 15, most: 16, newest: 17 };
const FACT = { protocol: 1, cipher: 2, name: 3, chosen: 4, chain: 5, verified: 6, session: 7, ticket: 8, reused: 9, finished: 10, peerFinished: 11, ephemeral: 12, own: 13, material: 14 };
const EVENT = { keylog: 1, session: 2, status: 3, done: 4, hello: 5 };
const RECEIVE = 0, SAY = 1, END = 2;

const VERSIONS = ['TLSv1', 'TLSv1.1', 'TLSv1.2', 'TLSv1.3'], NUMBERS = { __proto__: null, TLSv1: 0x301, 'TLSv1.1': 0x302, 'TLSv1.2': 0x303, 'TLSv1.3': 0x304 };
const opensslError = (number, library, reason, code) => Object.assign(new Error(`error:${number}:${library}::${reason}`), { code, library, reason });
// The errors of the library by the names and numbers that OpenSSL has for them. Those of alerts are the same.
const LIBRARIES = { __proto__: null, 4: [4, 'rsa routines', 'RSA'], 6: [6, 'digital envelope routines', 'EVP'], 9: [9, 'PEM routines', 'PEM'], 11: [11, 'x509 certificate routines', 'X509'], 12: [13, 'asn1 encoding routines', 'ASN1'], 15: [16, 'elliptic curve routines', 'EC'] };
const REASONS = {
  __proto__: null, NO_SHARED_CIPHER: 193, NO_CERTIFICATE_SET: [118, 'no suitable signature algorithm'], WRONG_VERSION_NUMBER: 267, UNSUPPORTED_PROTOCOL: 258, NO_CIPHER_MATCH: 185, NO_CIPHERS_AVAILABLE: 181, HTTP_REQUEST: 156, HTTPS_PROXY_REQUEST: 155,
  NO_SUPPORTED_VERSIONS_ENABLED: [191, 'no protocols available'], PEER_DID_NOT_RETURN_A_CERTIFICATE: 199, DECRYPTION_FAILED_OR_BAD_RECORD_MAC: 281, NO_APPLICATION_PROTOCOL: 235, UNEXPECTED_MESSAGE: 244, UNCOMPRESSED_CERT_TOO_LARGE: [152, 'excessive message size'], UNEXPECTED_RECORD: 245,
  NO_COMMON_SIGNATURE_ALGORITHMS: [376, 'no shared signature algorithms'], TLSV1_ALERT_CERTIFICATE_REQUIRED: [1116, 'tlsv13 alert certificate required'], TLSV1_CERTIFICATE_REQUIRED: [1116, 'tlsv13 alert certificate required'], NO_SHARED_GROUP: [101, 'no suitable key share'], KEY_VALUES_MISMATCH: 116, NO_START_LINE: 108, BAD_DECRYPT: 100, ENCRYPTED_LENGTH_TOO_LONG: [198, 'packet length too long'], NO_RENEGOTIATION: 339,
};
const errorFrom = (text) => {
  let [library, name, number] = text.split('\0');
  if (!name) return Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
  const found = LIBRARIES[library];
  if (!found && name === 'BAD_DECRYPT') name = 'DECRYPTION_FAILED_OR_BAD_RECORD_MAC';
  const known = REASONS[name];
  const reason = Array.isArray(known) ? known[1] : name.toLowerCase().replaceAll('_', ' '), value = number >= 1000 ? Number(number) : (Array.isArray(known) ? known[0] : known) ?? Number(number);
  const code = `${found ? `ERR_OSSL_${found[2]}` : 'ERR_SSL'}_${reason.toUpperCase().replaceAll(' ', '_')}`;
  return opensslError(((found?.[0] ?? 20) * 2 ** 23 + value).toString(16).toUpperCase().padStart(8, '0'), found?.[1] ?? 'SSL routines', reason, code);
};
const must = (answer) => { if (answer < 0) throw errorFrom(problem()); return answer; };
// What is wrong with a certificate, by its number.
const REFUSALS = [, , 'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_CRL', 'UNABLE_TO_DECRYPT_CERT_SIGNATURE', 'UNABLE_TO_DECRYPT_CRL_SIGNATURE', 'UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY', 'CERT_SIGNATURE_FAILURE', 'CRL_SIGNATURE_FAILURE', 'CERT_NOT_YET_VALID', 'CERT_HAS_EXPIRED', 'CRL_NOT_YET_VALID', 'CRL_HAS_EXPIRED',
  'ERROR_IN_CERT_NOT_BEFORE_FIELD', 'ERROR_IN_CERT_NOT_AFTER_FIELD', 'ERROR_IN_CRL_LAST_UPDATE_FIELD', 'ERROR_IN_CRL_NEXT_UPDATE_FIELD', 'OUT_OF_MEM', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'CERT_CHAIN_TOO_LONG', 'CERT_REVOKED', 'INVALID_CA', 'PATH_LENGTH_EXCEEDED', 'INVALID_PURPOSE', 'CERT_UNTRUSTED', 'CERT_REJECTED'];

// The names of OpenSSL's older ciphers and groups of them: what a program may ask for, though TLS 1.3 uses none.
const OLD_CIPHERS = new Set(['ECDHE-RSA', 'ECDHE-ECDSA', 'DHE-RSA', ''].flatMap((kind) => ['AES128-GCM-SHA256', 'AES256-GCM-SHA384', 'AES128-SHA256', kind.startsWith('ECDHE') ? 'AES256-SHA384' : 'AES256-SHA256', 'AES128-SHA', 'AES256-SHA', ...(kind ? ['CHACHA20-POLY1305'] : [])].map((name) => (kind ? `${kind}-${name}` : name)))
  .concat(['PSK', 'DHE-PSK', 'RSA-PSK', 'ECDHE-PSK'].flatMap((kind) => ['AES128-CBC-SHA', 'AES256-CBC-SHA', 'AES128-CBC-SHA256', 'AES256-CBC-SHA384', 'AES128-GCM-SHA256', 'AES256-GCM-SHA384', 'CHACHA20-POLY1305'].map((name) => `${kind}-${name}`))));
const CIPHER_GROUPS = /^(?:AECDH-NULL-SHA|[ae]?NULL|ALL|COMPLEMENTOFALL|DEFAULT|COMPLEMENTOFDEFAULT|HIGH|MEDIUM|LOW|[ak]?(?:RSA|ECDSA|PSK|DHE?|EDH|ECDHE?|EECDH|kEDH|kEECDH|DHEPSK|ECDHEPSK|RSAPSK)|AES(?:128|256)?|AESGCM|AESCCM|CHACHA20|SHA1?|SHA256|SHA384|TLSv1(?:\.[012])?|SSLv3|SUITEB\w+)$/;
const NEW_CIPHERS = ['TLS_AES_256_GCM_SHA384', 'TLS_CHACHA20_POLY1305_SHA256', 'TLS_AES_128_GCM_SHA256', 'TLS_AES_128_CCM_SHA256', 'TLS_AES_128_CCM_8_SHA256'];
// The ciphers for TLS 1.3 and those for older versions, in what a program asks for. Some that OpenSSL
// has are not in AWS-LC (those with finite fields, for one): a list of only such ones leaves TLS 1.3.
const splitCiphers = (ciphers) => {
  const all = (ciphers || module.exports.DEFAULT_CIPHERS).split(':').filter(Boolean), suites = all.filter((one) => /^!?TLS_/.test(one)), old = all.filter((one) => !/^!?TLS_/.test(one));
  if (!all.length) throw check.invalidValue('options.ciphers', all);
  const none = () => opensslError('0A0000B9', 'SSL routines', 'no cipher match', 'ERR_SSL_NO_CIPHER_MATCH');
  if (suites.length && !suites.some((one) => NEW_CIPHERS.includes(one.trim()))) throw none();
  const plain = old.map((one) => one.replace(/@SECLEVEL=\d$/, '')).filter(Boolean), names = plain.flatMap((one) => one.split(/[ ,;]+/)).filter((one) => one && !/^[!@-]/.test(one));
  if (old.length && !names.some((one) => one.replace(/^\+/, '').split('+').every((part) => OLD_CIPHERS.has(part) || CIPHER_GROUPS.test(part)))) throw none();
  // The library knows the word HIGH only where it stands first. All that it has is of that kind.
  return { suites: suites.map((one) => one.trim()).filter((one) => OWN_SUITES.includes(one)), old: plain.map((one) => one.replace(/(?<![\w-])HIGH(?![\w-])/g, 'ALL')) };
};
const OWN_SUITES = NEW_CIPHERS.slice(0, 3);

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
};
const pem = (one) => (typeof one === 'string' ? one : (ArrayBuffer.isView(one) ? Buffer.from(one.buffer, one.byteOffset, one.byteLength) : Buffer.from(one)).toString('latin1'));
// The key without the encryption that it may have.
const openKey = (key, passphrase) => {
  const { createPrivateKey } = require('crypto');
  return [key].flat().map((one) => {
    const secret = one?.passphrase ?? passphrase, text = one?.pem ?? one;
    if (!/ENCRYPTED/.test(pem(text))) return text;
    if (secret === undefined || secret === null) throw opensslError('1C800064', 'Provider routines', 'bad decrypt', 'ERR_OSSL_BAD_DECRYPT');
    return createPrivateKey({ key: text, passphrase: secret }).export({ type: 'pkcs8', format: 'pem' });
  });
};
// A context's keys and certificates, with what is in `pfx`.
const pfxParts = (options) => {
  if (options.pfx === undefined || options.pfx === null) return [];
  const { parsePKCS12 } = require('crypto');
  return [options.pfx].flat().map((one) => {
    const passphrase = one?.passphrase ?? options.passphrase ?? undefined;
    let bundle = one?.buf ?? one, found;
    if (typeof bundle === 'string') bundle = Buffer.from(bundle);
    try { found = parsePKCS12(bundle, passphrase === undefined ? {} : { passphrase }); } catch (error) {
      if (error.code === 'ERR_OSSL_PKCS12_MAC_VERIFY_FAILURE') throw new Error('mac verify failure');
      throw error.code === 'ERR_CRYPTO_OPERATION_FAILED' ? new Error('not enough data') : error;
    }
    if (!found.privateKey) throw new Error('Unable to load private key from PFX data');
    if (!found.certificate) throw new Error('Unable to load PFX certificate');
    const others = found.additionalCertificates.map(String);
    return { key: found.privateKey.export({ type: 'pkcs8', format: 'pem' }), cert: [found.certificate, ...others].join(''), ca: others.join('') };
  });
};
// Whom to trust when a program names nobody. The library keeps them, as there are many.
let systemText, told;
const systemAuthorities = () => (systemText ??= host.systemAuthorities());
const trustSystem = (id) => {
  const text = host.getAuthorities() || systemAuthorities(), again = text === told;
  told = text;
  configure(id, CONTEXT.system, again ? '' : text || '\n');
};
const forgotten = new FinalizationRegistry((id) => close(id));
// What OpenSSL's own object is in Node.
class NativeContext {
  #id; #trusts = true; #options;
  constructor(least, most) {
    this.#id = must(newContext(least, most));
    forgotten.register(this, this.#id, this);
  }
  static id(context) { return context.#id; }
  static is(value) { return typeof value === 'object' && value !== null && #id in value; }
  static options(context, options) { return options ? (context.#options = options) : context.#options; }
  // One more authority, besides those of `ca` or the system's.
  addCACert(cert) {
    if (typeof cert !== 'string' && !ArrayBuffer.isView(cert)) throw check.invalidType('cert', PEM, cert);
    configure(this.#id, CONTEXT.ca, pem(cert));
  }
  setOptions(options) {
    if (!NativeContext.is(this)) throw new TypeError('Illegal invocation');
    if (typeof options === 'number') configure(this.#id, CONTEXT.options, options % 2 ** 32);
  }
  getTicketKeys() { return Buffer.from(ofContext(this.#id, OF.ticketKeys)); }
  setTicketKeys(keys) { must(configure(this.#id, CONTEXT.ticketKeys, keys)); }
  getCertificate() { const bytes = ofContext(this.#id, OF.cert); return bytes ? Buffer.from(bytes) : null; }
  getIssuer() { const bytes = ofContext(this.#id, OF.issuer); return bytes ? Buffer.from(bytes) : null; }
  getMinProto() { return ofContext(this.#id, OF.least); }
  getMaxProto() { return ofContext(this.#id, OF.most); }
  get _external() { if (!NativeContext.is(this)) throw new TypeError('Illegal invocation'); return {}; }
  close() { if (this.#id) { forgotten.unregister(this); close(this.#id); this.#id = 0; } }
}
const contextId = NativeContext.id;
const PEM = ['string', 'Buffer', 'TypedArray', 'DataView'];
// Keys and certificates: text or bytes, or a list of those. `false` stands for none.
const checkPem = (options) => {
  for (const name of ['cert', 'key', 'ca', 'crl']) {
    const value = options[name], isPem = (one) => typeof one === 'string' || ArrayBuffer.isView(one) || one instanceof ArrayBuffer;
    if (!value) continue;
    for (const one of Array.isArray(value) ? value : [value]) if (!isPem(one) && !(Array.isArray(value) && name === 'key' && isPem(one?.pem))) throw check.invalidType(`options.${name}`, PEM, one);
  }
};
const versionsOf = (method, least, most) => {
  const all = [NUMBERS[least ?? module.exports.DEFAULT_MIN_VERSION], NUMBERS[most ?? module.exports.DEFAULT_MAX_VERSION]];
  if (!method) return all;
  const name = method.replace(/(?:_client|_server)?_method$/, '');
  if (name === 'TLS') return [NUMBERS.TLSv1, NUMBERS['TLSv1.3']];
  if (name === 'SSLv23') return [all[0], NUMBERS['TLSv1.2']];
  const one = NUMBERS[name.replace('_', '.')];
  return [one, one];
};
class SecureContext {
  constructor(secureProtocol, secureOptions, minVersion, maxVersion) {
    checkMethod({ secureProtocol, minVersion, maxVersion });
    this.context = new NativeContext(...versionsOf(secureProtocol, minVersion, maxVersion));
    if (secureOptions) this.context.setOptions(check.integer(secureOptions, 'secureOptions'));
  }
}
const PREFER_SERVER = 0x400000;
// Parameters for Diffie-Hellman with finite fields, of which AWS-LC has none for TLS: only checked.
const checkDH = (dhparam) => {
  if (dhparam === undefined || dhparam === null || dhparam === 'auto') return;
  if (typeof dhparam !== 'string' && !ArrayBuffer.isView(dhparam)) throw check.invalidType('options.dhparam', PEM, dhparam);
  const text = /-----BEGIN DH PARAMETERS-----([^-]+)-----END/.exec(pem(dhparam))?.[1];
  let bits = 0;
  try { const { readDER } = globalThis.__bao_internal, prime = readDER(readDER(Buffer.from(text, 'base64'))[0].body)[0].body; bits = BigInt(`0x${Buffer.from(prime).toString('hex')}`).toString(2).length; } catch { return; } // as in Node, what is none does not count
  if (bits < 1024) throw check.make(Error, 'ERR_INVALID_ARG_VALUE', 'DH parameter is less than 1024 bits');
  if (bits < 2048) process.emitWarning('DH parameter is less than 2048 bits', 'SecurityWarning');
};
const createSecureContext = (options = {}) => {
  options ??= {};
  checkOptions(options);
  checkPem(options);
  const { suites, old } = splitCiphers(options.ciphers), packed = pfxParts(options);
  const made = new SecureContext(options.secureProtocol, (options.secureOptions ?? 0) | (options.honorCipherOrder ? PREFER_SERVER : 0), options.minVersion, options.maxVersion);
  const { context } = made, id = contextId(context), use = (part, value) => must(configure(id, part, value));
  // Without a wish of the program the library chooses the cipher that is the fastest here.
  if (suites.length && options.ciphers && options.ciphers !== DEFAULT_CIPHERS) use(CONTEXT.suites, suites.join(':'));
  // Without a cipher for older versions there is TLS 1.3 only.
  let none = !old.length;
  if (!none && configure(id, CONTEXT.ciphers, old.join(':')) < 0) {
    if (context.getMaxProto() < NUMBERS['TLSv1.3']) throw errorFrom(problem());
    none = true;
  }
  if (none && context.getMinProto() < NUMBERS['TLSv1.3'] && context.getMaxProto() === NUMBERS['TLSv1.3']) use(CONTEXT.least, NUMBERS['TLSv1.3']);
  if (options.ca) for (const one of [options.ca].flat()) configure(id, CONTEXT.ca, pem(one));
  else trustSystem(id);
  if (options.allowPartialTrustChain) use(CONTEXT.partialChain, 1);
  for (const one of options.cert ? [options.cert].flat() : []) use(CONTEXT.cert, pem(one));
  for (const one of options.key ? openKey(options.key, options.passphrase) : []) use(CONTEXT.key, pem(one));
  for (const { key, cert, ca } of packed) {
    use(CONTEXT.cert, cert);
    use(CONTEXT.key, key);
    if (ca) configure(id, CONTEXT.ca, ca);
  }
  if (options.certificateCompression?.length && context.getMaxProto() < NUMBERS['TLSv1.3']) throw check.invalidValue('options.certificateCompression', options.certificateCompression, 'requires TLSv1.3, which maxVersion does not allow');
  for (const name of options.certificateCompression ?? []) use(CONTEXT.compression, COMPRESSIONS.indexOf(name) + 1);
  if (options.sigalgs) use(CONTEXT.sigalgs, options.sigalgs);
  const curves = options.ecdhCurve ?? module.exports.DEFAULT_ECDH_CURVE;
  if (curves !== 'auto' && configure(id, CONTEXT.groups, curves) < 0) throw check.make(Error, 'ERR_CRYPTO_OPERATION_FAILED', 'Failed to set ECDH curve');
  checkDH(options.dhparam);
  for (const one of options.crl ? [options.crl].flat() : []) if (configure(id, CONTEXT.crl, pem(one)) < 0) throw check.make(Error, 'ERR_CRYPTO_OPERATION_FAILED', 'Failed to parse CRL');
  if (options.sessionIdContext) use(CONTEXT.sessionContext, Buffer.from(options.sessionIdContext).subarray(0, 32));
  if (options.ticketKeys) context.setTicketKeys(options.ticketKeys);
  if (options.sessionTimeout) use(CONTEXT.timeout, options.sessionTimeout);
  NativeContext.options(context, { sigalgs: options.sigalgs });
  if (options.singleUse) made.singleUse = true;
  return made;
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
// ---- Certificates of the other end
const peerCertificate = (chain, detailed) => {
  if (!chain.length) return {};
  const all = chain.map((raw) => new X509Certificate(raw).toLegacyObject());
  if (detailed) all.forEach((one, i) => { one.issuerCertificate = all[i + 1] ?? one; });
  return all[0];
};

// ---- Sessions: a client's is kept with the name that it is for, as in Node, so that it is not
// used for another server, whose certificate nobody has checked.
const SESSION = Buffer.from('\0nodejs:tls:session:1\0');
const identityOf = (options) => options?.servername || options?.host || options?.socket?._host || 'localhost';
const packSession = (session, options) => {
  if (!session || options?.isServer) return session;
  const name = Buffer.from(identityOf(options)), size = Buffer.alloc(2);
  size.writeUInt16BE(name.length);
  return Buffer.concat([SESSION, size, name, session]);
};
const unpackSession = (session, options) => {
  if (typeof session === 'string') session = Buffer.from(session, 'latin1');
  if (options?.isServer || !Buffer.isBuffer(session)) return session;
  const start = SESSION.length + 2;
  if (session.length >= start && session.subarray(0, SESSION.length).equals(SESSION)) {
    const end = start + session.readUInt16BE(SESSION.length);
    if (session.length >= end) return session.toString('utf8', start, end) === identityOf(options) ? session.subarray(end) : undefined;
  }
  return options?.rejectUnauthorized !== false ? undefined : session;
};

let warned = false;
const allowsAnybody = () => {
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0') return false;
  if (!warned) process.emitWarning("Setting the NODE_TLS_REJECT_UNAUTHORIZED environment variable to '0' makes TLS connections and HTTPS requests insecure by disabling certificate verification.");
  return (warned = true);
};
const twice = () => check.make(Error, 'ERR_MULTIPLE_CALLBACK', 'Callback called multiple times');
const isClosed = () => check.make(Error, 'ERR_SOCKET_CLOSED', 'Socket is closed');
const hungUp = () => Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
const optionValue = (name) => process.execArgv.find((one) => one.startsWith(`--${name}=`))?.slice(name.length + 3);
const keylogFile = optionValue('tls-keylog');
let toldKeylog = false, keylogFailed = false;
const logKeys = (line) => require('fs').appendFile(keylogFile, line, { mode: 0o600 }, (error) => {
  if (error && !keylogFailed) { keylogFailed = true; process.emitWarning(`Failed to write TLS keylog (this warning will not be repeated): ${error}`); }
});
// The names that OpenSSL has for algorithms of signatures.
const ALGORITHMS = {
  __proto__: null, 0x0403: 'ECDSA+SHA256', 0x0503: 'ECDSA+SHA384', 0x0603: 'ECDSA+SHA512', 0x0807: 'Ed25519+UNDEF', 0x0808: 'Ed448+UNDEF', 0x0809: 'RSA-PSS+SHA256', 0x080a: 'RSA-PSS+SHA384', 0x080b: 'RSA-PSS+SHA512',
  0x0804: 'RSA-PSS+SHA256', 0x0805: 'RSA-PSS+SHA384', 0x0806: 'RSA-PSS+SHA512', 0x0401: 'RSA+SHA256', 0x0501: 'RSA+SHA384', 0x0601: 'RSA+SHA512', 0x0203: 'ECDSA+SHA1', 0x0201: 'RSA+SHA1',
};
const ALGORITHM_NAMES = { __proto__: null, ecdsa_secp256r1_sha256: 'ECDSA+SHA256', ecdsa_secp384r1_sha384: 'ECDSA+SHA384', ecdsa_secp521r1_sha512: 'ECDSA+SHA512', ed25519: 'Ed25519+UNDEF', rsa_pss_rsae_sha256: 'RSA-PSS+SHA256', rsa_pss_rsae_sha384: 'RSA-PSS+SHA384', rsa_pss_rsae_sha512: 'RSA-PSS+SHA512', rsa_pkcs1_sha256: 'RSA+SHA256', rsa_pkcs1_sha384: 'RSA+SHA384', rsa_pkcs1_sha512: 'RSA+SHA512' };
const CURVES = { __proto__: null, 'P-256': ['prime256v1', 256], 'P-384': ['secp384r1', 384], 'P-521': ['secp521r1', 521], X25519: ['X25519', 253] };

// What programs know as `socket._handle` and `socket.ssl`: OpenSSL's object in Node.
class Wrap {
  #socket; #below;
  constructor(socket, below, context) { this.#socket = socket; this.#below = below; this._secureContext = context; this.reading = false; }
  get fd() { return this.#below()?.fd ?? -1; }
  get bytesRead() { return this.#socket.bytesRead; }
  get bytesWritten() { return this.#socket.bytesWritten; }
  get writeQueueSize() { return this.#socket.writableLength; }
  setNoDelay(on) { return this.#below()?.setNoDelay?.(on) && 0; }
  setKeepAlive(...how) { return this.#below()?.setKeepAlive?.(...how) && 0; }
  setTypeOfService(tos) { return this.#below()?.setTypeOfService?.(tos) && 0; }
  ref() { this.#socket.ref(); }
  unref() { this.#socket.unref(); }
  close(callback) { if (callback) this.#socket.once('close', callback); this.#socket.destroy(); }
  verifyError() { return this.#socket._verifyError(); }
  getServername() { return this.#socket._fact(FACT.name) ?? false; }
  getSession() { const bytes = this.#socket._fact(FACT.session); return bytes && Buffer.from(bytes); }
  setSession(session) { this.#socket._set(PART.session, session); }
  destroySSL() {}
}
const connecting = Symbol('connect options');
class TLSSocket extends net.Socket {
  #id = 0; #parent; #credentials; #waiting = []; #started = false; #shook = false; #over = false; #released = false; #failed = false;
  #sent = 0; #flying = 0; #connect; #verified = false; #session; #sni; #chooses; #psk; #algorithms; #newSession = false; #late = false; #wrap; #failure; #held; #reached = false;
  constructor(socket, options) {
    options = { ...options };
    if (socket && !(socket instanceof Duplex) && typeof socket.pipe !== 'function') throw check.invalidType('socket', 'Duplex', socket);
    if (options.enableTrace !== undefined && options.enableTrace !== null) check.boolean(options.enableTrace, 'options.enableTrace');
    if (options.ALPNProtocols) convertALPNProtocols(options.ALPNProtocols, options);
    super({
      allowHalfOpen: socket ? socket.allowHalfOpen : options.allowHalfOpen, highWaterMark: options.highWaterMark, onread: socket ? undefined : options.onread,
      signal: options.signal, noDelay: options.noDelay, keepAlive: options.keepAlive, keepAliveInitialDelay: options.keepAliveInitialDelay,
    });
    this._tlsOptions = options;
    this.encrypted = true;
    this.authorized = false;
    this.authorizationError = null;
    this.alpnProtocol = this.servername = null;
    this.secureConnecting = true;
    this._secureEstablished = false;
    this.server = options.server;
    this.socket = null;
    this.#credentials = options.secureContext || options.credentials || module.exports.createSecureContext(options);
    if (!NativeContext.is(this.#credentials.context)) throw check.make(TypeError, 'ERR_TLS_INVALID_CONTEXT', 'context must be a SecureContext');
    this.#open();
    this.on('error', this._tlsError);
    this.on('close', () => setImmediate(() => this._destroySSL()));
    if (options.pauseOnConnect) this.pause();
    if (options.handshakeTimeout > 0) this.setTimeout(options.handshakeTimeout, this._handleTimeout);
    if (socket) this.#over_(socket);
    else this.connecting = true;
  }
  // A new connection of the library, set up as the options say.
  #open() {
    const { _tlsOptions: options } = this, { isServer } = options;
    this.#id = must(open(contextId(this.#credentials.context), !!isServer));
    forgotten.register(this, this.#id, this);
    this.#failure = this.#held = undefined;
    this.#started = this.#shook = this.#over = this.#failed = this.#verified = this._secureEstablished = false;
    const inner = this.#parent ? undefined : this._makeHandle();
    this._handle = this.#wrap = new Wrap(this, () => (this.#parent ? this.#parent._handle ?? this.#parent : inner), this.#credentials);
    // Programs put their own function there, to have the session as it is.
    this.#wrap.onnewsession = (id, session) => {
      session = packSession(session, this[connecting]);
      if (this.#verified) this.emit('session', session); else this.#session = session;
    };
    this._requestCert = !!options.requestCert || !isServer;
    this._rejectUnauthorized = !!options.rejectUnauthorized;
    if (isServer) this._set(PART.verify, options.requestCert ? (options.rejectUnauthorized ? 2 : 1) : 0);
    if (options.ALPNProtocols) this._set(PART.protocols, options.ALPNProtocols);
    if (isServer) {
      if (options.ALPNCallback) this.#chooses = check.function(options.ALPNCallback, 'options.ALPNCallback');
      if (options.SNICallback) this.#sni = check.function(options.SNICallback, 'options.SNICallback');
      if (this.server && (this.server.listenerCount?.('newSession') > 0 || this.server.listenerCount?.('resumeSession') > 0)) this._set(PART.tellSessions);
    } else {
      if (options.requestOCSP) this._set(PART.askStatus);
      if (options.session) this._set(PART.session, options.session);
      this._set(PART.tellSessions);
    }
    if (options.pskCallback) {
      this.#psk = check.function(options.pskCallback, 'pskCallback');
      this._set(PART.psk);
      // The library has such keys only up to TLS 1.2. A server with a certificate can go on without.
      const context = this.#credentials.context;
      if (context.getMinProto() <= NUMBERS['TLSv1.2'] && context.getMaxProto() > NUMBERS['TLSv1.2'] && /PSK/.test(ofContext(contextId(context), OF.ciphers)) && !(isServer && context.getCertificate())) this._set(PART.most, NUMBERS['TLSv1.2']);
      if (options.pskIdentityHint && isServer && set(this.#id, PART.hint, check.string(options.pskIdentityHint, 'options.pskIdentityHint')) < 0) {
        const error = check.make(Error, 'ERR_TLS_PSK_SET_IDENTITY_HINT_FAILED', 'Failed to set PSK identity hint');
        process.nextTick(() => this.destroy(error));
      }
    }
    if (keylogFile) {
      if (!toldKeylog) { toldKeylog = true; process.emitWarning(`Using --tls-keylog makes TLS connections insecure by writing secret key material to file ${keylogFile}`); }
      this.on('keylog', logKeys);
    }
    if (this.listenerCount('keylog')) this._set(PART.logKeys);
  }
  on(event, listener) {
    if (event === 'keylog' && #id in this) this._set(PART.logKeys);
    return super.on(event, listener);
  }
  once(event, listener) {
    if (event === 'keylog' && #id in this) this._set(PART.logKeys);
    return super.once(event, listener);
  }
  addListener(event, listener) { return this.on(event, listener); }
  _set(part, value = 1) { return this.#id ? set(this.#id, part, value) : 0; }
  _fact(...what) { return this.#id ? get(this.#id, ...what) : undefined; }

  // ---- The stream below, which was there before
  #over_(stream) {
    this.#parent = this._parent = this.socket = stream;
    this.#reached = true;
    // The last bytes of TLS go out after the other side has ended.
    stream.allowHalfOpen = true;
    const place = () => { for (const name of ['remoteAddress', 'remotePort', 'remoteFamily', 'localAddress', 'localPort', 'localFamily']) this[name] = stream[name]; };
    place();
    stream.on('error', (error) => { if (this.#failure) this.#fail(this.#failure); else if (!this.#over || error?.syscall !== 'read') this._emitTLSError(error); });
    stream.on('close', () => { if (!this.#over && !this.destroyed) this._ends(); this.destroy(); });
    stream.on('end', () => this._ends());
    if (stream instanceof net.Socket) {
      this.connecting = stream.connecting || !stream._handle;
      stream.once('connect', () => { this.connecting = false; place(); this.emit('connect'); });
    }
    const listen = () => {
      if (this.destroyed || this.#listens) return;
      this.#listens = true;
      if (stream.readableEnded) this._ends();
      stream.on('data', (chunk) => { if (typeof chunk === 'string') chunk = Buffer.from(chunk); this._unrefTimer(); if (this._came(chunk) === false) stream.pause(); });
      stream.resume();
      if (this._tlsOptions.isServer) this.read(0);
    };
    process.nextTick(listen);
  }
  #listens = false;
  #early; #telling = false; #later = []; #endsLater = false;
  connect(...args) {
    if (this.#parent) return this;
    if (this.destroyed) {
      const session = this.#wrap.getSession(), name = this.#wrap.getServername();
      this._destroySSL(true);
      super.connect(...args);
      this.#open();
      if (session) this._set(PART.session, session);
      if (name) this._set(PART.name, name);
      return this;
    }
    return super.connect(...args);
  }
  _connected() {
    this.#reached = true;
    this.emit('connect');
    if (!this.destroyed) this._start();
  }
  _start() {
    if (this.connecting) return void this.once('connect', this._start);
    if (this.destroyed || this.#started) return;
    this.#started = true;
    this.#step(RECEIVE);
    this.#pull();
  }
  #pull() { if (this.destroyed) return; if (this.#parent) this.#parent.resume(); else super._read(); }
  #put(bytes, callback) {
    this.#release();
    if (this.#parent) this.#parent.destroyed || !this.#parent.writable ? callback?.(this.destroyed ? null : Object.assign(new Error('write EPIPE'), { code: 'EPIPE', syscall: 'write' })) : this.#parent.write(Buffer.from(bytes.buffer), callback);
    else super._write(Buffer.from(bytes.buffer), 'buffer', callback ?? (() => {}));
  }

  // What a step has to send waits until its events are told: whoever gives up then, as with a
  // certificate that is not good, says nothing more. What an event itself sends comes after it.
  #release() {
    const held = this.#held;
    this.#held = undefined;
    if (held) this.#put(...held);
  }

  // ---- Steps
  // Answers whether more may come at once.
  #step(what, bytes, callback) {
    if (!this.#id) return void callback?.(null);
    const [send, said, ended, wrong, events] = step(this.#id, what, bytes, this.#psk && this.#preshared) ?? [];
    const failure = wrong && (this.#failure ?? errorFrom(wrong));
    // An alert is to arrive before the connection breaks.
    if (failure) this.#failure = failure;
    this.#release();
    // Only a socket says when it has passed on what it got.
    if (send && failure && this.#parent && !(this.#parent instanceof net.Socket)) setImmediate(() => this.#fail(failure));
    // The error is told at once, as in Node: the other side may be in this program, and is not to hear of
    // it first. What closes the connection waits until a stream below has sent the alert; our own socket
    // sends what it was given before it closes.
    const waits = failure && this.#parent && !this._secureEstablished;
    if (send) this.#held = [send, waits ? () => { this.#fail(failure); callback?.(null); } : callback];
    // A listener may write, which is a step of its own: what that says comes after what this one says.
    const inner = this.#telling;
    if (events?.length) {
      this.#telling = true;
      try { for (let i = 0; i < events.length; i += 3) this.#happened(events[i], events[i + 1], events[i + 2]); } finally { this.#telling = inner; }
    }
    if (!this.destroyed) this.#release();
    else if (this.#held) { this.#held = undefined; callback?.(null); }
    let more = true;
    if (inner) {
      if (said) this.#later.push(said);
      this.#endsLater ||= !!ended;
    } else {
      const later = this.#later;
      this.#later = [];
      for (const bytes of said ? [said, ...later] : later) if (!this.destroyed) more = this._deliver(bytes);
      if (ended || this.#endsLater) this.#endOfTLS();
    }
    if (failure && !(send && waits)) this.#fail(failure);
    else if (failure && this._tlsOptions.isServer && !this.#failed && this.#early !== failure) { this._tlsError(failure); this.#early = failure; }
    if (!send) callback?.(null);
    return more;
  }
  _came(bytes) {
    this.#started = true;
    const before = this.bytesRead, more = this.#step(RECEIVE, bytes);
    // What only concerns the library is nothing that the reader waited for.
    if (!this.destroyed && (this.bytesRead === before || this.#over)) this.#pull();
    return more;
  }
  #endOfTLS() {
    if (this.#over) return;
    this.#over = true;
    super._ends();
    this.read(0);
  }
  // The end of the stream below. Before the handshake is over it is an error, of which 'end' tells.
  _ends() {
    if (this.#failure && !this.#failed) this.#fail(this.#failure); // its alert is still going out
    if (this.destroyed) return;
    if (this._tlsOptions.isServer && !this.#shook && !this.#late) this.destroy(); // it cannot be finished
    else this.#endOfTLS();
  }
  // What becomes of the connection after the other side has said that it is done is no error, as in Node.
  get _heardAll() { return this.#over; }
  #fail(error) {
    if (this.#failed) return;
    this.#failed = true;
    if (!this._secureEstablished) this.destroy(error);
    else if (this._tlsOptions.isServer && this._rejectUnauthorized && /peer did not return a certificate/.test(error.message)) this.destroy();
    else this._emitTLSError(error);
  }
  #happened(kind, first, second) {
    if (this.destroyed && kind !== EVENT.keylog) return;
    if (kind === EVENT.keylog) this.emit('keylog', Buffer.from(first));
    else if (kind === EVENT.status) this.emit('OCSPResponse', first.length ? Buffer.from(first) : null);
    else if (kind === EVENT.hello) this.#hello(Buffer.from(first), Buffer.from(second));
    else if (kind === EVENT.session) this.#gotSession(Buffer.from(first), Buffer.from(second));
    else if (kind === EVENT.done) { if (this.#newSession) this.#late = true; else this._finishInit(); }
  }
  #gotSession(id, session) {
    if (!this._tlsOptions.isServer) {
      this._set(PART.newest, session);
      return void this.#wrap?.onnewsession(id, session);
    }
    if (!this.server) return;
    let once = false;
    const done = () => {
      if (once) return;
      once = true;
      if (this.destroyed) return;
      this.#newSession = false;
      if (this.#late) { this.#late = false; this._finishInit(); }
    };
    this.#newSession = true;
    let heard = false;
    try { heard = this.server.emit('newSession', id, session, done); } catch (error) { this.server.emit('error', error); }
    if (!heard) done();
  }
  // A client's first message: the session that it has, the certificate for the name that it asks for,
  // what its authority says of that, and the protocol, one after the other.
  #hello(id, about) {
    const hasTicket = !!(about[0] & 1), asksStatus = !!(about[0] & 2), parts = [];
    let at = 1;
    for (let i = 0; i < 2; i++) { const size = about.readUInt16BE(at); parts.push(about.subarray(at + 2, at + 2 + size)); at += 2 + size; }
    const [servername, offered] = [parts[0].toString(), namesIn(parts[1].subarray(2))], { server } = this;
    this.#algorithms = about.subarray(at + 2);
    if (servername) this.servername = servername;
    let context = this.#credentials.context;
    // Runs `ask` with a callback for its answer, which `use` takes.
    const turn = (ask, use) => {
      let once = false;
      const answer = (error, value) => {
        if (once) return this.destroy(twice());
        once = true;
        if (error) return this.destroy(error);
        if (this.destroyed || !this.#id) return this.destroy(isClosed());
        use(value);
      };
      try { if (ask(answer) === false) { once = true; use(); } } catch (error) { if (once) this.destroy(error); else answer(error); }
    };
    const protocol = () => {
      if (this.#chooses && offered.length) {
        let chosen;
        try {
          chosen = this.#chooses.call(this, { servername: servername || false, protocols: offered });
          if (chosen !== undefined && !offered.includes(chosen)) throw check.make(TypeError, 'ERR_TLS_ALPN_CALLBACK_INVALID_RESULT', `ALPN callback returned a value (${chosen}) that did not match any of the client's offered protocols (${offered.join(', ')})`);
        } catch (error) { return void this.destroy(error); }
        this._set(PART.protocols, chosen === undefined ? '' : Buffer.concat([Buffer.from([chosen.length]), Buffer.from(chosen, 'latin1')]));
      }
      if (this.destroyed) return;
      this._set(PART.answered);
      this.#step(RECEIVE);
      this.#pull();
    };
    const status = () => {
      if (!asksStatus || !server || !(server.listenerCount('OCSPRequest') > 0)) return protocol();
      turn((answer) => { server.emit('OCSPRequest', context.getCertificate(), context.getIssuer(), answer); }, (response) => { if (response) this._set(PART.status, response); protocol(); });
    };
    const name = () => {
      if (!servername || !this.#sni) return status();
      turn((answer) => { this.#sni.call(this, servername, answer); }, (found) => {
        if (found) {
          const native = found.context || found;
          if (!NativeContext.is(native)) return this.destroy(new Error('Invalid SNI context'));
          context = native;
          this._set(PART.context, contextId(native));
        }
        status();
      });
    };
    if (!id.length || hasTicket || !server) return name();
    turn((answer) => server.emit('resumeSession', id, answer), (session) => { if (session) this._set(PART.found, session); name(); });
  }
  // The program's key for another, or none; the library calls it in the middle of a step.
  #preshared = (text, most, longest) => {
    const { isServer } = this._tlsOptions;
    try {
      const answer = isServer ? this.#psk(this, text) : this.#psk(text);
      if (answer === null || answer === undefined) return undefined;
      let psk = answer;
      if (!isServer || !ArrayBuffer.isView(answer)) {
        if (typeof answer !== 'object') throw check.invalidType('ret', isServer ? ['Object', 'Buffer', 'TypedArray', 'DataView'] : 'Object', answer);
        psk = check.view(answer.psk, 'psk') ?? answer.psk;
      }
      if (psk.byteLength > most) throw check.invalidValue('psk', psk, `Pre-shared key exceeds ${most} bytes`);
      if (isServer) return [psk];
      check.string(answer.identity, 'identity');
      if (Buffer.byteLength(answer.identity) > longest) throw check.invalidValue('identity', answer.identity, `PSK identity exceeds ${longest} bytes`);
      return [psk, answer.identity];
    } catch (error) {
      this.#failure = error;
      return undefined;
    }
  };
  _finishInit() {
    if (this.destroyed || !this.#id) return;
    const chosen = this._fact(FACT.chosen);
    this.alpnProtocol = chosen ? Buffer.from(chosen).toString('latin1') : false;
    this.servername ??= this._fact(FACT.name) ?? false;
    this.#shook = this._secureEstablished = true;
    if (this._tlsOptions.handshakeTimeout > 0) this.setTimeout(0, this._handleTimeout);
    this.emit('secure');
    const waiting = this.#waiting;
    this.#waiting = [];
    for (const { run } of waiting) run();
  }
  _handleTimeout() { this._emitTLSError(check.make(Error, 'ERR_TLS_HANDSHAKE_TIMEOUT', 'TLS handshake timeout')); }
  // Until it is safe its errors are the server's business, which hears of them by an event.
  _tlsError(error) {
    if (!error || error !== this.#early) this.emit('_tlsError', error);
    return this.#released ? error : null;
  }
  _emitTLSError(error) { if (this._tlsError(error)) this.emit('error', error); }
  _releaseControl() {
    if (this.#released) return false;
    this.#released = true;
    this.off('error', this._tlsError);
    return true;
  }
  get _controlReleased() { return this.#released; }

  // ---- The stream of the program
  _read() {
    if (this.#parent) { if (this.#listens) this.#parent.resume(); } else super._read();
  }
  _writev(chunks, callback) { this._write(chunks.length === 1 ? chunks[0].chunk : Buffer.concat(chunks.map(({ chunk }) => chunk)), 'buffer', callback); }
  _write(data, encoding, callback) {
    if (!this.#shook) {
      this.#waiting.push({ run: () => this._write(data, encoding, callback), callback });
      if (!this.#started && !this[connecting] && !this.connecting) this._start(); // a client that nobody told to connect
      return;
    }
    if (this.destroyed) return void callback(null);
    if (!data.length) return void callback();
    const size = data.length;
    this.#sent += size;
    this.#flying += size;
    this._unrefTimer();
    this.#step(SAY, data, (error) => { this.#flying -= size; callback(error); });
  }
  _final(callback) {
    // What is the end of TLS can be said only once there is some.
    if (!this.#shook && this.#id && !this.destroyed) return void this.#waiting.push({ run: () => this._final(callback), callback });
    const end = () => {
      if (!this.#parent) return void super._final(callback);
      const { writableFinished, destroyed } = this.#parent;
      if (writableFinished || destroyed) return void callback();
      let once = false;
      const done = () => { if (!once) { once = true; callback(); } };
      this.#parent.once('close', done);
      this.#parent.end(done);
    };
    this.#step(END, undefined, end);
  }
  _destroy(error, callback) {
    if (!(#id in this)) return super._destroy(error, callback); // `signal` had aborted before
    if (this.#failure && !this.#failed) { this.#failed = true; if (!this.#over) error = this.#failure; }
    const waiting = this.#waiting;
    this.#waiting = [];
    super._destroy(error, (problem) => {
      for (const { callback: tell } of waiting) tell(this.#reached ? Object.assign(new Error('write ECANCELED'), { code: 'ECANCELED', syscall: 'write', errno: -125 }) : error ?? check.make(Error, 'ERR_SOCKET_CLOSED_BEFORE_CONNECTION', 'Socket closed before the connection was established'));
      const below = this.#parent;
      if (!below || below.destroyed) return callback(problem);
      if (below.closed === undefined) { below.destroy?.(); return callback(problem); }
      below.once('close', () => callback(problem));
      below.destroy();
    });
  }
  get bytesWritten() { return #sent in this ? this.#sent - this.#flying + this.writableLength : undefined; }
  get _bytesDispatched() { return #sent in this ? this.#sent : undefined; }
  get _quick() { return this.#shook && !this.destroyed && this.writableLength < 65536 && (!this.#parent || !(this.#parent.writableLength >= 65536)); }
  ref() { this.#parent?.ref?.(); return super.ref(); }
  unref() { this.#parent?.unref?.(); return super.unref(); }

  // ---- What is known of the connection
  getProtocol() { return this._handle && this.#id && this.#started ? this._fact(FACT.protocol) ?? null : null; }
  getCipher() {
    const [name, standardName, version] = this._fact(FACT.cipher) ?? [];
    return name && { name, standardName, version: version === 'TLSv1/SSLv3' ? (name.startsWith('ECDHE') ? 'TLSv1.0' : 'SSLv3') : version };
  }
  #chain; #certificates() { const chain = this._fact(FACT.chain) ?? []; return chain.length ? (this.#chain ??= chain.map((raw) => Buffer.from(raw))) : []; }
  getPeerCertificate(detailed) { return this._handle ? peerCertificate(detailed ? this.#certificates() : this.#certificates().slice(0, 1), detailed) : null; }
  getPeerX509Certificate() { const chain = this.#certificates(); return chain.length ? chained(chain) : undefined; }
  getX509Certificate() { const bytes = this._fact(FACT.own); return bytes?.length ? new X509Certificate(Buffer.from(bytes)) : undefined; }
  getCertificate() { return this._handle ? this.getX509Certificate()?.toLegacyObject() ?? {} : null; }
  isSessionReused() { return this._fact(FACT.reused) ?? null; }
  getSession() { return this._handle ? packSession(this.#wrap.getSession(), this[connecting] ?? this._tlsOptions) : null; }
  getTLSTicket() { const bytes = this._fact(FACT.ticket); return bytes && Buffer.from(bytes); }
  getEphemeralKeyInfo() {
    if (!this._handle || this._tlsOptions.isServer) return null;
    const [name, size] = CURVES[this._fact(FACT.ephemeral)] ?? [];
    return name ? { type: 'ECDH', name, size } : {};
  }
  getFinished() { const bytes = this._fact(FACT.finished); return bytes && Buffer.from(bytes); }
  getPeerFinished() { const bytes = this._fact(FACT.peerFinished); return bytes && Buffer.from(bytes); }
  getSharedSigalgs() {
    const theirs = [], own = NativeContext.options(this.#credentials.context)?.sigalgs?.split(':').map((one) => ALGORITHM_NAMES[one.toLowerCase()] ?? one);
    for (let i = 0; this.#algorithms && i + 1 < this.#algorithms.length; i += 2) { const name = ALGORITHMS[this.#algorithms.readUInt16BE(i)]; if (name && (!own || own.includes(name))) theirs.push(name); }
    return theirs;
  }
  setMaxSendFragment(size) { check.int32(size, 'size'); return size >= 512 && size <= 16384 && this._set(PART.fragment, size) === 1; }
  exportKeyingMaterial(length, label, context) {
    check.uint32(length, 'length', true);
    check.string(label, 'label');
    if (context !== undefined) check.view(context, 'context');
    if (!this._secureEstablished) throw check.make(Error, 'ERR_TLS_INVALID_STATE', 'TLS socket connection must be securely established');
    const bytes = this._fact(FACT.material, length, label, context);
    return Buffer.from(typeof bytes === 'number' ? must(bytes) : bytes);
  }
  _verifyError() {
    const [number, text] = this._fact(FACT.verified) ?? [0], cipher = this.getCipher()?.name;
    if (!this.#certificates().length) {
      if (/PSK/.test(cipher) || (this.isSessionReused() && this.getProtocol() === 'TLSv1.3')) return null;
      return Object.assign(new Error('unable to get issuer certificate'), { code: 'UNABLE_TO_GET_ISSUER_CERT' });
    }
    return number ? Object.assign(new Error(text.replace(/^self signed/, 'self-signed')), { code: REFUSALS[number] ?? 'UNSPECIFIED' }) : null;
  }
  setServername(name) {
    check.string(name, 'name');
    if (this._tlsOptions.isServer) throw check.make(Error, 'ERR_TLS_SNI_FROM_SERVER', 'Cannot issue SNI from a TLS server-side socket');
    this._set(PART.name, name);
  }
  setSession(session) {
    session = unpackSession(session, this[connecting] ?? this._tlsOptions);
    if (session !== undefined && session !== null) this._set(PART.session, session);
  }
  // For a server that knows better which certificate to show, from `ALPNCallback`.
  setKeyCert(context) {
    if (!(context instanceof SecureContext)) context = module.exports.createSecureContext(context);
    if (this.#id) must(this._set(PART.keyCert, contextId(context.context)));
  }
  disableRenegotiation() {}
  enableTrace() {}
  // Only a server can ask for that here, and only a client answers.
  renegotiate(options, callback) {
    check.object(options, 'options');
    if (callback !== undefined) check.function(callback, 'callback');
    if (this.destroyed) return;
    const error = this.getProtocol() === 'TLSv1.3' ? opensslError('0A00010A', 'SSL routines', 'wrong ssl version', 'ERR_SSL_WRONG_SSL_VERSION') : check.make(Error, 'ERR_TLS_RENEGOTIATION_UNSUPPORTED', 'TLS session renegotiation is unsupported by this TLS implementation');
    if (callback) process.nextTick(callback, error);
    return false;
  }
  get ssl() { return this.#wrap; }
  set ssl(value) { this.#wrap = value; }
  _destroySSL(again) {
    if (this.#id) { forgotten.unregister(this); close(this.#id); this.#id = 0; }
    if (again) return;
    this.#wrap = null;
    if (this.#credentials?.singleUse && this.#credentials.context) { this.#credentials.context.close(); this.#credentials.context = null; }
  }

  // ---- A client made by tls.connect
  static begin(socket, options) {
    socket[connecting] = options;
    if (options.session) socket._set(PART.session, options.session);
    if (options.servername) socket.setServername(options.servername);
    if (!options.socket) {
      if (options.timeout) socket.setTimeout(options.timeout);
      if (!socket.destroyed) socket.connect(options);
    }
    socket._releaseControl();
    if (options.socket) socket._start();
    socket.on('secure', () => socket.#check(options));
    socket.prependListener('end', socket.#lost);
  }
  #lost = () => {
    if (this.#failed) return;
    this.#failed = true;
    const { path, host: name, port, localAddress } = this[connecting];
    this.destroy(Object.assign(new Error('Client network socket disconnected before secure TLS connection was established'), { code: 'ECONNRESET', path, host: name, port, localAddress }));
  };
  // Whether the server is who it is to be. Nothing that it says is read before.
  #check(options) {
    let wrong = this._verifyError();
    if (!wrong && !this.isSessionReused()) wrong = options.checkServerIdentity(identityOf(options), this.getPeerCertificate(true));
    if (wrong) {
      this.authorized = false;
      this.authorizationError = wrong.code || wrong.message;
      if (options.rejectUnauthorized) return void this.destroy(wrong);
    } else this.authorized = true;
    this.secureConnecting = false;
    this.off('end', this.#lost);
    this.emit('secureConnect');
    this.#verified = true;
    const session = this.#session;
    this.#session = undefined;
    if (session) this.emit('session', session);
  }
}
const beginClient = TLSSocket.begin;
delete TLSSocket.begin;

const connect = (...args) => {
  const [given, callback] = globalThis.__bao_internal.netNormalize(args), more = args[1] !== null && typeof args[1] === 'object' ? args[1] : args[2];
  const options = { rejectUnauthorized: !allowsAnybody(), ciphers: module.exports.DEFAULT_CIPHERS, checkServerIdentity: module.exports.checkServerIdentity, minDHSize: 1024, ...given, ...(typeof more === 'object' ? more : undefined) };
  if (!options.keepAlive) options.singleUse = true;
  check.function(options.checkServerIdentity, 'options.checkServerIdentity');
  check.number(options.minDHSize, 'options.minDHSize', 1);
  const secureContext = options.secureContext || module.exports.createSecureContext(options);
  if (options.servername && net.isIP(options.servername)) throw check.invalidValue('options.servername', options.servername, 'Setting the TLS ServerName to an IP address is not permitted.');
  options.session = unpackSession(options.session, options);
  options.rejectUnauthorized = options.rejectUnauthorized !== false;
  const socket = new TLSSocket(options.socket, {
    allowHalfOpen: options.allowHalfOpen, secureContext, isServer: false, requestCert: true, rejectUnauthorized: options.rejectUnauthorized, ALPNProtocols: options.ALPNProtocols, requestOCSP: options.requestOCSP,
    enableTrace: options.enableTrace, pskCallback: options.pskCallback, highWaterMark: options.highWaterMark, onread: options.onread, signal: options.signal, noDelay: options.noDelay, keepAlive: options.keepAlive, keepAliveInitialDelay: options.keepAliveInitialDelay,
  });
  if (callback) socket.once('secureConnect', callback);
  beginClient(socket, options);
  return socket;
};

// ---- Servers
function onSecure() {
  if (this._requestCert) {
    const wrong = this._verifyError();
    if (wrong) {
      this.authorizationError = wrong.code;
      if (this._rejectUnauthorized) this.destroy();
    } else this.authorized = true;
  }
  if (!this.destroyed && this._releaseControl()) {
    this.secureConnecting = false;
    this._tlsOptions.server.emit('secureConnection', this);
  }
}
const failed = new WeakSet();
function onError(error) {
  if (this._controlReleased || failed.has(this)) return;
  failed.add(this);
  this._tlsOptions.server.emit('tlsClientError', error, this);
}
function onKeylog(line) { this._tlsOptions.server.emit('keylog', line, this); }
function onClose(error) { if (!error) onError.call(this, hungUp()); }
const OPTIONS = ['pfx', 'key', 'passphrase', 'cert', 'clientCertEngine', 'ca', 'minVersion', 'maxVersion', 'secureProtocol', 'crl', 'sigalgs', 'ciphers', 'ecdhCurve', 'dhparam', 'secureOptions', 'privateKeyIdentifier', 'privateKeyEngine', 'certificateCompression'];
class Server extends net.Server {
  #timeout; #sni; #psk; #hint; #trace;
  constructor(options, listener) {
    if (typeof options === 'function') [options, listener] = [{}, options];
    if (options !== undefined && (options === null || typeof options !== 'object')) throw check.invalidType('options', 'Object', options);
    options ??= {};
    super(options);
    this._contexts = [];
    this.requestCert = options.requestCert === true;
    this.rejectUnauthorized = options.rejectUnauthorized !== false;
    this.ALPNCallback = options.ALPNCallback;
    if (this.ALPNCallback !== undefined && this.ALPNCallback !== null) check.function(this.ALPNCallback, 'options.ALPNCallback');
    if (this.ALPNCallback && options.ALPNProtocols) throw check.make(TypeError, 'ERR_TLS_ALPN_CALLBACK_WITH_PROTOCOLS', 'The ALPNCallback and ALPNProtocols TLS options are mutually exclusive');
    if (options.ALPNProtocols) convertALPNProtocols(options.ALPNProtocols, this);
    this.setSecureContext(options);
    this.#timeout = options.handshakeTimeout || 120000;
    check.number(this.#timeout, 'options.handshakeTimeout');
    this.#sni = options.SNICallback && check.function(options.SNICallback, 'options.SNICallback');
    this.#psk = options.pskCallback && check.function(options.pskCallback, 'options.pskCallback');
    this.#hint = options.pskIdentityHint && check.string(options.pskIdentityHint, 'options.pskIdentityHint');
    this.#trace = options.enableTrace;
    this.on('connection', this.#secure);
    if (listener) this.on('secureConnection', listener);
  }
  // A program may hand over a connection from elsewhere, too.
  #secure = (stream) => {
    const socket = new TLSSocket(stream, {
      secureContext: this._sharedCreds, isServer: true, server: this, requestCert: this.requestCert, rejectUnauthorized: this.rejectUnauthorized, handshakeTimeout: this.#timeout,
      ALPNProtocols: this.ALPNProtocols, ALPNCallback: this.ALPNCallback, SNICallback: this.#sni ?? this.#find, enableTrace: this.#trace, pauseOnConnect: this.pauseOnConnect, pskCallback: this.#psk, pskIdentityHint: this.#hint,
    });
    socket.on('secure', onSecure);
    if (this.listenerCount('keylog') > 0) socket.on('keylog', onKeylog);
    socket.on('close', onClose);
    socket.on('_tlsError', onError);
    socket.on('error', onError);
  };
  #find = (name, callback) => callback(null, this._contexts.findLast(([pattern]) => pattern.test(name))?.[1]);
  setSecureContext(options) {
    check.object(options, 'options');
    for (const name of OPTIONS) this[name] = options[name] || undefined;
    this.honorCipherOrder = options.honorCipherOrder === undefined ? true : !!options.honorCipherOrder;
    this.sessionIdContext = options.sessionIdContext || require('crypto').createHash('sha1').update(process.argv.join(' ')).digest('hex').slice(0, 32);
    for (const name of ['sessionTimeout', 'ticketKeys']) if (options[name]) this[name] = options[name];
    this._sharedCreds = module.exports.createSecureContext({ ...Object.fromEntries(OPTIONS.map((name) => [name, this[name]])), honorCipherOrder: this.honorCipherOrder, sessionIdContext: this.sessionIdContext, ticketKeys: this.ticketKeys, sessionTimeout: this.sessionTimeout });
  }
  addContext(name, context) {
    if (!name) throw check.make(TypeError, 'ERR_TLS_REQUIRED_SERVER_NAME', '"servername" is required parameter for Server.addContext');
    const pattern = new RegExp(`^${name.replace(/([.^$+?\-\\[\]{}])/g, '\\$1').replaceAll('*', '[^.]*')}$`, 'i');
    this._contexts.push([pattern, (context instanceof SecureContext ? context : module.exports.createSecureContext(context)).context]);
  }
  getTicketKeys() { return this._sharedCreds.context.getTicketKeys(); }
  setTicketKeys(keys) {
    check.view(keys, 'buffer');
    if (keys.byteLength !== 48) throw check.make(Error, 'ERR_ASSERTION', 'Session ticket keys must be a 48-byte buffer');
    this._sharedCreds.context.setTicketKeys(keys);
  }
  // What the processes of node:cluster have to have in common.
  _getServerData() { return { ticketKeys: this.getTicketKeys().toString('hex') }; }
  _setServerData({ ticketKeys }) { this.setTicketKeys(Buffer.from(ticketKeys, 'hex')); }
}

// ---- Authorities
const listOf = (text, ends = /-----BEGIN CERTIFICATE-----[^]*?-----END CERTIFICATE-----/g) => text.match(ends) ?? [];
let system;
const systemList = () => (system ??= Object.freeze(listOf(systemAuthorities())));
const getCACertificates = (type = 'default') => {
  check.string(type, 'type');
  check.oneOf(type, 'type', ['default', 'system', 'bundled', 'extra']);
  const extra = listOf(host.extraAuthorities(), /-----BEGIN CERTIFICATE-----[^]*?-----END CERTIFICATE-----\n?/g);
  if (type === 'extra') return extra;
  const all = type === 'default' && host.getAuthorities() ? listOf(host.getAuthorities()) : systemList();
  if (type !== 'default' || !extra.length) return all;
  const same = new Map(extra.map((one) => [one.trimEnd(), one]));
  return all.map((one) => same.get(one) ?? one);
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


const DEFAULT_CIPHERS = require('crypto').constants.defaultCoreCipherList;
// The versions that the command line allows.
const allows = (kind) => VERSIONS.filter((one) => process.execArgv.includes(`--tls-${kind}-${one === 'TLSv1' ? 'v1.0' : one.slice(3)}`));
const leastVersion = () => allows('min')[0] ?? 'TLSv1.2', mostVersion = () => (allows('max').at(-1) ?? 'TLSv1.3');
module.exports = {
  Server: callable(Server), createServer: (options, listener) => new Server(options, listener), SecureContext: callable(SecureContext),
  TLSSocket: callable(TLSSocket), connect, createSecureContext, checkServerIdentity, convertALPNProtocols, getCACertificates, setDefaultCACertificates,
  get rootCertificates() { return systemList(); },
  DEFAULT_MIN_VERSION: leastVersion(), DEFAULT_MAX_VERSION: mostVersion(), DEFAULT_ECDH_CURVE: 'auto', DEFAULT_CIPHERS: optionValue('tls-cipher-list') ?? DEFAULT_CIPHERS, CLIENT_RENEG_LIMIT: 3, CLIENT_RENEG_WINDOW: 600,
  getCertificateCompressionAlgorithms: () => [...COMPRESSIONS],
  getCiphers() {
    const context = new NativeContext(NUMBERS.TLSv1, NUMBERS['TLSv1.3']);
    must(configure(contextId(context), CONTEXT.ciphers, 'ALL'));
    const names = ofContext(contextId(context), OF.ciphers).split(':').filter(Boolean);
    context.close();
    return [...new Set([...OWN_SUITES, ...names])].map((one) => one.toLowerCase()).sort();
  },
};
