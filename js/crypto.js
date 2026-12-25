// crypto.subtle, over the primitives of core/crypto.ei. Operations with an @ are for host/cipher.cpp.
const cryptoFail = (name, message, cause) => { throw new DOMException(message, cause === undefined ? name : { name, cause }); };
const frame = (parts) => concat(parts.flatMap((part) => [Uint8Array.of(part.length, part.length >> 8, part.length >> 16, part.length >> 24), part]));
const cryptoHead = (words) => `${words.join('\0')}\0`;
const cryptoNow = (words, ...parts) => __bao_crypto(cryptoHead(words), frame(parts));
const failedFor = (cause) => cryptoFail('OperationError', 'The operation failed for an operation-specific reason', cause);
const cryptoLater = async (words, ...parts) => {
  try { return await operation(CRYPTO, 0, cryptoHead(words), frame(parts)); } catch (error) { failedFor(error); }
};
// The parts of a buffer or view, not through what the program may have put on it
const inner = (() => {
  const of = (prototype, name) => { const { get } = Object.getOwnPropertyDescriptor(prototype, name); return (value) => Reflect.apply(get, value, []); };
  const typed = Object.getPrototypeOf(Uint8Array.prototype), data = DataView.prototype, plain = ArrayBuffer.prototype;
  const kind = of(typed, Symbol.toStringTag);
  const parts = Object.fromEntries(['buffer', 'byteOffset', 'byteLength'].map((name) => { const [a, b] = [of(typed, name), of(data, name)]; return [name, (view) => (kind(view) ? a(view) : b(view))]; }));
  return { kind, ...parts, size: of(plain, 'byteLength'), resizable: of(plain, 'resizable'), detached: of(plain, 'detached') };
})();
const sourceBytes = (data) => { // the bytes themselves, not a copy
  if (!ArrayBuffer.isView(data)) return inner.detached(data) ? new Uint8Array(0) : new Uint8Array(data, 0, inner.size(data));
  const buffer = inner.buffer(data);
  return inner.detached(buffer) ? new Uint8Array(0) : new Uint8Array(buffer, inner.byteOffset(data), inner.byteLength(data));
};
const copyOf = (data) => new Uint8Array(sourceBytes(data));
const bufferOf = (bytes) => (bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : new Uint8Array(bytes).buffer);
const base64url = (bytes) => bytes.toBase64({ alphabet: 'base64url', omitPadding: true });
const fromBase64url = (text) => {
  try { return Uint8Array.fromBase64(text, { alphabet: 'base64url' }); } catch { cryptoFail('DataError', 'Invalid keyData'); }
};

// Arguments, converted as Web IDL says and with the errors of Node. `at` says where a value was given.
const wrongFor = (at, text, code = 'ERR_INVALID_ARG_TYPE') => checks.make(TypeError, code, `${at.prefix}: ${at.context ? `${at.context} ` : ''}${text}`);
const placed = (at, context) => ({ prefix: at.prefix, context });
const toWebText = (value, at) => { if (typeof value === 'symbol') throw wrongFor(at, 'is a Symbol and cannot be converted to a string.'); return String(value); };
const upTo = (most) => (value, at) => {
  if (typeof value === 'bigint' || typeof value === 'symbol') throw wrongFor(at, `is a ${typeof value === 'bigint' ? 'BigInt' : 'Symbol'} and cannot be converted to a number.`);
  const n = Number(value);
  if (!Number.isFinite(n)) throw wrongFor(at, 'is not a finite number.');
  if (Math.trunc(n) < 0 || Math.trunc(n) > most) throw wrongFor(at, `is outside the expected range of 0 to ${most}.`, 'ERR_OUT_OF_RANGE');
  return Math.trunc(n) + 0 || 0;
};
const toOctet = upTo(255), toShort = upTo(65535), toLong = upTo(2 ** 32 - 1);
const toSource = (value, at) => {
  if (ArrayBuffer.isView(value)) {
    try { inner.resizable(inner.buffer(value)); } catch { throw wrongFor(at, 'is a view on a SharedArrayBuffer, which is not allowed.'); }
    return value;
  }
  try { inner.resizable(value); } catch { throw wrongFor(at, 'is not instance of ArrayBuffer, Buffer, TypedArray, or DataView.'); }
  return value;
};
const toInteger = (value, at) => {
  if (!ArrayBuffer.isView(value) || inner.kind(value) !== 'Uint8Array') throw wrongFor(at, 'is not an Uint8Array object.');
  return toSource(value, at);
};
const toAlgorithm = (value, at) => (isObject(value) ? value : toWebText(value, at));
const toOneOf = (name, all) => (value, at) => { value = toWebText(value, at); if (!all.includes(value)) throw wrongFor(at, `'${value}' is not a valid enum value of type ${name}.`, 'ERR_INVALID_ARG_VALUE'); return value; };
const toSequence = (convert) => (value, at) => {
  const no = () => wrongFor(at, 'cannot be converted to sequence.');
  if (!isObject(value)) throw no();
  const start = value[Symbol.iterator];
  if (typeof start !== 'function') throw no();
  const iterator = Reflect.apply(start, value, []);
  if (!isObject(iterator)) throw no();
  const { next } = iterator, out = [];
  if (typeof next !== 'function') throw no();
  for (;;) {
    const step = Reflect.apply(next, iterator, []);
    if (!isObject(step)) throw no();
    if (step.done) return out;
    out.push(convert(step.value, placed(at, `${at.context ?? 'Value'}[${out.length}]`)));
  }
};
const toDictionary = (name, members) => (value, at) => {
  if (value !== null && value !== undefined && !isObject(value)) throw wrongFor(at, 'cannot be converted to a dictionary');
  const out = { __proto__: null };
  for (const { key, convert, needed } of members) {
    const given = value?.[key];
    if (given !== undefined) out[key] = convert(given, placed(at, `${key} in ${at.context}`));
    else if (needed) throw wrongFor(at, `cannot be converted to '${name}' because '${key}' is required in '${name}'.`, 'ERR_MISSING_OPTION');
  }
  return out;
};
const FORMATS = ['raw', 'raw-public', 'raw-seed', 'raw-secret', 'raw-private', 'pkcs8', 'spki', 'jwk'];
const ALL_USAGES = ['encrypt', 'decrypt', 'sign', 'verify', 'deriveKey', 'deriveBits', 'wrapKey', 'unwrapKey', 'encapsulateKey', 'encapsulateBits', 'decapsulateKey', 'decapsulateBits'];
const toFormat = toOneOf('KeyFormat', FORMATS), toUsages = toSequence(toOneOf('KeyUsage', ALL_USAGES)), toTruth = (value) => !!value;
const toKey = (value, at) => { if (!isWebKey(value)) throw wrongFor(at, 'is not of type CryptoKey.'); return value; };
const toJwk = toDictionary('JsonWebKey', ['alg', 'crv', 'd', 'dp', 'dq', 'e', 'ext', 'k', 'key_ops', 'kty', 'n', 'oth', 'p', 'priv', 'pub', 'q', 'qi', 'use', 'x', 'y'].map((key) => ({ key, convert: key === 'ext' ? toTruth : key === 'key_ops' ? toSequence(toWebText) : key === 'oth' ? toSequence(toDictionary('RsaOtherPrimesInfo', ['d', 'r', 't'].map((part) => ({ key: part, convert: toWebText })))) : toWebText })));

// The parameters of algorithms: how each is converted, and what it must be. Those of a line are read together.
const most = (name, size = 2 ** 31 - 1) => (value) => { if (value.length > size) cryptoFail('OperationError', `${name} must be at most ${size} bytes`); };
const exactly = (name, size) => (value) => { if (value.length !== size) cryptoFail('OperationError', `${name} must contain exactly ${size} bytes`); };
const aesLength = (n) => { if (n !== 128 && n !== 192 && n !== 256) cryptoFail('OperationError', 'AES key length must be 128, 192, or 256 bits'); };
const needed = (key, convert, test) => ({ key, convert, test, needed: true }), possible = (key, convert, test) => ({ key, convert, test });
const hashMember = needed('hash', toAlgorithm), curveMember = needed('namedCurve', toWebText, (name) => { if (isHidden(name)) cryptoFail('NotSupportedError', 'Unrecognized namedCurve'); });
const hmacLength = (name, error) => possible('length', toLong, (n) => { if (!n) cryptoFail(error, `${name}.length cannot be 0`); });
const kmacLength = (n) => { if (n < 32 || n % 8) cryptoFail('NotSupportedError', 'Invalid key length'); };
const wholeBytes = (name, error, zero) => needed('outputLength', toLong, (n) => { if (n % 8 || (!zero && !n)) cryptoFail(error, `Invalid ${name} outputLength`); });
const exponentOf = (bytes) => {
  let n = 0;
  for (const [i, byte] of bytes.entries()) { if (byte && bytes.length - i > 4) cryptoFail('OperationError', 'algorithm.publicExponent must fit in an unsigned 32-bit integer'); n = n * 256 + byte; }
  return n;
};
const PARAMETERS = { __proto__: null,
  AesKeyGenParams: [[needed('length', toShort, aesLength)]],
  AesDerivedKeyParams: [[needed('length', toShort, aesLength)]],
  AesCbcParams: [[needed('iv', toSource, exactly('algorithm.iv', 16))]],
  AesCtrParams: [[needed('counter', toSource, exactly('algorithm.counter', 16)), needed('length', toOctet, (n) => { if (!n || n > 128) cryptoFail('OperationError', 'AES-CTR algorithm.length must be between 1 and 128'); })]],
  AeadParams: [[
    possible('additionalData', toSource, most('algorithm.additionalData')),
    needed('iv', toSource, (iv, { name }) => {
      if (name === 'ChaCha20-Poly1305') exactly('algorithm.iv', 12)(iv);
      else if (name === 'AES-GCM') most('algorithm.iv')(iv);
      else if (iv.length > 15) cryptoFail('OperationError', 'AES-OCB algorithm.iv must be no more than 15 bytes');
    }),
    possible('tagLength', toOctet, (n, { name }) => { if (!(name === 'AES-GCM' ? [32, 64, 96, 104, 112, 120, 128] : name === 'AES-OCB' ? [64, 96, 128] : [128]).includes(n)) cryptoFail('OperationError', `${n} is not a valid ${name} tag length`); }),
  ]],
  RsaHashedKeyGenParams: [[
    needed('modulusLength', toLong, (n) => { if (n < 512) cryptoFail('OperationError', 'algorithm.modulusLength must be at least 512'); }),
    needed('publicExponent', toInteger, (bytes) => {
      const n = exponentOf(bytes);
      if (n < 3) cryptoFail('OperationError', 'algorithm.publicExponent must be at least 3');
      if (n % 2 === 0) cryptoFail('OperationError', 'algorithm.publicExponent must be odd');
    }),
  ], [hashMember]],
  RsaHashedImportParams: [[hashMember]],
  RsaPssParams: [[needed('saltLength', toLong)]],
  RsaOaepParams: [[possible('label', toSource)]],
  EcKeyGenParams: [[curveMember]],
  EcKeyImportParams: [[curveMember]],
  EcdsaParams: [[hashMember]],
  EcdhKeyDeriveParams: [[needed('public', toKey, (key, { name }) => {
    if (partsOfKey(key).type !== 'public') cryptoFail('InvalidAccessError', 'algorithm.public must be a public key');
    if (partsOfKey(key).algorithm.name !== name) cryptoFail('InvalidAccessError', 'key algorithm mismatch');
  })]],
  HmacKeyGenParams: [[hashMember, hmacLength('HmacKeyGenParams', 'OperationError')]],
  HmacImportParams: [[hashMember, hmacLength('HmacImportParams', 'DataError')]],
  HkdfParams: [[hashMember, needed('info', toSource, most('algorithm.info', 1024)), needed('salt', toSource)]],
  Pbkdf2Params: [[hashMember, needed('iterations', toLong), needed('salt', toSource)]],
  ContextParams: [[possible('context', toSource, most('ContextParams.context', 255))]],
  KmacKeyGenParams: [[possible('length', toLong, kmacLength)]],
  KmacImportParams: [[possible('length', toLong, kmacLength)]],
  KmacParams: [[possible('customization', toSource), wholeBytes('KmacParams', 'NotSupportedError', true)]],
  CShakeParams: [[
    // As in Node, which has these two only with OpenSSL 4
    possible('customization', toSource, (value) => { if (value.length) cryptoFail('NotSupportedError', 'Unsupported CShakeParams customization'); }),
    possible('functionName', toSource, (value) => { if (value.length) cryptoFail('NotSupportedError', 'Unsupported CShakeParams functionName'); }),
    wholeBytes('CShakeParams', 'NotSupportedError', true),
  ]],
  KangarooTwelveParams: [[possible('customization', toSource, most('KangarooTwelveParams.customization', 512)), wholeBytes('KangarooTwelveParams', 'OperationError')]],
  TurboShakeParams: [[
    possible('domainSeparation', toOctet, (n) => { if (n < 1 || n > 127) cryptoFail('OperationError', 'TurboShakeParams.domainSeparation must be in range 0x01-0x7f'); }),
    wholeBytes('TurboShakeParams', 'OperationError'),
  ]],
};
// What each algorithm can do, with the kind of its parameters
const ALGORITHMS = (() => {
  const pair = { generateKey: null, exportKey: null, importKey: null };
  const aes = (kind) => ({ ...pair, generateKey: 'AesKeyGenParams', encrypt: kind, decrypt: kind, 'get key length': 'AesDerivedKeyParams' });
  const rsa = (one, other, kind) => ({ generateKey: 'RsaHashedKeyGenParams', exportKey: null, importKey: 'RsaHashedImportParams', [one]: kind, [other]: kind });
  const ec = { generateKey: 'EcKeyGenParams', exportKey: null, importKey: 'EcKeyImportParams' };
  const derives = (kind) => ({ importKey: null, deriveBits: kind, 'get key length': null });
  const kmac = { generateKey: 'KmacKeyGenParams', exportKey: null, importKey: 'KmacImportParams', sign: 'KmacParams', verify: 'KmacParams', 'get key length': 'KmacImportParams' };
  const signs = (kind) => ({ ...pair, sign: kind, verify: kind }), hides = { ...pair, encapsulate: null, decapsulate: null, 'get shared key length': null };
  return { __proto__: null,
    'AES-CBC': aes('AesCbcParams'), 'AES-CTR': aes('AesCtrParams'), 'AES-GCM': aes('AeadParams'), 'AES-OCB': aes('AeadParams'),
    'AES-KW': { ...pair, generateKey: 'AesKeyGenParams', 'get key length': 'AesDerivedKeyParams', wrapKey: null, unwrapKey: null },
    'ChaCha20-Poly1305': { ...pair, encrypt: 'AeadParams', decrypt: 'AeadParams', 'get key length': null },
    cSHAKE128: { digest: 'CShakeParams' }, cSHAKE256: { digest: 'CShakeParams' }, KT128: { digest: 'KangarooTwelveParams' }, KT256: { digest: 'KangarooTwelveParams' },
    TurboSHAKE128: { digest: 'TurboShakeParams' }, TurboSHAKE256: { digest: 'TurboShakeParams' },
    ECDH: { ...ec, deriveBits: 'EcdhKeyDeriveParams' }, ECDSA: { ...ec, sign: 'EcdsaParams', verify: 'EcdsaParams' },
    Ed25519: signs(null), X25519: { ...pair, deriveBits: 'EcdhKeyDeriveParams' }, HKDF: derives('HkdfParams'), PBKDF2: derives('Pbkdf2Params'),
    HMAC: { generateKey: 'HmacKeyGenParams', exportKey: null, importKey: 'HmacImportParams', sign: null, verify: null, 'get key length': 'HmacImportParams' },
    KMAC128: kmac, KMAC256: kmac,
    'ML-DSA-44': signs('ContextParams'), 'ML-DSA-65': signs('ContextParams'), 'ML-DSA-87': signs('ContextParams'), 'ML-KEM-512': hides, 'ML-KEM-768': hides, 'ML-KEM-1024': hides,
    'RSA-OAEP': rsa('encrypt', 'decrypt', 'RsaOaepParams'), 'RSA-PSS': rsa('sign', 'verify', 'RsaPssParams'), 'RSASSA-PKCS1-v1_5': rsa('sign', 'verify', null),
    'SHA-1': { digest: null }, 'SHA-256': { digest: null }, 'SHA-384': { digest: null }, 'SHA-512': { digest: null }, 'SHA3-256': { digest: null }, 'SHA3-384': { digest: null }, 'SHA3-512': { digest: null },
  };
})();
const NAMES = new Map(Object.keys(ALGORITHMS).map((name) => [name.toUpperCase(), name]));
const NORMALIZING = { prefix: 'Failed to normalize algorithm', context: 'passed algorithm' };
const READERS = { __proto__: null };
for (const kind of Object.keys(PARAMETERS)) { PARAMETERS[kind] = PARAMETERS[kind].flat(); READERS[kind] = toDictionary(kind, PARAMETERS[kind]); }
const nameReader = toDictionary('Algorithm', [{ key: 'name', convert: toWebText, needed: true }]);
const algorithmOf = (value, op) => {
  if (typeof value === 'string') value = { name: value };
  const wanted = nameReader(value, NORMALIZING).name, name = /^[\0-\x7f]*$/.test(wanted) ? NAMES.get(wanted.toUpperCase()) : undefined;
  if (name === undefined || !Object.hasOwn(ALGORITHMS[name], op)) cryptoFail('NotSupportedError', 'Unrecognized algorithm name');
  const kind = ALGORITHMS[name][op];
  if (kind === null) return { name };
  const out = READERS[kind](value, NORMALIZING);
  out.name = name;
  for (const { key, convert } of PARAMETERS[kind]) {
    if (out[key] === undefined) continue;
    if (convert === toSource) out[key] = copyOf(out[key]);
    else if (convert === toAlgorithm) {
      out[key] = algorithmOf(out[key], 'digest');
      if (!out[key].name.startsWith('SHA')) cryptoFail('NotSupportedError', `Only SHA hashes are supported in ${kind}`);
    }
  }
  return out;
};
const testAlgorithm = (algorithm, op) => {
  for (const { key, test } of PARAMETERS[ALGORITHMS[algorithm.name][op]] ?? []) if (algorithm[key] !== undefined) test?.(algorithm[key], algorithm);
};
const HASHES = { __proto__: null, 'SHA-1': ['sha1', 20, 512], 'SHA-256': ['sha256', 32, 512], 'SHA-384': ['sha384', 48, 1024], 'SHA-512': ['sha512', 64, 1024], 'SHA3-256': ['sha3-256', 32], 'SHA3-384': ['sha3-384', 48], 'SHA3-512': ['sha3-512', 64] };
const blockOf = (hash) => HASHES[hash.name][2] ?? cryptoFail('NotSupportedError', 'Explicit algorithm length member is required');
const isAES = (name) => name.startsWith('AES'), isRSA = (name) => name.startsWith('RSA'), isEC = (name) => name === 'ECDSA' || name === 'ECDH';

let isWebKey, partsOfKey, keyOfParts;
const plainAlgorithm = (algorithm) => { // without what the program could have changed
  const out = { ...algorithm };
  if (Object.hasOwn(out, 'hash')) out.hash = { name: out.hash.name };
  if (Object.hasOwn(out, 'publicExponent')) out.publicExponent = new Uint8Array(out.publicExponent);
  return out;
};
const KEY = Symbol('key');
class CryptoKey {
  #parts; #algorithm; #usages;
  constructor(token, parts) {
    if (token !== KEY) throw checks.make(TypeError, 'ERR_ILLEGAL_CONSTRUCTOR', 'Illegal constructor');
    this.#parts = parts;
  }
  static {
    isWebKey = (value) => isObject(value) && #parts in value;
    partsOfKey = (key) => key.#parts;
    keyOfParts = ({ type, extractable, algorithm, usages, data }) => new CryptoKey(KEY, { type, extractable: !!extractable, algorithm: plainAlgorithm(algorithm), usages: ALL_USAGES.filter((usage) => usages.includes(usage)), data });
  }
  static #of(key) { if (!isWebKey(key)) throw checks.make(TypeError, 'ERR_INVALID_THIS', 'Value of "this" must be of type CryptoKey'); return key.#parts; }
  get type() { return CryptoKey.#of(this).type; }
  get extractable() { return CryptoKey.#of(this).extractable; }
  get algorithm() { const { algorithm } = CryptoKey.#of(this); return this.#algorithm ??= plainAlgorithm(algorithm); }
  get usages() { const { usages } = CryptoKey.#of(this); return this.#usages ??= [...usages]; }
  [Symbol.for('nodejs.util.inspect.custom')](depth, options, inspect = internal.inspect) {
    if (depth < 0) return this;
    const { type, extractable, algorithm, usages } = CryptoKey.#of(this);
    return `CryptoKey ${inspect({ type, extractable, algorithm: plainAlgorithm(algorithm), usages: [...usages] }, { ...options, depth: options.depth == null ? null : options.depth - 1 })}`;
  }
}
Object.defineProperty(CryptoKey.prototype, Symbol.toStringTag, { value: 'CryptoKey', configurable: true });
const dataOf = (key) => partsOfKey(key).data, copyKey = (key) => keyOfParts(partsOfKey(key));
const SEALS = ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey'];
// The usages of a secret key, or of a public and a private one
const usesOf = (name) => {
  if (name === 'AES-KW') return [['wrapKey', 'unwrapKey']];
  if (isAES(name) || name === 'ChaCha20-Poly1305') return [SEALS];
  if (name === 'HMAC' || name.startsWith('KMAC')) return [['sign', 'verify']];
  if (name === 'RSA-OAEP') return [['encrypt', 'wrapKey'], ['decrypt', 'unwrapKey']];
  if (name === 'ECDH' || name === 'X25519') return [[], ['deriveKey', 'deriveBits']];
  if (name.startsWith('ML-KEM')) return [['encapsulateKey', 'encapsulateBits'], ['decapsulateKey', 'decapsulateBits']];
  if (ALGORITHMS[name].sign !== undefined) return [['verify'], ['sign']];
  return [['deriveKey', 'deriveBits']];
};
const isSecretKind = (name) => usesOf(name).length === 1;
const checkUsages = (name, usages, allowed) => { if (usages.some((usage) => !allowed.includes(usage))) cryptoFail('SyntaxError', `Unsupported key usage for ${name} key`); };
const makeKey = (type, extractable, algorithm, usages, data) => keyOfParts({ type, extractable, algorithm, usages, data });

// DER, as much as keys need: a tag, a length and a body.
const der = (tag, ...parts) => {
  const body = concat(parts), n = body.length;
  const size = n < 128 ? [n] : n < 256 ? [0x81, n] : n < 65536 ? [0x82, n >> 8, n & 255] : [0x83, n >> 16, (n >> 8) & 255, n & 255];
  return concat([Uint8Array.of(tag, ...size), body]);
};
const readDER = (bytes, ...tags) => {
  const out = [];
  for (let at = 0; at < bytes.length;) {
    let size = bytes[at + 1], start = at + 2;
    if (size > 128) { const n = size - 128; size = 0; for (let i = 0; i < n; i++) size = size * 256 + bytes[start + i]; start += n; }
    if (!(start + size <= bytes.length)) cryptoFail('DataError', 'The key is not valid DER');
    out.push({ tag: bytes[at], body: bytes.subarray(start, start + size) });
    at = start + size;
  }
  if (tags.some((tag, i) => out[i]?.tag !== tag)) cryptoFail('DataError', 'The key does not have the parts of its format');
  return out;
};
const integer = (bytes) => {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start++;
  bytes = bytes.subarray(start);
  return der(2, bytes[0] & 128 ? Uint8Array.of(0) : new Uint8Array(0), bytes);
};
const unsigned = (bytes) => (bytes.length > 1 && bytes[0] === 0 ? bytes.subarray(1) : bytes);
const hex = (text) => Uint8Array.fromHex(text);
const VERSION_0 = hex('020100'), RSA_ID = hex('300d06092a864886f70d0101010500');
const CURVES = { __proto__: null,
  'P-256': { size: 32, id: hex('301306072a8648ce3d020106082a8648ce3d030107') }, 'P-384': { size: 48, id: hex('301006072a8648ce3d020106052b81040022') },
  'P-521': { size: 66, id: hex('301006072a8648ce3d020106052b81040023') }, secp256k1: { size: 32, id: hex('301006072a8648ce3d020106052b8104000a') },
  'P-224': { size: 28, id: hex('301006072a8648ce3d020106052b81040021') }, // this and secp256k1 only for node:crypto
  Ed25519: { size: 32, id: hex('300506032b6570') }, X25519: { size: 32, id: hex('300506032b656e') },
  // Of these the secret is the seed; `open` is the size of a public key, `expanded` that of a PKCS #8 key without the seed.
  'ML-DSA-44': { size: 32, open: 1312, expanded: 2588, id: hex('300b0609608648016503040311') }, 'ML-DSA-65': { size: 32, open: 1952, expanded: 4060, id: hex('300b0609608648016503040312') },
  'ML-DSA-87': { size: 32, open: 2592, expanded: 4924, id: hex('300b0609608648016503040313') }, 'ML-KEM-512': { size: 64, open: 800, expanded: 1660, id: hex('300b0609608648016503040401') },
  'ML-KEM-768': { size: 64, open: 1184, expanded: 2428, id: hex('300b0609608648016503040402') }, 'ML-KEM-1024': { size: 64, open: 1568, expanded: 3196, id: hex('300b0609608648016503040403') },
};
const isWeierstrass = (curve) => curve.startsWith('P-') || curve === 'secp256k1', isLattice = (curve) => curve !== null && !!CURVES[curve]?.open;
const isOther = (curve) => curve === 'P-521' || curve === 'secp256k1' || curve === 'P-224', isHidden = (curve) => !['P-256', 'P-384', 'P-521'].includes(curve);
const sameBytes = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);
// A key pair's data: `point` is the public key, `secret` the scalar or seed. RSA has `n` and `e`,
// and `pkcs1` for a private key.
const spkiOf = (data, curve) => (data.n
  ? der(0x30, RSA_ID, der(3, Uint8Array.of(0), der(0x30, integer(data.n), integer(data.e))))
  : der(0x30, CURVES[curve].id, der(3, Uint8Array.of(0), data.point)));
const pkcs8Of = (data, curve) => {
  if (data.pkcs1) return der(0x30, VERSION_0, RSA_ID, der(4, data.pkcs1));
  if (isWeierstrass(curve)) return der(0x30, VERSION_0, CURVES[curve].id, der(4, der(0x30, hex('020101'), der(4, data.secret), der(0xa1, der(3, Uint8Array.of(0), data.point)))));
  return der(0x30, VERSION_0, CURVES[curve].id, der(4, der(isLattice(curve) ? 0x80 : 4, data.secret)));
};
const publicOf = (curve, secret) => {
  try { return new Uint8Array(cryptoNow([isLattice(curve) ? '@pq-public' : isOther(curve) ? '@ec-public' : 'public', curve], secret)); } catch { cryptoFail('DataError', 'The private key is not valid'); }
};
const checkPoint = (curve, point) => {
  if (!isWeierstrass(curve)) { if (point.length !== (CURVES[curve].open ?? 32)) cryptoFail('DataError', 'The public key has the wrong length'); return point; }
  const { size } = CURVES[curve], compressed = point.length === 1 + size && (point[0] === 2 || point[0] === 3);
  if (!compressed && (point.length !== 1 + 2 * size || point[0] !== 4)) cryptoFail('DataError', 'The public key is not a point');
  try {
    if (compressed) return new Uint8Array(cryptoNow(['@ec-expand', curve], point));
    cryptoNow(['@ec-check', curve], point);
    return point;
  } catch { cryptoFail('DataError', 'The public key is not a point of the curve'); }
};
const fromDER = (read) => { try { return read(); } catch (error) { if (error instanceof DOMException) throw error; cryptoFail('DataError', 'The key is not valid'); } };

const outerOf = (bytes, tag = 0x30) => { const all = readDER(bytes, tag); if (all.length !== 1) cryptoFail('DataError', 'There is something after the key'); return all[0]; };
const importers = {
  spki: (bytes, curve) => fromDER(() => {
    const { body } = outerOf(bytes), [id, bits] = readDER(body, 0x30, 3);
    const known = der(id.tag, id.body), value = bits.body.subarray(1);
    if (!curve) {
      if (!sameBytes(known, RSA_ID)) cryptoFail('DataError', 'The key is not an RSA key');
      const [n, e] = readDER(readDER(value)[0].body);
      return { n: unsigned(n.body).slice(), e: unsigned(e.body).slice() };
    }
    if (!sameBytes(known, CURVES[curve].id)) cryptoFail('DataError', `The key is not a ${curve} key`);
    return { point: value.slice() };
  }),
  pkcs8: (bytes, curve) => fromDER(() => {
    const { body } = outerOf(bytes), [, id, octets] = readDER(body, 2, 0x30, 4), known = der(id.tag, id.body);
    if (!curve) {
      if (!sameBytes(known, RSA_ID)) cryptoFail('DataError', 'The key is not an RSA key');
      const [, n, e] = readDER(readDER(octets.body)[0].body);
      return { n: unsigned(n.body).slice(), e: unsigned(e.body).slice(), pkcs1: octets.body.slice() };
    }
    if (!sameBytes(known, CURVES[curve].id)) cryptoFail('DataError', `The key is not a ${curve} key`);
    if (isLattice(curve)) { // the seed alone, or with the key made of it
      const [first] = readDER(octets.body), seed = first.tag === 0x80 ? first : first.tag === 0x30 ? readDER(first.body, 4, 4)[0] : cryptoFail('DataError', 'The key has no seed');
      return { secret: seed.body.slice() };
    }
    return { secret: (isWeierstrass(curve) ? readDER(outerOf(octets.body).body, 2, 4)[1] : outerOf(octets.body, 4)).body.slice() };
  }),
};
const bigOf = (bytes) => BigInt(`0x${bytes.toHex() || '0'}`);
const pairFromJwk = (jwk, curve) => {
  const part = (name) => fromBase64url(jwk[name] ?? cryptoFail('DataError', `The JWK has no ${name}`));
  // A coordinate, as long as the curve wants it
  const coordinate = (name) => {
    const bytes = unsigned(part(name)), { size } = CURVES[curve], out = new Uint8Array(size);
    if (bytes.length > size) cryptoFail('DataError', `The JWK has a wrong ${name}`);
    out.set(bytes, size - bytes.length);
    return out;
  };
  if (!curve) {
    if (jwk.kty !== 'RSA') cryptoFail('DataError', 'The JWK "kty" must be RSA');
    if (jwk.oth !== undefined) cryptoFail('DataError', 'The JWK has more than two primes');
    const data = { n: part('n'), e: part('e') };
    if (jwk.d !== undefined) data.pkcs1 = der(0x30, VERSION_0, integer(data.n), integer(data.e), ...['d', 'p', 'q', 'dp', 'dq', 'qi'].map((name) => integer(part(name))));
    if (data.pkcs1 && bigOf(part('p')) * bigOf(part('q')) !== bigOf(data.n)) cryptoFail('DataError', 'The parts of the JWK do not belong together');
    return data;
  }
  if (isLattice(curve)) {
    if (jwk.kty !== 'AKP' || jwk.alg !== curve) cryptoFail('DataError', `The JWK is not a ${curve} key`);
    return jwk.priv === undefined ? { point: part('pub') } : { point: part('pub'), secret: part('priv') };
  }
  const weierstrass = isWeierstrass(curve);
  if (jwk.kty !== (weierstrass ? 'EC' : 'OKP') || jwk.crv !== curve) cryptoFail('DataError', `The JWK is not a ${curve} key`);
  const data = { point: weierstrass ? concat([Uint8Array.of(4), coordinate('x'), coordinate('y')]) : part('x') };
  if (jwk.d !== undefined) data.secret = part('d');
  return data;
};
const curveIn = (id, lattices) => { // null for RSA; node:crypto has no keys of lattices yet
  const known = der(id.tag, id.body), name = sameBytes(known, RSA_ID) ? null : Object.keys(CURVES).find((curve) => sameBytes(known, CURVES[curve].id));
  return name === undefined || (isLattice(name) && !lattices) ? cryptoFail('NotSupportedError', 'an algorithm or curve that bao does not have') : name;
};
const rsaPrivateOf = (bytes) => { const [, n, e] = readDER(readDER(bytes)[0].body, 2, 2, 2, 2, 2, 2, 2, 2, 2); return { n: unsigned(n.body).slice(), e: unsigned(e.body).slice(), pkcs1: bytes.slice() }; };
const jwkOf = (data, curve, type) => {
  if (data.n) {
    const jwk = { kty: 'RSA', n: base64url(data.n), e: base64url(data.e) };
    if (type === 'private') ['d', 'p', 'q', 'dp', 'dq', 'qi'].forEach((name, i) => { jwk[name] = base64url(unsigned(readDER(readDER(data.pkcs1)[0].body)[i + 3].body)); });
    return jwk;
  }
  if (isLattice(curve)) return { kty: 'AKP', alg: curve, pub: base64url(data.point), ...(type === 'private' && { priv: base64url(data.secret) }) };
  const { size } = CURVES[curve];
  const jwk = isWeierstrass(curve) ? { kty: 'EC', crv: curve, x: base64url(data.point.subarray(1, 1 + size)), y: base64url(data.point.subarray(1 + size)) } : { kty: 'OKP', crv: curve, x: base64url(data.point) };
  if (type === 'private') jwk.d = base64url(data.secret);
  return jwk;
};

// Keys from outside. `data` says what the parts of a key are, see spkiOf.
const checkJwk = (jwk, kty, extractable, usages, use) => {
  const bad = (message = 'Invalid keyData') => cryptoFail('DataError', message), all = (...names) => names.every((name) => jwk[name] !== undefined);
  if (jwk.kty === undefined) bad();
  if (jwk.kty !== kty) bad('Invalid JWK "kty" Parameter');
  if (kty === 'RSA' && (!all('n', 'e') || (all('d') && !all('p', 'q', 'dp', 'dq', 'qi')))) bad();
  if ((kty === 'EC' && !all('crv', 'x', 'y')) || (kty === 'OKP' && !all('crv', 'x')) || (kty === 'oct' && !all('k')) || (kty === 'AKP' && !all('alg', 'pub'))) bad();
  if (usages.length && jwk.use !== undefined && jwk.use !== use) bad('Invalid JWK "use" Parameter');
  if (jwk.key_ops !== undefined) {
    if (new Set(jwk.key_ops).size !== jwk.key_ops.length) bad('Duplicate key operation');
    if (usages.some((usage) => !jwk.key_ops.includes(usage))) bad('Key operations and usage mismatch');
  }
  if (jwk.ext === false && extractable) bad('JWK "ext" Parameter and extractable mismatch');
};
const JWK_ALG = 'JWK "alg" does not match the requested algorithm';
const jwkHash = (hash) => (hash.name === 'SHA-1' ? '1' : hash.name.startsWith('SHA-') ? hash.name.slice(4) : undefined);
const jwkAlg = ({ name, hash, length }) => {
  if (isAES(name)) return `A${length}${name.slice(4)}`;
  if (name === 'ChaCha20-Poly1305') return 'C20P';
  if (name.startsWith('KMAC')) return `K${name.slice(4)}`;
  if (name === 'Ed25519') return name;
  const size = hash && jwkHash(hash);
  if (size === undefined) return undefined;
  if (name === 'RSA-OAEP') return size === '1' ? name : `${name}-${size}`;
  return `${name === 'HMAC' ? 'HS' : name === 'RSA-PSS' ? 'PS' : 'RS'}${size}`;
};
const secretKeyOf = (algorithm, extractable, usages, bytes) => {
  const { name } = algorithm, size = bytes.length * 8, done = (about) => makeKey('secret', extractable, about, usages, bytes);
  const bad = (message = 'Invalid key length') => cryptoFail('DataError', message);
  if (isAES(name)) return size === 128 || size === 192 || size === 256 ? done({ name, length: size }) : bad();
  if (name === 'ChaCha20-Poly1305') return size === 256 ? done({ name }) : bad();
  if (name === 'HMAC' || name.startsWith('KMAC')) {
    if (!size && name === 'HMAC') bad('Zero-length key is not supported');
    const length = algorithm.length ?? size;
    if (Math.ceil(length / 8) !== bytes.length) bad();
    if (length % 8) bytes[bytes.length - 1] &= 0xff << (8 - (length % 8));
    if (name !== 'HMAC') kmacLength(length);
    return done(name === 'HMAC' ? { name, length, hash: algorithm.hash } : { name, length });
  }
  if (extractable) cryptoFail('SyntaxError', `${name} keys are not extractable`);
  return done({ name });
};
const needUsages = (key) => {
  const { type, usages } = partsOfKey(key);
  if (type !== 'public' && !usages.length) cryptoFail('SyntaxError', `Usages cannot be empty when importing a ${type} key.`);
  return key;
};
const rsaAlgorithm = ({ name, hash }, data) => ({ name, modulusLength: data.n.length * 8 - Math.clz32(data.n[0]) + 24, publicExponent: data.e, hash });
// The key for data whose parts are known to be right: of RSA without a curve
const pairKeyOf = (type, data, curve, algorithm, extractable, usages) => {
  const { name, namedCurve } = algorithm, wrong = () => cryptoFail('DataError', 'Invalid key type');
  if (isRSA(name)) return curve === null ? makeKey(type, extractable, rsaAlgorithm(algorithm, data), usages, data) : wrong();
  if (isEC(name)) {
    if (curve === null || !isWeierstrass(curve)) wrong();
    if (curve !== namedCurve) cryptoFail('DataError', 'Named curve mismatch');
    return makeKey(type, extractable, { name, namedCurve }, usages, data);
  }
  return curve === name ? makeKey(type, extractable, { name }, usages, data) : wrong();
};
// The CryptoKey for a KeyObject
const cryptoKeyOf = (type, data, curve, algorithm, extractable, usages) => {
  algorithm = algorithmOf(toAlgorithm(algorithm, placed(NORMALIZING, 'algorithm')), 'importKey');
  usages = toUsages(usages, { prefix: "Failed to execute 'toCryptoKey' on 'KeyObject'", context: 'keyUsages' });
  const { name } = algorithm, uses = usesOf(name);
  testAlgorithm(algorithm, 'importKey');
  if ((uses.length === 1) !== (type === 'secret')) cryptoFail('DataError', 'Invalid key type');
  checkUsages(name, usages, uses.length === 1 || type === 'public' ? uses[0] : uses[1]);
  return needUsages(type === 'secret' ? secretKeyOf(algorithm, extractable, usages, data.slice()) : pairKeyOf(type, data, curve, algorithm, extractable, usages));
};
const noFormat = (name, format) => cryptoFail('NotSupportedError', `Unable to import ${name} using ${format} format`);
const importKey = (format, value, algorithm, extractable, usages) => {
  const { name } = algorithm, uses = usesOf(name), isNew = !isAES(name) && !isRSA(name) && name !== 'HMAC' && name !== 'HKDF' && name !== 'PBKDF2';
  if (uses.length === 1) {
    const mac = uses[0].includes('sign'), derives = uses[0].includes('deriveKey');
    if (mac) testAlgorithm(algorithm, 'importKey');
    checkUsages(name, usages, uses[0]);
    if (format === 'jwk' && !derives) {
      checkJwk(value, 'oct', extractable, usages, mac ? 'sig' : 'enc');
      const key = secretKeyOf(algorithm, extractable, usages, fromBase64url(value.k)), alg = jwkAlg(partsOfKey(key).algorithm);
      if (value.alg !== undefined && alg !== undefined && value.alg !== alg) cryptoFail('DataError', JWK_ALG);
      return needUsages(key);
    }
    if (format !== 'raw-secret' && (format !== 'raw' || isNew || name === 'AES-OCB')) noFormat(name, format);
    return needUsages(secretKeyOf(algorithm, extractable, usages, copyOf(value)));
  }
  if (isEC(name)) testAlgorithm(algorithm, 'importKey');
  const kind = isRSA(name) ? null : isEC(name) ? algorithm.namedCurve : name, lattice = isLattice(kind);
  const isPublic = format === 'jwk' ? value[lattice ? 'priv' : 'd'] === undefined : format !== 'pkcs8' && format !== 'raw-seed';
  const known = format === 'spki' || format === 'pkcs8' || format === 'jwk' || (!isRSA(name) && format === 'raw-public') || (lattice ? format === 'raw-seed' : format === 'raw' && !isRSA(name));
  if (!known) noFormat(name, format);
  checkUsages(name, usages, uses[isPublic ? 0 : 1]);
  let data, curve = kind;
  const reading = (read) => { try { return read(); } catch (error) { if (error?.message === 'Invalid key type') throw error; cryptoFail('DataError', 'Invalid keyData', error); } };
  if (format === 'jwk') {
    checkJwk(value, kind === null ? 'RSA' : lattice ? 'AKP' : isEC(name) ? 'EC' : 'OKP', extractable, usages, uses[1].includes('sign') ? 'sig' : 'enc');
    if (lattice) { if (value.alg !== name) cryptoFail('DataError', 'JWK "alg" Parameter and algorithm name mismatch'); }
    else if (kind !== null && value.crv !== kind) cryptoFail('DataError', isEC(name) ? 'JWK "crv" does not match the requested algorithm' : 'JWK "crv" Parameter and algorithm name mismatch');
    if (value.alg !== undefined && (isRSA(name) ? value.alg !== jwkAlg(algorithm) : name === 'Ed25519' ? value.alg !== name && value.alg !== 'EdDSA' : name === 'ECDSA' && { ES256: 'P-256', ES384: 'P-384', ES512: 'P-521' }[value.alg] !== kind)) cryptoFail('DataError', JWK_ALG);
    data = reading(() => pairFromJwk(value, kind));
  } else {
    value = copyOf(value);
    if (format === 'spki' || format === 'pkcs8') {
      if (format === 'pkcs8' && lattice && value.length === CURVES[kind].expanded) cryptoFail('NotSupportedError', `Importing an ${name.slice(0, 6)} PKCS#8 key without a seed is not supported`);
      [curve, data] = reading(() => {
        const label = format === 'spki' ? 'PUBLIC KEY' : 'PRIVATE KEY', found = curveIn(readDER(outerOf(value).body)[format === 'spki' ? 0 : 1], true);
        return [found, importers[label === 'PUBLIC KEY' ? 'spki' : 'pkcs8'](value, found)];
      });
    } else data = format === 'raw-seed' ? { secret: value } : { point: value };
  }
  if (curve !== null) reading(() => {
    if (data.secret) {
      if (data.secret.length !== CURVES[curve].size) cryptoFail('DataError', 'The private key has the wrong length');
      const point = publicOf(curve, data.secret);
      if (data.point && !sameBytes(point, data.point)) cryptoFail('DataError', 'The public and private parts do not belong together');
      data.point = point;
    } else data.point = checkPoint(curve, data.point);
  });
  return needUsages(pairKeyOf(isPublic ? 'public' : 'private', data, curve, algorithm, extractable, usages));
};
const exportKey = (format, key) => {
  const { type, extractable, algorithm, usages, data } = partsOfKey(key), { name } = algorithm;
  if (!Object.hasOwn(ALGORITHMS[name], 'exportKey')) cryptoFail('NotSupportedError', `${name} key export is not supported`);
  if (!extractable) cryptoFail('InvalidAccessError', 'key is not extractable');
  const curve = isRSA(name) ? null : algorithm.namedCurve ?? name, lattice = isLattice(curve);
  const must = (wanted) => { if (type !== wanted) cryptoFail('InvalidAccessError', `Key must be a ${wanted} key`); return true; };
  const none = () => cryptoFail('NotSupportedError', `Unable to export ${name} ${type} key using ${format} format`);
  if (format === 'jwk') {
    const jwk = { key_ops: [...usages], ext: true }, alg = jwkAlg(algorithm);
    if (alg !== undefined) jwk.alg = alg;
    return Object.assign(jwk, type === 'secret' ? { kty: 'oct', k: base64url(data) } : jwkOf(data, curve, type));
  }
  if (type === 'secret') return format === 'raw-secret' || (format === 'raw' && name !== 'AES-OCB' && (isAES(name) || name === 'HMAC')) ? bufferOf(new Uint8Array(data)) : none();
  if (format === 'spki') return must('public') && bufferOf(spkiOf(data, curve));
  if (format === 'pkcs8') return must('private') && bufferOf(pkcs8Of(data, curve));
  if (curve !== null && (format === 'raw-public' || (format === 'raw' && !lattice))) return must('public') && bufferOf(new Uint8Array(data.point));
  if (lattice && format === 'raw-seed') return must('private') && bufferOf(new Uint8Array(data.secret));
  return none();
};
const generateKey = async (algorithm, extractable, usages) => {
  const { name } = algorithm, uses = usesOf(name);
  checkUsages(name, usages, uses.flat());
  testAlgorithm(algorithm, 'generateKey');
  const some = (list) => { if (!list.length) cryptoFail('SyntaxError', 'Usages cannot be empty when creating a key.'); };
  if (uses.length === 1) {
    const length = isAES(name) ? algorithm.length : name === 'HMAC' ? algorithm.length ?? blockOf(algorithm.hash) : name === 'ChaCha20-Poly1305' ? 256 : algorithm.length ?? +name.slice(4);
    some(usages);
    return secretKeyOf({ ...algorithm, length }, extractable, usages, __bao_random(new Uint8Array(Math.ceil(length / 8))));
  }
  const [open, secret] = uses.map((list) => usages.filter((usage) => list.includes(usage)));
  const pair = (about, publicData, data) => ({ publicKey: makeKey('public', true, about, open, publicData), privateKey: makeKey('private', extractable, about, secret, data) });
  some(secret);
  if (isRSA(name)) {
    const { modulusLength, hash } = algorithm, publicExponent = new Uint8Array(sourceBytes(algorithm.publicExponent)), at = publicExponent.findIndex((byte) => byte);
    if (modulusLength > 16384) failedFor();
    const exponent = publicExponent.slice(at), data = rsaPrivateOf(await cryptoLater(['@rsa-generate', '', modulusLength], exponent));
    return pair({ ...rsaAlgorithm({ name, hash }, data), publicExponent: exponent }, { n: data.n, e: data.e }, data);
  }
  const curve = algorithm.namedCurve ?? name;
  const own = isLattice(curve) ? __bao_random(new Uint8Array(CURVES[curve].size)) : await cryptoLater([isOther(curve) ? '@ec-generate' : 'generate', curve]), point = publicOf(curve, own);
  return pair(curve === name ? { name } : { name, namedCurve: curve }, { point }, { secret: own, point });
};

// Encryption and decryption, also for keys that wrap others
const crypt = async (encrypt, algorithm, key, data) => {
  most('data')(sourceBytes(data));
  const { name, tagLength = 128, additionalData = new Uint8Array(0) } = algorithm, { type, algorithm: about, data: secret } = partsOfKey(key);
  data = copyOf(data);
  if (Object.hasOwn(ALGORITHMS[name], 'encrypt')) testAlgorithm(algorithm, 'encrypt');
  if (name === 'AES-GCM') {
    if (algorithm.iv.length === 12 && tagLength === 128 && secret.length !== 24) return cryptoLater([encrypt ? 'seal' : 'open', 'gcm'], secret, algorithm.iv, additionalData, data);
    return cryptoLater([encrypt ? '@seal' : '@open', 'gcm', tagLength / 8], secret, algorithm.iv, additionalData, data);
  }
  if (name === 'AES-OCB') return cryptoLater([encrypt ? '@seal' : '@open', 'ocb', tagLength / 8], secret, algorithm.iv, additionalData, data);
  if (name === 'ChaCha20-Poly1305') return cryptoLater([encrypt ? '@seal' : '@open', 'chacha'], secret, algorithm.iv, additionalData, data);
  if (name === 'AES-CBC') return cryptoLater(['@cipher', `aes-${secret.length * 8}-cbc`, encrypt ? 1 : 0, 1], secret, algorithm.iv, data);
  if (name === 'AES-CTR') return cryptoLater(['@counter', '', algorithm.length], secret, algorithm.counter, data);
  if (name === 'AES-KW') { if (data.length % 8 || data.length < 16) failedFor(); return cryptoLater([encrypt ? '@wrap' : '@unwrap'], secret, data); }
  if (type !== (encrypt ? 'public' : 'private')) cryptoFail('InvalidAccessError', 'The requested operation is not valid for the provided key');
  return cryptoLater([encrypt ? '@rsa-encrypt' : '@rsa-decrypt', HASHES[about.hash.name][0], 4], encrypt ? keys.rsaPublicOf(secret) : secret.pkcs1, data, algorithm.label ?? new Uint8Array(0));
};
const testBits = ({ name, hash, iterations }, length) => {
  if (length === null) cryptoFail('OperationError', 'length cannot be null');
  if (length % 8) cryptoFail('OperationError', 'length must be a multiple of 8');
  if (name === 'HKDF') { if (length > 255 * HASHES[hash.name][1] * 8) cryptoFail('OperationError', 'length exceeds the maximum derived bit length'); return; }
  if (!iterations) cryptoFail('OperationError', 'iterations cannot be zero');
  if (length && iterations > 2 ** 31 - 1) cryptoFail('OperationError', 'iterations exceeds the implementation limit');
};
const deriveBits = async (algorithm, key, length) => {
  const { name } = algorithm, { type, algorithm: about, data } = partsOfKey(key);
  if (name === 'ECDH' || name === 'X25519') {
    testAlgorithm(algorithm, 'deriveBits');
    if (type !== 'private') cryptoFail('InvalidAccessError', 'baseKey must be a private key');
    const other = partsOfKey(algorithm.public), curve = about.namedCurve ?? name;
    if (other.algorithm.namedCurve !== about.namedCurve) cryptoFail('InvalidAccessError', 'Named curve mismatch');
    const bits = await cryptoLater([isOther(curve) ? '@ec-agree' : 'agree', curve], data.secret, other.data.point);
    if (bits.every((byte) => byte === 0)) failedFor();
    if (length === null) return bits;
    if (Math.ceil(length / 8) > bits.length) cryptoFail('OperationError', 'derived bit length is too small');
    const out = new Uint8Array(bits.subarray(0, Math.ceil(length / 8)));
    if (length % 8) out[out.length - 1] &= 0xff << (8 - (length % 8));
    return out;
  }
  testBits(algorithm, length);
  testAlgorithm(algorithm, 'deriveBits');
  if (!length) return new Uint8Array(0);
  const [hash] = HASHES[algorithm.hash.name], old = hash === 'sha1' || hash.startsWith('sha3') ? '@' : '';
  if (name === 'HKDF') return cryptoLater([`${old}hkdf`, hash, length / 8], data, algorithm.salt, algorithm.info);
  return cryptoLater([length > 8192 ? '@pbkdf2' : `${old}pbkdf2`, hash, length / 8, algorithm.iterations], data, algorithm.salt);
};

// Hashes of the Keccak family that take more than data
const spongeOf = (bits, rounds, suffix, length, ...parts) => cryptoLater(['@sponge', rounds, bits === 128 ? 168 : 136, suffix, length], concat(parts));
const encodedSize = (n, after) => { const bytes = []; do { bytes.unshift(n % 256); n = Math.floor(n / 256); } while (n); if (after) bytes.push(bytes.length); else bytes.unshift(bytes.length); return Uint8Array.from(bytes); };
const labelled = (bytes) => concat([encodedSize(bytes.length * 8), bytes]);
const padded = (rate, ...parts) => { const all = concat([encodedSize(rate), ...parts]), out = new Uint8Array(Math.ceil(all.length / rate) * rate); out.set(all); return out; };
const digestOf = async (algorithm, data) => {
  most('data')(sourceBytes(data));
  testAlgorithm(algorithm, 'digest');
  data = copyOf(data);
  const { name, outputLength, customization = new Uint8Array(0), domainSeparation = 0x1f } = algorithm;
  if (HASHES[name]) return cryptoLater(['hash', HASHES[name][0]], data);
  const bits = +name.slice(-3), rate = bits === 128 ? 168 : 136;
  if (!outputLength) return new Uint8Array(0);
  if (name.startsWith('KT')) return cryptoLater(['@kangaroo', '', rate, outputLength / 8], data, customization);
  if (name.startsWith('Turbo')) return spongeOf(bits, 12, domainSeparation, outputLength / 8, data);
  return spongeOf(bits, 24, 0x1f, outputLength / 8, data);
};
const kmacOf = ({ name, outputLength, customization = new Uint8Array(0) }, secret, data) => {
  const bits = +name.slice(4), rate = bits === 128 ? 168 : 136;
  if (!outputLength) return new Uint8Array(0);
  return spongeOf(bits, 24, 4, outputLength / 8, padded(rate, labelled(__bao_encode('KMAC')), labelled(customization)), padded(rate, labelled(secret)), data, encodedSize(outputLength, true));
};
const signOrVerify = async (algorithm, key, data, signature) => {
  const op = signature === undefined ? 'sign' : 'verify', { type, algorithm: about, data: known } = partsOfKey(key), { name } = algorithm;
  data = copyOf(data);
  if (signature) signature = copyOf(signature);
  if (name === 'HMAC' || name.startsWith('KMAC')) {
    if (name !== 'HMAC') testAlgorithm(algorithm, 'sign');
    const hash = name === 'HMAC' && HASHES[about.hash.name][0], own = hash ? await cryptoLater([hash.startsWith('sha3') ? '@hmac' : 'hmac', hash], known, data) : await kmacOf(algorithm, known, data);
    return signature ? own.length === signature.length && (!own.length || (await cryptoLater(['equal', ''], own, signature))[0] === 1) : own;
  }
  const wanted = signature ? 'public' : 'private';
  if (type !== wanted) cryptoFail('InvalidAccessError', `Key must be a ${wanted} key`);
  testAlgorithm(algorithm, op);
  if (name.startsWith('ML-DSA')) {
    const { context = new Uint8Array(0) } = algorithm;
    return signature ? (await cryptoLater(['@pq-verify', name], known.point, data, signature, context))[0] === 1 : cryptoLater(['@pq-sign', name], known.secret, data, context);
  }
  let head;
  if (name === 'ECDSA') {
    const { namedCurve } = about, [hash] = HASHES[algorithm.hash.name];
    if (signature && signature.length !== 2 * CURVES[namedCurve].size) return false;
    head = [isOther(namedCurve) || hash === 'sha1' || hash.startsWith('sha3') ? `@ec-${op}` : op, namedCurve, hash];
  } else if (name === 'Ed25519') {
    if (signature && signature.length !== 64) return false;
    head = [op, name];
  } else {
    if (algorithm.saltLength > 2 ** 31 - 1) return signature ? false : failedFor();
    head = [`@rsa-${op}`, HASHES[about.hash.name][0], name === 'RSA-PSS' ? algorithm.saltLength : -1]; // it takes SHA-1 and keys of all sizes
  }
  if (!signature) return cryptoLater(head, known.pkcs1 ?? known.secret, data);
  try { return (await cryptoLater(head, known.n ? keys.rsaPublicOf(known) : known.point, data, signature))[0] === 1; } catch { return false; }
};
const keyLength = (algorithm) => {
  const { name, length, hash } = algorithm;
  if (name !== 'HMAC') testAlgorithm(algorithm, 'get key length');
  if (isAES(name)) return length;
  if (name === 'HMAC') { if (length === 0) throw checks.invalidValue('algorithm.length', length, 'must not be zero'); return length ?? blockOf(hash); }
  return name.startsWith('KMAC') ? length ?? +name.slice(4) : name === 'ChaCha20-Poly1305' ? 256 : null;
};
const encapsulate = async (key) => {
  const { type, algorithm: { name }, data } = partsOfKey(key);
  if (type !== 'public') cryptoFail('InvalidAccessError', 'Key must be a public key');
  const both = await cryptoLater(['@pq-seal', name], data.point);
  return { sharedKey: bufferOf(both.slice(-32)), ciphertext: bufferOf(both.slice(0, -32)) };
};
const decapsulate = async (key, text) => {
  const { type, algorithm: { name }, data } = partsOfKey(key);
  if (type !== 'private') cryptoFail('InvalidAccessError', 'Key must be a private key');
  return bufferOf(await cryptoLater(['@pq-open', name], data.secret, copyOf(text)));
};

// The methods: `converters` are for the arguments, `needed` of which must be there. The work begins at once.
const ORDINALS = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th'];
const convertAll = (name, args, needs, converters) => {
  const prefix = `Failed to execute '${name}' on 'SubtleCrypto'`;
  if (args.length < needs) throw wrongFor({ prefix, context: '' }, `${needs} argument${needs === 1 ? '' : 's'} required, but only ${args.length} present.`, 'ERR_MISSING_ARGS');
  return Array.from(converters, (convert, i) => convert(args[i], { prefix, context: `${ORDINALS[i]} argument` }));
};
const run = (self, name, args, needs, converters, work) => {
  try {
    if (self !== theSubtle) throw checks.make(TypeError, 'ERR_INVALID_THIS', 'Value of "this" must be of type SubtleCrypto');
    return Promise.resolve(work(...convertAll(name, args, needs, converters)));
  } catch (error) { return Promise.reject(error); }
};
const mayUse = (algorithm, key, usage, message = `Unable to use this key to ${usage}`, mismatch = 'Key algorithm mismatch', usageFirst = false) => {
  const { algorithm: about, usages } = partsOfKey(key), named = () => { if (about.name !== algorithm.name) cryptoFail('InvalidAccessError', mismatch); };
  if (!usageFirst) named();
  if (!usages.includes(usage)) cryptoFail('InvalidAccessError', message);
  named();
};
const wrapping = (algorithm, one, other) => { try { return algorithmOf(algorithm, one); } catch { return algorithmOf(algorithm, other); } };
const loosened = (value) => { // so that nothing is read through what the program may have put on Object.prototype
  if (isObject(value)) { if (!Array.isArray(value)) Object.setPrototypeOf(value, null); Object.values(value).forEach(loosened); }
  return value;
};
const toBits = (value, at) => (value === null || value === undefined ? null : toLong(value, at));
const isSource = (value) => { if (ArrayBuffer.isView(value)) return true; try { inner.size(value); return true; } catch { return false; } };
const toMaterial = (value, at) => (isSource(value) ? toSource(value, at) : toJwk(value, at));
class SubtleCrypto {
  constructor(token) { if (token !== KEY) throw checks.make(TypeError, 'ERR_ILLEGAL_CONSTRUCTOR', 'Illegal constructor'); }
  static supports(operation, algorithm, more = null) {
    const prefix = "Failed to execute 'supports' on 'SubtleCrypto'";
    [operation, algorithm] = convertAll('supports', arguments, 2, [toWebText, toAlgorithm]);
    const other = more === null || typeof more === 'number' ? undefined : toAlgorithm(more, { prefix, context: '3rd argument' });
    let length = typeof more === 'number' ? toLong(more, { prefix, context: '3rd argument' }) : null;
    if (operation === 'constructor' || !Object.hasOwn(SubtleCrypto.prototype, operation)) return false;
    try {
      if (operation === 'getPublicKey') return usesOf(algorithmOf(algorithm, 'exportKey').name).length === 2;
      if (operation === 'deriveKey' && other !== undefined) {
        if (!canDo('importKey', other)) return false;
        length = keyLength(algorithmOf(other, 'get key length'));
        operation = 'deriveBits';
      } else if (operation === 'wrapKey' && other !== undefined) { if (!canDo('exportKey', other)) return false; }
      else if (operation === 'unwrapKey' && other !== undefined) { if (!canDo('importKey', other)) return false; }
      else if (/^(?:en|de)capsulateKey$/.test(operation) && other !== undefined) {
        algorithmOf(algorithm, 'get shared key length');
        const shared = algorithmOf(other, 'importKey');
        testAlgorithm(shared, 'importKey');
        if (!isSecretKind(shared.name) || (shared.length !== undefined && Math.ceil(shared.length / 8) !== 32)) return false;
      }
      return canDo(operation, algorithm, length);
    } catch { return false; }
  }
  digest(algorithm, data) { return run(this, 'digest', arguments, 2, [toAlgorithm, toSource], async (a, d) => bufferOf(await digestOf(algorithmOf(a, 'digest'), d))); }
  sign(algorithm, key, data) {
    return run(this, 'sign', arguments, 3, [toAlgorithm, toKey, toSource], async (a, k, d) => { a = algorithmOf(a, 'sign'); mayUse(a, k, 'sign'); return bufferOf(await signOrVerify(a, k, d)); });
  }
  verify(algorithm, key, signature, data) {
    return run(this, 'verify', arguments, 4, [toAlgorithm, toKey, toSource, toSource], async (a, k, s, d) => { a = algorithmOf(a, 'verify'); mayUse(a, k, 'verify'); return signOrVerify(a, k, d, s); });
  }
  encrypt(algorithm, key, data) {
    return run(this, 'encrypt', arguments, 3, [toAlgorithm, toKey, toSource], async (a, k, d) => { a = algorithmOf(a, 'encrypt'); mayUse(a, k, 'encrypt'); return bufferOf(await crypt(true, a, k, d)); });
  }
  decrypt(algorithm, key, data) {
    return run(this, 'decrypt', arguments, 3, [toAlgorithm, toKey, toSource], async (a, k, d) => { a = algorithmOf(a, 'decrypt'); mayUse(a, k, 'decrypt'); return bufferOf(await crypt(false, a, k, d)); });
  }
  generateKey(algorithm, extractable, keyUsages) { return run(this, 'generateKey', arguments, 3, [toAlgorithm, toTruth, toUsages], (a, e, u) => generateKey(algorithmOf(a, 'generateKey'), e, u)); }
  importKey(format, keyData, algorithm, extractable, keyUsages) {
    return run(this, 'importKey', arguments, 5, [toFormat, toMaterial, toAlgorithm, toTruth, toUsages], (f, d, a, e, u) => {
      a = algorithmOf(a, 'importKey');
      if ((f === 'jwk') === isSource(d)) throw checks.invalidType('keyData', f === 'jwk' ? 'JsonWebKey' : 'BufferSource', keyData);
      return importKey(f, d, a, e, u);
    });
  }
  exportKey(format, key) { return run(this, 'exportKey', arguments, 2, [toFormat, toKey], exportKey); }
  deriveBits(algorithm, baseKey, length = null) {
    return run(this, 'deriveBits', arguments, 2, [toAlgorithm, toKey, toBits], async (a, k, n) => {
      a = algorithmOf(a, 'deriveBits');
      mayUse(a, k, 'deriveBits', 'baseKey does not have deriveBits usage', undefined, true);
      return bufferOf(await deriveBits(a, k, n));
    });
  }
  deriveKey(algorithm, baseKey, derivedKeyType, extractable, keyUsages) {
    return run(this, 'deriveKey', arguments, 5, [toAlgorithm, toKey, toAlgorithm, toTruth, toUsages], async (a, k, t, e, u) => {
      a = algorithmOf(a, 'deriveBits');
      const made = algorithmOf(t, 'importKey'), sized = algorithmOf(t, 'get key length');
      mayUse(a, k, 'deriveKey', 'baseKey does not have deriveKey usage', undefined, true);
      return importKey('raw-secret', await deriveBits(a, k, keyLength(sized)), made, e, u);
    });
  }
  wrapKey(format, key, wrappingKey, wrapAlgorithm) {
    return run(this, 'wrapKey', arguments, 4, [toFormat, toKey, toKey, toAlgorithm], async (f, k, w, a) => {
      a = wrapping(a, 'wrapKey', 'encrypt');
      mayUse(a, w, 'wrapKey');
      let data = exportKey(f, k);
      if (f === 'jwk') { const text = JSON.stringify(loosened(data)); data = __bao_encode(a.name === 'AES-KW' ? text.padEnd(Math.ceil(text.length / 8) * 8) : text); }
      return bufferOf(await crypt(true, a, w, data));
    });
  }
  unwrapKey(format, wrappedKey, unwrappingKey, unwrapAlgorithm, unwrappedKeyAlgorithm, extractable, keyUsages) {
    return run(this, 'unwrapKey', arguments, 7, [toFormat, toSource, toKey, toAlgorithm, toAlgorithm, toTruth, toUsages], async (f, d, w, a, t, e, u) => {
      a = wrapping(a, 'unwrapKey', 'decrypt');
      const made = algorithmOf(t, 'importKey');
      mayUse(a, w, 'unwrapKey');
      let data = await crypt(false, a, w, d);
      if (f === 'jwk') {
        try { data = toJwk(loosened(JSON.parse(__bao_decode(data, true))), { prefix: 'unwrapKey', context: 'key' }); } catch (error) { cryptoFail('DataError', 'Invalid wrapped JWK key', error); }
        if (data.kty === undefined) cryptoFail('DataError', 'Invalid wrapped JWK key');
      }
      return importKey(f, data, made, e, u);
    });
  }
  getPublicKey(key, keyUsages) {
    return run(this, 'getPublicKey', arguments, 2, [toKey, toUsages], (k, u) => {
      const { type, algorithm, data } = partsOfKey(k);
      if (type !== 'private') cryptoFail(type === 'secret' ? 'NotSupportedError' : 'InvalidAccessError', 'key must be a private key');
      checkUsages(algorithm.name, u, usesOf(algorithm.name)[0]);
      return makeKey('public', true, algorithm, u, data.n ? { n: data.n, e: data.e } : { point: data.point });
    });
  }
  encapsulateBits(encapsulationAlgorithm, encapsulationKey) {
    return run(this, 'encapsulateBits', arguments, 2, [toAlgorithm, toKey], (a, k) => {
      mayUse(algorithmOf(a, 'encapsulate'), k, 'encapsulateBits', 'encapsulationKey does not have encapsulateBits usage', 'key algorithm mismatch');
      return encapsulate(k);
    });
  }
  encapsulateKey(encapsulationAlgorithm, encapsulationKey, sharedKeyAlgorithm, extractable, keyUsages) {
    return run(this, 'encapsulateKey', arguments, 5, [toAlgorithm, toKey, toAlgorithm, toTruth, toUsages], async (a, k, t, e, u) => {
      a = algorithmOf(a, 'encapsulate');
      const made = algorithmOf(t, 'importKey');
      mayUse(a, k, 'encapsulateKey', 'encapsulationKey does not have encapsulateKey usage', 'key algorithm mismatch');
      const { sharedKey, ciphertext } = await encapsulate(k);
      return { ciphertext, sharedKey: importKey('raw-secret', sharedKey, made, e, u) };
    });
  }
  decapsulateBits(decapsulationAlgorithm, decapsulationKey, ciphertext) {
    return run(this, 'decapsulateBits', arguments, 3, [toAlgorithm, toKey, toSource], (a, k, c) => {
      mayUse(algorithmOf(a, 'decapsulate'), k, 'decapsulateBits', 'decapsulationKey does not have decapsulateBits usage', 'key algorithm mismatch');
      return decapsulate(k, c);
    });
  }
  decapsulateKey(decapsulationAlgorithm, decapsulationKey, ciphertext, sharedKeyAlgorithm, extractable, keyUsages) {
    return run(this, 'decapsulateKey', arguments, 6, [toAlgorithm, toKey, toSource, toAlgorithm, toTruth, toUsages], async (a, k, c, t, e, u) => {
      a = algorithmOf(a, 'decapsulate');
      const made = algorithmOf(t, 'importKey');
      mayUse(a, k, 'decapsulateKey', 'decapsulationKey does not have decapsulateKey usage', 'key algorithm mismatch');
      return importKey('raw-secret', await decapsulate(k, c), made, e, u);
    });
  }
  get [Symbol.toStringTag]() { return 'SubtleCrypto'; }
}
const canDo = (op, algorithm, length = null) => {
  op = op.replace(/^((?:en|de)capsulate)(?:Bits|Key)$/, '$1');
  if (op === 'deriveKey') op = 'deriveBits';
  let known;
  try { known = algorithmOf(algorithm, op); testAlgorithm(known, op); } catch { return op === 'wrapKey' ? canDo('encrypt', algorithm) : op === 'unwrapKey' && canDo('decrypt', algorithm); }
  if (op === 'generateKey') return !(known.name === 'HMAC' && known.length === undefined && known.hash.name.startsWith('SHA3'));
  if (op !== 'deriveBits') return true;
  if (known.name === 'HKDF' || known.name === 'PBKDF2') testBits(known, length);
  else if (length > { __proto__: null, 'P-256': 256, 'P-384': 384, 'P-521': 528 }[partsOfKey(known.public).algorithm.namedCurve ?? 'P-256']) return false;
  return true;
};
const theSubtle = new SubtleCrypto(KEY);
class Crypto {
  constructor(token) { if (token !== KEY) throw checks.make(TypeError, 'ERR_ILLEGAL_CONSTRUCTOR', 'Illegal constructor'); }
  static #check(self) { if (self !== theCrypto) throw checks.make(TypeError, 'ERR_INVALID_THIS', 'Value of "this" must be of type Crypto'); }
  get subtle() { Crypto.#check(this); return theSubtle; }
  getRandomValues(array) {
    Crypto.#check(this);
    const prefix = "Failed to execute 'getRandomValues' on 'Crypto'";
    if (!arguments.length) throw wrongFor({ prefix, context: '' }, '1 argument required, but only 0 present.', 'ERR_MISSING_ARGS');
    if (!ArrayBuffer.isView(array)) throw wrongFor({ prefix, context: '1st argument' }, 'is not an ArrayBufferView.');
    let resizable;
    try { resizable = inner.resizable(inner.buffer(array)); } catch { throw wrongFor({ prefix, context: '1st argument' }, 'is a view on a SharedArrayBuffer, which is not allowed.'); }
    if (resizable) throw wrongFor({ prefix, context: '1st argument' }, 'is backed by a resizable ArrayBuffer, which is not allowed.');
    return getRandomValues(array);
  }
  randomUUID() { Crypto.#check(this); return randomUUID(); }
  get [Symbol.toStringTag]() { return 'Crypto'; }
}
const theCrypto = new Crypto(KEY);
// For node:crypto, whose keys say themselves what they are.
const readAnyKey = (bytes, label) => {
  const [{ body }] = readDER(bytes), parts = readDER(body);
  if (label === 'PUBLIC KEY') { const curve = curveIn(parts[0]); return { type: 'public', curve, data: importers.spki(bytes, curve) }; }
  if (label === 'PRIVATE KEY') { const curve = curveIn(parts[1]); return { type: 'private', curve, data: importers.pkcs8(bytes, curve) }; }
  if (label === 'EC PRIVATE KEY') {
    const named = parts.find((part) => part.tag === 0xa0), secret = parts[1].body.slice();
    const curve = named ? ['P-224', 'P-256', 'P-384', 'P-521', 'secp256k1'].find((name) => CURVES[name].id.toHex().endsWith(named.body.toHex())) : { 32: 'P-256', 48: 'P-384', 66: 'P-521' }[secret.length];
    return { type: 'private', curve: curve ?? cryptoFail('NotSupportedError', 'a curve that bao does not have'), data: { secret } };
  }
  if (label === 'RSA PUBLIC KEY' || (label === 'RSA' && parts.length === 2)) return { type: 'public', curve: null, data: { n: unsigned(parts[0].body).slice(), e: unsigned(parts[1].body).slice() } };
  if (label === 'RSA PRIVATE KEY' || label === 'RSA') return { type: 'private', curve: null, data: rsaPrivateOf(bytes) };
  return cryptoFail('NotSupportedError', `a ${label}`);
};
const keys = {
  isOther, isWeierstrass, isLattice, isWebKey, partsOfKey, rsaPrivateOf, integer, cryptoKeyOf,
  dataOf, spkiOf, pkcs8Of, jwkOf, pairFromJwk, readAnyKey, rsaPublicOf: (data) => der(0x30, integer(data.n), integer(data.e)),
  sec1Of: (data, curve) => der(0x30, hex('020101'), der(4, data.secret), der(0xa0, readDER(readDER(CURVES[curve].id)[0].body).slice(1).map(({ tag, body }) => der(tag, body))[0]), der(0xa1, der(3, Uint8Array.of(0), data.point))),
  ecToDER: (raw) => der(0x30, integer(raw.subarray(0, raw.length / 2)), integer(raw.subarray(raw.length / 2))),
  ecFromDER(bytes, curve, size = CURVES[curve].size) {
    try {
      const out = new Uint8Array(size * 2);
      readDER(readDER(bytes)[0].body).forEach(({ body }, i) => { body = unsigned(body); out.set(body, size * (i + 1) - body.length); });
      return out;
    } catch { return null; }
  },
};
Object.assign(internal, { cryptoNow, cryptoLater, cryptoHead, frame, CRYPTO, HASHES, keys, readDER, der });
expose({ crypto: theCrypto, Crypto, CryptoKey, SubtleCrypto });
