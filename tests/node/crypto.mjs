// node:crypto. Only what is the same each time is printed; the rest is checked against itself.
import crypto from 'node:crypto';
const sorted = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).sort()));
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
const long = 'The quick brown fox '.repeat(20);
for (const name of ['md5', 'sha1', 'sha256', 'SHA384', 'RSA-SHA512', 'sha3-256']) for (const text of ['', 'abc', long, 'x'.repeat(55), 'x'.repeat(64)]) console.log(name, crypto.createHash(name).update(text).digest('hex'));
for (const name of ['md5', 'sha1', 'sha256', 'sha512']) console.log(name, crypto.createHmac(name, 'key').update('a').update(Buffer.from('b')).digest('base64'), crypto.createHmac(name, 'k'.repeat(200)).update(long).digest('base64url'));
const hash = crypto.createHash('sha256'); await pipeline(Readable.from(['a', 'bc']), hash); console.log(hash.read().toString('hex') === crypto.createHash('sha256').update('abc').digest('hex'));
const h = crypto.createHash('sha1').update('a'), copy = h.copy(); console.log(h.update('b').digest('hex'), copy.digest('hex')); try { h.update('x'); } catch (e) { console.log(e.code); } try { crypto.createHash('nothing'); } catch (e) { console.log(e.message); }
console.log(crypto.pbkdf2Sync('pw', 'salt', 1000, 32, 'sha256').toString('hex'), crypto.pbkdf2Sync('pw', 'salt', 10, 25, 'sha1').toString('hex'), crypto.scryptSync('pw', 'salt', 32).toString('hex'), Buffer.from(crypto.hkdfSync('sha256', 'key', 'salt', 'info', 40)).toString('hex'));
console.log(await new Promise((resolve) => crypto.pbkdf2('pw', 's', 1, 8, 'sha512', (error, key) => resolve(key.toString('hex')))), crypto.timingSafeEqual(Buffer.from('ab'), Buffer.from('ab')), crypto.randomBytes(12).length, crypto.randomInt(3) < 3, /^[0-9a-f-]{36}$/.test(crypto.randomUUID()));
const c = crypto.createCipheriv('aes-256-gcm', Buffer.alloc(32, 1), Buffer.alloc(12, 2)); c.setAAD(Buffer.from('extra')); const sealed = c.update('secret', 'utf8', 'hex') + c.final('hex'); console.log(sealed, c.getAuthTag().toString('hex'));
const open = (tag) => { const d = crypto.createDecipheriv('aes-256-gcm', Buffer.alloc(32, 1), Buffer.alloc(12, 2)); d.setAAD(Buffer.from('extra')); d.setAuthTag(tag); return d.update(sealed, 'hex', 'utf8') + d.final('utf8'); }; console.log(open(c.getAuthTag())); try { open(Buffer.alloc(16)); } catch (e) { console.log(e.message); }
const RSA = process.env.RSA_KEY, EC = process.env.EC_KEY, ED = process.env.ED_KEY;
for (const [name, pem] of Object.entries({ RSA, EC, ED })) {
  const key = crypto.createPrivateKey(pem), pub = crypto.createPublicKey(pem);
  console.log(name, key.type, key.asymmetricKeyType, JSON.stringify(key.asymmetricKeyDetails, (k, v) => (typeof v === 'bigint' ? Number(v) : v)), pub.export({ type: 'spki', format: 'pem' }), crypto.createHash('sha256').update(key.export({ type: 'pkcs8', format: 'der' })).digest('hex'), sorted(pub.export({ format: 'jwk' })));
  const algorithm = name === 'ED' ? null : 'sha256', signature = crypto.sign(algorithm, Buffer.from('m'), key);
  console.log(crypto.verify(algorithm, Buffer.from('m'), pub, signature), crypto.verify(algorithm, Buffer.from('n'), pub, signature), name === 'EC' ? '' : signature.toString('hex'), crypto.createPrivateKey({ key: key.export({ format: 'jwk' }), format: 'jwk' }).equals(key));
}
console.log(crypto.createSign('RSA-SHA256').update('m').sign(RSA, 'base64') === crypto.sign('sha256', Buffer.from('m'), RSA).toString('base64'), crypto.createVerify('sha256').update('m').verify(crypto.createPublicKey(EC), crypto.createSign('sha256').update('m').sign(EC)));
const pss = { key: RSA, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }; console.log(crypto.verify('sha256', Buffer.from('m'), pss, crypto.sign('sha256', Buffer.from('m'), pss)));
const [x, y] = [crypto.generateKeyPairSync('x25519'), crypto.generateKeyPairSync('x25519')]; console.log(crypto.diffieHellman({ privateKey: x.privateKey, publicKey: y.publicKey }).equals(crypto.diffieHellman({ privateKey: y.privateKey, publicKey: x.publicKey })));
try { crypto.createPrivateKey('nonsense'); } catch (e) { console.log(e.code); }
