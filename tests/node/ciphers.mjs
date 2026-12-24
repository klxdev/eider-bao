// node:crypto's ciphers, RSA encryption and the keys that go with them.
import c from 'node:crypto';
const key32 = Buffer.alloc(32, 7), iv = Buffer.alloc(16, 0xff);
for (const name of ['aes-128-cbc','aes-192-cbc','aes-256-cbc','aes-256-ctr','aes-128-ctr','aes-256-ecb','aes-192-gcm']) {
  const key = key32.subarray(0, Number(name.slice(4,7))/8), v = name.endsWith('ecb') ? null : iv;
  const e = c.createCipheriv(name, key, v), parts = [];
  for (const n of [0, 5, 16, 11, 40, 1]) parts.push(e.update(Buffer.alloc(n, n)));
  parts.push(e.final());
  const all = Buffer.concat(parts), d = c.createDecipheriv(name, key, v);
  if (name.endsWith('gcm')) d.setAuthTag(e.getAuthTag());
  const back = Buffer.concat([...[...Array(Math.ceil(all.length/7)).keys()].map((i) => d.update(all.subarray(i*7, i*7+7))), d.final()]);
  console.log(name, all.toString('hex'), name.endsWith('gcm') ? '' : parts.map((p) => p.length).join(), back.length, back[72]);
}
const bad = c.createDecipheriv('aes-128-cbc', key32.subarray(0,16), iv); bad.update(Buffer.alloc(16));
try { bad.final(); } catch (e) { console.log(e.code); }
const text = c.createCipheriv('aes-256-cbc', key32, iv); console.log(text.update('héllo', 'utf8', 'base64') + text.final('base64'));
const { publicKey, privateKey } = c.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
console.log(publicKey.split('\n')[0], c.createPrivateKey(privateKey).asymmetricKeyDetails);
for (const o of [{}, { oaepHash: 'sha256', oaepLabel: Buffer.from('x') }, { padding: c.constants.RSA_PKCS1_PADDING }]) {
  const sealed = c.publicEncrypt({ key: publicKey, ...o }, Buffer.from('secret'));
  try { console.log(sealed.length, c.privateDecrypt({ key: privateKey, ...o }, sealed).toString()); } catch (e) { console.log(e.code); }
}
for (const h of ['sha1', 'sha256', 'sha512']) { const s = c.sign(h, Buffer.from('m'), privateKey); console.log(h, s.length, c.verify(h, Buffer.from('m'), publicKey, s), c.verify(h, Buffer.from('n'), publicKey, s)); }
for (const namedCurve of ['secp256k1', 'secp521r1', 'P-256']) {
  const a = c.generateKeyPairSync('ec', { namedCurve }), b = c.generateKeyPairSync('ec', { namedCurve });
  const s = c.sign('sha256', Buffer.from('m'), a.privateKey), again = c.createPrivateKey(a.privateKey.export({ type: 'sec1', format: 'pem' }));
  console.log(namedCurve, a.publicKey.asymmetricKeyDetails, c.verify('sha256', Buffer.from('m'), a.publicKey, s), again.equals(a.privateKey), c.diffieHellman({ privateKey: a.privateKey, publicKey: b.publicKey }).equals(c.diffieHellman({ privateKey: b.privateKey, publicKey: a.publicKey })));
}
