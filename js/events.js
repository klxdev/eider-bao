// DOMException, events and AbortController.
const EXCEPTION_CODES = {
  IndexSizeError: 1, NotFoundError: 8, NotSupportedError: 9, InvalidStateError: 11, SyntaxError: 12, InvalidAccessError: 15,
  SecurityError: 18, NetworkError: 19, AbortError: 20, QuotaExceededError: 22, TimeoutError: 23, DataCloneError: 25,
};
class DOMException extends Error {
  #name;
  constructor(message = '', options = 'Error') {
    super(message, isObject(options) && 'cause' in options ? { cause: options.cause } : undefined);
    this.#name = isObject(options) ? String(options.name ?? 'Error') : String(options);
  }
  get name() { return this.#name; }
  get code() { return EXCEPTION_CODES[this.#name] ?? 0; }
  get [Symbol.toStringTag]() { return 'DOMException'; }
}

class Event {
  #type; #options; #canceled = false;
  #state = { target: null, stopped: false, stoppedNow: false, passive: false };
  timeStamp = __bao_now();
  constructor(type, options = {}) { this.#type = String(type); this.#options = options ?? {}; }
  static state(event) { return event.#state; }
  get type() { return this.#type; }
  get target() { return this.#state.target; }
  get currentTarget() { return this.#state.target; }
  get bubbles() { return !!this.#options.bubbles; }
  get cancelable() { return !!this.#options.cancelable; }
  get composed() { return !!this.#options.composed; }
  get defaultPrevented() { return this.#canceled; }
  get isTrusted() { return false; }
  preventDefault() { if (this.cancelable && !this.#state.passive) this.#canceled = true; }
  stopPropagation() { this.#state.stopped = true; }
  stopImmediatePropagation() { this.#state.stoppedNow = true; }
  composedPath() { return this.#state.target ? [this.#state.target] : []; }
}
const eventState = Event.state;
delete Event.state;

class CustomEvent extends Event {
  #detail;
  constructor(type, options = {}) { super(type, options); this.#detail = options?.detail ?? null; }
  get detail() { return this.#detail; }
}

class EventTarget {
  #listeners = new Map();
  addEventListener(type, listener, options) {
    if (listener == null) return;
    const { once = false, passive = false, signal, capture = false } = isObject(options) ? options : { capture: !!options };
    if (signal?.aborted) return;
    type = String(type);
    const list = this.#listeners.get(type) ?? [];
    if (list.some((l) => l.listener === listener && l.capture === !!capture)) return;
    this.#listeners.set(type, [...list, { listener, once, passive, capture: !!capture }]);
    signal?.addEventListener('abort', () => this.removeEventListener(type, listener, { capture }), { once: true });
  }
  removeEventListener(type, listener, options) {
    const capture = isObject(options) ? !!options.capture : !!options;
    const list = this.#listeners.get(String(type));
    if (list) this.#listeners.set(String(type), list.filter((l) => l.listener !== listener || l.capture !== capture));
  }
  dispatchEvent(event) {
    if (!(event instanceof Event)) throw new TypeError('dispatchEvent: not an Event');
    const state = eventState(event);
    state.target = this;
    for (const entry of this.#listeners.get(event.type) ?? []) {
      if (!this.#listeners.get(event.type).includes(entry)) continue; // removed by one before it
      if (entry.once) this.removeEventListener(event.type, entry.listener, entry);
      state.passive = entry.passive;
      try {
        if (typeof entry.listener === 'function') entry.listener.call(this, event);
        else entry.listener.handleEvent(event);
      } catch (error) { uncaught(error); }
      if (state.stoppedNow) break;
    }
    return !event.defaultPrevented;
  }
}

// `on<type>` properties.
const eventAttribute = (target, type) => {
  const handlers = new WeakMap();
  Object.defineProperty(target.prototype, `on${type}`, {
    enumerable: true, configurable: true,
    get() { return handlers.get(this)?.handler ?? null; },
    set(handler) {
      let entry = handlers.get(this);
      if (!entry) {
        handlers.set(this, entry = {});
        this.addEventListener(type, (event) => entry.handler?.call(this, event));
      }
      entry.handler = typeof handler === 'function' ? handler : null;
    },
  });
};

let making = false;
class AbortSignal extends EventTarget {
  #aborted = false; #reason;
  constructor() {
    if (!making) throw new TypeError('AbortSignal: use an AbortController');
    super();
  }
  static make() {
    making = true;
    try { return new AbortSignal(); } finally { making = false; }
  }
  static fire(signal, reason = new DOMException('This operation was aborted', 'AbortError')) {
    if (signal.#aborted) return;
    signal.#aborted = true;
    signal.#reason = reason;
    signal.dispatchEvent(new Event('abort'));
  }
  get aborted() { return this.#aborted; }
  get reason() { return this.#reason; }
  throwIfAborted() { if (this.#aborted) throw this.#reason; }

  static abort(reason) {
    const signal = makeSignal();
    fireSignal(signal, reason);
    return signal;
  }
  static timeout(milliseconds) {
    const signal = makeSignal();
    setTimeout(() => fireSignal(signal, new DOMException('The operation was aborted due to timeout', 'TimeoutError')), milliseconds).unref();
    return signal;
  }
  static any(signals) {
    const all = [...signals], signal = makeSignal(), aborted = all.find((s) => s.aborted);
    if (aborted) fireSignal(signal, aborted.reason);
    else for (const s of all) s.addEventListener('abort', () => fireSignal(signal, s.reason), { once: true });
    return signal;
  }
}
const makeSignal = AbortSignal.make, fireSignal = AbortSignal.fire;
delete AbortSignal.make;
delete AbortSignal.fire;
eventAttribute(AbortSignal, 'abort');

class AbortController {
  #signal = makeSignal();
  get signal() { return this.#signal; }
  abort(reason) { fireSignal(this.#signal, reason); }
}
expose({ DOMException, Event, CustomEvent, EventTarget, AbortSignal, AbortController });
