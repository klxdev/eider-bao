// Servers that ask clients for a certificate: who gets in, and what the server is told.
import fs from 'node:fs';
import https from 'node:https';
import tls from 'node:tls';
const read = (name) => fs.readFileSync(`keys/${name}.pem`, 'utf8');
const cert = read('tls-cert'), key = read('tls'), ca = cert;
const known = { cert, key }, stranger = { cert: read('stranger-cert'), key: read('stranger') };
const listen = (server) => new Promise((resolve) => server.on('tlsClientError', () => {}).listen(0, '127.0.0.1', () => resolve(server.address().port)));
const talk = (port, options) => new Promise((done) => {
  let got = '';
  const socket = tls.connect({ port, host: '127.0.0.1', servername: 'localhost', ca, ...options });
  socket.on('data', (data) => { got += data; }).on('error', () => {}).on('close', () => done(got || 'refused'));
});
const get = (port, options) => new Promise((done) => {
  https.get({ port, host: '127.0.0.1', servername: 'localhost', ca, agent: false, ...options }, async (response) => {
    let body = '';
    for await (const chunk of response) body += chunk;
    done(body);
  }).on('error', () => done('refused'));
});
const said = (socket) => `${socket.authorized} ${socket.getPeerCertificate().subject?.CN}`;
for (const rejectUnauthorized of [undefined, false]) {
  const options = { cert, key, ca, requestCert: true, rejectUnauthorized };
  const plain = tls.createServer(options, (socket) => socket.end(said(socket)));
  const web = https.createServer(options, (request, response) => response.end(said(request.socket)));
  const a = await listen(plain), b = await listen(web);
  console.log('rejectUnauthorized', rejectUnauthorized);
  console.log('  tls   nobody:', await talk(a, {}), '| known:', await talk(a, known));
  console.log('  https nobody:', await get(b, {}), '| known:', await get(b, known), '| by a context:', await get(b, { ca: undefined, secureContext: tls.createSecureContext({ ca, ...known }) }));
  if (rejectUnauthorized === undefined) console.log('  a stranger:', await talk(a, stranger), await get(b, stranger));
  // A header cannot stand in for a certificate.
  if (rejectUnauthorized === false) console.log('  a header:', await get(b, { headers: { tls_client_cert: 'x', 'x-end': 'a\x01b'.replace('\x01', ' ') } }));
  plain.close();
  web.closeAllConnections();
  web.close();
}
