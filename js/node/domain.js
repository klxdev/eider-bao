// node:domain. A domain gets the errors of what runs in it: functions, emitters, and the timers, ticks
// and file callbacks that are started there. Promises do not belong to one.
const EventEmitter = require('events');
const { createHook } = require('async_hooks');

let stack = [];
const mark = (object, domain) => Object.defineProperty(object, 'domain', { value: domain, writable: true, configurable: true, enumerable: false });
const canMark = (value) => (typeof value === 'object' && value !== null) || typeof value === 'function';
let current = process.domain ?? null;
Object.defineProperty(process, 'domain', { get: () => current, set(value) { current = value; }, enumerable: true, configurable: true });
const activate = (domain) => { module.exports.active = process.domain = domain; };

// What nothing caught goes to the domain while one on the stack listens for errors.
const watch = () => {
  process.setUncaughtExceptionCaptureCallback(null);
  if (stack.some((domain) => domain.listenerCount('error') > 0)) process.setUncaughtExceptionCaptureCallback((error) => process.domain._errorHandler(error));
};
const clear = () => { stack.length = 0; activate(null); watch(); };
// A program's own listeners for such errors run outside of all domains.
process.on('newListener', (name, listener) => {
  if (name !== 'uncaughtException' || listener === clear) return;
  process.removeListener(name, clear);
  process.prependListener(name, clear);
});
process.on('removeListener', (name, listener) => {
  if (name !== 'uncaughtException' || listener === clear) return;
  const all = process.listeners(name);
  if (all.length === 1 && all[0] === clear) process.removeListener(name, clear);
});

const started = new Map(); // by the number of what was started in a domain
const hook = createHook({
  init(id, type, cause, resource) {
    if (!process.domain) return;
    started.set(id, process.domain);
    mark(resource, process.domain);
  },
  before(id) { started.get(id)?.enter(); },
  after(id) { started.get(id)?.exit(); },
  destroy(id) { started.delete(id); },
});

class Domain extends EventEmitter {
  members = [];
  constructor() {
    super();
    hook.enable();
    this.on('removeListener', watch);
    this.on('newListener', watch);
  }
  _errorHandler(error) {
    if (canMark(error)) mark(error, this).domainThrown = true;
    while (module.exports.active === this) this.exit();
    let caught = false;
    if (!stack.length) {
      // An error in the listener is nobody's any more.
      if (this.listenerCount('error') > 0) {
        process.setUncaughtExceptionCaptureCallback(null);
        try { caught = this.emit('error', error); } finally { watch(); }
      }
    } else {
      try { caught = this.emit('error', error); } catch (another) {
        watch();
        if (!stack.length) throw another;
        activate(stack.at(-1));
        caught = process.domain._errorHandler(another);
      }
    }
    clear();
    return caught;
  }
  enter() { activate(this); stack.push(this); watch(); }
  // Also leaves those that were entered in it.
  exit() {
    const at = stack.lastIndexOf(this);
    if (at < 0) return;
    stack.splice(at);
    activate(stack.at(-1));
    watch();
  }
  add(emitter) {
    if (emitter.domain === this) return;
    emitter.domain?.remove(emitter);
    if (this.domain && emitter instanceof Domain) for (let outer = this.domain; outer; outer = outer.domain) if (outer === emitter) return; // no circles
    mark(emitter, this);
    this.members.push(emitter);
  }
  remove(emitter) {
    emitter.domain = null;
    const at = this.members.indexOf(emitter);
    if (at >= 0) this.members.splice(at, 1);
  }
  run(callback, ...args) {
    this.enter();
    const result = Reflect.apply(callback, this, args);
    this.exit();
    return result;
  }
  bind(callback) {
    const domain = this;
    return mark(function (...args) {
      domain.enter();
      const result = Reflect.apply(callback, this, args);
      domain.exit();
      return result;
    }, this);
  }
  intercept(callback) {
    const domain = this;
    return function (error, ...args) {
      if (error instanceof Error) {
        Object.assign(mark(error, domain), { domainBound: callback, domainThrown: false });
        domain.emit('error', error);
        return undefined;
      }
      domain.enter();
      const result = Reflect.apply(callback, this, args);
      domain.exit();
      return result;
    };
  }
}
const create = () => new Domain();
module.exports = { Domain, create, createDomain: create, active: null, get _stack() { return stack; } };

// Emitters belong to the domain they are made in.
const { init } = EventEmitter, { emit } = EventEmitter.prototype;
EventEmitter.usingDomains = true;
EventEmitter.init = function (options) {
  mark(this, module.exports.active && !(this instanceof Domain) ? module.exports.active : null);
  return init.call(this, options);
};
EventEmitter.prototype.emit = function (...args) {
  const { domain } = this, [name] = args;
  if (domain === null || domain === undefined || this === process || (name === 'error' && this.listenerCount('error') > 0)) return Reflect.apply(emit, this, args);
  if (name !== 'error') {
    domain.enter();
    const result = Reflect.apply(emit, this, args);
    domain.exit();
    return result;
  }
  // The domain's listener runs outside of the domain.
  const error = args[1] || Object.assign(new Error(`Unhandled error. (${args.length > 1 ? String(args[1]) : 'undefined'})`), { code: 'ERR_UNHANDLED_ERROR', context: args[1] });
  if (typeof error === 'object') { mark(error, domain); error.domainEmitter = this; error.domainThrown = false; }
  const before = stack, outer = process.domain;
  stack = [...stack];
  while (stack.length && stack.at(-1) === outer) stack.pop();
  activate(stack.at(-1) ?? null);
  watch();
  domain.emit('error', error);
  stack = before;
  activate(outer);
  watch();
  return false;
};
