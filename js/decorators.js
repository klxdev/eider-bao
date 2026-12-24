// Decorators, which the engine does not have yet. core/typescript.ei keeps a class in its place and
// adds calls to one of these objects: `el` where a decorated element has its name, `apply` at the
// start of the class, `init` and `after` around the value of a field.
const accept = (f) => {
  if (f !== undefined && typeof f !== 'function') throw new TypeError('A decorator must answer a function or undefined');
  return f;
};
const asKey = (name) => (typeof name === 'symbol' ? name : Reflect.ownKeys({ [name]: 0 })[0]);
// Methods and accessors before fields, and static elements first.
const RANK = (e) => (e.kind === 'field' ? 2 : 0) + (e.isStatic ? 0 : 1);

class Decorators {
  value; #decorators; #elements = []; #starts = []; #ends = []; #before; #target;
  constructor(decorators) { this.#decorators = decorators; }

  el(decorators, name, kind, isStatic, isPrivate) {
    const shown = isPrivate ? name : asKey(name);
    // A private element is made under a symbol, and taken away from there.
    const key = isPrivate ? Symbol(name) : shown;
    this.#elements.push({ decorators, name: shown, key, kind, isStatic, isPrivate, first: [], extra: [], found: {} });
    return key;
  }
  same(k) { return this.#elements[k].key; }

  #run(decorators, value, about, extra) {
    for (const decorator of decorators.toReversed()) {
      if (typeof decorator !== 'function') throw new TypeError('A decorator must be a function');
      let done = false;
      const context = { ...about, access: about.access && { ...about.access }, addInitializer(f) {
        if (done) throw new TypeError('Cannot add initializers after decoration has completed');
        if (typeof f !== 'function') throw new TypeError('An initializer must be a function');
        extra.push(f);
      } };
      if (!about.access) delete context.access;
      const answer = decorator(value(), context);
      done = true;
      about.took(answer);
    }
  }

  apply(target, access) {
    const parent = Object.getPrototypeOf(target);
    const metadata = Symbol.metadata ? Object.create(parent?.[Symbol.metadata] ?? null) : undefined;
    this.value = target;
    for (const [k, e] of [...this.#elements.entries()].sort(([, a], [, b]) => RANK(a) - RANK(b))) {
      const { name, key, kind } = e;
      const home = e.isStatic ? target : target.prototype;
      const now = kind === 'field' ? {} : Object.getOwnPropertyDescriptor(home, key);
      if (e.isPrivate) {
        delete home[key];
        for (const part of ['value', 'get', 'set']) {
          if (typeof now[part] === 'function') Object.defineProperty(now[part], 'name', { value: part === 'value' ? name : `${part} ${name}` });
        }
      }
      const reach = access[k] ?? { has: (o) => name in o, get: (o) => o[name], set: (o, v) => { o[name] = v; } };
      const part = kind === 'method' ? 'value' : kind === 'getter' ? 'get' : 'set';
      const about = { kind, name, static: e.isStatic, private: e.isPrivate, access: { has: reach.has }, metadata, took: undefined };
      if (kind !== 'setter') about.access.get = reach.get;
      if (kind === 'field' || kind === 'accessor' || kind === 'setter') about.access.set = reach.set;
      const took = (answer) => {
        if (kind === 'accessor') {
          if (answer === undefined) return;
          if (answer === null || typeof answer !== 'object') throw new TypeError('A decorator of an accessor must answer an object or undefined');
          now.get = accept(answer.get) ?? now.get;
          now.set = accept(answer.set) ?? now.set;
          if (accept(answer.init)) e.first.unshift(answer.init);
        } else if (accept(answer)) {
          if (kind === 'field') e.first.unshift(answer);
          else now[part] = answer;
        }
      };
      this.#run(e.decorators, () => (kind === 'field' ? undefined : kind === 'accessor' ? { get: now.get, set: now.set } : now[part]), hide(about, took), e.extra);
      if (kind === 'field') continue;
      if (e.isPrivate) e.found = now;
      else Object.defineProperty(home, key, now);
      if (kind !== 'accessor') (e.isStatic ? this.#ends : this.#starts).push(...e.extra);
    }
    const statics = this.#ends;
    this.#ends = [];
    if (this.#decorators.length) {
      this.#run(this.#decorators, () => this.value, hide({ kind: 'class', name: target.name, metadata }, (answer) => { if (accept(answer)) this.value = answer; }), this.#ends);
    }
    if (metadata) Object.defineProperty(this.value, Symbol.metadata, { value: metadata, writable: true, configurable: true, enumerable: true });
    this.#before = target !== this.value && Reflect.ownKeys(this.#target = target);
    for (const f of statics) f.call(this.value);
    return this.value;
  }
  // In a new object, before its fields.
  begin(object) { for (const f of this.#starts) f.call(object); }
  init(k, object, value) {
    for (const f of this.#elements[k].first) value = f.call(object, value);
    return value;
  }
  after(k, object) { for (const f of this.#elements[k].extra) f.call(object); }
  // What decorators made of a private element.
  get(k) { const { value, get } = this.#elements[k].found; return value ?? get; }
  set(k) { return this.#elements[k].found.set; }
  done() {
    // Static fields belong to the class that took this one's place.
    if (this.#before) {
      for (const key of Reflect.ownKeys(this.#target)) {
        if (this.#before.includes(key)) continue;
        Object.defineProperty(this.value, key, Object.getOwnPropertyDescriptor(this.#target, key));
        delete this.#target[key];
      }
    }
    for (const f of this.#ends) f.call(this.value);
  }
}
// `took` is not for the decorator to see.
const hide = (about, took) => Object.defineProperty(about, 'took', { value: took, enumerable: false });

// `experimentalDecorators` in tsconfig.json: what TypeScript's __decorate, __param and __metadata do.
class OldDecorators {
  value; #decorators; #members = []; #next;
  constructor(decorators) { this.#decorators = decorators; }
  add(decorators) { this.#next = decorators; }
  member(isStatic, key, isField, more) {
    this.#members.push({ isStatic, key, isField, own: this.#next, more });
    this.#next = undefined;
  }
  at(index, decorators) { return decorators.map((d) => (target, key) => d(target, key, index)); }
  meta(name, value) { return typeof Reflect.metadata === 'function' ? Reflect.metadata(name, value) : undefined; }
  // What a type is while the program runs: a class, or what an enum has; Object for the others.
  type(find) {
    let found;
    try { found = find(); } catch { return Object; }
    if (typeof found === 'function') return found;
    if (!found || typeof found !== 'object') return Object;
    const values = Object.values(found);
    if (values.length && values.every((v) => typeof v === 'string')) return String;
    return values.some((v) => typeof v === 'number' && typeof found[v] === 'string') && values.every((v) => typeof v === 'number' || typeof found[v] === 'number') ? Number : Object;
  }
  static #run(decorators, target, ...rest) {
    const list = decorators.filter(Boolean);
    if (typeof Reflect.decorate === 'function') return Reflect.decorate(list, target, ...rest);
    if (!rest.length) return list.reduceRight((value, d) => d(value) || value, target);
    const [key, descriptor] = rest;
    return list.reduceRight((value, d) => d(target, key, value) || value, descriptor);
  }
  end(target, more) {
    this.value = target;
    for (const which of [false, true]) {
      for (const { isStatic, key, isField, own, more } of this.#members) {
        if (isStatic !== which) continue;
        const home = isStatic ? target : target.prototype;
        const list = [...(own?.() ?? []), ...more()];
        const result = OldDecorators.#run(list, home, key, isField ? undefined : Object.getOwnPropertyDescriptor(home, key));
        if (result) Object.defineProperty(home, key, result);
      }
    }
    if (this.#decorators || more) this.value = OldDecorators.#run([...(this.#decorators?.() ?? []), ...(more?.() ?? [])], target) || target;
    return this.value;
  }
}
Object.defineProperties(globalThis, {
  __bao_decorate: { value: (decorators) => new Decorators(decorators) },
  __bao_decorate_old: { value: (decorators) => new OldDecorators(decorators) },
});
