// node:test: test files that are run directly, `bao file.test.mjs`. The tests start once the file
// has declared them; the report is Node's "spec". In `bao test`, each top-level test or suite here
// is one of its tests.
const assert = require('assert');
const util = require('util');
const { performance } = globalThis;
const { AsyncLocalStorage } = require('async_hooks');
const { check, inspect } = globalThis.__bao_internal;
const real = { setTimeout, clearTimeout, setInterval, clearInterval, setImmediate, clearImmediate, Date, timeout: AbortSignal.timeout };
const invalidState = (text) => check.make(Error, 'ERR_INVALID_STATE', `Invalid state: ${text}`);
const running = new AsyncLocalStorage();
const failure = (cause, type = 'testCodeFailure') => {
  const error = check.make(Error, 'ERR_TEST_FAILURE', typeof cause === 'string' ? cause : cause?.message ?? inspect(cause));
  return Object.assign(error, { failureType: type, cause });
};

// ---- Mocks

class MockFunctionContext {
  #calls = []; #original; #implementation; #restore; #once = new Map(); #times;
  constructor(original, implementation, restore, times) { this.#original = original; this.#implementation = implementation; this.#restore = restore; this.#times = times; }
  get calls() { return this.#calls.slice(); }
  callCount() { return this.#calls.length; }
  mockImplementation(implementation) { check.function(implementation, 'implementation'); this.#implementation = implementation; }
  mockImplementationOnce(implementation, onCall) {
    check.function(implementation, 'implementation');
    const next = this.#calls.length, call = onCall ?? next;
    check.integer(call, 'onCall', next);
    this.#once.set(call, implementation);
  }
  mockReturnValue(value) { this.mockImplementation(() => value); }
  mockResolvedValue(value) { this.mockImplementation(() => Promise.resolve(value)); }
  mockRejectedValue(error) { this.mockImplementation(() => Promise.reject(error)); }
  mockThrownValue(error) { this.mockImplementation(() => { throw error; }); }
  mockReturnValueOnce(value, onCall) { this.mockImplementationOnce(() => value, onCall); }
  mockResolvedValueOnce(value, onCall) { this.mockImplementationOnce(() => Promise.resolve(value), onCall); }
  mockRejectedValueOnce(error, onCall) { this.mockImplementationOnce(() => Promise.reject(error), onCall); }
  mockThrownValueOnce(error, onCall) { this.mockImplementationOnce(() => { throw error; }, onCall); }
  resetCalls() { this.#calls = []; }
  restore() { this.#restore?.(); this.#implementation = this.#original; this.#once.clear(); }
  static next(context) {
    const n = context.#calls.length, once = context.#once.get(n);
    context.#once.delete(n);
    if (once) return once;
    return n >= context.#times ? context.#original : context.#implementation;
  }
  static record(context, call) { context.#calls.push(call); }
}
const { next, record } = MockFunctionContext;
delete MockFunctionContext.next;
delete MockFunctionContext.record;
const mocked = (original, context) => new Proxy(original, {
  apply(target, self, args) {
    const run = next(context), call = { arguments: args, error: undefined, result: undefined, stack: new Error(), target: undefined, this: self };
    try { return (call.result = Reflect.apply(run, self, args)); } catch (error) { call.error = error; throw error; } finally { record(context, call); }
  },
  construct(target, args, newTarget) {
    const run = next(context), call = { arguments: args, error: undefined, result: undefined, stack: new Error(), target, this: undefined };
    try { return (call.result = call.this = Reflect.construct(run, args, newTarget?.mock === context ? target : newTarget)); } catch (error) { call.error = error; throw error; } finally { record(context, call); }
  },
  get(target, name, receiver) { return name === 'mock' ? context : Reflect.get(target, name, receiver); },
});
class MockPropertyContext {
  #object; #name; #original; #value; #accesses = []; #once = new Map();
  constructor(object, name, ...value) {
    this.#object = object;
    this.#name = name;
    this.#original = Object.getOwnPropertyDescriptor(object, name);
    if (!this.#original) throw check.invalidValue('propertyName', name, 'is not a property of the object');
    this.#value = value.length ? value[0] : object[name];
    const { configurable, enumerable, writable, set } = this.#original, constant = writable === false || (writable === undefined && !set);
    Object.defineProperty(object, name, {
      configurable, enumerable,
      get: () => this.#access('get', this.#value),
      set: (next) => { if (constant) throw check.invalidValue('propertyName', name, 'cannot be set'); this.#value = this.#access('set', next); },
    });
  }
  #access(type, value) {
    const n = this.#accesses.length;
    if (this.#once.has(n)) { value = this.#once.get(n); this.#once.delete(n); }
    this.#accesses.push({ type, value, stack: new Error() });
    return value;
  }
  get accesses() { return this.#accesses.slice(); }
  accessCount() { return this.#accesses.length; }
  mockImplementation(value) { if (!this.#original.writable && !this.#original.set) throw check.invalidValue('propertyName', this.#name, 'cannot be set'); this.#object[this.#name] = value; }
  mockImplementationOnce(value, onAccess) { const next = this.#accesses.length; onAccess ??= next; check.integer(onAccess, 'onAccess', next); this.#once.set(onAccess, value); }
  resetAccesses() { this.#accesses = []; }
  restore() { Object.defineProperty(this.#object, this.#name, this.#original); }
}

const APIS = ['setInterval', 'setTimeout', 'setImmediate', 'Date', 'scheduler.wait', 'AbortSignal.timeout'];
let faking = null; // there is one clock at a time
class MockTimers {
  #on = null; #now = 0; #timers = new Map(); #id = 0; #undo = [];
  enable(options = { __proto__: null, apis: APIS, now: 0 }) {
    if (faking) throw invalidState('MockTimers is already enabled!');
    check.object(options, 'options');
    const apis = options.apis ?? APIS, now = options.now ?? 0;
    check.array(apis, 'options.apis');
    apis.forEach((name, i) => { check.string(name, `options.apis[${i}]`); if (!APIS.includes(name)) throw check.invalidValue('options.apis', name, `option ${name} is not supported`); });
    this.#now = now instanceof real.Date ? now.getTime() : now;
    if (typeof this.#now !== 'number') { const bad = this.#now; this.#now = 0; throw check.invalidType('now', ['number', 'Date'], bad); }
    if (!(this.#now >= 0)) { const bad = this.#now; this.#now = 0; throw check.invalidValue('now', bad, 'must be a positive integer or a Date'); }
    this.#on = new Set(apis);
    faking = this;
    const timers = require('timers'), promises = require('timers/promises');
    const replace = (object, name, value) => {
      const before = Object.getOwnPropertyDescriptor(object, name); // none for a method of its class
      Object.defineProperty(object, name, { ...before, ...(before?.get ? { get: () => value } : { value, writable: true }), configurable: true });
      this.#undo.push(() => { if (before) Object.defineProperty(object, name, before); else delete object[name]; });
    };
    const both = (name, value) => { replace(globalThis, name, value); replace(timers, name, value); };
    const drop = (timer) => { this.#timers.delete(typeof timer === 'object' ? timer?.id : Number(timer)); };
    const promised = (kind) => (first, second, third) => {
      const [ms, value, options] = kind === 'setImmediate' ? [-1, first, second] : [first, second, third];
      return new Promise((resolve, reject) => {
        const signal = options?.signal, abort = () => { drop(timer); reject(signal.reason?.name === 'AbortError' ? signal.reason : Object.assign(new Error('The operation was aborted', { cause: signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' })); };
        let timer;
        try { check.signal(signal, 'options.signal'); } catch (error) { return reject(error); }
        if (signal?.aborted) return abort();
        timer = this.#add(() => { signal?.removeEventListener('abort', abort); resolve(value); }, ms);
        signal?.addEventListener('abort', abort, { once: true });
      });
    };
    for (const [name, clear] of [['setTimeout', 'clearTimeout'], ['setInterval', 'clearInterval'], ['setImmediate', 'clearImmediate']]) {
      if (!this.#on.has(name)) continue;
      both(name, (callback, ms, ...args) => {
        check.function(callback, 'callback');
        if (name === 'setImmediate') return this.#add(() => callback(ms, ...args), -1);
        return this.#add(() => callback(...args), ms, name === 'setInterval');
      });
      both(clear, drop);
      if (name !== 'setInterval') replace(promises, name, promised(name));
    }
    if (this.#on.has('setInterval')) {
      const add = (...args) => this.#add(...args);
      replace(promises, 'setInterval', async function* (ms, value, options) {
        const signal = options?.signal, ready = [], gone = () => Object.assign(new Error('The operation was aborted', { cause: signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' });
        if (signal?.aborted) throw gone();
        let wake;
        const timer = add(() => { ready.push(value); wake?.(); }, ms, true), abort = () => wake?.();
        signal?.addEventListener('abort', abort, { once: true });
        try {
          while (true) {
            if (!ready.length && !signal?.aborted) await new Promise((resolve) => { wake = resolve; });
            if (signal?.aborted) throw gone();
            yield ready.shift();
          }
        } finally { drop(timer); signal?.removeEventListener('abort', abort); }
      });
    }
    if (this.#on.has('scheduler.wait')) replace(promises.scheduler, 'wait', (ms, options) => promised('setTimeout')(ms, undefined, options));
    if (this.#on.has('AbortSignal.timeout')) {
      replace(AbortSignal, 'timeout', (ms) => {
        const controller = new AbortController();
        this.#add(() => controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), check.uint32(ms, 'delay'));
        return controller.signal;
      });
    }
    if (this.#on.has('Date')) {
      const now = () => this.#now;
      const Fake = function Date(...args) {
        if (!new.target) return new real.Date(now()).toString();
        return Reflect.construct(real.Date, args.length ? args : [now()], new.target === Fake ? real.Date : new.target);
      };
      for (const [name, property] of Object.entries(Object.getOwnPropertyDescriptors(real.Date))) if (name !== 'prototype') Object.defineProperty(Fake, name, { ...property, configurable: true });
      Object.defineProperties(Fake, { prototype: { value: real.Date.prototype }, now: { value: now, writable: true, configurable: true }, length: { value: 7, configurable: true }, isMock: { value: true }, toString: { value: () => 'function Date() { [native code] }' } });
      replace(globalThis, 'Date', Fake);
    }
  }
  #add(callback, ms, every = false) {
    ms = ms === -1 ? -1 : +ms >= 1 && +ms <= 0x7fffffff ? Math.trunc(ms) : 1;
    const id = ++this.#id, timer = { id, at: this.#now + ms, every: every ? ms : 0, callback, ref: () => timer, unref: () => timer, hasRef: () => true, refresh: () => { timer.at = this.#now + ms; if (!this.#timers.has(id)) this.#timers.set(id, timer); return timer; }, close: () => { this.#timers.delete(id); return timer; }, [Symbol.toPrimitive]: () => id, [Symbol.dispose]: () => { this.#timers.delete(id); } };
    this.#timers.set(id, timer);
    return timer;
  }
  #need() { if (!this.#on) throw invalidState('You should enable MockTimers first by calling the .enable function'); }
  #first() { let first; for (const timer of this.#timers.values()) if (!first || timer.at < first.at) first = timer; return first; }
  #until(end) {
    for (let timer; (timer = this.#first()) && timer.at <= end;) {
      this.#now = Math.max(this.#now, timer.at);
      if (timer.every) timer.at = this.#now + timer.every; else this.#timers.delete(timer.id);
      timer.callback();
    }
    this.#now = Math.max(this.#now, end);
  }
  tick(ms = 1) { this.#need(); if (ms < 0) throw check.invalidValue('time', 'positive integer', ms); this.#until(this.#now + ms); }
  runAll() { this.#need(); const last = Math.max(...[...this.#timers.values()].map((timer) => timer.at)); if (this.#timers.size) this.#until(Math.max(last, this.#now)); }
  setTime(ms = 0) { check.number(ms, 'time'); this.#need(); this.#now = ms; }
  reset() { if (!this.#on) return; for (const undo of this.#undo.reverse()) undo(); this.#undo = []; this.#timers.clear(); this.#on = null; this.#now = 0; faking = null; }
  [Symbol.dispose]() { this.reset(); }
}

const timesOf = ({ times = Infinity }) => { if (times !== Infinity) check.integer(times, 'options.times', 1); return times; };
class MockTracker {
  #all = []; #timers;
  get timers() { return (this.#timers ??= new MockTimers()); }
  #make(original, implementation, restore, times) {
    const context = new MockFunctionContext(original, implementation, restore, times);
    this.#all.push(context);
    return mocked(original, context);
  }
  fn(original = function () {}, implementation = original, options = {}) {
    if (original !== null && typeof original === 'object') { options = original; original = function () {}; implementation = original; } else if (implementation !== null && typeof implementation === 'object') { options = implementation; implementation = original; }
    check.function(original, 'original');
    check.function(implementation, 'implementation');
    check.object(options, 'options');
    return this.#make(original, implementation, undefined, timesOf(options));
  }
  method(object, name, implementation, options = {}) {
    if (object === null || (typeof object !== 'object' && typeof object !== 'function')) throw check.invalidType('object', 'Object', object);
    if (typeof name !== 'string' && typeof name !== 'symbol') throw check.invalidType('methodName', ['string', 'symbol'], name);
    if (implementation !== null && typeof implementation === 'object') { options = implementation; implementation = undefined; }
    check.object(options, 'options');
    const { getter = false, setter = false } = options;
    check.boolean(getter, 'options.getter');
    check.boolean(setter, 'options.setter');
    if (getter && setter) throw check.invalidValue('options.setter', setter, "cannot be used with 'options.getter'");
    let owner = object;
    while (owner && !Object.hasOwn(owner, name)) owner = Object.getPrototypeOf(owner);
    const property = owner && Object.getOwnPropertyDescriptor(owner, name), kind = getter ? 'get' : setter ? 'set' : 'value', original = property?.[kind];
    if (typeof original !== 'function') throw check.invalidValue('methodName', original, 'must be a method');
    implementation ??= original;
    check.function(implementation, 'implementation');
    if (Object.getOwnPropertyDescriptor(object, name)?.configurable === false) throw new TypeError(`Cannot redefine property: ${String(name)}`);
    const restore = () => { Object.defineProperty(object, name, property); };
    const mock = this.#make(original, implementation, restore, timesOf(options));
    Object.defineProperty(object, name, { ...property, configurable: true, [kind]: mock });
    return mock;
  }
  getter(object, name, implementation, options = {}) {
    if (implementation !== null && typeof implementation === 'object') { options = implementation; implementation = undefined; }
    if (options.getter === false) throw check.invalidValue('options.getter', false, 'cannot be false');
    return this.method(object, name, implementation, { ...options, getter: true });
  }
  setter(object, name, implementation, options = {}) {
    if (implementation !== null && typeof implementation === 'object') { options = implementation; implementation = undefined; }
    if (options.setter === false) throw check.invalidValue('options.setter', false, 'cannot be false');
    return this.method(object, name, implementation, { ...options, setter: true });
  }
  property(object, name, ...value) {
    if (object === null || (typeof object !== 'object' && typeof object !== 'function')) throw check.invalidType('object', 'Object', object);
    if (typeof name !== 'string' && typeof name !== 'symbol') throw check.invalidType('propertyName', ['string', 'symbol'], name);
    const context = new MockPropertyContext(object, name, ...value);
    this.#all.push(context);
    return new Proxy(object, { get: (target, key, receiver) => (key === 'mock' ? context : Reflect.get(target, key, receiver)) });
  }
  module() { throw Object.assign(new Error('bao has no mock.module of node:test yet; mock.module of bao:test is there in `bao test`'), { code: 'ERR_METHOD_NOT_IMPLEMENTED' }); }
  restoreAll() { for (const one of this.#all) one.restore(); }
  reset() { this.restoreAll(); this.#timers?.reset(); this.#all = []; }
}

// ---- What tests get

const customAssertions = new Map();
const COUNTED = Object.keys(assert).filter((name) => typeof assert[name] === 'function' && !/^(AssertionError|Assert|strict|CallTracker)$/.test(name));
const assertionsOf = (test) => {
  const out = { __proto__: null };
  for (const [name, run] of [...COUNTED.map((name) => [name, assert[name]]), ...customAssertions]) {
    out[name] = (...args) => { test.asserted(); return Reflect.apply(run, test.context, args); };
  }
  return out;
};
class SuiteContext {
  #suite;
  constructor(suite) { this.#suite = suite; }
  get name() { return this.#suite.name; }
  get fullName() { return this.#suite.fullName; }
  get filePath() { return this.#suite.file; }
  get signal() { return this.#suite.signal; }
  get passed() { return this.#suite.passed; }
  get error() { return this.#suite.error; }
  get attempt() { return 0; }
  diagnostic(message) { this.#suite.diagnostics.push(message); }
}
class TestContext {
  #test; #assert; #mock;
  constructor(test) { this.#test = test; }
  get name() { return this.#test.name; }
  get fullName() { return this.#test.fullName; }
  get filePath() { return this.#test.file; }
  get signal() { return this.#test.signal; }
  get passed() { return this.#test.passed; }
  get error() { return this.#test.error; }
  get attempt() { return 0; }
  get workerId() { return Number(process.env.NODE_TEST_WORKER_ID) || undefined; }
  get assert() { return (this.#assert ??= assertionsOf(this.#test)); }
  get mock() { return (this.#mock ??= this.#test.mock = new MockTracker()); }
  diagnostic(message) { this.#test.diagnostics.push(message); }
  log(message) { this.#test.diagnostics.push(message); }
  plan(count, options) { this.#test.setPlan(count, options); }
  runOnly() {}
  skip(message) { this.#test.skipped = typeof message === 'string' ? message : true; }
  todo(message) { this.#test.todo = typeof message === 'string' ? message : true; }
  test(...args) { this.#test.planned?.(); return this.#test.add(false, ...args); }
  before(body, options) { this.#test.hook('before', body, options); }
  after(body, options) { this.#test.hook('after', body, options); }
  beforeEach(body, options) { this.#test.hook('beforeEach', body, options); }
  afterEach(body, options) { this.#test.hook('afterEach', body, options); }
  waitFor(condition, options = {}) {
    check.function(condition, 'condition');
    if (options === null || typeof options !== 'object') throw check.invalidType('options', 'object', options);
    const { interval = 50, timeout = 1000 } = options;
    check.number(interval, 'options.interval');
    check.number(timeout, 'options.timeout');
    return new Promise((resolve, reject) => {
      let cause, over = false, timer;
      const limit = real.setTimeout(() => { over = true; real.clearTimeout(timer); reject(Object.assign(new Error('waitFor() timed out'), cause !== undefined && { cause })); }, timeout);
      const attempt = async () => {
        try { const value = await condition(); if (!over) { over = true; real.clearTimeout(limit); resolve(value); } } catch (error) { cause = error; if (!over) timer = real.setTimeout(attempt, interval); }
      };
      attempt();
    });
  }
}

// ---- Running

const within = async (body, ms, signal, what) => {
  if (!(ms < Infinity) && !signal) return body();
  let timer, abort;
  const stopped = new Promise((resolve, reject) => {
    if (ms < Infinity) timer = real.setTimeout(() => reject(failure(`${what} timed out after ${ms}ms`, 'testTimeoutFailure')), ms);
    abort = () => reject(signal.reason instanceof Error && signal.reason.failureType ? signal.reason : failure(signal.reason ?? 'The operation was aborted', 'testAborted'));
    if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
  });
  try { return await Promise.race([stopped, signal?.aborted ? undefined : body()]); } finally { real.clearTimeout(timer); signal?.removeEventListener('abort', abort); }
};
// Calls a function that may take a callback after its context.
const call = (body, self, context) => {
  if (body.length < 2) return Reflect.apply(body, self, [context]);
  return new Promise((resolve, reject) => {
    let called = 0;
    const done = (error) => { if (called++) { if (called === 2) process.nextTick(() => { throw failure('callback invoked multiple times', 'multipleCallbackInvocations'); }); return; } if (error) reject(error); else resolve(); };
    const result = Reflect.apply(body, self, [context, done]);
    if (typeof result?.then === 'function') { called++; result.then(() => {}, () => {}); reject(failure('passed a callback but also returned a Promise', 'callbackAndPromisePresent')); }
  });
};
const placeOf = () => {
  for (const line of new Error().stack.split('\n')) { const found = /@?(\/.*:\d+:\d+)$/.exec(line); if (found) return found[1]; }
  return '';
};
const counts = { tests: 0, suites: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 }, failed = [];
class Test {
  children = []; hooks = { before: [], after: [], beforeEach: [], afterEach: [] }; diagnostics = []; passed = false; error = null; #queue = []; #active = 0; #empty = []; #controller; #outer; #begun;
  constructor(parent, suite, name, options, body) {
    Object.assign(this, { parent, suite, name, body, todo: options.todo, skipped: options.skip, timeout: options.timeout ?? (suite || !parent?.parent ? Infinity : parent.timeout), expected: options.expectFailure });
    this.#outer = options.signal ?? parent?.outer;
    const { concurrency = parent?.limit ?? 1 } = options;
    this.limit = concurrency === true ? (suite ? Infinity : Math.max(require('os').availableParallelism() - 1, 1)) : concurrency === false || concurrency === null ? 1 : concurrency;
    this.file = process.argv[1];
    this.place = parent ? placeOf() : '';
    if (options.plan !== undefined) this.setPlan(options.plan);
    this.done = new Promise((resolve) => { this.finished = resolve; });
  }
  get outer() { return this.#outer; }
  get signal() { return (this.#controller ??= new AbortController()).signal; }
  get fullName() { return this.parent?.parent ? `${this.parent.fullName} > ${this.name}` : this.name; }
  get depth() { return this.parent ? this.parent.depth + 1 : -1; }
  hook(kind, body = () => {}, options = {}) {
    check.function(body, 'fn');
    const hook = { body, timeout: options?.timeout ?? Infinity, signal: options?.signal };
    this.hooks[kind].push(hook);
    if (kind === 'before' && this.parent && this.context && !this.suite) hook.early = within(() => call(body, this.context, this.context), hook.timeout, hook.signal, 'hook').catch((error) => { this.failWith(failure(error, 'hookFailed')); });
  }
  setPlan(count, options) {
    if (this.plan !== undefined) throw failure('cannot set plan more than once');
    check.uint32(count, 'count');
    if (options !== undefined && (options === null || typeof options !== 'object')) throw check.invalidType('options', 'object', options);
    if (!['undefined', 'boolean', 'number'].includes(typeof options?.wait)) throw check.invalidType('options.wait', ['boolean', 'number'], options.wait);
    this.plan = count;
    this.count = 0;
    this.planWait = options?.wait;
    this.planned = this.asserted;
  }
  asserted() { if (this.plan === undefined) return; this.count++; if (this.count === this.plan) this.reached?.(); }
  add(suite, name, options, body, more) {
    if (typeof name === 'function') [name, options, body] = [undefined, {}, name];
    else if (name !== null && typeof name === 'object') [name, options, body] = [undefined, name, options];
    else if (typeof options === 'function') [options, body] = [{}, options];
    options = { ...options, ...more };
    if (options.concurrency !== undefined && options.concurrency !== null && typeof options.concurrency !== 'boolean') { if (typeof options.concurrency !== 'number') throw check.invalidType('options.concurrency', ['boolean', 'number'], options.concurrency); check.uint32(options.concurrency, 'options.concurrency', true); }
    if (options.timeout !== undefined && options.timeout !== null && options.timeout !== Infinity) check.number(options.timeout, 'options.timeout', 0, 0x7fffffff);
    check.signal(options.signal, 'options.signal');
    if (body !== undefined && typeof body !== 'function') throw check.invalidType('fn', 'function', body);
    const test = new Test(this, suite, String(name || body?.name || '<anonymous>'), options, body ?? (() => {}));
    if (this.over) {
      test.error = failure('test could not be started because its parent finished', 'parentAlreadyFinished');
      this.children.push(test);
      test.finished();
      return Promise.resolve();
    }
    this.children.push(test);
    if (suite && !test.skipped) {
      const context = (test.context = new SuiteContext(test));
      // A suite declares its tests at once. They wait until it is its turn.
      try {
        const declared = running.run(test, () => Reflect.apply(test.body, context, [context]));
        test.declared = Promise.resolve(declared).catch((error) => { test.failWith(failure(error)); });
      } catch (error) { test.failWith(failure(error)); }
    }
    this.#queue.push(test);
    if (this.parent || this.started) this.pump();
    return test.done.then(() => undefined);
  }
  // The tests of a suite that waits do not begin before it.
  pump() {
    if (this.suite && !this.#begun) return;
    while (this.#queue.length && this.#active < this.limit) {
      const test = this.#queue.shift();
      this.#active++;
      test.run().then(() => { this.#active--; if (this.#queue.length) this.pump(); else if (!this.#active) for (const resolve of this.#empty.splice(0)) resolve(); });
    }
  }
  async drained() { while (this.#queue.length || this.#active) await new Promise((resolve) => this.#empty.push(resolve)); }
  begin() { this.#begun = true; this.pump(); }
  failWith(error) { this.error ??= error; }
  async runHooks(kind, context) { for (const hook of this.hooks[kind]) { if (hook.early) { await hook.early; continue; } await within(() => running.run(this, () => call(hook.body, this.context ?? context, /Each$/.test(kind) ? context : this.context ?? context)), hook.timeout, hook.signal, 'hook'); } }
  async around(kind) { // outer hooks first
    const all = [];
    for (let at = this.parent; at; at = at.parent) all.unshift(at);
    for (const one of all) { try { await one.runHooks(kind, this.context); } catch (error) { throw error.failureType ? error : failure(error, 'hookFailed'); } }
  }
  async ready() { // `before` of the suites around this one
    if (this.parent && !this.parent.parent) this.parent.beforeDone ??= this.parent.runHooks('before', undefined);
    await this.parent?.beforeDone;
  }
  async run() {
    this.startedAt = performance.now();
    this.context ??= this.suite ? new SuiteContext(this) : new TestContext(this);
    current.add(this);
    await running.run(this, async () => {
      try {
        if (this.skipped) return;
        await this.ready();
        if (this.suite) {
          await this.declared;
          if (this.error) return;
          this.beforeDone = this.runHooks('before', this.context).catch((error) => { throw failure(error, 'hookFailed'); });
          await this.beforeDone;
          await within(async () => { this.begin(); await this.drained(); }, this.timeout, this.#outer, 'test');
        } else {
          let hooked = false;
          try {
            await this.around('beforeEach');
            hooked = true;
            await within(async () => {
              const planned = this.planWait && new Promise((resolve) => { this.reached = resolve; });
              await call(this.body, this.context, this.context);
              await this.drained();
              if (planned && this.count < this.plan) await within(() => planned, this.planWait === true ? Infinity : this.planWait, undefined, 'plan').catch(() => {});
            }, this.timeout, this.#outer, 'test');
            if (this.plan !== undefined && this.count !== this.plan) throw failure(`plan expected ${this.plan} assertions but received ${this.count}`, 'testCodeFailure');
          } catch (error) { this.failWith(error?.code === 'ERR_TEST_FAILURE' ? error : failure(error)); }
          this.passed = !this.error;
          if (hooked) await this.around('afterEach');
        }
      } catch (error) { this.failWith(error?.code === 'ERR_TEST_FAILURE' ? error : failure(error)); }
      if (!this.skipped || this.hooks.after.length) {
        this.passed = !this.error;
        try { await this.runHooks('after', this.context); } catch (error) { this.failWith(failure(error, 'hookFailed')); }
      }
    });
    this.end();
  }
  end() {
    if (this.over) return;
    this.over = true;
    current.delete(this);
    this.mock?.reset();
    const bad = this.children.filter((child) => child.error && !child.todo);
    if (bad.length) this.failWith(failure(`${bad.length} subtest${bad.length > 1 ? 's' : ''} failed`, 'subtestsFailed'));
    this.#expect();
    this.passed = !this.error || !!this.todo;
    this.ms = performance.now() - (this.startedAt ?? performance.now());
    this.#controller?.abort();
    this.finished();
    if (this.parent && !this.parent.parent && !inBaoTest) report(this);
  }
  // `expectFailure`: true, a reason, or what the error must match.
  #expect() {
    const { expected } = this;
    if (expected === undefined || expected === false || this.skipped) return;
    if (!this.error) { this.error = failure('test was expected to fail but passed', 'expectedFailure'); return; }
    const isMatch = expected instanceof RegExp || typeof expected === 'function' || (typeof expected === 'object' && expected !== null && !('match' in expected) && !('label' in expected));
    const match = isMatch ? expected : expected?.match;
    if (match !== undefined) {
      try { assert.throws(() => { throw this.error.cause ?? this.error; }, match); } catch (error) { this.error = failure(error, 'testCodeFailure'); return; }
    }
    this.error = null;
  }
}
const current = new Set(), root = new Test(null, false, '<root>', {}, null);
root.context = new TestContext(root);

// ---- The report

const colors = process.stdout.isTTY && !process.env.NO_COLOR, paint = (code, text) => (colors ? `\x1b[${code}m${text}\x1b[39m` : text);
const print = (text) => process.stdout.write(`${text}\n`);
const lineOf = (test) => {
  const { skipped, todo, error } = test, ms = ` (${Number((test.ms ?? 0).toFixed(6))}ms)`, note = (kind, value) => ` # ${kind}${typeof value === 'string' && value ? ` ${value}` : ''}`;
  const mark = skipped ? paint(90, `﹣ ${test.name}`) : error && !todo ? paint(31, `✖ ${test.name}`) : error ? paint(33, `⚠ ${test.name}`) : paint(32, `✔ ${test.name}`);
  return `${mark}${paint(90, ms)}${skipped ? (typeof skipped === 'string' && skipped ? ` # ${skipped}` : ' # SKIP') : todo ? note('TODO', todo) : test.expected ? note('EXPECTED FAILURE', test.expected?.label ?? test.expected) : ''}`;
};
const report = (test) => {
  const pad = '  '.repeat(test.depth), nested = test.children.length > 0;
  if (nested) { print(`${pad}▶ ${test.name}`); for (const child of test.children) report(child); }
  print(pad + lineOf(test));
  for (const text of test.diagnostics) print(`${pad}${paint(34, `ℹ ${text}`)}`);
  if (test.suite) counts.suites++; else {
    counts.tests++;
    counts[test.skipped ? 'skipped' : test.todo ? 'todo' : !test.error ? 'pass' : /^(cancelledByParent|testAborted|testTimeoutFailure|parentAlreadyFinished)$/.test(test.error.failureType) ? 'cancelled' : 'fail']++;
  }
  if (test.error && !test.todo) { if (test.error.failureType !== 'subtestsFailed') failed.push(test); process.exitCode = 1; }
};
const outside = [];
let summed = false, idle = false;
const summary = () => {
  if (summed || (!counts.tests && !counts.suites && !outside.length)) return;
  summed = true;
  for (const [name, n] of Object.entries(counts)) print(paint(34, `ℹ ${name} ${n}`));
  print(paint(34, `ℹ duration_ms ${Number((performance.now() - root.startedAt).toFixed(6))}`));
  if (!failed.length && !outside.length) return;
  print(`\n${paint(31, '✖ failing tests:')}`);
  for (const test of failed) print(`\ntest at ${require('path').relative(process.cwd(), test.place)}\n${lineOf(test)}\n${inspect(test.error.cause).replace(/^(?=.)/gm, '  ')}`);
  for (const error of outside) print(`\n${inspect(error).replace(/^(?=.)/gm, '  ')}`);
};
const settle = async () => { // the hooks of the file, when all that it declared has run
  if (idle) return;
  idle = true;
  try { await root.runHooks('after', undefined); } catch (error) { outside.push(error); process.exitCode = 1; }
};

const inBaoTest = globalThis.__bao_internal.testFile;
const start = () => {
  if (root.startedAt !== undefined) return;
  root.startedAt = performance.now();
  // Errors outside of the functions fail the test that they come from.
  const stray = (error) => {
    const test = running.getStore() ?? (current.size === 1 ? [...current][0] : undefined);
    if (test && !test.over) test.failWith(failure(error, 'uncaughtException'));
    else { outside.push(error); process.exitCode = 1; }
  };
  process.on('uncaughtException', stray);
  process.on('unhandledRejection', stray);
  process.on('beforeExit', () => {
    // Nothing is left that could end these.
    const waiting = [...current].reverse();
    if (waiting.length) for (const test of waiting) { test.failWith(failure('Promise resolution is still pending but the event loop has already resolved', 'cancelledByParent')); test.end(); }
    else if (!idle) settle().then(summary); else summary();
  });
  process.on('exit', summary);
  real.setImmediate(async () => {
    root.started = true;
    root.pump();
    await root.drained();
    if (root.hooks.after.length) { await new Promise((resolve) => real.setImmediate(resolve)); await root.drained(); settle(); }
  });
};
const declare = (suite, more) => (...args) => {
  const parent = running.getStore() ?? root;
  if (parent !== root || !inBaoTest) { if (parent === root) start(); return parent.add(suite, args[0], args[1], args[2], more); }
  // One of the tests of `bao test`.
  const [name, options, body] = [args.find((one) => typeof one === 'string'), args.find((one) => one !== null && typeof one === 'object') ?? {}, args.find((one) => typeof one === 'function')];
  const outer = require('bao:test'), all = { ...options, ...more }, kind = all.skip ? outer.test.skip : all.todo && !body ? outer.test.todo : outer.test;
  kind(name ?? body?.name ?? '<anonymous>', async () => {
    root.started = true;
    const [before] = [root.children.length], done = root.add(suite, name, options, body, more);
    await done;
    const worst = (test) => { for (const child of test.children) { const error = worst(child); if (error && !child.todo) return error; } return test.error && !test.todo ? test.error : null; };
    const error = worst(root.children[before]);
    if (error) throw error.cause instanceof Error ? error.cause : error;
  }, all.timeout);
  return Promise.resolve();
};
const kinds = (suite) => Object.assign(declare(suite), { skip: declare(suite, { skip: true }), todo: declare(suite, { todo: true }), only: declare(suite, { only: true }), expectFailure: declare(suite, { expectFailure: true }) });
const hook = (kind) => (body, options) => { const at = running.getStore() ?? root; if (at === root && !inBaoTest) start(); at.hook(kind, body, options); };
const test = kinds(false), suite = kinds(true);
const register = (name, run) => { check.string(name, 'name'); check.function(run, 'fn'); customAssertions.set(name, run); };
module.exports = Object.assign(test, {
  test, it: test, suite, describe: suite, before: hook('before'), after: hook('after'), beforeEach: hook('beforeEach'), afterEach: hook('afterEach'),
  mock: new MockTracker(), assert: { register }, getTestContext: () => { const at = running.getStore(); return at === root ? undefined : at?.context; },
  run() { throw Object.assign(new Error('bao has no run() of node:test yet'), { code: 'ERR_METHOD_NOT_IMPLEMENTED' }); },
});
