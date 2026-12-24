const http = require('http');
const server = http.createServer((req, res) => {
  if (req.url === '/echo') { res.setHeader('X-Method', req.method); let n = 0; req.on('data', (d) => { n += d.length; }); req.on('end', () => res.end(`got ${n}`)); return; }
  if (req.url === '/stream') { res.writeHead(200, { 'Content-Type': 'text/plain', 'Set-Cookie': ['a=1', 'b=2'] }); let i = 0; const t = setInterval(() => { res.write(`part ${i} `); if (++i === 3) { clearInterval(t); res.end('end'); } }, 5); return; }
  if (req.url === '/drop') { res.write('some'); setTimeout(() => res.destroy(), 20); return; }
  if (req.url === '/204') { res.statusCode = 204; return res.end(); }
  if (req.url === '/twice') { res.end('x'); try { res.setHeader('a', 'b'); } catch (e) { console.log(e.code, res.headersSent); } return; }
  res.statusCode = 404; res.end('nothing');
});
server.on('upgrade', (req, socket, head) => {
  if (req.url === '/no') { socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n'); return; }
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: echo\r\nConnection: Upgrade\r\n\r\n'); socket.on('data', (d) => { socket.write(`<${d}>`); if (d == 'quit') socket.end(); });
});
const ask = (options, body) => new Promise((resolve) => {
  const req = http.request({ port: server.address().port, host: '127.0.0.1', ...options }, (res) => { let text = ''; res.setEncoding('utf8'); res.on('data', (d) => { text += d; }); res.on('error', (e) => resolve([res.statusCode, text, 'error ' + e.code])); res.on('end', () => resolve([res.statusCode, text, res.headers['set-cookie'], res.headers['x-method'], res.complete])); });
  req.on('error', (e) => resolve(['error', e.code, e.message]));
  if (Array.isArray(body)) { for (const b of body) req.write(b); req.end(); } else req.end(body);
});
server.listen(0, async () => {
  console.log(await ask({ path: '/echo', method: 'POST' }, 'hello'));
  console.log(await ask({ path: '/echo', method: 'PUT' }, ['a'.repeat(100000), 'b'.repeat(200000)]));
  for (const path of ['/stream', '/drop', '/204', '/twice', '/none']) console.log(path, await ask({ path }));
  console.log(await ask({ path: '/echo', method: 'HEAD' }));
  console.log(await ask({ port: 1 }));
  const up = http.request({ port: server.address().port, path: '/up', headers: { Connection: 'Upgrade', Upgrade: 'echo' } });
  up.on('upgrade', (res, socket) => { console.log('upgraded', res.statusCode); socket.setEncoding('utf8'); socket.on('data', (d) => { console.log(d); if (d === '<hi>') socket.write('quit'); }); socket.on('end', () => { console.log('socket end'); socket.end();
    http.get({ port: server.address().port, path: '/no', headers: { Connection: 'Upgrade', Upgrade: 'echo' } }, (res) => { console.log('refused', res.statusCode); res.resume(); server.close(() => console.log('closed')); }); }); socket.write('hi'); });
  up.end();
});
