// Modules that run on demand, cycles, live bindings and names that clash, each in one program.
import * as flat from './values.mjs';
import { one as uno, counter, up } from './values.mjs';
import def, { Shape } from './classes.mjs';
import cjs, { named } from './common.cjs';
export { late } from './cycle-a.mjs';
const one = 'main';
function shadow(counter, uno$1) { return [counter, uno, uno$1, flat.one]; }
console.log(one, uno, shadow(1, 2), counter);
up(); up();
console.log(counter, flat.counter, Object.keys(flat).join());
console.log(new Shape(3).area(), typeof def, Shape.made.length);
console.log(cjs.named === named, named, cjs.where);
const { late, fromB } = await import('./cycle-a.mjs');
console.log(late(), fromB());
const lazy = await import('./lazy.mjs');
console.log(lazy.default(), lazy.a, lazy.b, lazy.rest, lazy.loop, new lazy.Late().self(), lazy.big);
console.log(await import('./lazy.mjs') === lazy, (await import('./only-functions.mjs')).f(20));
console.log((await import('./waits.mjs')).value, Object.keys(await import('./star.mjs')).filter((k) => k !== 'module.exports').sort().join());
