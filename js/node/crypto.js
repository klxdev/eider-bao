// node:crypto, over the same primitives as crypto.subtle (js/crypto.js).
const { Transform, Writable } = require('stream');
const { StringDecoder } = require('string_decoder');
const { X509Certificate } = require('bao:certificates');
const { cryptoNow, cryptoHead, frame, operation, CRYPTO, fromText, viewOf, keys, check, callable, der, readDER } = globalThis.__bao_internal;
const coded = (code, message, Type = Error) => Object.assign(new Type(message), { code });
// An error as OpenSSL makes them.
const openssl = (code, number, library, reason) => Object.assign(coded(code, `error:${number}:${library}::${reason}`), { library, reason });
const isBytes = (value) => ArrayBuffer.isView(value) || value instanceof ArrayBuffer || value instanceof SharedArrayBuffer;
const DATA = ['string', 'Buffer', 'TypedArray', 'DataView'], KEY = ['ArrayBuffer', 'Buffer', 'TypedArray', 'DataView', 'string', 'KeyObject', 'CryptoKey'];
const bytesOf = (data, encoding) => {
  if (typeof data === 'string') return fromText(data, encoding && encoding !== 'buffer' ? encoding : 'utf8');
  if (data instanceof KeyObject) return data.export();
  if (data instanceof SharedArrayBuffer) return new Uint8Array(data).slice();
  return viewOf(data);
};
const given = (data, name, encoding, expected = ['string', 'ArrayBuffer', 'Buffer', 'TypedArray', 'DataView']) => { if (typeof data !== 'string' && !isBytes(data)) throw check.invalidType(name, expected, data); return bytesOf(data, encoding); };
// `slice` of a Buffer shares its bytes.
const copyOf = (data, encoding) => new Uint8Array(bytesOf(data, encoding));
const buffer = (bytes) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const encode = (bytes, encoding) => (encoding && encoding !== 'buffer' ? buffer(bytes).toString(encoding) : buffer(bytes));

const HASH_NAMES = ['RSA-MD5', 'RSA-RIPEMD160', 'RSA-SHA1', 'RSA-SHA224', 'RSA-SHA256', 'RSA-SHA3-224', 'RSA-SHA3-256', 'RSA-SHA3-384', 'RSA-SHA3-512', 'RSA-SHA384', 'RSA-SHA512', 'RSA-SHA512/224', 'RSA-SHA512/256',
  'md5', 'md5-sha1', 'ripemd160', 'rmd160', 'sha1', 'sha224', 'sha256', 'sha3-224', 'sha3-256', 'sha3-384', 'sha3-512', 'sha384', 'sha512', 'sha512-224', 'sha512-256', 'shake128', 'shake256'];
const SIZES = { __proto__: null, md4: 16, md5: 16, 'md5-sha1': 36, ripemd160: 20, sha1: 20, sha224: 28, sha256: 32, sha384: 48, sha512: 64, 'sha512-224': 28, 'sha512-256': 32, 'sha3-224': 28, 'sha3-256': 32, 'sha3-384': 48, 'sha3-512': 64, shake128: 16, shake256: 32 };
const knownHash = (name) => {
  const known = String(name).toLowerCase().replace(/^rsa-/, '').replace(/withrsaencryption$/, '').replace(/^sha2?-(?!3)/, 'sha').replace('/', '-').replace(/^shake-/, 'shake').replace(/^(?:dss1|sha1-2)$/, 'sha1').replace(/^(?:rmd|ripemd-?)(?:160)?$/, 'ripemd160');
  return known in SIZES ? known : undefined;
};
const invalidDigest = (name) => coded('ERR_CRYPTO_INVALID_DIGEST', `Invalid digest: ${name}`, TypeError);
const hashName = (name) => knownHash(name) ?? (() => { throw invalidDigest(name); })();
// Work that is done now, or on a thread of its own when there is a callback. `job` has the words
// and the bytes for the host, and makes the answer or the error of what comes back.
const now = ({ answer, words, parts, finish = buffer, failed }) => {
  if (answer !== undefined) return answer;
  let out;
  try { out = cryptoNow(words, ...parts); } catch (error) { throw failed?.(error) ?? error; }
  return finish(out);
};
const later = (job, callback) => {
  if (job.answer !== undefined) return void setImmediate(callback, null, job.answer);
  const finish = (error, bytes) => {
    let out;
    if (!error) try { out = (job.finish ?? buffer)(bytes); } catch (thrown) { error = thrown; }
    // Not in the promise, so that an error of the program's is one that nothing caught.
    process.nextTick(callback, ...(error ? [error] : [null, out]));
  };
  operation(CRYPTO, 0, cryptoHead(job.words), frame(job.parts)).then((bytes) => finish(null, bytes), (error) => finish(job.failed?.(error) ?? error));
};
// Quick work given to a callback.
const deferred = (run) => (...args) => {
  const callback = check.function(args.pop(), 'callback');
  let answer, error = null;
  try { answer = run(...args); } catch (failed) { error = failed; }
  setImmediate(() => (error ? callback(error) : callback(null, answer)));
};

// What the host keeps for a hash or a cipher that gets its input in pieces.
const kept = new FinalizationRegistry((id) => cryptoNow(['@s-free', id]));
class Kept {
  #id;
  constructor(words, ...parts) { this.#id = Number(buffer(cryptoNow(words, ...parts)).toString()); kept.register(this, this.#id, this); }
  run(op, ...parts) { return cryptoNow([`@s-${op}`, this.#id], ...parts); }
  tell(op, number) { cryptoNow([`@s-${op}`, this.#id, number]); }
  copy() { return new Kept(['@s-copy', this.#id]); }
  free() { kept.unregister(this); this.run('free'); }
}

// HMAC with a hash that the library does not take for it, by its definition
const MAC_BLOCKS = { __proto__: null, md4: 64, ripemd160: 64, 'md5-sha1': 64, 'sha3-224': 144, 'sha3-256': 136, 'sha3-384': 104, 'sha3-512': 72 };
class PlainMac {
  #name; #outer; #inner;
  constructor(name, secret) {
    const size = MAC_BLOCKS[name], key = Buffer.alloc(size);
    key.set(secret.length > size ? cryptoNow(['@hash', name], secret) : secret);
    this.#name = name;
    this.#outer = key.map((byte) => byte ^ 0x5c);
    this.#inner = new Kept(['@s-hash', name, -1]);
    this.#inner.run('add', key.map((byte) => byte ^ 0x36));
  }
  run(op, ...parts) {
    const out = this.#inner.run(op, ...parts);
    return op === 'end' ? cryptoNow(['@hash', this.#name], Buffer.concat([this.#outer, out])) : out;
  }
  free() { this.#inner.free(); }
}

const ONE_GO = 16384; // less than this is hashed in one go
class Digest extends Transform {
  #parts = []; #size = 0; #job; #kept; #done = false;
  constructor(job, options) { super(options); this.#job = job; }
  update(data, encoding) {
    if (this.#done) throw coded('ERR_CRYPTO_HASH_FINALIZED', 'Digest already called');
    if (typeof data !== 'string' && !ArrayBuffer.isView(data)) throw check.invalidType('data', DATA, data);
    const bytes = copyOf(data, encoding);
    this.#parts.push(bytes);
    this.#size += bytes.length;
    if (this.#size > ONE_GO) this.#pass();
    return this;
  }
  #pass() {
    this.#kept ??= this.#job.open();
    this.#kept.run('add', this.#parts.length === 1 ? this.#parts[0] : Buffer.concat(this.#parts));
    this.#parts = [];
    this.#size = 0;
  }
  digest(encoding) {
    if (this.#given) { // as a stream it has given it already, but a program may ask once more
      const out = this.#given;
      this.#given = undefined;
      return encode(out, encoding);
    }
    if (this.#done) return this._again(encoding);
    encoding = encoding === undefined || encoding === null ? undefined : String(encoding);
    this.#done = true;
    let out;
    if (this.#kept) { this.#pass(); out = this.#kept.run('end'); this.#kept.free(); this.#kept = undefined; } else out = this.#job.now(Buffer.concat(this.#parts));
    this.#parts = [];
    return encode(out, encoding);
  }
  _again() { throw coded('ERR_CRYPTO_HASH_FINALIZED', 'Digest already called'); }
  _copy(options) {
    if (this.#done) throw coded('ERR_CRYPTO_HASH_FINALIZED', 'Digest already called');
    const copy = new this.constructor(SELF, this.#job, options);
    copy.#parts = [...this.#parts];
    copy.#size = this.#size;
    copy.#kept = this.#kept?.copy();
    return copy;
  }
  _transform(chunk, encoding, callback) { try { this.update(chunk, encoding); callback(); } catch (error) { callback(error); } }
  #given;
  _flush(callback) { try { this.push(this.#given = this.digest()); callback(); } catch (error) { callback(error); } }
}
const SELF = Symbol('job');
const hashJob = (name, length) => {
  check.string(name, 'algorithm');
  const known = knownHash(name);
  if (!known) throw new Error('Digest method not supported');
  if (length !== undefined) check.uint32(length, 'options.outputLength');
  const own = length === undefined || length === SIZES[known], xof = known.startsWith('shake');
  if (!own && !xof) throw openssl('ERR_OSSL_EVP_NOT_XOF_OR_INVALID_LENGTH', '030000B2', 'digital envelope routines', 'not XOF or invalid length');
  const open = () => new Kept(['@s-hash', known, xof ? length ?? SIZES[known] : -1]);
  return { open, now(data) {
    if (!xof) return cryptoNow(['@hash', known], data);
    if (length === 0) return new Uint8Array(0);
    const one = open();
    one.run('add', data);
    const out = one.run('end');
    one.free();
    return out;
  } };
};
class Hash extends Digest {
  constructor(name, options, more) { if (name === SELF) super(options, more); else super(hashJob(name, options?.outputLength), options); }
  copy(options) { return this._copy(options); }
}
class Hmac extends Digest {
  constructor(name, key, options) {
    if (name === SELF) { super(key, options); return; }
    check.string(name, 'hmac');
    if (key === null || (typeof key !== 'string' && !isBytes(key) && !(key instanceof KeyObject) && !(key instanceof CryptoKey))) throw check.invalidType('key', KEY, key);
    if (key instanceof CryptoKey) key = KeyObject.from(key);
    if (key instanceof KeyObject && key.type !== 'secret') throw wrongKind(key.type, 'secret');
    const secret = copyOf(key, options?.encoding), known = hashName(name);
    if (known.startsWith('shake')) throw invalidDigest(name);
    const open = () => (known in MAC_BLOCKS ? new PlainMac(known, secret) : new Kept(['@s-mac', known], secret));
    super({ open, now(data) {
      if (!(known in MAC_BLOCKS)) return cryptoNow(['@hmac', known], secret, data);
      const one = open();
      one.run('add', data);
      const out = one.run('end');
      one.free();
      return out;
    } }, options);
  }
  _again(encoding) { return encode(new Uint8Array(0), encoding); }
}
const wrongKind = (type, expected) => coded('ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE', `Invalid key object type ${type}, expected ${expected}.`, TypeError);
const createHash = (name, options) => new Hash(name, options);
const createHmac = (name, key, options) => new Hmac(name, key, options);
const hash = (name, data, options) => {
  check.string(name, 'algorithm');
  if (typeof data !== 'string' && !ArrayBuffer.isView(data)) throw check.invalidType('input', DATA, data);
  const { outputEncoding = 'hex', outputLength } = typeof options === 'string' ? { outputEncoding: options } : options === undefined ? {} : check.object(options, 'options');
  check.string(outputEncoding, 'options.outputEncoding');
  if (outputEncoding !== 'buffer' && !Buffer.isEncoding(outputEncoding)) throw check.invalidValue('options.outputEncoding', outputEncoding);
  return encode(hashJob(name, outputLength).now(bytesOf(data)), outputEncoding);
};

// ---- Random numbers
const MOST = 2 ** 31 - 1;
const fill = (bytes) => { for (let at = 0; at < bytes.length; at += 65536) __bao_random(bytes.subarray(at, at + 65536)); };
const randomBytes = (size, callback) => {
  check.number(size, 'size', 0, MOST);
  if (callback !== undefined) check.function(callback, 'callback');
  const make = () => { const out = Buffer.alloc(Math.floor(size)); fill(out); return out; };
  return callback ? deferred(make)(callback) : make();
};
const partOf = (target, offset, size) => {
  if (!isBytes(target)) throw check.invalidType('buf', ['ArrayBuffer', 'ArrayBufferView'], target);
  const unit = target.BYTES_PER_ELEMENT ?? 1, whole = ArrayBuffer.isView(target) ? new Uint8Array(target.buffer, target.byteOffset, target.byteLength) : new Uint8Array(target);
  offset = offset === undefined ? 0 : check.number(offset, 'offset') * unit;
  if (!(offset >= 0 && offset <= whole.length)) throw check.outOfRange('offset', `>= 0 && <= ${whole.length}`, offset);
  size = size === undefined ? whole.length - offset : check.number(size, 'size') * unit;
  if (!(size >= 0 && size <= MOST)) throw check.outOfRange('size', `>= 0 && <= ${MOST}`, size);
  if (offset + size > whole.length) throw check.outOfRange('size + offset', `<= ${whole.length}`, offset + size);
  return whole.subarray(offset, offset + size);
};
// The host fills only memory that is not shared.
const fillPart = (part) => { if (part.buffer instanceof SharedArrayBuffer) { const own = new Uint8Array(part.length); fill(own); part.set(own); } else fill(part); };
const randomFillSync = (target, offset, size) => { fillPart(partOf(target, offset, size)); return target; };
const randomFill = (target, offset, size, callback) => {
  if (!isBytes(target)) throw check.invalidType('buf', ['ArrayBuffer', 'ArrayBufferView'], target);
  if (typeof offset === 'function') [callback, offset, size] = [offset]; else if (typeof size === 'function') [callback, size] = [size];
  check.function(callback, 'callback');
  const part = partOf(target, offset, size);
  setImmediate(() => { fillPart(part); callback(null, target); });
};
const randomInt = (min, max, callback) => {
  const one = max === undefined || typeof max === 'function';
  if (one) [min, max, callback] = [0, min, max];
  if (callback !== undefined) check.function(callback, 'callback');
  if (!Number.isSafeInteger(min)) throw check.invalidType('min', 'a safe integer', min);
  if (!Number.isSafeInteger(max)) throw check.invalidType('max', 'a safe integer', max);
  if (max <= min) throw check.outOfRange('max', `greater than the value of "min" (${min})`, max);
  const range = max - min;
  if (!(range <= 2 ** 48 - 1)) throw check.outOfRange(one ? 'max' : 'max - min', `<= ${2 ** 48 - 1}`, range);
  const make = () => {
    const limit = 2 ** 48 - (2 ** 48 % range), six = Buffer.alloc(6);
    while (true) { fill(six); const n = six.readUIntBE(0, 6); if (n < limit) return min + (n % range); }
  };
  return callback ? deferred(make)(callback) : make();
};
const uuidOptions = (options) => { if (options !== undefined) { check.object(options, 'options'); if (options.disableEntropyCache !== undefined) check.boolean(options.disableEntropyCache, 'options.disableEntropyCache'); } };
const randomUUID = (options) => { uuidOptions(options); return crypto.randomUUID(); };
const randomUUIDv7 = (options) => {
  uuidOptions(options);
  const bytes = randomBytes(16);
  bytes.writeUIntBE(Date.now(), 0, 6);
  bytes[6] = (bytes[6] & 15) | 0x70;
  bytes[8] = (bytes[8] & 63) | 0x80;
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
};
const timingSafeEqual = (a, b) => {
  if (!isBytes(a)) throw check.invalidType('buf1', ['ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'], a);
  if (!isBytes(b)) throw check.invalidType('buf2', ['ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'], b);
  [a, b] = [bytesOf(a), bytesOf(b)];
  if (a.length !== b.length) throw coded('ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH', 'Input buffers must have the same byte length', RangeError);
  return cryptoNow(['equal', ''], a, b)[0] === 1;
};

// ---- Keys from passwords
const pbkdf2Job = (password, salt, iterations, length, name) => {
  check.string(name, 'digest');
  password = given(password, 'password');
  salt = given(salt, 'salt');
  check.int32(iterations, 'iterations', 1);
  check.int32(length, 'keylen', 0);
  const known = hashName(name);
  return length === 0 ? { answer: Buffer.alloc(0) } : { words: ['@pbkdf2', known, length, iterations], parts: [password, salt], failed: () => coded('ERR_CRYPTO_OPERATION_FAILED', 'PBKDF2 derivation failed') };
};
const pbkdf2Sync = (...args) => now(pbkdf2Job(...args));
const pbkdf2 = (password, salt, iterations, length, name, callback) => {
  if (typeof name === 'function') [callback, name] = [name];
  const job = pbkdf2Job(password, salt, iterations, length, name);
  later(job, check.function(callback, 'callback'));
};
const scryptJob = (password, salt, length, options) => {
  password = given(password, 'password');
  salt = given(salt, 'salt');
  check.int32(length, 'keylen', 0);
  const set = { N: 16384, r: 8, p: 1, maxmem: 32 * 1024 * 1024 };
  if (options !== undefined && options !== null) {
    for (const [short, long] of [['N', 'cost'], ['r', 'blockSize'], ['p', 'parallelization']]) {
      if (options[short] !== undefined) check.uint32(set[short] = options[short], short);
      if (options[long] !== undefined) {
        if (options[short] !== undefined) throw coded('ERR_INCOMPATIBLE_OPTION_PAIR', `Option "${short}" cannot be used in combination with option "${long}"`, TypeError);
        check.uint32(set[short] = options[long], long);
      }
    }
    if (options.maxmem !== undefined) set.maxmem = check.integer(options.maxmem, 'maxmem', 0);
  }
  const N = set.N || 16384, r = set.r || 8, p = set.p || 1, bad = (why = '') => coded('ERR_CRYPTO_INVALID_SCRYPT_PARAMS', `Invalid scrypt params${why}`, RangeError);
  if (N < 2 || N & (N - 1) || p * r > 2 ** 30 - 1 || (r < 4 && N >= 2 ** (r * 16))) throw bad();
  if (128 * N * r + 128 * r * p + 256 * r > (set.maxmem || 32 * 1024 * 1024)) throw bad(': error:030000AC:digital envelope routines::memory limit exceeded');
  return length === 0 ? { answer: Buffer.alloc(0) } : { words: ['scrypt', '', length, N, r, p], parts: [password, salt], failed: () => bad() };
};
const scryptSync = (...args) => now(scryptJob(...args));
const scrypt = (password, salt, length, options, callback) => {
  if (callback === undefined) [callback, options] = [options];
  const job = scryptJob(password, salt, length, options);
  later(job, check.function(callback, 'callback'));
};
const hkdfJob = (name, key, salt, info, length) => {
  check.string(name, 'digest');
  if (key instanceof CryptoKey) key = KeyObject.from(key);
  if (key instanceof KeyObject && key.type !== 'secret') throw wrongKind(key.type, 'secret');
  if (!(key instanceof KeyObject) && typeof key !== 'string' && !isBytes(key)) throw check.invalidType('ikm', ['string', 'SecretKeyObject', 'ArrayBuffer', 'TypedArray', 'DataView', 'Buffer'], key);
  key = bytesOf(key);
  salt = given(salt, 'salt');
  info = given(info, 'info');
  check.integer(length, 'length', 0, MOST);
  if (info.length > 1024) throw check.outOfRange('info', 'must not contain more than 1024 bytes', info.length);
  const known = hashName(name);
  if (length > 255 * SIZES[known]) throw coded('ERR_CRYPTO_INVALID_KEYLEN', 'Invalid key length', RangeError);
  return length === 0 ? { answer: new ArrayBuffer(0) } : { words: ['@hkdf', known, length], parts: [key, salt, info], finish: (bytes) => new Uint8Array(bytes).buffer };
};
const hkdfSync = (...args) => now(hkdfJob(...args));
const hkdf = (name, key, salt, info, length, callback) => {
  const job = hkdfJob(name, key, salt, info, length);
  later(job, check.function(callback, 'callback'));
};

// ---- Keys that a password protects: PKCS #8 with PBES2, and the older form in PEM
const PROTECTED = { __proto__: null, '608648016503040102': 'aes-128-cbc', '608648016503040116': 'aes-192-cbc', '60864801650304012a': 'aes-256-cbc', '2a864886f70d0307': 'des-ede3-cbc' };
const PRF = { __proto__: null, '2a864886f70d0207': 'sha1', '2a864886f70d0208': 'sha224', '2a864886f70d0209': 'sha256', '2a864886f70d020a': 'sha384', '2a864886f70d020b': 'sha512' };
const hexed = (text) => Buffer.from(text, 'hex'), INTEGER_0 = hexed('020100');
const numberOf = (bytes) => bytes.reduce((n, byte) => n * 256 + byte, 0);
const badDecrypt = () => openssl('ERR_OSSL_BAD_DECRYPT', '1C800064', 'Provider routines', 'bad decrypt');
const crypt = (encrypts, name, key, iv, data) => cryptoNow(['@cipher', name, encrypts ? 1 : 0, 1], key, iv, data);
const passphraseOf = (passphrase, encoding) => {
  if (passphrase === undefined || passphrase === null) throw openssl('ERR_OSSL_CRYPTO_INTERRUPTED_OR_CANCELLED', '07880109', 'common libcrypto routines', 'interrupted or cancelled');
  const bytes = given(passphrase, 'key.passphrase', encoding);
  if (bytes.length > 1024) throw badDecrypt();
  return bytes;
};
const openPkcs8 = (bytes, passphrase) => {
  const [scheme, data] = readDER(readDER(bytes)[0].body), [id, settings] = readDER(scheme.body);
  if (buffer(id.body).toString('hex') !== '2a864886f70d01050d') throw unsupported('a kind of encryption that bao does not have');
  const [derivation, cipher] = readDER(settings.body), [, how] = readDER(derivation.body), [salt, iterations, ...rest] = readDER(how.body), [cipherId, iv] = readDER(cipher.body);
  const name = PROTECTED[buffer(cipherId.body).toString('hex')], prf = rest.find(({ tag }) => tag === 0x30), digest = prf ? PRF[buffer(readDER(prf.body)[0].body).toString('hex')] : 'sha1';
  if (!name || !digest) throw unsupported('a kind of encryption that bao does not have');
  const key = cryptoNow(['@pbkdf2', digest, infoOf(name).keyLength, numberOf(iterations.body)], passphrase, salt.body);
  try { return crypt(false, name, key, iv.body, data.body); } catch { throw badDecrypt(); }
};
const sealPkcs8 = (bytes, name, passphrase) => {
  const id = Object.keys(PROTECTED).find((one) => PROTECTED[one] === name);
  if (!id) throw coded('ERR_CRYPTO_UNKNOWN_CIPHER', 'Unknown cipher');
  const { keyLength, ivLength } = infoOf(name), salt = randomBytes(16), iv = randomBytes(ivLength), key = cryptoNow(['@pbkdf2', 'sha256', keyLength, 2048], passphrase, salt);
  const derivation = der(0x30, der(6, hexed('2a864886f70d01050c')), der(0x30, der(4, salt), der(2, Uint8Array.of(8, 0)), der(0x30, der(6, hexed('2a864886f70d0209')), der(5))));
  return der(0x30, der(0x30, der(6, hexed('2a864886f70d01050d')), der(0x30, derivation, der(0x30, der(6, hexed(id)), der(4, iv)))), der(4, crypt(true, name, key, iv, bytes)));
};
// OpenSSL's own way from a password to a key
const oldKey = (passphrase, salt, length) => {
  let out = Buffer.alloc(0), last = Buffer.alloc(0);
  while (out.length < length) { last = cryptoNow(['@hash', 'md5'], Buffer.concat([last, passphrase, salt])); out = Buffer.concat([out, last]); }
  return out.subarray(0, length);
};
const oldName = (name) => (name === 'des-ede3-cbc' ? 'DES-EDE3-CBC' : name.toUpperCase());

// ---- Keys. The data is what js/crypto.js uses: n and e (and pkcs1) for RSA, else point and secret.
const KINDS = { __proto__: null, 'P-256': 'ec', 'P-384': 'ec', 'P-521': 'ec', secp256k1: 'ec', Ed25519: 'ed25519', X25519: 'x25519' }, CURVE_NAMES = { __proto__: null, 'P-256': 'prime256v1', 'P-384': 'secp384r1', 'P-521': 'secp521r1', secp256k1: 'secp256k1' };
const curveNamed = (name) => ({ __proto__: null, prime256v1: 'P-256', secp256r1: 'P-256', 'p-256': 'P-256', secp384r1: 'P-384', 'p-384': 'P-384', secp521r1: 'P-521', 'p-521': 'P-521', secp256k1: 'secp256k1' })[String(name).toLowerCase()];
const publicPoint = (curve, secret) => cryptoNow([keys.isOther(curve) ? '@ec-public' : 'public', curve], secret);
class KeyObject {
  #type; #data; #curve;
  constructor(type, data, curve) {
    if (type !== 'secret' && type !== 'public' && type !== 'private') throw check.invalidValue('type', type);
    if (data === null || typeof data !== 'object') throw check.invalidType('handle', 'object', data);
    this.#type = type;
    this.#data = data;
    this.#curve = curve;
  }
  static parts(key) { return { data: key.#data, curve: key.#curve }; }
  static from(key) { if (!(key instanceof CryptoKey)) throw check.invalidType('key', 'CryptoKey', key); return key.type === 'secret' ? createSecretKey(keys.dataOf(key)) : new KeyObject(key.type, keys.dataOf(key), key.algorithm.name.startsWith('RSA') ? null : key.algorithm.namedCurve ?? key.algorithm.name); }
  get type() { return this.#type; }
  get asymmetricKeyType() { return this.#type === 'secret' ? undefined : this.#curve ? KINDS[this.#curve] : 'rsa'; }
  get asymmetricKeyDetails() {
    if (this.#type === 'secret') return undefined;
    if (this.#curve) return CURVE_NAMES[this.#curve] ? { namedCurve: CURVE_NAMES[this.#curve] } : {};
    const { n, e } = this.#data;
    return { modulusLength: n.length * 8 - Math.clz32(n[0]) + 24, publicExponent: BigInt(`0x${e.toHex()}`) };
  }
  get symmetricKeySize() { return this.#type === 'secret' ? this.#data.length : undefined; }
  export(options) {
    const data = this.#data;
    if (this.#type === 'secret') {
      if (options === undefined) return Buffer.from(data);
      check.object(options, 'options');
      if (options.format !== undefined) check.oneOf(options.format, 'options.format', ['buffer', 'jwk']);
      return options.format === 'jwk' ? { kty: 'oct', k: buffer(data).toString('base64url') } : Buffer.from(data);
    }
    check.object(options, 'options');
    const { format, type, cipher, passphrase } = options, isPublic = this.#type === 'public', rsa = !this.#curve;
    if (format === 'jwk') {
      if (passphrase !== undefined || cipher !== undefined) throw coded('ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS', 'The selected key encoding jwk does not support encryption.');
      return keys.jwkOf(data, this.#curve, this.#type);
    }
    if (format !== 'pem' && format !== 'der') throw check.invalidValue('options.format', format);
    if (typeof type !== 'string' || !(isPublic ? ['pkcs1', 'spki'] : ['pkcs1', 'pkcs8', 'sec1']).includes(type)) throw check.invalidValue('options.type', type);
    if (type === 'pkcs1' && !rsa) throw coded('ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS', 'The selected key encoding pkcs1 can only be used for RSA keys.');
    if (type === 'sec1' && KINDS[this.#curve] !== 'ec') throw coded('ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS', 'The selected key encoding sec1 can only be used for EC keys.');
    let bytes, label;
    if (isPublic) [bytes, label] = type === 'pkcs1' ? [keys.rsaPublicOf(data), 'RSA PUBLIC KEY'] : [keys.spkiOf(data, this.#curve), 'PUBLIC KEY'];
    else if (type === 'pkcs1') [bytes, label] = [data.pkcs1, 'RSA PRIVATE KEY'];
    else if (type === 'sec1') [bytes, label] = [keys.sec1Of(data, this.#curve), 'EC PRIVATE KEY'];
    else [bytes, label] = [keys.pkcs8Of(data, this.#curve), 'PRIVATE KEY'];
    let head = '';
    if (!isPublic && cipher !== undefined && cipher !== null) {
      if (typeof cipher !== 'string') throw check.invalidValue('options.cipher', cipher);
      if (typeof passphrase !== 'string' && !isBytes(passphrase)) throw check.invalidValue('options.passphrase', passphrase);
      const name = cipherName(cipher), secret = bytesOf(passphrase, options.encoding);
      if (!name) throw coded('ERR_CRYPTO_UNKNOWN_CIPHER', 'Unknown cipher');
      if (type === 'pkcs8') { bytes = sealPkcs8(bytes, name, secret); label = 'ENCRYPTED PRIVATE KEY'; } else {
        if (format === 'der') throw coded('ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS', `The selected key encoding ${type} does not support encryption.`);
        const { keyLength, ivLength } = infoOf(name), iv = randomBytes(ivLength);
        bytes = crypt(true, name, oldKey(secret, iv.subarray(0, 8), keyLength), iv, bytes);
        head = `Proc-Type: 4,ENCRYPTED\nDEK-Info: ${oldName(name)},${iv.toString('hex').toUpperCase()}\n\n`;
      }
    } else if (!isPublic && passphrase !== undefined && passphrase !== null) throw check.invalidValue('options.cipher', cipher);
    return format === 'der' ? buffer(bytes) : `-----BEGIN ${label}-----\n${head}${buffer(bytes).toString('base64').replace(/.{1,64}/g, '$&\n')}-----END ${label}-----\n`;
  }
  equals(other) {
    if (!(other instanceof KeyObject)) throw check.invalidType('otherKeyObject', 'KeyObject', other);
    if (this.#type !== other.type) return false;
    const options = { secret: undefined, public: { format: 'der', type: 'spki' }, private: { format: 'der', type: 'pkcs8' } }[this.#type];
    const [mine, theirs] = [this.export(options), other.export(options)];
    return mine.length === theirs.length && timingSafeEqual(mine, theirs);
  }
  get [Symbol.toStringTag]() { return 'KeyObject'; }
}
const partsOf = KeyObject.parts;
Reflect.deleteProperty(KeyObject, 'parts');
const createSecretKey = (key, encoding) => {
  if (typeof key !== 'string' && !isBytes(key)) throw check.invalidType('key', ['ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'], key);
  return new KeyObject('secret', copyOf(key, encoding));
};

const unsupported = (why) => coded('ERR_OSSL_UNSUPPORTED', `error:1E08010C:DECODER routines::unsupported${why ? ` (${why})` : ''}`);
const readKey = (input) => {
  if (input instanceof KeyObject) return input;
  if (input instanceof CryptoKey) return KeyObject.from(input);
  if (input === null || (typeof input !== 'string' && typeof input !== 'object')) throw check.invalidType('key', KEY, input);
  const options = typeof input === 'string' || isBytes(input) ? { key: input } : input;
  let { key, format, type } = options;
  if (key instanceof KeyObject || key instanceof CryptoKey) return readKey(key);
  if (format !== undefined && !['pem', 'der', 'jwk'].includes(format)) throw check.invalidValue('key.format', format);
  if (format === 'jwk') check.object(key, 'key.key');
  else if (typeof key !== 'string' && !isBytes(key)) throw check.invalidType('key.key', KEY, key);
  if (format === 'der' && !['spki', 'pkcs8', 'pkcs1', 'sec1'].includes(type)) throw check.invalidValue('key.type', type);
  try {
    if (format === 'jwk') {
      if (!['RSA', 'EC', 'OKP'].includes(key.kty)) throw invalidJwk('Unsupported JWK Key Type.');
      const curve = key.kty === 'RSA' ? null : key.crv;
      if (curve !== null && !KINDS[curve]) throw key.kty === 'EC' ? coded('ERR_CRYPTO_INVALID_CURVE', 'Invalid JWK EC key curve', TypeError) : invalidJwk('Unsupported JWK Key Type.');
      let data;
      try {
        data = keys.pairFromJwk(key, curve);
        if (KINDS[curve] === 'ec') data.point = wholePoint(curve, data.point);
        // Someone who gets a key must be able to rely on its public half.
        if (curve && (!data.point || (data.secret && Buffer.compare(publicPoint(curve, data.secret), data.point)))) throw 0;
      } catch { throw invalidJwk(`Invalid JWK ${key.kty} key`); }
      return new KeyObject(data.secret || data.pkcs1 ? 'private' : 'public', data, curve);
    }
    let bytes = bytesOf(key ?? '', options.encoding), label = { spki: 'PUBLIC KEY', pkcs8: 'PRIVATE KEY', pkcs1: 'RSA', sec1: 'EC PRIVATE KEY' }[type];
    if (format !== 'der') {
      const pem = /-----BEGIN ((?!EC PARAMETERS)[A-Z0-9 ]+)-----([^]*?)-----END \1-----/.exec(buffer(bytes).toString('latin1'));
      if (!pem) throw unsupported();
      label = pem[1];
      if (label.endsWith('CERTIFICATE')) return new X509Certificate(pem[0]).publicKey;
      const info = /DEK-Info: *([A-Za-z0-9-]+),([0-9A-Fa-f]+)\s/.exec(pem[2]);
      bytes = Buffer.from(info ? pem[2].slice(info.index + info[0].length) : pem[2], 'base64');
      if (info) {
        const name = info[1].toLowerCase(), iv = hexed(info[2]);
        if (!Object.values(PROTECTED).includes(name)) throw unsupported('a kind of encryption that bao does not have');
        try { bytes = crypt(false, name, oldKey(passphraseOf(options.passphrase, options.encoding), iv.subarray(0, 8), infoOf(name).keyLength), iv, bytes); } catch (error) { throw error.code ? error : badDecrypt(); }
      }
    } else if (type === 'pkcs8' && readDER(readDER(bytes)[0].body)[0].tag === 0x30) label = 'ENCRYPTED PRIVATE KEY';
    if (label === 'ENCRYPTED PRIVATE KEY') { bytes = openPkcs8(bytes, passphraseOf(options.passphrase, options.encoding)); label = 'PRIVATE KEY'; }
    const { data, curve, type: found } = keys.readAnyKey(bytes, label);
    if (data.secret && !data.point) data.point = publicPoint(curve, data.secret);
    else if (KINDS[curve] === 'ec') data.point = wholePoint(curve, data.point) ?? (() => { throw unsupported('the point is not on the curve'); })();
    return new KeyObject(found, data, curve);
  } catch (error) { throw error.code && typeof error.code === 'string' ? error : unsupported(error.message); }
};
const invalidJwk = (message = 'Invalid JWK data') => coded('ERR_CRYPTO_INVALID_JWK', message, TypeError);
// The private key that some operation needs, which may be a KeyObject already.
const privateKeyOf = (input) => {
  const key = readKey(input);
  if (key.type === 'private') return key;
  const own = input instanceof KeyObject || input?.key instanceof KeyObject;
  throw own ? wrongKind(key.type, 'private') : unsupported('not a private key');
};
const createPrivateKey = (input) => {
  if (input instanceof KeyObject) throw check.invalidType('key', KEY.filter((one) => one !== 'KeyObject' && one !== 'CryptoKey'), input);
  return privateKeyOf(input);
};
const createPublicKey = (input) => {
  if (input instanceof KeyObject && input.type !== 'private') throw wrongKind(input.type, 'private');
  return publicKeyOf(input);
};
const publicKeyOf = (input) => {
  const key = readKey(input);
  if (key.type === 'secret') throw coded('ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE', 'Invalid key object type secret, expected private.', TypeError);
  if (key.type === 'public') return key;
  const { data, curve } = partsOf(key);
  return new KeyObject('public', data.n ? { n: data.n, e: data.e } : { point: data.point }, curve);
};

// ---- Signatures
const constants = { defaultCoreCipherList: 'TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256:TLS_AES_128_GCM_SHA256', TLS1_3_VERSION: 772, POINT_CONVERSION_COMPRESSED: 2, POINT_CONVERSION_UNCOMPRESSED: 4, POINT_CONVERSION_HYBRID: 6, DH_CHECK_P_NOT_SAFE_PRIME: 2, DH_CHECK_P_NOT_PRIME: 1, DH_UNABLE_TO_CHECK_GENERATOR: 4, DH_NOT_SUITABLE_GENERATOR: 8, RSA_PKCS1_PADDING: 1, RSA_NO_PADDING: 3, RSA_PKCS1_OAEP_PADDING: 4, RSA_PKCS1_PSS_PADDING: 6, RSA_PSS_SALTLEN_DIGEST: -1, RSA_PSS_SALTLEN_MAX_SIGN: -2, RSA_PSS_SALTLEN_AUTO: -2 };
const signatureOf = (op, name, key, options) => {
  const { data, curve } = partsOf(key);
  if (curve === 'Ed25519') return [op, curve];
  if (curve === 'X25519') throw coded('ERR_OSSL_EVP_OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE', 'operation not supported for this keytype');
  const known = hashName(name ?? 'sha256');
  if (curve) return [keys.isOther(curve) || !['sha256', 'sha384', 'sha512'].includes(known) ? `@ec-${op}` : op, curve, known];
  if ((options.padding ?? 1) === 1) return [`@rsa-${op}`, known, -1];
  let salt = options.saltLength ?? (op === 'sign' ? -2 : SIZES[known]);
  if (salt === -1) salt = SIZES[known];
  if (salt === -2) salt = op === 'sign' ? data.n.length - SIZES[known] - 2 : SIZES[known];
  return [`@rsa-${op}`, known, salt];
};
const signOptions = (input) => {
  if (!input) throw coded('ERR_CRYPTO_SIGN_KEY_REQUIRED', 'No key provided to sign');
  const { padding, saltLength, dsaEncoding } = input;
  if (padding !== undefined && padding !== padding >> 0) throw check.invalidValue('options.padding', padding);
  if (saltLength !== undefined && saltLength !== saltLength >> 0) throw check.invalidValue('options.saltLength', saltLength);
  if (dsaEncoding !== undefined && dsaEncoding !== 'der' && dsaEncoding !== 'ieee-p1363') throw check.invalidValue('options.dsaEncoding', dsaEncoding);
};
const sign = (name, data, input, callback) => {
  if (name !== null && name !== undefined) check.string(name, 'algorithm');
  if (!isBytes(data) && typeof data !== 'string') throw check.invalidType('data', ['Buffer', 'TypedArray', 'DataView'], data);
  signOptions(input);
  if (callback !== undefined) { check.function(callback, 'callback'); return deferred(sign)(name, data, input, callback); }
  const key = privateKeyOf(input), options = input?.key ? input : {}, parts = partsOf(key).data;
  const signature = cryptoNow(signatureOf('sign', name, key, options), parts.pkcs1 ?? parts.secret, bytesOf(data));
  return buffer(key.asymmetricKeyType === 'ec' && options.dsaEncoding !== 'ieee-p1363' ? keys.ecToDER(signature) : signature);
};
const verify = (name, data, input, signature, callback) => {
  if (name !== null && name !== undefined) check.string(name, 'algorithm');
  if (!isBytes(data) && typeof data !== 'string') throw check.invalidType('data', ['Buffer', 'TypedArray', 'DataView'], data);
  signOptions(input);
  if (!isBytes(signature)) throw check.invalidType('signature', ['Buffer', 'TypedArray', 'DataView'], signature);
  if (callback !== undefined) { check.function(callback, 'callback'); return deferred(verify)(name, data, input, signature, callback); }
  const key = publicKeyOf(input), options = input?.key ? input : {}, { data: parts, curve } = partsOf(key);
  signature = bytesOf(signature);
  if (key.asymmetricKeyType === 'ec' && options.dsaEncoding !== 'ieee-p1363') signature = keys.ecFromDER(signature, curve);
  if (!signature || (curve === 'Ed25519' && signature.length !== 64)) return false;
  return cryptoNow(signatureOf('verify', name, key, options), parts.n ? keys.rsaPublicOf(parts) : parts.point, bytesOf(data), signature)[0] === 1;
};
class Signer extends Writable {
  #name; #parts = [];
  constructor(name, options) { super(options); check.string(name, 'algorithm'); this.#name = knownHash(name); if (!this.#name) throw coded('ERR_CRYPTO_INVALID_DIGEST', 'Invalid digest', TypeError); }
  update(data, encoding) {
    if (typeof data !== 'string' && !ArrayBuffer.isView(data)) throw check.invalidType('data', DATA, data);
    this.#parts.push(copyOf(data, encoding)); return this; }
  _write(chunk, encoding, callback) { this.update(chunk, encoding); callback(); }
  get signed() { return [this.#name, Buffer.concat(this.#parts)]; }
}
class Sign extends Signer { sign(key, encoding) { return encode(sign(...this.signed, key), encoding); } }
class Verify extends Signer { verify(key, signature, encoding) { if (typeof signature !== 'string' && !ArrayBuffer.isView(signature)) throw check.invalidType('signature', DATA, signature); return verify(...this.signed, key, bytesOf(signature, encoding)); } }

// ---- New keys
const pairJob = (kind, options) => {
  check.string(kind, 'type');
  if (options !== undefined) check.object(options, 'options');
  const { publicKeyEncoding: outside, privateKeyEncoding: inside } = options ?? {};
  if (outside !== undefined && (outside === null || typeof outside !== 'object')) throw check.invalidValue('options.publicKeyEncoding', outside);
  if (inside !== undefined && (inside === null || typeof inside !== 'object')) throw check.invalidValue('options.privateKeyEncoding', inside);
  const pair = (privateKey) => { const publicKey = publicKeyOf(privateKey); return { publicKey: outside ? publicKey.export(outside) : publicKey, privateKey: inside ? privateKey.export(inside) : privateKey }; };
  if (kind === 'rsa' || kind === 'rsa-pss') {
    check.object(options, 'options');
    const { modulusLength, publicExponent = 65537 } = options;
    check.uint32(modulusLength, 'options.modulusLength');
    check.uint32(publicExponent, 'options.publicExponent');
    const e = Buffer.alloc(4);
    e.writeUInt32BE(publicExponent);
    return { words: ['@rsa-generate', '', modulusLength], parts: [e], finish: (bytes) => pair(new KeyObject('private', keys.rsaPrivateOf(bytes), null)), failed: () => coded('ERR_CRYPTO_OPERATION_FAILED', 'Key generation failed: the length or the exponent is not one that bao has') };
  }
  if (kind === 'ec') {
    check.object(options, 'options');
    check.string(options.namedCurve, 'options.namedCurve');
    if (options.paramEncoding !== undefined && !['named', 'explicit'].includes(options.paramEncoding)) throw check.invalidValue('options.paramEncoding', options.paramEncoding);
    if (!curveNamed(options.namedCurve)) throw coded('ERR_CRYPTO_INVALID_CURVE', 'Invalid EC curve name', TypeError);
  }
  const curve = { __proto__: null, ec: curveNamed(options?.namedCurve), ed25519: 'Ed25519', x25519: 'X25519' }[kind];
  if (!curve) {
    if (['dsa', 'dh', 'ed448', 'x448'].includes(kind) || /^(?:ml|slh)-/.test(kind)) throw coded('ERR_FEATURE_UNAVAILABLE_ON_PLATFORM', `bao cannot make ${kind} keys yet`);
    throw check.invalidValue('type', kind, 'must be a supported key type');
  }
  return { words: [keys.isOther(curve) ? '@ec-generate' : 'generate', curve], parts: [], finish: (secret) => pair(new KeyObject('private', { secret, point: publicPoint(curve, secret) }, curve)) };
};
const generateKeyPairSync = (kind, options) => now(pairJob(kind, options));
const generateKeyPair = (kind, options, callback) => {
  if (typeof options === 'function') [options, callback] = [undefined, options];
  const job = pairJob(kind, options);
  check.function(callback, 'callback');
  later(job, (error, pair) => (error ? callback(error) : callback(null, pair.publicKey, pair.privateKey)));
};
Object.defineProperty(generateKeyPair, Symbol.for('nodejs.util.promisify.custom'), { value: (kind, options) => new Promise((resolve, reject) => later(pairJob(kind, options), (error, pair) => (error ? reject(error) : resolve(pair)))) });
const secretJob = (kind, options) => {
  check.string(kind, 'type');
  check.object(options, 'options');
  const { length } = options;
  if (kind === 'hmac') check.integer(length, 'options.length', 8, MOST);
  else if (kind === 'aes') check.oneOf(length, 'options.length', [128, 192, 256]);
  else throw check.invalidValue('type', kind, 'must be a supported key type');
  return () => createSecretKey(randomBytes(Math.floor(length / 8)));
};
const generateKeySync = (kind, options) => secretJob(kind, options)();
const generateKey = (kind, options, callback) => { const make = secretJob(kind, options); deferred(make)(check.function(callback, 'callback')); };

// ---- Agreeing on a secret
const agree = (curve, secret, point) => cryptoNow([keys.isOther(curve) ? '@ec-agree' : 'agree', curve], secret, point);
const diffieHellman = (options, callback) => {
  check.object(options, 'options');
  if (callback !== undefined) check.function(callback, 'callback');
  const { privateKey, publicKey } = options;
  if (!privateKey) throw check.invalidValue('options.privateKey', privateKey);
  if (!publicKey) throw check.invalidValue('options.publicKey', publicKey);
  const mine = privateKeyOf(privateKey), theirs = publicKeyOf(publicKey), kind = mine.asymmetricKeyType;
  if (theirs.type !== 'public' || mine.type !== 'private') throw wrongKind(mine.type, 'private');
  if (!['ec', 'x25519'].includes(kind) || theirs.asymmetricKeyType !== kind) throw coded('ERR_CRYPTO_INCOMPATIBLE_KEY', `Incompatible key types for Diffie-Hellman: ${kind} and ${theirs.asymmetricKeyType}`);
  const { data, curve } = partsOf(mine), other = partsOf(theirs);
  if (curve !== other.curve) throw openssl('ERR_OSSL_EVP_DIFFERENT_PARAMETERS', '03000099', 'digital envelope routines', 'different parameters');
  const run = () => buffer(agree(curve, data.secret, other.data.point));
  return callback ? deferred(run)(callback) : run();
};
const FORMS = { __proto__: null, compressed: 2, uncompressed: 4, hybrid: 6 };
const formOf = (form = 'uncompressed') => {
  const byte = FORMS[form] ?? (Object.values(FORMS).includes(form) ? form : undefined);
  if (!byte) throw coded('ERR_CRYPTO_ECDH_INVALID_FORMAT', `Invalid ECDH format: ${form}`, TypeError);
  return byte;
};
// A point with both coordinates, in another form.
const shaped = (point, form) => {
  const odd = point.at(-1) & 1;
  if (form === 4) return point;
  const out = new Uint8Array(form === 2 ? point.subarray(0, (point.length + 1) / 2) : point);
  out[0] = form + odd;
  return out;
};
const wholePoint = (curve, bytes) => {
  const first = bytes[0], size = { 'P-256': 32, 'P-384': 48, 'P-521': 66, secp256k1: 32 }[curve];
  if ((first === 6 || first === 7) && (bytes.length !== 1 + 2 * size || (bytes.at(-1) & 1) !== first - 6)) return undefined;
  const plain = first === 6 || first === 7 ? Uint8Array.of(4, ...bytes.subarray(1)) : bytes;
  try { return cryptoNow(['@ec-expand', curve], plain); } catch { return undefined; }
};
const curveOrFail = (name) => { check.string(name, 'curve'); return curveNamed(name) ?? (() => { throw coded('ERR_CRYPTO_INVALID_CURVE', 'Invalid EC curve name', TypeError); })(); };
class ECDH {
  #curve; #secret; #point;
  constructor(name) { this.#curve = curveOrFail(name); }
  generateKeys(encoding, form) {
    this.#secret = cryptoNow([keys.isOther(this.#curve) ? '@ec-generate' : 'generate', this.#curve]);
    this.#point = publicPoint(this.#curve, this.#secret);
    return this.getPublicKey(encoding, form);
  }
  getPublicKey(encoding, form) {
    const byte = formOf(form);
    if (!this.#point) throw coded('ERR_CRYPTO_OPERATION_FAILED', 'Failed to get ECDH public key');
    return encode(shaped(this.#point, byte), encoding);
  }
  getPrivateKey(encoding) {
    if (!this.#secret) throw coded('ERR_CRYPTO_OPERATION_FAILED', 'Failed to get ECDH private key');
    // Without zeros in front, as a number is written
    let start = 0;
    while (start < this.#secret.length - 1 && !this.#secret[start]) start++;
    return encode(this.#secret.slice(start), encoding);
  }
  setPrivateKey(key, encoding) {
    const bytes = given(key, 'key', encoding), size = { 'P-256': 32, 'P-384': 48, 'P-521': 66, secp256k1: 32 }[this.#curve], secret = new Uint8Array(size), bad = () => coded('ERR_CRYPTO_INVALID_KEYTYPE', 'Private key is not valid for specified curve.');
    if (!bytes.length || bytes.length > size) throw bad();
    secret.set(bytes, size - bytes.length);
    let point;
    try { point = publicPoint(this.#curve, secret); } catch { throw bad(); }
    [this.#secret, this.#point] = [secret, point];
    return this;
  }
  setPublicKey(key, encoding) {
    const point = wholePoint(this.#curve, given(key, 'key', encoding));
    if (!point) throw coded('ERR_CRYPTO_OPERATION_FAILED', 'Failed to convert Buffer to EC_POINT');
    this.#point = point;
    return this;
  }
  computeSecret(other, from, to) {
    const point = wholePoint(this.#curve, given(other, 'otherPublicKey', from));
    if (!point) throw coded('ERR_CRYPTO_ECDH_INVALID_PUBLIC_KEY', 'Public key is not valid for specified curve');
    if (!this.#secret) throw coded('ERR_CRYPTO_OPERATION_FAILED', 'Failed to compute ECDH key');
    return encode(agree(this.#curve, this.#secret, point), to);
  }
  static convertKey(key, name, from, to, form) {
    const bytes = given(key, 'key', from), curve = curveOrFail(name), byte = formOf(form), point = wholePoint(curve, bytes);
    if (!point) throw coded('ERR_CRYPTO_OPERATION_FAILED', 'Failed to convert Buffer to EC_POINT');
    return encode(shaped(point, byte), to);
  }
}

const bigOf = (bytes) => (bytes.length ? BigInt(`0x${buffer(bytes).toString('hex')}`) : 0n);
const bytesOfBig = (n, size = 0) => { const text = n.toString(16); return hexed(text.padStart(Math.max(text.length + (text.length & 1), size * 2), '0')); };
// The groups of RFC 2409 and 3526: 2^n - 2^(n-64) - 1 + 2^64 * (the first bits of pi + a number).
const GROUPS = { __proto__: null, modp1: [768, 149686], modp2: [1024, 129093], modp5: [1536, 741804], modp14: [2048, 124476], modp15: [3072, 1690314], modp16: [4096, 240904], modp17: [6144, 929484], modp18: [8192, 4743158] };
const piTimes = (bits) => { // Machin's formula
  const extra = 64n, one = 1n << (BigInt(bits) + extra), arctan = (x) => { let sum = 0n, power = one / x, sign = 1n; for (let k = 1n; power; k += 2n) { sum += sign * (power / k); power /= x * x; sign = -sign; } return sum; };
  return (4n * (4n * arctan(5n) - arctan(239n))) >> extra;
};
const primes = new Map();
const groupPrime = (name) => {
  if (!primes.has(name)) {
    const [bits, offset] = GROUPS[name], n = BigInt(bits);
    primes.set(name, bytesOfBig((1n << n) - (1n << (n - 64n)) - 1n + (1n << 64n) * (piTimes(bits - 130) + BigInt(offset))));
  }
  return primes.get(name);
};
const isPrime = (bytes, checks = 0) => cryptoNow(['@is-prime', '', checks], bytes)[0] === 1;
class Exchange {
  #prime; #generator; #public; #secret; #error;
  _set(prime, generator) { this.#prime = prime; this.#generator = generator; }
  // What is wrong with the group, as OpenSSL counts it
  get verifyError() {
    if (this.#error === undefined) {
      const p = bigOf(this.#prime), g = bigOf(this.#generator);
      this.#error = Object.keys(GROUPS).some((name) => GROUPS[name][0] === this.#prime.length * 8 && groupPrime(name).equals(this.#prime)) ? 0 : (!isPrime(this.#prime) ? 1 : !isPrime(bytesOfBig((p - 1n) / 2n)) ? 2 : 0) | (g <= 1n || g >= p - 1n ? 8 : 0);
    }
    return this.#error;
  }
  #power(base, exponent) { return new Uint8Array(bytesOfBig(bigOf(cryptoNow(['@power', ''], base, exponent, this.#prime)), this.#prime.length)); }
  generateKeys(encoding) {
    if (!this.#secret) {
      const p = bigOf(this.#prime);
      if (p < 5n) throw coded('ERR_CRYPTO_OPERATION_FAILED', 'Key generation failed');
      let x;
      do x = bigOf(randomBytes(this.#prime.length)) % (p - 1n); while (x < 2n);
      this.#secret = bytesOfBig(x);
    }
    this.#public = this.#power(this.#generator, this.#secret);
    return this.getPublicKey(encoding);
  }
  computeSecret(other, from, to) {
    const bytes = given(other, 'otherPublicKey', from), y = bigOf(bytes), p = bigOf(this.#prime);
    if (y <= 1n) throw coded('ERR_CRYPTO_INVALID_KEYLEN', 'Supplied key is too small', RangeError);
    if (y >= p - 1n) throw coded('ERR_CRYPTO_INVALID_KEYLEN', 'Supplied key is too large', RangeError);
    if (!this.#secret) throw coded('ERR_CRYPTO_OPERATION_FAILED', 'No private key');
    return encode(this.#power(bytes, this.#secret), to);
  }
  getPrime(encoding) { return encode(Buffer.from(this.#prime), encoding); }
  getGenerator(encoding) { return encode(Buffer.from(this.#generator), encoding); }
  getPublicKey(encoding) { if (!this.#public) throw coded('ERR_CRYPTO_INVALID_STATE', 'No public key - did you forget to generate one?'); return encode(Buffer.from(this.#public), encoding); }
  getPrivateKey(encoding) { if (!this.#secret) throw coded('ERR_CRYPTO_INVALID_STATE', 'No private key - did you forget to generate one?'); return encode(Buffer.from(this.#secret), encoding); }
  _keys(name, bytes) { if (name === 'public') this.#public = bytes; else this.#secret = bytes; return this; }
}
class DiffieHellman extends Exchange {
  constructor(size, from, generator, encoding) {
    super();
    if (typeof size !== 'number' && typeof size !== 'string' && !isBytes(size)) throw check.invalidType('sizeOrKey', ['number', 'string', 'ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'], size);
    if (typeof size === 'number') check.int32(size, 'sizeOrKey');
    if (from && from !== 'buffer' && !Buffer.isEncoding(from)) [from, generator, encoding] = [undefined, from, generator];
    if (generator === undefined || generator === null || generator === false) generator = 2;
    else if (typeof generator !== 'number' && typeof generator !== 'string' && !isBytes(generator)) throw check.invalidType('generator', ['number', 'string', 'ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'], generator);
    if (typeof generator === 'number') { check.int32(generator, 'generator'); generator = bytesOfBig(BigInt(Math.max(generator, 0))); } else generator = Buffer.from(copyOf(generator, encoding));
    let prime;
    if (typeof size === 'number') {
      if (size < 2) throw openssl('ERR_OSSL_DH_MODULUS_TOO_SMALL', '0280007E', 'Diffie-Hellman routines', 'modulus too small');
      if (bigOf(generator) <= 1n) throw openssl('ERR_OSSL_DH_BAD_GENERATOR', '02800065', 'Diffie-Hellman routines', 'bad generator');
      // What the prime is modulo a small number, so that the generator is one, as OpenSSL has it
      const [step, rest] = { 2: [24, 23], 5: [60, 59] }[bigOf(generator)] ?? [12, 11];
      prime = Buffer.from(cryptoNow(['@prime', '', size, 1], ...(size < 128 ? [new Uint8Array(0), new Uint8Array(0)] : [Uint8Array.of(step), Uint8Array.of(rest)])));
    } else prime = Buffer.from(copyOf(size, from));
    if (!prime.length) throw openssl('ERR_OSSL_DH_MODULUS_TOO_SMALL', '0280007E', 'Diffie-Hellman routines', 'modulus too small');
    this._set(prime, generator);
  }
  setPublicKey(key, encoding) { return this._keys('public', copyOf(given(key, 'key', encoding))); }
  setPrivateKey(key, encoding) { return this._keys('private', copyOf(given(key, 'key', encoding))); }
}
class DiffieHellmanGroup extends Exchange {
  constructor(name) {
    super();
    check.string(name, 'name');
    if (!(name.toLowerCase() in GROUPS)) throw coded('ERR_CRYPTO_UNKNOWN_DH_GROUP', 'Unknown DH group');
    this._set(groupPrime(name.toLowerCase()), Buffer.from([2]));
  }
}

const primeOptions = (size, options = {}) => {
  check.int32(size, 'size', 1);
  check.object(options, 'options');
  const { safe = false, bigint = false } = options, part = (name) => {
    const value = options[name];
    if (value === undefined) return new Uint8Array(0);
    if (typeof value === 'bigint') { if (value < 0n) throw check.outOfRange(`options.${name}`, '>= 0', value); return bytesOfBig(value); }
    if (!isBytes(value)) throw check.invalidType(`options.${name}`, ['ArrayBuffer', 'TypedArray', 'Buffer', 'DataView', 'bigint'], value);
    return bytesOf(value);
  };
  check.boolean(safe, 'options.safe');
  check.boolean(bigint, 'options.bigint');
  const add = part('add'), rem = part('rem');
  if (add.length && bigOf(add).toString(2).length > size) throw coded('ERR_OUT_OF_RANGE', 'invalid options.add', RangeError);
  if (add.length && bigOf(add) <= bigOf(rem)) throw coded('ERR_OUT_OF_RANGE', 'invalid options.rem', RangeError);
  return { words: ['@prime', '', size, safe ? 1 : 0], parts: [add, rem], finish: (bytes) => (bigint ? bigOf(bytes) : new Uint8Array(bytesOfBig(bigOf(bytes), Math.ceil(size / 8))).buffer), failed: () => coded('ERR_CRYPTO_OPERATION_FAILED', 'There is no such prime') };
};
const generatePrimeSync = (size, options) => now(primeOptions(size, options));
const generatePrime = (size, options, callback) => {
  if (typeof options === 'function') [options, callback] = [undefined, options];
  const job = primeOptions(size, options);
  later(job, check.function(callback, 'callback'));
};
const checkJob = (candidate, options = {}) => {
  if (typeof candidate === 'bigint') { if (candidate < 0n) throw check.outOfRange('candidate', '>= 0', candidate); candidate = bytesOfBig(candidate); }
  if (!isBytes(candidate)) throw check.invalidType('candidate', ['ArrayBuffer', 'TypedArray', 'Buffer', 'DataView', 'bigint'], candidate);
  check.object(options, 'options');
  const { checks = 0 } = options;
  check.int32(checks, 'options.checks', 0);
  return { words: ['@is-prime', '', checks], parts: [bytesOf(candidate)], finish: (bytes) => bytes[0] === 1 };
};
const checkPrimeSync = (candidate, options) => now(checkJob(candidate, options));
const checkPrime = (candidate, options, callback) => {
  if (typeof options === 'function') [options, callback] = [undefined, options];
  const job = checkJob(candidate, options);
  later(job, check.function(callback, 'callback'));
};

// ---- Ciphers
const CIPHERS = ['aes-128-cbc', 'aes-128-cfb', 'aes-128-ctr', 'aes-128-ecb', 'aes-128-gcm', 'aes-128-ofb', 'aes-192-cbc', 'aes-192-cfb', 'aes-192-ctr', 'aes-192-ecb', 'aes-192-gcm', 'aes-192-ofb', 'aes-256-cbc', 'aes-256-cfb', 'aes-256-ctr', 'aes-256-ecb', 'aes-256-gcm', 'aes-256-ofb', 'aes-256-xts', 'bf-cbc', 'bf-ecb', 'chacha20-poly1305', 'des-cbc', 'des-ecb', 'des-ede', 'des-ede-cbc', 'des-ede3-cbc', 'rc2-cbc', 'rc4'];
const MODES = ['stream', 'ecb', 'cbc', 'cfb', 'ofb', 'ctr', 'gcm', 'xts'];
const cipherName = (name) => {
  const known = String(name).toLowerCase().replace(/^id-aes(\d+)-/, 'aes-$1-').replace(/^aes-?(\d+)$/, 'aes-$1-cbc').replace(/^des-?3$/, 'des-ede3-cbc').replace(/^blowfish$/, 'bf-cbc').replace(/^des-ede-ecb$/, 'des-ede');
  return CIPHERS.includes(known) ? known : undefined;
};
const infos = new Map();
const infoOf = (name) => {
  if (!infos.has(name)) {
    const [keyLength, ivLength, blockSize, mode, nid] = buffer(cryptoNow(['@cipher-info', name])).toString().split(' ').map(Number);
    infos.set(name, { mode: MODES[mode], name: name === 'chacha20-poly1305' ? name : `${name}`, nid: name === 'chacha20-poly1305' ? 1018 : nid, ...(blockSize > 1 && { blockSize }), ...(ivLength && { ivLength }), keyLength });
  }
  return infos.get(name);
};
const getCipherInfo = (name, options = {}) => {
  if (typeof name !== 'string' && typeof name !== 'number') throw check.invalidType('nameOrNid', ['string', 'number'], name);
  if (typeof name === 'number') check.int32(name, 'nameOrNid');
  check.object(options, 'options');
  for (const one of ['keyLength', 'ivLength']) if (options[one] !== undefined) check.int32(options[one], `options.${one}`);
  const known = typeof name === 'number' ? CIPHERS.find((one) => infoOf(one).nid === name) : cipherName(name);
  if (!known) return undefined;
  const info = { ...infoOf(known) }, sealed = isSealed(known);
  if (options.keyLength !== undefined && options.keyLength !== info.keyLength) return undefined;
  if (options.ivLength !== undefined) { if (sealed ? options.ivLength < 1 || (known === 'chacha20-poly1305' && options.ivLength > 12) : options.ivLength !== (info.ivLength ?? 0)) return undefined; info.ivLength = options.ivLength; }
  return info;
};
const isSealed = (name) => name.endsWith('-gcm') || name === 'chacha20-poly1305';
const TAGS = [4, 8, 12, 13, 14, 15, 16];
const badState = (name) => coded('ERR_CRYPTO_INVALID_STATE', `Invalid state for operation ${name}`);
class CipherBase extends Transform {
  #kept; #encrypts; #sealed; #decoder; #encoding; #tag; #length; #total = 0; #block; #done = false; #begun = false;
  constructor(encrypts, name, key, iv, options) {
    super(options);
    check.string(name, 'cipher');
    if (key instanceof CryptoKey) key = KeyObject.from(key);
    if (key instanceof KeyObject && key.type !== 'secret') throw wrongKind(key.type, 'secret');
    if (!(key instanceof KeyObject) && typeof key !== 'string' && !isBytes(key)) throw check.invalidType('key', KEY, key);
    if (iv !== null && typeof iv !== 'string' && !isBytes(iv)) throw check.invalidType('iv', ['string', 'ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'], iv);
    const known = cipherName(name);
    if (!known) throw coded('ERR_CRYPTO_UNKNOWN_CIPHER', 'Unknown cipher');
    const { keyLength, ivLength = 0, blockSize = 1 } = infoOf(known), secret = copyOf(key), start = iv === null ? new Uint8Array(0) : copyOf(iv);
    this.#encrypts = encrypts;
    this.#sealed = isSealed(known);
    this.#block = blockSize;
    if (secret.length !== keyLength) throw coded('ERR_CRYPTO_INVALID_KEYLEN', 'Invalid key length', RangeError);
    if (this.#sealed ? !start.length || (known === 'chacha20-poly1305' && start.length > 12) : start.length !== ivLength) throw coded('ERR_CRYPTO_INVALID_IV', 'Invalid initialization vector', TypeError);
    const { authTagLength } = options ?? {};
    if (this.#sealed && authTagLength !== undefined && authTagLength !== null) {
      if (typeof authTagLength !== 'number' || authTagLength !== authTagLength >>> 0) throw check.invalidValue('options.authTagLength', authTagLength);
      if (known === 'chacha20-poly1305' ? authTagLength < 1 || authTagLength > 16 : !TAGS.includes(authTagLength)) throw coded('ERR_CRYPTO_INVALID_AUTH_TAG', `Invalid authentication tag length: ${authTagLength}`, TypeError);
      this.#length = authTagLength;
    }
    this.#kept = new Kept(['@s-cipher', known, encrypts ? 1 : 0, this.#sealed ? this.#length ?? 16 : 0], secret, start);
  }
  // Text can end in the middle of a character, which the next piece goes on with.
  #out(bytes, encoding, last) {
    if (!encoding || encoding === 'buffer') return buffer(bytes);
    encoding = String(encoding);
    if (this.#decoder && this.#encoding !== encoding.toLowerCase()) throw Object.assign(new Error('Cannot change encoding'), { code: 'ERR_INTERNAL_ASSERTION' });
    this.#decoder ??= new StringDecoder(encoding);
    this.#encoding = encoding.toLowerCase();
    return last ? this.#decoder.end(buffer(bytes)) : this.#decoder.write(buffer(bytes));
  }
  update(data, from, to) {
    if (typeof data !== 'string' && !ArrayBuffer.isView(data)) throw check.invalidType('data', DATA, data);
    if (this.#done) throw new Error('Trying to add data in unsupported state');
    const bytes = bytesOf(data, from);
    if (typeof data === 'string' && from === 'hex' && data.length % 2) throw check.invalidValue('encoding', from, `is invalid for data of length ${data.length}`);
    if (!this.#begun && this.#sealed && !this.#encrypts && this.#tag) this.#kept.run('tag', this.#tag);
    this.#begun = true;
    this.#total += bytes.length;
    let out;
    try { out = this.#kept.run('add', bytes); } catch { throw new Error('Trying to add data in unsupported state'); }
    return this.#out(out, to);
  }
  final(encoding) {
    if (this.#done) throw coded('ERR_CRYPTO_INVALID_STATE', 'Unsupported state');
    if (this.#sealed && !this.#encrypts) {
      if (!this.#tag) { this.#over(); throw new Error('Unsupported state or unable to authenticate data'); }
      if (!this.#begun) this.#kept.run('tag', this.#tag);
    }
    let out;
    try { out = this.#kept.run('end'); } catch {
      this.#over();
      if (this.#sealed) throw new Error('Unsupported state or unable to authenticate data');
      throw this.#encrypts || this.#total % this.#block || !this.#total ? openssl('ERR_OSSL_WRONG_FINAL_BLOCK_LENGTH', '1C80006B', 'Provider routines', 'wrong final block length') : badDecrypt();
    }
    this.#over();
    if (this.#sealed && this.#encrypts) { const n = this.#length ?? 16; this.#tag = out.slice(-n); out = out.subarray(0, -n); }
    return this.#out(out, encoding, true);
  }
  #over() { this.#done = true; this.#kept.free(); }
  setAutoPadding(on) {
    if (this.#done) throw badState('setAutoPadding');
    this.#kept.tell('padding', on === undefined || on ? 1 : 0);
    return this;
  }
  setAAD(data, options) {
    const bytes = given(data, 'buffer', options?.encoding, ['string', 'ArrayBuffer', 'Buffer', 'TypedArray', 'DataView']);
    if (!this.#sealed || this.#done || this.#begun) throw badState('setAAD');
    this.#kept.run('extra', bytes);
    return this;
  }
  _tag() { if (!this.#sealed || !this.#encrypts || !this.#done || !this.#tag) throw badState('getAuthTag'); return Buffer.from(this.#tag); }
  _setTag(tag, encoding) {
    const bytes = copyOf(given(tag, 'buffer', encoding));
    if (!this.#sealed || this.#done || this.#tag) throw badState('setAuthTag');
    if (this.#length !== undefined ? bytes.length !== this.#length : bytes.length !== 16) throw coded('ERR_CRYPTO_INVALID_AUTH_TAG', `Invalid authentication tag length: ${bytes.length}`, TypeError);
    this.#tag = bytes;
    return this;
  }
  get _isSealed() { return this.#sealed; }
  _transform(chunk, encoding, callback) { try { callback(null, this.update(chunk, encoding)); } catch (error) { callback(error); } }
  _flush(callback) { try { this.push(this.final()); callback(); } catch (error) { callback(error); } }
}
class Cipheriv extends CipherBase {
  constructor(name, key, iv, options) { super(true, name, key, iv, options); }
  getAuthTag() { return this._tag(); }
}
class Decipheriv extends CipherBase {
  constructor(name, key, iv, options) { super(false, name, key, iv, options); }
  setAuthTag(tag, encoding) { return this._setTag(tag, encoding); }
}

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
const publicEncrypt = rsaCipher('@rsa-encrypt', publicKeyOf, 4), privateDecrypt = rsaCipher('@rsa-decrypt', privateKeyOf, 4);
// The other way around, as old signatures are made
const rsaRaw = (op, readIt) => (input, data) => {
  const key = readIt(input), parts = partsOf(key).data;
  if (key.asymmetricKeyType !== 'rsa') throw coded('ERR_OSSL_EVP_OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE', 'operation not supported for this keytype');
  try { return buffer(cryptoNow([op, '', isPlain(input) ? input.padding ?? 1 : 1], op === '@rsa-public' ? keys.rsaPublicOf(parts) : parts.pkcs1, given(data, 'buffer', input?.encoding))); } catch (error) {
    if (error.code) throw error;
    throw op === '@rsa-private' ? openssl('ERR_OSSL_RSA_DATA_TOO_LARGE_FOR_KEY_SIZE', '0200006E', 'rsa routines', 'data too large for key size') : openssl('ERR_OSSL_RSA_PADDING_CHECK_FAILED', '02000072', 'rsa routines', 'padding check failed');
  }
};
const privateEncrypt = rsaRaw('@rsa-private', privateKeyOf), publicDecrypt = rsaRaw('@rsa-public', publicKeyOf);

const Callable = Object.fromEntries(Object.entries({ Hash, Hmac, Sign, Verify, ECDH, DiffieHellman, DiffieHellmanGroup, Cipheriv, Decipheriv }).map(([name, Class]) => [name, callable(Class)]));
let engineFips = 0;
module.exports = {
  ...Callable, X509Certificate, KeyObject,
  publicEncrypt, privateDecrypt, privateEncrypt, publicDecrypt, getCipherInfo,
  createHash, createHmac, hash, getHashes: () => [...HASH_NAMES], getCiphers: () => [...CIPHERS], getCurves: () => Object.values(CURVE_NAMES).sort(),
  randomBytes, randomFillSync, randomFill, randomInt, randomUUID, randomUUIDv7, timingSafeEqual,
  pbkdf2Sync, pbkdf2, hkdfSync, hkdf, scryptSync, scrypt,
  createSecretKey, createPrivateKey, createPublicKey, sign, verify, createSign: (name, options) => new Sign(name, options), createVerify: (name, options) => new Verify(name, options),
  generateKeyPairSync, generateKeyPair, generateKeySync, generateKey, generatePrime, generatePrimeSync, checkPrime, checkPrimeSync,
  diffieHellman, createECDH: (name) => new ECDH(name), createDiffieHellman: (...args) => new DiffieHellman(...args), createDiffieHellmanGroup: (name) => new DiffieHellmanGroup(name), getDiffieHellman: (name) => new DiffieHellmanGroup(name),
  createCipheriv: (...args) => new Cipheriv(...args), createDecipheriv: (...args) => new Decipheriv(...args),
  constants, webcrypto: crypto, subtle: crypto.subtle, getRandomValues: (view) => crypto.getRandomValues(view), getFips: () => engineFips,
  setFips(on) { if (on) throw coded('ERR_CRYPTO_FIPS_UNAVAILABLE', 'Cannot set FIPS mode in a non-FIPS build.'); engineFips = 0; },
  secureHeapUsed: () => ({ total: 0, used: 0, utilization: 0, min: 0 }),
};
// Not in lists of what there is
Object.defineProperty(module.exports, 'pseudoRandomBytes', { value: randomBytes, enumerable: false, configurable: true, writable: true });
