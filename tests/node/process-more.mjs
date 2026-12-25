// What node:process, timers, async_hooks and diagnostics_channel tell; the output is the same as Node's.
import { AsyncLocalStorage, createHook, executionAsyncId } from 'node:async_hooks';
import { channel, tracingChannel } from 'node:diagnostics_channel';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { setInterval as every, scheduler } from 'node:timers/promises';

const code = (run) => { try { return run(); } catch (error) { return error.code ?? error.name; } };

// The environment holds text.
process.env.N = 42;
console.log(typeof process.env.N, delete process.env.N, 'N' in process.env);
console.log(code(() => { process.env.S = Symbol('s'); }), code(() => Object.defineProperty(process.env, 'A', { get() {} })));
const date = new Date(0);
process.env.TZ = 'Asia/Tokyo';
console.log(date.getHours());
process.env.TZ = 'UTC';
console.log(new Date(0).getHours());

const before = process.umask(0o27);
console.log(process.umask().toString(8), process.umask('22').toString(8), code(() => process.umask('9')));
process.umask(before);
const used = process.cpuUsage();
console.log(process.cpuUsage(used).user >= 0, process.availableMemory() > 0, process.ppid > 0, process instanceof EventEmitter);
console.log(code(() => process.cpuUsage({})), code(() => process.setuid('no such user')), code(() => { process.exitCode = 'x'; }), code(() => process.kill(process.pid, 'SIGNOT')));

// An interval goes on after an error that is dealt with.
await new Promise((done) => {
  let times = 0;
  process.on('uncaughtException', function heard() { if (++times === 3) { clearInterval(timer); process.off('uncaughtException', heard); console.log('interval', times); done(); } });
  const timer = setInterval(() => { throw new Error('each time'); }, 1);
});
let ticks = 0;
for await (const value of every(1, 'tick')) if (++ticks === 3) { console.log(value, ticks); break; }
const stop = new AbortController(), waiting = scheduler.wait(1e6, { signal: stop.signal });
stop.abort();
console.log(await waiting.catch((error) => error.message));

// Hooks and stores, also through a request.
const seen = [], hook = createHook({ init: (id, type) => { if (type === 'Timeout') seen.push('init'); }, before: () => { seen.push('before'); }, after: () => { seen.push('after'); } }).enable();
await new Promise((done) => setTimeout(() => { hook.disable(); seen.push(executionAsyncId() > 0); done(); }, 1));
console.log(seen.slice(0, 1), seen.at(-1));
const store = new AsyncLocalStorage(), server = http.createServer((request, response) => response.end('ok'));
await new Promise((done) => server.listen(0, done));
await Promise.all([1, 2].map((id) => store.run(id, () => new Promise((done) => http.get({ port: server.address().port }, (response) => {
  response.on('data', () => {}).on('end', () => { console.log('store', store.getStore() === id); done(); });
})))));
server.close();
const steps = [], traced = tracingChannel('work');
traced.subscribe({ start: () => steps.push('start'), end: () => steps.push('end'), asyncStart: () => steps.push('asyncStart'), asyncEnd: () => steps.push('asyncEnd'), error() {} });
await traced.tracePromise(async () => 1);
console.log(steps.join(), channel('nobody').hasSubscribers);

let rounds = 0;
process.on('beforeExit', (status) => { console.log('beforeExit', status); if (++rounds < 2) setTimeout(() => console.log('more'), 1); });
process.on('exit', () => { process.nextTick(() => console.log('never')); console.log('exit'); });
class Named extends EventEmitter.EventEmitterAsyncResource {}
const named = new Named();
named.on('x', () => console.log('scope', executionAsyncId() === named.asyncId, named.asyncResource.eventEmitter === named));
named.emit('x');
