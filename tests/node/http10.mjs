// HTTP/1.0 clients do not know chunks: a body of unknown length ends with the connection.
import http from 'node:http';
import net from 'node:net';
const server = http.createServer((request, response) => {
  if (request.url === '/sized') response.setHeader('Content-Length', 12);
  response.write('hello ');
  setTimeout(() => response.end('world\n'), 10);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const ask = (head) => new Promise((resolve) => {
  let text = '';
  const client = net.connect(server.address().port, '127.0.0.1', () => client.write(head));
  client.on('data', (data) => { text += data; }).on('close', () => resolve(text));
});
for (const head of ['GET / HTTP/1.0\r\n\r\n', 'GET / HTTP/1.0\r\nConnection: Keep-Alive\r\n\r\n', 'GET /sized HTTP/1.0\r\n\r\n', 'GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n']) {
  const answer = await ask(head), at = answer.indexOf('\r\n\r\n');
  console.log(/transfer-encoding: chunked/i.test(answer.slice(0, at)), /connection: close/i.test(answer.slice(0, at)), JSON.stringify(answer.slice(at + 4)));
}
server.close();
