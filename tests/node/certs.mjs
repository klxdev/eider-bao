// Who a certificate is for: what the program is told of it, the default check, and its own.
import fs from 'node:fs';
import https from 'node:https';
import tls from 'node:tls';
const ca = fs.readFileSync('keys/tls-cert.pem', 'utf8'), key = fs.readFileSync('keys/tls.pem', 'utf8');
let served = 0;
const server = https.createServer({ cert: ca, key }, (request, response) => { served++; response.end('hi'); }).on('tlsClientError', () => {});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const to = { port: server.address().port, host: '127.0.0.1', servername: 'localhost', ca };
const attempt = (what, options) => new Promise((done) => {
  const socket = tls.connect({ ...to, ...options }, () => {
    const { subject, subjectaltname, fingerprint256 } = socket.getPeerCertificate();
    console.log(what, 'connected', socket.authorized, { ...subject }, subjectaltname, fingerprint256?.length);
    socket.destroy();
    done();
  });
  socket.on('error', (error) => { console.log(what, 'refused', error.code); done(); });
});
await attempt('the right name', {});
await attempt('the wrong name', { servername: 'evil.test' });
await attempt('its own check says no', { checkServerIdentity: () => Object.assign(new Error('not the pinned one'), { code: 'PINNED' }) });
await attempt('its own check says yes', { checkServerIdentity: (name, certificate) => { console.log(name, certificate.raw.length > 100); } });
const agent = new https.Agent({ keepAlive: true });
const get = (options) => new Promise((done) => https.get({ ...to, agent, ...options }, (r) => { r.resume(); done(r.statusCode); }).on('error', (error) => done(error.message)));
// A connection that is kept open does not serve a request with a stricter check.
console.log(await get({}), await get({ checkServerIdentity: () => new Error('pinned') }), served);
const names = [
  ['a.test', 'DNS:a.test'], ['b.test', 'DNS:a.test'], ['x.a.test', 'DNS:*.a.test'], ['x.y.a.test', 'DNS:*.a.test'], ['a.test', 'DNS:*.a.test'], ['b.test', 'DNS:*.test'], ['a.x.test', 'DNS:*.*.test'],
  ['A.TEST.', 'DNS:a.test'], ['a.test', 'DNS:"x, DNS:a.test"'], ['10.0.0.1', 'IP Address:10.0.0.1'], ['10.0.0.2', 'IP Address:10.0.0.1'], ['10.0.0.1', 'DNS:10.0.0.1'], ['::1', 'IP Address:0:0:0:0:0:0:0:1'], ['a.test', undefined],
];
for (const [name, subjectaltname] of names) console.log(name, subjectaltname, tls.checkServerIdentity(name, { subject: { CN: 'other.test' }, subjectaltname })?.code ?? 'fine');
console.log(tls.checkServerIdentity('a.test', { subject: { CN: 'a.test' } }) ?? 'fine', tls.checkServerIdentity('a.test', { subject: {} }).code);
agent.destroy();
server.closeAllConnections();
server.close();
