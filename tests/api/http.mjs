const h = new Headers({ 'Content-Type': ' text/plain ', b: 2 });
h.append('B', '3'); h.append('Set-Cookie', 'a=1'); h.append('set-cookie', 'b=2');
console.log([...h], h.get('SET-COOKIE'), h.getSetCookie(), h.has('x'), h.get('x'), [...new Headers([['x', 'y']]).keys()], [...new Headers(h)].length);
h.delete('b'); h.set('set-cookie', 'c=3'); console.log([...h.values()]);
for (const f of [() => new Headers({ 'a b': '1' }), () => new Headers({ a: 'x\ny' }), () => new Headers({ a: '💳' }), () => new Headers('x'), () => new Headers([['a']]),
  () => new Response('x', { status: 204 }), () => new Response('', { status: 99 }), () => new Request('/relative'), () => new Request('http://a/', { body: 'x' }),
  () => new Request('http://a/', { method: 'TRACE' }), () => new Request('http://u:p@a/'), () => Response.redirect('http://a/', 200), () => Response.json(undefined)]) {
  try { f(); console.log('no error'); } catch (e) { console.log(e.name); }
}
const kinds = { string: 'é', bytes: new Uint8Array([104, 105]), buffer: new Uint8Array([1, 2]).buffer, blob: new Blob(['b', 'lob'], { type: 'Text/X' }), params: new URLSearchParams({ a: 'b c' }), none: null, number: 5,
  view: new Uint8Array([0, 65, 66, 0]).subarray(1, 3) };
for (const [name, body] of Object.entries(kinds)) {
  const r = new Response(body);
  console.log(name, r.headers.get('content-type'), JSON.stringify(await r.clone().text()), [...new Uint8Array(await r.arrayBuffer())], r.bodyUsed, r.body === null);
}
const r = new Response('{"a":[1]}', { status: 201, statusText: 'Made', headers: { 'x-a': '1' } });
console.log(r.status, r.statusText, r.ok, r.type, r.redirected, r.url === '', r.bodyUsed, (await r.json()).a, r.bodyUsed);
for (const f of [() => r.text(), () => new Response('{').json(), async () => r.clone()]) await f().catch((e) => console.log(e.name));
const j = Response.json({ x: 1 }, { status: 418, headers: { a: 'b' } }); console.log(j.status, [...j.headers], await j.text());
const q = new Request('http://A.b/x?y#z', { method: 'post', body: 'data', headers: { 'X-Q': '1' } });
console.log(q.method, q.url, q.headers.get('content-type'), q.signal.aborted, q.redirect, await q.clone().text(), await new Request(q, { headers: { n: '1' } }).text(), q.bodyUsed, new Request('http://a/', { method: 'patch' }).method);

const form = new FormData(); form.append('a "q"', 'line\nline'); form.append('f', new File(['\0\r\nx'], 'n"é.bin', { type: 'x/y' })); form.append('b', new Blob(['z'])); form.append('a', '1'); form.set('a', '2');
const sent = new Response(form); const back = await sent.formData();
console.log([...back.keys()], JSON.stringify(back.get('a "q"')), back.get('f').name, back.get('f').type, back.get('f').size, back.get('b').name, back.get('a'), /^multipart\/form-data; boundary=/.test(sent.headers.get('content-type')));
console.log([...await new Response('a=1&a=%C3%A9+', { headers: { 'content-type': 'application/x-www-form-urlencoded' } }).formData()]);
await new Response('x').formData().catch((e) => console.log(e.name));
const blob = new Blob(['hello', ' ', new Uint8Array([119])], { type: 'a/b' }); console.log(blob.size, blob.type, await blob.slice(1, 3).text(), await blob.text(), (await blob.arrayBuffer()).byteLength);

const chunks = async (s) => { const out = []; for await (const c of s) out.push(typeof c === 'string' ? c : new TextDecoder().decode(c)); return out; };
let n = 0; const count = () => new ReadableStream({ pull(c) { c.enqueue(`c${++n}`); if (n % 3 === 0) c.close(); } });
console.log(await chunks(count()), await chunks(new Response('stream').body), await chunks(ReadableStream.from(['a', 'b'])));
const [left, right] = count().tee(); console.log(await chunks(left), await chunks(right));
const enc = new TextEncoder(); const s = new Response(new ReadableStream({ async start(c) { c.enqueue(enc.encode('one ')); await null; c.enqueue(enc.encode('two')); c.close(); } }));
const copy = s.clone(); console.log(await s.text(), await copy.text(), s.body.locked);
const bad = new ReadableStream({ pull() { throw new Error('pull failed'); } }); await chunks(bad).catch((e) => console.log(e.message));
let why; const canceled = new ReadableStream({ cancel(r) { why = r; } }); const reader = canceled.getReader(); console.log(canceled.locked); await reader.cancel('done'); console.log(why, await reader.read()); reader.releaseLock(); console.log(canceled.locked);
for await (const c of count()) { console.log(c); break; }
try { const x = count(); x.getReader(); x.getReader(); } catch (e) { console.log(e.name); }
