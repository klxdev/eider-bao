// node:http2: requests with bodies, push, trailers, files, resets, what a peer does wrong, and
// the requests and responses of node:http.
import http2 from 'node:http2';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const { constants } = http2, file = fileURLToPath(import.meta.url);
const sha = (data) => createHash('sha256').update(data).digest('hex').slice(0, 12);
const ask = async (client, headers, body) => {
  const request = client.request(headers), parts = [], seen = {};
  request.on('response', (all, flags) => { seen.status = all[':status']; seen.flags = flags; seen.headers = all; });
  request.on('trailers', (all) => { seen.trailers = { ...all }; });
  request.on('headers', (all) => { seen.early = all[':status']; });
  request.on('data', (part) => parts.push(part));
  if (body !== undefined) request.end(body);
  await once(request, 'close');
  return { ...seen, code: request.rstCode, body: Buffer.concat(parts) };
};
const start = async (server) => { server.listen(0); await once(server, 'listening'); return server.address().port; };

// Streams
{
  const server = http2.createServer(), failures = [];
  server.on('stream', (stream, headers, flags, raw) => {
    stream.on('error', (error) => failures.push(`server stream ${error.code} ${error.message}`));
    switch (headers[':path']) {
      case '/echo': stream.respond(); stream.pipe(stream); break;
      case '/headers': stream.respond({ ':status': 201, 'X-Raw': raw.join(), many: ['1', '2'], 'set-cookie': ['a=1', 'b=2'], [http2.sensitiveHeaders]: ['many'] }); stream.end(); break;
      case '/file': stream.respondWithFile(file, { 'content-type': 'text/plain' }, { offset: 3, length: 11 }); break;
      case '/nofile': stream.respondWithFile('/no/such/file', {}, { onError(error) { stream.respond({ ':status': 404 }); stream.end(error.code); } }); break;
      case '/early': stream.additionalHeaders({ ':status': 103, link: '</a>' }); stream.respond(); stream.end('late'); break;
      case '/trailers':
        stream.respond({}, { waitForTrailers: true });
        stream.on('wantTrailers', () => stream.sendTrailers({ sum: 'abc' }));
        stream.end('body');
        break;
      case '/push':
        stream.pushStream({ ':path': '/pushed' }, (error, pushed) => { pushed.respond({ ':status': 200 }); pushed.end('from a push'); });
        stream.respond();
        stream.end('page');
        break;
      case '/reset': stream.close(constants.NGHTTP2_ENHANCE_YOUR_CALM); break;
      case '/refuse': stream.respond({ ':status': 413 }); stream.end('too much'); break;
    }
  });
  const port = await start(server), client = http2.connect(`http://localhost:${port}`);
  const pushed = new Promise((resolve) => client.on('stream', async (stream, headers) => { let text = ''; for await (const part of stream) text += part; resolve(`${headers[':path']} ${text}`); }));
  const large = Buffer.alloc(1_000_003, 'abcdefg');
  const echo = await ask(client, { ':path': '/echo', ':method': 'POST' }, large);
  console.log(echo.status, echo.body.length, sha(echo.body) === sha(large));
  const together = await Promise.all(Array.from({ length: 150 }, (_, i) => ask(client, { ':path': '/echo', ':method': 'POST' }, `${i}`.repeat(1000))));
  console.log(together.every(({ body }, i) => String(body) === `${i}`.repeat(1000)));
  const { headers, status, flags } = await ask(client, { ':path': '/headers', 'X-One': 'é' });
  console.log(status, flags, headers['x-raw'].replace(port, 'PORT'), headers.many, headers['set-cookie'], headers[http2.sensitiveHeaders], typeof headers.date);
  console.log(String((await ask(client, { ':path': '/file' })).body));
  const { status: none, body } = await ask(client, { ':path': '/nofile' });
  console.log(none, String(body));
  const early = await ask(client, { ':path': '/early' });
  console.log(early.early, early.status, String(early.body));
  const trailing = await ask(client, { ':path': '/trailers' });
  console.log(String(trailing.body), trailing.trailers.sum);
  console.log(String((await ask(client, { ':path': '/push' })).body), await pushed);
  const request = client.request({ ':path': '/reset' });
  const [error] = await once(request, 'error');
  console.log(error.code, error.message, request.rstCode);
  const refused = await ask(client, { ':path': '/refuse', ':method': 'POST' }, large);
  console.log(refused.status, String(refused.body), refused.code);
  for (const wrong of [{ connection: 'close' }, { ':no': '1' }, { ':path': ['/a', '/b'] }, { 'a b': '1' }]) {
    try { client.request(wrong); } catch (error) { console.log(error.name, error.code, error.message); }
  }
  client.ping(Buffer.from('12345678'), (error, time, payload) => console.log('ping', error, time > 0, String(payload)));
  await new Promise((resolve) => client.settings({ initialWindowSize: 1000 }, resolve));
  console.log(client.localSettings.initialWindowSize, client.remoteSettings.maxFrameSize);
  console.log((await ask(client, { ':path': '/echo', ':method': 'POST' }, large)).body.length);
  const { socket } = client;
  try { socket.write('x'); } catch (error) { console.log(error.code); }
  client.close();
  await once(client, 'close');
  console.log(client.closed, client.destroyed);
  console.log((await once(client.request(), 'error'))[0].code);
  server.close();
  await once(server, 'close');
  console.log(failures);
}

// A peer that breaks the rules
{
  const server = http2.createServer(), port = await start(server);
  const frame = (type, flags, id, payload = Buffer.alloc(0)) => { const head = Buffer.alloc(9); head.writeUIntBE(payload.length, 0, 3); head[3] = type; head[4] = flags; head.writeUInt32BE(id, 5); return Buffer.concat([head, payload]); };
  const hello = Buffer.concat([Buffer.from('PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n'), frame(4, 0, 0)]);
  server.on('stream', (stream) => stream.on('error', () => {}));
  for (const [name, bytes] of [['no preface', Buffer.from('GET / HTTP/1.1\r\n\r\n')], ['data for no stream', Buffer.concat([hello, frame(0, 0, 1, Buffer.from('x'))])], ['an even stream', Buffer.concat([hello, frame(1, 5, 2, Buffer.from([0x82, 0x86, 0x84]))])], ['bad header block', Buffer.concat([hello, frame(1, 5, 1, Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]))])], ['settings of five bytes', Buffer.concat([hello, frame(4, 0, 0, Buffer.alloc(5))])]]) {
    const socket = net.connect(port, 'localhost').on('error', () => {}).resume(), closed = once(socket, 'close');
    socket.write(bytes);
    const [error] = await once(server, 'sessionError');
    console.log(name, error.code);
    await closed;
  }
  server.close();
  await once(server, 'close');
}

// The requests and responses of node:http
{
  const server = http2.createServer((request, response) => {
    if (request.url === '/late') return void setTimeout(() => response.end('later'), 10);
    response.setHeader('X-Method', request.method);
    response.setTrailer('x-end', 'yes');
    response.writeHead(202, { a: 'b' });
    request.pipe(response);
  });
  const port = await start(server), client = http2.connect(`http://localhost:${port}`);
  const answer = await ask(client, { ':path': '/', ':method': 'PUT' }, 'something');
  console.log(answer.status, answer.headers['x-method'], answer.headers.a, String(answer.body), answer.trailers['x-end']);
  console.log(String((await ask(client, { ':path': '/late' })).body));
  const stopped = new AbortController(), request = client.request({ ':path': '/late' }, { signal: stopped.signal });
  stopped.abort();
  console.log((await once(request, 'error'))[0].name);
  client.destroy(new Error('enough'));
  console.log((await once(client, 'error'))[0].message);
  server.close();
  await once(server, 'close');
}

// Settings as bytes
console.log(http2.getPackedSettings({ enablePush: false, maxFrameSize: 20000 }).toString('hex'), http2.getUnpackedSettings(Buffer.from('000500004e20', 'hex')));
try { http2.getPackedSettings({ maxFrameSize: 1 }); } catch (error) { console.log(error.code, error.message); }
