import { helper, state } from './shared.mjs';
const { a, ...others } = { a: 1, x: 2 }, [b = 5] = [];
var loop = 0;
for (var i = 0, n = 3; i < n; i++) loop += i;
for (var key in { k: 1 }) loop += key;
for (var { v } of [{ v: 7 }]) loop += v;
if (loop) { var big = helper(b); }
let unset;
class Late { self() { return Late === globalThis.late; } }
globalThis.late = Late;
export { a, b, others as rest, loop, Late, big };
export default () => [typeof unset, i, state.runs];
