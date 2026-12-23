import { createServer } from 'node:http';
createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain;charset=utf-8' });
  res.end('hello ' + req.url);
}).listen(8080, '127.0.0.1');
