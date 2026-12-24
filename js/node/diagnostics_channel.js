// node:diagnostics_channel
const channels = new Map();
class Channel {
  #subscribers = [];
  constructor(name) { this.name = name; }
  get hasSubscribers() { return this.#subscribers.length > 0; }
  subscribe(listener) {
    if (typeof listener !== 'function') throw Object.assign(new TypeError('The "subscription" argument must be of type function.'), { code: 'ERR_INVALID_ARG_TYPE' });
    this.#subscribers = [...this.#subscribers, listener];
  }
  unsubscribe(listener) {
    const at = this.#subscribers.indexOf(listener);
    if (at >= 0) this.#subscribers = this.#subscribers.toSpliced(at, 1);
    return at >= 0;
  }
  publish(message) {
    for (const listener of this.#subscribers) {
      try { listener(message, this.name); } catch (error) { process.nextTick(() => { throw error; }); }
    }
  }
  #stores = new Map();
  bindStore(store, transform) { this.#stores.set(store, transform); }
  unbindStore(store) { return this.#stores.delete(store); }
  runStores(message, run, self, ...args) {
    const all = [...this.#stores].reduce((next, [store, transform]) => () => store.run(transform ? transform(message) : message, next), () => {
      this.publish(message);
      return Reflect.apply(run, self, args);
    });
    return all();
  }
}
const channel = (name) => {
  if (!channels.has(name)) channels.set(name, new Channel(name));
  return channels.get(name);
};
const EVENTS = ['start', 'end', 'asyncStart', 'asyncEnd', 'error'];
class TracingChannel {
  constructor(from) { for (const event of EVENTS) this[event] = typeof from === 'string' ? channel(`tracing:${from}:${event}`) : from[event]; }
  get hasSubscribers() { return EVENTS.some((event) => this[event]?.hasSubscribers); }
  subscribe(listeners) { for (const event of EVENTS) if (listeners[event]) this[event].subscribe(listeners[event]); }
  unsubscribe(listeners) { return EVENTS.every((event) => !listeners[event] || this[event].unsubscribe(listeners[event])); }
  #trace(run, context, self, args, after) {
    return this.start.runStores(context, () => {
      try { return after(Reflect.apply(run, self, args)); } catch (error) {
        context.error = error;
        this.error.publish(context);
        throw error;
      } finally { this.end.publish(context); }
    });
  }
  traceSync(run, context = {}, self, ...args) { return this.#trace(run, context, self, args, (result) => { context.result = result; return result; }); }
  tracePromise(run, context = {}, self, ...args) {
    const done = (key) => (value) => {
      context[key] = value;
      if (key === 'error') this.error.publish(context);
      this.asyncStart.publish(context);
      this.asyncEnd.publish(context);
      if (key === 'error') throw value;
      return value;
    };
    return this.#trace(run, context, self, args, (result) => Promise.resolve(result).then(done('result'), done('error')));
  }
  traceCallback(run, position = -1, context = {}, self, ...args) {
    const at = position < 0 ? args.length + position : position, callback = args[at], tracing = this;
    args[at] = function (error, result) {
      if (error) { context.error = error; tracing.error.publish(context); } else context.result = result;
      tracing.asyncStart.publish(context);
      try { return callback.apply(this, arguments); } finally { tracing.asyncEnd.publish(context); }
    };
    return this.#trace(run, context, self, args, (result) => result);
  }
}
module.exports = {
  channel, Channel, hasSubscribers: (name) => channels.get(name)?.hasSubscribers ?? false, subscribe: (name, listener) => channel(name).subscribe(listener),
  unsubscribe: (name, listener) => channel(name).unsubscribe(listener), tracingChannel: (from) => new TracingChannel(from),
};
