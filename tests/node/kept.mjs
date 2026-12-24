// node:crypto in pieces, with passwords, and older ways to agree on a secret.
import crypto from 'node:crypto';
import fs from 'node:fs';
const show = (what, run) => { try { console.log(what, run()); } catch (error) { console.log(what, error.name, error.code, error.message); } };
const text = 'Zażółć gęślą jaźń 😀 '.repeat(40), large = Buffer.alloc(300_000, 'abcdefg');
for (const name of ['md5', 'sha1', 'sha224', 'sha256', 'sha384', 'sha512', 'sha512-256', 'ripemd160', 'sha3-224']) {
  const pieces = crypto.createHash(name), mac = crypto.createHmac(name, 'key');
  for (let at = 0; at < large.length; at += 7001) { pieces.update(large.subarray(at, at + 7001)); mac.update(large.subarray(at, at + 7001)); }
  const half = pieces.copy().update('more');
  console.log(name, pieces.digest('hex') === crypto.createHash(name).update(large).digest('hex'), half.digest('base64'), mac.digest('hex'), crypto.hash(name, 'abc'));
}
console.log(crypto.createHash('shake128', { outputLength: 40 }).update('x').digest('hex'), crypto.createHash('shake256', { outputLength: 5 }).update('x').digest('hex'));
const lengths = { 'aes-128-cbc': [16, 16], 'aes-192-ctr': [24, 16], 'aes-256-ecb': [32, 0], 'aes-256-gcm': [32, 12], 'aes-128-ofb': [16, 16], 'aes-256-cfb': [32, 16], 'des-ede3-cbc': [24, 8], 'chacha20-poly1305': [32, 12] };
for (const [name, [k, i]] of Object.entries(lengths)) {
  const key = Buffer.alloc(k, 'key bytes'), iv = i ? Buffer.alloc(i, 'iv') : null, options = /gcm|poly/.test(name) ? { authTagLength: 16 } : undefined;
  const seal = crypto.createCipheriv(name, key, iv, options), open = crypto.createDecipheriv(name, key, iv, options);
  if (options) seal.setAAD(Buffer.from('extra'));
  // Pieces that end in the middle of a block, and of a character
  const bytes = Buffer.from(text);
  let sealed = '', opened = '';
  for (let at = 0; at < bytes.length; at += 13) sealed += seal.update(bytes.subarray(at, at + 13), undefined, 'hex');
  sealed += seal.final('hex');
  if (options) { open.setAAD(Buffer.from('extra')); open.setAuthTag(seal.getAuthTag()); }
  for (let at = 0; at < sealed.length; at += 34) opened += open.update(sealed.slice(at, at + 34), 'hex', 'utf8');
  opened += open.final('utf8');
  console.log(name, opened === text, crypto.createHash('sha256').update(sealed).digest('hex').slice(0, 16), JSON.stringify(crypto.getCipherInfo(name).mode));
}
const tamper = (change) => { const c = crypto.createCipheriv('aes-256-gcm', Buffer.alloc(32), Buffer.alloc(12)), out = Buffer.concat([c.update('secret'), c.final()]), d = crypto.createDecipheriv('aes-256-gcm', Buffer.alloc(32), Buffer.alloc(12)); change(d, c.getAuthTag()); d.update(out); return d.final('utf8'); };
show('no tag', () => tamper(() => {}));
show('wrong tag', () => tamper((d, tag) => { tag[0] ^= 1; d.setAuthTag(tag); }));
show('short tag', () => tamper((d, tag) => d.setAuthTag(tag.subarray(0, 3))));
show('too late', () => { const c = crypto.createCipheriv('aes-128-cbc', Buffer.alloc(16), Buffer.alloc(16)); c.final(); return c.update('x'); });

// Keys that a password protects
const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }), rsa = crypto.createPrivateKey(fs.readFileSync('keys/rsa.pem'));
for (const [key, type] of [[privateKey, 'pkcs8'], [privateKey, 'sec1'], [rsa, 'pkcs1'], [rsa, 'pkcs8']]) for (const cipher of ['aes-256-cbc', 'aes-128-cbc', 'des-ede3-cbc']) {
  const pem = key.export({ type, format: 'pem', cipher, passphrase: 'open sesame' });
  console.log(type, cipher, pem.split('\n')[0], crypto.createPrivateKey({ key: pem, passphrase: 'open sesame' }).equals(key));
  try { crypto.createPrivateKey({ key: pem }); } catch (error) { console.log(error.code); }
  try { crypto.createPrivateKey({ key: pem, passphrase: 'wrong' }); console.log('opened'); } catch { console.log('refused'); }
}
console.log(crypto.createPrivateKey({ key: privateKey.export({ type: 'pkcs8', format: 'der', cipher: 'aes-256-cbc', passphrase: 'x' }), format: 'der', type: 'pkcs8', passphrase: 'x' }).equals(privateKey), publicKey.equals(crypto.createPublicKey(privateKey)));
// Made by OpenSSL
for (const name of ['locked', 'locked-old']) console.log(name, crypto.createPrivateKey({ key: fs.readFileSync(`keys/${name}.pem`), passphrase: 'secret' }).equals(crypto.createPrivateKey(fs.readFileSync('keys/ec.pem'))));
console.log(crypto.publicDecrypt(crypto.createPublicKey(rsa), crypto.privateEncrypt(rsa, Buffer.from('signed'))).toString(), crypto.privateEncrypt(rsa, Buffer.from('signed')).toString('hex').slice(0, 20));

for (const curve of ['prime256v1', 'secp384r1', 'secp521r1', 'secp256k1']) {
  const [a, b] = [crypto.createECDH(curve), crypto.createECDH(curve)];
  a.generateKeys(); b.generateKeys();
  console.log(curve, a.computeSecret(b.getPublicKey(null, 'compressed')).equals(b.computeSecret(a.getPublicKey('hex', 'hybrid'), 'hex')), a.getPublicKey().length, a.getPublicKey(null, 'compressed').length);
}
const fixed = crypto.createECDH('prime256v1');
fixed.setPrivateKey('0f'.repeat(32), 'hex');
console.log(fixed.getPublicKey('hex'), crypto.ECDH.convertKey(fixed.getPublicKey(), 'prime256v1', null, 'hex', 'compressed'));
show('not on the curve', () => fixed.computeSecret(Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)])));
for (const name of ['modp1', 'modp2', 'modp5', 'modp14', 'modp15', 'modp16', 'modp17', 'modp18']) console.log(name, crypto.createHash('sha256').update(crypto.getDiffieHellman(name).getPrime()).digest('hex'));
const [alice, bob] = [crypto.getDiffieHellman('modp14'), crypto.createDiffieHellman(crypto.getDiffieHellman('modp14').getPrime())];
alice.generateKeys(); bob.generateKeys();
console.log(alice.computeSecret(bob.getPublicKey()).equals(bob.computeSecret(alice.getPublicKey())), alice.verifyError);
show('too small', () => alice.computeSecret(Buffer.from([1])));
console.log(crypto.checkPrimeSync(97n), crypto.checkPrimeSync(91n), crypto.checkPrimeSync(crypto.generatePrimeSync(64, { bigint: true })), crypto.generatePrimeSync(32, { add: 12n, rem: 11n, bigint: true }) % 12n);

// The work of a password hash does not hold up the program.
let turns = 0;
const timer = setInterval(() => { turns++; }, 1);
const slow = await Promise.all([1, 2].map((i) => new Promise((resolve) => crypto.scrypt('pw', `salt${i}`, 32, { N: 65536, maxmem: 2 ** 28 }, (error, key) => resolve(key.toString('hex'))))));
clearInterval(timer);
console.log(slow, turns > 5);
const certificate = new crypto.X509Certificate(fs.readFileSync('keys/tls-cert.pem'));
console.log(certificate.subject, certificate.subjectAltName, certificate.checkHost('localhost'), certificate.checkHost('evil.test'), certificate.checkIP('127.0.0.1'), certificate.checkPrivateKey(crypto.createPrivateKey(fs.readFileSync('keys/tls.pem'))), certificate.verify(certificate.publicKey), certificate.fingerprint256, certificate.validTo);
for (const [what, run] of Object.entries({
  hash: () => crypto.createHash('nothing'), hash2: () => crypto.createHash(), update: () => crypto.createHash('md5').update(5), hmac: () => crypto.createHmac('sha256', null), hmac2: () => crypto.createHmac('nothing', 'k'),
  bytes: () => crypto.randomBytes(-1), int: () => crypto.randomInt(5, 2), pbkdf2: () => crypto.pbkdf2Sync('a', 'b', 0, 8, 'md5'), scrypt: () => crypto.scryptSync('a', 'b', 8, { N: 3 }), scrypt2: () => crypto.scryptSync('a', 'b', 8, { N: 2 ** 20 }),
  cipher: () => crypto.createCipheriv('nothing', 'k', 'i'), key: () => crypto.createCipheriv('aes-128-cbc', 'k', Buffer.alloc(16)), iv: () => crypto.createCipheriv('aes-128-cbc', Buffer.alloc(16), 'i'),
  curve: () => crypto.createECDH('nothing'), group: () => crypto.getDiffieHellman('nothing'), equal: () => crypto.timingSafeEqual(Buffer.alloc(1), Buffer.alloc(2)), secret: () => crypto.createSecretKey(5), sign: () => crypto.createSign('nothing'),
  pair: () => crypto.generateKeyPairSync('nothing'), pair2: () => crypto.generateKeyPairSync('ec', { namedCurve: 'nothing' }), callback: () => crypto.pbkdf2('a', 'b', 1, 8, 'md5'),
})) show(what, run);
// A JWK whose halves belong to different keys, or that has no point of the curve
const [one, other] = [1, 2].map(() => crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' })), rsaJwk = rsa.export({ format: 'jwk' });
show('own halves', () => crypto.createPrivateKey({ key: one, format: 'jwk' }).type);
for (const key of [{ ...one, d: other.d }, { ...one, x: other.x }, { ...one, d: '' }, { kty: 'EC', crv: 'P-256', x: one.x, y: other.y }, { ...rsaJwk, p: rsaJwk.q }]) show('wrong JWK', () => crypto.createPrivateKey({ key, format: 'jwk' }).type);
const stream = crypto.createHash('sha1');
stream.end('Test123');
console.log(stream.read());
