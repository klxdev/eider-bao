// node:crypto, over the same primitives as crypto.subtle (js/crypto.js).
const { Transform, Writable } = require('stream');
const { cryptoNow, HASHES, fromText, viewOf, keys } = globalThis.__bao_internal;
const coded = (code, message, Type = Error) => Object.assign(new Type(message), { code });
const bytesOf = (data, encoding) => {
  if (typeof data === 'string') return fromText(data, encoding && encoding !== 'buffer' ? encoding : 'utf8');
  if (data instanceof KeyObject) return data.export();
  return viewOf(data);
};
// `slice` of a Buffer shares its bytes.
const copyOf = (data, encoding) => new Uint8Array(bytesOf(data, encoding));
const buffer = (bytes) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const encode = (bytes, encoding) => (encoding && encoding !== 'buffer' ? buffer(bytes).toString(encoding) : buffer(bytes));
const SIZES = { __proto__: null, md5: [16, 64], sha1: [20, 64], sha256: [32, 64], sha384: [48, 128], sha512: [64, 128], 'sha3-256': [32, 136], 'sha3-384': [48, 104], 'sha3-512': [64, 72] };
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
    this.#parts.push(copyOf(data, encoding));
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
const createHmac = (name, key, options) => { const known = hashName(name), secret = copyOf(key); return new Hmac((data) => cryptoNow(['hmac', known], secret, data), options); };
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
const KINDS = { 'P-256': 'ec', 'P-384': 'ec', 'P-521': 'ec', secp256k1: 'ec', Ed25519: 'ed25519', X25519: 'x25519' }, CURVE_NAMES = { 'P-256': 'prime256v1', 'P-384': 'secp384r1', 'P-521': 'secp521r1', secp256k1: 'secp256k1' };
const curveNamed = (name) => ({ prime256v1: 'P-256', secp256r1: 'P-256', 'p-256': 'P-256', secp384r1: 'P-384', 'p-384': 'P-384', secp521r1: 'P-521', 'p-521': 'P-521', secp256k1: 'secp256k1' })[String(name).toLowerCase()];
const publicPoint = (curve, secret) => cryptoNow([keys.isOther(curve) ? '@ec-public' : 'public', curve], secret);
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
const createSecretKey = (key, encoding) => new KeyObject('secret', copyOf(key, encoding));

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
    if (data.secret && !data.point) data.point = publicPoint(curve, data.secret);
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
const signatureOf = (op, name, key, options) => {
  const { data, curve } = partsOf(key);
  if (curve === 'Ed25519') return [op, curve];
  if (curve === 'X25519') throw coded('ERR_OSSL_EVP_OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE', 'operation not supported for this keytype');
  const known = hashName(name ?? 'sha256');
  if (curve) return [keys.isOther(curve) || !['sha256', 'sha384', 'sha512'].includes(known) ? `@ec-${op}` : op, curve, known];
  if ((options.padding ?? 1) === 1) return [`@rsa-${op}`, known, -1];
  let salt = options.saltLength ?? (op === 'sign' ? -2 : SIZES[known][0]);
  if (salt === -1) salt = SIZES[known][0];
  if (salt === -2) salt = op === 'sign' ? data.n.length - SIZES[known][0] - 2 : SIZES[known][0];
  return [`@rsa-${op}`, known, salt];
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
  return cryptoNow(signatureOf('verify', name, key, options), parts.n ? keys.rsaPublicOf(parts) : parts.point, bytesOf(data), signature)[0] === 1;
};
class Signer extends Writable {
  #name; #parts = [];
  constructor(name) { super(); this.#name = hashName(name); }
  update(data, encoding) { this.#parts.push(copyOf(data, encoding)); return this; }
  _write(chunk, encoding, callback) { this.update(chunk, encoding); callback(); }
  get signed() { return [this.#name, Buffer.concat(this.#parts)]; }
}
class Sign extends Signer { sign(key, encoding) { return encode(sign(...this.signed, key), encoding); } }
class Verify extends Signer { verify(key, signature, encoding) { return verify(...this.signed, key, bytesOf(signature, encoding)); } }

const generateKeyPairSync = (kind, options = {}) => {
  const given = (publicKey, privateKey) => ({ publicKey: options.publicKeyEncoding ? publicKey.export(options.publicKeyEncoding) : publicKey, privateKey: options.privateKeyEncoding ? privateKey.export(options.privateKeyEncoding) : privateKey });
  if (kind === 'rsa' || kind === 'rsa-pss') {
    const { modulusLength, publicExponent = 65537 } = options;
    if (!Number.isInteger(modulusLength)) throw coded('ERR_INVALID_ARG_TYPE', 'The "options.modulusLength" property must be of type number.', TypeError);
    const e = Buffer.alloc(4);
    e.writeUInt32BE(publicExponent);
    const privateKey = new KeyObject('private', keys.rsaPrivateOf(cryptoNow(['@rsa-generate', '', modulusLength], e)), null);
    return given(createPublicKey(privateKey), privateKey);
  }
  const curve = { ec: curveNamed(options.namedCurve), ed25519: 'Ed25519', x25519: 'X25519' }[kind];
  if (!curve) throw coded('ERR_FEATURE_UNAVAILABLE_ON_PLATFORM', `bao cannot make ${kind} keys${kind === 'ec' ? ` on ${options.namedCurve}` : ''} yet`);
  const secret = cryptoNow([keys.isOther(curve) ? '@ec-generate' : 'generate', curve]), privateKey = new KeyObject('private', { secret, point: publicPoint(curve, secret) }, curve);
  return given(createPublicKey(privateKey), privateKey);
};
const generateKeyPair = (kind, options, callback) => {
  if (typeof options === 'function') [options, callback] = [{}, options];
  deferred(generateKeyPairSync)(kind, options, (error, pair) => (error ? callback(error) : callback(null, pair.publicKey, pair.privateKey)));
};
generateKeyPair[Symbol.for('nodejs.util.promisify.custom')] = async (kind, options) => generateKeyPairSync(kind, options);
const generateKeySync = (kind, { length }) => createSecretKey(randomBytes(length / 8));
const diffieHellman = ({ privateKey, publicKey }) => buffer(cryptoNow([keys.isOther(partsOf(privateKey).curve) ? '@ec-agree' : 'agree', partsOf(privateKey).curve], partsOf(privateKey).data.secret, partsOf(publicKey).data.point));

// ---- AES-GCM. Its result is only known to be right at the end, so `final` gives all of it.
class Gcm extends Transform {
  #op; #key; #iv; #extra = []; #parts = []; #tag; #size; #done = false;
  constructor(op, name, key, iv, options) {
    super(options);
    const bits = Number(/\d{3}/.exec(name)[0]);
    this.#op = op;
    this.#key = copyOf(key);
    this.#iv = copyOf(iv);
    if (this.#key.length * 8 !== bits) throw coded('ERR_CRYPTO_INVALID_KEYLEN', 'Invalid key length', RangeError);
    if (!this.#iv.length) throw coded('ERR_CRYPTO_INVALID_IV', 'Invalid initialization vector', TypeError);
    this.#size = options?.authTagLength ?? 16;
  }
  setAAD(data, options) { this.#extra.push(copyOf(data, options?.encoding)); return this; }
  setAutoPadding() { return this; }
  setAuthTag(tag, encoding) { this.#tag = copyOf(tag, encoding); return this; }
  getAuthTag() {
    if (!this.#done) throw coded('ERR_CRYPTO_INVALID_STATE', 'Invalid state for operation getAuthTag');
    return buffer(this.#tag);
  }
  update(data, from, to) { this.#parts.push(copyOf(data, from)); return encode(new Uint8Array(0), to); }
  final(encoding) {
    if (this.#done) throw coded('ERR_CRYPTO_INVALID_STATE', 'Unsupported state');
    this.#done = true;
    if (this.#op === 'open' && ![4, 8, 12, 13, 14, 15, 16].includes(this.#tag?.length)) throw coded('ERR_CRYPTO_INVALID_AUTH_TAG', 'Unsupported state or unable to authenticate data');
    const data = Buffer.concat(this.#op === 'open' ? [...this.#parts, this.#tag] : this.#parts);
    let out;
    try { out = cryptoNow([`@${this.#op}`, 'gcm', this.#op === 'open' ? this.#tag.length : this.#size], this.#key, this.#iv, Buffer.concat(this.#extra), data); } catch { throw new Error('Unsupported state or unable to authenticate data'); }
    if (this.#op === 'seal') { this.#tag = out.slice(-this.#size); out = out.subarray(0, -this.#size); }
    return encode(out, encoding);
  }
  _transform(chunk, encoding, callback) { this.update(chunk, encoding); callback(); }
  _flush(callback) { try { this.push(this.final()); callback(); } catch (error) { callback(error); } }
}

// ---- AES-CBC, -CTR and -ECB. Whole blocks go to the host as they come; `#iv` is what the next
// ones need.
class Blocks extends Transform {
  #encrypt; #name; #mode; #key; #iv; #left = Buffer.alloc(0); #padding = true; #done = false;
  constructor(encrypt, name, key, iv, options) {
    super(options);
    this.#encrypt = encrypt;
    this.#name = name;
    this.#mode = name.slice(-3);
    this.#key = copyOf(key);
    this.#iv = iv === null || iv === undefined ? new Uint8Array(0) : copyOf(iv);
    if (this.#key.length * 8 !== Number(/\d{3}/.exec(name)[0])) throw coded('ERR_CRYPTO_INVALID_KEYLEN', 'Invalid key length', RangeError);
    if (this.#iv.length !== (this.#mode === 'ecb' ? 0 : 16)) throw coded('ERR_CRYPTO_INVALID_IV', 'Invalid initialization vector', TypeError);
  }
  setAutoPadding(on = true) { this.#padding = !!on; return this; }
  #run(data, padding) {
    try { return buffer(cryptoNow(['@cipher', this.#name, this.#encrypt ? 1 : 0, padding ? 1 : 0], this.#key, this.#iv, data)); } catch {
      throw this.#encrypt || data.length % 16 ? coded('ERR_OSSL_WRONG_FINAL_BLOCK_LENGTH', 'error:1C80006B:Provider routines::wrong final block length') : coded('ERR_OSSL_BAD_DECRYPT', 'error:1C800064:Provider routines::bad decrypt');
    }
  }
  update(data, from, to) {
    if (this.#done) throw coded('ERR_CRYPTO_INVALID_STATE', 'Unsupported state');
    data = buffer(bytesOf(data, from));
    let out;
    if (this.#mode === 'ctr') {
      // `#left` is as long as what the last block has used.
      const used = this.#left.length, all = Buffer.concat([this.#left, data]);
      out = this.#run(all, false).subarray(used);
      let blocks = Math.floor(all.length / 16);
      for (let i = 15; i >= 0 && blocks; i--) { blocks += this.#iv[i]; this.#iv[i] = blocks; blocks = Math.floor(blocks / 256); }
      this.#left = Buffer.alloc(all.length % 16);
    } else {
      const all = Buffer.concat([this.#left, data]);
      let whole = all.length - (all.length % 16);
      if (whole === all.length && whole && !this.#encrypt && this.#padding) whole -= 16; // it may have the padding
      const blocks = all.subarray(0, whole);
      out = whole ? this.#run(blocks, false) : Buffer.alloc(0);
      if (whole && this.#mode === 'cbc') this.#iv = new Uint8Array((this.#encrypt ? out : blocks).subarray(-16));
      this.#left = Buffer.from(all.subarray(whole));
    }
    return encode(out, to);
  }
  final(encoding) {
    if (this.#done) throw coded('ERR_CRYPTO_INVALID_STATE', 'Unsupported state');
    this.#done = true;
    return encode(this.#mode === 'ctr' || (!this.#padding && !this.#left.length) ? Buffer.alloc(0) : this.#run(this.#left, this.#padding), encoding);
  }
  _transform(chunk, encoding, callback) { try { callback(null, this.update(chunk, encoding)); } catch (error) { callback(error); } }
  _flush(callback) { try { this.push(this.final()); callback(); } catch (error) { callback(error); } }
}
const CIPHERS = ['cbc', 'ctr', 'ecb', 'gcm'].flatMap((mode) => [128, 192, 256].map((bits) => `aes-${bits}-${mode}`));
const cipher = (encrypt) => (name, key, iv, options) => {
  const known = String(name).toLowerCase().replace(/^id-aes(\d+)-/, 'aes-$1-').replace(/^aes(\d+)$/, 'aes-$1-cbc');
  if (!CIPHERS.includes(known)) throw coded('ERR_CRYPTO_UNKNOWN_CIPHER', 'Unknown cipher');
  return known.endsWith('gcm') ? new Gcm(encrypt ? 'seal' : 'open', known, key, iv, options) : new Blocks(encrypt, known, key, iv, options);
};
const getCipherInfo = (name) => {
  const known = String(name).toLowerCase(), [, bits, mode] = /^aes-(\d+)-(\w+)$/.exec(CIPHERS.includes(known) ? known : '') ?? [];
  return bits && { name: known, mode, keyLength: bits / 8, ...(mode === 'ecb' ? {} : { ivLength: mode === 'gcm' ? 12 : 16 }), ...(mode === 'cbc' || mode === 'ecb' ? { blockSize: 16 } : {}) };
};

// ---- RSA encryption
const rsaCipher = (op, readIt, padding) => (input, data) => {
  const key = readIt(input), options = isPlain(input) ? input : {}, parts = partsOf(key).data;
  if (key.asymmetricKeyType !== 'rsa') throw coded('ERR_OSSL_EVP_OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE', 'operation not supported for this keytype');
  const hash = hashName(options.oaepHash ?? 'sha1'), label = options.oaepLabel ? bytesOf(options.oaepLabel) : new Uint8Array(0);
  try { return buffer(cryptoNow([op, hash, options.padding ?? padding], op === '@rsa-encrypt' ? keys.rsaPublicOf(parts) : parts.pkcs1, bytesOf(data), label)); } catch {
    throw coded('ERR_OSSL_RSA_OAEP_DECODING_ERROR', op === '@rsa-encrypt' ? 'error:0200006E:rsa routines::data too large for key size' : 'error:02000079:rsa routines::oaep decoding error');
  }
};
const isPlain = (input) => typeof input === 'object' && !(input instanceof KeyObject) && !(input instanceof CryptoKey) && !ArrayBuffer.isView(input);
const publicEncrypt = rsaCipher('@rsa-encrypt', createPublicKey, 4), privateDecrypt = rsaCipher('@rsa-decrypt', createPrivateKey, 4);

module.exports = {
  publicEncrypt, privateDecrypt, getCipherInfo,
  createHash, createHmac, hash, getHashes: () => ['md5', 'sha1', 'sha256', 'sha384', 'sha512', 'sha3-256', 'sha3-384', 'sha3-512'], getCiphers: () => [...CIPHERS],
  getCurves: () => Object.values(CURVE_NAMES), randomBytes, pseudoRandomBytes: randomBytes, randomFillSync,
  randomFill(target, ...rest) { const callback = rest.pop(); deferred(() => randomFillSync(target, ...rest))(callback); },
  randomInt, randomUUID: () => crypto.randomUUID(), timingSafeEqual, pbkdf2Sync, pbkdf2: deferred(pbkdf2Sync), hkdfSync, hkdf: deferred(hkdfSync),
  scryptSync, scrypt: (password, salt, length, options, callback) => (callback ? deferred(scryptSync)(password, salt, length, options, callback) : deferred(scryptSync)(password, salt, length, options)),
  KeyObject, createSecretKey, createPrivateKey, createPublicKey, sign, verify, createSign: (name) => new Sign(name), createVerify: (name) => new Verify(name), Sign, Verify, Hash, Hmac,
  generateKeyPairSync, generateKeyPair, generateKeySync, diffieHellman, createCipheriv: cipher(true), createDecipheriv: cipher(false),
  constants, webcrypto: crypto, subtle: crypto.subtle, getRandomValues: (view) => crypto.getRandomValues(view), getFips: () => 0,
};
