// The order of process.nextTick, promises, timers and errors; the same as in Node.
const log = [], add = (what) => log.push(what);
Promise.resolve().then(() => add('promise 1')).then(() => add('promise 2'));
process.nextTick(() => { add('tick 1'); process.nextTick(add, 'tick 2'); queueMicrotask(() => add('microtask 1')); });
queueMicrotask(() => { add('microtask 2'); process.nextTick(add, 'tick 3'); });
process.on('uncaughtException', (error) => { add(error); process.nextTick(add, 'tick of the listener'); });
setTimeout(() => { process.nextTick(() => { throw 'an error'; }); process.nextTick(add, 'after it'); }, 30);
(async () => { for (let i = 0; i < 2; i++) { process.nextTick(add, `tick in async ${i}`); await null; add(`async ${i}`); } })();
setTimeout(() => { add('timer 1'); Promise.resolve().then(() => add('promise')); process.nextTick(add, 'tick'); }, 10);
setTimeout(() => add('timer 2'), 10);
const { AsyncLocalStorage } = require('node:async_hooks'), store = new AsyncLocalStorage();
store.run('kept', () => process.nextTick(() => { add(store.getStore()); Promise.resolve().then(() => process.nextTick(() => add(`${store.getStore()} too`))); }));
process.nextTick(() => add(String(store.getStore())));
setTimeout(() => console.log(log.join('\n')), 60);
