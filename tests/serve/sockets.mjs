// WebSockets, streamed answers, TLS and Unix sockets of Bao.serve.
import { readFileSync, existsSync } from 'node:fs';
import { request } from 'node:http';
const cert = readFileSync(new URL('../node/keys/tls-cert.pem', import.meta.url), 'utf8'), key = readFileSync(new URL('../node/keys/tls.pem', import.meta.url), 'utf8');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), next = (target, name) => new Promise((resolve) => target.addEventListener(name, resolve, { once: true }));
let cancelled;
const server = Bao.serve({
  port: 0,
  async fetch(request, server) {
    const { pathname } = new URL(request.url);
    if (pathname === '/ws') return server.upgrade(request, { data: { name: new URL(request.url).searchParams.get('name') } }) ? undefined : new Response('not a WebSocket', { status: 400 });
    if (pathname === '/ip') return Response.json(server.requestIP(request).address);
    if (pathname === '/stream') {
      return new Response(new ReadableStream({
        async start(c) { for (let i = 0; i < 3; i++) { c.enqueue(new TextEncoder().encode(`piece ${i}\n`)); await wait(5); } c.close(); },
      }));
    }
    if (pathname === '/forever') return new Response(new ReadableStream({ async pull(c) { await wait(1); c.enqueue(new Uint8Array(1000)); }, cancel() { cancelled?.(); } }));
    if (pathname === '/broken') return new Response(new ReadableStream({ async start(c) { c.enqueue(new Uint8Array(10)); await wait(20); c.error(new Error('broken')); } }));
    return new Response('?', { status: 404 });
  },
  websocket: {
    open(ws) { ws.subscribe('room'); server.publish('room', `${ws.data.name} joined`); },
    message(ws, message) {
      if (message === 'close') return ws.close(4001, 'as asked');
      if (typeof message === 'string') ws.publish('room', `${ws.data.name}: ${message}`);
      else ws.send(message);
    },
    close(ws, code, reason) { console.log('closed', ws.data.name, code, reason, server.subscriberCount('room')); },
  },
});
const base = `http://127.0.0.1:${server.port}`, ws = (name) => { const s = new WebSocket(`ws://127.0.0.1:${server.port}/ws?name=${name}`); s.binaryType = 'arraybuffer'; s.log = []; s.onmessage = (e) => s.log.push(typeof e.data === 'string' ? e.data : e.data.byteLength); return s; };
console.log(await (await fetch(`${base}/ip`)).json(), (await fetch(`${base}/ws`)).status);
const streamed = await fetch(`${base}/stream`);
let pieces = 0;
for await (const chunk of streamed.body) pieces += chunk.length;
console.log(pieces, streamed.headers.get('content-length'));
const stop = new AbortController(), endless = await fetch(`${base}/forever`, { signal: stop.signal });
await endless.body.getReader().read();
const over = new Promise((resolve) => { cancelled = resolve; });
stop.abort();
await over;
console.log('the stream was cancelled', await fetch(`${base}/broken`).then((r) => r.bytes()).then(() => 'whole', () => 'cut short'));

const until = async (ready) => { for (let i = 0; i < 1000 && !ready(); i++) await wait(5); };
const ann = ws('ann');
await next(ann, 'open');
await wait(20);
const bob = ws('bob');
await next(bob, 'open');
await wait(20);
ann.send('hello');
await until(() => bob.log.includes('ann: hello')); // the two connections have no order between them
bob.send(new Uint8Array(70000));
bob.send('x'.repeat(100000));
await until(() => ann.log.length >= 3 && bob.log.length >= 3);
console.log(ann.log.map((m) => String(m).slice(0, 20)), bob.log);
const gone = next(ann, 'close');
ann.send('close');
const { code, reason, wasClean } = await gone;
await wait(20); // the server hears of it at about the same time
console.log(code, reason, wasClean);
bob.close(1000, 'bye');
await next(bob, 'close');
await wait(20);
await server.stop(true);

const secure = Bao.serve({ port: 0, tls: { cert, key }, fetch: (request) => new Response(new URL(request.url).protocol) });
console.log(await (await fetch(`https://localhost:${secure.port}/`, { tls: { ca: cert } })).text(), await fetch(`https://localhost:${secure.port}/`).then(() => 'accepted', () => 'refused'));
await secure.stop(true);
const path = `/tmp/bao-test-${process.pid}.sock`, local = Bao.serve({ unix: path, fetch: (request) => new Response(`local ${new URL(request.url).pathname}`) });
console.log(await new Promise((resolve) => request({ socketPath: path, path: '/x' }, (response) => response.on('data', (chunk) => resolve(String(chunk)))).end()));
await local.stop(true);
console.log('stopped', existsSync(path));
