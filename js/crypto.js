// crypto.subtle, over the primitives of core/crypto.ei. Not there: AES-CBC, AES-CTR and AES-KW,
// RSA encryption, making RSA keys, and P-521.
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
  if (!isArrayBuffer(data) && !ArrayBuffer.isView(data)) throw new TypeError(`crypto.subtle: ${what} must be an ArrayBuffer or a view of one`);
  return viewOf(data).slice();
};
const bufferOf = (bytes) => (bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer);
const base64url = (bytes) => bytes.toBase64({ alphabet: 'base64url', omitPadding: true });
const fromBase64url = (text) => {
  try { return Uint8Array.fromBase64(text, { alphabet: 'base64url' }); } catch { cryptoFail('DataError', 'The JWK has a value that is not base64url'); }
};
const algorithmOf = (value) => {
  const all = typeof value === 'string' ? { name: value } : { ...value };
  const name = NAMES.find((known) => known.toLowerCase() === String(all.name).toLowerCase());
  if (!name) cryptoFail('NotSupportedError', `Unrecognized algorithm name: ${all.name}`);
  all.name = name;
  if (all.hash !== undefined) all.hash = { name: algorithmOf(all.hash).name };
  return all;
};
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
  get type() { return this.#type; }
  get extractable() { return this.#extractable; }
  get algorithm() { return this.#algorithm; }
  get usages() { return this.#usages; }
  get [Symbol.toStringTag]() { return 'CryptoKey'; }
}
const KEY = Symbol('key'), dataOf = CryptoKey.data;
Reflect.deleteProperty(CryptoKey, 'data');
const USAGES = {
  'AES-GCM': ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey'], HMAC: ['sign', 'verify'], HKDF: ['deriveKey', 'deriveBits'], PBKDF2: ['deriveKey', 'deriveBits'],
  ECDSA: ['sign', 'verify'], Ed25519: ['sign', 'verify'], 'RSASSA-PKCS1-v1_5': ['sign', 'verify'], 'RSA-PSS': ['sign', 'verify'], ECDH: ['deriveKey', 'deriveBits'], X25519: ['deriveKey', 'deriveBits'],
};
const makeKey = (type, extractable, algorithm, usages, data) => {
  const possible = USAGES[algorithm.name] ?? refuse(algorithm);
  const allowed = type === 'secret' ? possible : possible.filter((usage) => (type === 'public' ? usage === 'verify' : usage !== 'verify'));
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
  const size = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return concat([Uint8Array.of(tag, ...size), body]);
};
const readDER = (bytes) => {
  const out = [];
  for (let at = 0; at < bytes.length;) {
    let size = bytes[at + 1], start = at + 2;
    if (size > 128) { const n = size - 128; size = 0; for (let i = 0; i < n; i++) size = size * 256 + bytes[start + i]; start += n; }
    if (!(start + size <= bytes.length)) cryptoFail('DataError', 'The key is not valid DER');
    out.push({ tag: bytes[at], body: bytes.subarray(start, start + size) });
    at = start + size;
  }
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
const CURVES = {
  'P-256': { size: 32, id: hex('301306072a8648ce3d020106082a8648ce3d030107') }, 'P-384': { size: 48, id: hex('301006072a8648ce3d020106052b81040022') },
  Ed25519: { size: 32, id: hex('300506032b6570') }, X25519: { size: 32, id: hex('300506032b656e') },
};
const sameBytes = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);
const curveOf = (algorithm) => (algorithm.name === 'ECDSA' || algorithm.name === 'ECDH' ? algorithm.namedCurve : algorithm.name);
// A key pair's data: `point` is the public key, `secret` the scalar or seed. RSA has `n` and `e`,
// and `pkcs1` for a private key.
const spkiOf = (data, curve) => (data.n
  ? der(0x30, RSA_ID, der(3, Uint8Array.of(0), der(0x30, integer(data.n), integer(data.e))))
  : der(0x30, CURVES[curve].id, der(3, Uint8Array.of(0), data.point)));
const pkcs8Of = (data, curve) => {
  if (data.pkcs1) return der(0x30, VERSION_0, RSA_ID, der(4, data.pkcs1));
  if (curve.startsWith('P-')) return der(0x30, VERSION_0, CURVES[curve].id, der(4, der(0x30, hex('020101'), der(4, data.secret), der(0xa1, der(3, Uint8Array.of(0), data.point)))));
  return der(0x30, VERSION_0, CURVES[curve].id, der(4, der(4, data.secret)));
};
const publicOf = async (curve, secret) => {
  try { return await operation(CRYPTO, 0, cryptoHead(['public', curve]), frame([secret])); } catch { cryptoFail('DataError', 'The private key is not valid'); }
};
const checkPoint = async (curve, point) => {
  if (!curve.startsWith('P-')) { if (point.length !== 32) cryptoFail('DataError', 'The public key has the wrong length'); return point; }
  if (point.length !== 1 + 2 * CURVES[curve].size || point[0] !== 4) cryptoFail('DataError', 'The public key is not an uncompressed point');
  try { await operation(CRYPTO, 0, cryptoHead(['check', '']), frame([spkiOf({ point }, curve)])); return point; } catch { cryptoFail('DataError', 'The public key is not a point of the curve'); }
};
const rsaAlgorithm = (algorithm, data) => {
  hashOf(algorithm);
  return { name: algorithm.name, modulusLength: data.n.length * 8 - Math.clz32(data.n[0]) + 24, publicExponent: data.e.slice(), hash: algorithm.hash };
};
const fromDER = (read) => { try { return read(); } catch (error) { if (error instanceof DOMException) throw error; cryptoFail('DataError', 'The key is not valid'); } };

const importers = {
  spki: (bytes, curve) => fromDER(() => {
    const [{ body }] = readDER(bytes), [id, bits] = readDER(body);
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
    const [{ body }] = readDER(bytes), [, id, octets] = readDER(body), known = der(id.tag, id.body);
    if (!curve) {
      if (!sameBytes(known, RSA_ID)) cryptoFail('DataError', 'The key is not an RSA key');
      const [, n, e] = readDER(readDER(octets.body)[0].body);
      return { n: unsigned(n.body).slice(), e: unsigned(e.body).slice(), pkcs1: octets.body.slice() };
    }
    if (!sameBytes(known, CURVES[curve].id)) cryptoFail('DataError', `The key is not a ${curve} key`);
    return { secret: (curve.startsWith('P-') ? readDER(readDER(octets.body)[0].body)[1] : readDER(octets.body)[0]).body.slice() };
  }),
};
const pairFromJwk = (jwk, curve) => {
  const part = (name) => fromBase64url(jwk[name] ?? cryptoFail('DataError', `The JWK has no ${name}`));
  if (!curve) {
    if (jwk.kty !== 'RSA') cryptoFail('DataError', 'The JWK "kty" must be RSA');
    const data = { n: part('n'), e: part('e') };
    if (jwk.d !== undefined) data.pkcs1 = der(0x30, VERSION_0, integer(data.n), integer(data.e), ...['d', 'p', 'q', 'dp', 'dq', 'qi'].map((name) => integer(part(name))));
    return data;
  }
  const weierstrass = curve.startsWith('P-');
  if (jwk.kty !== (weierstrass ? 'EC' : 'OKP') || jwk.crv !== curve) cryptoFail('DataError', `The JWK is not a ${curve} key`);
  const data = { point: weierstrass ? concat([Uint8Array.of(4), part('x'), part('y')]) : part('x') };
  if (jwk.d !== undefined) data.secret = part('d');
  return data;
};
const checkJwk = (jwk, extractable, usages) => {
  if (jwk.ext === false && extractable) cryptoFail('DataError', 'The JWK is not extractable');
  if (jwk.key_ops && usages.some((usage) => !jwk.key_ops.includes(usage))) cryptoFail('DataError', 'The JWK does not allow these usages');
};
const JWK_NAMES = {
  HMAC: (a) => `HS${a.hash.name.slice(4)}`, 'AES-GCM': (a) => `A${a.length}GCM`, 'RSASSA-PKCS1-v1_5': (a) => `RS${a.hash.name.slice(4)}`, 'RSA-PSS': (a) => `PS${a.hash.name.slice(4)}`,
};

const importKey = async (format, value, algorithm, extractable, usages) => {
  algorithm = algorithmOf(algorithm);
  const { name } = algorithm;
  if (!USAGES[name]) refuse(algorithm);
  const jwk = format === 'jwk';
  if (jwk) {
    if (!isObject(value) || isArrayBuffer(value) || ArrayBuffer.isView(value)) throw new TypeError('crypto.subtle: a JWK must be an object');
    checkJwk(value, extractable, usages);
  } else value = copyOf(value, 'the key');
  if (['AES-GCM', 'HMAC', 'HKDF', 'PBKDF2'].includes(name)) {
    if (jwk && value.kty !== 'oct') cryptoFail('DataError', 'The JWK "kty" must be oct');
    if (!jwk && format !== 'raw' && format !== 'raw-secret') cryptoFail('NotSupportedError', `${name} keys have no ${format} form`);
    const bytes = jwk ? fromBase64url(value.k) : value;
    if (name === 'AES-GCM') {
      if (![16, 24, 32].includes(bytes.length)) cryptoFail('DataError', 'An AES key has 128, 192 or 256 bits');
      if (bytes.length === 24) cryptoFail('NotSupportedError', 'bao does not support AES with 192 bits');
      return makeKey('secret', extractable, { name, length: bytes.length * 8 }, usages, bytes);
    }
    if (name === 'HMAC') {
      hashOf(algorithm);
      if (!bytes.length) cryptoFail('DataError', 'An HMAC key cannot be empty');
      return makeKey('secret', extractable, { name, hash: algorithm.hash, length: algorithm.length ?? bytes.length * 8 }, usages, bytes);
    }
    if (extractable) cryptoFail('SyntaxError', `${name} keys cannot be extractable`);
    return makeKey('secret', false, { name }, usages, bytes);
  }
  const rsa = name.startsWith('RSA'), curve = rsa ? null : curveOf(algorithm);
  if (!rsa && !CURVES[curve]) cryptoFail('NotSupportedError', `bao does not support the curve ${curve}`);
  let data;
  if (jwk) data = pairFromJwk(value, curve);
  else if (format === 'raw' || format === 'raw-public') { if (rsa) cryptoFail('NotSupportedError', 'RSA keys have no raw form'); data = { point: value }; }
  else data = (importers[format] ?? cryptoFail('NotSupportedError', `There is no key format ${format}`))(value, curve);
  if (rsa) return makeKey(data.pkcs1 ? 'private' : 'public', extractable, rsaAlgorithm(algorithm, data), usages, data);
  if (data.secret) {
    if (data.secret.length !== CURVES[curve].size) cryptoFail('DataError', 'The private key has the wrong length');
    const point = await publicOf(curve, data.secret);
    if (data.point && !sameBytes(point, data.point)) cryptoFail('DataError', 'The public and private parts do not belong together');
    data.point = point;
  } else data.point = await checkPoint(curve, data.point);
  return makeKey(data.secret ? 'private' : 'public', extractable, curve === name ? { name } : { name, namedCurve: curve }, usages, data);
};
const jwkOf = (data, curve, type) => {
  if (data.n) {
    const jwk = { kty: 'RSA', n: base64url(data.n), e: base64url(data.e) };
    if (type === 'private') ['d', 'p', 'q', 'dp', 'dq', 'qi'].forEach((name, i) => { jwk[name] = base64url(unsigned(readDER(readDER(data.pkcs1)[0].body)[i + 3].body)); });
    return jwk;
  }
  const { size } = CURVES[curve];
  const jwk = curve.startsWith('P-') ? { kty: 'EC', crv: curve, x: base64url(data.point.subarray(1, 1 + size)), y: base64url(data.point.subarray(1 + size)) } : { kty: 'OKP', crv: curve, x: base64url(data.point) };
  if (type === 'private') jwk.d = base64url(data.secret);
  return jwk;
};
const exportKey = async (format, key) => {
  const data = useKey(key), { algorithm, type } = key, curve = curveOf(algorithm);
  if (!key.extractable) cryptoFail('InvalidAccessError', 'The key is not extractable');
  const wrong = () => cryptoFail(type === 'secret' ? 'NotSupportedError' : 'InvalidAccessError', `A ${type} ${algorithm.name} key has no ${format} form`);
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
  if (name === 'AES-GCM') {
    if (algorithm.length !== 128 && algorithm.length !== 256) cryptoFail(algorithm.length === 192 ? 'NotSupportedError' : 'OperationError', 'The length must be 128 or 256');
    return makeKey('secret', extractable, { name, length: algorithm.length }, usages, __bao_random(new Uint8Array(algorithm.length / 8)));
  }
  if (name === 'HMAC') {
    const length = algorithm.length ?? hashOf(algorithm)[2] * 8;
    if (!length || length % 8) cryptoFail('OperationError', 'The length must be a multiple of 8');
    return makeKey('secret', extractable, { name, hash: algorithm.hash, length }, usages, __bao_random(new Uint8Array(length / 8)));
  }
  const curve = curveOf(algorithm);
  if (!USAGES[name] || name.startsWith('RSA') || !CURVES[curve]) refuse(algorithm);
  const secret = await cryptoLater(['generate', curve]), data = { secret, point: await publicOf(curve, secret) };
  const about = curve === name ? { name } : { name, namedCurve: curve };
  const publicUsages = usages.filter((usage) => usage === 'verify'), privateUsages = usages.filter((usage) => usage !== 'verify');
  if (usages.some((usage) => !USAGES[name].includes(usage))) cryptoFail('SyntaxError', 'The key cannot be used for this');
  return { publicKey: makeKey('public', true, about, publicUsages, { point: data.point }), privateKey: makeKey('private', extractable, about, privateUsages, data) };
};

const gcm = async (op, algorithm, key, data, usage) => {
  algorithm = algorithmOf(algorithm);
  if (algorithm.name !== 'AES-GCM') refuse(algorithm);
  const secret = useKey(key, algorithm, usage), iv = copyOf(algorithm.iv, 'iv');
  if (iv.length !== 12) cryptoFail('NotSupportedError', 'bao supports only 12 bytes of iv');
  if ((algorithm.tagLength ?? 128) !== 128) cryptoFail('NotSupportedError', 'bao supports only a tagLength of 128');
  return cryptoLater([op, 'gcm'], secret, iv, algorithm.additionalData ? copyOf(algorithm.additionalData, 'additionalData') : new Uint8Array(0), data);
};
const deriveBits = async (algorithm, key, length, usage = 'deriveBits') => {
  algorithm = algorithmOf(algorithm);
  const data = useKey(key, algorithm, usage), { name } = algorithm;
  if (name === 'ECDH' || name === 'X25519') {
    const other = useKey(algorithm.public);
    if (key.type !== 'private' || algorithm.public.type !== 'public' || curveOf(algorithm.public.algorithm) !== curveOf(key.algorithm)) cryptoFail('InvalidAccessError', 'The keys do not belong together');
    const bits = await cryptoLater(['agree', curveOf(key.algorithm)], data.secret, other.point);
    if (length === null || length === undefined) return bits;
    if (length > bits.length * 8) cryptoFail('OperationError', 'The length is more than the shared secret has');
    const out = bits.slice(0, Math.ceil(length / 8));
    if (length % 8) out[out.length - 1] &= 0xff << (8 - (length % 8));
    return out;
  }
  if (length === null || length === undefined || length % 8) cryptoFail('OperationError', 'The length must be a multiple of 8');
  const [hash, size] = hashOf(algorithm), salt = copyOf(algorithm.salt, 'salt');
  if (length === 0) return new Uint8Array(0);
  if (name === 'HKDF') {
    const info = copyOf(algorithm.info, 'info');
    if (length / 8 > 255 * size) cryptoFail('OperationError', 'The length is too large');
    if (hash !== 'sha1') return cryptoLater(['hkdf', hash, length / 8], data, salt, info);
    // RFC 5869, with HMAC-SHA-1
    const prk = cryptoNow(['hmac', hash], salt.length ? salt : new Uint8Array(size), data), blocks = [];
    for (let i = 1, last = new Uint8Array(0); (i - 1) * size < length / 8; i++) blocks.push(last = cryptoNow(['hmac', hash], prk, concat([last, info, Uint8Array.of(i)])));
    return concat(blocks).slice(0, length / 8);
  }
  if (name === 'PBKDF2') {
    if (!(algorithm.iterations > 0)) cryptoFail('OperationError', 'The iterations must be more than 0');
    if (hash === 'sha1') cryptoFail('NotSupportedError', 'bao does not support PBKDF2 with SHA-1');
    return cryptoLater(['pbkdf2', hash, length / 8, algorithm.iterations], data, salt);
  }
  return refuse(algorithm);
};
const signatureHead = (op, algorithm, key) => {
  const { name } = algorithm;
  if (name === 'ECDSA') return [op, key.algorithm.namedCurve, hashOf(algorithm)[0]];
  if (name === 'Ed25519') return [op, name];
  const [hash, size] = hashOf(key.algorithm);
  return name === 'RSA-PSS' ? [op, 'PSS', hash, algorithm.saltLength ?? size] : [op, 'RSA', hash];
};

class SubtleCrypto {
  async digest(algorithm, data) { const [hash] = hashOf(algorithmOf(algorithm)); return bufferOf(await cryptoLater(['hash', hash], copyOf(data))); }
  async sign(algorithm, key, data) {
    algorithm = algorithmOf(algorithm);
    data = copyOf(data);
    const secret = useKey(key, algorithm, 'sign');
    if (algorithm.name === 'HMAC') return bufferOf(await cryptoLater(['hmac', hashOf(key.algorithm)[0]], secret, data));
    return bufferOf(await cryptoLater(signatureHead('sign', algorithm, key), secret.pkcs1 ?? secret.secret, data));
  }
  async verify(algorithm, key, signature, data) {
    algorithm = algorithmOf(algorithm);
    [signature, data] = [copyOf(signature, 'the signature'), copyOf(data)];
    const known = useKey(key, algorithm, 'verify');
    if (algorithm.name === 'HMAC') return (await cryptoLater(['equal', ''], await cryptoLater(['hmac', hashOf(key.algorithm)[0]], known, data), signature))[0] === 1;
    if (algorithm.name === 'Ed25519' && signature.length !== 64) return false;
    return (await cryptoLater(signatureHead('verify', algorithm, key), known.n ?? known.point, data, signature, known.e ?? new Uint8Array(0)))[0] === 1;
  }
  async encrypt(algorithm, key, data) { return bufferOf(await gcm('seal', algorithm, key, copyOf(data), 'encrypt')); }
  async decrypt(algorithm, key, data) { return bufferOf(await gcm('open', algorithm, key, copyOf(data), 'decrypt')); }
  async generateKey(algorithm, extractable, usages) { return generateKey(algorithm, extractable, [...usages]); }
  async importKey(format, value, algorithm, extractable, usages) { return importKey(format, value, algorithm, extractable, [...usages]); }
  async exportKey(format, key) { return exportKey(format, key); }
  async deriveBits(algorithm, key, length) { return bufferOf(await deriveBits(algorithm, key, length)); }
  async deriveKey(algorithm, key, type, extractable, usages) {
    type = algorithmOf(type);
    const length = type.name === 'HMAC' ? type.length ?? hashOf(type)[2] * 8 : type.name === 'HKDF' || type.name === 'PBKDF2' ? null : type.length;
    return importKey('raw', await deriveBits(algorithm, key, length, 'deriveKey'), type, extractable, [...usages]);
  }
  async wrapKey(format, key, wrapping, algorithm) {
    let data = await exportKey(format, key);
    data = format === 'jwk' ? __bao_encode(JSON.stringify(data)) : new Uint8Array(data);
    return bufferOf(await gcm('seal', algorithm, wrapping, data, 'wrapKey'));
  }
  async unwrapKey(format, wrapped, unwrapping, algorithm, type, extractable, usages) {
    const data = await gcm('open', algorithm, unwrapping, copyOf(wrapped), 'unwrapKey');
    return importKey(format, format === 'jwk' ? JSON.parse(__bao_decode(data, false)) : data, type, extractable, [...usages]);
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
const rsaPrivateOf = (bytes) => { const [, n, e] = readDER(readDER(bytes)[0].body); return { n: unsigned(n.body).slice(), e: unsigned(e.body).slice(), pkcs1: bytes.slice() }; };
const readAnyKey = (bytes, label) => {
  const [{ body }] = readDER(bytes), parts = readDER(body);
  if (label === 'PUBLIC KEY') { const curve = curveIn(parts[0]); return { type: 'public', curve, data: importers.spki(bytes, curve) }; }
  if (label === 'PRIVATE KEY') { const curve = curveIn(parts[1]); return { type: 'private', curve, data: importers.pkcs8(bytes, curve) }; }
  if (label === 'EC PRIVATE KEY') {
    const named = parts.find((part) => part.tag === 0xa0), secret = parts[1].body.slice();
    const curve = named ? ['P-256', 'P-384'].find((name) => CURVES[name].id.toHex().endsWith(named.body.toHex())) : { 32: 'P-256', 48: 'P-384' }[secret.length];
    return { type: 'private', curve: curve ?? cryptoFail('NotSupportedError', 'a curve that bao does not have'), data: { secret } };
  }
  if (label === 'RSA PUBLIC KEY' || (label === 'RSA' && parts.length === 2)) return { type: 'public', curve: null, data: { n: unsigned(parts[0].body).slice(), e: unsigned(parts[1].body).slice() } };
  if (label === 'RSA PRIVATE KEY' || label === 'RSA') return { type: 'private', curve: null, data: rsaPrivateOf(bytes) };
  return cryptoFail('NotSupportedError', `a ${label}`);
};
const keys = {
  dataOf, spkiOf, pkcs8Of, jwkOf, pairFromJwk, readAnyKey, rsaPublicOf: (data) => der(0x30, integer(data.n), integer(data.e)),
  sec1Of: (data, curve) => der(0x30, hex('020101'), der(4, data.secret), der(0xa0, readDER(readDER(CURVES[curve].id)[0].body).slice(1).map(({ tag, body }) => der(tag, body))[0]), der(0xa1, der(3, Uint8Array.of(0), data.point))),
  ecToDER: (raw) => der(0x30, integer(raw.subarray(0, raw.length / 2)), integer(raw.subarray(raw.length / 2))),
  ecFromDER(bytes, curve) {
    try {
      const { size } = CURVES[curve], out = new Uint8Array(size * 2);
      readDER(readDER(bytes)[0].body).forEach(({ body }, i) => { body = unsigned(body); out.set(body, size * (i + 1) - body.length); });
      return out;
    } catch { return null; }
  },
};
Object.assign(internal, { cryptoNow, cryptoLater, HASHES, keys });
expose({ crypto: new Crypto(), Crypto, CryptoKey, SubtleCrypto });
