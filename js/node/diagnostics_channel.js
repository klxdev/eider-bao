// node:diagnostics_channel
const { check } = globalThis.__bao_internal;
const later = (error) => process.nextTick(() => { throw error; });
const nobody = { [Symbol.dispose]() {} };

// A channel that nobody has any more goes away, but not while somebody listens to it.
const channels = new Map(), listened = new Set(), cleared = new FinalizationRegistry((name) => { if (!channels.get(name)?.deref()) channels.delete(name); });

// Gives back what was entered, the last first, whatever fails
const leave = (scopes, failed = []) => {
  for (const scope of scopes.reverse()) try { scope[Symbol.dispose](); } catch (error) { failed.push(error); }
  if (failed.length > 1) throw Object.assign(new AggregateError(failed, failed[0]?.message), { code: failed[0]?.code });
  if (failed.length) throw failed[0];
};
// The stores of a channel hold the message until this is disposed of.
class StoreScope {
  #scopes = [];
  constructor(channel, message) {
    for (const [store, transform] of channel._stores ?? []) {
      let value = message;
      if (transform) try { value = transform(message); } catch (error) { later(error); continue; }
      try { this.#scopes.push(store.withScope(value)); } catch (error) { leave(this.#scopes, [error]); }
    }
    channel.publish(message);
  }
  [Symbol.dispose]() { leave(this.#scopes.splice(0)); }
}
class Channel {
  constructor(name) {
    this._subscribers = undefined;
    this._stores = undefined;
    this._index = undefined; // for Node's own code
    this.name = name;
    channels.set(name, new WeakRef(this));
    cleared.register(this, name);
  }
  get hasSubscribers() { return this._subscribers !== undefined; }
  #changed(subscribers, stores) {
    const some = subscribers.length > 0 || stores.size > 0;
    this._subscribers = some ? subscribers : undefined;
    this._stores = some ? stores : undefined;
    if (some) listened.add(this); else listened.delete(this);
  }
  subscribe(listener) {
    check.function(listener, 'subscription');
    this.#changed([...this._subscribers ?? [], listener], this._stores ?? new Map());
  }
  unsubscribe(listener) {
    const at = this._subscribers?.indexOf(listener) ?? -1;
    if (at < 0) return false;
    this.#changed(this._subscribers.toSpliced(at, 1), this._stores);
    return true;
  }
  bindStore(store, transform) { this.#changed(this._subscribers ?? [], (this._stores ?? new Map()).set(store, transform)); }
  unbindStore(store) {
    if (!this._stores?.delete(store)) return false;
    this.#changed(this._subscribers, this._stores);
    return true;
  }
  publish(message) { for (const listener of this._subscribers ?? []) try { listener(message, this.name); } catch (error) { later(error); } }
  withStoreScope(message) { return this.hasSubscribers ? new StoreScope(this, message) : nobody; }
  runStores(message, run, self, ...args) {
    const scope = this.withStoreScope(message);
    try { return Reflect.apply(run, self, args); } finally { scope[Symbol.dispose](); }
  }
}
const channel = (name) => {
  const known = channels.get(name)?.deref();
  if (known) return known;
  if (typeof name !== 'string' && typeof name !== 'symbol') throw check.invalidType('channel', ['string', 'symbol'], name);
  return new Channel(name);
};
const channelOf = (from, event, kind) => {
  if (typeof from === 'string') return channel(`tracing:${from}:${event}`);
  if (typeof from !== 'object' || from === null) throw check.invalidType('nameOrChannels', ['string', kind, 'Object'], from);
  if (!(from[event] instanceof Channel)) throw check.invalidType(`nameOrChannels.${event}`, ['Channel'], from[event]);
  return from[event];
};

// Two channels, for the start and the end of something
class BoundedChannel {
  constructor(from) { for (const event of ['start', 'end']) Object.defineProperty(this, event, { value: channelOf(from, event, 'BoundedChannel') }); }
  get hasSubscribers() { return this.start.hasSubscribers || this.end.hasSubscribers; }
  subscribe(listeners) { for (const event of ['start', 'end']) if (listeners[event]) this[event].subscribe(listeners[event]); }
  unsubscribe(listeners) { return ['start', 'end'].map((event) => !listeners[event] || this[event].unsubscribe(listeners[event])).every(Boolean); }
  withScope(context = {}) {
    if (!this.hasSubscribers) return { [Symbol.dispose]() {} };
    const { end } = this;
    let scope = new StoreScope(this.start, context);
    return {
      [Symbol.dispose]() {
        if (!scope) return;
        end.publish(context);
        const last = scope;
        scope = undefined;
        last[Symbol.dispose]();
      },
    };
  }
  run(context, run, self, ...args) {
    const scope = this.withScope(context ?? {});
    try { return Reflect.apply(run, self, args); } finally { scope[Symbol.dispose](); }
  }
}

const EVENTS = ['start', 'end', 'asyncStart', 'asyncEnd', 'error'];
const notPromised = (run) => process.emitWarning(`tracePromise was called with the function '${run.name || '<anonymous>'}', which returned a non-thenable.`);
class TracingChannel {
  #call; #after; // while the function runs, and when its result has come
  constructor(from) {
    if (typeof from === 'object' && from !== null && !('start' in from)) throw new TypeError('Cannot convert undefined or null to object');
    for (const event of EVENTS) Object.defineProperty(this, event, { value: channelOf(from, event, 'TracingChannel') });
    this.#call = new BoundedChannel(this);
    this.#after = new BoundedChannel({ start: this.asyncStart, end: this.asyncEnd });
  }
  get hasSubscribers() { return EVENTS.some((event) => this[event].hasSubscribers); }
  subscribe(listeners) { for (const event of EVENTS) if (listeners[event]) this[event].subscribe(listeners[event]); }
  unsubscribe(listeners) { return EVENTS.map((event) => !listeners[event] || this[event].unsubscribe(listeners[event])).every(Boolean); }
  #trace(run, context, self, args, done) {
    const scope = this.#call.withScope(context);
    try { return done(Reflect.apply(run, self, args)); } catch (error) {
      context.error = error;
      this.error.publish(context);
      throw error;
    } finally { scope[Symbol.dispose](); }
  }
  traceSync(run, context = { __proto__: null }, self, ...args) {
    if (!this.hasSubscribers) return Reflect.apply(run, self, args);
    return this.#trace(run, context, self, args, (result) => { context.result = result; return result; });
  }
  tracePromise(run, context = { __proto__: null }, self, ...args) {
    if (!this.hasSubscribers) {
      const result = Reflect.apply(run, self, args);
      if (typeof result?.then !== 'function') notPromised(run);
      return result;
    }
    const came = (key) => (value) => {
      context[key] = value;
      if (key === 'error') this.error.publish(context);
      this.#after.withScope(context)[Symbol.dispose]();
      return value;
    };
    return this.#trace(run, context, self, args, (result) => {
      if (typeof result?.then !== 'function') {
        notPromised(run);
        context.result = result;
        return result;
      }
      const good = came('result'), bad = came('error');
      if (result instanceof Promise && Object.getPrototypeOf(result) === Promise.prototype) return Reflect.apply(Promise.prototype.then, result, [good, (error) => { throw bad(error); }]);
      result.then(good, bad); // the caller gets its own kind of promise
      return result;
    });
  }
  traceCallback(run, position = -1, context = { __proto__: null }, self, ...args) {
    if (!this.hasSubscribers) return Reflect.apply(run, self, args);
    const callback = args.at(position), tracing = this;
    check.function(callback, 'callback');
    args.splice(position, 1, function (error, result) {
      if (error) { context.error = error; tracing.error.publish(context); } else context.result = result;
      const scope = tracing.#after.withScope(context);
      try { return Reflect.apply(callback, this, arguments); } finally { scope[Symbol.dispose](); }
    });
    return this.#trace(run, context, self, args, (result) => result);
  }
}
const tracingChannel = (from) => new TracingChannel(from);
// Modules that are read or imported are told of by the prelude, which looks here once this is in use.
globalThis.__bao_internal.modulesTraced = { require: tracingChannel('module.require'), import: tracingChannel('module.import') };
module.exports = {
  channel, hasSubscribers: (name) => channels.get(name)?.deref()?.hasSubscribers ?? false, subscribe: (name, listener) => channel(name).subscribe(listener), tracingChannel,
  unsubscribe: (name, listener) => channel(name).unsubscribe(listener), boundedChannel: (from) => new BoundedChannel(from), Channel, BoundedChannel,
};
// console has nothing to tell before somebody can listen.
globalThis.__bao_internal.consoleChannels = Object.fromEntries(['log', 'warn', 'error', 'info', 'debug'].map((name) => [name, module.exports.channel(`console.${name}`)]));
