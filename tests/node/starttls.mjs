// TLS on connections that are open already, as mail and database clients start it, and servers
// with several certificates.
import fs from 'node:fs';
import net from 'node:net';
import tls from 'node:tls';
import { once } from 'node:events';
import { Duplex } from 'node:stream';
import { X509Certificate } from 'node:crypto';
const read = (name) => fs.readFileSync(`keys/${name}.pem`, 'utf8');
const cert = read('tls-cert'), key = read('tls'), other = { cert: read('stranger-cert'), key: read('stranger') };
const listening = async (server) => { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return server.address().port; };

// Plain words first, then TLS on the same connection, both ends.
const mail = net.createServer((socket) => {
  socket.write('220 ready\r\n');
  socket.once('data', (line) => {
    socket.write(`220 go ahead after ${String(line).trim()}\r\n`);
    const secure = new tls.TLSSocket(socket, { isServer: true, cert, key });
    secure.on('error', () => {}); // of the clients below that do not trust it
    secure.on('data', (data) => secure.write(`secret ${data}`));
    secure.on('end', () => secure.end());
  });
});
const port = await listening(mail);
const socket = net.connect(port, '127.0.0.1');
console.log(String((await once(socket, 'data'))[0]).trim());
socket.write('STARTTLS\r\n');
console.log(String((await once(socket, 'data'))[0]).trim());
const secure = tls.connect({ socket, ca: cert, servername: 'localhost' });
await once(secure, 'secureConnect');
console.log(secure.authorized, secure.encrypted, secure.getProtocol(), secure.remotePort === port);
secure.write('word');
console.log(String((await once(secure, 'data'))[0]));
// More than fits in one record, or in the buffers between.
const large = Buffer.alloc(3_000_000, 'abcdefghijk');
let got = 0;
secure.on('data', (data) => { got += data.length; if (got >= large.length) secure.end(); });
secure.write(large);
await once(secure, 'close');
console.log('all back', got >= large.length, socket.destroyed);

// The certificate is checked on such a connection too.
const wary = async (options) => {
  const plain = net.connect(port, '127.0.0.1');
  await once(plain, 'data');
  plain.write('STARTTLS\r\n');
  await once(plain, 'data');
  const over = tls.connect({ socket: plain, ...options });
  const answer = await Promise.race([once(over, 'secureConnect').then(() => `connected ${over.authorized} ${over.authorizationError !== null}`), new Promise((resolve) => over.once('error', () => resolve('refused')))]);
  over.destroy();
  return answer;
};
console.log(await wary({ servername: 'localhost' }), await wary({ ca: cert, servername: 'evil.test' }), await wary({ ca: other.cert, servername: 'localhost' }));
console.log(await wary({ servername: 'localhost', rejectUnauthorized: false }), await wary({ ca: cert, servername: 'evil.test', rejectUnauthorized: false }), await wary({ ca: cert, servername: 'localhost', rejectUnauthorized: false }));
mail.close();

// Over any stream, not only a socket.
const pair = () => {
  const ends = [0, 1].map((i) => new Duplex({ read() {}, write(chunk, _, done) { ends[1 - i].push(chunk); done(); }, final(done) { ends[1 - i].push(null); done(); } }));
  return ends;
};
const [a, b] = pair();
const inside = new tls.TLSSocket(a, { isServer: true, cert, key });
inside.on('data', (data) => inside.end(`heard ${data}`));
const outside = tls.connect({ socket: b, ca: cert, servername: 'localhost' }, () => outside.write('it'));
console.log(String((await once(outside, 'data'))[0]));

// Several certificates, by the name that the client asks for, and protocols.
const serial = (text) => new X509Certificate(text).serialNumber, known = { [serial(cert)]: 'first', [serial(other.cert)]: 'second' };
const names = tls.createServer({ cert, key, ALPNProtocols: ['one', 'two'] }, (s) => { s.on('error', () => {}); s.end(`${s.servername} ${s.alpnProtocol}`); });
const at = await listening(names);
const ask = (servername, options) => new Promise((resolve) => {
  let text = '';
  const s = tls.connect({ port: at, host: '127.0.0.1', servername, rejectUnauthorized: false, ...options }, () => { s.shown = `${known[s.getPeerCertificate().serialNumber]} ${s.alpnProtocol}`; });
  s.on('data', (data) => { text += data; }).on('end', () => { s.end(); resolve(`${s.shown}: ${text}`); }).on('error', () => resolve('failed'));
});
console.log(await ask('a.test', { ALPNProtocols: ['two', 'three'] }), '|', await ask('a.test'));
names.addContext('*.test', other);
console.log(await ask('a.test', { ALPNProtocols: ['two', 'one'] }), '|', await ask('a.b.test'), '|', await ask('localhost'));
names.setSecureContext({ ...other });
console.log(await ask('localhost'));
names.close();
const chooser = tls.createServer({ SNICallback: (name, done) => setTimeout(done, 5, null, name === 'yes.test' ? tls.createSecureContext(other) : null) }, (s) => s.end('chosen')).on('tlsClientError', () => console.log('no certificate for it'));
const where = await listening(chooser);
console.log(await ask('yes.test', { port: where }), await ask('no.test', { port: where }));
chooser.close();
await once(chooser, 'close');
for (const wrong of [() => tls.createSecureContext({ cert, key: other.key }), () => tls.createServer({ cert: 'nothing', key })]) {
  try { wrong(); console.log('accepted'); } catch { console.log('an error'); }
}
// A name cannot carry other settings with it.
const sly = await new Promise((resolve) => { try { tls.connect({ port: at, host: '127.0.0.1', servername: 'a\0insecure' }).on('secureConnect', () => resolve('connected')).on('error', () => resolve('not connected')); } catch { resolve('not connected'); } });
console.log(sly);
// A program's own check takes the place of the one for the name, and of nothing else.
const plain = tls.createServer({ cert, key }, (peer) => { peer.on('error', () => {}).end('hello'); }).on('tlsClientError', () => {});
const plainPort = await listening(plain);
const own = (options) => new Promise((resolve) => {
  let asked = false;
  const peer = tls.connect({ port: plainPort, host: '127.0.0.1', servername: 'elsewhere.test', checkServerIdentity: () => { asked = true; return options.answer; }, ...options });
  peer.on('secureConnect', () => { resolve(['connected', peer.authorized, asked]); peer.destroy(); }).on('error', (error) => resolve([/TRUST|LEAF|SELF|ISSUER/.test(error.code) ? 'not trusted' : error.code ?? error.message, asked]));
});
console.log(await own({ ca: cert }), await own({ ca: cert, answer: new Error('not mine') }), await own({ ca: other.cert }), await own({ ca: cert, checkServerIdentity: tls.checkServerIdentity }));
plain.close();
