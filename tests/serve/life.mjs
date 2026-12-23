// Bao.serve from start to stop, with fetch as the client.
const echo = Bao.serve({ port: 0, async fetch(req, server) {
  const url = new URL(req.url);
  if (url.pathname === '/headers') return new Response(null, { status: 204, headers: [['x-a', '1'], ['set-cookie', 'a=1'], ['set-cookie', 'b=2'], ['x-latin', 'é']] });
  if (url.pathname === '/away') return Response.redirect(new URL('/there?x=1', url), Number(url.searchParams.get('status')));
  if (url.pathname === '/loop') return Response.redirect(url);
  if (url.pathname === '/stream') return new Response(new ReadableStream({ async pull(c) { await null; c.enqueue(new TextEncoder().encode('part ')); if (++parts === 3) c.close(); } }));
  if (url.pathname === '/slow') { await new Promise((r) => setTimeout(r, 100)); return new Response('slow but done'); }
  if (url.pathname === '/throw') throw new Error('expected');
  const body = new Uint8Array(await req.arrayBuffer());
  return Response.json({ method: req.method, port: +url.port === server.port, path: url.pathname + url.search, type: req.headers.get('content-type'), x: req.headers.get('x-y'), length: body.length, sum: body.reduce((a, b) => a + b, 0) });
}, error: (e) => new Response(`error: ${e.message}`, { status: 500 }) });
let parts = 0;
const base = echo.url.href;
console.log(echo.port > 0, echo.hostname, base === `http://127.0.0.1:${echo.port}/`);
const get = async (path, init) => { const r = await fetch(base + path, init); return `${r.status} ${r.redirected} ${r.url.replace(base, '/')} ${await r.text()}`; };
console.log(await get('a?b=%20#c', { headers: { 'X-Y': 'é' } }));
for (const body of ['text é', new Uint8Array([0, 1, 255]), new URLSearchParams({ a: 'b' }), new Blob(['x'], { type: 'a/b' }), new Uint8Array(3_000_000).fill(1)]) console.log(await get('', { method: 'PUT', body }));
const h = await fetch(`${base}headers`, { method: 'HEAD' }); console.log(h.status, h.headers.get('x-a'), h.headers.getSetCookie(), h.headers.get('x-latin'), h.body);
for (const status of [301, 303, 307]) console.log(await get(`away?status=${status}`, { method: 'POST', body: 'data' }));
const manual = await fetch(`${base}away?status=302`, { redirect: 'manual' }); console.log(manual.status, manual.headers.get('location') === `${base}there?x=1`);
for (const [path, init] of [['away?status=302', { redirect: 'error' }], ['loop']]) await get(path, init).catch((e) => console.log(e.name, e.message, e.cause instanceof Error));
console.log(await get('stream'), await get('throw'));
const other = Bao.serve({ port: 0, fetch: () => new Response('other') }); console.log(await (await fetch(other.url)).text(), other.port !== echo.port);
try { Bao.serve({ port: echo.port, fetch() {} }); } catch (e) { console.log(e.code, e.message.includes('cannot listen on port')); }
for (const options of [{}, { port: -1, fetch() {} }]) try { Bao.serve(options); } catch (e) { console.log(e.message); }
await other.stop(); await fetch(other.url).catch((e) => console.log(e.cause.code));
const slow = get('slow'); await new Promise((r) => setTimeout(r, 30)); await echo.stop(); console.log(await slow);
const hangs = Bao.serve({ port: 0, fetch: () => new Promise(() => {}) }); fetch(hangs.url, { signal: AbortSignal.timeout(50) }).catch(async (e) => { console.log(e.name); await hangs.stop(true); console.log('stopped, and the program ends'); });
