// A socket that nobody reads still notices that the other side has ended.
import net from 'node:net';
import tls from 'node:tls';
import fs from 'node:fs';
import { once } from 'node:events';
const cert = fs.readFileSync('keys/tls-cert.pem'), key = fs.readFileSync('keys/tls.pem');
const run = async (name, server, connect) => {
  const seen = [];
  server.on(name.startsWith('tls') ? 'secureConnection' : 'connection', (peer) => peer.on('end', () => seen.push('end')).on('close', () => seen.push('closed')));
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const client = connect(server.address().port);
  await once(client, 'close');
  server.close();
  await once(server, 'close');
  console.log(name, seen.join());
};
const ending = (client, event) => client.on(event, () => client.end());
await run('net', net.createServer(), (port) => ending(net.connect(port, '127.0.0.1'), 'connect'));
await run('tls', tls.createServer({ cert, key }), (port) => ending(tls.connect({ port, host: '127.0.0.1', servername: 'localhost', ca: cert }), 'secureConnect'));
// The client side: a server that says nothing and leaves.
const quiet = net.createServer((peer) => peer.end());
await once(quiet.listen(0, '127.0.0.1'), 'listening');
const client = net.connect(quiet.address().port, '127.0.0.1');
await once(client, 'close');
console.log('client', client.readableEnded);
quiet.close();
// Data that nobody reads keeps the socket open.
const kept = net.createServer((peer) => peer.end('data'));
await once(kept.listen(0, '127.0.0.1'), 'listening');
const full = net.connect(kept.address().port, '127.0.0.1').on('end', () => console.log('too early'));
for (let i = 0; i < 1000 && !full.readableLength; i++) await new Promise((resolve) => setTimeout(resolve, 5));
await new Promise((resolve) => setTimeout(resolve, 50));
console.log('kept', full.destroyed, String(full.read()));
kept.close();
full.destroy();
