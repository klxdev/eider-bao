// What scripts see before phase 1 and 2 bring the real APIs: console, timers, and enough of
// Request, Response and Bao.serve to measure HTTP.
'use strict';
(() => {
  const print = __bao_print, printError = __bao_error, serve = __bao_serve, respond = __bao_respond;
  const startTimer = __bao_timer, stopTimer = __bao_timer_stop, refTimer = __bao_timer_ref;
  const queueImmediate = __bao_immediate, uncaught = __bao_uncaught;

  const show = (value) => {
    if (typeof value === 'string') return value;
    if (value instanceof Error) return `${value}\n${value.stack}`;
    if (typeof value === 'object' && value !== null) {
      try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
    }
    return String(value);
  };
  const line = (fd) => (...args) => print(fd, args.map(show).join(' '));
  globalThis.console = { log: line(1), info: line(1), debug: line(1), warn: line(2), error: line(2) };

  // Explicit resource management, which the engine does not have yet: core/typescript.ei turns
  // `using x = y` into calls of `__bao_using`.
  for (const name of ['dispose', 'asyncDispose']) {
    if (!Symbol[name]) Object.defineProperty(Symbol, name, { value: Symbol(`Symbol.${name}`) });
  }
  globalThis.SuppressedError ??= class SuppressedError extends Error {
    constructor(error, suppressed, message) {
      super(message);
      Object.defineProperties(this, Object.fromEntries(Object.entries({ error, suppressed })
        .map(([key, value]) => [key, { value, writable: true, configurable: true }])));
    }
    static { Object.defineProperty(this.prototype, 'name', { value: 'SuppressedError', writable: true, configurable: true }); }
  };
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
  const waiting = new Map();
  let lastId = 0;
  const callable = (name, callback) => {
    if (typeof callback !== 'function') throw new TypeError(`${name}: the callback must be a function`);
  };

  class Timeout {
    #id = ++lastId; #callback; #delay; #repeat; #args;
    #ref = true; #cleared = false;

    constructor(callback, delay, repeat, args) {
      this.#callback = callback;
      this.#delay = delay;
      this.#repeat = repeat;
      this.#args = args;
      this.refresh();
    }
    // Starts it over, also after it has run, but not once it is cleared.
    refresh() {
      if (this.#cleared) return this;
      waiting.set(this.#id, this);
      startTimer(this.#id, this.#delay);
      if (!this.#ref) refTimer(this.#id, false);
      return this;
    }
    fire() {
      if (!this.#repeat) waiting.delete(this.#id);
      this.#callback.apply(this, this.#args);
      if (this.#repeat) this.refresh();
    }
    close() {
      this.#cleared = true;
      if (waiting.delete(this.#id)) stopTimer(this.#id);
      return this;
    }
    ref() { this.#ref = true; refTimer(this.#id, true); return this; }
    unref() { this.#ref = false; refTimer(this.#id, false); return this; }
    hasRef() { return this.#ref; }
    [Symbol.toPrimitive]() { return this.#id; }
  }

  class Immediate {
    #id = ++lastId; #callback; #args;
    constructor(callback, args) {
      this.#callback = callback;
      this.#args = args;
      waiting.set(this.#id, this);
      queueImmediate(this.#id);
    }
    fire() {
      waiting.delete(this.#id);
      this.#callback.apply(this, this.#args);
    }
    close() { waiting.delete(this.#id); }
  }

  const addTimer = (name, repeat) => (callback, delay, ...args) => {
    callable(name, callback);
    delay = Number(delay);
    // As in Node: at least 1 ms, and a delay that does not fit in 32 bits is 1 ms too.
    if (!(delay >= 1 && delay <= 2147483647)) delay = 1;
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
  __bao_on_timer((id) => waiting.get(id)?.fire());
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

  class Request {
    constructor(method, url) { this.method = method; this.url = url; }
  }

  class Response {
    constructor(body = '', init = {}) {
      this.body = String(body);
      this.status = init.status ?? 200;
      this.contentType = init.headers?.['content-type'] ?? init.headers?.['Content-Type'] ?? 'text/plain;charset=utf-8';
    }
  }

  const fail = (id, error) => {
    printError(error);
    respond(id, 500, 'text/plain', 'Internal Server Error');
  };
  const answer = (id, r) => {
    try {
      if (!(r instanceof Response)) throw new TypeError('the handler did not answer a Response');
      respond(id, r.status, r.contentType, r.body);
    } catch (error) {
      fail(id, error);
    }
  };

  globalThis.Request = Request;
  globalThis.Response = Response;
  globalThis.Bao = {
    serve({ port = 3000, fetch }) {
      if (typeof fetch !== 'function') throw new TypeError('Bao.serve: fetch must be a function');
      serve(port, (id, method, url) => {
        let r;
        try {
          r = fetch(new Request(method, url));
        } catch (error) {
          return fail(id, error);
        }
        if (r instanceof Response) return answer(id, r);
        Promise.resolve(r).then((r) => answer(id, r), (error) => fail(id, error));
      });
      return { port };
    },
  };
})();
