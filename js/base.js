// The start of the prelude: what the other parts use, `using`, and timers.
const printError = __bao_error, startTimer = __bao_timer, stopTimer = __bao_timer_stop, refTimer = __bao_timer_ref;
const queueImmediate = __bao_immediate, uncaught = __bao_uncaught;

// Puts names on the global object as the web platform's own are: not enumerable.
// The prototypes are kept for structuredClone, which refuses objects of the platform.
const platform = new WeakSet();
const expose = (names) => {
  for (const [name, value] of Object.entries(names)) {
    if (typeof value === 'function' && value.prototype) platform.add(value.prototype);
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
  }
};

// Asks the event loop for something. The kinds are in host/host.h.
const FILE = 6, FETCH = 8, ABORT = 9, STOP = 10, CRYPTO = 11, READ = 12, PULL = 15, UNLINK = 37;
let lastOperation = 0;
const operation = (kind, number, first, second) => __bao_op(++lastOperation, kind, number, first, second);
operation.last = () => lastOperation;

// The system's error codes, from the messages that Eider's library makes.
const CODES = {
  'No such file or directory': 'ENOENT', 'File exists': 'EEXIST', 'Not a directory': 'ENOTDIR', 'Is a directory': 'EISDIR',
  'Permission denied': 'EACCES', 'Operation not permitted': 'EPERM', 'Directory not empty': 'ENOTEMPTY',
  'Too many open files': 'EMFILE', 'No space left on device': 'ENOSPC', 'Read-only file system': 'EROFS',
  'Too many levels of symbolic links': 'ELOOP', 'File name too long': 'ENAMETOOLONG', 'Invalid cross-device link': 'EXDEV',
  'Connection refused': 'ECONNREFUSED', 'Connection reset by peer': 'ECONNRESET', 'Broken pipe': 'EPIPE', 'Connection timed out': 'ETIMEDOUT', 'Address already in use': 'EADDRINUSE',
  'Cannot assign requested address': 'EADDRNOTAVAIL', 'Network is unreachable': 'ENETUNREACH', 'No route to host': 'EHOSTUNREACH',
};
const codeOf = (message) => {
  for (const [text, code] of Object.entries(CODES)) {
    if (message.toLowerCase().includes(text.toLowerCase())) return code;
  }
};

// What the node: modules use of the prelude.
// What node:async_hooks keeps, for callbacks that run later. The engine holds it, and carries it over
// promise reactions and `await` (engine/patches/async-context.patch).
const context = {
  get now() { return __bao_context(); },
  set now(stores) { __bao_set_context(stores); },
  thrown: null, // the last error that left a callback, and what there was in it
};
const bindContext = (callback) => {
  const stores = context.now;
  if (!stores) return callback;
  return function (...args) {
    const before = context.now;
    context.now = stores;
    try { return callback.apply(this, args); } catch (error) { context.thrown = { error, stores }; throw error; } finally { context.now = before; }
  };
};
// A callback that runs later; the hooks of node:async_hooks hear of it, if there are any.
const watched = (type, resource, callback, once) => (internal.hooks ? internal.hooks.wrap(type, resource, bindContext(callback), once) : bindContext(callback));
const internal = { operation, codeOf, FILE, context, hooks: null, modulesTraced: null };
expose({ __bao_internal: internal });

// Explicit resource management, which the engine does not have yet: core/typescript.ei turns
// `using x = y` into calls of `__bao_using`.
for (const name of ['dispose', 'asyncDispose']) {
  if (!Symbol[name]) Object.defineProperty(Symbol, name, { value: Symbol(`Symbol.${name}`) });
}
if (!globalThis.SuppressedError) Object.defineProperty(globalThis, 'SuppressedError', { writable: true, configurable: true, value: class SuppressedError extends Error {
  constructor(error, suppressed, message) {
    super(message);
    Object.defineProperties(this, Object.fromEntries(Object.entries({ error, suppressed })
      .map(([key, value]) => [key, { value, writable: true, configurable: true }])));
  }
  static { Object.defineProperty(this.prototype, 'name', { value: 'SuppressedError', writable: true, configurable: true }); }
} });
class Resources {
  #stack = []; #failed = false; #error;
  add(value, wait) {
    if (value === null || value === undefined) {
      if (wait) this.#stack.push({ wait });
      return value;
    }
    if (typeof value !== 'object' && typeof value !== 'function') throw new TypeError('using: the value must be an object, null or undefined');
    let dispose = wait ? value[Symbol.asyncDispose] : undefined;
    const native = dispose !== undefined && dispose !== null;
    if (!native) dispose = value[Symbol.dispose];
    if (typeof dispose !== 'function') throw new TypeError(`using: the value has no [Symbol.${wait ? 'asyncDispose' : 'dispose'}] method`);
    // What a synchronous method answers is not waited for.
    this.#stack.push({ wait, run: native || !wait ? () => dispose.call(value) : () => { dispose.call(value); } });
    return value;
  }
  fail(error) {
    this.#error = this.#failed ? new SuppressedError(error, this.#error, 'An error was suppressed during disposal') : error;
    this.#failed = true;
  }
  end() {
    while (this.#stack.length) {
      try { this.#stack.pop().run(); } catch (error) { this.fail(error); }
    }
    if (this.#failed) throw this.#error;
  }
  async endAsync() {
    while (this.#stack.length) {
      const { wait, run } = this.#stack.pop();
      try {
        const result = run?.();
        if (wait) await result;
      } catch (error) { this.fail(error); }
    }
    if (this.#failed) throw this.#error;
  }
}
Object.defineProperty(globalThis, '__bao_using', { value: () => new Resources() });

// Timers and immediates. The event loop keeps the time and calls back with the id.
const waiting = new Map(), { apply } = Reflect;
let lastId = 0;
const callable = (name, callback) => {
  if (typeof callback !== 'function') throw checks.invalidType('callback', 'function', callback);
};

class Timeout {
  #id = ++lastId; #callback; #delay; #repeat; #args;
  #ref = true; #cleared = false; #started = false;

  constructor(callback, delay, repeat, args) {
    this.#callback = watched('Timeout', this, callback, !repeat);
    this.#delay = delay;
    this.#repeat = repeat;
    this.#args = args;
    this.refresh();
  }
  // Starts it over, also after it has run, but not once it is cleared.
  refresh() {
    if (this.#cleared) return this;
    waiting.set(this.#id, this);
    this.#started = true;
    startTimer(this.#id, this.#delay);
    if (!this.#ref) refTimer(this.#id, false);
    return this;
  }
  // It goes on after an error that the program deals with.
  fire() {
    this.#started = false;
    try { apply(this.#callback, this, this.#args); } finally {
      if (this.#repeat) this.refresh();
      else if (!this.#started) waiting.delete(this.#id);
    }
  }
  // What Node's timers have inside, which some programs look at and change.
  get _repeat() { return this.#repeat ? this.#delay : null; }
  set _repeat(value) { this.#repeat = !!value; if (value) this.#delay = Math.max(1, Math.trunc(value) || 1); }
  get _idleTimeout() { return this.#cleared ? -1 : this.#delay; }
  set _idleTimeout(value) { if (value < 0) this.close(); else this.#delay = value; }
  get _onTimeout() { return this.#callback; }
  set _onTimeout(value) { this.#callback = value; if (typeof value !== 'function') this.close(); }
  close() {
    this.#cleared = true;
    if (waiting.delete(this.#id)) { stopTimer(this.#id); internal.hooks?.drop(this); }
    return this;
  }
  // Without a complaint on any other object: Node only sets a property there.
  ref() { if (#ref in this) { this.#ref = true; refTimer(this.#id, true); } return this; }
  unref() { if (#ref in this) { this.#ref = false; refTimer(this.#id, false); } return this; }
  hasRef() { return this.#ref; }
  get _destroyed() { return !waiting.has(this.#id); }
  [Symbol.dispose]() { this.close(); }
  [Symbol.toPrimitive]() { return this.#id; }
}

class Immediate {
  #id = ++lastId; #callback; #args; #ref = true;
  constructor(callback, args) {
    this.#callback = watched('Immediate', this, callback, true);
    this.#args = args;
    waiting.set(this.#id, this);
    queueImmediate(this.#id);
  }
  fire() {
    waiting.delete(this.#id);
    apply(this.#callback, this, this.#args);
  }
  close() { if (waiting.delete(this.#id)) internal.hooks?.drop(this); }
  #keep(ref) { if (this.#ref !== ref) { this.#ref = ref; if (waiting.has(this.#id)) queueImmediate(this.#id, ref ? 2 : 1); } return this; }
  ref() { return this.#keep(true); }
  unref() { return this.#keep(false); }
  get _destroyed() { return !waiting.has(this.#id); }
  hasRef() { return this.#ref; }
  [Symbol.dispose]() { this.close(); }
}

// Said once per kind, but each time for a delay that is too long.
const warned = new Set();
const warnDelay = (delay) => {
  if (delay === undefined || (delay >= 0 && delay < 1)) return;
  delay *= 1;
  const [kind, why] = delay > 2147483647 ? ['Overflow', 'does not fit into a 32-bit signed integer'] : delay < 0 ? ['Negative', 'is a negative number'] : Number.isNaN(delay) ? ['NaN', 'is not a number'] : [];
  if (!kind || warned.has(kind)) return;
  if (kind !== 'Overflow') warned.add(kind);
  globalThis.process.emitWarning(`${delay} ${why}.\nTimeout duration was set to 1.`, `Timeout${kind}Warning`);
};
const addTimer = (name, repeat) => (callback, given, ...args) => {
  callable(name, callback);
  let delay = Math.trunc(Number(given));
  // As in Node: at least 1 ms, and a delay that does not fit in 32 bits is 1 ms too.
  if (!(delay >= 1 && delay <= 2147483647)) { delay = 1; warnDelay(given); }
  return new Timeout(callback, delay, repeat, args);
};
const clearTimer = (timer) => {
  if (!(timer instanceof Timeout)) {
    if (typeof timer !== 'number' && typeof timer !== 'string') return;
    timer = waiting.get(Number(timer));
    if (!(timer instanceof Timeout)) return;
  }
  timer.close();
};
let signalled = () => {}; // process.js has it: signals come as negative ids
__bao_on_timer((id) => (id < 0 ? signalled(-id) : waiting.get(id)?.fire()));
globalThis.setTimeout = addTimer('setTimeout', false);
globalThis.setInterval = addTimer('setInterval', true);
globalThis.clearTimeout = clearTimer;
globalThis.clearInterval = clearTimer;
globalThis.setImmediate = (callback, ...args) => {
  callable('setImmediate', callback);
  return new Immediate(callback, args);
};
globalThis.clearImmediate = (immediate) => {
  if (immediate instanceof Immediate) immediate.close();
};

const settled = Promise.resolve(), then = Function.prototype.call.bind(Promise.prototype.then);
globalThis.queueMicrotask = (callback) => {
  callable('queueMicrotask', callback);
  then(settled, () => {
    try { callback(); } catch (error) { uncaught(error); }
  });
};
