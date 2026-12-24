// Sends requests at a fixed rate and checks every answer. Runs on Node, whichever server it loads.
//   node load.mjs <url> <seconds> <requests per second> <pid of the server> [seconds per line]
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { Agent, request } from 'node:http';

const [url, seconds, rate, pid, every = '60'] = process.argv.slice(2);
const agent = new Agent({ keepAlive: true, maxSockets: 256 });
const call = (method, path, id, body) => new Promise((resolve, reject) => {
  const q = request(url + path, { method, agent, timeout: 10_000, headers: { 'x-request-id': id, ...(body && { 'content-type': typeof body === 'string' ? 'application/json' : 'application/octet-stream', 'content-length': Buffer.byteLength(body) }) } }, (r) => {
    const parts = [];
    r.on('data', (part) => parts.push(part)).on('error', reject).on('end', () => resolve({ status: r.statusCode, id: r.headers['x-request-id'], body: Buffer.concat(parts) }));
  });
  q.on('timeout', () => q.destroy(new Error('timeout'))).on('error', reject).end(body);
});
const is = (got, want, what) => { if (got !== want) throw new Error(`${what}: ${got}, not ${want}`); };
const blob = Buffer.alloc(100_000, 'soak'), sum = createHash('sha256').update(blob).digest('hex');
const kinds = [
  [30, 'hello', async (id) => is(String((await call('GET', '/hello', id)).body), 'hello', 'hello')],
  [20, 'file', async (id, n) => { const r = await call('GET', `/things/${n % 400}`, id), t = JSON.parse(r.body); is(t.price, 100 + (n % 400), 'price'); is(t.request, id, 'request'); }],
  [2, 'missing', async (id) => is((await call('GET', '/things/4000', id)).status, 404, 'status')],
  [20, 'order', async (id, n) => { const r = await call('POST', '/orders', id, JSON.stringify({ customer: `c${n}`, items: [{ id: n % 400, count: 2 }, { id: 0, count: 1 }] })), t = JSON.parse(r.body); is(r.status, 201, 'status'); is(t.total, 300 + 2 * (n % 400), 'total'); is(t.request, id, 'request'); }],
  [3, 'invalid', async (id) => is((await call('POST', '/orders', id, '{"customer":"x","items":[]}')).status, 422, 'status')],
  [10, 'upstream', async (id, n) => { const t = JSON.parse((await call('GET', `/upstream/${n % 400}`, id)).body); is(t.thing.id, n % 400, 'id'); is(t.thing.request, id, 'request upstream'); is(t.request, id, 'request'); }],
  [5, 'digest', async (id) => is(String((await call('POST', '/digest', id, blob)).body), sum, 'digest')],
  [5, 'slow', async (id) => is(String((await call('GET', '/slow', id)).body), id, 'request')],
  [5, 'stream', async (id) => is((await call('GET', '/stream', id)).body.length, 32768, 'length')],
];
const table = kinds.flatMap(([share, ...kind]) => Array(share).fill(kind));
const memory = () => { try { return Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'latin1'))[1]) / 1024; } catch { return NaN; } };
const files = () => { try { return readdirSync(`/proc/${pid}/fd`).length; } catch { return NaN; } };
const cpu = () => { try { const f = readFileSync(`/proc/${pid}/stat`, 'latin1').split(') ')[1].split(' '); return (Number(f[11]) + Number(f[12])) / 100; } catch { return NaN; } };

let n = 0, errors = 0, open = 0, times = [], failures = new Map(), lastCpu = cpu();
const start = performance.now();
console.log('  time   answers  errors  p50 ms  p99 ms  p99.9 ms  max ms   RSS MB  fds  CPU %');
const line = () => {
  times.sort((a, b) => a - b);
  const at = (p) => (times[Math.min(times.length - 1, Math.floor(times.length * p))] ?? NaN).toFixed(2), used = cpu();
  const t = Math.round((performance.now() - start) / 1000);
  console.log([`${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`.padStart(6), String(times.length).padStart(9), String(errors).padStart(7), at(0.5).padStart(7), at(0.99).padStart(7), at(0.999).padStart(9), at(1).padStart(7), memory().toFixed(0).padStart(8), String(files()).padStart(4), ((used - lastCpu) / Number(every) * 100).toFixed(0).padStart(6)].join(' '));
  times = []; lastCpu = used;
};
const reports = setInterval(line, Number(every) * 1000);
await new Promise((done) => {
  const tick = setInterval(() => {
    const now = (performance.now() - start) / 1000;
    if (now >= Number(seconds)) { clearInterval(tick); return done(); }
    for (const due = Math.floor(now * Number(rate)); n < due;) {
      const me = n++, [name, run] = table[(me * 37) % table.length], from = performance.now();
      open++;
      run(`r${me}`, me).catch((error) => { errors++; const text = `${name}: ${error.message}`; failures.set(text, (failures.get(text) ?? 0) + 1); })
        .finally(() => { open--; times.push(performance.now() - from); });
    }
  }, 2);
});
while (open) await new Promise((r) => setTimeout(r, 10));
clearInterval(reports);
if (times.length > 10) line();
console.log(`${n} requests, ${errors} errors`);
for (const [text, count] of failures) console.log(`  ${count} x ${text}`);
agent.destroy();
process.exit(errors ? 1 : 0);
