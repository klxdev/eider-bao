// What scripts see before phase 1 and 2 bring the real APIs: console, timers, and enough of
// Request, Response and Bao.serve to measure HTTP.
'use strict';
(() => {
  const print = __bao_print, printError = __bao_error, serve = __bao_serve, respond = __bao_respond;
  const startTimer = __bao_timer, stopTimer = __bao_timer_stop, refTimer = __bao_timer_ref;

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

  // Timers. The event loop keeps the time and calls back with the id; `timers` has the rest.
  const timers = new Map();
  let lastTimer = 0;

  class Timeout {
    #id; #ref = true;
    constructor(id) { this.#id = id; }
    ref() { this.#ref = true; refTimer(this.#id, true); return this; }
    unref() { this.#ref = false; refTimer(this.#id, false); return this; }
    hasRef() { return this.#ref; }
    [Symbol.toPrimitive]() { return this.#id; }
  }

  const arm = (id, t) => {
    startTimer(id, t.delay);
    if (!t.handle.hasRef()) refTimer(id, false);
  };
  const addTimer = (name, repeat) => (callback, delay, ...args) => {
    if (typeof callback !== 'function') throw new TypeError(`${name}: the callback must be a function`);
    delay = Number(delay);
    // As in Node: at least 1 ms, and a delay that does not fit in 32 bits is 1 ms too.
    if (!(delay >= 1 && delay <= 2147483647)) delay = 1;
    const id = ++lastTimer;
    const t = { callback, args, delay, repeat, handle: new Timeout(id) };
    timers.set(id, t);
    arm(id, t);
    return t.handle;
  };
  const clearTimer = (timer) => {
    if (timer === undefined || timer === null || typeof timer === 'symbol') return;
    const id = Number(timer);
    if (timers.delete(id)) stopTimer(id);
  };
  __bao_on_timer((id) => {
    const t = timers.get(id);
    if (!t) return;
    if (!t.repeat) timers.delete(id);
    t.callback.apply(t.handle, t.args);
    if (t.repeat && timers.has(id)) arm(id, t);
  });
  globalThis.setTimeout = addTimer('setTimeout', false);
  globalThis.setInterval = addTimer('setInterval', true);
  globalThis.clearTimeout = clearTimer;
  globalThis.clearInterval = clearTimer;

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
