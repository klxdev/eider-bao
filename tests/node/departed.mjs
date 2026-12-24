// A server learns that a client has left before there was an answer, and can stop.
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
const lines = [], say = (...words) => lines.push(words.join(' '));
const server = http.createServer((request, response) => {
  const seen = [];
  request.on('close', () => seen.push('request'));
  response.on('close', () => { seen.push('response'); setImmediate(() => { say(request.url, seen.sort().join(), response.writableFinished, request.socket.destroyed); if (request.url === '/late') response.end('too late'); }); });
  if (request.url === '/fast') response.end('here');
  if (request.url === '/slow') setTimeout(() => response.end('here at last'), 200);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const { port } = server.address();
const get = async (path) => (await fetch(`http://127.0.0.1:${port}${path}`)).text();
say(await get('/fast'), '|', await get('/slow'));
const leave = async (path) => {
  const socket = net.connect(port, '127.0.0.1');
  socket.write(`GET ${path} HTTP/1.1\r\nHost: x\r\n\r\n`);
  const [, response] = await once(server, 'request');
  await new Promise((resolve) => setTimeout(resolve, 80));
  socket.destroy();
  await once(response, 'close');
  await new Promise((resolve) => setTimeout(resolve, 20));
};
await leave('/never');
await leave('/late');
// Requests that nobody answers do not outlive closeAllConnections.
const waiting = fetch(`http://127.0.0.1:${port}/kept`).then(() => 'answered', () => 'cut off');
await once(server, 'request');
server.close(() => say('closed'));
const closing = once(server, 'close');
server.closeAllConnections();
say(await waiting);
await closing;
await new Promise((resolve) => setTimeout(resolve, 20));
console.log(lines.sort().join('\n'));
