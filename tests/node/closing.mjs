// A server that is closed while clients connect: whoever had connected is served, everything
// ends, and the program does too. Also classes called without `new`, and relative socket paths.
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
let served = 0, ended = 0;
for (let round = 0; round < 40; round++) {
  const server = net.createServer((socket) => { served++; socket.on('error', () => {}).on('close', () => { ended++; }); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  await new Promise((resolve) => {
    const client = net.connect(server.address().port, '127.0.0.1', () => { client.destroy(); server.close(resolve); });
  });
}
await new Promise((resolve) => setTimeout(resolve, 20));
console.log(served, ended);
const again = net.createServer((socket) => socket.end('second'));
await new Promise((resolve) => again.listen(0, resolve));
await new Promise((resolve) => again.close(resolve));
await new Promise((resolve) => again.listen(0, resolve));
console.log(await new Promise((resolve) => net.connect(again.address().port).on('data', (data) => resolve(String(data)))));
await new Promise((resolve) => again.close(resolve));

const directory = fs.mkdtempSync('/tmp/bao-closing-');
process.chdir(directory);
const server = http.Server((request, response) => response.end('over a socket'));
await new Promise((resolve) => server.listen('./here.sock', resolve));
console.log(server.address(), server instanceof http.Server, server.constructor === http.Server, net.Socket() instanceof net.Socket);
const agent = http.Agent();
console.log(await new Promise((resolve) => http.get({ socketPath: 'here.sock', agent }, (response) => response.on('data', (data) => resolve(String(data))))));
await new Promise((resolve) => server.close(resolve));
console.log(fs.existsSync('here.sock'));
fs.rmSync(directory, { recursive: true });
