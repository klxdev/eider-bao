// More of node:tls: what it refuses, what a server's socket can do, and connections that end early.
import fs from 'node:fs';
import net from 'node:net';
import tls from 'node:tls';
import { once } from 'node:events';
const cert = fs.readFileSync('keys/tls-cert.pem', 'utf8'), key = fs.readFileSync('keys/tls.pem', 'utf8');
const say = (run) => { try { console.log(run()); } catch (error) { console.log(error.name, error.code, error.message); } };

for (const options of [{ ciphers: 'no-such-cipher' }, { ciphers: 'TLS_UNKNOWN' }, { secureProtocol: 'blargh' }, { secureProtocol: 'SSLv3_method' }, { secureProtocol: 'TLS_method', minVersion: 'TLSv1.2' }, { clientCertEngine: 1 }, { sigalgs: '' }, { sessionTimeout: -1 }, { certificateCompression: ['gzip'] }]) say(() => typeof tls.createSecureContext(options));
for (const protocols of [[''], ['x'.repeat(256)], Buffer.from([0]), Buffer.from([4, 97]), ['h2', 'x']]) say(() => { const out = {}; tls.convertALPNProtocols(protocols, out); return out.ALPNProtocols.toString('hex'); });
say(() => tls.connect({ port: 1, servername: '127.0.0.1' }));
say(() => tls.connect({ port: 1, checkServerIdentity: null }));
try { new tls.TLSSocket({}); } catch (error) { console.log(error.name); }
for (const [name, subjectaltname] of [['a.com', 'DNS:*.com'], ['b.a.com', 'DNS:*.a.com'], ['a b', 'DNS:a b'], ['1.2.3.4', 'IP Address:1.2.3.4'], ['0x7f.1', 'DNS:0x7f.1']]) console.log(name, tls.checkServerIdentity(name, { subject: {}, subjectaltname })?.reason);

const server = tls.createServer({ key, cert }, (socket) => {
  console.log(socket instanceof tls.TLSSocket, socket.server === server, socket.encrypted, socket.authorized, socket.authorizationError, socket.servername, socket.getProtocol(), socket.getX509Certificate().subject, socket.getPeerCertificate());
  say(() => socket.setMaxSendFragment('x'));
  say(() => socket.exportKeyingMaterial(0, 'label'));
  say(() => socket.setServername('x'));
  socket.on('error', () => {});
  socket.end('hello');
});
await once(server.listen(0), 'listening');
const { port } = server.address();
const client = tls.connect({ port, servername: 'Localhost', rejectUnauthorized: false });
client.setEncoding('utf8');
console.log(await once(client, 'data'), client.ssl.verifyError() !== null);
await once(client, 'close');

// One that is over before it begins makes no connection.
const early = tls.connect({ port, rejectUnauthorized: false, signal: AbortSignal.abort() });
console.log(await once(early, 'close').catch(({ name }) => name));
const late = new AbortController(), given = tls.connect({ port, rejectUnauthorized: false, signal: late.signal });
setImmediate(() => late.abort());
console.log(await once(given, 'close').catch(({ name }) => name));
server.close();
await once(server, 'close');

// The other end goes away, or speaks something else.
for (const [what, answer] of [['nothing', (socket) => socket.end()], ['junk', (socket) => socket.end('I do not speak TLS, sorry')]]) {
  const other = net.createServer((socket) => { socket.on('error', () => {}); socket.once('data', () => answer(socket)); });
  await once(other.listen(0), 'listening');
  const [error] = await once(tls.connect({ port: other.address().port, host: '127.0.0.1' }), 'error');
  console.log(what, error.code, error.code === 'ECONNRESET' && error.message, error.host);
  other.close();
}
const strict = tls.createServer({ key, cert }).listen(0);
await once(strict, 'listening');
strict.on('connection', () => strict.close());
net.connect(strict.address().port).on('error', () => {}).end('*'.repeat(100));
const [error, socket] = await once(strict, 'tlsClientError');
console.log(error.code, socket instanceof tls.TLSSocket);
