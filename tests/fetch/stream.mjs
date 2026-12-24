// `fetch` answers when the head is there, and its body comes as it is read.
const at = `http://127.0.0.1:${process.env.PORT}`, text = (b) => new TextDecoder().decode(b);
let t = performance.now();
const slow = await fetch(`${at}/slow`), head = performance.now();
const parts = []; for await (const chunk of slow.body) parts.push([text(chunk), Math.round((performance.now() - t) / 100)]);
console.log('head early', performance.now() - head > 200); // the body takes 400 ms
console.log(parts.map(([p]) => p.trim()).join(), 'spread', parts.at(-1)[1] - parts[0][1] >= 2);
console.log((await (await fetch(`${at}/slow`)).text()).length);
const zipped = await fetch(`${at}/gzip`); const z = await zipped.text(); console.log(z.length, z.slice(0, 9), zipped.headers.get('content-encoding'), await (await fetch(`${at}/small-gzip`)).text());
let size = 0, sum = 0; const before = process.memoryUsage().rss; for await (const c of (await fetch(`${at}/big`)).body) { size += c.length; sum += c[0]; } console.log(size, process.memoryUsage().rss - before < 100 << 20);
const reader = (await fetch(`${at}/endless`)).body.getReader(); console.log(text((await reader.read()).value).slice(0, 5).trim()); await reader.cancel(); console.log((await reader.read()).done);
const controller = new AbortController(), endless = await fetch(`${at}/endless`, { signal: controller.signal }); setTimeout(() => controller.abort(), 60);
try { for await (const _ of endless.body); } catch (e) { console.log(e.name); }
try { await (await fetch(`${at}/endless`, { signal: AbortSignal.timeout(50) })).text(); } catch (e) { console.log(e.name); }
try { await (await fetch(`${at}/cut`)).text(); } catch (e) { console.log(e.name, e.message); }
const both = (await fetch(`${at}/slow`)).clone(), copy = both.clone(); console.log((await both.text()) === (await copy.text()));
const all = await Promise.all(Array.from({ length: 20 }, () => fetch(`${at}/slow`).then((r) => r.text()))); console.log(all.every((x) => x.length === 28));
console.log((await (await fetch(`${at}/headers`, { headers: { 'accept-encoding': 'identity' } })).text()).includes('accept-encoding: identity'));
await fetch(`${at}/endless`); // not read: does not keep the program alive
console.log('end');
