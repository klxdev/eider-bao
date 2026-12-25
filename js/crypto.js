// crypto.subtle, over the primitives of core/crypto.ei. Operations with an @ are for host/cipher.cpp.
const NAMES = ['AES-GCM', 'AES-CBC', 'AES-CTR', 'AES-KW', 'HMAC', 'HKDF', 'PBKDF2', 'ECDSA', 'ECDH', 'Ed25519', 'X25519', 'RSASSA-PKCS1-v1_5', 'RSA-PSS', 'RSA-OAEP', 'SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'];
const HASHES = { 'SHA-1': ['sha1', 20, 64], 'SHA-256': ['sha256', 32, 64], 'SHA-384': ['sha384', 48, 128], 'SHA-512': ['sha512', 64, 128] };
const cryptoFail = (name, message) => { throw new DOMException(message, name); };
const frame = (parts) => concat(parts.flatMap((part) => [Uint8Array.of(part.length, part.length >> 8, part.length >> 16, part.length >> 24), part]));
const cryptoHead = (words) => `${words.join('\0')}\0`;
const cryptoNow = (words, ...parts) => __bao_crypto(cryptoHead(words), frame(parts));
const cryptoLater = async (words, ...parts) => {
  try { return await operation(CRYPTO, 0, cryptoHead(words), frame(parts)); } catch (error) { cryptoFail('OperationError', `The operation failed: ${error.message}`); }
};
const copyOf = (data, what = 'data') => {
  const buffer = ArrayBuffer.isView(data) ? data.buffer : data;
  if (!(buffer instanceof ArrayBuffer)) throw new TypeError(`crypto.subtle: ${what} must be an ArrayBuffer or a view of one`);
  return buffer.detached ? new Uint8Array(0) : viewOf(data).slice();
};
const bufferOf = (bytes) => (bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer);
const base64url = (bytes) => bytes.toBase64({ alphabet: 'base64url', omitPadding: true });
const fromBase64url = (text) => {
  try { return Uint8Array.fromBase64(text, { alphabet: 'base64url' }); } catch { cryptoFail('DataError', 'The JWK has a value that is not base64url'); }
};
const lower = (text) => text.replace(/[A-Z]/g, (c) => c.toLowerCase()); // and no other letters
const MEMBERS = ['additionalData', 'counter', 'hash', 'info', 'iterations', 'iv', 'label', 'length', 'modulusLength', 'name', 'namedCurve', 'public', 'publicExponent', 'salt', 'saltLength', 'tagLength'];
const algorithmOf = (value) => {
  if (!isObject(value)) value = { name: `${value}` };
  const all = {}; // members may be inherited
  for (const member of MEMBERS) { const given = value[member]; if (given !== undefined) all[member] = given; }
  if (all.name === undefined) throw new TypeError('crypto.subtle: the algorithm needs a name');
  const wanted = lower(`${all.name}`), name = NAMES.find((known) => lower(known) === wanted);
  if (!name) cryptoFail('NotSupportedError', `Unrecognized algorithm name: ${all.name}`);
  all.name = name;
  if (all.hash !== undefined) all.hash = { name: algorithmOf(all.hash).name };
  return all;
};
// A number of an algorithm, as Web IDL converts it.
const wordOf = (value, what, most = 2 ** 32 - 1) => {
  const n = Math.trunc(Number(value));
  if (!(n >= 0 && n <= most)) throw new TypeError(`crypto.subtle: ${what} is not a number from 0 to ${most}`);
  return n;
};
const AES = ['AES-GCM', 'AES-CBC', 'AES-CTR', 'AES-KW'];
const hashOf = (algorithm) => HASHES[algorithm.hash?.name ?? algorithm.name] ?? cryptoFail('NotSupportedError', 'The algorithm needs a hash');
const refuse = (algorithm) => cryptoFail('NotSupportedError', `bao does not support this operation with ${algorithm.name} yet`);

class CryptoKey {
  #data; #type; #extractable; #algorithm; #usages;
  constructor(token, type, extractable, algorithm, usages, data) {
    if (token !== KEY) throw new TypeError('Illegal constructor');
    this.#type = type;
    this.#extractable = !!extractable;
    this.#algorithm = algorithm;
    this.#usages = usages;
    this.#data = data;
  }
  static data(key) { return key.#data; }
  // To give it to another thread and make it there
  static parts(key) { return { type: key.#type, extractable: key.#extractable, algorithm: key.#algorithm, usages: key.#usages, data: key.#data }; }
  static of({ type, extractable, algorithm, usages, data }) { return new CryptoKey(KEY, type, extractable, algorithm, usages, data); }
  static copy(key) { return new CryptoKey(KEY, key.#type, key.#extractable, structuredClone(key.#algorithm), [...key.#usages], key.#data); }
  get type() { return this.#type; }
  get extractable() { return this.#extractable; }
  get algorithm() { return this.#algorithm; }
  get usages() { return this.#usages; }
  get [Symbol.toStringTag]() { return 'CryptoKey'; }
}
const KEY = Symbol('key'), dataOf = CryptoKey.data, copyKey = CryptoKey.copy, partsOfKey = CryptoKey.parts, keyOfParts = CryptoKey.of;
for (const name of ['copy', 'data', 'parts', 'of']) Reflect.deleteProperty(CryptoKey, name);
const USAGES = { __proto__: null,
  'AES-GCM': ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey'], 'AES-CBC': ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey'], 'AES-CTR': ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey'], 'AES-KW': ['wrapKey', 'unwrapKey'],
  'RSA-OAEP': ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey'], HMAC: ['sign', 'verify'], HKDF: ['deriveKey', 'deriveBits'], PBKDF2: ['deriveKey', 'deriveBits'],
  ECDSA: ['sign', 'verify'], Ed25519: ['sign', 'verify'], 'RSASSA-PKCS1-v1_5': ['sign', 'verify'], 'RSA-PSS': ['sign', 'verify'], ECDH: ['deriveKey', 'deriveBits'], X25519: ['deriveKey', 'deriveBits'],
};
const isPublicUsage = (usage) => usage === 'verify' || usage === 'encrypt' || usage === 'wrapKey';
const ALL_USAGES = ['encrypt', 'decrypt', 'sign', 'verify', 'deriveKey', 'deriveBits', 'wrapKey', 'unwrapKey', 'encapsulateKey', 'encapsulateBits', 'decapsulateKey', 'decapsulateBits'];
const usagesOf = (list) => [...list].map((usage) => { if (!ALL_USAGES.includes(usage)) throw new TypeError(`crypto.subtle: there is no usage ${usage}`); return usage; });
const makeKey = (type, extractable, algorithm, usages, data) => {
  const possible = USAGES[algorithm.name] ?? refuse(algorithm);
  const allowed = type === 'secret' ? possible : possible.filter((usage) => isPublicUsage(usage) === (type === 'public'));
  usages = [...new Set(usages)];
  if (usages.some((usage) => !allowed.includes(usage))) cryptoFail('SyntaxError', `The key cannot be used for ${usages.find((usage) => !allowed.includes(usage))}`);
  if (type !== 'public' && !usages.length) cryptoFail('SyntaxError', 'The key must have at least one usage');
  return new CryptoKey(KEY, type, extractable, algorithm, possible.filter((usage) => usages.includes(usage)), data);
};
const useKey = (key, algorithm, usage) => {
  if (!(key instanceof CryptoKey)) throw new TypeError('crypto.subtle: expected a CryptoKey');
  if (algorithm && key.algorithm.name !== algorithm.name) cryptoFail('InvalidAccessError', `The key is for ${key.algorithm.name}, not ${algorithm.name}`);
  if (usage && !key.usages.includes(usage)) cryptoFail('InvalidAccessError', `The key cannot be used for ${usage}`);
  return dataOf(key);
};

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
};
const isWeierstrass = (curve) => CURVES[curve].id.length > 10, isOther = (curve) => curve === 'P-521' || curve === 'secp256k1' || curve === 'P-224', isHidden = (curve) => !CURVES[curve] || curve === 'secp256k1' || curve === 'P-224';
const sameBytes = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);
const curveOf = (algorithm) => (algorithm.name === 'ECDSA' || algorithm.name === 'ECDH' ? algorithm.namedCurve : algorithm.name);
// A key pair's data: `point` is the public key, `secret` the scalar or seed. RSA has `n` and `e`,
// and `pkcs1` for a private key.
const spkiOf = (data, curve) => (data.n
  ? der(0x30, RSA_ID, der(3, Uint8Array.of(0), der(0x30, integer(data.n), integer(data.e))))
  : der(0x30, CURVES[curve].id, der(3, Uint8Array.of(0), data.point)));
const pkcs8Of = (data, curve) => {
  if (data.pkcs1) return der(0x30, VERSION_0, RSA_ID, der(4, data.pkcs1));
  if (isWeierstrass(curve)) return der(0x30, VERSION_0, CURVES[curve].id, der(4, der(0x30, hex('020101'), der(4, data.secret), der(0xa1, der(3, Uint8Array.of(0), data.point)))));
  return der(0x30, VERSION_0, CURVES[curve].id, der(4, der(4, data.secret)));
};
const publicOf = async (curve, secret) => {
  try { return await operation(CRYPTO, 0, cryptoHead([isOther(curve) ? '@ec-public' : 'public', curve]), frame([secret])); } catch { cryptoFail('DataError', 'The private key is not valid'); }
};
const checkPoint = async (curve, point) => {
  if (!isWeierstrass(curve)) { if (point.length !== 32) cryptoFail('DataError', 'The public key has the wrong length'); return point; }
  const { size } = CURVES[curve], compressed = point.length === 1 + size && (point[0] === 2 || point[0] === 3);
  if (!compressed && (point.length !== 1 + 2 * size || point[0] !== 4)) cryptoFail('DataError', 'The public key is not a point');
  try {
    if (compressed) return await operation(CRYPTO, 0, cryptoHead(['@ec-expand', curve]), frame([point]));
    await operation(CRYPTO, 0, cryptoHead(['@ec-check', curve]), frame([point]));
    return point;
  } catch { cryptoFail('DataError', 'The public key is not a point of the curve'); }
};
const rsaAlgorithm = (algorithm, data) => {
  hashOf(algorithm);
  return { name: algorithm.name, modulusLength: data.n.length * 8 - Math.clz32(data.n[0]) + 24, publicExponent: data.e.slice(), hash: algorithm.hash };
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
    const data = { n: part('n'), e: part('e') };
    if (jwk.d !== undefined) data.pkcs1 = der(0x30, VERSION_0, integer(data.n), integer(data.e), ...['d', 'p', 'q', 'dp', 'dq', 'qi'].map((name) => integer(part(name))));
    if (data.pkcs1 && bigOf(part('p')) * bigOf(part('q')) !== bigOf(data.n)) cryptoFail('DataError', 'The parts of the JWK do not belong together');
    return data;
  }
  const weierstrass = isWeierstrass(curve);
  if (jwk.kty !== (weierstrass ? 'EC' : 'OKP') || jwk.crv !== curve) cryptoFail('DataError', `The JWK is not a ${curve} key`);
  const data = { point: weierstrass ? concat([Uint8Array.of(4), coordinate('x'), coordinate('y')]) : part('x') };
  if (jwk.d !== undefined) data.secret = part('d');
  return data;
};
const checkJwk = (jwk, extractable, usages, { name }) => {
  const use = { sign: 'sig', verify: 'sig' }[(USAGES[name] ?? [])[0]] ?? 'enc';
  if (jwk.use !== undefined && usages.length && jwk.use !== use) cryptoFail('DataError', `The JWK "use" must be ${use}`);
  if (jwk.key_ops && new Set(jwk.key_ops).size !== jwk.key_ops.length) cryptoFail('DataError', 'The JWK "key_ops" has something twice');
  if (jwk.ext === false && extractable) cryptoFail('DataError', 'The JWK is not extractable');
  if (jwk.key_ops && usages.some((usage) => !jwk.key_ops.includes(usage))) cryptoFail('DataError', 'The JWK does not allow these usages');
};
const JWK_NAMES = { __proto__: null,
  HMAC: (a) => `HS${a.hash.name.slice(4)}`, 'AES-GCM': (a) => `A${a.length}GCM`, 'AES-CBC': (a) => `A${a.length}CBC`, 'AES-CTR': (a) => `A${a.length}CTR`, 'AES-KW': (a) => `A${a.length}KW`, 'RSA-OAEP': (a) => (a.hash.name === 'SHA-1' ? 'RSA-OAEP' : `RSA-OAEP-${a.hash.name.slice(4)}`), Ed25519: () => 'Ed25519', 'RSASSA-PKCS1-v1_5': (a) => `RS${a.hash.name.slice(4)}`, 'RSA-PSS': (a) => `PS${a.hash.name.slice(4)}`,
};

const isSecretKind = (name) => AES.includes(name) || name === 'HMAC' || name === 'HKDF' || name === 'PBKDF2';
const secretKeyOf = (algorithm, extractable, usages, bytes) => {
  const { name } = algorithm;
  if (AES.includes(name)) {
    if (![16, 24, 32].includes(bytes.length)) cryptoFail('DataError', 'An AES key has 128, 192 or 256 bits');
    return makeKey('secret', extractable, { name, length: bytes.length * 8 }, usages, bytes);
  }
  if (name === 'HMAC') {
    hashOf(algorithm);
    if (!bytes.length) cryptoFail('DataError', 'An HMAC key cannot be empty');
    const length = algorithm.length === undefined ? bytes.length * 8 : wordOf(algorithm.length, 'length');
    if (length > bytes.length * 8 || length <= bytes.length * 8 - 8) cryptoFail('DataError', 'The length does not fit the key');
    if (length % 8) bytes[bytes.length - 1] &= 0xff << (8 - (length % 8));
    return makeKey('secret', extractable, { name, hash: algorithm.hash, length }, usages, bytes);
  }
  if (extractable) cryptoFail('SyntaxError', `${name} keys cannot be extractable`);
  return makeKey('secret', false, { name }, usages, bytes);
};
// The CryptoKey for a KeyObject, whose data is known to be right
const cryptoKeyOf = (type, data, curve, algorithm, extractable, usages) => {
  algorithm = algorithmOf(algorithm);
  usages = usagesOf(usages);
  const { name } = algorithm;
  if (!USAGES[name]) refuse(algorithm);
  if (isSecretKind(name) !== (type === 'secret')) cryptoFail('DataError', 'Invalid key type');
  if (type === 'secret') return secretKeyOf(algorithm, extractable, usages, data.slice());
  if (name.startsWith('RSA')) return curve ? cryptoFail('DataError', 'Invalid key type') : makeKey(type, extractable, rsaAlgorithm(algorithm, data), usages, data);
  const wanted = curveOf(algorithm);
  if (!curve || (isWeierstrass(curve) !== (wanted !== name))) cryptoFail('DataError', 'Invalid key type');
  if (isHidden(wanted)) cryptoFail('NotSupportedError', 'Unrecognized namedCurve');
  if (curve !== wanted) cryptoFail('DataError', wanted === name ? 'Invalid key type' : 'Named curve mismatch');
  return makeKey(type, extractable, wanted === name ? { name } : { name, namedCurve: curve }, usages, data);
};
const importKey = async (format, value, algorithm, extractable, usages) => {
  algorithm = algorithmOf(algorithm);
  const { name } = algorithm;
  if (!USAGES[name]) refuse(algorithm);
  const jwk = format === 'jwk';
  if (jwk) {
    if (!isObject(value) || isArrayBuffer(value) || ArrayBuffer.isView(value)) throw new TypeError('crypto.subtle: a JWK must be an object');
    checkJwk(value, extractable, usages, algorithm);
  } else value = copyOf(value, 'the key');
  const matches = (made) => {
    const known = JWK_NAMES[name]?.(made.algorithm);
    if (jwk && value.alg !== undefined && known && value.alg !== known && !(name === 'Ed25519' && value.alg === 'EdDSA')) cryptoFail('DataError', `The JWK "alg" must be ${known}`);
    return made;
  };
  if (isSecretKind(name)) {
    if (jwk && value.kty !== 'oct') cryptoFail('DataError', 'The JWK "kty" must be oct');
    if (!jwk && format !== 'raw' && format !== 'raw-secret') cryptoFail('NotSupportedError', `${name} keys have no ${format} form`);
    if (jwk && typeof value.k !== 'string') cryptoFail('DataError', 'The JWK has no k');
    return matches(secretKeyOf(algorithm, extractable, usages, jwk ? fromBase64url(value.k) : value));
  }
  const rsa = name.startsWith('RSA'), curve = rsa ? null : curveOf(algorithm);
  if (!rsa && isHidden(curve)) cryptoFail('NotSupportedError', `bao does not support the curve ${curve}`);
  let data;
  if (jwk) data = pairFromJwk(value, curve);
  else if (format === 'raw' || format === 'raw-public') { if (rsa) cryptoFail('NotSupportedError', 'RSA keys have no raw form'); data = { point: value }; }
  else data = (importers[format] ?? cryptoFail('NotSupportedError', `There is no key format ${format}`))(value, curve);
  if (rsa) return matches(makeKey(data.pkcs1 ? 'private' : 'public', extractable, rsaAlgorithm(algorithm, data), usages, data));
  if (data.secret) {
    if (data.secret.length !== CURVES[curve].size) cryptoFail('DataError', 'The private key has the wrong length');
    const point = await publicOf(curve, data.secret);
    if (data.point && !sameBytes(point, data.point)) cryptoFail('DataError', 'The public and private parts do not belong together');
    data.point = point;
  } else data.point = await checkPoint(curve, data.point);
  return matches(makeKey(data.secret ? 'private' : 'public', extractable, curve === name ? { name } : { name, namedCurve: curve }, usages, data));
};
const jwkOf = (data, curve, type) => {
  if (data.n) {
    const jwk = { kty: 'RSA', n: base64url(data.n), e: base64url(data.e) };
    if (type === 'private') ['d', 'p', 'q', 'dp', 'dq', 'qi'].forEach((name, i) => { jwk[name] = base64url(unsigned(readDER(readDER(data.pkcs1)[0].body)[i + 3].body)); });
    return jwk;
  }
  const { size } = CURVES[curve];
  const jwk = isWeierstrass(curve) ? { kty: 'EC', crv: curve, x: base64url(data.point.subarray(1, 1 + size)), y: base64url(data.point.subarray(1 + size)) } : { kty: 'OKP', crv: curve, x: base64url(data.point) };
  if (type === 'private') jwk.d = base64url(data.secret);
  return jwk;
};
const exportKey = async (format, key) => {
  const data = useKey(key), { algorithm, type } = key, curve = curveOf(algorithm);
  if (algorithm.name === 'HKDF' || algorithm.name === 'PBKDF2') cryptoFail('NotSupportedError', `${algorithm.name} keys cannot be exported`);
  const wrong = () => cryptoFail(type === 'secret' ? 'NotSupportedError' : 'InvalidAccessError', `A ${type} ${algorithm.name} key has no ${format} form`);
  if (!key.extractable) cryptoFail('InvalidAccessError', 'The key is not extractable');
  switch (format) {
    case 'raw': case 'raw-secret': case 'raw-public':
      if (type === 'secret') return bufferOf(data.slice());
      return type === 'public' && data.point ? bufferOf(data.point.slice()) : wrong();
    case 'spki': return type === 'public' ? bufferOf(spkiOf(data, curve)) : wrong();
    case 'pkcs8': return type === 'private' ? bufferOf(pkcs8Of(data, curve)) : wrong();
    case 'jwk': {
      const jwk = { key_ops: [...key.usages], ext: true };
      const alg = JWK_NAMES[algorithm.name]?.(algorithm);
      if (alg) jwk.alg = alg;
      if (type === 'secret') return { ...jwk, kty: 'oct', k: base64url(data) };
      return Object.assign(jwk, jwkOf(data, curve, type));
    }
    default: cryptoFail('NotSupportedError', `There is no key format ${format}`);
  }
};
const generateKey = async (algorithm, extractable, usages) => {
  algorithm = algorithmOf(algorithm);
  const { name } = algorithm;
  if (!USAGES[name]) refuse(algorithm);
  if (usages.some((usage) => !USAGES[name].includes(usage))) cryptoFail('SyntaxError', 'The key cannot be used for this');
  if (AES.includes(name)) {
    const length = wordOf(algorithm.length, 'length', 65535);
    if (![128, 192, 256].includes(length)) cryptoFail('OperationError', 'The length must be 128, 192 or 256');
    return makeKey('secret', extractable, { name, length }, usages, __bao_random(new Uint8Array(length / 8)));
  }
  if (name === 'HMAC') {
    const length = algorithm.length === undefined ? hashOf(algorithm)[2] * 8 : wordOf(algorithm.length, 'length');
    if (!length) cryptoFail('OperationError', 'The length must not be 0');
    const bytes = __bao_random(new Uint8Array(Math.ceil(length / 8)));
    if (length % 8) bytes[bytes.length - 1] &= 0xff << (8 - (length % 8));
    return makeKey('secret', extractable, { name, hash: algorithm.hash, length }, usages, bytes);
  }
  if (name === 'HKDF' || name === 'PBKDF2') refuse(algorithm);
  const publicUsages = usages.filter(isPublicUsage), privateUsages = usages.filter((usage) => !isPublicUsage(usage));
  if (name.startsWith('RSA')) {
    hashOf(algorithm);
    const bits = wordOf(algorithm.modulusLength, 'modulusLength'), { publicExponent } = algorithm;
    if (!(publicExponent instanceof Uint8Array)) throw new TypeError('crypto.subtle: publicExponent must be a Uint8Array');
    if (!['010001', '03'].includes(unsigned(publicExponent.slice()).toHex().replace(/^(?:00)+/, '')) || bits < 512 || bits > 16384 || bits % 8) cryptoFail('OperationError', 'The modulus or exponent is not supported');
    if (!privateUsages.length) cryptoFail('SyntaxError', 'The key must have at least one usage');
    const data = rsaPrivateOf(await cryptoLater(['@rsa-generate', '', bits], publicExponent.slice())), about = { name, modulusLength: bits, publicExponent: publicExponent.slice(), hash: algorithm.hash };
    return { publicKey: makeKey('public', true, about, publicUsages, { n: data.n, e: data.e }), privateKey: makeKey('private', extractable, about, privateUsages, data) };
  }
  const curve = curveOf(algorithm);
  if (isHidden(curve)) refuse(algorithm);
  if (!privateUsages.length) cryptoFail('SyntaxError', 'The key must have at least one usage');
  const secret = await cryptoLater([isOther(curve) ? '@ec-generate' : 'generate', curve]), data = { secret, point: await publicOf(curve, secret) };
  const about = curve === name ? { name } : { name, namedCurve: curve };
  return { publicKey: makeKey('public', true, about, publicUsages, { point: data.point }), privateKey: makeKey('private', extractable, about, privateUsages, data) };
};

// Encryption and decryption, also for keys that wrap others.
const crypt = async (encrypt, algorithm, key, data, usage) => {
  algorithm = algorithmOf(algorithm);
  data = copyOf(data);
  const { name } = algorithm;
  if (!USAGES[name]?.includes(usage)) refuse(algorithm);
  const need = (what, size) => {
    if (algorithm[what] === undefined) throw new TypeError(`crypto.subtle: ${name} needs ${what}`);
    const bytes = copyOf(algorithm[what], what);
    if (size && bytes.length !== size) cryptoFail('OperationError', `${what} must have ${size} bytes`);
    return bytes;
  };
  if (name === 'AES-GCM') {
    const iv = need('iv'), extra = algorithm.additionalData === undefined ? new Uint8Array(0) : copyOf(algorithm.additionalData, 'additionalData'), tag = algorithm.tagLength === undefined ? 128 : wordOf(algorithm.tagLength, 'tagLength', 255);
    if (![32, 64, 96, 104, 112, 120, 128].includes(tag)) cryptoFail('OperationError', 'The tagLength is not one of AES-GCM');
    const secret = useKey(key, algorithm, usage);
    if (iv.length === 12 && tag === 128 && secret.length !== 24) return cryptoLater([encrypt ? 'seal' : 'open', 'gcm'], secret, iv, extra, data);
    return cryptoLater([encrypt ? '@seal' : '@open', 'gcm', tag / 8], secret, iv, extra, data);
  }
  if (name === 'AES-CBC') { const iv = need('iv', 16), secret = useKey(key, algorithm, usage); return cryptoLater(['@cipher', `aes-${secret.length * 8}-cbc`, encrypt ? 1 : 0, 1], secret, iv, data); }
  if (name === 'AES-CTR') {
    const counter = need('counter', 16), length = wordOf(algorithm.length, 'length', 255);
    if (!length || length > 128) cryptoFail('OperationError', 'The length must be from 1 to 128');
    return cryptoLater(['@counter', '', length], useKey(key, algorithm, usage), counter, data);
  }
  if (name === 'AES-KW') {
    if (data.length % 8 || data.length < 16) cryptoFail('OperationError', 'AES-KW needs a multiple of 8 bytes');
    return cryptoLater([encrypt ? '@wrap' : '@unwrap'], useKey(key, algorithm, usage), data);
  }
  const label = algorithm.label === undefined ? new Uint8Array(0) : copyOf(algorithm.label, 'label'), known = useKey(key, algorithm, usage), [hash] = hashOf(key.algorithm);
  return cryptoLater([encrypt ? '@rsa-encrypt' : '@rsa-decrypt', hash, 4], encrypt ? keys.rsaPublicOf(known) : known.pkcs1, data, label);
};
const deriveBits = async (algorithm, key, length, usage = 'deriveBits') => {
  algorithm = algorithmOf(algorithm);
  const { name } = algorithm;
  if (!USAGES[name]?.includes(usage)) refuse(algorithm);
  if ((name === 'ECDH' || name === 'X25519') && !(algorithm.public instanceof CryptoKey)) throw new TypeError(`crypto.subtle: ${name} needs a public key`);
  const data = useKey(key, algorithm, usage);
  if (length !== null && length !== undefined) length = wordOf(length, 'length');
  if (name === 'ECDH' || name === 'X25519') {
    const other = useKey(algorithm.public);
    if (key.type !== 'private' || algorithm.public.type !== 'public' || algorithm.public.algorithm.name !== name || curveOf(algorithm.public.algorithm) !== curveOf(key.algorithm)) cryptoFail('InvalidAccessError', 'The keys do not belong together');
    const bits = await cryptoLater([isOther(curveOf(key.algorithm)) ? '@ec-agree' : 'agree', curveOf(key.algorithm)], data.secret, other.point);
    if (bits.every((byte) => byte === 0)) cryptoFail('OperationError', 'The public key is not valid');
    if (length === null || length === undefined) return bits;
    if (length > bits.length * 8) cryptoFail('OperationError', 'The length is more than the shared secret has');
    const out = bits.slice(0, Math.ceil(length / 8));
    if (length % 8) out[out.length - 1] &= 0xff << (8 - (length % 8));
    return out;
  }
  for (const what of name === 'HKDF' ? ['hash', 'salt', 'info'] : ['hash', 'salt', 'iterations']) if (algorithm[what] === undefined) throw new TypeError(`crypto.subtle: ${name} needs ${what}`);
  const [hash, size] = hashOf(algorithm), salt = copyOf(algorithm.salt, 'salt'), old = hash === 'sha1' ? '@' : '';
  if (length === null || length === undefined || length % 8) cryptoFail('OperationError', 'The length must be a multiple of 8');
  if (name === 'HKDF') {
    const info = copyOf(algorithm.info, 'info');
    if (length / 8 > 255 * size) cryptoFail('OperationError', 'The length is too large');
    return length ? cryptoLater([`${old}hkdf`, hash, length / 8], data, salt, info) : new Uint8Array(0);
  }
  if (name === 'PBKDF2') {
    const iterations = wordOf(algorithm.iterations, 'iterations');
    if (!iterations) cryptoFail('OperationError', 'The iterations must be more than 0');
    return length ? cryptoLater([length > 8192 ? '@pbkdf2' : `${old}pbkdf2`, hash, length / 8, iterations], data, salt) : new Uint8Array(0);
  }
  return refuse(algorithm);
};
const signatureHead = (op, algorithm, key) => {
  const { name } = algorithm;
  if (name === 'ECDSA') {
    const { namedCurve } = key.algorithm, [hash] = hashOf(algorithm);
    return [isOther(namedCurve) || hash === 'sha1' ? `@ec-${op}` : op, namedCurve, hash];
  }
  if (name === 'Ed25519') return [op, name];
  const [hash, size] = hashOf(key.algorithm);
  const salt = name === 'RSA-PSS' ? wordOf(algorithm.saltLength, 'saltLength') : -1;
  // RSA goes to the host: it takes SHA-1 and keys of all sizes.
  return [`@rsa-${op}`, hash, salt];
};

class SubtleCrypto {
  async digest(algorithm, data) { const [hash] = hashOf(algorithmOf(algorithm)); return bufferOf(await cryptoLater(['hash', hash], copyOf(data))); }
  async sign(algorithm, key, data) {
    algorithm = algorithmOf(algorithm);
    data = copyOf(data);
    if (!USAGES[algorithm.name]?.includes('sign')) refuse(algorithm);
    const secret = useKey(key, algorithm, 'sign');
    if (algorithm.name === 'HMAC') return bufferOf(await cryptoLater(['hmac', hashOf(key.algorithm)[0]], secret, data));
    return bufferOf(await cryptoLater(signatureHead('sign', algorithm, key), secret.pkcs1 ?? secret.secret, data));
  }
  async verify(algorithm, key, signature, data) {
    algorithm = algorithmOf(algorithm);
    [signature, data] = [copyOf(signature, 'the signature'), copyOf(data)];
    if (!USAGES[algorithm.name]?.includes('verify')) refuse(algorithm);
    const known = useKey(key, algorithm, 'verify');
    if (algorithm.name === 'HMAC') return (await cryptoLater(['equal', ''], await cryptoLater(['hmac', hashOf(key.algorithm)[0]], known, data), signature))[0] === 1;
    if (algorithm.name === 'Ed25519' && signature.length !== 64) return false;
    const head = signatureHead('verify', algorithm, key);
    if (known.point && signature.length !== (algorithm.name === 'Ed25519' ? 64 : 2 * CURVES[curveOf(key.algorithm)].size)) return false;
    try { return (await cryptoLater(head, known.n ? keys.rsaPublicOf(known) : known.point, data, signature))[0] === 1; } catch { return false; }
  }
  async encrypt(algorithm, key, data) { return bufferOf(await crypt(true, algorithm, key, data, 'encrypt')); }
  async decrypt(algorithm, key, data) { return bufferOf(await crypt(false, algorithm, key, data, 'decrypt')); }
  async generateKey(algorithm, extractable, usages) { return generateKey(algorithm, extractable, usagesOf(usages)); }
  async importKey(format, value, algorithm, extractable, usages) { return importKey(format, value, algorithm, extractable, usagesOf(usages)); }
  async exportKey(format, key) { return exportKey(format, key); }
  async deriveBits(algorithm, key, length) { return bufferOf(await deriveBits(algorithm, key, length)); }
  async deriveKey(algorithm, key, type, extractable, usages) {
    type = algorithmOf(type);
    const length = type.name === 'HMAC' ? (type.length === undefined ? hashOf(type)[2] * 8 : wordOf(type.length, 'length')) : type.name === 'HKDF' || type.name === 'PBKDF2' ? null : wordOf(type.length, 'length');
    if (AES.includes(type.name) && ![128, 192, 256].includes(length)) cryptoFail('OperationError', 'The length must be 128, 192 or 256');
    return importKey('raw', await deriveBits(algorithm, key, length, 'deriveKey'), type, extractable, usagesOf(usages));
  }
  async wrapKey(format, key, wrapping, algorithm) {
    let data = await exportKey(format, key);
    data = format === 'jwk' ? __bao_encode(JSON.stringify(data)) : new Uint8Array(data);
    if (format === 'jwk' && algorithmOf(algorithm).name === 'AES-KW') while (data.length % 8) data = concat([data, Uint8Array.of(32)]);
    return bufferOf(await crypt(true, algorithm, wrapping, data, 'wrapKey'));
  }
  async unwrapKey(format, wrapped, unwrapping, algorithm, type, extractable, usages) {
    const data = await crypt(false, algorithm, unwrapping, wrapped, 'unwrapKey');
    return importKey(format, format === 'jwk' ? JSON.parse(__bao_decode(data, false)) : data, type, extractable, usagesOf(usages));
  }
  get [Symbol.toStringTag]() { return 'SubtleCrypto'; }
}
class Crypto {
  #subtle = new SubtleCrypto();
  get subtle() { return this.#subtle; }
  getRandomValues(view) { return getRandomValues(view); }
  randomUUID() { return randomUUID(); }
  get [Symbol.toStringTag]() { return 'Crypto'; }
}
// For node:crypto, whose keys say themselves what they are.
const curveIn = (id) => {
  const known = der(id.tag, id.body);
  return sameBytes(known, RSA_ID) ? null : Object.keys(CURVES).find((curve) => sameBytes(known, CURVES[curve].id)) ?? cryptoFail('NotSupportedError', 'an algorithm or curve that bao does not have');
};
const rsaPrivateOf = (bytes) => { const [, n, e] = readDER(readDER(bytes)[0].body, 2, 2, 2, 2, 2, 2, 2, 2, 2); return { n: unsigned(n.body).slice(), e: unsigned(e.body).slice(), pkcs1: bytes.slice() }; };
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
  isOther, isWeierstrass, rsaPrivateOf, integer, cryptoKeyOf,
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
expose({ crypto: new Crypto(), Crypto, CryptoKey, SubtleCrypto });
