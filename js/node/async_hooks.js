// node:async_hooks. The store follows `run`, timers, immediates, process.nextTick and
// queueMicrotask. The engine cannot carry it over an `await` or a promise's `then`: after one,
// `getStore()` is undefined, and never the store of something else.
const { context } = globalThis.__bao_internal; // context.now: a Map of AsyncLocalStorage to store, or undefined
const within = (stores, run, self, args) => {
  const before = context.now;
  context.now = stores;
  try { return Reflect.apply(run, self, args); } finally { context.now = before; }
};
class AsyncLocalStorage {
  #default; #name;
  constructor({ defaultValue, name = '' } = {}) { this.#default = defaultValue; this.#name = name; }
  get name() { return this.#name; }
  getStore() { return context.now?.has(this) ? context.now.get(this) : this.#default; }
  run(store, callback, ...args) { return within(new Map(context.now).set(this, store), callback, undefined, args); }
  exit(callback, ...args) {
    const stores = new Map(context.now);
    stores.set(this, undefined);
    return within(stores, callback, undefined, args);
  }
  // Until this turn's code is over: what runs next may belong to something else.
  enterWith(store) {
    const before = context.now, stores = context.now = new Map(before).set(this, store);
    context.later(() => { if (context.now === stores) context.now = undefined; });
  }
  disable() { if (context.now?.has(this)) { context.now = new Map(context.now); context.now.delete(this); } }
  static bind(callback) { const stores = context.now; return function (...args) { return within(stores, callback, this, args); }; }
  static snapshot() { const stores = context.now; return (callback, ...args) => within(stores, callback, undefined, args); }
}
let lastId = 1;
class AsyncResource {
  #stores = context.now; #id = ++lastId;
  constructor(type) { this.type = type; }
  runInAsyncScope(callback, self, ...args) { return within(this.#stores, callback, self, args); }
  bind(callback) { const resource = this; return function (...args) { return resource.runInAsyncScope(callback, this, ...args); }; }
  static bind(callback, type) { return new AsyncResource(type ?? callback.name).bind(callback); }
  emitDestroy() { return this; }
  asyncId() { return this.#id; }
  triggerAsyncId() { return 1; }
}
module.exports = {
  AsyncLocalStorage, AsyncResource, executionAsyncId: () => 1, triggerAsyncId: () => 0, executionAsyncResource: () => ({}),
  createHook: () => ({ enable() { return this; }, disable() { return this; } }), // never called
};
