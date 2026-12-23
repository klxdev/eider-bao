// Types in every place they can be, next to JavaScript that looks like them.
type Fn<T = unknown> = <const U extends T>(x: U, ...rest: any[]) => x is U & T;
interface Box<T> extends Array<T> { readonly [Symbol.iterator]: any; new (x: T): Box<T>; <K>(k: K): K }
declare const missing: unique symbol;
declare function nothing(): never;
declare module 'nowhere' { export const x: number; }
declare global { interface Window { a: 1 } }
export {};

const id = <T,>(x: T): T => x;
const pair = <A, B extends A = A>(a: A, b: B): [A, B] => [a, b];
const later = async <T>(x: Promise<T>): Promise<Awaited<T>> => await x;
const guard = (x: unknown): x is string => typeof x === 'string';
function check(x: unknown): asserts x is number { if (typeof x !== 'number') throw new TypeError('no'); }
const f = (x?: number, { a, b: [c = 1] = [] }: { a?: number; b?: number[] } = {}, ...r: string[]): string => `${x}${a}${c}${r}`;
console.log(id<string>('id'), pair(1, 2).join(), await later(Promise.resolve('later')), guard(''), f(1, {}, 'z'));
check(1);

let a = 1, b = 2, c = 3, g = (x: any) => x;
console.log(a < b, b > c, (a < b) as any > (c as any), g(a < b, ), [a < b, c > 1].length, a<b||b>c);
console.log(g<number>(4), new Map<string, Map<string, number>>([['k', new Map<string, number>()]]).size, new Set<number>().size);
console.log(((x) => x as number satisfies number)(5)!, (<any>'cast').length, (() => <{ n: number }>{ n: 1 })().n);

const yes = a ? (b) : c;
const arrow = a ? (x: number) => x : (y: number): number => y;
const nested = a ? (b) ? 'x' : 'y' : (c);
const typed = a ? (b): number => b : c;
console.log(yes, arrow(9), nested, typeof typed);

const type = 'type', of = 'of', as = 'as', declare = 1, namespace = 2, abstract = 3, readonly = 4, satisfies = 5, is = 6, keyof = 7;
console.log(type, of, as, declare + namespace + abstract + readonly + satisfies + is + keyof);
const o = { type, get: 1, set: 2, async: 3, static: 4, get x() { return 5; }, async *y() {}, public: 6, 'q-r'() { return 7; }, [`k${1}`]: 8, async<T>(x: T) { return x; } };
console.log(Object.keys(o).join(), o.type, await o.async(1));

const long = a as number
;[1, 2].forEach((x) => { a += x; })
let cast = b as unknown
(function () { a += 100; })()
type Between = string
(() => { a += 1000; })()
console.log(a, long, cast)

const wide = (
  x: number,
): {
  y: number;
} => ({ y: x });
const chain = (cb: (x: number) => (y: string) => void): ((z: number) => number) => (z) => z + 1;
console.log(wide(3).y, chain(() => () => {})(1));
type C1<T> = T extends [infer H extends string, ...infer R] ? H : T extends (infer U extends number)[] ? U : never;
type Tpl = `a${string}b${`${number}`}`; type M = { readonly [K in keyof Box<1> as `x${K & string}`]-?: Box<1>[K] };
type Ctor = abstract new (...a: any[]) => object; type G = typeof import('./types.ts'); type Q = (typeof o)['type'][];
let u: undefined | null | (() => void)[] | { a: 1 }['a'] | -1 = null;
let definite!: string; for (const k of <string[]>['loop']) definite = k;
try { throw new Error('caught'); } catch (e: unknown) { console.log((e as Error).message, u, definite!); }
label: for (let i = 0 as number; i < 3; i++) { if (i === 1) break label; }
console.log(/[/]\/<T>/g.test('//<T>'), 4 / 2 / 1, `${`<${a as number}>`}`, o?.type!.length, "é💳" + 1 as string);
switch (a as number) { case 1: default: { type Inner = 1; console.log('switch'); } }
class K<in out T> { private a?: T; protected static readonly b: number = 2; public c = <T,>(x: T) => x; #d!: T; constructor(); constructor(x?: T) { this.a = x; } has(o: object) { return #d in o; } }
console.log(K.b, new K<number>().c(1), new K().has(new K()));
export type { Fn }; export { type Box, id as renamed };
