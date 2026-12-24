// How long a server keeps a connection that nobody uses, and what it tells the client of that.
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
const run = async (ms, head = '') => {
  const server = http.createServer((request, response) => response.end('x')).listen(0, '127.0.0.1');
  if (ms !== undefined) server.keepAliveTimeout = ms; // after listen, as many programs do
  await once(server, 'listening');
  const socket = net.connect(server.address().port, '127.0.0.1');
  socket.write(`GET / HTTP/1.1\r\nHost: x\r\n${head}\r\n`);
  const answer = String((await once(socket, 'data'))[0]), start = performance.now();
  const kept = await Promise.race([once(socket, 'close').then(() => performance.now() - start), new Promise((resolve) => setTimeout(resolve, 3500, 'longer'))]);
  const line = [ms, /keep-alive: .*/i.exec(answer)?.[0], kept === 'longer' ? kept : kept < 500 ? 'closed at once' : kept < 3400 && kept > 900 ? 'closed after a while' : kept].join(' ');
  socket.destroy();
  server.close();
  return line;
};
console.log((await Promise.all([run(), run(1000), run(65000), run(1000, 'Connection: close\r\n')])).join('\n'));
