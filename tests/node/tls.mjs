// TLS and HTTPS, both ends, with a certificate for this test only.
import fs from 'node:fs';
import https from 'node:https';
import tls from 'node:tls';
import { once } from 'node:events';
const cert = fs.readFileSync('keys/tls-cert.pem', 'utf8'), key = fs.readFileSync('keys/tls.pem', 'utf8');
const server = https.createServer({ cert, key }, (request, response) => {
  let body = '';
  request.on('data', (chunk) => { body += chunk; });
  request.on('end', () => response.end(`${request.method} ${request.url} ${body} ${!!request.socket.encrypted}`));
});
server.listen(0);
await once(server, 'listening');
const { port } = server.address();
const ask = (options, body) => new Promise((resolve, reject) => {
  https.request({ port, host: 'localhost', ...options }, (response) => {
    let text = '';
    response.on('data', (chunk) => { text += chunk; });
    response.on('end', () => resolve([response.statusCode, text]));
  }).on('error', reject).end(body);
});
console.log(await ask({ ca: cert, path: '/a' }), await ask({ ca: cert, method: 'POST', path: '/b' }, 'body'));
console.log(await ask({ rejectUnauthorized: false }));
console.log(await ask({}).then(() => 'accepted', () => 'refused: nobody vouches for the certificate'));
server.close();
const echo = tls.createServer({ cert, key }, (socket) => { socket.on('error', () => {}); socket.on('data', (chunk) => socket.write(`echo ${chunk}`)); });
echo.listen(0);
await once(echo, 'listening');
const socket = tls.connect({ port: echo.address().port, host: 'localhost', ca: cert });
await once(socket, 'secureConnect');
socket.write('hi');
console.log(String((await once(socket, 'data'))[0]), socket.authorized, socket.encrypted);
socket.end();
await once(socket, 'close');
echo.close();
await once(echo, 'close');
console.log('closed');
