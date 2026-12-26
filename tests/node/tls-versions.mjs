// node:tls with TLS 1.2 and 1.3: sessions used again, several certificates, keys known to both, and refusals.
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import https from 'node:https';
import tls from 'node:tls';

const at = mkdtempSync(`${tmpdir()}/bao-tls-`);
const make = (name, kind) => {
  execFileSync('openssl', ['req', '-x509', '-newkey', ...kind, '-nodes', '-days', '2', '-subj', `/CN=${name}`, '-addext', `subjectAltName=DNS:${name}`, '-keyout', `${at}/${name}.key`, '-out', `${at}/${name}.crt`], { stdio: 'ignore' });
  return { key: readFileSync(`${at}/${name}.key`), cert: readFileSync(`${at}/${name}.crt`) };
};
const ec = ['ec', '-pkeyopt', 'ec_paramgen_curve:P-256'];
const one = make('one.test', ec), two = make('two.test', ['rsa:2048']);
rmSync(at, { recursive: true });
const ca = [one.cert, two.cert];
const listen = async (server) => { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return server.address().port; };

const server = tls.createServer({ ...one, minVersion: 'TLSv1.2' }, (socket) => {
  socket.write(`${socket.getProtocol()} ${socket.servername} again: ${socket.isSessionReused()}`);
  socket.pipe(socket);
});
server.addContext('two.test', two);
server.on('tlsClientError', () => {});
const port = await listen(server);
const visit = (options) => new Promise((resolve) => {
  let session, text = '';
  const socket = tls.connect({ port, host: '127.0.0.1', servername: 'one.test', ca, ...options }, () => {
    text += `${socket.authorized} | `;
    socket.end(' and bytes');
  });
  socket.on('session', (one) => { session ??= one; });
  socket.setEncoding('utf8').on('data', (some) => { text += some; });
  socket.on('error', (error) => { text = /^ERR_SSL_/.test(error.code) ? 'refused' : error.code; });
  socket.on('close', () => { console.log(text); resolve(session); });
});
for (const maxVersion of ['TLSv1.2', 'TLSv1.3']) {
  // A session goes on for the same name only.
  const session = await new Promise((resolve) => {
    const socket = tls.connect({ port, host: '127.0.0.1', servername: 'one.test', ca, maxVersion });
    socket.once('session', (one) => { socket.destroy(); resolve(one); });
  });
  await visit({ maxVersion, session });
  await visit({ maxVersion, session, servername: 'two.test' });
}
await visit({ ca: undefined });
await visit({ ca: two.cert });
await visit({ servername: 'other.test' });
await visit({ minVersion: 'TLSv1.1', maxVersion: 'TLSv1.1' });
server.close();

// A key that both sides know, without certificates.
const psk = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
const known = tls.createServer({ ciphers: 'PSK+HIGH', pskCallback: (socket, identity) => (identity === 'me' ? psk : null) }, (socket) => socket.end('by a key'));
const refused = new Promise((resolve) => known.on('tlsClientError', (error) => resolve(/^ERR_SSL_/.test(error.code))));
const knownPort = await listen(known);
for (const identity of ['me', 'you']) {
  const socket = tls.connect({ port: knownPort, host: '127.0.0.1', ciphers: 'PSK+HIGH', checkServerIdentity() {}, pskCallback: () => ({ psk, identity }) });
  socket.on('data', (data) => console.log(String(data))).on('error', (error) => console.log('client:', /^(ECONNRESET|ERR_SSL_)/.test(error.code)));
  await new Promise((resolve) => socket.on('close', resolve));
}
console.log('server:', await refused);
known.close();

// The connections of an agent go on with the session of the one before.
const site = https.createServer({ ...one, maxVersion: 'TLSv1.2' }, (request, response) => response.end(String(request.socket.isSessionReused())));
const sitePort = await listen(site), agent = new https.Agent({ ca });
for (let i = 0; i < 2; i++) {
  await new Promise((resolve) => https.get({ port: sitePort, host: '127.0.0.1', servername: 'one.test', agent }, (response) => {
    response.on('data', (data) => console.log('used again:', String(data)));
    response.socket.on('close', resolve);
  }));
}
site.close();

// Bytes and the end that come together with the end of the handshake, while a listener writes.
const echo = tls.createServer({ ...one }, (socket) => { socket.write('first'); socket.pipe(socket); socket.on('error', (error) => console.log(error.code)); });
const echoPort = await listen(echo);
let whole = 0;
for (let i = 0; i < 200; i++) {
  let text = '';
  const socket = tls.connect({ port: echoPort, host: '127.0.0.1', servername: 'one.test', ca }, () => socket.end(', second'));
  socket.on('data', (data) => { text += data; });
  await once(socket, 'close');
  if (text === 'first, second') whole++;
}
console.log('whole:', whole);
echo.close();
