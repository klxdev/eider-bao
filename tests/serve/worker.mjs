// Worker as the web has it, and Bao.serve in several threads.
import { readFileSync } from 'node:fs';
const code = (text) => URL.createObjectURL(new Blob([text], { type: 'text/typescript' }));
const next = (target, type) => new Promise((resolve) => target.addEventListener(type, resolve, { once: true }));
const w = new Worker(code('interface Job { n: number }; self.onmessage = ({ data }: MessageEvent<Job>) => { postMessage(data.n * 2); if (data.n > 2) close(); };'), { name: 'doubler' });
w.postMessage({ n: 1 }); console.log((await next(w, 'message')).data);
w.postMessage({ n: 3 }); w.onmessage = ({ data }) => console.log('last', data);
console.log('closed', (await next(w, 'close')).code);
const failing = new Worker('data:text/javascript,throw new TypeError("no good")');
failing.onerror = (event) => { event.preventDefault(); console.log(event.message, event.error instanceof TypeError); };
console.log('closed', (await next(failing, 'close')).code);
const channel = new MessageChannel(), relay = new Worker(code('onmessage = ({ data, ports: [port] }) => { port.postMessage([name, data, typeof Bao.serve, self === globalThis]); port.close(); };'), { name: 'relay' });
channel.port1.onmessage = ({ data }) => console.log(data);
relay.postMessage('hello', [channel.port2]); await next(channel.port1, 'close');
relay.terminate(); console.log('closed', (await next(relay, 'close')).code);
// A server in each of four threads.
const servers = Array.from({ length: 4 }, (_, i) => new Worker(code(`const s = Bao.serve({ port: 0, fetch: async (r) => Response.json({ thread: ${i}, sum: (await r.json()).reduce((a, b) => a + b) }) }); postMessage(s.url.href);`)));
const urls = await Promise.all(servers.map(async (s) => (await next(s, 'message')).data));
const answers = await Promise.all(Array.from({ length: 200 }, async (_, i) => (await fetch(urls[i % 4], { method: 'POST', body: JSON.stringify([i, 1]) })).json()));
console.log(answers.every(({ thread, sum }, i) => thread === i % 4 && sum === i + 1));
for (const s of servers) s.terminate();
console.log(await Promise.all(servers.map(async (s) => (await next(s, 'close')).code)));
// Threads that come and go give back what they had.
const rss = () => Number(Bao.spawnSync(['ps', '-o', 'rss=', '-p', String(process.pid)]).stdout.toString()) / 1024;
const round = () => Promise.all(Array.from({ length: 10 }, (_, i) => { const one = new Worker(code('postMessage(new Uint8Array(1e6)); await Bao.write("/dev/null", "x"); setTimeout(() => {}, 5);')); return next(one, 'close'); }));
for (let i = 0; i < 4; i++) await round();
const threads = () => Number(/^Threads:\s+(\d+)/m.exec(readFileSync('/proc/self/status', 'utf8'))[1]);
await Bao.sleep(100);
const before = rss(), running = threads();
for (let i = 0; i < 12; i++) await round();
await Bao.sleep(200);
console.log(threads() <= running + 4 ? 'all threads ended' : `${threads() - running} threads are left`);
const grown = rss() - before; console.log(grown < 100 ? 'no leak' : `grew by ${grown} MB`);
new Worker(code('setInterval(() => {}, 1000)')).unref();
