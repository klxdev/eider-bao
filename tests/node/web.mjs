// crypto.subtle, URLPattern, MessageChannel, and structuredClone's transfer.
const sorted = (o) => JSON.stringify(o, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));
const hex = (b) => Buffer.from(b).toString('hex'), bytes = (t) => new TextEncoder().encode(t), { subtle } = crypto;
const fails = async (run) => { try { await run(); console.log('no error'); } catch (e) { console.log(e.name); } };
for (const name of ['SHA-1', 'SHA-256', 'sha-384', 'SHA-512']) console.log(hex(await subtle.digest(name, bytes('abc'))));
const mac = await subtle.importKey('raw', bytes('key'), { name: 'HMAC', hash: 'SHA-256' }, true, ['sign', 'verify']), tag = await subtle.sign('HMAC', mac, bytes('m'));
console.log(hex(tag), await subtle.verify('HMAC', mac, tag, bytes('m')), await subtle.verify('HMAC', mac, tag, bytes('x')), JSON.stringify(await subtle.exportKey('jwk', mac)), sorted(mac.algorithm));
const aes = await subtle.importKey('raw', new Uint8Array(32).fill(1), 'AES-GCM', false, ['encrypt', 'decrypt']), about = { name: 'AES-GCM', iv: new Uint8Array(12), additionalData: bytes('a') }, sealed = await subtle.encrypt(about, aes, bytes('hello'));
console.log(hex(sealed), Buffer.from(await subtle.decrypt(about, aes, sealed)).toString()); await fails(() => subtle.decrypt({ ...about, additionalData: bytes('b') }, aes, sealed)); await fails(() => subtle.exportKey('raw', aes)); await fails(() => subtle.sign('HMAC', aes, bytes('x')));
const pw = await subtle.importKey('raw', bytes('password'), 'PBKDF2', false, ['deriveBits', 'deriveKey']); console.log(hex(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes('salt'), iterations: 1000 }, pw, 256)));
console.log(hex(await subtle.exportKey('raw', await subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-512', salt: bytes('salt'), iterations: 10 }, pw, { name: 'AES-GCM', length: 256 }, true, ['encrypt']))));
const hk = await subtle.importKey('raw', bytes('input'), 'HKDF', false, ['deriveBits']); for (const hash of ['SHA-1', 'SHA-256']) console.log(hex(await subtle.deriveBits({ name: 'HKDF', hash, salt: bytes('s'), info: bytes('i') }, hk, 400)));
for (const [make, use] of [[{ name: 'ECDSA', namedCurve: 'P-256' }, { name: 'ECDSA', hash: 'SHA-256' }], [{ name: 'ECDSA', namedCurve: 'P-384' }, { name: 'ECDSA', hash: 'SHA-384' }], [{ name: 'Ed25519' }, { name: 'Ed25519' }]]) {
  const { publicKey, privateKey } = await subtle.generateKey(make, true, ['sign', 'verify']), s = await subtle.sign(use, privateKey, bytes('m')); const again = []; let ok = true;
  for (const format of ['spki', 'jwk', 'raw']) again.push(await subtle.importKey(format, await subtle.exportKey(format, publicKey), make, true, ['verify'])); for (const key of again) ok &&= await subtle.verify(use, key, s, bytes('m'));
  for (const format of ['pkcs8', 'jwk']) { const key = await subtle.importKey(format, await subtle.exportKey(format, privateKey), make, true, ['sign']); ok &&= await subtle.verify(use, publicKey, await subtle.sign(use, key, bytes('n')), bytes('n')); }
  console.log(make.name, make.namedCurve, s.byteLength, ok, await subtle.verify(use, publicKey, s, bytes('x')), publicKey.usages, privateKey.usages, (await subtle.exportKey('spki', publicKey)).byteLength, (await subtle.exportKey('pkcs8', privateKey)).byteLength);
}
const pair = () => subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']), [a, b] = [await pair(), await pair()]; console.log(hex(await subtle.deriveBits({ name: 'ECDH', public: b.publicKey }, a.privateKey, 256)) === hex(await subtle.deriveBits({ name: 'ECDH', public: a.publicKey }, b.privateKey, 256)));
await fails(() => subtle.importKey('raw', new Uint8Array(5), 'AES-GCM', false, ['encrypt'])); await fails(() => subtle.importKey('raw', new Uint8Array(65).fill(4), { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'])); await fails(() => subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, true, [])); await fails(() => subtle.digest('MD5', bytes('')));

const { URLPattern: Pattern = globalThis.URLPattern } = await import('node:url');
const show = (pattern) => ['protocol', 'username', 'password', 'hostname', 'port', 'pathname', 'search', 'hash'].map((part) => pattern[part]).join(' | ');
for (const [args, inputs] of [
  [[{ pathname: '/books/:id' }], ['https://a.com/books/12', 'https://a.com/books/', 'https://a.com/books/1/2']], [['https://*.example.com/files/:name.:ext'], ['https://cdn.example.com/files/a.txt', 'https://example.com/files/a.txt']],
  [[{ pathname: '/:lang(en|de)?/shop/*' }], ['http://x/en/shop/a/b', 'http://x/shop/a', 'http://x/fr/shop/a']], [['/a/:rest+', 'https://h.io'], ['https://h.io/a/b/c', 'https://h.io/a']], [[{ pathname: '/x{/:opt}?.html', search: 'q=:q' }], ['http://x/x/1.html?q=5', 'http://x/x.html?q=1&r=2']],
  [['https://example.com:8080/foo?bar#baz'], ['https://example.com:8080/foo?bar#baz']], [['http{s}?://user@h.com/(\\d+)'], ['http://user@h.com/42', 'https://user@h.com/x']], [[{ pathname: '/A' }, { ignoreCase: true }], ['http://x/a']], [['data\\:text/*'], ['data:text/plain']], [[{ hostname: 'x.com', port: '443', protocol: 'https' }], ['https://x.com/y']]]) {
  const pattern = new Pattern(...args); console.log(show(pattern), pattern.hasRegExpGroups);
  for (const input of inputs) { const m = pattern.exec(input); console.log('  ', input, pattern.test(input), m && sorted(Object.fromEntries(Object.entries(m).filter(([k, v]) => v.groups && Object.keys(v.groups).length)))); }
}
await fails(() => new Pattern('/relative')); await fails(() => new Pattern({ pathname: '/:a/:a' })); await fails(() => new Pattern({ pathname: '/(' }));

const { port1, port2 } = new MessageChannel(), got = []; const done = new Promise((resolve) => { port2.onmessage = (e) => { got.push(e.data); if (got.length === 3) resolve(); }; });
const buffer = new Uint8Array([1, 2, 3]).buffer; port1.postMessage({ a: [1] }); port1.postMessage(buffer, [buffer]); port1.postMessage(new Map([[1, 2]])); await done; port1.close();
console.log(got[0].a[0], got[1].byteLength, got[2].get(1), buffer.byteLength); await fails(() => structuredClone(1, { transfer: [{}] })); const u = new Uint8Array([7, 8]), moved = structuredClone(u, { transfer: [u.buffer] }); console.log(moved[1], u.length);
