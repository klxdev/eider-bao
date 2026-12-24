import net from 'node:net';
const log: string[] = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const server = Bao.serve({ port: 0, async fetch(request) {
  const { pathname } = new URL(request.url);
  if (pathname === '/signal') { await new Promise((r) => request.signal.addEventListener('abort', r)); log.push(`signal ${request.signal.reason.name}`); return new Response('late'); }
  if (pathname === '/stream') { await wait(300); log.push(`aborted ${request.signal.aborted}`); return new Response(new ReadableStream({ cancel() { log.push('stream cancelled'); } })); }
  if (pathname === '/during') { request.signal.addEventListener('abort', () => log.push('aborted while streaming')); return new Response(new ReadableStream({ start(c) { c.enqueue('begun'); }, cancel() { log.push('cancelled'); } })); }
  if (pathname === '/whole') { request.signal.addEventListener('abort', () => log.push('WRONG')); return new Response(new ReadableStream({ async start(c) { c.enqueue('a'); await wait(20); c.enqueue('b'); c.close(); } })); }
  await wait(100);
  return new Response('slow');
} });
const leave = async (path: string) => { const s = net.connect(server.port, '127.0.0.1'); s.write(`GET ${path} HTTP/1.1\r\nHost: x\r\n\r\n`); await wait(120); s.destroy(); await wait(350); };
for (const path of ['/signal', '/stream', '/during']) await leave(path);
log.push(await (await fetch(new URL('/whole', server.url))).text(), await (await fetch(new URL('/slow', server.url))).text());
await server.stop();
console.log(log.join('\n'));
