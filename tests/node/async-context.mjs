// AsyncLocalStorage over every way that a program can continue later. Prints the same on Node.
import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks';
import { EventEmitter, once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { readFile as readFileOld } from 'node:fs';
import { promisify } from 'node:util';
import { setTimeout as sleep, setImmediate as soon } from 'node:timers/promises';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const store = new AsyncLocalStorage(), other = new AsyncLocalStorage();
const now = () => `${store.getStore()}/${other.getStore()}`;
const cases = {
  async 'await a value'() { await 1; return now(); },
  async 'await a settled promise'() { await Promise.resolve(); return now(); },
  async 'await a rejected promise'() { try { await Promise.reject(new Error()); } catch { return now(); } },
  async 'await a pending promise'() { await sleep(1); return now(); },
  async 'await a thenable'() { let inside; await { then(resolve) { inside = now(); resolve(); } }; return `${inside} ${now()}`; },
  async 'await a slow thenable'() { await { then(resolve) { setTimeout(resolve, 1); } }; return now(); },
  async 'await a promise of another context'() { await store.run('elsewhere', () => sleep(1)); return now(); },
  async 'await a promise settled in another context'() {
    let settle; const promise = new Promise((resolve) => { settle = resolve; });
    store.run('elsewhere', () => setTimeout(settle, 1));
    await promise; return now();
  },
  async 'await a rejection from another context'() {
    let fail; const promise = new Promise((_, reject) => { fail = reject; });
    store.run('elsewhere', () => setTimeout(fail, 1));
    try { await promise; } catch { return now(); }
  },
  async 'await a subclass'() { class Mine extends Promise {} await Mine.resolve(1); await new Mine((r) => setTimeout(r, 1)); return now(); },
  'then on a settled promise': () => Promise.resolve().then(now),
  'then on a pending promise': () => sleep(1).then(now),
  'then with both handlers': () => sleep(1).then(now, now),
  'catch': () => sleep(1).then(() => { throw 1; }).catch(now),
  'catch skipped': () => sleep(1).catch(() => 'no').then(now),
  async 'finally'() { let seen; await sleep(1).finally(() => { seen = now(); }); return `${seen} ${now()}`; },
  async 'finally with a promise'() { let seen; await sleep(1).finally(async () => { await 1; seen = now(); }); return `${seen} ${now()}`; },
  async 'several on one promise'() {
    const promise = sleep(1);
    const all = [promise.then(now), store.run('b', () => promise.then(now)), store.exit(() => promise.then(now)), promise.then(now, now), store.run('c', async () => { await promise; return now(); })];
    return (await Promise.all(all)).join(' ');
  },
  async 'all, allSettled, race, any'() {
    await Promise.all([sleep(1), 2]); const a = now();
    await Promise.allSettled([sleep(1), Promise.reject(1)]); const b = now();
    await Promise.race([sleep(1), sleep(5)]); const c = now();
    await Promise.any([sleep(1), Promise.reject(1)]); return [a, b, c, now()].join(' ');
  },
  async 'async generator'() {
    async function* numbers() { yield now(); await sleep(1); yield now(); try { yield 3; } finally { await 1; seen.push(`end ${now()}`); } }
    const seen = [];
    for await (const value of numbers()) { if (value === 3) break; seen.push(value, now()); }
    return seen.join(' ');
  },
  async 'for await over promises'() { const seen = []; for await (const _ of [sleep(1), 2]) seen.push(now()); return seen.join(' '); },
  async 'yield*'() { async function* a() { yield* b(); } async function* b() { await 1; yield now(); } for await (const x of a()) return x; },
  async 'nested'() {
    const inner = await store.run('inner', async () => { await 1; const a = now(); await other.run('x', () => sleep(1)); return `${a} ${now()} ${await other.run('y', async () => { await 1; return now(); })}`; });
    return `${inner} ${now()}`;
  },
  async 'deep'() { const down = async (n) => (n ? (await 1, down(n - 1)) : now()); return down(50); },
  async 'exit'() { return `${await store.exit(async () => { await 1; return now(); })} ${now()}`; },
  async 'enterWith'() { const f = async () => { await 1; store.enterWith('entered'); await sleep(1); return now(); }; return `${await f()} ${now()}`; },
  'setTimeout': () => new Promise((r) => setTimeout(() => r(now()), 1)),
  'setInterval': () => new Promise((r) => { const seen = []; const t = setInterval(() => { seen.push(now()); if (seen.length === 2) { clearInterval(t); r(seen.join(' ')); } }, 1); }),
  'setImmediate': () => new Promise((r) => setImmediate(() => r(now()))),
  'nextTick': () => new Promise((r) => process.nextTick(() => r(now()))),
  'queueMicrotask': () => new Promise((r) => queueMicrotask(() => r(now()))),
  async 'timers/promises'() { await soon(); return now(); },
  async 'fs promise'() { await readFile(import.meta.filename); return now(); },
  'fs callback': () => new Promise((r) => readFileOld(import.meta.filename, () => r(now()))),
  async 'promisify'() { await promisify(readFileOld)(import.meta.filename); return now(); },
  async 'events.once'() { const e = new EventEmitter(); setTimeout(() => e.emit('x'), 1); await once(e, 'x'); return now(); },
  async 'stream pipeline'() { const seen = []; await pipeline(Readable.from(['a', 'b']), async function* (source) { for await (const _ of source) { await 1; seen.push(now()); } }); return `${seen.join(' ')} ${now()}`; },
  async 'dynamic import'() { await import('node:os'); return now(); },
  async 'snapshot and bind'() {
    const snapshot = AsyncLocalStorage.snapshot(), bound = AsyncLocalStorage.bind(now), resource = new AsyncResource('X');
    return store.run('elsewhere', async () => { await 1; return [snapshot(now), bound(), resource.runInAsyncScope(now), now()].join(' '); });
  },
  async 'a throw inside run'() { try { store.run('gone', () => { throw 1; }); } catch { /* back */ } await 1; return now(); },
};
for (const [name, run] of Object.entries(cases)) console.log(`${name}: ${await store.run('a', run)}`);
console.log('outside:', now());

// Hot code: the compiled forms of then and await.
const hot = async (id) => { let wrong = 0; for (let i = 0; i < 300; i++) { await (i % 3 ? null : new Promise((r) => queueMicrotask(r))); if (store.getStore() !== id) wrong++; } return wrong; };
const chain = (id) => { let p = new Promise((r) => setImmediate(r)), wrong = 0; for (let i = 0; i < 300; i++) p = p.then(() => { if (store.getStore() !== id) wrong++; }); return p.then(() => wrong); };
let wrong = 0;
for (let round = 0; round < 20; round++) {
  const counts = await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 4 === 3 ? (i % 8 === 3 ? hot(undefined) : chain(undefined)) : store.run(i, () => (i % 2 ? hot(i) : chain(i))))));
  wrong += counts.reduce((a, b) => a + b);
}
console.log('hot: wrong', wrong, '| after:', now());
