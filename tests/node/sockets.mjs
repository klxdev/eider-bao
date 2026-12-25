// What node:net's sockets do beyond sending bytes: addresses, a socket used twice, resets, names
// looked up by the program, buffers of its own, and servers that turn connections away.
import net from 'node:net';
import { once } from 'node:events';
const listening = async (server, ...args) => { server.listen(...args); await once(server, 'listening'); return server.address().port; };

let heard;
const reset = new Promise((resolve) => { heard = resolve; });
const echo = net.createServer((socket) => socket.on('error', (error) => heard(error.code)).pipe(socket));
const port = await listening(echo, 0, '127.0.0.1');

const again = new net.Socket();
for (const word of ['once', 'twice']) {
  again.connect(port, '127.0.0.1');
  await once(again, 'connect');
  console.log(again.address().port === again.localPort, again.localAddress, again.remoteAddress, again.remotePort === port);
  again.end(word);
  console.log(String((await once(again, 'data'))[0]), again.bytesWritten);
  await once(again, 'close');
}

const lookup = (host, options, callback) => { console.log('asked for', host, options.all); callback(null, [{ address: '::1', family: 6 }, { address: '127.0.0.1', family: 4 }]); };
const named = net.connect({ host: 'some.example', port, lookup });
await once(named, 'connect');
console.log(named.autoSelectFamilyAttemptedAddresses.map((one) => one.replace(port, 'port')), named.remoteAddress);
named.setNoDelay(true).setKeepAlive(true, 1000).setTypeOfService(16);
named.resetAndDestroy();
console.log('the server hears', await reset);

const near = net.connect({ host: '127.0.0.1', port, localAddress: '127.0.0.2' });
await once(near, 'connect');
console.log('from', near.localAddress);
near.destroy();

const pieces = [], buffer = Buffer.alloc(4);
const own = net.connect({ host: '127.0.0.1', port, onread: { buffer, callback: (size, from) => { pieces.push(from.toString('latin1', 0, size)); } } });
own.end('0123456789');
await once(own, 'close');
console.log(pieces.join('|'));

const blockList = new net.BlockList();
blockList.addSubnet('127.0.0.0', 8);
console.log((await once(net.connect({ host: '127.0.0.1', port, blockList }), 'error'))[0].code);
const closed = net.createServer({ blockList }, () => console.log('never'));
const refused = net.connect(await listening(closed, 0, '127.0.0.1'), '127.0.0.1');
await once(refused.resume(), 'close');
closed.close();

const full = net.createServer(() => {});
full.maxConnections = 0;
full.on('drop', ({ remoteAddress, localPort }) => console.log('dropped', remoteAddress, localPort === full.address().port));
await once(net.connect(await listening(full, 0, '127.0.0.1'), '127.0.0.1').resume(), 'close');
full.close();
echo.close();

// It never answers, and the program does not wait for it.
const lost = net.connect(80, '10.255.255.1').on('error', () => {});
setTimeout(() => lost.destroy(), 20);
for (const wrong of [() => net.connect(65536), () => net.connect({}), () => net.createServer().listen({ port: -1 }), () => net.connect({ port: 1, localAddress: 'here' })]) try { wrong(); } catch (error) { console.log(error.code); }
