// What TypeScript compiles rather than erases.
import Thing, { type Page, helper } from './types.ts';
import { Page as Other } from './types.ts'; // only a type, though it does not say so
import * as unused from './types.ts';

enum Plain { A, B, C = 10, D, E = A | D, F = 'f'.length }
enum Text { Up = 'UP', Down = `down`, Both = Up + '/' + Down, 'with space' = 'x' }
enum Mixed { No = 0, Yes = 'YES' }
enum Mixed { More = 5 }
const enum Fast { One = 1, Two }
declare enum Gone { X }
console.log(JSON.stringify([Plain, Text, Mixed, Fast.Two]), Plain[11], Plain.E);
console.log(Object.keys(Text).join(), Text['with space']);

namespace Shapes {
  export interface Shape { area(): number }
  export const unit = 1;
  export let count = 0;
  const hidden = 'hidden';
  export class Square implements Shape {
    constructor(private readonly side: number) { count++; }
    area() { return this.side ** 2 * unit; }
  }
  export function make(side: number): Shape { return new Square(side); }
  export namespace Deep.Er { export const value = hidden + unit; }
  export enum Kind { Round, Flat }
}
namespace Shapes { export const second = 2; }
namespace OnlyTypes { export type T = string; export interface I { a: 1 } }
console.log(Shapes.make(3).area(), Shapes.count, Shapes.Deep.Er.value, Shapes.Kind.Flat, Shapes.second, 'hidden' in Shapes);
Shapes.count = 7;
new Shapes.Square(1);
console.log(Shapes.count, typeof (globalThis as any).OnlyTypes);
import Er = Shapes.Deep.Er;
console.log(Er.value);

function tag(this: void, x: string) { return x; }
namespace tag { export const version = '1.0'; }
console.log(tag('f'), tag.version);
namespace Same { export class Same { hi = 'member of the same name'; } }
console.log(new Same.Same().hi);

class Base { log: string[] = []; constructor(public name = 'base') { this.log.push('Base'); } }
class Derived extends Base {
  field = 'field';
  constructor(name: string, protected override readonly log2 = 'log2', private x?: number) {
    const local = name.toUpperCase();
    super(local);
    this.log.push(this.log2, String(this.x), this.field);
  }
  static #count = 0;
  static { this.#count = 3; }
  static get count() { return this.#count; }
}
const d = new Derived('derived');
console.log(d.name, d.log.join(), Derived.count, Object.keys(d).sort().join());

abstract class Animal {
  abstract readonly sound: string;
  abstract speak(): void;
  declare legs: number;
  [key: string]: unknown;
  get!: string
  set?: number
  static async = 1
  on(event: 'a'): this;
  on(event: 'b', x: number): this;
  on(event: string, x?: number): this { this.last = `${event}${x ?? ''}`; return this; }
}
class Cat extends Animal { sound = 'meow'; speak() { console.log(this.sound); } }
const cat = new Cat();
cat.speak();
console.log('legs' in cat, 'get' in cat, cat.on('b', 2).last);
console.log(new Thing<number>().value, helper);
