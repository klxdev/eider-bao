// What scripts see before phase 1 and 2 bring the real APIs: console, and enough of
// Request, Response and Bao.serve to measure HTTP.
'use strict';
(() => {
  const print = __bao_print, serve = __bao_serve;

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

  const reply = (r) => {
    if (!(r instanceof Response)) throw new TypeError('the handler did not answer a Response');
    return [r.status, r.contentType, r.body];
  };

  globalThis.Request = Request;
  globalThis.Response = Response;
  globalThis.Bao = {
    serve({ port = 3000, fetch }) {
      if (typeof fetch !== 'function') throw new TypeError('Bao.serve: fetch must be a function');
      serve(port, (method, url) => {
        const r = fetch(new Request(method, url));
        return r instanceof Response ? reply(r) : Promise.resolve(r).then(reply);
      });
      return { port };
    },
  };
})();
