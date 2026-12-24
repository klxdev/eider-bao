// What --minify rewrites must do the same. Each line is a rule or an exception to one.
const log = [], say = (x) => (log.push(x), x), t = (x) => say(x), show = (name, ...values) => console.log(name, ...values, log.splice(0).join());
function ifs(a, b) { if (a) { if (b) { t('both'); } } if (!a) t('not a'); else { t('a'); t('and'); } if (a) { } else t('empty'); if (a && !!b) { return 'x'; } else if (b) { return 'y'; } return 'z'; }
show('if', ifs(1, 1), ifs(1, 0), ifs(0, 1), ifs(0, 0));
function dangling(a, b) { if (a) { if (b) t(1); } else t(2); if (a) { for (;;) { if (b) break; else break; } } else { t(3); } }
dangling(0, 0); dangling(1, 0); dangling(1, 1); show('else');
function kinds(x) { if (typeof x === 'undefined') return 'none'; if (typeof x !== 'string' && !(typeof x === 'number')) return 'other'; return typeof x == 'string' ? true : false; }
show('typeof', kinds(), kinds(''), kinds(1), kinds(null), kinds(Symbol.iterator), typeof notThere === 'undefined', !(typeof notThere === 'undefined'), typeof notThere !== 'undefined');
const bool = (x) => x ? true : false, not = (x) => x ? false : true, same = (x, y) => x ? x : y, differs = (x) => x !== 1 ? 'no' : 'yes';
show('choice', bool('a'), bool(0), not('a'), not(0), same(0, 'y'), same('x', 'y'), differs(1), differs(2));
function assign(a) { let x; if (a) x = t('one'); else x = t('two'); return x; }
show('assign', assign(1), assign(0));
function once(o) { const m = o?.a; return m.b; }
try { once(null); } catch (e) { show('optional', e instanceof TypeError); }
function order() { let first = t('first'); return [t('second'), first]; }
function direct() { let first = t('first'); return [first, t('second')]; }
function calls(o) { const f = o.f; return f(); }
function made() { const C = pick(); return new C(1); }
function pick() { return class { constructor(n) { this.n = n; } }; }
show('variables', order(), direct(), calls({ f() { return this === undefined; } }), made().n);
function* gen() { const x = yield 1; return x; }
const g = gen(); g.next(); show('yield', g.next('sent').value);
const waits = async () => { const x = await Promise.resolve({ v: 5 }); return x.v; };
show('await', await waits());
function loops() { let n = 0; for (const x of [1, 2, 3]) { if (x === 2) { continue; } n += x; } while (n < 10) { n++; if (n > 8) { break; } } do { n++; } while (n < 12); for (;;) { n++; break; } outer: for (const a of [1, 2]) { for (const b of [1, 2]) { if (b === 2) continue outer; n += a * b; } } return n; }
show('loops', loops());
const closures = []; for (let i = 0; i < 3; i++) { const j = i; closures.push(() => j); } show('closures', closures.map((f) => f()));
function dead(a) { if (a) { return hoisted(); t('never'); } function hoisted() { return later; } var later = 1; return later; }
show('dead', dead(1), dead(0));
function block(a) { { let a = 2; t(a); } { t(a); } switch (a) { case 1: { t('case'); break; } case 2: t('two'); default: { const a = 9; t(a); } } return a; }
show('block', block(1), block(2));
const constant = 1; try { constant = 2; } catch (e) { show('constant', e.constructor.name, constant); }
const o = { 'a': 1, 'b-c': 2, 'if': 3, undefined, '__proto__': null, 1000: 'k' }; show('keys', o['a'], o['b-c'], o['if'], 'undefined' in o, Object.getPrototypeOf(o), o['a'].toFixed(1), o[1e3]);
class K { 'constructor'() { this.x = 1; } 'get'() { return 'get'; } static 'name' = 'named'; 'static' = 3; } show('class', new K().x, new K().get(), K.name, new K().static);
show('numbers', 0.5, 1000, 1200000, 0xff, 0xffffffff, 1000..toString(), (1000).toFixed(1), 100, 0x10, 5 ? .5 : 1, -0.25, 1_000);
show('values', undefined, Infinity, -Infinity, [undefined].length, Infinity === 1 / 0, void t('void'));
const arrow = () => { return { a: 1 }; }, seq = () => { t(1); return t(2); }, empty = () => { }, strict = function () { 'use strict'; return this; };
show('arrows', arrow().a, seq(), empty(), strict());
function late() { try { throw 1; } catch (unused) { return 'caught'; } finally { t('finally'); } }
show('try', late());
function comma() { t(1), t(2); if (t(0) || t(3)) t(4); for (let i = (t(5), 0); i < 1; i++); return void 0; }
show('comma', comma());
const nullish = (a, b, c) => (a ?? b) || c, and = (a, b, c) => a && (b && c), or = (a, b, c) => (a || b) && c; show('logic', nullish(null, 0, 'c'), and(1, 2, 3), or(0, 1, 2), !(1 && 0), !!(1 && 2));
function joined() { var a = 1; var b = 2; if (a) var c = 3; var d = 4; let e; let f = 5; const h = 6; return [a, b, c, d, e, f, h]; }
show('joined', ...joined());
function shadowed(undefined) { return undefined; } show('shadow', shadowed(7));
const { x: px = undefined, ...others } = { y: 1 }; show('pattern', px, others);
function inside(a) { if (a) { t('in'); return; } t('out'); } inside(1); inside(0); show('return');
var self = function () { return typeof self; }; show('self', self());
function thrown(a) { t('before'); if (!a) { t('x'); throw new Error('thrown'); } return a; } try { thrown(0); } catch (e) { show('throw', e.message); }
function braces(a) { if (a) { t(1); var b = 1; } var c = 2; { let d = 3; t((() => d)()); var e = 4; } var f = 5; return [b, c, e, f]; } show('braces', ...braces(1));
