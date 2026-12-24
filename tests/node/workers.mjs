// node:worker_threads: messages, errors, ends, shared memory.
import { Worker, isMainThread, parentPort, workerData, MessageChannel, BroadcastChannel, receiveMessageOnPort, threadId, setEnvironmentData, getEnvironmentData, SHARE_ENV } from 'node:worker_threads';
import { once } from 'node:events';
const jobs = {
  echo() { parentPort.on('message', (m) => { if (m === 'end') parentPort.close(); else parentPort.postMessage(m); }); },
  first() { parentPort.once('message', (m) => parentPort.postMessage(m * 2)); },
  throws() { setTimeout(() => { throw new RangeError('from the worker', { cause: 'why' }); }, 5); },
  rejects() { Promise.reject(new TypeError('nobody')); },
  handles() { process.on('uncaughtException', (e) => { parentPort.postMessage(`handled ${e.message}`); }); setTimeout(() => { throw new Error('x'); }); },
  spins() { parentPort.postMessage('spinning'); for (;;); },
  waits() { const a = new Int32Array(new SharedArrayBuffer(4)); parentPort.postMessage('waiting'); Atomics.wait(a, 0, 0); },
  exits() { process.on('exit', (c) => parentPort.postMessage(`exit ${c}`)); process.exit(7); parentPort.postMessage('never'); },
  code() { process.exitCode = 4; },
  async never() { process.on('exit', (c) => parentPort.postMessage(`exit ${c}`)); await new Promise(() => {}); },
  adds() { const a = new Int32Array(workerData.memory); for (let i = 0; i < 10000; i++) Atomics.add(a, 0, 1); Atomics.add(a, 1, 1); Atomics.notify(a, 1); },
  env() { process.env.CHANGED = 'here'; parentPort.postMessage([process.env.GIVEN, process.env.HOME, process.argv.slice(2), getEnvironmentData('key'), isMainThread, threadId > 0]); },
  port() { workerData.port.on('message', (m) => { workerData.port.postMessage(`${m} back`); workerData.port.close(); }); },
  async nested() { const w = new Worker(new URL(import.meta.url), { workerData: { job: 'echo' } }); w.postMessage('deep'); parentPort.postMessage((await once(w, 'message'))[0]); w.postMessage('end'); },
  broadcast() { const c = new BroadcastChannel('all'); c.onmessage = ({ data }) => { c.postMessage(`heard ${data}`); c.close(); }; parentPort.postMessage('ready'); },
  async imports() { const { readFile } = await import('node:fs/promises'); parentPort.postMessage((await readFile(new URL(import.meta.url), 'utf8')).slice(0, 23)); },
  many() { for (let i = 0; i < 1000; i++) parentPort.postMessage(i); },
};
if (!isMainThread) await jobs[workerData.job]();
else {
  const start = (job, options = {}) => new Worker(new URL(import.meta.url), { ...options, workerData: { job, ...options.workerData } });
  // Everything it tells, in order, to its end.
  const story = (w) => new Promise((resolve) => { const all = []; w.on('message', (m) => all.push(m)).on('error', (e) => all.push(e)).on('exit', (code) => { all.push(code); resolve(all); }); });
  const e = start('echo'), list = [1, 'é\ud800', -0, NaN, null, undefined, 5n, true, new Date(5), /a+/gi, new Map([['k', new Set([1])]]), [1, , 3], new Uint8Array([1, 2]), new Error('sent')];
  const cycle = { name: 'cycle' }; cycle.self = cycle; cycle.twice = [cycle, cycle];
  e.postMessage(list); console.log((await once(e, 'message'))[0].map((v) => (v instanceof Error ? `${v}` : v)));
  e.postMessage(cycle); const [back] = await once(e, 'message'); console.log(back.self === back, back.twice[1] === back);
  const moved = new Float64Array([1.5, 2.5]); e.postMessage(moved, [moved.buffer]); console.log(moved.length, (await once(e, 'message'))[0]);
  try { e.postMessage(() => {}); } catch (error) { console.log(error.name, error.code); }
  e.postMessage('end'); console.log('exit', (await once(e, 'exit'))[0], e.threadId, await e.terminate());
  const f = start('first'); f.postMessage(21); console.log(await story(f));
  for (const job of ['throws', 'rejects', 'handles', 'exits', 'code', 'never', 'nested', 'imports']) console.log(job, (await story(start(job))).map((v) => (v instanceof Error ? `${v} ${v.cause} ${v.stack.includes('workers.mjs')}` : v)));
  for (const job of ['spins', 'waits']) { const w = start(job); await once(w, 'message'); if (job === 'waits') await new Promise((r) => setTimeout(r, 20)); console.log(job, 'terminated with', await w.terminate()); }
  const alive = setInterval(() => {}, 1000); // which Atomics.waitAsync is not enough for in Node
  const memory = new SharedArrayBuffer(8), a = new Int32Array(memory);
  await Promise.all(Array.from({ length: 8 }, () => story(start('adds', { workerData: { memory } })))); console.log(a);
  const late = Atomics.waitAsync(a, 1, 8, 10); console.log(late.async, await late.value);
  const soon = Atomics.waitAsync(a, 1, 8); start('adds', { workerData: { memory } }); console.log(await soon.value);
  clearInterval(alive);
  setEnvironmentData('key', { v: 1 });
  console.log(await story(start('env', { env: { GIVEN: 'yes' }, argv: ['a', 1] })), process.env.CHANGED);
  const { port1, port2 } = new MessageChannel(); port1.postMessage('sent before');
  start('port', { workerData: { port: port2 }, transferList: [port2] });
  console.log((await once(port1, 'message'))[0]); await once(port1, 'close'); console.log('closed');
  const pair = new MessageChannel(); pair.port1.postMessage({ x: 1 }); console.log(receiveMessageOnPort(pair.port2), receiveMessageOnPort(pair.port2));
  const all = new BroadcastChannel('all'), b = start('broadcast'); await once(b, 'message'); all.postMessage('news'); console.log(await new Promise((r) => { all.onmessage = ({ data }) => r(data); })); all.close();
  const m = await story(start('many')); console.log(m.length, m.every((v, i) => v === (i < 1000 ? i : 0)));
  console.log(await story(new Worker('const { parentPort, workerData } = require("worker_threads"); parentPort.postMessage(workerData + 1);', { eval: true, workerData: 1 })));
  const missing = await story(new Worker(new URL('./no-such-file.mjs', import.meta.url))); console.log(missing.length, missing[0] instanceof Error, missing[1]);
  for (const bad of [() => new Worker('x.js'), () => new Worker(5)]) try { bad(); } catch (error) { console.log(error.code); }
  start('spins').unref(); // does not hold up the end
}
