// node:worker_threads: standard streams, the shared environment, messages to any thread, what can be sent and what not.
import { Worker, isMainThread, parentPort, workerData, threadId, threadName, MessageChannel, MessagePort, BroadcastChannel, receiveMessageOnPort, postMessageToThread, markAsUntransferable, markAsUncloneable, SHARE_ENV } from 'node:worker_threads';
import { once } from 'node:events';
import { open, readFile } from 'node:fs/promises';
import { fstatSync, openSync } from 'node:fs';
import { inspect } from 'node:util';
const jobs = {
  prints() { console.log('one'); process.stdout.write('two\n'); console.log('three'); console.error('wrong'); process.on('exit', () => console.log('last')); },
  copies() { process.stdin.pipe(process.stdout); },
  empty() { process.stdin.on('data', () => {}).on('end', () => parentPort.postMessage('end')); },
  shares() { parentPort.once('message', () => { parentPort.postMessage([process.env.BEFORE, process.env.AFTER, 'GONE' in process.env, process.env.BY_WORKER]); }); process.env.BY_WORKER = 'yes'; },
  hears() { process.on('workerMessage', (value, source) => { if (value === 'bad') throw new Error('no'); parentPort.postMessage([value, source]); }); parentPort.once('message', () => {}); },
  deaf() { parentPort.once('message', () => {}); },
  fails() { throw Object.assign(new RangeError('told'), { code: 'E_TOLD', list: [1], run() {} }); },
  symbol() { throw Symbol.for('s'); },
  leaves() { process.on('exit', (code) => { console.log('exit', code, process.exitCode); process.exitCode = 0; }); throw new Error('ends with 0'); },
  opens() { parentPort.postMessage(openSync(process.execPath)); },
  unsupported() { try { process.chdir('/'); } catch (error) { parentPort.postMessage([error.code, process.chdir.disabled, threadName]); } },
  adds() { parentPort.once('message', (module) => parentPort.postMessage(new WebAssembly.Instance(module).exports.add(20, 22))); },
};
if (!isMainThread) jobs[workerData.job]();
else {
  const start = (job, options) => new Worker(new URL(import.meta.url), { ...options, workerData: { job } });
  const textOf = async (stream) => { let all = ''; for await (const chunk of stream) all += chunk; return all; };
  const refused = (run) => { try { run(); } catch (error) { console.log(error.name, error.code, error.message); } };
  const p = start('prints', { stdout: true, stderr: true }); console.log(await Promise.all([textOf(p.stdout), textOf(p.stderr)]));
  await once(start('prints', { stderr: true }), 'exit'); // through this program's own output
  const c = start('copies', { stdin: true, stdout: true }), long = 'é'.repeat(300000); c.stdin.write(long); c.stdin.end('!'); console.log(await textOf(c.stdout) === `${long}!`);
  console.log((await once(start('empty'), 'message'))[0]);
  process.env.BEFORE = 'b'; process.env.GONE = 'g';
  const s = start('shares', { env: SHARE_ENV }); process.env.AFTER = 'a'; delete process.env.GONE; s.postMessage(0); console.log((await once(s, 'message'))[0], process.env.BY_WORKER);
  const h = start('hears'), first = once(h, 'message'); await postMessageToThread(h.threadId, { hello: 1 }); console.log((await first)[0]);
  await postMessageToThread(h.threadId, 'bad').catch((e) => console.log(e.code)); h.postMessage(0);
  const d = start('deaf'); for (const to of [d.threadId, 12345, threadId]) await postMessageToThread(to, 1).catch((e) => console.log(e.code)); d.postMessage(0);
  for (const job of ['fails', 'symbol', 'leaves']) { const w = start(job), exit = new Promise((r) => { w.once('exit', r); }), error = await new Promise((r) => { w.once('error', r); }); console.log(job, typeof error === 'symbol' ? error === Symbol.for('s') : [error.name, error.message, error.code, error.list, error.run], await exit, w.threadId, w.threadName); }
  for (const trackUnmanagedFds of [true, false]) { const w = start('opens', { trackUnmanagedFds }), [[fd]] = await Promise.all([once(w, 'message'), once(w, 'exit')]); try { fstatSync(fd); console.log('still open'); } catch (error) { console.log(error.code); } }
  console.log((await once(start('unsupported', { name: ' mine ' }), 'message'))[0]);
  const module = new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 7, 1, 96, 2, 127, 127, 1, 127, 3, 2, 1, 0, 7, 7, 1, 3, 97, 100, 100, 0, 0, 10, 9, 1, 7, 0, 32, 0, 32, 1, 106, 11]));
  const w = start('adds'); w.postMessage(module); console.log((await once(w, 'message'))[0]);
  for (const url of ['data:text/javascript,console.log("from a URL")', 'data:text/plain,x']) { const u = new Worker(new URL(url)); u.on('error', (e) => console.log(e instanceof Error)); console.log(await new Promise((r) => { u.once('exit', r); })); }
  console.log((await import('data:text/javascript;base64,ZXhwb3J0IGRlZmF1bHQgNDI=')).default, (await import('data:application/json,{"a":1}', { with: { type: 'json' } })).default);

  const { port1, port2 } = new MessageChannel(); console.log(port1, port1 instanceof MessagePort, port1.constructor === MessagePort);
  refused(() => MessagePort()); refused(() => MessageChannel()); refused(() => port1.postMessage(1, 5)); refused(() => port1.postMessage(1, [port1])); refused(() => port1.postMessage(new MessageChannel().port1));
  const twice = new ArrayBuffer(1); refused(() => port1.postMessage(1, [twice, twice])); markAsUntransferable(twice); refused(() => port1.postMessage(twice, [twice]));
  const kept = { a: 1 }; markAsUncloneable(kept); refused(() => port1.postMessage(kept));
  port2.once('note', (value) => console.log('note', value)); port2.emit('note', 5);
  port1.postMessage(undefined); port1.postMessage(null); console.log((await once(port2, 'message'))[0], (await once(port2, 'message'))[0]);
  const file = await open(new URL(import.meta.url)); port1.postMessage(file, [file]); const [moved] = await once(port2, 'message');
  console.log(file.fd, (await moved.readFile('utf8')) === (await readFile(new URL(import.meta.url), 'utf8'))); await moved.close(); await file.read().catch((e) => console.log(e.code, e.message));
  await new Promise((r) => { port1.close(r); }); console.log(inspect(port1), inspect(port2));
  const [b1, b2] = [new BroadcastChannel('b'), new BroadcastChannel('b')]; b1.postMessage('x'); console.log(b1, receiveMessageOnPort(b2), receiveMessageOnPort(b2)); b1.close(); b2.close(); refused(() => b1.postMessage(1));
}
