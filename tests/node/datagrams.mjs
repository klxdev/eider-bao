// node:dgram: messages between two sockets, connected ones, options and errors.
import dgram from 'node:dgram';
import { once } from 'node:events';
import { networkInterfaces } from 'node:os';

for (const [type, host] of [['udp4', '127.0.0.1'], ['udp6', '::1']]) {
  const server = dgram.createSocket(type), client = dgram.createSocket(type);
  server.bind(0, host);
  await once(server, 'listening');
  const { address, family, port } = server.address();
  console.log(address, family, port > 0);
  server.on('message', (message, from) => server.send(`${message}!`, from.port, from.address));
  client.send(['two ', 'parts'], port, host, (error, size) => console.log('sent', error, size));
  const [answer, from] = await once(client, 'message');
  console.log(String(answer), from.address, from.port === port, from.size);
  client.connect(port, host);
  await once(client, 'connect');
  client.send(new Uint8Array([104, 105]));
  console.log(String((await once(client, 'message'))[0]), client.remoteAddress().port === port);
  try { client.send('x', port, host); } catch (error) { console.log(error.code); }
  client.setTTL(3);
  client.setBroadcast(true);
  client.close();
  server.close();
  await once(server, 'close');
  try { server.address(); } catch (error) { console.log(error.code); }
}
const first = dgram.createSocket('udp4').bind(0, '127.0.0.1');
await once(first, 'listening');
const second = dgram.createSocket('udp4').bind(first.address().port, '127.0.0.1');
console.log((await once(second, 'error').catch((error) => [error]))[0].code);
first.close();
second.close();
console.log(networkInterfaces().lo?.some((one) => one.address === '127.0.0.1' && one.internal && one.cidr === '127.0.0.1/8'));
