// A client that is destroyed in the middle of a download: the sender must hear of it.
import net from 'node:net';
const piece = Buffer.alloc(2e6, 'a');
let left = 60, failed = 0;
const server = net.createServer((socket) => {
  socket.on('error', () => { failed++; }).on('close', () => { if (--left === 0) { console.log('all closed, with an error:', failed); server.close(); } });
  for (let i = 0; i < 10; i++) socket.write(piece);
  socket.end();
}).listen(0, '127.0.0.1', () => {
  for (let i = 0; i < 60; i++) {
    const client = net.connect(server.address().port, '127.0.0.1');
    client.on('data', () => queueMicrotask(() => client.destroy())); // when more has just been asked for
  }
});
setTimeout(() => { console.log('still open:', left); process.exit(1); }, 15000).unref();
