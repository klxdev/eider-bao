// node:domain: errors of functions, timers, emitters and files; the output is the same as Node's.
const domain = require('node:domain'), EventEmitter = require('node:events'), fs = require('node:fs');
const run = (name, task) => new Promise((done) => {
  const d = domain.create();
  d.on('error', (error) => { console.log(name, error.message, error.domain === d, error.domainThrown, process.domain === d); done(); });
  d.run(task, d);
});
(async () => {
  await run('timer', () => setTimeout(() => { throw new Error('a'); }, 1));
  await run('tick', () => process.nextTick(() => { throw new Error('b'); }));
  await run('file', () => fs.stat(__filename, () => { throw new Error('c'); }));
  await run('emitter', () => { const emitter = new EventEmitter(); setImmediate(() => emitter.emit('error', new Error('d'))); });
  await run('intercept', () => fs.readFile('/nothing/here', process.domain.intercept(() => console.log('never'))));
  const d = domain.create();
  console.log(d.bind(() => process.domain === d)(), process.domain === d, d.run((a, b) => a + b, 1, 2));
})();
