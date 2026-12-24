// What `import()` gives is left out where the program shows which names it uses.
import { all } from './all.mjs';
const { a, 'b c': bc, missing = 'none' } = await import('./plain.mjs');
console.log(a, bc, missing);
const ns = await import('./members.mjs');
console.log(ns.one, ns.add(1), typeof ns.nothing, ns.count, ns.next(), ns.count);
console.log((await import('./single.mjs')).default());
await import('./effect.mjs');
await import('./then.mjs').then(({ x }) => console.log('then', x));
await import('./then.mjs').then((m) => console.log(m.y.length));
// Here all of it must stay.
const whole = await import('./whole.mjs');
console.log(Object.keys(whole).join(), whole.a);
const { p, ...rest } = await import('./rest.mjs');
console.log(p, Object.keys(rest).join());
function own({ name }) { return name; }
const passed = await import('./passed.mjs');
console.log(own(passed), passed.other);
const thenable = await import('./thenable.mjs');
console.log(thenable.value);
console.log(all, (await import('./all.mjs')).all);
export const shown = await import('./shown.mjs');
console.log(shown.a);
import('./main-again.mjs').then(() => console.log(later().join()));
