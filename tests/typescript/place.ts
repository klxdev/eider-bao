interface A {
  a: number;
}

function deep<T extends A>(x: T): never { type Local = A; throw new Error(`at ${(x as A).a}`); }
enum E { X,
  Y }
class P { constructor(private readonly p: number) {} run(): void { deep({ a: E.Y + this.p }); } }
try { new P(1).run(); } catch (e) { console.log((e as Error).stack!.split('\n').filter((l) => l.includes('place.ts')).slice(0, 2).map((l) => l.replace(/^.*\/(place\.ts:\d+):\d+\)?$/, '$1')).join(' ')); }
