// node:events. EventEmitter is a function, not a class: older packages call it on their objects.
const captureRejectionSymbol = Symbol.for('nodejs.rejection'), errorMonitor = Symbol('events.errorMonitor');
const { check: checks, inspect, tellAborted } = globalThis.__bao_internal;
const check = (listener) => { checks.function(listener, 'listener'); };
const checkMost = (n, name) => checks.number(n, name, 0);
let defaultMost = 10, captureAll = false;

function EventEmitter(options) { EventEmitter.init.call(this, options); }
EventEmitter.init = function (options) { // node:domain puts one of its own there
  if (!Object.hasOwn(this, '_events') || !this._events) this._events = Object.create(null);
  this._maxListeners ??= undefined;
  if (options?.captureRejections !== undefined) capturing.set(this, checks.boolean(options.captureRejections, 'options.captureRejections'));
};
const capturing = new WeakMap();
// What a listener's promise was rejected with goes to the emitter's own method or to `error`.
const rejected = (emitter, error, name, args) => {
  if (typeof emitter[captureRejectionSymbol] === 'function') return emitter[captureRejectionSymbol](error, name, ...args);
  const before = capturing.get(emitter);
  capturing.set(emitter, false); // a listener of `error` that fails is not told of itself
  try { emitter.emit('error', error); } finally { capturing.set(emitter, before); }
};
const listOf = (emitter, name) => { const list = emitter._events?.[name]; return list === undefined ? [] : typeof list === 'function' ? [list] : list; };
const add = (emitter, name, listener, first) => {
  check(listener);
  emitter._events ??= Object.create(null);
  if (emitter._events.newListener) emitter.emit('newListener', name, listener.listener ?? listener);
  const list = listOf(emitter, name);
  // Lists are replaced, not changed, so that an emit in progress keeps its own.
  // One alone is there without a list: some packages look.
  emitter._events[name] = !list.length ? listener : first ? [listener, ...list] : [...list, listener];
  const most = mostOf(emitter);
  if (most > 0 && list.length + 1 > most && !list.warned) {
    process.emitWarning(Object.assign(new Error(`Possible EventEmitter memory leak detected. ${list.length + 1} ${String(name)} listeners added to ${inspect(emitter, { depth: -1 })}. MaxListeners is ${most}. Use emitter.setMaxListeners() to increase limit`), { name: 'MaxListenersExceededWarning', emitter, type: name, count: list.length + 1 }));
  }
  if (most > 0 && list.length + 1 > most) emitter._events[name].warned = true;
  return emitter;
};
const once = (emitter, name, listener) => {
  check(listener);
  let fired = false; // it may be in the list of an emit in progress, although it is gone
  const wrapper = function (...args) {
    if (fired) return undefined;
    fired = true;
    emitter.removeListener(name, wrapper);
    return listener.apply(emitter, args);
  };
  wrapper.listener = listener;
  return wrapper;
};
const mostOf = (emitter) => emitter._maxListeners ?? defaultMost;
Object.assign(EventEmitter.prototype, {
  _events: undefined,
  _maxListeners: undefined,
  on(name, listener) { return add(this, name, listener, false); },
  prependListener(name, listener) { return add(this, name, listener, true); },
  once(name, listener) { return this.on(name, once(this, name, listener)); },
  prependOnceListener(name, listener) { return this.prependListener(name, once(this, name, listener)); },
  removeListener(name, listener) {
    check(listener);
    const list = listOf(this, name), at = list.findLastIndex((l) => l === listener || l.listener === listener);
    if (at < 0) return this;
    const rest = list.toSpliced(at, 1);
    if (rest.length) this._events[name] = rest.length === 1 ? rest[0] : rest;
    else Reflect.deleteProperty(this._events, name);
    if (this._events.removeListener) this.emit('removeListener', name, list[at].listener ?? listener);
    return this;
  },
  removeAllListeners(name) {
    if (!this._events) return this;
    if (this._events.removeListener) { // it is told of each, the last one first
      if (!arguments.length) {
        for (const key of Reflect.ownKeys(this._events)) if (key !== 'removeListener') this.removeAllListeners(key);
        this.removeAllListeners('removeListener');
        this._events = Object.create(null);
        return this;
      }
      for (const listener of listOf(this, name).toReversed()) this.removeListener(name, listener);
      return this;
    }
    if (!arguments.length) this._events = Object.create(null);
    else Reflect.deleteProperty(this._events, name);
    return this;
  },
  emit(name, ...args) {
    if (name === 'error' && this._events?.[errorMonitor]) this.emit(errorMonitor, ...args);
    const list = listOf(this, name);
    if (!list.length) {
      if (name !== 'error') return false;
      const [error] = args;
      if (error instanceof Error) throw error;
      let text;
      try { text = inspect(error); } catch { text = String(error); }
      throw Object.assign(new Error(`Unhandled error. (${text})`), { code: 'ERR_UNHANDLED_ERROR', context: error });
    }
    const capture = capturing.get(this) ?? captureAll;
    if (!capture && list.length === 1) {
      const [listener] = list;
      if (args.length === 0) listener.call(this); else if (args.length === 1) listener.call(this, args[0]); else if (args.length === 2) listener.call(this, args[0], args[1]); else listener.apply(this, args);
      return true;
    }
    for (const listener of list) {
      const result = listener.apply(this, args);
      if (capture && result !== undefined && result !== null) {
        let then;
        try { ({ then } = result); } catch (error) { rejected(this, error, name, args); }
        if (typeof then === 'function') then.call(result, undefined, (error) => process.nextTick(rejected, this, error, name, args));
      }
    }
    return true;
  },
  listeners(name) { return listOf(this, name).map((l) => l.listener ?? l); },
  rawListeners(name) { return [...listOf(this, name)]; },
  listenerCount(name, listener) { return listener !== undefined && listener !== null ? this.listeners(name).filter((l) => l === listener).length : listOf(this, name).length; },
  eventNames() { return this._events ? Reflect.ownKeys(this._events) : []; },
  setMaxListeners(n) { this._maxListeners = checkMost(n, 'setMaxListeners'); return this; },
  getMaxListeners() { return mostOf(this); },
});
EventEmitter.prototype.off = EventEmitter.prototype.removeListener;
EventEmitter.prototype.addListener = EventEmitter.prototype.on;

const aborted = (signal) => Object.assign(new Error('The operation was aborted', { cause: signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' });
const listen = (target, name, listener, options) => {
  if (typeof target.on === 'function') options?.once ? target.once(name, listener) : target.on(name, listener);
  else target.addEventListener(name, listener, options);
};
const forget = (target, name, listener) => (typeof target.removeListener === 'function' ? target.removeListener(name, listener) : target.removeEventListener(name, listener));

const targetOf = (target) => { if (typeof target?.on !== 'function' && typeof target?.addEventListener !== 'function') throw checks.invalidType('emitter', 'EventEmitter', target); };
const signalOf = (options) => { if (options !== undefined) checks.object(options, 'options'); return checks.signal(options?.signal, 'options.signal'); };
const onceEvent = async (target, name, options) => { const signal = signalOf(options); targetOf(target); return first(target, name, signal); };
const first = (target, name, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(aborted(signal));
  const end = () => {
    forget(target, name, done);
    forget(target, 'error', failed);
    signal?.removeEventListener('abort', stop);
  };
  const done = (...args) => { end(); resolve(args); };
  const failed = (error) => { end(); reject(error); };
  const stop = () => { end(); reject(aborted(signal)); };
  listen(target, name, done);
  if (name !== 'error' && typeof target.on === 'function') listen(target, 'error', failed);
  signal?.addEventListener('abort', stop, { once: true });
});

// An endless async iterator of the arguments of each event; for node:readline, of the first one.
const FIRST = Symbol.for('nodejs.kFirstEventParam');
const on = (target, name, options) => {
  const signal = signalOf(options), close = options?.close ?? [];
  targetOf(target);
  if (signal?.aborted) throw aborted(signal);
  const high = options?.highWaterMark ?? options?.highWatermark ?? Number.MAX_SAFE_INTEGER, low = options?.lowWaterMark ?? options?.lowWatermark ?? 1;
  checks.integer(high, 'options.highWaterMark', 1);
  checks.integer(low, 'options.lowWaterMark', 1);
  const events = [], reads = [];
  let failed, ended = false, paused = false;
  const single = !!options?.[FIRST];
  const event = (...args) => {
    if (single) [args] = args;
    if (reads.length) return void reads.shift().resolve({ value: args, done: false });
    if (!paused && events.length >= high) { paused = true; target.pause(); }
    events.push(args);
  };
  const fail = (error) => { reads.length ? reads.shift().reject(error) : failed = { error }; finish(); };
  const stop = () => fail(aborted(signal));
  const finish = () => {
    ended = true;
    paused = false;
    forget(target, name, event);
    forget(target, 'error', fail);
    for (const other of close) forget(target, other, finish);
    signal?.removeEventListener('abort', stop);
    for (const read of reads.splice(0)) read.resolve({ value: undefined, done: true });
  };
  listen(target, name, event);
  if (name !== 'error' && typeof target.on === 'function') listen(target, 'error', fail);
  for (const other of close) listen(target, other, finish);
  signal?.addEventListener('abort', stop, { once: true });
  return {
    next() {
      if (events.length) {
        const value = events.shift();
        if (paused && events.length < low) { paused = false; target.resume(); }
        return Promise.resolve({ value, done: false });
      }
      if (failed) { const { error } = failed; failed = undefined; return Promise.reject(error); }
      if (ended) return Promise.resolve({ value: undefined, done: true });
      const read = Promise.withResolvers();
      reads.push(read);
      return read.promise;
    },
    async return() { finish(); return { value: undefined, done: true }; },
    async throw(error) { fail(error); return { value: undefined, done: true }; },
    [Symbol.asyncIterator]() { return this; },
    [Symbol.for('nodejs.watermarkData')]: { get size() { return events.length; }, low, high, get isPaused() { return paused; } },
  };
};

module.exports = Object.assign(EventEmitter, {
  EventEmitter, once: onceEvent, on, captureRejectionSymbol, errorMonitor, usingDomains: false,
  getEventListeners(target, name) {
    if (typeof target?.listeners === 'function') return target.listeners(name);
    if (target instanceof EventTarget) return globalThis.__bao_internal.targetListeners?.(target, name) ?? [];
    throw checks.invalidType('emitter', ['EventEmitter', 'EventTarget'], target);
  },
  getMaxListeners(target) {
    if (typeof target?.getMaxListeners === 'function') return target.getMaxListeners();
    if (target instanceof EventTarget) return mostOfTargets.get(target) ?? (target instanceof AbortSignal ? 0 : defaultMost);
    throw checks.invalidType('emitter', ['EventEmitter', 'EventTarget'], target);
  },
  listenerCount: (target, name) => (typeof target?.listenerCount === 'function' ? target.listenerCount(name) : module.exports.getEventListeners(target, name).length),
  setMaxListeners(n = defaultMost, ...targets) {
    checkMost(n, 'setMaxListeners');
    if (!targets.length) defaultMost = n;
    for (const target of targets) {
      if (typeof target?.setMaxListeners === 'function') target.setMaxListeners(n);
      else if (target instanceof EventTarget) mostOfTargets.set(target, n);
      else throw checks.invalidType('eventTargets', ['EventEmitter', 'EventTarget'], target);
    }
  },
  addAbortListener(signal, listener) {
    if (signal === undefined) throw checks.invalidType('signal', 'AbortSignal', signal);
    checks.signal(signal, 'signal');
    checks.function(listener, 'listener');
    const stop = tellAborted(signal, listener);
    return { __proto__: null, [Symbol.dispose]: stop };
  },
});
const mostOfTargets = new WeakMap();
Object.defineProperties(EventEmitter, {
  defaultMaxListeners: { enumerable: true, get: () => defaultMost, set(n) { defaultMost = checkMost(n, 'defaultMaxListeners'); } },
  captureRejections: { enumerable: true, get: () => captureAll, set(on) { captureAll = checks.boolean(on, 'EventEmitter.captureRejections'); } },
});
// `process instanceof EventEmitter`. It has methods of its own, which do not need this module.
if (!(process instanceof EventEmitter)) Object.setPrototypeOf(Object.getPrototypeOf(process), EventEmitter.prototype);
// An emitter whose listeners run as an AsyncResource of its own. Made when it is asked for, as it needs node:async_hooks.
let WithResource;
const makeWithResource = () => {
  const { AsyncResource } = require('async_hooks');
  class Referencing extends AsyncResource {
    #emitter;
    constructor(emitter, type, options) { super(type, options); this.#emitter = emitter; }
    get eventEmitter() { return this.#emitter; }
  }
  return class EventEmitterAsyncResource extends EventEmitter {
    #resource;
    constructor(options) {
      const plain = typeof options === 'string';
      if (!plain && new.target === WithResource) checks.string(options?.name, 'options.name');
      const name = plain ? options : options?.name || new.target.name;
      super(plain ? undefined : options);
      this.#resource = new Referencing(this, name, plain ? undefined : options);
    }
    emit(name, ...args) { return this.#resource.runInAsyncScope(super.emit, this, name, ...args); }
    emitDestroy() { this.#resource.emitDestroy(); }
    get asyncId() { return this.#resource.asyncId(); }
    get triggerAsyncId() { return this.#resource.triggerAsyncId(); }
    get asyncResource() { return this.#resource; }
  };
};
Object.defineProperty(EventEmitter, 'EventEmitterAsyncResource', { get: () => (WithResource ??= makeWithResource()), enumerable: true, configurable: true });
