// node:events. EventEmitter is a function, not a class: older packages call it on their objects.
const captureRejectionSymbol = Symbol.for('nodejs.rejection'), errorMonitor = Symbol('events.errorMonitor');
const check = (listener) => {
  if (typeof listener !== 'function') throw Object.assign(new TypeError(`The "listener" argument must be of type function. Received ${listener === null ? 'null' : typeof listener}`), { code: 'ERR_INVALID_ARG_TYPE' });
};

function EventEmitter(options) {
  if (!Object.hasOwn(this, '_events') || !this._events) this._events = Object.create(null);
  if (options?.captureRejections) this[captureRejectionSymbol] ??= function (error) { this.emit('error', error); };
}
const listOf = (emitter, name) => emitter._events?.[name] ?? [];
const add = (emitter, name, listener, first) => {
  check(listener);
  emitter._events ??= Object.create(null);
  if (emitter._events.newListener) emitter.emit('newListener', name, listener.listener ?? listener);
  const list = listOf(emitter, name);
  // Lists are replaced, not changed, so that an emit in progress keeps its own.
  emitter._events[name] = first ? [listener, ...list] : [...list, listener];
  const most = emitter.getMaxListeners();
  if (most > 0 && list.length + 1 > most && !list.warned) {
    process.emitWarning(Object.assign(new Error(`Possible EventEmitter memory leak detected. ${list.length + 1} ${String(name)} listeners added. Use emitter.setMaxListeners() to increase limit`), { name: 'MaxListenersExceededWarning' }));
  }
  if (most > 0 && list.length + 1 > most) emitter._events[name].warned = true;
  return emitter;
};
const once = (emitter, name, listener) => {
  check(listener);
  const wrapper = function (...args) {
    emitter.removeListener(name, wrapper);
    return listener.apply(this, args);
  };
  wrapper.listener = listener;
  return wrapper;
};
Object.assign(EventEmitter.prototype, {
  _events: undefined,
  _maxListeners: undefined,
  on(name, listener) { return add(this, name, listener, false); },
  addListener(name, listener) { return add(this, name, listener, false); },
  prependListener(name, listener) { return add(this, name, listener, true); },
  once(name, listener) { return this.on(name, once(this, name, listener)); },
  prependOnceListener(name, listener) { return this.prependListener(name, once(this, name, listener)); },
  removeListener(name, listener) {
    check(listener);
    const list = listOf(this, name), at = list.findLastIndex((l) => l === listener || l.listener === listener);
    if (at < 0) return this;
    const rest = list.toSpliced(at, 1);
    if (rest.length) this._events[name] = rest;
    else Reflect.deleteProperty(this._events, name);
    if (this._events.removeListener) this.emit('removeListener', name, listener);
    return this;
  },
  removeAllListeners(name) {
    if (!this._events) return this;
    if (name === undefined) this._events = Object.create(null);
    else Reflect.deleteProperty(this._events, name);
    return this;
  },
  emit(name, ...args) {
    if (name === 'error' && this._events?.[errorMonitor]) this.emit(errorMonitor, ...args);
    const list = listOf(this, name);
    if (!list.length) {
      if (name !== 'error') return false;
      if (args[0] instanceof Error) throw args[0];
      throw Object.assign(new Error(`Unhandled error. (${typeof args[0] === 'string' ? `'${args[0]}'` : String(args[0])})`), { code: 'ERR_UNHANDLED_ERROR', context: args[0] });
    }
    const capture = this[captureRejectionSymbol];
    for (const listener of list) {
      const result = listener.apply(this, args);
      if (capture && typeof result?.then === 'function') result.then(undefined, (error) => capture.call(this, error, name, ...args));
    }
    return true;
  },
  listeners(name) { return listOf(this, name).map((l) => l.listener ?? l); },
  rawListeners(name) { return [...listOf(this, name)]; },
  listenerCount(name, listener) { return listener ? this.listeners(name).filter((l) => l === listener).length : listOf(this, name).length; },
  eventNames() { return this._events ? Reflect.ownKeys(this._events) : []; },
  setMaxListeners(n) { this._maxListeners = n; return this; },
  getMaxListeners() { return this._maxListeners ?? EventEmitter.defaultMaxListeners; },
});
EventEmitter.prototype.off = EventEmitter.prototype.removeListener;

const aborted = (signal) => Object.assign(new Error('The operation was aborted', { cause: signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' });
const listen = (target, name, listener, options) => {
  if (typeof target.on === 'function') options?.once ? target.once(name, listener) : target.on(name, listener);
  else target.addEventListener(name, listener, options);
};
const forget = (target, name, listener) => (typeof target.removeListener === 'function' ? target.removeListener(name, listener) : target.removeEventListener(name, listener));

const onceEvent = (target, name, { signal } = {}) => new Promise((resolve, reject) => {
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

// An endless async iterator of the arguments of each event.
const on = (target, name, { signal, close = [] } = {}) => {
  if (signal?.aborted) throw aborted(signal);
  const events = [], reads = [];
  let failed, ended = false;
  const event = (...args) => { reads.length ? reads.shift().resolve({ value: args, done: false }) : events.push(args); };
  const fail = (error) => { reads.length ? reads.shift().reject(error) : failed = { error }; finish(); };
  const stop = () => fail(aborted(signal));
  const finish = () => {
    ended = true;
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
    async next() {
      if (events.length) return { value: events.shift(), done: false };
      if (failed) { const { error } = failed; failed = undefined; throw error; }
      if (ended) return { value: undefined, done: true };
      const read = Promise.withResolvers();
      reads.push(read);
      return read.promise;
    },
    async return() { finish(); return { value: undefined, done: true }; },
    async throw(error) { fail(error); return { value: undefined, done: true }; },
    [Symbol.asyncIterator]() { return this; },
  };
};

EventEmitter.defaultMaxListeners = 10;
module.exports = Object.assign(EventEmitter, {
  EventEmitter, once: onceEvent, on, captureRejectionSymbol, errorMonitor, captureRejections: false,
  getEventListeners: (target, name) => (typeof target.listeners === 'function' ? target.listeners(name) : []),
  listenerCount: (target, name) => target.listenerCount(name),
  setMaxListeners(n, ...targets) { for (const target of targets) target.setMaxListeners?.(n); if (!targets.length) EventEmitter.defaultMaxListeners = n; },
  addAbortListener(signal, listener) {
    if (signal.aborted) queueMicrotask(() => listener());
    else signal.addEventListener('abort', listener, { once: true });
    return { [Symbol.dispose]() { signal.removeEventListener('abort', listener); } };
  },
});
