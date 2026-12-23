// Immediates run after the module and its microtasks, and take turns with other events.
const log = [];
setImmediate((x) => {
  log.push(`immediate ${x}`);
  queueMicrotask(() => log.push('its microtask'));
  setImmediate(() => log.push('set by an immediate'));
}, 1);
setImmediate(() => log.push('immediate 2'));
clearImmediate(setImmediate(() => log.push('cleared')));
clearImmediate(undefined);
const later = setImmediate(() => log.push('cleared by an immediate'));
setImmediate(() => {}), clearImmediate(later);
queueMicrotask(() => log.push('microtask'));
log.push('module');
await new Promise((resolve) => setTimeout(resolve, 20));
console.log(log.join('\n'));

// An endless chain of immediates holds up neither timers nor finished operations.
let rounds = 0, on = true;
const spin = () => { rounds++; if (on) setImmediate(spin); };
spin();
await new Promise((resolve) => setTimeout(resolve, 5));
await (await import('node:fs/promises')).readFile(import.meta.filename);
on = false;
console.log('others got a turn:', rounds > 1);

let runs = 0;
const t = setTimeout(() => runs++, 5);
await new Promise((resolve) => setTimeout(resolve, 20));
t.refresh();
await new Promise((resolve) => setTimeout(resolve, 20));
clearTimeout(t);
t.refresh();
await new Promise((resolve) => setTimeout(resolve, 20));
console.log('refresh runs it again, unless cleared:', runs);
setImmediate(() => console.log('an immediate keeps the program alive'));
