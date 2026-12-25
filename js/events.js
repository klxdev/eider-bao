// DOMException, events and AbortController.
// The old constants, whose names the errors' own names come from. Those with no name are gone.
const EXCEPTIONS = `INDEX_SIZE_ERR IndexSizeError DOMSTRING_SIZE_ERR - HIERARCHY_REQUEST_ERR HierarchyRequestError WRONG_DOCUMENT_ERR WrongDocumentError INVALID_CHARACTER_ERR InvalidCharacterError
NO_DATA_ALLOWED_ERR - NO_MODIFICATION_ALLOWED_ERR NoModificationAllowedError NOT_FOUND_ERR NotFoundError NOT_SUPPORTED_ERR NotSupportedError INUSE_ATTRIBUTE_ERR InUseAttributeError
INVALID_STATE_ERR InvalidStateError SYNTAX_ERR SyntaxError INVALID_MODIFICATION_ERR InvalidModificationError NAMESPACE_ERR NamespaceError INVALID_ACCESS_ERR InvalidAccessError VALIDATION_ERR -
TYPE_MISMATCH_ERR TypeMismatchError SECURITY_ERR SecurityError NETWORK_ERR NetworkError ABORT_ERR AbortError URL_MISMATCH_ERR URLMismatchError QUOTA_EXCEEDED_ERR QuotaExceededError
TIMEOUT_ERR TimeoutError INVALID_NODE_TYPE_ERR InvalidNodeTypeError DATA_CLONE_ERR DataCloneError`.split(/\s/);
const EXCEPTION_CODES = Object.fromEntries(EXCEPTIONS.flatMap((name, i) => (i % 2 && name !== '-' ? [[name, (i + 1) / 2]] : [])));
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
EXCEPTIONS.forEach((name, i) => { if (i % 2 === 0) for (const on of [DOMException, DOMException.prototype]) Object.defineProperty(on, name, { value: i / 2 + 1, enumerable: true }); });
class QuotaExceededError extends DOMException {
  #quota; #requested;
  constructor(message = '', { quota = null, requested = null } = {}) {
    super(message, 'QuotaExceededError');
    this.#quota = quota;
    this.#requested = requested;
  }
  get quota() { return this.#quota; }
  get requested() { return this.#requested; }
}

// On the instances, as programs must not be able to replace it.
const trusted = { get isTrusted() { return eventState(this).trusted; } }, isTrusted = { ...Object.getOwnPropertyDescriptor(trusted, 'isTrusted'), configurable: false };
class Event {
  #type; #bubbles; #cancelable; #composed;
  #state = { target: null, current: null, phase: 0, stopped: false, stoppedNow: false, passive: false, canceled: false, busy: false, trusted: false };
  #time = __bao_now();
  constructor(type, options) {
    if (!arguments.length) throw new TypeError('Event: a type is needed');
    if (options !== undefined && options !== null && !isObject(options)) throw new TypeError('Event: the options must be an object');
    this.#type = `${type}`;
    this.#bubbles = !!options?.bubbles;
    this.#cancelable = !!options?.cancelable;
    this.#composed = !!options?.composed;
    Object.defineProperty(this, 'isTrusted', isTrusted);
  }
  static state(event) { return event.#state; }
  get type() { return this.#type; }
  get target() { return this.#state.target; }
  get srcElement() { return this.#state.target; }
  get currentTarget() { return this.#state.current; }
  get eventPhase() { return this.#state.phase; }
  get timeStamp() { return this.#time - began; }
  get bubbles() { return this.#bubbles; }
  get cancelable() { return this.#cancelable; }
  get composed() { return this.#composed; }
  get defaultPrevented() { return this.#state.canceled; }
  get returnValue() { return !this.#state.canceled; }
  set returnValue(value) { if (!value) this.preventDefault(); }
  get cancelBubble() { return this.#state.stopped; }
  set cancelBubble(value) { if (value) this.#state.stopped = true; }
  preventDefault() { if (this.#cancelable && !this.#state.passive) this.#state.canceled = true; }
  stopPropagation() { this.#state.stopped = true; }
  stopImmediatePropagation() { this.#state.stopped = this.#state.stoppedNow = true; }
  composedPath() { return this.#state.current ? [this.#state.current] : []; }
  initEvent(type, bubbles = false, cancelable = false) {
    if (this.#state.busy) return;
    this.#type = `${type}`;
    this.#bubbles = !!bubbles;
    this.#cancelable = !!cancelable;
    Object.assign(this.#state, { target: null, stopped: false, stoppedNow: false, canceled: false, trusted: false });
  }
  get [Symbol.toStringTag]() { return 'Event'; }
}
const eventState = Event.state;
delete Event.state;
for (const [i, name] of ['NONE', 'CAPTURING_PHASE', 'AT_TARGET', 'BUBBLING_PHASE'].entries()) for (const on of [Event, Event.prototype]) Object.defineProperty(on, name, { value: i, enumerable: true });
// One that the runtime sends, not a program.
const trustedEvent = (event) => { eventState(event).trusted = true; return event; };

class CustomEvent extends Event {
  #detail;
  constructor(type, options) { if (!arguments.length) throw new TypeError('CustomEvent: a type is needed'); super(type, options); this.#detail = options?.detail ?? null; }
  get detail() { return this.#detail; }
  initCustomEvent(type, bubbles, cancelable, detail = null) { if (eventState(this).busy) return; this.initEvent(type, bubbles, cancelable); this.#detail = detail; }
  get [Symbol.toStringTag]() { return 'CustomEvent'; }
}

const ALWAYS = Symbol('always'); // an option for a listener that stopImmediatePropagation does not concern
class EventTarget {
  #listeners = new Map();
  // For `getEventListeners` of node:events.
  static listeners = (target, type) => (target.#listeners.get(`${type}`) ?? []).map((one) => one.listener);
  addEventListener(type, listener, options) {
    type = `${type}`;
    if (listener !== null && listener !== undefined && !isObject(listener)) throw new TypeError('addEventListener: the listener must be a function or an object');
    let once = false, passive = false, signal, capture = false, always = false;
    if (isObject(options)) {
      capture = !!options.capture;
      once = !!options.once;
      passive = !!options.passive;
      always = !!options[ALWAYS];
      signal = options.signal;
      if (signal !== undefined && !(signal instanceof AbortSignal)) throw new TypeError('addEventListener: signal must be an AbortSignal');
    } else capture = !!options;
    if (signal?.aborted || listener === null || listener === undefined) return;
    const list = this.#listeners.get(type) ?? [];
    if (list.some((l) => l.listener === listener && l.capture === capture)) return;
    this.#listeners.set(type, [...list, { listener, once, passive, capture, always, removed: false }]);
    if (signal) onAbort(signal, () => this.removeEventListener(type, listener, { capture }));
  }
  removeEventListener(type, listener, options) {
    type = `${type}`;
    const capture = isObject(options) ? !!options.capture : !!options, list = this.#listeners.get(type), entry = list?.find((l) => l.listener === listener && l.capture === capture);
    if (!entry) return;
    entry.removed = true;
    this.#listeners.set(type, list.filter((l) => l !== entry));
  }
  dispatchEvent(event) {
    if (!(event instanceof Event)) throw new TypeError('dispatchEvent: not an Event');
    const state = eventState(event);
    if (state.busy) throw new DOMException('The event is being dispatched', 'InvalidStateError');
    state.busy = true;
    state.target = state.current = this;
    state.phase = 2;
    const { type } = event, list = this.#listeners.get(type) ?? [];
    // Listeners for the capture phase first, as in the DOM.
    for (const entry of list.some(({ capture }) => capture) ? [...list.filter(({ capture }) => capture), ...list.filter(({ capture }) => !capture)] : list) {
      if (entry.removed || (state.stopped && state.stoppedNow && !entry.always)) continue;
      if (entry.once) (this instanceof AbortSignal ? EventTarget.prototype : this).removeEventListener.call(this, type, entry.listener, entry); // ports count them
      state.passive = entry.passive;
      try {
        if (typeof entry.listener === 'function') entry.listener.call(this, event);
        else {
          const { handleEvent } = entry.listener;
          if (typeof handleEvent !== 'function') throw new TypeError('the listener has no handleEvent method');
          handleEvent.call(entry.listener, event);
        }
      } catch (error) { uncaught(error); }
      state.passive = false;
    }
    Object.assign(state, { busy: false, current: null, phase: 0, stopped: false, stoppedNow: false });
    return !state.canceled;
  }
  get [Symbol.toStringTag]() { return 'EventTarget'; }
  static count(target, type) { return target.#listeners.get(type)?.length ?? 0; }
}
internal.targetListeners = EventTarget.listeners;
delete EventTarget.listeners;

const countListeners = EventTarget.count;
delete EventTarget.count;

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
  #aborted = false; #reason; #algorithms = []; #sources = null; #dependents = [];
  constructor() {
    if (!making) throw new TypeError('AbortSignal: use an AbortController');
    super();
  }
  static make() {
    making = true;
    try { return new AbortSignal(); } finally { making = false; }
  }
  static on(signal, run) { if (!signal.#aborted) signal.#algorithms.push(run); }
  #run() {
    for (const run of this.#algorithms.splice(0)) run();
    this.dispatchEvent(trustedEvent(new Event('abort')));
  }
  static fire(signal, reason = new DOMException('This operation was aborted', 'AbortError')) {
    if (signal.#aborted) return;
    signal.#aborted = true;
    signal.#reason = reason;
    // Those made with AbortSignal.any are aborted before anybody hears of it.
    const others = signal.#dependents.map((ref) => ref.deref()).filter((other) => other && !other.#aborted);
    for (const other of others) { other.#aborted = true; other.#reason = reason; }
    signal.#run();
    for (const other of others) { kept.delete(other); other.#run(); }
  }
  get aborted() { return this.#aborted; }
  get reason() { return this.#reason; }
  throwIfAborted() { if (this.#aborted) throw this.#reason; }
  addEventListener(type, ...rest) { super.addEventListener(type, ...rest); if (this.#sources && `${type}` === 'abort' && !this.#aborted) kept.add(this); }

  static abort(reason) {
    const signal = makeSignal();
    signal.#aborted = true;
    signal.#reason = reason === undefined ? new DOMException('This operation was aborted', 'AbortError') : reason;
    return signal;
  }
  static timeout(milliseconds) {
    const signal = makeSignal(), ms = Math.trunc(Number(milliseconds));
    if (!(ms >= 0 && ms <= Number.MAX_SAFE_INTEGER)) throw new TypeError('AbortSignal.timeout: the time must be a number that is not negative');
    setTimeout(() => fireSignal(signal, new DOMException('The operation was aborted due to timeout', 'TimeoutError')), ms).unref();
    return signal;
  }
  static any(signals) {
    if (typeof signals?.[Symbol.iterator] !== 'function') throw checks.invalidType('signals', 'Iterable', signals);
    const all = [...signals], signal = makeSignal(), wrong = all.findIndex((one) => !(one instanceof AbortSignal));
    if (wrong >= 0) throw checks.make(TypeError, 'ERR_INVALID_ARG_TYPE', `signals[${wrong}] is not of type AbortSignal.`);
    const aborted = all.find((one) => one.#aborted);
    if (aborted) { signal.#aborted = true; signal.#reason = aborted.#reason; return signal; }
    signal.#sources = [...new Set(all.flatMap((one) => one.#sources ?? [one]))];
    for (const source of signal.#sources) {
      source.#dependents = source.#dependents.filter((ref) => ref.deref());
      source.#dependents.push(new WeakRef(signal));
    }
    return signal;
  }
  get [Symbol.toStringTag]() { return 'AbortSignal'; }
}
const kept = new Set(); // combined signals that somebody listens to
const makeSignal = AbortSignal.make, fireSignal = AbortSignal.fire, onAbort = AbortSignal.on;
// For `addAbortListener` of node:events: a listener that no other can stop. Answers what takes it back.
internal.tellAborted = (signal, listener) => {
  let run = listener;
  if (signal.aborted) {
    queueMicrotask(() => {
      const event = trustedEvent(new Event('abort')), state = eventState(event);
      state.target = state.current = signal;
      state.phase = 2;
      try { run?.call(signal, event); } finally { Object.assign(state, { current: null, phase: 0 }); }
    });
  } else signal.addEventListener('abort', listener, { __proto__: null, once: true, [ALWAYS]: true });
  return () => { run = undefined; signal.removeEventListener('abort', listener); };
};
for (const name of ['make', 'fire', 'on']) delete AbortSignal[name];
eventAttribute(AbortSignal, 'abort');

class AbortController {
  #signal = makeSignal();
  get signal() { return this.#signal; }
  abort(reason) { fireSignal(this.#signal, reason); }
  get [Symbol.toStringTag]() { return 'AbortController'; }
}
expose({ DOMException, QuotaExceededError, Event, CustomEvent, EventTarget, AbortSignal, AbortController });
