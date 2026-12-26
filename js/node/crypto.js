// node:crypto, over the same primitives as crypto.subtle (js/crypto.js).
const { Transform, Writable } = require('stream');
const { StringDecoder } = require('string_decoder');
const { X509Certificate, isCertificate, rawChain, chained } = require('bao:certificates');
const { cryptoNow, cryptoHead, frame, operation, CRYPTO, fromText, viewOf, keys, check, callable, der, readDER, webCrypto } = globalThis.__bao_internal;
const coded = (code, message, Type = Error) => Object.assign(new Type(message), { code });
// An error as OpenSSL makes them.
const openssl = (code, number, library, reason) => Object.assign(coded(code, `error:${number}:${library}::${reason}`), { library, reason });
const isBytes = (value) => ArrayBuffer.isView(value) || value instanceof ArrayBuffer || value instanceof SharedArrayBuffer;
const DATA = ['string', 'Buffer', 'TypedArray', 'DataView'], KEY = ['ArrayBuffer', 'Buffer', 'TypedArray', 'DataView', 'string', 'KeyObject', 'CryptoKey'];
const bytesOf = (data, encoding) => {
  if (typeof data === 'string') return fromText(data, encoding && encoding !== 'buffer' ? encoding : 'utf8');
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
// The domain in which a callback was given hears of its errors.
const bound = (callback) => (process.domain ? process.domain.bind(callback) : callback);
const later = (job, callback) => {
  callback = bound(callback);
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
  const callback = bound(check.function(args.pop(), 'callback'));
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
  copy(length = -1) { return new Kept(['@s-copy', this.#id, length]); }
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
    if (this.#given && this._givesAgain) { // as a stream it has given it already, but a program may ask once more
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
  get _givesAgain() { return true; }
  _again() { throw coded('ERR_CRYPTO_HASH_FINALIZED', 'Digest already called'); }
  _copy(options) {
    if (this.#done) throw coded('ERR_CRYPTO_HASH_FINALIZED', 'Digest already called');
    const job = this.#job.again(options?.outputLength), copy = new this.constructor(SELF, job, options);
    copy.#parts = [...this.#parts];
    copy.#size = this.#size;
    copy.#kept = this.#kept?.copy(job.length);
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
  const size = xof ? length ?? SIZES[known] : -1, open = () => new Kept(['@s-hash', known, size]);
  return { open, length: size, again: (other) => hashJob(name, other), now(data) {
    if (!xof) return cryptoNow(['@hash', known], data);
    if (length === 0) return new Uint8Array(0);
    const one = open();
    one.run('add', data);
    const out = one.run('end');
    one.free();
    return out;
  } };
};
const needsLength = (name, length) => { if (length === undefined && /^shake-?(?:128|256)$/i.test(name)) deprecated('DEP0198', 'Creating SHAKE128/256 digests without an explicit options.outputLength is deprecated.'); };
class Hash extends Digest {
  constructor(name, options, more) {
    if (name === SELF) { super(options, more); return; }
    super(hashJob(name, options?.outputLength), options);
    needsLength(name, options?.outputLength);
  }
  copy(options) { return this._copy(options); }
}
class Hmac extends Digest {
  constructor(name, key, options) {
    if (name === SELF) { super(key, options); return; }
    check.string(name, 'hmac');
    const secret = secretOf(key, options?.encoding), known = hashName(name);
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
  get _givesAgain() { return false; }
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
  if (outputLength !== undefined) check.uint32(outputLength, 'options.outputLength');
  const known = knownHash(name);
  if (known && !known.startsWith('shake') && outputLength !== undefined && outputLength !== SIZES[known]) throw coded('ERR_OSSL_EVP_NOT_XOF_OR_INVALID_LENGTH', `Output length ${outputLength} is invalid for ${name}, which does not support XOF`);
  const out = hashJob(name, outputLength).now(bytesOf(data));
  needsLength(name, outputLength);
  return encode(out, outputEncoding);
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
// The bytes of a view or buffer, whatever the program has put on the object itself
const getterOf = (prototype, name) => { const { get } = Object.getOwnPropertyDescriptor(prototype, name); return (value) => Reflect.apply(get, value, []); };
const VIEWS = [Object.getPrototypeOf(Uint8Array.prototype), DataView.prototype].map((prototype) => ['buffer', 'byteOffset', 'byteLength'].map((name) => getterOf(prototype, name)));
const kindOfView = getterOf(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag);
const wholeOf = (target) => {
  if (!ArrayBuffer.isView(target)) return [new Uint8Array(target), 1];
  const kind = kindOfView(target), [inner, offset, length] = VIEWS[kind ? 0 : 1].map((get) => get(target));
  return [new Uint8Array(inner, offset, length), kind ? globalThis[kind].BYTES_PER_ELEMENT : 1];
};
const partOf = (target, offset, size) => {
  if (!isBytes(target)) throw check.invalidType('buf', ['ArrayBuffer', 'ArrayBufferView'], target);
  const [whole, unit] = wholeOf(target);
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
  callback = bound(callback);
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
const randomUUID = (options) => { uuidOptions(options); return webCrypto.randomUUID(); };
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
  if (N < 2 || N & (N - 1)) throw bad();
  if (p * r > 2 ** 30 - 1 || (r < 4 && N >= 2 ** (r * 16)) || 128 * N * r + 128 * r * p + 256 * r > (set.maxmem || 32 * 1024 * 1024)) throw bad(': error:030000AC:digital envelope routines::memory limit exceeded');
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
  key = secretOf(key, undefined, ['string', 'SecretKeyObject', 'ArrayBuffer', 'TypedArray', 'DataView', 'Buffer'], 'ikm');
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
const PROTECTED = { __proto__: null, '2a864886f70d0307': 'des-ede3-cbc', ...Object.fromEntries([[128, 1], [192, 21], [256, 41]].flatMap(([bits, first]) => ['ecb', 'cbc', 'ofb', 'cfb'].map((mode, i) => [`6086480165030401${(first + i).toString(16).padStart(2, '0')}`, `aes-${bits}-${mode}`]))) };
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
  try { return crypt(false, name, key, iv?.tag === 4 ? iv.body : new Uint8Array(0), data.body); } catch { throw badDecrypt(); }
};
const sealPkcs8 = (bytes, name, passphrase) => {
  const id = Object.keys(PROTECTED).find((one) => PROTECTED[one] === name);
  if (!id) throw coded('ERR_CRYPTO_UNKNOWN_CIPHER', 'Unknown cipher');
  const { keyLength, ivLength = 0 } = infoOf(name), salt = randomBytes(16), iv = randomBytes(ivLength), key = cryptoNow(['@pbkdf2', 'sha256', keyLength, 2048], passphrase, salt);
  const derivation = der(0x30, der(6, hexed('2a864886f70d01050c')), der(0x30, der(4, salt), der(2, Uint8Array.of(8, 0)), der(0x30, der(6, hexed('2a864886f70d0209')), der(5))));
  return der(0x30, der(0x30, der(6, hexed('2a864886f70d01050d')), der(0x30, derivation, der(0x30, der(6, hexed(id)), ...(ivLength ? [der(4, iv)] : [])))), der(4, crypt(true, name, key, iv, bytes)));
};
// OpenSSL's own way from a password to a key
const oldKey = (passphrase, salt, length) => {
  let out = Buffer.alloc(0), last = Buffer.alloc(0);
  while (out.length < length) { last = cryptoNow(['@hash', 'md5'], Buffer.concat([last, passphrase, salt])); out = Buffer.concat([out, last]); }
  return out.subarray(0, length);
};
const oldName = (name) => (name === 'des-ede3-cbc' ? 'DES-EDE3-CBC' : name.toUpperCase());

// ---- Keys. The data is what js/crypto.js uses: n and e (and pkcs1) for RSA, else point and secret.
// Kinds that only node:crypto has say so themselves (`kind`) and keep the DER of their settings
// (`id`): rsa-pss is as RSA, dsa has p, q, g, y (and x), dh has p, g, y (and x).
const KINDS = { __proto__: null, 'P-224': 'ec', 'P-256': 'ec', 'P-384': 'ec', 'P-521': 'ec', secp256k1: 'ec', Ed25519: 'ed25519', X25519: 'x25519' }, CURVE_NAMES = { __proto__: null, 'P-224': 'secp224r1', 'P-256': 'prime256v1', 'P-384': 'secp384r1', 'P-521': 'secp521r1', secp256k1: 'secp256k1' };
const SIZE_OF = { __proto__: null, 'P-224': 28, 'P-256': 32, 'P-384': 48, 'P-521': 66, secp256k1: 32 };
const invalidOther = () => openssl('ERR_OSSL_EVP_INVALID_DIGEST', '03000098', 'digital envelope routines', 'invalid digest');
const curveNamed = (name) => ({ __proto__: null, secp224r1: 'P-224', 'p-224': 'P-224', prime256v1: 'P-256', secp256r1: 'P-256', 'p-256': 'P-256', secp384r1: 'P-384', 'p-384': 'P-384', secp521r1: 'P-521', 'p-521': 'P-521', secp256k1: 'secp256k1' })[String(name).toLowerCase()];
const publicPoint = (curve, secret) => cryptoNow([keys.isOther(curve) ? '@ec-public' : 'public', curve], secret);
const power = (base, exponent, modulus) => cryptoNow(['@power', ''], base, exponent, modulus);
const incompatible = (what, why) => coded('ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS', `The selected key encoding ${what} ${why}.`);
const warned = new Set();
const deprecated = (code, text) => { if (!warned.has(code)) { warned.add(code); process.emitWarning(text, 'DeprecationWarning', code); } };

class Handle { constructor(data, curve) { this.data = data; this.curve = curve; } }
let slotsOf, isKey;
class KeyObject {
  #slots;
  constructor(type, handle) {
    if (type !== 'secret' && type !== 'public' && type !== 'private') throw check.invalidValue('type', type);
    if (!(handle instanceof Handle)) throw check.invalidType('handle', 'object', handle);
    this.#slots = { type, data: handle.data, curve: handle.curve };
  }
  static {
    isKey = (value) => value !== null && typeof value === 'object' && #slots in value;
    slotsOf = (key) => { if (!isKey(key)) throw check.make(TypeError, 'ERR_INVALID_THIS', 'Value of "this" must be of type KeyObject'); return key.#slots; };
  }
  static from(key) {
    if (!keys.isWebKey(key)) throw check.invalidType('key', 'CryptoKey', key);
    if (!key.extractable) deprecated('DEP0204', 'Passing a non-extractable CryptoKey to KeyObject.from() is deprecated.');
    return keyFrom(key);
  }
  get type() { return slotsOf(this).type; }
  toCryptoKey(algorithm, extractable, usages) {
    const { type, data, curve } = slotsOf(this);
    if (data.kind) throw new DOMException(`bao has no CryptoKey for ${data.kind} keys`, 'NotSupportedError');
    return keys.cryptoKeyOf(type, data, curve, algorithm, !!extractable, usages);
  }
  equals(other) {
    if (!isKey(other)) throw check.invalidType('otherKeyObject', 'KeyObject', other);
    return sameKey(slotsOf(this), slotsOf(other));
  }
}
Object.defineProperty(KeyObject.prototype, Symbol.toStringTag, { value: 'KeyObject', configurable: true });
const slotsAs = (key, secret) => {
  const slots = slotsOf(key);
  if ((slots.type === 'secret') !== secret) throw check.make(TypeError, 'ERR_INVALID_THIS', `Value of "this" must be of type ${secret ? 'SecretKeyObject' : 'AsymmetricKeyObject'}`);
  return slots;
};
class SecretKeyObject extends KeyObject {
  constructor(handle) { super('secret', handle); }
  get symmetricKeySize() { return slotsAs(this, true).data.length; }
  export(options) {
    const { data } = slotsAs(this, true);
    if (options !== undefined) {
      check.object(options, 'options');
      check.oneOf(options.format, 'options.format', [undefined, 'buffer', 'jwk']);
      if (options.format === 'jwk') return { kty: 'oct', k: buffer(data).toString('base64url') };
    }
    return Buffer.from(data);
  }
}
class AsymmetricKeyObject extends KeyObject {
  get asymmetricKeyType() { return kindOf(slotsAs(this, false)); }
  get asymmetricKeyDetails() { return detailsOf(slotsAs(this, false)); }
}
class PublicKeyObject extends AsymmetricKeyObject {
  constructor(handle) { super('public', handle); }
  export(options) {
    const slots = slotsAs(this, false);
    return exported(slots, options?.format === 'jwk' ? { format: 'jwk' } : exportOptions(options, kindOf(slots), true));
  }
}
class PrivateKeyObject extends AsymmetricKeyObject {
  constructor(handle) { super('private', handle); }
  export(options) {
    const slots = slotsAs(this, false);
    if (options?.passphrase !== undefined && options.format !== 'pem' && options.format !== 'der') throw incompatible(options.format, 'does not support encryption');
    return exported(slots, options?.format === 'jwk' ? { format: 'jwk' } : exportOptions(options, kindOf(slots), false));
  }
}
const CLASSES = { __proto__: null, secret: SecretKeyObject, public: PublicKeyObject, private: PrivateKeyObject };
const makeKey = (type, data, curve = null) => new CLASSES[type](new Handle(data, curve));
const keyFrom = (key) => {
  const { type, algorithm: { name, namedCurve }, data } = keys.partsOfKey(key);
  if (keys.isLattice(name)) throw new DOMException(`bao has no KeyObject for ${name} keys`, 'NotSupportedError');
  return makeKey(type, data, type === 'secret' || name.startsWith('RSA') ? null : namedCurve ?? name);
};
// The same, for a CryptoKey that is given where a KeyObject belongs
const slotsOfCryptoKey = (key) => { deprecated('DEP0203', 'Passing a CryptoKey to node:crypto functions is deprecated.'); return slotsOf(keyFrom(key)); };

const kindOf = ({ type, data, curve }) => (type === 'secret' ? undefined : curve ? KINDS[curve] : data.kind ?? 'rsa');
const bitsOf = (bytes) => { let at = 0; while (at < bytes.length && !bytes[at]) at++; return at === bytes.length ? 0 : (bytes.length - at) * 8 - Math.clz32(bytes[at]) + 24; };
const detailsOf = (slots) => {
  const { data, curve } = slots;
  if (curve) return CURVE_NAMES[curve] ? { namedCurve: CURVE_NAMES[curve] } : {};
  if (data.kind === 'dsa') return { modulusLength: bitsOf(data.p), divisorLength: bitsOf(data.q) };
  if (data.kind === 'dh') return {};
  const pss = pssOf(data);
  return { modulusLength: bitsOf(data.n), publicExponent: bigOf(data.e), ...(pss && { hashAlgorithm: pss.hash, mgf1HashAlgorithm: pss.mask, saltLength: pss.salt }) };
};
const spkiOf = ({ data, curve }) => (data.kind ? der(0x30, data.id, der(3, Uint8Array.of(0), data.n ? keys.rsaPublicOf(data) : keys.integer(data.y))) : keys.spkiOf(data, curve));
const pkcs8Of = ({ data, curve }) => (data.kind ? der(0x30, INTEGER_0, data.id, der(4, data.pkcs1 ?? keys.integer(data.x))) : keys.pkcs8Of(data, curve));
const sameKey = (a, b) => {
  if (a.type !== b.type) return false;
  const [mine, theirs] = [a, b].map((slots) => (slots.type === 'secret' ? slots.data : slots.type === 'public' ? spkiOf(slots) : pkcs8Of(slots)));
  return mine.length === theirs.length && cryptoNow(['equal', ''], mine, theirs)[0] === 1;
};
const publicOnly = ({ data, curve }) => { const { pkcs1, secret, x, ...open } = data; return { type: 'public', data: open, curve }; };

// The settings of an RSA-PSS key (RFC 4055), which limit what it signs. Undefined if it has none.
const HASH_IDS = { __proto__: null, '2a864886f70d0205': 'md5', '2b0e03021a': 'sha1', '2b24030201': 'ripemd160', '608648016503040204': 'sha224', '608648016503040201': 'sha256', '608648016503040202': 'sha384', '608648016503040203': 'sha512', '608648016503040205': 'sha512-224', '608648016503040206': 'sha512-256', '608648016503040207': 'sha3-224', '608648016503040208': 'sha3-256', '608648016503040209': 'sha3-384', '60864801650304020a': 'sha3-512' };
const hashAt = (id) => HASH_IDS[buffer(readDER(id.body)[0].body).toString('hex')];
const pssOf = (data) => {
  if (data.kind !== 'rsa-pss') return undefined;
  try {
    const [, settings] = readDER(readDER(data.id)[0].body);
    if (settings?.tag !== 0x30) return undefined;
    const out = { hash: 'sha1', mask: 'sha1', salt: 20 };
    for (const { tag, body } of readDER(settings.body)) {
      const [inner] = readDER(body);
      if (tag === 0xa0) out.hash = hashAt(inner);
      if (tag === 0xa1) out.mask = hashAt(readDER(inner.body)[1]);
      if (tag === 0xa2) { if (inner.body[0] & 128 || inner.body.length > 4) return undefined; out.salt = numberOf(inner.body); }
    }
    return out;
  } catch { return undefined; }
};
const hashIdOf = (name) => { const id = Object.keys(HASH_IDS).find((one) => HASH_IDS[one] === name); if (!id) throw invalidDigest(name); return der(0x30, der(6, hexed(id)), der(5)); };
const bytesOfInt = (n) => { const four = Buffer.alloc(4); four.writeUInt32BE(n); return keys.integer(four); };
const PSS_ID = '2a864886f70d01010a', DSA_ID = '2a8648ce380401', DH_ID = '2a864886f70d010301', KIND_IDS = { __proto__: null, [PSS_ID]: 'rsa-pss', [DSA_ID]: 'dsa', [DH_ID]: 'dh' };
const pssId = (limits) => der(0x30, der(6, hexed(PSS_ID)), ...(limits ? [der(0x30,
  ...(limits.hash === 'sha1' ? [] : [der(0xa0, hashIdOf(limits.hash))]),
  ...(limits.mask === 'sha1' ? [] : [der(0xa1, der(0x30, der(6, hexed('2a864886f70d010108')), hashIdOf(limits.mask)))]),
  ...(limits.salt === 20 ? [] : [der(0xa2, bytesOfInt(limits.salt))]))] : []));
const dsaId = (p, q, g) => der(0x30, der(6, hexed(DSA_ID)), der(0x30, keys.integer(p), keys.integer(q), keys.integer(g)));
const dhId = (p, g) => der(0x30, der(6, hexed(DH_ID)), der(0x30, keys.integer(p), keys.integer(g)));

// What `export` and the encodings of new keys get. `kind` is the type of the key.
const RAW = ['raw-public', 'raw-private', 'raw-seed'];
const encodingType = (type, required, kind, isPublic, name) => {
  if (type === undefined && !required) return undefined;
  if (type === 'pkcs1') { if (kind !== undefined && kind !== 'rsa') throw incompatible(type, 'can only be used for RSA keys'); return type; }
  if (type === 'spki' && isPublic !== false) return type;
  if (type === 'pkcs8' && isPublic !== true) return type;
  if (type === 'sec1' && isPublic !== true) { if (kind !== undefined && kind !== 'ec') throw incompatible(type, 'can only be used for EC keys'); return type; }
  throw check.invalidValue(`${name}.type`, type);
};
const exportOptions = (options, kind, isPublic, name = 'options') => {
  check.object(options, 'options');
  const { format, type } = options;
  if (!['pem', 'der', 'jwk', ...RAW].includes(format)) throw check.invalidValue(`${name}.format`, format);
  if (format === 'raw-public') {
    if (!isPublic) throw check.invalidValue(`${name}.format`, format);
    if (type !== undefined && type !== 'uncompressed' && type !== 'compressed') throw check.invalidValue(`${name}.type`, type);
    return { format, type };
  }
  if (RAW.includes(format)) {
    if (isPublic) throw check.invalidValue(`${name}.format`, format);
    if (type !== undefined) throw check.invalidValue(`${name}.type`, type);
    if ((options.cipher !== undefined && options.cipher !== null) || options.passphrase !== undefined) throw incompatible('raw format', 'does not support encryption');
    return { format };
  }
  const known = encodingType(type, format !== 'jwk', kind, isPublic, name);
  if (isPublic) return { format, type: known };
  const { cipher, passphrase, encoding } = options, ciphered = cipher !== undefined && cipher !== null;
  if (ciphered) {
    if (typeof cipher !== 'string') throw check.invalidValue(`${name}.cipher`, cipher);
    if (format === 'der' && (known === 'pkcs1' || known === 'sec1')) throw incompatible(known, 'does not support encryption');
    if (typeof passphrase !== 'string' && !isBytes(passphrase)) throw check.invalidValue(`${name}.passphrase`, passphrase);
    if (!cipherName(cipher)) throw coded('ERR_CRYPTO_UNKNOWN_CIPHER', 'Unknown cipher');
    if (format === 'jwk') throw incompatible('jwk', 'does not support encryption');
  } else if (passphrase !== undefined) throw check.invalidValue(`${name}.cipher`, cipher, 'is required when a passphrase is specified');
  return { format, type: known, ...(ciphered && { cipher: cipherName(cipher), passphrase: bytesOf(passphrase, encoding) }) };
};
const pemOf = (label, bytes, head = '') => `-----BEGIN ${label}-----\n${head}${buffer(bytes).toString('base64').replace(/.{1,64}/g, '$&\n')}-----END ${label}-----\n`;
const exported = (slots, { format, type, cipher: name, passphrase }) => {
  const { data, curve } = slots, isPublic = slots.type === 'public';
  if (format === 'jwk') {
    if (data.kind) throw coded('ERR_CRYPTO_JWK_UNSUPPORTED_KEY_TYPE', 'Unsupported JWK Key Type.');
    if (curve === 'P-224') throw coded('ERR_CRYPTO_JWK_UNSUPPORTED_CURVE', 'Unsupported JWK EC curve: secp224r1.');
    return keys.jwkOf(data, curve, slots.type);
  }
  if (RAW.includes(format)) {
    if (!curve || format === 'raw-seed') throw incompatible(format, `cannot be used for ${kindOf(slots)} keys`);
    if (!isPublic) return Buffer.from(data.secret);
    return Buffer.from(KINDS[curve] === 'ec' ? shaped(data.point, type === 'compressed' ? 2 : 4) : data.point);
  }
  let bytes, label, head = '';
  if (isPublic) [bytes, label] = type === 'pkcs1' ? [keys.rsaPublicOf(data), 'RSA PUBLIC KEY'] : [spkiOf(slots), 'PUBLIC KEY'];
  else if (type === 'pkcs1') [bytes, label] = [data.pkcs1, 'RSA PRIVATE KEY'];
  else if (type === 'sec1') [bytes, label] = [keys.sec1Of(data, curve), 'EC PRIVATE KEY'];
  else [bytes, label] = [pkcs8Of(slots), 'PRIVATE KEY'];
  if (name) {
    if (type === 'pkcs8') { bytes = sealPkcs8(bytes, name, passphrase); label = 'ENCRYPTED PRIVATE KEY'; } else {
      const { keyLength, ivLength = 0 } = infoOf(name), iv = randomBytes(ivLength);
      if (ivLength < 8) throw unsupported('this cipher is not for the older form of keys');
      bytes = crypt(true, name, oldKey(passphrase, iv.subarray(0, 8), keyLength), iv, bytes);
      head = `Proc-Type: 4,ENCRYPTED\nDEK-Info: ${oldName(name)},${iv.toString('hex').toUpperCase()}\n\n`;
    }
  }
  return format === 'der' ? buffer(new Uint8Array(bytes)) : pemOf(label, bytes, head);
};

const createSecretKey = (key, encoding) => {
  if (typeof key !== 'string' && !isBytes(key)) throw check.invalidType('key', ['ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'], key);
  return makeKey('secret', copyOf(key, encoding));
};

// ---- Reading keys
// `why` is for people; the text is OpenSSL's.
const unsupported = (why) => { const error = openssl('ERR_OSSL_UNSUPPORTED', '1E08010C', 'DECODER routines', 'unsupported'); if (why) error.cause = why; return error; };
const invalidJwk = (message = 'Invalid JWK data') => coded('ERR_CRYPTO_INVALID_JWK', message, TypeError);
const JWK_PARTS = { __proto__: null, RSA: ['n', 'e', 'd', 'p', 'q', 'dp', 'dq', 'qi'], EC: ['crv', 'x', 'y', 'd'], OKP: ['crv', 'x', 'd'] };
const readJwk = (jwk, isPrivate) => {
  const { kty } = jwk, names = JWK_PARTS[kty], own = { kty };
  if (!names) throw invalidJwk('Unsupported JWK Key Type.');
  for (const name of names) if (jwk[name] !== undefined) own[name] = jwk[name];
  const wrong = () => invalidJwk(`Invalid JWK ${kty} key`), curve = kty === 'RSA' ? null : own.crv;
  if (kty === 'EC' && typeof curve === 'string' && KINDS[curve] !== 'ec') throw coded('ERR_CRYPTO_INVALID_CURVE', 'Invalid JWK EC key curve', TypeError);
  if (names.some((name) => own[name] !== undefined && typeof own[name] !== 'string') || (curve !== null && (!KINDS[curve] || (KINDS[curve] === 'ec') !== (kty === 'EC'))) || (isPrivate && own.d === undefined)) throw wrong();
  try {
    const data = keys.pairFromJwk(own, curve);
    if (KINDS[curve] === 'ec') data.point = wholePoint(curve, data.point);
    // Someone who gets a key must be able to rely on its public half.
    if (curve && (!data.point || (data.secret ? Buffer.compare(publicPoint(curve, data.secret), data.point) : KINDS[curve] !== 'ec' && data.point.length !== 32))) throw wrong();
    return { type: data.secret || data.pkcs1 ? 'private' : 'public', data, curve };
  } catch { throw wrong(); }
};
// The names of kinds that Node knows and bao does not have
const isForeign = (kind) => /^(?:ed448|x448|ml-dsa-(?:44|65|87)|ml-kem-(?:512|768|1024)|slh-dsa-(?:sha2|shake)-(?:128|192|256)[sf])$/.test(kind);
const readRaw = (bytes, format, kind, namedCurve) => {
  const wrong = (text) => coded('ERR_INVALID_ARG_VALUE', text, TypeError);
  if (['rsa', 'rsa-pss', 'dsa', 'dh'].includes(kind)) throw incompatible(format, `cannot be used for ${kind} keys`);
  if (isForeign(kind)) throw wrong('Unsupported key type');
  const curve = { __proto__: null, ec: curveNamed(namedCurve), ed25519: 'Ed25519', x25519: 'X25519' }[kind];
  if (kind !== 'ec' && !curve) throw wrong(`Invalid asymmetricKeyType: ${kind.split('\0')[0]}`);
  if (format === 'raw-seed') throw incompatible(format, `cannot be used for ${kind} keys`);
  if (!curve) throw coded('ERR_CRYPTO_INVALID_CURVE', 'Invalid EC curve name', TypeError);
  try {
    if (format === 'raw-private') {
      if (bytes.length !== (SIZE_OF[curve] ?? 32)) throw 0;
      const secret = new Uint8Array(bytes);
      return { type: 'private', data: { secret, point: publicPoint(curve, secret) }, curve };
    }
    const point = kind === 'ec' ? wholePoint(curve, bytes) : bytes.length === 32 && new Uint8Array(bytes);
    if (!point) throw 0;
    return { type: 'public', data: { point }, curve };
  } catch { throw wrong('Invalid key data'); }
};
// The first value in some DER, without what may follow it. An old way to write a sequence, without
// its length, is written anew.
const firstOf = (bytes) => {
  if (bytes[0] === 0x30 && bytes[1] === 0x80) {
    const inner = [];
    for (let at = 2; at < bytes.length;) {
      if (!bytes[at] && bytes[at + 1] === 0) return der(0x30, ...inner);
      const one = firstOf(bytes.subarray(at));
      inner.push(one);
      at += one.length;
    }
    throw new Error('the end is missing');
  }
  const long = bytes[1] & 128 ? bytes[1] & 127 : 0, size = long ? numberOf(bytes.subarray(2, 2 + long)) : bytes[1], end = 2 + long + size;
  if (!(end <= bytes.length)) throw new Error('it ends too early');
  return bytes.subarray(0, end);
};
const plain = (bytes) => { let at = 0; while (at < bytes.length - 1 && !bytes[at]) at++; return new Uint8Array(bytes.subarray(at)); };
const rsaPublicFrom = (bytes) => {
  const parts = readDER(readDER(bytes)[0].body);
  if (bytes[0] !== 0x30 || parts.length !== 2 || parts.some(({ tag }) => tag !== 2)) throw new Error('not a public RSA key');
  return { n: plain(parts[0].body), e: plain(parts[1].body) };
};
// Keys of the kinds that crypto.subtle does not know
const readOwnKind = (bytes, label) => {
  if (label === 'DSA PRIVATE KEY') {
    const [, p, q, g, y, x] = readDER(readDER(bytes)[0].body).map(({ body }) => plain(body));
    return { type: 'private', data: { kind: 'dsa', id: dsaId(p, q, g), p, q, g, y, x }, curve: null };
  }
  const isPublic = label === 'PUBLIC KEY';
  if (!isPublic && label !== 'PRIVATE KEY') return undefined;
  const parts = readDER(readDER(bytes)[0].body), id = parts[isPublic ? 0 : 1], [oid, settings] = readDER(id.body), kind = KIND_IDS[buffer(oid.body).toString('hex')];
  if (!kind) return undefined;
  const body = isPublic ? parts[1].body.subarray(1) : parts[2].body, data = { kind, id: der(0x30, new Uint8Array(id.body)) };
  if (kind === 'rsa-pss') Object.assign(data, isPublic ? rsaPublicFrom(body) : keys.rsaPrivateOf(body));
  else {
    const numbers = readDER(settings.body).map((one) => plain(one.body)), value = plain(readDER(body)[0].body);
    Object.assign(data, kind === 'dsa' ? { p: numbers[0], q: numbers[1], g: numbers[2] } : { p: numbers[0], g: numbers[1] });
    Object.assign(data, isPublic ? { y: value } : { y: power(data.g, value, data.p), x: value });
  }
  return { type: isPublic ? 'public' : 'private', data, curve: null };
};
const LABELS = { __proto__: null, spki: 'PUBLIC KEY', pkcs8: 'PRIVATE KEY', pkcs1: 'RSA', sec1: 'EC PRIVATE KEY' };
const missingPassphrase = () => coded('ERR_MISSING_PASSPHRASE', 'Passphrase required for encrypted key', TypeError);
const readEncoded = (bytes, format, type, passphrase) => {
  try {
    let label = LABELS[type];
    if (format !== 'der') {
      const pem = /-----BEGIN ((?!EC PARAMETERS|DSA PARAMETERS)[A-Z0-9 ]+)-----([^]*?)-----END \1-----/.exec(buffer(bytes).toString('latin1'));
      if (!pem) throw unsupported();
      label = pem[1];
      if (label.endsWith('CERTIFICATE')) return slotsOf(new X509Certificate(pem[0]).publicKey);
      const info = /DEK-Info: *([A-Za-z0-9-]+),([0-9A-Fa-f]+)\s/.exec(pem[2]);
      bytes = Buffer.from(info ? pem[2].slice(info.index + info[0].length) : pem[2], 'base64');
      if (info) {
        const name = cipherName(info[1]), iv = hexed(info[2]);
        if (!name) throw unsupported('a kind of encryption that bao does not have');
        const secret = passphraseOf(passphrase);
        try { bytes = crypt(false, name, oldKey(secret, iv.subarray(0, 8), infoOf(name).keyLength), iv, bytes); } catch { throw badDecrypt(); }
      }
    }
    bytes = firstOf(bytes);
    if (label === 'PRIVATE KEY' && format === 'der' && readDER(readDER(bytes)[0].body)[0].tag === 0x30) label = 'ENCRYPTED PRIVATE KEY';
    if (label === 'ENCRYPTED PRIVATE KEY') {
      if (format === 'der' && passphrase === undefined) throw missingPassphrase();
      bytes = firstOf(openPkcs8(bytes, passphraseOf(passphrase)));
      label = 'PRIVATE KEY';
    }
    const own = readOwnKind(bytes, label);
    if (own) return own;
    if (label === 'RSA PUBLIC KEY' || (label === 'RSA' && readDER(readDER(bytes)[0].body).length < 9)) return { type: 'public', data: rsaPublicFrom(bytes), curve: null };
    const { data, curve, type: found } = keys.readAnyKey(bytes, label);
    if (data.secret && !data.point) data.point = publicPoint(curve, data.secret);
    else if (KINDS[curve] === 'ec') data.point = wholePoint(curve, data.point) ?? (() => { throw unsupported('the point is not on the curve'); })();
    return { type: found, data, curve };
  } catch (error) { throw error.code && typeof error.code === 'string' ? error : unsupported(error.message); }
};
// A key in a file, by its URL
const hrefOf = Object.getOwnPropertyDescriptor(URL.prototype, 'href').get;
const isURL = (value) => { try { hrefOf.call(value); return true; } catch { return false; } };
const readStore = (url, name, passphrase, properties) => {
  const href = hrefOf.call(url), path = href.startsWith('file:') ? require('url').fileURLToPath(href) : href;
  if (path.includes('\0')) throw check.invalidValue(name, url, 'must be a URL without null bytes');
  if (properties !== undefined) {
    check.string(properties, `${name}.properties`);
    if (properties.includes('\0')) throw check.invalidValue(`${name}.properties`, properties, 'must be a string without null bytes');
  }
  if (path === href) throw openssl('ERR_OSSL_OSSL_STORE_UNSUPPORTED', '1608010C', 'STORE routines', 'unsupported');
  let bytes;
  try { bytes = require('fs').readFileSync(path); } catch (error) { throw Object.assign(new Error(`error:80000002:system library::${error.code === 'ENOENT' ? 'No such file or directory' : error.message}`), { library: 'system library' }); }
  const none = () => coded('ERR_CRYPTO_OPERATION_FAILED', 'No private key was found in the store'), isPem = bytes.includes('-----BEGIN ');
  if (passphrase === undefined && (/-----BEGIN ENCRYPTED|DEK-Info:/.test(bytes.toString('latin1')))) throw missingPassphrase();
  let slots;
  try { slots = readEncoded(bytes, isPem ? 'pem' : 'der', 'pkcs8', passphrase); } catch (error) { throw error.code === 'ERR_OSSL_UNSUPPORTED' && !error.cause?.startsWith?.('a') ? none() : error; }
  if (slots.type !== 'private') throw none();
  return slots;
};

// Reads the key that some function gets, for one of four ends: to use it as a public or a private
// key, or to make such an object of it ('use-public', 'use-private', 'new-public', 'new-private').
const keyTypes = (end) => ['ArrayBuffer', 'Buffer', 'TypedArray', 'DataView', 'string', ...(end === 'new-private' ? [] : ['KeyObject', 'CryptoKey']), ...(end.endsWith('private') ? ['URL'] : [])];
const forEnd = (slots, end, key) => {
  if (end === 'new-private') throw check.invalidType('key', keyTypes(end), key);
  if (slots.type !== 'private' && (end === 'use-private' || end === 'new-public')) throw wrongKind(slots.type, 'private');
  if (slots.type === 'secret') throw wrongKind(slots.type, 'private or public');
  return end === 'use-private' ? slots : publicOnly(slots);
};
const readKey = (input, end, name = 'key') => {
  const isPrivate = end.endsWith('private'), halved = (slots) => {
    if (isPrivate && slots.type !== 'private') throw unsupported();
    return isPrivate ? slots : publicOnly(slots);
  };
  if (typeof input === 'string' || isBytes(input)) return halved(readEncoded(bytesOf(input), 'pem'));
  if (isKey(input)) return forEnd(slotsOf(input), end, input);
  if (input instanceof CryptoKey) return forEnd(slotsOfCryptoKey(input), end, input);
  if (isPrivate && isURL(input)) return readStore(input, name);
  if (input === null || typeof input !== 'object') throw check.invalidType(name, keyTypes(end), input);
  const { key, encoding, format } = input;
  if (isKey(key)) return forEnd(slotsOf(key), end, key);
  if (key instanceof CryptoKey) return forEnd(slotsOfCryptoKey(key), end, key);
  const isData = typeof key === 'string' || isBytes(key), secret = (passphrase) => {
    if (passphrase === undefined) return undefined;
    if (typeof passphrase !== 'string' && !isBytes(passphrase)) throw check.invalidValue(`${name}.passphrase`, passphrase);
    return bytesOf(passphrase, encoding);
  };
  if (!isData && isPrivate && isURL(key)) return readStore(key, name, secret(input.passphrase), input.properties);
  if (format === 'jwk') { check.object(key, `${name}.key`); return halved(readJwk(key, isPrivate)); }
  if (RAW.includes(format)) {
    if (isPrivate && format === 'raw-public') throw check.invalidValue(`${name}.format`, format);
    if (!isData || typeof key === 'string') throw check.invalidType(`${name}.key`, ['ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'], key);
    check.string(input.asymmetricKeyType, `${name}.asymmetricKeyType`);
    if (input.asymmetricKeyType === 'ec') check.string(input.namedCurve, `${name}.namedCurve`);
    return halved(readRaw(bytesOf(key), format, input.asymmetricKeyType, input.namedCurve));
  }
  if (!isData) throw check.invalidType(`${name}.key`, keyTypes(end), key);
  if (format !== undefined && format !== 'pem' && format !== 'der') throw check.invalidValue(`${name}.format`, format);
  const type = encodingType(input.type, format === 'der', undefined, isPrivate ? false : undefined, name);
  return halved(readEncoded(bytesOf(key, encoding), format, type, secret(input.passphrase)));
};
const objectOf = ({ type, data, curve }) => makeKey(type, data, curve);
const createPrivateKey = (input) => objectOf(readKey(input, 'new-private'));
const createPublicKey = (input) => objectOf(readKey(input, 'new-public'));
// A secret key, as text, bytes or an object
const secretOf = (key, encoding, expected = KEY, name = 'key') => {
  const slots = isKey(key) ? slotsOf(key) : key instanceof CryptoKey ? slotsOfCryptoKey(key) : undefined;
  if (slots) { if (slots.type !== 'secret') throw wrongKind(slots.type, 'secret'); return new Uint8Array(slots.data); }
  if (typeof key !== 'string' && !isBytes(key)) throw check.invalidType(name, expected, key);
  return copyOf(key, encoding);
};

// What the host answers with several values in it
const partsIn = (bytes) => { const all = buffer(bytes), out = []; for (let at = 0; at < all.length;) { const n = all.readUInt32LE(at); out.push(new Uint8Array(all.subarray(at + 4, at + 4 + n))); at += 4 + n; } return out; };
// Kinds of encryption that OpenSSL left behind: RC2 and RC4 with a key from a password
const OLD_SEALS = ['2a864886f70d010c0101', '2a864886f70d010c0102', '2a864886f70d010c0105', '2a864886f70d010c0106'].map((text) => Buffer.from(`060a${text}`, 'hex'))
  .concat(Buffer.from('06082a864886f70d0302', 'hex')); // and RC2 as PBES2 names it
const parsePKCS12 = (bundle, options = {}) => {
  if (!isBytes(bundle)) throw check.invalidType('bundle', ['ArrayBuffer', 'TypedArray', 'DataView', 'Buffer'], bundle);
  check.object(options, 'options');
  const { passphrase } = options, secret = passphrase === undefined ? undefined : given(passphrase, 'options.passphrase');
  if (secret?.includes(0)) throw check.invalidValue('options.passphrase', passphrase, 'must not contain null bytes');
  const bytes = buffer(copyOf(bundle));
  let version;
  try { [version] = readDER(readDER(bytes)[0].body); } catch { /* no DER at all */ }
  if (bytes[0] !== 0x30 || version?.tag !== 2) throw coded('ERR_CRYPTO_OPERATION_FAILED', 'The bundle is not a valid PKCS#12 file');
  if (OLD_SEALS.some((id) => bytes.includes(id))) throw coded('ERR_CRYPTO_UNSUPPORTED_OPERATION', 'Unsupported PKCS12 PFX data');
  const out = cryptoNow(['@pkcs12', '', secret ? 1 : 0], bytes, secret ?? new Uint8Array(0));
  if (out.length === 1) {
    const why = String.fromCharCode(out[0]);
    if (why === '1') throw coded('ERR_CRYPTO_OPERATION_FAILED', 'The bundle is not a valid PKCS#12 file');
    if (why === '2') throw openssl('ERR_OSSL_PKCS12_MAC_VERIFY_FAILURE', '11800071', 'PKCS12 routines', 'mac verify failure');
  }
  if (out.length === 1) throw coded('ERR_CRYPTO_UNSUPPORTED_OPERATION', 'Unsupported PKCS12 PFX data');
  const [key, own, ...others] = partsIn(out);
  return {
    privateKey: key.length ? objectOf(readEncoded(key, 'der', 'pkcs8')) : null,
    certificate: own.length ? new X509Certificate(own) : null,
    additionalCertificates: others.map((one) => new X509Certificate(one)),
  };
};

// ---- SPKAC, what <keygen> sent: a public key and a challenge, signed with the key
const spkacOf = (spkac, encoding) => {
  const bytes = given(spkac, 'spkac', encoding);
  if (bytes.length > MOST) throw check.outOfRange('spkac', `<= ${MOST}`, bytes.length);
  try {
    const [inner, algorithm, signature] = readDER(readDER(Buffer.from(buffer(bytes).toString('latin1').replace(/[\s\0]+/g, ''), 'base64'))[0].body), [key, challenge] = readDER(inner.body);
    return { signed: der(inner.tag, inner.body), key: der(key.tag, key.body), challenge: Buffer.from(challenge.body), algorithm: buffer(readDER(algorithm.body)[0].body).toString('hex'), signature: signature.body.subarray(1) };
  } catch { return undefined; }
};
const SIGNED_WITH = { __proto__: null, '2a864886f70d010104': 'md5', '2a864886f70d010105': 'sha1', '2a864886f70d01010b': 'sha256', '2a864886f70d01010c': 'sha384', '2a864886f70d01010d': 'sha512', '2a8648ce3d040302': 'sha256', '2a8648ce3d040303': 'sha384', '2a8648ce3d040304': 'sha512' };
const verifySpkac = (spkac, encoding) => {
  const parts = spkacOf(spkac, encoding), name = SIGNED_WITH[parts?.algorithm];
  try { return !!name && verify(name, parts.signed, { key: parts.key, format: 'der', type: 'spki' }, parts.signature); } catch { return false; }
};
const spkacKey = (spkac, encoding) => { const parts = spkacOf(spkac, encoding); return parts ? Buffer.from(pemOf('PUBLIC KEY', parts.key)) : ''; };
const spkacChallenge = (spkac, encoding) => spkacOf(spkac, encoding)?.challenge ?? '';
function Certificate() { if (!(this instanceof Certificate)) return new Certificate(); }
for (const target of [Certificate, Certificate.prototype]) Object.assign(target, { verifySpkac, exportPublicKey: spkacKey, exportChallenge: spkacChallenge });

// ---- Signatures
// The numbers of OpenSSL's options are for programs that add them up; TLS here has no use for most of them.
// What node:tls takes when a program names no ciphers.
const DEFAULT_CIPHERS = 'TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256:TLS_AES_128_GCM_SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-ECDSA-AES256-GCM-SHA384:DHE-RSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-SHA256:DHE-RSA-AES128-SHA256:ECDHE-RSA-AES256-SHA384:DHE-RSA-AES256-SHA384:ECDHE-RSA-AES256-SHA256:DHE-RSA-AES256-SHA256:HIGH:!aNULL:!eNULL:!EXPORT:!DES:!RC4:!MD5:!PSK:!SRP:!CAMELLIA';
const constants = {
  OPENSSL_VERSION_NUMBER: 0x30000000, SSL_OP_ALL: 2147485776, SSL_OP_ALLOW_NO_DHE_KEX: 1024, SSL_OP_ALLOW_UNSAFE_LEGACY_RENEGOTIATION: 262144, SSL_OP_CIPHER_SERVER_PREFERENCE: 4194304,
  SSL_OP_CISCO_ANYCONNECT: 32768, SSL_OP_COOKIE_EXCHANGE: 8192, SSL_OP_CRYPTOPRO_TLSEXT_BUG: 2147483648, SSL_OP_DONT_INSERT_EMPTY_FRAGMENTS: 2048, SSL_OP_LEGACY_SERVER_CONNECT: 4,
  SSL_OP_NO_COMPRESSION: 131072, SSL_OP_NO_ENCRYPT_THEN_MAC: 524288, SSL_OP_NO_QUERY_MTU: 4096, SSL_OP_NO_RENEGOTIATION: 1073741824, SSL_OP_NO_SESSION_RESUMPTION_ON_RENEGOTIATION: 65536,
  SSL_OP_NO_SSLv2: 0, SSL_OP_NO_SSLv3: 33554432, SSL_OP_NO_TICKET: 16384, SSL_OP_NO_TLSv1: 67108864, SSL_OP_NO_TLSv1_1: 268435456, SSL_OP_NO_TLSv1_2: 134217728, SSL_OP_NO_TLSv1_3: 536870912,
  SSL_OP_PRIORITIZE_CHACHA: 2097152, SSL_OP_TLS_ROLLBACK_BUG: 8388608,
  ENGINE_METHOD_RSA: 1, ENGINE_METHOD_DSA: 2, ENGINE_METHOD_DH: 4, ENGINE_METHOD_RAND: 8, ENGINE_METHOD_EC: 2048, ENGINE_METHOD_CIPHERS: 64, ENGINE_METHOD_DIGESTS: 128,
  ENGINE_METHOD_PKEY_METHS: 512, ENGINE_METHOD_PKEY_ASN1_METHS: 1024, ENGINE_METHOD_ALL: 65535, ENGINE_METHOD_NONE: 0, TLS1_VERSION: 769, TLS1_1_VERSION: 770, TLS1_2_VERSION: 771,
  RSA_SSLV23_PADDING: 2, RSA_X931_PADDING: 5,
  defaultCoreCipherList: DEFAULT_CIPHERS, get defaultCipherList() { return process.execArgv.findLast((one) => one.startsWith('--tls-cipher-list='))?.slice(18) ?? DEFAULT_CIPHERS; }, TLS1_3_VERSION: 772, POINT_CONVERSION_COMPRESSED: 2, POINT_CONVERSION_UNCOMPRESSED: 4, POINT_CONVERSION_HYBRID: 6, DH_CHECK_P_NOT_SAFE_PRIME: 2, DH_CHECK_P_NOT_PRIME: 1, DH_UNABLE_TO_CHECK_GENERATOR: 4, DH_NOT_SUITABLE_GENERATOR: 8, RSA_PKCS1_PADDING: 1, RSA_NO_PADDING: 3, RSA_PKCS1_OAEP_PADDING: 4, RSA_PKCS1_PSS_PADDING: 6, RSA_PSS_SALTLEN_DIGEST: -1, RSA_PSS_SALTLEN_MAX_SIGN: -2, RSA_PSS_SALTLEN_AUTO: -2,
};
const notForKey = () => openssl('ERR_OSSL_EVP_OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE', '03000096', 'digital envelope routines', 'operation not supported for this keytype');
const provider = (code, number, reason) => openssl(`ERR_OSSL_${code}`, `1C8000${number}`, 'Provider routines', reason);
// The words for the host, by the kind of the key
const signatureOf = (op, name, slots, { padding, saltLength }) => {
  const { data, curve } = slots;
  if (curve === 'Ed25519') { if (name !== null && name !== undefined) throw provider('INVALID_DIGEST', '7A', 'invalid digest'); return [op, curve]; }
  if (curve === 'X25519' || data.kind === 'dh') throw notForKey();
  const known = hashName(name ?? 'sha256');
  if (curve) return [keys.isOther(curve) || !['sha256', 'sha384', 'sha512'].includes(known) ? `@ec-${op}` : op, curve, known];
  if (data.kind === 'dsa') return [`@dsa-${op}`, known];
  const isPss = data.kind === 'rsa-pss', limits = pssOf(data);
  padding ??= isPss ? 6 : 1;
  if (padding !== 6 && (isPss || padding !== 1)) throw provider('ILLEGAL_OR_UNSUPPORTED_PADDING_MODE', 'A5', 'illegal or unsupported padding mode');
  if (padding === 1) return [`@rsa-${op}`, known, -1];
  let salt = saltLength ?? -2;
  if (salt === -1) salt = SIZES[known];
  if (limits) {
    if (salt >= 0 && salt < limits.salt) throw provider('PSS_SALTLEN_TOO_SMALL', 'AC', 'pss saltlen too small');
    if (known !== limits.hash) throw provider('DIGEST_NOT_ALLOWED', 'AE', 'digest not allowed');
  }
  return [`@rsa-${op}`, known, salt, limits?.mask ?? known];
};
const signOptions = (input, end) => {
  if (!input && end === 'use-private') throw coded('ERR_CRYPTO_SIGN_KEY_REQUIRED', 'No key provided to sign');
  const { padding, saltLength, dsaEncoding, context } = input ?? {};
  if (padding !== undefined && padding !== padding >> 0) throw check.invalidValue('options.padding', padding);
  if (saltLength !== undefined && saltLength !== saltLength >> 0) throw check.invalidValue('options.saltLength', saltLength);
  if (dsaEncoding !== undefined && dsaEncoding !== 'der' && dsaEncoding !== 'ieee-p1363') throw check.invalidValue('options.dsaEncoding', dsaEncoding);
  if (context !== undefined && !ArrayBuffer.isView(context)) throw check.invalidType('options.context', ['Buffer', 'TypedArray', 'DataView'], context);
  return { padding, saltLength, dsaEncoding, context };
};
const noContext = ({ context }) => { if (context?.byteLength) throw coded('ERR_CRYPTO_OPERATION_FAILED', 'Context parameter is unsupported'); };
const isPairOfNumbers = ({ data, curve }) => data.kind === 'dsa' || KINDS[curve] === 'ec';
const signNow = (name, bytes, slots, options) => {
  noContext(options);
  const { data } = slots, words = signatureOf('sign', name, slots, options);
  let signature;
  try { signature = data.kind === 'dsa' ? cryptoNow(words, data.p, data.q, data.g, data.y, data.x, bytes) : cryptoNow(words, data.pkcs1 ?? data.secret, bytes); } catch (error) {
    if (!data.pkcs1) throw error;
    throw words[2] === -1 ? openssl('ERR_OSSL_RSA_DIGEST_TOO_BIG_FOR_RSA_KEY', '02000070', 'rsa routines', 'digest too big for rsa key') : openssl('ERR_OSSL_RSA_DATA_TOO_LARGE_FOR_KEY_SIZE', '0200006E', 'rsa routines', 'data too large for key size');
  }
  return buffer(isPairOfNumbers(slots) && options.dsaEncoding !== 'ieee-p1363' ? keys.ecToDER(signature) : signature);
};
const verifyNow = (name, bytes, slots, signature, options) => {
  noContext(options);
  const { data, curve } = slots, words = signatureOf('verify', name, slots, options);
  if (isPairOfNumbers(slots) && options.dsaEncoding !== 'ieee-p1363') signature = keys.ecFromDER(signature, curve, data.q?.length);
  if (!signature || (curve === 'Ed25519' && signature.length !== 64)) return false;
  if (data.kind === 'dsa') return cryptoNow(words, data.p, data.q, data.g, data.y, new Uint8Array(0), bytes, signature)[0] === 1;
  return cryptoNow(words, data.n ? keys.rsaPublicOf(data) : data.point, bytes, signature)[0] === 1;
};
const sign = (name, data, input, callback) => {
  if (name !== null && name !== undefined) check.string(name, 'algorithm');
  if (callback !== undefined) check.function(callback, 'callback');
  data = given(data, 'data');
  const options = signOptions(input, 'use-private'), slots = readKey(input, 'use-private');
  return callback ? deferred(signNow)(name, data, slots, options, callback) : signNow(name, data, slots, options);
};
const verify = (name, data, input, signature, callback) => {
  if (name !== null && name !== undefined) check.string(name, 'algorithm');
  if (callback !== undefined) check.function(callback, 'callback');
  data = given(data, 'data');
  const options = signOptions(input);
  signature = given(signature, 'signature');
  const slots = readKey(input, 'use-public');
  return callback ? deferred(verifyNow)(name, data, slots, signature, options, callback) : verifyNow(name, data, slots, signature, options);
};
class Signer extends Writable {
  #name; #parts = [];
  constructor(name, options) { super(options); check.string(name, 'algorithm'); this.#name = knownHash(name); if (!this.#name) throw coded('ERR_CRYPTO_INVALID_DIGEST', 'Invalid digest', TypeError); }
  update(data, encoding) {
    if (typeof data !== 'string' && !ArrayBuffer.isView(data)) throw check.invalidType('data', DATA, data);
    this.#parts.push(copyOf(data, encoding)); return this; }
  _write(chunk, encoding, callback) { this.update(chunk, encoding); callback(); }
  // Ed25519 has its own hash, and does not take one here.
  get signed() { return [this.#name, Buffer.concat(this.#parts)]; }
}
class Sign extends Signer { sign(key, encoding) { const options = signOptions(key, 'use-private'); return encode(signNow(...this.signed, readKey(key, 'use-private', 'privateKey'), options), encoding); } }
class Verify extends Signer {
  verify(key, signature, encoding) {
    const options = signOptions(key);
    if (key === undefined || key === null) readKey(key, 'use-public');
    signature = given(signature, 'signature', encoding);
    return verifyNow(...this.signed, readKey(key, 'use-public'), signature, options);
  }
}

// ---- New keys
const pairJob = (kind, options) => {
  check.string(kind, 'type');
  if (options !== undefined) check.object(options, 'options');
  const encodings = { publicKeyEncoding: undefined, privateKeyEncoding: undefined };
  for (const name of Object.keys(encodings)) {
    const wanted = options?.[name];
    if (wanted === undefined || wanted === null) continue;
    if (typeof wanted !== 'object') throw check.invalidValue(`options.${name}`, wanted);
    encodings[name] = exportOptions(wanted, kind, name === 'publicKeyEncoding', `options.${name}`);
  }
  const given = (name, key) => (encodings[name] ? exported(key, encodings[name]) : objectOf(key));
  const pair = (data, curve = null) => ({ publicKey: given('publicKeyEncoding', publicOnly({ data, curve })), privateKey: given('privateKeyEncoding', { type: 'private', data, curve }) });
  const some = (name, test, ...range) => { const value = options[name]; if (value === undefined || value === null) return undefined; check[test](value, `options.${name}`, ...range); return value + 0; };
  switch (kind) {
    case 'rsa': case 'rsa-pss': {
      check.object(options, 'options');
      const { modulusLength } = options;
      check.uint32(modulusLength, 'options.modulusLength');
      const e = Buffer.alloc(4);
      e.writeUInt32BE(some('publicExponent', 'uint32') ?? 65537);
      let extra;
      if (kind === 'rsa-pss') {
        const { hashAlgorithm: hash, mgf1HashAlgorithm: mask, saltLength: salt } = options;
        if (salt !== undefined) check.int32(salt, 'options.saltLength', 0);
        if (hash !== undefined) check.string(hash, 'options.hashAlgorithm');
        if (mask !== undefined) check.string(mask, 'options.mgf1HashAlgorithm');
        for (const old of ['hash', 'mgf1Hash']) if (options[old] !== undefined) throw check.invalidValue(`options.${old}`, options[old], 'is no longer supported');
        const known = hash === undefined ? 'sha1' : hashName(hash), masked = mask === undefined ? known : knownHash(mask);
        if (!masked) throw coded('ERR_CRYPTO_INVALID_DIGEST', `Invalid MGF1 digest: ${mask}`, TypeError);
        extra = { kind, id: pssId([hash, mask, salt].every((one) => one === undefined) ? undefined : { hash: known, mask: masked, salt: salt ?? (hash === undefined ? 20 : SIZES[known]) }) };
      }
      return { words: ['@rsa-generate', '', modulusLength], parts: [e], finish: (bytes) => pair({ ...keys.rsaPrivateOf(bytes), ...extra }), failed: () => (e[3] & 1 && e.readUInt32BE() > 1 ? coded('ERR_CRYPTO_OPERATION_FAILED', 'Key generation failed: the length or the exponent is not one that bao has') : openssl('ERR_OSSL_RSA_PUB_EXPONENT_OUT_OF_RANGE', '020000B2', 'rsa routines', 'pub exponent out of range')) };
    }
    case 'dsa': {
      check.object(options, 'options');
      check.uint32(options.modulusLength, 'options.modulusLength');
      const divisor = some('divisorLength', 'int32', 0) ?? -1;
      return { words: ['@dsa-generate', '', options.modulusLength, divisor], parts: [], failed: () => coded('ERR_CRYPTO_OPERATION_FAILED', 'Key generation failed: the lengths are not ones that bao has'), finish(bytes) {
        const [p, q, g, y, x] = partsIn(bytes);
        return pair({ kind, id: dsaId(p, q, g), p, q, g, y, x });
      } };
    }
    case 'dh': {
      check.object(options, 'options');
      const { group, prime, primeLength, generator } = options, has = (value) => value !== undefined && value !== null;
      for (const [one, other] of [['group', 'prime'], ['group', 'primeLength'], ['group', 'generator'], ['prime', 'primeLength']]) if (has(options[one]) && has(options[other])) throw coded('ERR_INCOMPATIBLE_OPTION_PAIR', `Option "${one}" cannot be used in combination with option "${other}"`, TypeError);
      if (has(group)) check.string(group, 'options.group');
      else if (has(prime)) { if (!ArrayBuffer.isView(prime)) throw check.invalidType('options.prime', ['Buffer', 'TypedArray', 'DataView'], prime); } else if (has(primeLength)) check.int32(primeLength, 'options.primeLength', 0);
      else throw coded('ERR_MISSING_OPTION', 'At least one of the group, prime, or primeLength options is required', TypeError);
      if (has(generator)) check.int32(generator, 'options.generator', 0);
      if (has(group) && !(group.toLowerCase() in GROUPS)) throw coded('ERR_CRYPTO_UNKNOWN_DH_GROUP', 'Unknown DH group');
      const g = plain(bytesOfBig(BigInt(generator ?? 2))), finish = (p) => {
        const x = plain(secretBelow(p));
        return pair({ kind, id: dhId(p, g), p, g, y: power(g, x, p), x });
      };
      if (!has(primeLength)) { const p = plain(has(group) ? groupPrime(group.toLowerCase()) : bytesOf(prime)); return { words: ['@power', ''], parts: [g, Uint8Array.of(1), p], finish: () => finish(p), failed: () => coded('ERR_CRYPTO_OPERATION_FAILED', 'Key generation failed') }; }
      return { ...safePrimeJob(primeLength, g), finish, failed: () => coded('ERR_CRYPTO_OPERATION_FAILED', 'Key generation failed') };
    }
    case 'ec': {
      check.object(options, 'options');
      check.string(options.namedCurve, 'options.namedCurve');
      const { paramEncoding } = options;
      if (paramEncoding !== undefined && paramEncoding !== null && !['named', 'explicit'].includes(paramEncoding)) throw check.invalidValue('options.paramEncoding', paramEncoding);
      if (!curveNamed(options.namedCurve)) throw coded('ERR_CRYPTO_INVALID_CURVE', 'Invalid EC curve name', TypeError);
    }
  }
  const curve = { __proto__: null, ec: curveNamed(options?.namedCurve), ed25519: 'Ed25519', x25519: 'X25519' }[kind];
  if (!curve) {
    if (kind === 'ed448' || kind === 'x448') throw coded('ERR_FEATURE_UNAVAILABLE_ON_PLATFORM', `bao cannot make ${kind} keys yet`);
    throw check.invalidValue('type', kind, 'must be a supported key type');
  }
  return { words: [keys.isOther(curve) ? '@ec-generate' : 'generate', curve], parts: [], finish: (secret) => pair({ secret, point: publicPoint(curve, secret) }, curve) };
};
const generateKeyPairSync = (kind, options) => now(pairJob(kind, options));
const generateKeyPair = (kind, options, callback) => {
  if (typeof options === 'function') [options, callback] = [undefined, options];
  check.function(callback, 'callback');
  later(pairJob(kind, options), (error, pair) => (error ? callback(error) : callback(null, pair.publicKey, pair.privateKey)));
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
  const mine = readKey(privateKey, 'use-private', 'options.privateKey');
  const theirs = readKey(publicKey, 'use-public', 'options.publicKey'), kind = kindOf(mine), other = kindOf(theirs), { data, curve } = mine;
  if (!['ec', 'x25519', 'dh'].includes(kind) || other !== kind) throw coded('ERR_CRYPTO_INCOMPATIBLE_KEY', `Incompatible key types for Diffie-Hellman: ${kind} and ${other}`);
  const run = () => {
    if (curve !== theirs.curve || (kind === 'dh' && [data.p, data.g].some((one, i) => bigOf(one) !== bigOf([theirs.data.p, theirs.data.g][i])))) throw kind === 'dh' ? openssl('ERR_OSSL_MISMATCHING_DOMAIN_PARAMETERS', '1C8000CB', 'Provider routines', 'mismatching domain parameters') : openssl('ERR_OSSL_EVP_DIFFERENT_PARAMETERS', '03000099', 'digital envelope routines', 'different parameters');
    if (kind === 'dh') return Buffer.from(bytesOfBig(bigOf(power(theirs.data.y, data.x, data.p)), data.p.length));
    let shared;
    try { shared = buffer(agree(curve, data.secret, theirs.data.point)); } catch { /* a point that is no key */ }
    if (!shared || (curve === 'X25519' && shared.every((byte) => !byte))) throw openssl('ERR_OSSL_FAILED_DURING_DERIVATION', '1C8000D5', 'Provider routines', 'failed during derivation');
    return shared;
  };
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
  const first = bytes[0], size = SIZE_OF[curve];
  if ((first === 6 || first === 7) && (bytes.length !== 1 + 2 * size || (bytes.at(-1) & 1) !== first - 6)) return undefined;
  const plain = first === 6 || first === 7 ? Uint8Array.of(4, ...bytes.subarray(1)) : bytes;
  try { return cryptoNow(['@ec-expand', curve], plain); } catch { return undefined; }
};
const curveOrFail = (name) => { check.string(name, 'curve'); return curveNamed(name) ?? (() => { throw coded('ERR_CRYPTO_INVALID_CURVE', 'Invalid EC curve name', TypeError); })(); };
class ECDH {
  #curve; #secret; #point; #isPair = true;
  constructor(name) { this.#curve = curveOrFail(name); }
  generateKeys(encoding, form) {
    this.#secret = cryptoNow([keys.isOther(this.#curve) ? '@ec-generate' : 'generate', this.#curve]);
    this.#point = publicPoint(this.#curve, this.#secret);
    this.#isPair = true;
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
    const bytes = given(key, 'key', encoding), size = SIZE_OF[this.#curve], secret = new Uint8Array(size), bad = () => coded('ERR_CRYPTO_INVALID_KEYTYPE', 'Private key is not valid for specified curve.');
    if (!bytes.length || bytes.length > size) throw bad();
    secret.set(bytes, size - bytes.length);
    let point;
    try { point = publicPoint(this.#curve, secret); } catch { throw bad(); }
    [this.#secret, this.#point, this.#isPair] = [secret, point, true];
    return this;
  }
  setPublicKey(key, encoding) {
    const point = wholePoint(this.#curve, given(key, 'key', encoding));
    if (!point) throw coded('ERR_CRYPTO_OPERATION_FAILED', 'Failed to convert Buffer to EC_POINT');
    this.#point = point;
    this.#isPair = !this.#secret || !Buffer.compare(point, publicPoint(this.#curve, this.#secret));
    return this;
  }
  computeSecret(other, from, to) {
    const point = wholePoint(this.#curve, given(other, 'otherPublicKey', from));
    if (!point) throw coded('ERR_CRYPTO_ECDH_INVALID_PUBLIC_KEY', 'Public key is not valid for specified curve');
    if (!this.#secret) throw coded('ERR_CRYPTO_OPERATION_FAILED', 'Failed to compute ECDH key');
    if (!this.#isPair) throw coded('ERR_CRYPTO_INVALID_KEYPAIR', 'Invalid key pair');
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
// A number that is a secret for the group of `p`
const secretBelow = (prime) => {
  const p = bigOf(prime);
  if (p < 5n) throw coded('ERR_CRYPTO_OPERATION_FAILED', 'Key generation failed');
  let x;
  do x = bigOf(randomBytes(prime.length)) % (p - 1n); while (x < 2n);
  return bytesOfBig(x);
};
// What the prime is modulo a small number, so that the generator is one, as OpenSSL has it
const safePrimeJob = (size, generator) => {
  const [step, rest] = { 2: [24, 23], 5: [60, 59] }[bigOf(generator)] ?? [12, 11];
  if (size < 2) throw openssl('ERR_OSSL_DH_MODULUS_TOO_SMALL', '0280007E', 'Diffie-Hellman routines', 'modulus too small');
  return { words: ['@prime', '', size, 1], parts: size < 128 ? [new Uint8Array(0), new Uint8Array(0)] : [Uint8Array.of(step), Uint8Array.of(rest)] };
};
class Exchange {
  #prime; #generator; #public; #secret; #error;
  _set(prime, generator) { this.#prime = prime; this.#generator = generator; }
  // What is wrong with the group, as OpenSSL counts it
  get verifyError() {
    if (this.#error === undefined) {
      const p = bigOf(this.#prime), g = bigOf(this.#generator);
      this.#error = g === 2n && Object.keys(GROUPS).some((name) => GROUPS[name][0] === this.#prime.length * 8 && groupPrime(name).equals(this.#prime)) ? 0 : (!isPrime(this.#prime) ? 1 : !isPrime(bytesOfBig((p - 1n) / 2n)) ? 2 : 0) | (g <= 1n || g >= p - 1n ? 8 : 0) | (this.#prime.length < 64 ? 128 : 0);
    }
    return this.#error;
  }
  #power(base, exponent) { return new Uint8Array(bytesOfBig(bigOf(cryptoNow(['@power', ''], base, exponent, this.#prime)), this.#prime.length)); }
  generateKeys(encoding) {
    this.#secret ??= secretBelow(this.#prime);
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
const badGenerator = () => openssl('ERR_OSSL_DH_BAD_GENERATOR', '02800065', 'Diffie-Hellman routines', 'bad generator');
class DiffieHellman extends Exchange {
  constructor(size, from, generator, encoding) {
    super();
    if (typeof size !== 'number' && typeof size !== 'string' && !isBytes(size)) throw check.invalidType('sizeOrKey', ['number', 'string', 'ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'], size);
    if (typeof size === 'number') check.int32(size, 'sizeOrKey');
    if (from && from !== 'buffer' && !Buffer.isEncoding(from)) [from, generator, encoding] = [undefined, from, generator];
    if (!generator && typeof generator !== 'string') generator = 2; // 0 too
    else if (typeof generator !== 'number' && typeof generator !== 'string' && !isBytes(generator)) throw check.invalidType('generator', ['number', 'string', 'ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'], generator);
    if (typeof generator === 'number') { check.int32(generator, 'generator'); generator = bytesOfBig(BigInt(Math.max(generator, 0))); } else generator = Buffer.from(copyOf(generator, encoding));
    let prime;
    if (typeof size === 'number') {
      if (size < 2) throw openssl('ERR_OSSL_DH_MODULUS_TOO_SMALL', '0280007E', 'Diffie-Hellman routines', 'modulus too small');
      if (bigOf(generator) <= 1n) throw badGenerator();
      const { words, parts } = safePrimeJob(size, generator);
      prime = Buffer.from(cryptoNow(words, ...parts));
    } else prime = Buffer.from(copyOf(size, from));
    if (!prime.length) throw openssl('ERR_OSSL_DH_MODULUS_TOO_SMALL', '0280007E', 'Diffie-Hellman routines', 'modulus too small');
    if (bigOf(generator) <= 1n || (prime.length > 1 && bigOf(generator) === bigOf(prime))) throw badGenerator();
    this._set(buffer(plain(prime)), buffer(plain(generator)));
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
  if (bytesOf(candidate).length >= 2 ** 26) throw openssl('ERR_OSSL_BN_BIGNUM_TOO_LONG', '01800072', 'bignum routines', 'bignum too long');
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
const CIPHER_IDS = /^(?:2\.16\.840\.1\.101\.3\.4\.1\.(\d+)|1\.2\.840\.113549\.3\.7)$/;
const cipherName = (name) => {
  const id = CIPHER_IDS.exec(name);
  if (id) return PROTECTED[id[1] ? `6086480165030401${(+id[1]).toString(16).padStart(2, '0')}` : '2a864886f70d0307'];
  const known = String(name).toLowerCase().replace(/^id-aes(\d+)-/, 'aes-$1-').replace(/^aes-?(\d+)$/, 'aes-$1-cbc').replace(/^des-?3$/, 'des-ede3-cbc').replace(/^blowfish$/, 'bf-cbc').replace(/^des-ede-ecb$/, 'des-ede');
  return CIPHERS.includes(known) ? known : undefined;
};
const infos = new Map();
const infoOf = (name) => {
  if (!infos.has(name)) {
    const [keyLength, ivLength, blockSize, mode, nid] = buffer(cryptoNow(['@cipher-info', name])).toString().split(' ').map(Number);
    infos.set(name, { mode: MODES[mode], name: name.replace(/^aes-(\d+)-gcm$/, 'id-aes$1-gcm'), nid: name === 'chacha20-poly1305' ? 1018 : nid, keyLength, ...(MODES[mode] !== 'stream' && { blockSize }), ...(ivLength && { ivLength }) });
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
  const info = { __proto__: null, ...infoOf(known) }, sealed = isSealed(known);
  if (options.keyLength !== undefined && options.keyLength !== info.keyLength) return undefined;
  if (options.ivLength !== undefined) { if (sealed ? options.ivLength < 1 || (known === 'chacha20-poly1305' && options.ivLength > 12) : options.ivLength !== (info.ivLength ?? 0)) return undefined; info.ivLength = options.ivLength; }
  return info;
};
const isSealed = (name) => name.endsWith('-gcm') || name === 'chacha20-poly1305';
const TAGS = [4, 8, 12, 13, 14, 15, 16];
const badState = (name) => coded('ERR_CRYPTO_INVALID_STATE', `Invalid state for operation ${name}`);
class CipherBase extends Transform {
  #kept; #encrypts; #sealed; #decoder; #tag; #length; #total = 0; #block; #done = false; #begun = false;
  constructor(encrypts, name, key, iv, options) {
    super(options);
    check.string(name, 'cipher');
    const authTagLength = options?.authTagLength ?? undefined, more = {};
    if (authTagLength !== undefined && authTagLength !== authTagLength >>> 0) throw check.invalidValue('options.authTagLength', authTagLength);
    for (const one of ['ctsMode', 'xtsStandard']) if ((more[one] = options?.[one] ?? undefined) !== undefined) check.string(more[one], `options.${one}`);
    if (more.ctsMode !== undefined) check.oneOf(more.ctsMode, 'options.ctsMode', ['CS1', 'CS2', 'CS3']);
    if (more.xtsStandard !== undefined) check.oneOf(more.xtsStandard, 'options.xtsStandard', ['GB', 'IEEE']);
    const secret = secretOf(key, options?.encoding);
    if (iv !== null && typeof iv !== 'string' && !isBytes(iv)) throw check.invalidType('iv', ['string', 'ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'], iv);
    const known = cipherName(name);
    if (!known) throw coded('ERR_CRYPTO_UNKNOWN_CIPHER', 'Unknown cipher');
    if (more.ctsMode !== undefined || (more.xtsStandard !== undefined && !(more.xtsStandard === 'IEEE' && known.endsWith('-xts')))) throw coded('ERR_CRYPTO_UNSUPPORTED_OPERATION', 'Unsupported crypto operation');
    const { keyLength, ivLength = 0, blockSize = 1 } = infoOf(known), start = iv === null ? new Uint8Array(0) : copyOf(iv);
    this.#encrypts = encrypts;
    this.#sealed = isSealed(known);
    this.#block = blockSize;
    if (secret.length !== keyLength) throw coded('ERR_CRYPTO_INVALID_KEYLEN', 'Invalid key length', RangeError);
    if (this.#sealed ? !start.length || (known === 'chacha20-poly1305' && start.length > 12) : start.length !== ivLength) throw coded('ERR_CRYPTO_INVALID_IV', 'Invalid initialization vector', TypeError);
    if (this.#sealed && authTagLength !== undefined) {
      if (known === 'chacha20-poly1305' ? authTagLength < 1 || authTagLength > 16 : !TAGS.includes(authTagLength)) throw coded('ERR_CRYPTO_INVALID_AUTH_TAG', `Invalid authentication tag length: ${authTagLength}`, TypeError);
      this.#length = authTagLength;
    }
    this.#kept = new Kept(['@s-cipher', known, encrypts ? 1 : 0, this.#sealed ? this.#length ?? 16 : 0], secret, start);
  }
  // Text can end in the middle of a character, which the next piece goes on with.
  #out(bytes, encoding, last) {
    if (!encoding || encoding === 'buffer') return buffer(bytes);
    encoding = String(encoding);
    if (!Buffer.isEncoding(encoding)) throw coded('ERR_UNKNOWN_ENCODING', `Unknown encoding: ${encoding}`, TypeError);
    const wanted = new StringDecoder(encoding);
    this.#decoder ??= wanted;
    if (this.#decoder.encoding !== wanted.encoding) throw check.invalidValue('outputEncoding', encoding, `cannot be changed from '${this.#decoder.encoding}'`);
    return last ? this.#decoder.end(buffer(bytes)) : this.#decoder.write(buffer(bytes));
  }
  update(data, from, to) {
    if (typeof data !== 'string' && !ArrayBuffer.isView(data)) throw check.invalidType('data', DATA, data);
    if (this.#done) throw new Error('Trying to add data in unsupported state');
    if (data.byteLength > MOST - 64) throw new Error('Trying to add data in unsupported state'); // more than the library takes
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
    if (bytes.length !== (this.#length ?? 16)) throw coded('ERR_CRYPTO_INVALID_AUTH_TAG', `Invalid authentication tag length: ${bytes.length}`, TypeError);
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
const rsaCipher = (op, end, usual) => (input, data) => {
  const slots = readKey(input, end, end === 'use-private' ? 'privateKey' : 'key'), { oaepHash, mgf1Hash, oaepLabel, encoding } = input, padding = input.padding || usual;
  if (oaepHash !== undefined) check.string(oaepHash, 'key.oaepHash');
  if (mgf1Hash !== undefined) check.string(mgf1Hash, 'key.mgf1Hash');
  const label = oaepLabel === undefined ? new Uint8Array(0) : given(oaepLabel, 'key.oaepLabel', encoding), bytes = given(data, 'buffer', encoding);
  if (kindOf(slots) !== 'rsa') throw notForKey();
  const isPublic = end === 'use-public', key = isPublic ? keys.rsaPublicOf(slots.data) : slots.data.pkcs1, tooLarge = () => openssl('ERR_OSSL_RSA_DATA_TOO_LARGE_FOR_KEY_SIZE', '0200006E', 'rsa routines', 'data too large for key size');
  if (usual === 1) { // the other way around, as old signatures are made
    try { return buffer(cryptoNow([op, '', padding], key, bytes)); } catch { throw isPublic ? openssl('ERR_OSSL_RSA_PADDING_CHECK_FAILED', '02000072', 'rsa routines', 'padding check failed') : tooLarge(); }
  }
  const hash = knownHash(oaepHash ?? 'sha1'), mask = mgf1Hash === undefined ? hash : knownHash(mgf1Hash);
  if (!hash || !mask) throw invalidOther();
  try { return buffer(cryptoNow([op, hash, padding, mask], key, bytes, label)); } catch { throw isPublic ? tooLarge() : openssl('ERR_OSSL_RSA_OAEP_DECODING_ERROR', '02000079', 'rsa routines', 'oaep decoding error'); }
};
const publicEncrypt = rsaCipher('@rsa-encrypt', 'use-public', 4), privateDecrypt = rsaCipher('@rsa-decrypt', 'use-private', 4), privateEncrypt = rsaCipher('@rsa-private', 'use-private', 1), publicDecrypt = rsaCipher('@rsa-public', 'use-public', 1);

// ---- A secret for somebody whose key is known: RSASVE, a random number that is encrypted as it is
const kemFailed = (what) => coded('ERR_CRYPTO_OPERATION_FAILED', `${what} failed`);
const run = (work, callback) => (callback === undefined ? work() : deferred(work)(callback));
const encapsulate = (key, callback) => {
  if (callback !== undefined) check.function(callback, 'callback');
  const slots = readKey(key, 'use-public');
  return run(() => {
    if (kindOf(slots) !== 'rsa') throw kemFailed('Encapsulation');
    const { n } = slots.data, sharedKey = Buffer.from(bytesOfBig(bigOf(secretBelow(n)), n.length));
    return { sharedKey, ciphertext: buffer(cryptoNow(['@rsa-encrypt', '', 3], keys.rsaPublicOf(slots.data), sharedKey, new Uint8Array(0))) };
  }, callback);
};
const decapsulate = (key, ciphertext, callback) => {
  if (callback !== undefined) check.function(callback, 'callback');
  const slots = readKey(key, 'use-private');
  ciphertext = given(ciphertext, 'ciphertext');
  return run(() => {
    if (kindOf(slots) !== 'rsa' || ciphertext.length !== slots.data.n.length) throw kemFailed('Decapsulation');
    try { return buffer(cryptoNow(['@rsa-decrypt', '', 3], slots.data.pkcs1, ciphertext, new Uint8Array(0))); } catch { throw kemFailed('Decapsulation'); }
  }, callback);
};
const noArgon2 = () => { throw coded('ERR_CRYPTO_ARGON2_NOT_SUPPORTED', 'Argon2 algorithm not supported'); };

// For structuredClone and messages to other threads (js/encoding.js, js/workers.js), and node:util
globalThis.__bao_internal.keyObjects = {
  isKey, kind: (key) => kindOf(slotsOf(key)), is: (value) => isKey(value) || isCertificate(value), same: (a, b) => sameKey(slotsOf(a), slotsOf(b)),
  parts: (value) => (isKey(value) ? slotsOf(value) : { chain: rawChain(value) }),
  make: (parts) => (parts.chain ? chained(parts.chain) : objectOf(parts)),
};

const Callable = Object.fromEntries(Object.entries({ Hash, Hmac, Sign, Verify, ECDH, DiffieHellman, DiffieHellmanGroup, Cipheriv, Decipheriv }).map(([name, Class]) => [name, callable(Class)]));
// Without `new` or with it, these are not for programs.
const { deprecate } = require('util');
Callable.Hash = deprecate(Callable.Hash, 'crypto.Hash constructor is deprecated.', 'DEP0179');
Callable.Hmac = deprecate(Callable.Hmac, 'crypto.Hmac constructor is deprecated.', 'DEP0181');
let engineFips = 0;
module.exports = {
  ...Callable, X509Certificate, KeyObject, Certificate, parsePKCS12, encapsulate, decapsulate, argon2: noArgon2, argon2Sync: noArgon2,
  publicEncrypt, privateDecrypt, privateEncrypt, publicDecrypt, getCipherInfo,
  createHash, createHmac, hash, getHashes: () => [...HASH_NAMES], getCiphers: () => [...CIPHERS], getCurves: () => Object.values(CURVE_NAMES).sort(),
  randomBytes, randomFillSync, randomFill, randomInt, randomUUID, randomUUIDv7, timingSafeEqual,
  pbkdf2Sync, pbkdf2, hkdfSync, hkdf, scryptSync, scrypt,
  createSecretKey, createPrivateKey, createPublicKey, sign, verify, createSign: (name, options) => new Sign(name, options), createVerify: (name, options) => new Verify(name, options),
  generateKeyPairSync, generateKeyPair, generateKeySync, generateKey, generatePrime, generatePrimeSync, checkPrime, checkPrimeSync,
  diffieHellman, createECDH: (name) => new ECDH(name), createDiffieHellman: (...args) => new DiffieHellman(...args), createDiffieHellmanGroup: (name) => new DiffieHellmanGroup(name), getDiffieHellman: (name) => new DiffieHellmanGroup(name),
  createCipheriv: (...args) => new Cipheriv(...args), createDecipheriv: (...args) => new Decipheriv(...args),
  constants, webcrypto: webCrypto, subtle: webCrypto.subtle, getRandomValues: (view) => webCrypto.getRandomValues(view), getFips: () => engineFips,
  setFips(on) { if (on) throw coded('ERR_CRYPTO_FIPS_UNAVAILABLE', 'Cannot set FIPS mode in a non-FIPS build.'); engineFips = 0; },
  secureHeapUsed: () => ({ total: 0, used: 0, utilization: 0, min: 0 }),
};
// Not in lists of what there is
for (const name of ['prng', 'pseudoRandomBytes', 'rng']) Object.defineProperty(module.exports, name, { value: process.execArgv.includes('--pending-deprecation') ? deprecate(randomBytes, `crypto.${name} is deprecated.`, 'DEP0115') : randomBytes, enumerable: false, configurable: true, writable: true });
