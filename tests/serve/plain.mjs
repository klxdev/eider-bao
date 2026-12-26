// The server for onecpu.mjs. Its port goes to standard output.
import { writeFileSync } from 'node:fs';
const file = process.argv[2];
writeFileSync(file, 'the text of a file\n'.repeat(5000));
const left = [];
const sleep = ms => new Promise(done => setTimeout(done, ms));
const server = Bao.serve({
  port: 0, hostname: '127.0.0.1', idleTimeout: 1, maxRequestBodySize: 100000,
  async fetch(request, server) {
    const url = new URL(request.url), path = url.pathname;
    if (path === '/see') return Response.json({ method: request.method, url: url.pathname + url.search, host: url.hostname, headers: [...request.headers].filter(([k]) => k !== 'host'), body: await request.text(), ip: server.requestIP?.(request)?.address });
    if (path === '/later') { await sleep(20); return new Response('later'); }
    if (path === '/throw') throw new Error('thrown on purpose');
    if (path === '/status') return new Response(Number(url.search.slice(1)) === 204 || Number(url.search.slice(1)) === 304 ? null : 'text', { status: Number(url.search.slice(1)), headers: { 'x-a': '1' } });
    if (path === '/headers') { const h = new Headers({ 'x-b': 'b', date: 'Thu, 01 Jan 1970 00:00:00 GMT' }); h.append('set-cookie', 'a=1'); h.append('set-cookie', 'b=2'); return new Response('h', { headers: h }); }
    if (path === '/length') return new Response('twelve bytes', { headers: { 'content-length': '3', connection: 'close' } });
    if (path === '/bytes') return new Response(new Uint8Array([0, 1, 2, 253, 254, 255]));
    if (path === '/file') return new Response(Bao.file(file));
    if (path === '/large') return new Response('0123456789'.repeat(800000));
    if (path === '/stream') return new Response(new ReadableStream({ async start(c) { for (const part of ['one ', 'two ', 'three']) { c.enqueue(new TextEncoder().encode(part)); await sleep(5); } c.close(); } }));
    if (path === '/leave') { request.signal.addEventListener('abort', () => left.push(url.search)); await sleep(400); return new Response('nobody reads this'); }
    if (path === '/left') return new Response(left.join());
    if (path === '/socket') return server.upgrade(request) ? undefined : new Response('no', { status: 400 });
    if (path === '/stop') { setTimeout(() => server.stop()); await sleep(100); return new Response('the last'); }
    return new Response('hello ' + path);
  },
  error(e) { return new Response('error: ' + e.message, { status: 500 }); },
  websocket: { message(socket, text) { socket.send('back: ' + text); } },
});
console.log(server.port);
