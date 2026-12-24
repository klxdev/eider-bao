// `experimentalDecorators` with `emitDecoratorMetadata`, as NestJS, TypeORM and Angular use them.
// The expected output is that of TypeScript's own compiler on Node.
import Main, { OnlyType, Service, Level, Color as Paint } from './types.ts';
import * as all from './types.ts';

const say = (...a: unknown[]) => console.log(...a);
const store = new Map<unknown, Map<unknown, Record<string, unknown>>>();
(Reflect as any).metadata = (name: string, value: unknown) => (target: any, key?: string) => {
  const own = store.get(target) ?? new Map();
  store.set(target, own);
  own.set(key, { ...own.get(key), [name]: value });
};
const names = (v: unknown): unknown => (Array.isArray(v) ? v.map(names) : typeof v === 'function' ? v.name : v);
const show = (target: object) => {
  for (const [key, all] of store.get(target) ?? []) say(' ', key ?? 'class', Object.entries(all).map(([k, v]) => `${k.slice(7)}=${JSON.stringify(names(v)) ?? 'undefined'}`).join(' '));
};

const note = (name: string) => {
  say('evaluate', name);
  return (target: any, key?: any, more?: any): any => say('apply', name, typeof target, String(key), typeof more === 'object' ? Object.keys(more).join() : more);
};
const Inject = (what: () => unknown) => (target: any, key: any, index: number) => say('inject', names(what()), typeof target, key, index);

type Id = string;
type Shape = { a: number };
interface Local { b: string }
enum Mode { On, Off }

@note('class 1') @note('class 2')
class Controller<T> {
  @note('static') static count = 3;
  @note('first') @note('second') first: string = 'x';
  @note('id') id!: Id;
  @note('many') many?: Service[];
  @note('mode') mode: Mode = Mode.Off;
  @note('level') level: Level | null = null;
  @note('paint') paint?: Paint;
  @note('date') date: Date | undefined;
  @note('union') union: string | number = 1;
  @note('texts') texts: 'a' | 'b' = 'a';
  @note('shape') shape!: Shape;
  @note('local') local!: Local;
  @note('generic') generic!: T;
  @note('map') map = new Map<string, Service>();
  @note('typed map') typed: Map<string, Service> = new Map();
  @note('spaced') spaced!: all.Service;
  @note('fn') fn: (a: string) => void = () => {};
  @note('partial') partial?: Partial<Shape>;
  constructor(private readonly service: Service, @Inject(() => Main) public main: Main, only?: OnlyType, ...rest: number[]) {}
  @note('method') method(@Inject(() => 'a') a: string, b?: OnlyType, @Inject(() => 'c') c: boolean = true): Promise<void> { return Promise.resolve(); }
  @note('waits') async waits() {}
  @note('none') none(): void {}
  @note('is') is(x: unknown): x is string { return true; }
  @note('getter') get value(): number { return 1; }
  params(@Inject(() => 'only') x: bigint, @Inject(() => 'two') @Inject(() => 'three') y: symbol) {}
  @note('last') static last(...all: Service[]) {}
  static self = () => Controller.count;
}
show(Controller.prototype);
show(Controller);
const c = new Controller<string>(new Service(), new Main());
say(Object.keys(c), Controller.self(), c.first);

// Decorators that change things
const twice = (_: any, __: string, d: PropertyDescriptor) => { const f = d.value; d.value = function (...a: any[]) { return f.apply(this, a) * 2; }; };
const sealed = (C: any) => class extends C { sealed = true; } as any;
const tracked = (target: any, key: string) => {
  Object.defineProperty(target, key, { get() { return this[`_${key}`]; }, set(v) { this[`_${key}`] = `tracked ${v}`; }, configurable: true, enumerable: true });
};
@sealed
class Changed {
  @tracked name = 'n';
  @tracked empty?: string;
  @twice add(a: number, b: number) { return a + b; }
  static make() { return new Changed(); }
}
const changed = Changed.make() as any;
say(changed.name, changed.empty, changed.add(1, 2), changed.sealed);
changed.empty = 'full';
say(changed.empty, Object.keys(changed));
class Fields { a?: string; b = 1; }
say('a' in new Fields(), 'b' in new Fields());
class Late {
  first = this.service.name; 'second one' = this.service.name + 2; #third = this.service.name; [`f${4}`] = () => this.service;
  before?: number;
  constructor(protected service: Service) { say('constructor', this.first, this['second one'], this.#third, Object.keys(this)); }
}
class Later extends Late {
  fifth = this.service.name + this.more;
  constructor(public more: string) { super(new Service()); say(this.fifth); }
}
new Later('!');
export { Changed };
@note("default") export default class Default {}
