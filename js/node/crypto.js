// node:crypto, over the same primitives as crypto.subtle (js/crypto.js).
const { Transform, Writable } = require('stream');
const { cryptoNow, HASHES, fromText, viewOf, keys } = globalThis.__bao_internal;
const coded = (code, message, Type = Error) => Object.assign(new Type(message), { code });
const bytesOf = (data, encoding) => {
  if (typeof data === 'string') return fromText(data, encoding && encoding !== 'buffer' ? encoding : 'utf8');
  if (data instanceof KeyObject) return data.export();
  return viewOf(data);
};
const buffer = (bytes) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const encode = (bytes, encoding) => (encoding && encoding !== 'buffer' ? buffer(bytes).toString(encoding) : buffer(bytes));
const SIZES = { md5: [16, 64], sha1: [20, 64], sha256: [32, 64], sha384: [48, 128], sha512: [64, 128], 'sha3-256': [32, 136], 'sha3-384': [48, 104], 'sha3-512': [64, 72] };
const hashName = (name) => {
  const known = String(name).toLowerCase().replace(/^rsa-/, '').replace(/^sha-(\d)/, 'sha$1');
  if (!(known in SIZES)) throw coded('ERR_CRYPTO_INVALID_DIGEST', 'Digest method not supported');
  return known;
};
// Synchronous work given to a callback, as Node's asynchronous forms are.
const deferred = (run) => (...args) => {
  const callback = args.pop();
  if (typeof callback !== 'function') throw coded('ERR_INVALID_ARG_TYPE', 'The "callback" argument must be of type function.', TypeError);
  let answer, error = null;
  try { answer = run(...args); } catch (failed) { error = failed; }
  setImmediate(() => (error ? callback(error) : callback(null, answer)));
};

class Digest extends Transform {
  #parts = []; #finish; #done = false;
  constructor(finish, options) { super(options); this.#finish = finish; }
  update(data, encoding) {
    if (this.#done) throw coded('ERR_CRYPTO_HASH_FINALIZED', 'Digest already called');
    this.#parts.push(bytesOf(data, encoding).slice());
    return this;
  }
  digest(encoding) {
    if (this.#done) throw coded('ERR_CRYPTO_HASH_FINALIZED', 'Digest already called');
    this.#done = true;
    return encode(this.#finish(Buffer.concat(this.#parts)), encoding);
  }
  copy() {
    if (this.#done) throw coded('ERR_CRYPTO_HASH_FINALIZED', 'Digest already called');
    const copy = new this.constructor(this.#finish);
    copy.#parts = [...this.#parts];
    return copy;
  }
  _transform(chunk, encoding, callback) { this.update(chunk, encoding); callback(); }
  _flush(callback) { this.push(this.digest()); callback(); }
}
class Hash extends Digest {}
class Hmac extends Digest {}
const createHash = (name, options) => { const known = hashName(name); return new Hash((data) => cryptoNow(['hash', known], data), options); };
const createHmac = (name, key, options) => { const known = hashName(name), secret = bytesOf(key).slice(); return new Hmac((data) => cryptoNow(['hmac', known], secret, data), options); };
const hash = (name, data, encoding = 'hex') => encode(cryptoNow(['hash', hashName(name)], bytesOf(data)), encoding);

const randomBytes = (size, callback) => {
  if (!Number.isInteger(size) || size < 0 || size > 2 ** 31 - 1) throw coded('ERR_OUT_OF_RANGE', `The value of "size" is out of range. Received ${size}`, RangeError);
  const make = () => randomFillSync(Buffer.alloc(size));
  return callback ? deferred(make)(callback) : make();
};
const randomFillSync = (target, offset = 0, size) => {
  const bytes = viewOf(target).subarray(offset, size === undefined ? undefined : offset + size);
  for (let at = 0; at < bytes.length; at += 65536) __bao_random(bytes.subarray(at, at + 65536));
  return target;
};
const randomInt = (min, max, callback) => {
  if (max === undefined || typeof max === 'function') [min, max, callback] = [0, min, max];
  const range = max - min;
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || !(range > 0 && range < 2 ** 48)) throw coded('ERR_OUT_OF_RANGE', 'The value of "max" is out of range.', RangeError);
  const make = () => {
    const limit = 2 ** 48 - (2 ** 48 % range);
    while (true) { const n = randomFillSync(Buffer.alloc(6)).readUIntBE(0, 6); if (n < limit) return min + (n % range); }
  };
  return callback ? deferred(make)(callback) : make();
};
const timingSafeEqual = (a, b) => {
  [a, b] = [viewOf(a), viewOf(b)];
  if (a.length !== b.length) throw coded('ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH', 'Input buffers must have the same byte length', RangeError);
  return cryptoNow(['equal', ''], a, b)[0] === 1;
};

const pbkdf2Sync = (password, salt, iterations, length, name) => {
  const known = hashName(name);
  password = bytesOf(password);
  salt = bytesOf(salt);
  if (['sha256', 'sha384', 'sha512'].includes(known) && length > 0 && length <= 1024) return buffer(cryptoNow(['pbkdf2', known, length, iterations], password, salt));
  const out = [];
  for (let block = 1, size = 0; size < length; block++) {
    const number = Buffer.alloc(4);
    number.writeUInt32BE(block);
    let last = cryptoNow(['hmac', known], password, Buffer.concat([salt, number]));
    const sum = last.slice();
    for (let i = 1; i < iterations; i++) { last = cryptoNow(['hmac', known], password, last); for (let k = 0; k < sum.length; k++) sum[k] ^= last[k]; }
    out.push(sum);
    size += sum.length;
  }
  return Buffer.concat(out).subarray(0, length);
};
const scryptSync = (password, salt, length, options = {}) => {
  const n = options.N ?? options.cost ?? 16384, r = options.r ?? options.blockSize ?? 8, p = options.p ?? options.parallelization ?? 1;
  if (128 * n * r > (options.maxmem ?? 32 * 1024 * 1024)) throw coded('ERR_CRYPTO_INVALID_SCRYPT_PARAMS', 'Invalid scrypt params: memory limit exceeded', RangeError);
  if (length === 0) return Buffer.alloc(0);
  try { return buffer(cryptoNow(['scrypt', '', length, n, r, p], bytesOf(password), bytesOf(salt))); } catch { throw coded('ERR_CRYPTO_INVALID_SCRYPT_PARAMS', 'Invalid scrypt params', RangeError); }
};
const hkdfSync = (name, key, salt, info, length) => {
  const known = hashName(name), [size] = SIZES[known];
  if (length > 255 * size) throw coded('ERR_CRYPTO_INVALID_KEYLEN', 'Invalid key length', RangeError);
  const start = bytesOf(salt), extracted = cryptoNow(['hmac', known], start.length ? start : new Uint8Array(size), bytesOf(key)), out = [];
  for (let i = 1, last = new Uint8Array(0); (i - 1) * size < length; i++) out.push(last = cryptoNow(['hmac', known], extracted, Buffer.concat([last, bytesOf(info), Uint8Array.of(i)])));
  return new Uint8Array(Buffer.concat(out).subarray(0, length)).buffer;
};

// ---- Keys. The data is what js/crypto.js uses: n and e (and pkcs1) for RSA, else point and secret.
const KINDS = { 'P-256': 'ec', 'P-384': 'ec', Ed25519: 'ed25519', X25519: 'x25519' }, CURVE_NAMES = { 'P-256': 'prime256v1', 'P-384': 'secp384r1' };
const curveNamed = (name) => ({ prime256v1: 'P-256', secp256r1: 'P-256', 'p-256': 'P-256', secp384r1: 'P-384', 'p-384': 'P-384' })[String(name).toLowerCase()];
class KeyObject {
  #type; #data; #curve;
  constructor(type, data, curve) { this.#type = type; this.#data = data; this.#curve = curve; }
  static parts(key) { return { data: key.#data, curve: key.#curve }; }
  static from(key) { return key.type === 'secret' ? createSecretKey(keys.dataOf(key)) : new KeyObject(key.type, keys.dataOf(key), key.algorithm.name.startsWith('RSA') ? null : key.algorithm.namedCurve ?? key.algorithm.name); }
  get type() { return this.#type; }
  get asymmetricKeyType() { return this.#type === 'secret' ? undefined : this.#curve ? KINDS[this.#curve] : 'rsa'; }
  get asymmetricKeyDetails() {
    if (this.#type === 'secret') return undefined;
    if (this.#curve) return CURVE_NAMES[this.#curve] ? { namedCurve: CURVE_NAMES[this.#curve] } : {};
    const { n, e } = this.#data;
    return { modulusLength: n.length * 8 - Math.clz32(n[0]) + 24, publicExponent: BigInt(`0x${e.toHex()}`) };
  }
  get symmetricKeySize() { return this.#type === 'secret' ? this.#data.length : undefined; }
  export(options = {}) {
    const data = this.#data;
    if (this.#type === 'secret') return options.format === 'jwk' ? { kty: 'oct', k: buffer(data).toString('base64url') } : Buffer.from(data);
    if (options.format === 'jwk') return keys.jwkOf(data, this.#curve, this.#type);
    let bytes, label;
    if (this.#type === 'public') [bytes, label] = options.type === 'pkcs1' ? [keys.rsaPublicOf(data), 'RSA PUBLIC KEY'] : [keys.spkiOf(data, this.#curve), 'PUBLIC KEY'];
    else if (options.type === 'pkcs1') [bytes, label] = [data.pkcs1, 'RSA PRIVATE KEY'];
    else if (options.type === 'sec1') [bytes, label] = [keys.sec1Of(data, this.#curve), 'EC PRIVATE KEY'];
    else [bytes, label] = [keys.pkcs8Of(data, this.#curve), 'PRIVATE KEY'];
    if (options.cipher) throw coded('ERR_FEATURE_UNAVAILABLE_ON_PLATFORM', 'bao cannot encrypt keys yet');
    return options.format === 'der' ? buffer(bytes) : `-----BEGIN ${label}-----\n${buffer(bytes).toString('base64').replace(/.{1,64}/g, '$&\n')}-----END ${label}-----\n`;
  }
  equals(other) { return this.#type === other.type && Buffer.compare(this.export({ format: 'der' }), other.export({ format: 'der' })) === 0; }
}
const partsOf = KeyObject.parts;
Reflect.deleteProperty(KeyObject, 'parts');
const createSecretKey = (key, encoding) => new KeyObject('secret', bytesOf(key, encoding).slice());

const unsupported = (why) => coded('ERR_OSSL_UNSUPPORTED', `error:1E08010C:DECODER routines::unsupported${why ? ` (${why})` : ''}`);
const readKey = (input) => {
  if (input instanceof KeyObject) return input;
  if (input instanceof CryptoKey) return KeyObject.from(input);
  const options = typeof input === 'string' || ArrayBuffer.isView(input) || input instanceof ArrayBuffer ? { key: input } : input ?? {};
  let { key, format, type } = options;
  if (key instanceof KeyObject || key instanceof CryptoKey) return readKey(key);
  try {
    if (format === 'jwk') {
      const curve = key.kty === 'RSA' ? null : key.crv, data = keys.pairFromJwk(key, curve);
      return new KeyObject(data.secret || data.pkcs1 ? 'private' : 'public', data, curve);
    }
    let bytes = bytesOf(key ?? '', options.encoding), label = { spki: 'PUBLIC KEY', pkcs8: 'PRIVATE KEY', pkcs1: 'RSA', sec1: 'EC PRIVATE KEY' }[type];
    if (format !== 'der') {
      const pem = /-----BEGIN ([A-Z0-9 ]+)-----([^]*?)-----END \1-----/.exec(buffer(bytes).toString('latin1'));
      if (!pem) throw unsupported();
      label = pem[1];
      if (label.includes('ENCRYPTED') || pem[2].includes('ENCRYPTED')) throw unsupported('encrypted keys');
      bytes = Buffer.from(pem[2], 'base64');
    }
    const { data, curve, type: found } = keys.readAnyKey(bytes, label);
    if (data.secret && !data.point) data.point = cryptoNow(['public', curve], data.secret);
    return new KeyObject(found, data, curve);
  } catch (error) { throw error.code && typeof error.code === 'string' ? error : unsupported(error.message); }
};
const createPrivateKey = (input) => {
  const key = readKey(input);
  if (key.type !== 'private') throw unsupported('not a private key');
  return key;
};
const createPublicKey = (input) => {
  const key = readKey(input);
  if (key.type === 'secret') throw coded('ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE', 'Invalid key object type secret, expected private.', TypeError);
  if (key.type === 'public') return key;
  const { data, curve } = partsOf(key);
  return new KeyObject('public', data.n ? { n: data.n, e: data.e } : { point: data.point }, curve);
};

// ---- Signatures
const constants = { RSA_PKCS1_PADDING: 1, RSA_NO_PADDING: 3, RSA_PKCS1_OAEP_PADDING: 4, RSA_PKCS1_PSS_PADDING: 6, RSA_PSS_SALTLEN_DIGEST: -1, RSA_PSS_SALTLEN_MAX_SIGN: -2, RSA_PSS_SALTLEN_AUTO: -2 };
const strongName = (name) => {
  const known = hashName(name ?? 'sha256');
  if (!['sha256', 'sha384', 'sha512'].includes(known)) throw coded('ERR_CRYPTO_INVALID_DIGEST', `bao does not support signatures with ${known}`);
  return known;
};
const signatureOf = (op, name, key, options) => {
  const { data, curve } = partsOf(key);
  if (curve === 'Ed25519') return [op, curve];
  if (curve === 'X25519') throw coded('ERR_OSSL_EVP_OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE', 'operation not supported for this keytype');
  const known = strongName(name);
  if (curve) return [op, curve, known];
  if ((options.padding ?? 1) === 1) return [op, 'RSA', known];
  let salt = options.saltLength ?? (op === 'sign' ? -2 : SIZES[known][0]);
  if (salt === -1) salt = SIZES[known][0];
  if (salt === -2) salt = op === 'sign' ? data.n.length - SIZES[known][0] - 2 : SIZES[known][0];
  return [op, 'PSS', known, salt];
};
const sign = (name, data, input, callback) => {
  if (callback) return deferred(sign)(name, data, input, callback);
  const key = createPrivateKey(input), options = input?.key ? input : {}, parts = partsOf(key).data;
  const signature = cryptoNow(signatureOf('sign', name, key, options), parts.pkcs1 ?? parts.secret, bytesOf(data));
  return buffer(key.asymmetricKeyType === 'ec' && options.dsaEncoding !== 'ieee-p1363' ? keys.ecToDER(signature) : signature);
};
const verify = (name, data, input, signature, callback) => {
  if (callback) return deferred(verify)(name, data, input, signature, callback);
  const key = createPublicKey(input), options = input?.key ? input : {}, { data: parts, curve } = partsOf(key);
  signature = bytesOf(signature);
  if (key.asymmetricKeyType === 'ec' && options.dsaEncoding !== 'ieee-p1363') signature = keys.ecFromDER(signature, curve);
  if (!signature || (curve === 'Ed25519' && signature.length !== 64)) return false;
  return cryptoNow(signatureOf('verify', name, key, options), parts.n ?? parts.point, bytesOf(data), signature, parts.e ?? new Uint8Array(0))[0] === 1;
};
class Signer extends Writable {
  #name; #parts = [];
  constructor(name) { super(); this.#name = strongName(name); }
  update(data, encoding) { this.#parts.push(bytesOf(data, encoding).slice()); return this; }
  _write(chunk, encoding, callback) { this.update(chunk, encoding); callback(); }
  get signed() { return [this.#name, Buffer.concat(this.#parts)]; }
}
class Sign extends Signer { sign(key, encoding) { return encode(sign(...this.signed, key), encoding); } }
class Verify extends Signer { verify(key, signature, encoding) { return verify(...this.signed, key, bytesOf(signature, encoding)); } }

const generateKeyPairSync = (kind, options = {}) => {
  const curve = { ec: curveNamed(options.namedCurve), ed25519: 'Ed25519', x25519: 'X25519' }[kind];
  if (!curve) throw coded('ERR_FEATURE_UNAVAILABLE_ON_PLATFORM', `bao cannot make ${kind} keys${kind === 'ec' ? ` on ${options.namedCurve}` : ''} yet`);
  const secret = cryptoNow(['generate', curve]), privateKey = new KeyObject('private', { secret, point: cryptoNow(['public', curve], secret) }, curve), publicKey = createPublicKey(privateKey);
  return { publicKey: options.publicKeyEncoding ? publicKey.export(options.publicKeyEncoding) : publicKey, privateKey: options.privateKeyEncoding ? privateKey.export(options.privateKeyEncoding) : privateKey };
};
const generateKeyPair = (kind, options, callback) => {
  if (typeof options === 'function') [options, callback] = [{}, options];
  deferred(generateKeyPairSync)(kind, options, (error, pair) => (error ? callback(error) : callback(null, pair.publicKey, pair.privateKey)));
};
generateKeyPair[Symbol.for('nodejs.util.promisify.custom')] = async (kind, options) => generateKeyPairSync(kind, options);
const generateKeySync = (kind, { length }) => createSecretKey(randomBytes(length / 8));
const diffieHellman = ({ privateKey, publicKey }) => buffer(cryptoNow(['agree', partsOf(privateKey).curve], partsOf(privateKey).data.secret, partsOf(publicKey).data.point));

// ---- AES-GCM. Its result is only known to be right at the end, so `final` gives all of it.
class Gcm extends Transform {
  #op; #key; #iv; #extra = []; #parts = []; #tag; #done = false;
  constructor(op, name, key, iv, options) {
    super(options);
    const bits = { 'aes-128-gcm': 128, 'aes-256-gcm': 256, 'id-aes128-gcm': 128, 'id-aes256-gcm': 256 }[String(name).toLowerCase()];
    if (!bits) throw coded('ERR_CRYPTO_UNKNOWN_CIPHER', `Unknown cipher (bao has aes-128-gcm and aes-256-gcm, not ${name})`);
    this.#op = op;
    this.#key = bytesOf(key).slice();
    this.#iv = bytesOf(iv).slice();
    if (this.#key.length * 8 !== bits) throw coded('ERR_CRYPTO_INVALID_KEYLEN', 'Invalid key length', RangeError);
    if (this.#iv.length !== 12) throw coded('ERR_CRYPTO_INVALID_IV', 'Invalid initialization vector (bao needs 12 bytes)', TypeError);
  }
  setAAD(data, options) { this.#extra.push(bytesOf(data, options?.encoding).slice()); return this; }
  setAutoPadding() { return this; }
  setAuthTag(tag, encoding) { this.#tag = bytesOf(tag, encoding).slice(); return this; }
  getAuthTag() {
    if (!this.#done) throw coded('ERR_CRYPTO_INVALID_STATE', 'Invalid state for operation getAuthTag');
    return buffer(this.#tag);
  }
  update(data, from, to) { this.#parts.push(bytesOf(data, from).slice()); return encode(new Uint8Array(0), to); }
  final(encoding) {
    if (this.#done) throw coded('ERR_CRYPTO_INVALID_STATE', 'Unsupported state');
    this.#done = true;
    if (this.#op === 'open' && this.#tag?.length !== 16) throw coded('ERR_CRYPTO_INVALID_AUTH_TAG', 'Unsupported state or unable to authenticate data');
    const data = Buffer.concat(this.#op === 'open' ? [...this.#parts, this.#tag] : this.#parts);
    let out;
    try { out = cryptoNow([this.#op, 'gcm'], this.#key, this.#iv, Buffer.concat(this.#extra), data); } catch { throw new Error('Unsupported state or unable to authenticate data'); }
    if (this.#op === 'seal') { this.#tag = out.slice(-16); out = out.subarray(0, -16); }
    return encode(out, encoding);
  }
  _transform(chunk, encoding, callback) { this.update(chunk, encoding); callback(); }
  _flush(callback) { try { this.push(this.final()); callback(); } catch (error) { callback(error); } }
}

module.exports = {
  createHash, createHmac, hash, getHashes: () => ['md5', 'sha1', 'sha256', 'sha384', 'sha512', 'sha3-256', 'sha3-384', 'sha3-512'], getCiphers: () => ['aes-128-gcm', 'aes-256-gcm'],
  getCurves: () => Object.values(CURVE_NAMES), randomBytes, pseudoRandomBytes: randomBytes, randomFillSync,
  randomFill(target, ...rest) { const callback = rest.pop(); deferred(() => randomFillSync(target, ...rest))(callback); },
  randomInt, randomUUID: () => crypto.randomUUID(), timingSafeEqual, pbkdf2Sync, pbkdf2: deferred(pbkdf2Sync), hkdfSync, hkdf: deferred(hkdfSync),
  scryptSync, scrypt: (password, salt, length, options, callback) => (callback ? deferred(scryptSync)(password, salt, length, options, callback) : deferred(scryptSync)(password, salt, length, options)),
  KeyObject, createSecretKey, createPrivateKey, createPublicKey, sign, verify, createSign: (name) => new Sign(name), createVerify: (name) => new Verify(name), Sign, Verify, Hash, Hmac,
  generateKeyPairSync, generateKeyPair, generateKeySync, diffieHellman, createCipheriv: (...args) => new Gcm('seal', ...args), createDecipheriv: (...args) => new Gcm('open', ...args),
  constants, webcrypto: crypto, subtle: crypto.subtle, getRandomValues: (view) => crypto.getRandomValues(view), getFips: () => 0,
};
