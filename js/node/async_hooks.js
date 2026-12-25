// node:async_hooks. The store follows `run`, promises and `await` (the engine does that), timers,
// immediates, process.nextTick and queueMicrotask. Hooks hear of AsyncResource, timers, immediates,
// process.nextTick and the callbacks of node:fs, but not of promises and sockets.
const { context, check } = globalThis.__bao_internal; // context.now: a Map of AsyncLocalStorage to store, or undefined
const within = (stores, run, self, args) => {
  const before = context.now;
  context.now = stores;
  try { return Reflect.apply(run, self, args); } finally { context.now = before; }
};

// ---- What runs now: its number, the number of what caused it, and its resource
let lastId = 1, now = { id: 1, cause: 0, resource: {} };
const kinds = ['init', 'before', 'after', 'destroy', 'promiseResolve'];
let hooks = []; // replaced when it changes, as a hook may change it
// An error in a hook ends the program: nothing that runs could answer for it.
const call = (kind, ...args) => {
  for (const hook of hooks) {
    if (!hook[kind]) continue;
    try { Reflect.apply(hook[kind], hook, args); } catch (error) {
      hooks = [];
      require('fs').writeSync(2, `${error?.stack ?? `Error: ${String(error)}`}\n`);
      process.exit(1);
    }
  }
};
const enter = (id, cause, resource, run, self, args) => {
  const outer = now;
  now = { id, cause, resource };
  call('before', id);
  try { return Reflect.apply(run, self, args); } finally { now = outer; call('after', id); }
};
// The same for the event loop's callbacks. One that fails is over only when its error has been dealt with.
let failed = [];
const enterTurn = (id, cause, resource, run, self, args) => {
  const outer = now;
  now = { id, cause, resource };
  call('before', id);
  let ended = false;
  try {
    const result = Reflect.apply(run, self, args);
    ended = true;
    return result;
  } finally {
    if (ended) { now = outer; call('after', id); } else failed.push({ id, outer });
  }
};
const settle = () => { for (const { id, outer } of failed.splice(0)) { now = outer; call('after', id); } };
const gone = (id) => { if (hooks.some((hook) => hook.destroy)) Promise.resolve().then(() => call('destroy', id)); };

// For the prelude, while there are hooks: `callback` as something of its own
const ids = new WeakMap();
const wrap = (type, resource, callback, once) => {
  const id = ++lastId, cause = now.id;
  ids.set(resource, id);
  call('init', id, type, cause, resource);
  return function (...args) {
    try { return enterTurn(id, cause, resource, callback, this, args); } finally { if (once) drop(resource); }
  };
};
const drop = (resource) => { const id = ids.get(resource); if (id !== undefined && ids.delete(resource)) gone(id); };
// Something that is there for a while; answers what to call when it is gone.
const madeOne = (type, resource) => { const id = ++lastId; ids.set(resource, id); call('init', id, type, now.id, resource); return () => drop(resource); };
const watch = () => { globalThis.__bao_internal.hooks = hooks.length ? { wrap, drop, settle, made: madeOne } : null; };

class AsyncHook {
  constructor(callbacks) { for (const kind of kinds) this[kind] = callbacks[kind]; }
  enable() { if (!hooks.includes(this)) { hooks = [...hooks, this]; watch(); } return this; }
  disable() { hooks = hooks.filter((hook) => hook !== this); watch(); return this; }
}
const createHook = (callbacks) => {
  for (const kind of kinds) if (callbacks[kind] !== undefined && typeof callbacks[kind] !== 'function') throw check.make(TypeError, 'ERR_ASYNC_CALLBACK', `hook.${kind} must be a function`);
  return new AsyncHook(callbacks);
};

const forgotten = new FinalizationRegistry((state) => { if (!state.destroyed) gone(state.id); });
class AsyncResource {
  #stores = context.now; #cause; #state;
  constructor(type, options = {}) {
    check.string(type, 'type');
    const cause = typeof options === 'number' ? options : options.triggerAsyncId ?? now.id;
    if (!Number.isSafeInteger(cause) || cause < -1) throw check.make(RangeError, 'ERR_INVALID_ASYNC_ID', `Invalid triggerAsyncId value: ${cause}`);
    if (hooks.length && !type) throw check.make(TypeError, 'ERR_ASYNC_TYPE', `Invalid name for async "type": ${type}`);
    this.#cause = cause;
    this.#state = { id: ++lastId, destroyed: false };
    call('init', this.#state.id, type, cause, this);
    if (!options.requireManualDestroy && hooks.some((hook) => hook.destroy)) forgotten.register(this, this.#state);
  }
  runInAsyncScope(callback, self, ...args) { return enter(this.#state.id, this.#cause, this, within, undefined, [this.#stores, callback, self, args]); }
  bind(callback, self) {
    check.function(callback, 'fn');
    const resource = this, bound = self === undefined ? function (...args) { return resource.runInAsyncScope(callback, this, ...args); } : (...args) => resource.runInAsyncScope(callback, self, ...args);
    return Object.defineProperty(bound, 'length', { value: callback.length, configurable: true });
  }
  static bind(callback, type, self) { return new AsyncResource(type || callback?.name || 'bound-anonymous-fn').bind(callback, self); }
  emitDestroy() { this.#state.destroyed = true; gone(this.#state.id); return this; }
  asyncId() { return this.#state.id; }
  triggerAsyncId() { return this.#cause; }
}

class Scope {
  #storage; #before; #over = false;
  constructor(storage, store) { this.#storage = storage; this.#before = storage.getStore(); storage.enterWith(store); }
  dispose() {
    if (this.#over) return;
    this.#over = true;
    this.#storage.enterWith(this.#before);
  }
  [Symbol.dispose]() { this.dispose(); }
}
class AsyncLocalStorage {
  #default; #name;
  constructor(options = {}) {
    check.object(options, 'options');
    this.#default = options.defaultValue;
    this.#name = options.name === undefined ? '' : `${options.name}`;
  }
  get name() { return this.#name; }
  getStore() { return context.now?.has(this) ? context.now.get(this) : this.#default; }
  // What the callback enters in other storages stays.
  run(store, callback, ...args) {
    const before = this.getStore();
    if (Object.is(before, store)) return Reflect.apply(callback, null, args);
    this.enterWith(store);
    try { return Reflect.apply(callback, null, args); } finally { this.enterWith(before); }
  }
  exit(callback, ...args) { return this.run(undefined, callback, ...args); }
  // Until the job that runs now is over, and in all that it starts.
  enterWith(store) { context.now = new Map(context.now).set(this, store); }
  withScope(store) { return new Scope(this, store); }
  disable() { if (context.now?.has(this)) { context.now = new Map(context.now); context.now.delete(this); } }
  static bind(callback) { return AsyncResource.bind(callback); }
  static snapshot() { return AsyncLocalStorage.bind((callback, ...args) => callback(...args)); }
}
module.exports = {
  AsyncLocalStorage, createHook, executionAsyncId: () => now.id, triggerAsyncId: () => now.cause, executionAsyncResource: () => now.resource, AsyncResource,
};
