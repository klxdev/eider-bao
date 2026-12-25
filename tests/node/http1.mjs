// node:http on the wire: what goes out, and what a server says to clients that break the rules.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
const start = async (server) => { await once(server.listen(0, '127.0.0.1'), 'listening'); return server.address().port; };
// Sends pieces as they are; answers all that comes back, without what changes.
const raw = (port, ...pieces) => new Promise((resolve) => {
  let text = '';
  const socket = net.connect(port, '127.0.0.1', async () => { for (const piece of pieces) { socket.write(piece); await new Promise((r) => setTimeout(r, 20)); } });
  socket.setEncoding('latin1').on('data', (data) => { text += data; }).on('error', () => {}).on('close', () => resolve(text.replace(/Date: .*\r\n/g, '')));
});
const ask = (line, ...lines) => `${[line, 'Host: x', ...lines].join('\r\n')}\r\n\r\n`;
const show = (name, text) => console.log(name, JSON.stringify(text));

{
  const server = http.createServer((request, response) => {
    if (request.url === '/chunks') { response.write('one '); response.write('two '); setTimeout(() => { response.write('later'); response.end(); }, 10); return; }
    if (request.url === '/known') return void response.end('body');
    if (request.url === '/cork') { response.cork(); response.write('é'); response.write(Buffer.from('b')); setTimeout(() => { response.uncork(); response.end(); }, 10); return; }
    if (request.url === '/hints') { response.writeEarlyHints({ link: '</a.css>; rel=preload' }); response.end(); return; }
    let body = '';
    request.setEncoding('utf8').on('data', (data) => { body += data; }).on('end', () => response.end(`${request.method} ${body}`));
  });
  const port = await start(server), close = 'Connection: close';
  for (const url of ['/chunks', '/known', '/cork', '/hints']) show(url, await raw(port, ask(`GET ${url} HTTP/1.1`, close)));
  show('old', await raw(port, 'GET /chunks HTTP/1.0\r\n\r\n'));
  show('head', await raw(port, ask('HEAD /known HTTP/1.1', close)));
  show('in order', await raw(port, ask('GET /chunks HTTP/1.1') + ask('GET /known HTTP/1.1', close)));
  show('pieces', await raw(port, 'POST / HT', 'TP/1.1\r\nHost: x\r', '\nConnection: close\r\nTransfer-Encoding: chunked\r\n\r\n3', '\r\nabc\r\n2;x=y\r\nde\r', '\n0\r\n\r', '\n'));
  // Whoever reads the same bytes in two ways lets others smuggle requests.
  const bad = {
    'length twice': ask('POST / HTTP/1.1', 'Content-Length: 1', 'Content-Length: 2'), 'length and chunks': ask('POST / HTTP/1.1', 'Content-Length: 1', 'Transfer-Encoding: chunked'),
    'chunks first': ask('POST / HTTP/1.1', 'Transfer-Encoding: chunked, gzip'), 'length +1': ask('POST / HTTP/1.1', 'Content-Length: +1'), 'space before colon': ask('GET / HTTP/1.1', 'A : b'),
    'line feed only': 'GET / HTTP/1.1\nHost: x\n\n', 'control character': ask('GET / HTTP/1.1', 'A: \x01'), 'folded line': ask('GET / HTTP/1.1', 'A: b', ' c'), 'no host': 'GET / HTTP/1.1\r\n\r\n',
    'chunk size': `${ask('POST / HTTP/1.1', 'Transfer-Encoding: chunked')}0x1\r\na\r\n0\r\n\r\n`, 'too long': ask('GET / HTTP/1.1', `A: ${'a'.repeat(17000)}`), method: 'NOPE / HTTP/1.1\r\n\r\n',
  };
  for (const [name, text] of Object.entries(bad)) show(name, (await raw(port, text)).split('\r\n')[0]);
  let told = 0;
  server.on('clientError', (error, socket) => { told++; console.log(error.code, error.bytesParsed, String(error.rawPacket)); socket.end('HTTP/1.1 400 No\r\n\r\n'); });
  show('told', await raw(port, 'Oops\r\n'));
  console.log(told);
  server.close();
}
{
  // Another protocol after a body, read or not.
  const server = http.createServer().on('upgrade', (request, socket, head) => {
    socket.write('HTTP/1.1 101 Switching Protocols\r\n\r\n');
    let text = '', body = '';
    if (request.url === '/read') request.on('data', (data) => { body += data; });
    socket.on('data', (data) => { text += data; if (text.endsWith('!')) socket.end(`${head.length} ${body.length} ${text}`); });
  });
  const port = await start(server), upgrade = (url) => ask(`POST ${url} HTTP/1.1`, 'Connection: upgrade', 'Upgrade: own', 'Transfer-Encoding: chunked');
  for (const url of ['/read', '/unread']) show(url, await raw(port, upgrade(url), '5\r\nhello\r\n'.repeat(30000), '0\r\n\r\nfirst ', 'last!'));
  server.close();
}
{
  // Whoever is told to wait hears when to go on; and a connection serves one request after another.
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 }), ports = new Set();
  const server = http.createServer((request, response) => { ports.add(request.socket.remotePort); let size = 0; request.on('data', (data) => { size += data.length; }).on('end', () => response.end(String(size))); });
  const port = await start(server);
  for (let i = 0; i < 3; i++) {
    const request = http.request({ port, host: '127.0.0.1', method: 'POST', agent });
    console.log(request.write(Buffer.alloc(300000)), request.writableNeedDrain);
    await once(request, 'drain');
    request.end('é');
    const [response] = await once(request, 'response');
    console.log(response.statusCode, (await response.toArray()).join(''));
    if (!request.closed) await once(request, 'close');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  console.log(ports.size);
  agent.destroy();
  server.close();
}
{
  // TLS on a Unix socket is TLS.
  const socketPath = path.join(os.tmpdir(), `bao-http1-${process.pid}.sock`), cert = fs.readFileSync('keys/tls-cert.pem'), key = fs.readFileSync('keys/tls.pem');
  const server = https.createServer({ cert, key }, (request, response) => response.end(`${request.socket.encrypted} ${request.url}`));
  await once(server.listen(socketPath), 'listening');
  const [response] = await once(https.get({ socketPath, path: '/tls', servername: 'localhost', ca: cert, agent: false }), 'response');
  console.log((await response.toArray()).join(''), response.socket.authorized);
  const [error] = await once(https.get({ socketPath, servername: 'localhost', agent: false }), 'error');
  console.log(/CERT|SIGNATURE/.test(error.code));
  server.close();
}
