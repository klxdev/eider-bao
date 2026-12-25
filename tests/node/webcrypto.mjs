// crypto.subtle: every kind of key and operation, with the results or errors of Node.
const { subtle } = crypto, hex = (bytes) => Buffer.from(bytes).toString('hex'), data = Buffer.from('some data');
const attempt = async (name, work) => {
  try { console.log(name, await work()); } catch (error) { console.log(name, error.name, error.code, error.message); }
};
for (const name of ['SHA-1', 'SHA-512', 'SHA3-256', 'SHA3-512']) await attempt(name, async () => hex(await subtle.digest(name, data)));
for (const name of ['cSHAKE128', 'cSHAKE256', 'TurboSHAKE128', 'TurboSHAKE256', 'KT128', 'KT256']) await attempt(name, async () => hex(await subtle.digest({ name, outputLength: 384 }, data)));
const raw = new Uint8Array(32).fill(1), iv = new Uint8Array(12).fill(2);
for (const name of ['AES-GCM', 'AES-OCB', 'ChaCha20-Poly1305']) {
  const key = await subtle.importKey('raw-secret', raw, name, true, ['encrypt', 'decrypt']);
  const sealed = await subtle.encrypt({ name, iv, additionalData: raw }, key, data);
  console.log(name, hex(sealed), (await subtle.exportKey('jwk', key)).alg, hex(await subtle.decrypt({ name, iv, additionalData: raw }, key, sealed)) === hex(data));
  await attempt('changed', () => subtle.decrypt({ name, iv }, key, sealed));
}
for (const name of ['KMAC128', 'KMAC256']) {
  const key = await subtle.importKey('raw-secret', raw, name, true, ['sign', 'verify']), how = { name, outputLength: 256, customization: Buffer.from('x') };
  const mac = await subtle.sign(how, key, data);
  console.log(name, hex(mac), await subtle.verify(how, key, mac, data), await subtle.verify({ ...how, customization: raw }, key, mac, data));
}
for (const name of ['ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87']) {
  const key = await subtle.importKey('raw-seed', raw, name, true, ['sign']), open = await subtle.getPublicKey(key, ['verify']);
  const [pkcs8, spki, jwk] = [await subtle.exportKey('pkcs8', key), await subtle.exportKey('spki', open), await subtle.exportKey('jwk', key)];
  console.log(name, hex(pkcs8), hex(await subtle.digest('SHA-256', spki)), Object.keys(jwk), jwk.kty, jwk.alg);
  const signature = await subtle.sign(name, await subtle.importKey('jwk', jwk, name, false, ['sign']), data);
  console.log(await subtle.verify(name, await subtle.importKey('spki', spki, name, true, ['verify']), signature, data), await subtle.verify(name, open, signature, raw));
}
for (const name of ['ML-KEM-512', 'ML-KEM-768', 'ML-KEM-1024']) {
  const { publicKey, privateKey } = await subtle.generateKey(name, true, ['encapsulateKey', 'decapsulateKey', 'encapsulateBits', 'decapsulateBits']);
  const { sharedKey, ciphertext } = await subtle.encapsulateKey(name, publicKey, 'AES-GCM', true, ['encrypt']);
  console.log(name, publicKey, ciphertext.byteLength, hex(await subtle.exportKey('raw', sharedKey)) === hex(await subtle.decapsulateBits(name, privateKey, ciphertext)));
}
const sizes = { hash: 'SHA-256', length: 256 };
await attempt('no arguments', () => subtle.digest());
await attempt('no such algorithm', () => subtle.digest('SHA-3', data));
await attempt('no data', () => subtle.digest('SHA-256', 'text'));
await attempt('bad length', () => subtle.generateKey({ name: 'AES-GCM', length: 100 }, true, ['encrypt']));
await attempt('too long', () => subtle.generateKey({ name: 'AES-GCM', length: 70000 }, true, ['encrypt']));
await attempt('no length', () => subtle.generateKey('AES-GCM', true, ['encrypt']));
await attempt('no usages', () => subtle.generateKey({ name: 'AES-GCM', length: 128 }, true, []));
await attempt('wrong usage', () => subtle.generateKey({ name: 'HMAC', ...sizes }, true, ['encrypt']));
await attempt('no such usage', () => subtle.generateKey({ name: 'HMAC', ...sizes }, true, ['sing']));
await attempt('no such curve', () => subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-1' }, true, ['sign']));
await attempt('not a key', () => subtle.exportKey('raw', {}));
await attempt('not extractable', async () => subtle.exportKey('raw', await subtle.generateKey({ name: 'HMAC', ...sizes }, false, ['sign'])));
await attempt('wrong receiver', () => subtle.digest.call({}, 'SHA-256', data));
await attempt('constructor', () => new CryptoKey());
for (const [op, algorithm, more] of [['digest', 'SHA3-256'], ['encrypt', 'AES-GCM'], ['encrypt', { name: 'AES-GCM', iv }], ['generateKey', 'ML-KEM-768'], ['encapsulateKey', 'ML-KEM-768', 'HKDF'], ['getPublicKey', 'Ed25519'], ['fly', 'Ed25519'],
  ['deriveBits', { name: 'HKDF', hash: 'SHA-256', salt: raw, info: raw }, 256], ['deriveBits', { name: 'HKDF', hash: 'SHA-256', salt: raw, info: raw }, 7]]) console.log(op, SubtleCrypto.supports(op, algorithm, more));
