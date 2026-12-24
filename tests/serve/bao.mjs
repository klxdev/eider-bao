// Bao.file, Bao.write, Bao.spawn, routes and the small things of Bao.
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { file, write, spawn, spawnSync, serve, which, escapeHTML, deepEquals, sleep } from 'bao';
const dir = mkdtempSync('/tmp/bao-test-'), show = async (what) => { try { console.log(await what()); } catch (error) { console.log(error.name, error.code ?? error.message); } };
console.log(await write(`${dir}/deep/er/a.json`, '{"a": [1, 2]}'), await write(`${dir}/b.txt`, new Uint8Array([104, 105, 33])), await write(`${dir}/c.txt`, new Response('from a response')));
const a = file(`${dir}/deep/er/a.json`), b = file(new URL(`file://${dir}/b.txt`));
console.log(a.size, a.type, await a.json(), await a.exists(), await file(`${dir}/none`).exists(), file(`${dir}/none`).size, a instanceof Blob);
console.log(await b.text(), await b.slice(1).text(), await b.slice(0, -1).text(), await b.slice(1, 2).text(), new TextDecoder().decode(await new Response(b.slice(1).stream()).bytes()));
await show(() => file(`${dir}/none`).text()); await show(() => file(dir).text());
console.log(await new Blob(['<', b, '>']).text(), await write(`${dir}/copy.txt`, b), await file(`${dir}/copy.txt`).text());
const out = file(`${dir}/log.txt`).writer(); out.write('one\n'); out.write(new Uint8Array([50, 10])); console.log(await out.flush()); out.write('3'); console.log(await out.end(), JSON.stringify(readFileSync(`${dir}/log.txt`, 'utf8')));
await b.delete(); console.log(await b.exists());

const cat = spawn(['cat'], { stdin: 'pipe' }); cat.stdin.write('through '); cat.stdin.write('cat'); cat.stdin.end();
console.log(await new Response(cat.stdout).text(), await cat.exited, cat.exitCode, cat.killed);
console.log(await new Response(spawn(['tr', 'a-z', 'A-Z'], { stdin: new Blob(['blob input']) }).stdout).text());
const env = spawn({ cmd: ['sh', '-c', 'echo $X; pwd; echo wrong >&2; exit 3'], env: { X: 'given', PATH: process.env.PATH }, cwd: '/', stderr: 'pipe', onExit: (p, code, signal) => console.log('exit', code, signal) });
console.log(await new Response(env.stdout).text(), await new Response(env.stderr).text(), await env.exited);
const slow = spawn(['sleep', '30']); slow.kill(); console.log(await slow.exited, slow.signalCode);
await show(() => spawn(['no-such-program']));
const done = spawnSync(['sh', '-c', 'cat; exit 2'], { stdin: new TextEncoder().encode('in') }); console.log(done.exitCode, done.success, done.stdout.toString());

const big = 'line of text\n'.repeat(100000); await write(`${dir}/big.txt`, big); await write(`${dir}/empty.txt`, '');
const server = serve({
  port: 0, hostname: '127.0.0.1', maxRequestBodySize: 1000,
  routes: {
    '/': new Response('fixed', { headers: { 'x-a': '1' } }), '/users/me': () => new Response('me'), '/users/:id': (request) => Response.json(request.params), '/users/:id/posts/:post': { GET: (request) => new Response(Object.values(request.params).join()), POST: async (request) => new Response(await request.text()) },
    '/files/*': (request) => new Response(file(`${dir}/${new URL(request.url).pathname.slice(7)}`)), '/big': file(`${dir}/big.txt`), '/throws': () => { throw new Error('thrown'); }, '/later': async () => { throw new Error('later'); }, '/skip': false,
  },
  fetch: (request) => new Response(`fetch ${request.method} ${new URL(request.url).pathname}`, { status: 201 }),
  error: (error) => new Response(`error: ${error.code ?? error.message}`, { status: 555 }),
});
const get = async (path, init) => { const r = await fetch(new URL(path, server.url), init); return [r.status, (await r.text()).slice(0, 60), r.headers.get('content-type')]; };
for (const path of ['/', '/', '/users/me', '/users/a%2Fb', '/users/7/posts/8?x', '/users', '/users/7/other', '/skip', '/throws', '/later', '/files/none', '/files/empty.txt', '/files/deep/er/a.json']) console.log(path, ...await get(path));
console.log(...await get('/', { method: 'PATCH' }), ...await get('/big', { method: 'DELETE' }));
console.log(...await get('/users/7/posts/8', { method: 'POST', body: 'posted' }), ...await get('/users/7/posts/8', { method: 'PUT' }), (await get('/users/1/posts/1', { method: 'POST', body: 'x'.repeat(2000) }))[0]);
const whole = await fetch(new URL('/big', server.url)); console.log(whole.headers.get('content-length'), await whole.text() === big, whole.headers.has('last-modified'));
for (const range of ['bytes=0-3', 'bytes=5-', 'bytes=-5', 'bytes=1299998-1400000', 'bytes=2000000-', 'bytes=1-2,4-5', 'lines=1-2']) { const r = await fetch(new URL('/big', server.url), { headers: { range } }); console.log(range, r.status, r.headers.get('content-range'), (await r.text()).length); }
const head = await fetch(new URL('/big', server.url), { method: 'HEAD' }); console.log(head.status, head.headers.get('content-length'), (await head.text()).length);
server.reload({ routes: { '/': () => new Response('reloaded') } }); console.log(...await get('/'), ...await get('/users/me'), await (await server.fetch('/')).text());
await server.stop(true);
await show(() => serve({ port: 0 })); await show(() => serve({ routes: { x: new Response() } })); await show(() => serve({ fetch() {}, idleTimeout: 1000 }));
console.log(which('sh') !== null, which('no-such-program'), escapeHTML('<a href="x">\'&'), deepEquals({ a: [1] }, { a: [1] }), await sleep(1), Bao.main.endsWith('bao.mjs'));

// HTTP/2 beside HTTP/1.1, and SIGTERM: the request in progress is answered before the end.
const keys = new URL('../node/keys/', import.meta.url).pathname;
await write(`${dir}/child.mjs`, `const s = Bao.serve({ port: 0, hostname: '127.0.0.1', tls: { cert: await Bao.file('${keys}tls-cert.pem').text(), key: await Bao.file('${keys}tls.pem').text() },
  async fetch(request) { if (request.url.endsWith('/slow')) { console.log('started'); await Bao.sleep(400); } return new Response(new URL(request.url).pathname + ' ' + await request.text()); } });
console.log(s.port);`);
const child = spawn([process.execPath, `${dir}/child.mjs`]), lines = child.stdout.getReader(), next = async () => new TextDecoder().decode((await lines.read()).value).trim();
const base = `https://127.0.0.1:${await next()}`, curl = (...args) => new Response(spawn(['curl', '-sk', '-w', ' %{http_version} %{http_code}', ...args]).stdout).text();
console.log(await curl('--http2', '-d', 'body', `${base}/two`), '|', await curl('--http1.1', '-d', 'body', `${base}/one`));
const last = curl('--http1.1', `${base}/slow`); console.log(await next()); child.kill(); await sleep(100);
console.log((await curl(`${base}/refused`)).trim(), '|', await last, '|', await child.exited, child.signalCode);
rmSync(dir, { recursive: true });
