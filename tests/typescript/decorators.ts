// Standard decorators. The expected output is that of TypeScript's own compiler on Node.
const log: unknown[] = [];
const say = (...a: unknown[]) => console.log(...a);
const note = (name: string) => {
  say('evaluate', name);
  return (value: any, context: any): any => {
    say('apply', name, context.kind, String(context.name), context.static, context.private, typeof value, Object.keys(context.access ?? {}).join());
    context.addInitializer(function (this: any) { say('initialize', name, typeof this === 'function' ? 'class' : 'object'); });
  };
};

@note('class 1') @note('class 2')
class Order<T> {
  @note('field 1') @note('field 2') a: number = (say('value a'), 1);
  @note('static field') static b = (say('value b'), 2);
  @note('method') m(x: T): T { return x; }
  @note('static method') static async s(): Promise<number> { return 3; }
  @note('getter') get g() { return 4; }
  @note('setter') set g(v: number) { say('set', v); }
  @note('accessor') accessor c: string = 'c';
  @note('private field') #p = 5;
  @note('private method') #q() { return this.#p; }
  @note('private getter') get #r() { return 6; }
  @note('private accessor') accessor #t = 7;
  @note('static private') static #u = 8;
  @note(`computed ${say('key') ?? ''}`) ['com' + 'puted']() { return 9; }
  constructor() { say('constructor'); }
  all() { return [this.#p, this.#q(), this.#r, this.#t, Order.#u]; }
}
const o = new Order<number>();
say(o.a, o.m(1), Order.b, o.g, o.c, o.all(), Object.keys(o), (o as any).computed());
Order.s().then((v) => say('later', v));

// What they can change
const double = (f: any, c: any) => function (this: any, ...a: any[]) { return f.apply(this, a) * 2; };
const plus = (n: number) => (_: undefined, c: ClassFieldDecoratorContext) => (v: number) => v + n;
const bound = (_: any, c: any) => c.addInitializer(function (this: any) { this[c.name] = this[c.name].bind(this); });
const watched = (v: any, c: any) => ({
  get(this: any) { log.push(`get ${String(c.name)}`); return v.get.call(this); },
  set(this: any, x: any) { log.push(`set ${String(c.name)} ${x}`); v.set.call(this, x); },
  init: (x: any) => x ?? 'nothing',
});
class Changed {
  @plus(1) @plus(10) n = 100;
  @plus(5) 'with space' = 1;
  @plus(5) 42 = 1;
  @double twice(x: number) { return x; }
  @double static twice(x: number) { return x + 1; }
  @double get four() { return 2; }
  @bound me() { return this; }
  @watched accessor w: string | undefined;
  @watched static accessor sw = 'static';
  @double #secret(x: number) { return x + this.n; }
  secret() { return this.#secret(1); }
  @watched accessor #hidden = 1;
  hidden() { return ++this.#hidden; }
}
const c = new Changed();
const { me } = c;
say(c.n, c['with space'], c[42], c.twice(4), Changed.twice(4), c.four, me() === c, c.secret(), c.hidden());
c.w = 'x';
say(c.w, Changed.sw, log);
say(c.twice.name, Object.getOwnPropertyNames(Changed.prototype));

// A class that is replaced, seen from its inside
const registry = new Map<string, unknown>();
function register(name: string) {
  return <C extends abstract new (...a: any[]) => object>(target: C, context: ClassDecoratorContext<C>) => {
    abstract class Registered extends target { registered = name; }
    registry.set(name, Registered);
    return Registered;
  };
}
@register('thing') export class Thing {
  static made = 0;
  static make() { return new Thing(); }
  self() { return Thing; }
}
say(registry.get('thing') === Thing, (Thing.make() as any).registered, new Thing().self() === Thing, Thing.made);

// Access from the outside, expressions, names, inheritance
let access: any;
const keep = (_: any, c: any) => { access = c.access; };
class Private { @keep #x = 1; x() { return this.#x; } }
const p = new Private();
access.set(p, 9);
say(access.get(p), p.x(), access.has(p), access.has({}));
const Named = class { @plus(1) x = 1; };
const Decorated = @((c: any, x: any) => say('expression', x.name)) class Inner { static y = Inner.name; };
say(Named.name, new Named().x, Decorated.name, Decorated.y);
const mix = (B: new () => object, n: number) => class extends B { @plus(n) v = 0; w = super.toString(); };
const [M1, M2] = [mix(Object, 1), mix(Object, 2)];
say(new M1().v, new M2().v, new M1().v, new M1().w);
class Base { m() { return 'base'; } }
class Derived extends Base { @((f: any) => function (this: any) { return f.call(this) + '!'; }) override m() { return super.m() + ' derived'; } }
say(new Derived().m());

// `accessor` without decorators
class Plain {
  accessor a = 1; static accessor b = 2; accessor #c = 3;
  accessor [`d${1}`]: number = 4;
  accessor e
  c() { return this.#c++ + this.#c; }
}
const plain = new Plain();
plain.a++;
say(plain.a, Plain.b, plain.c(), (plain as any).d1, plain.e, Object.keys(plain));

// Mistakes
const fails = (f: () => unknown) => { try { f(); say('no error'); } catch (e) { say((e as Error).name); } };
fails(() => { class A { @((() => 1) as any) m() {} } });
fails(() => { class A { @(1 as any) m() {} } });
fails(() => { let add: any; class A { @((_: any, c: any) => { add = c.addInitializer; }) m() {} } add(() => {}); });
@note('last') export default class Last { @plus(1) z = 1; }
