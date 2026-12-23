// Order: this module, its microtasks, then timers by when they are due.
const log = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
setTimeout(() => log.push('30'), 30);
setTimeout((a, b) => {
  log.push(`10 ${a}${b}`);
  Promise.resolve().then(() => log.push('microtask of 10'));
}, 10, 'x', 'y');
setTimeout(() => log.push('10 again'), 10);
setTimeout(() => log.push('no delay'));
clearTimeout(setTimeout(() => log.push('cleared'), 5));
const byId = Number(setTimeout(() => log.push('cleared by id'), 5));
clearTimeout(byId);
clearTimeout(undefined); clearTimeout(12345); clearTimeout('nonsense');
const late = setTimeout(() => log.push('cleared by an earlier timer'), 15);
setTimeout(() => clearTimeout(late), 12);
let ticks = 0;
const interval = setInterval(() => { if (++ticks === 3) { clearInterval(interval); log.push('3 ticks'); } }, 15);
Promise.resolve().then(() => log.push('microtask'));
log.push('module');
await sleep(100);
console.log(log.join('\n'));

// A delay counts from the call, also when the script stays busy after it.
const from = Date.now();
const waited = sleep(60);
while (Date.now() - from < 50);
await waited;
const took = Date.now() - from;
console.log('busy:', took >= 59 && took < 100 ? 'about 60 ms' : `${took} ms`);

const t = setTimeout(() => console.log('an unref timer must not run'), 5000).unref();
console.log('hasRef:', t.hasRef(), t.ref().hasRef(), t.unref().hasRef());
setInterval(() => {}, 5000).unref();
setTimeout(() => console.log('runs after the module has finished'), 10);
