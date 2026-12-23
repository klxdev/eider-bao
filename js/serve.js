// Bao.serve.
const servers = new Map();
let lastServer = 0;

const fail = (id, error) => {
  printError(error);
  __bao_respond(id, 500, 'content-type\0text/plain\0', 'Internal Server Error');
};
const answer = (id, response) => {
  try {
    if (!(response instanceof Response)) throw new TypeError('the handler did not answer a Response');
    const headers = joinHeaders(response.headers), body = takeBody(response);
    if (body instanceof Promise) body.then((bytes) => __bao_respond(id, response.status, headers, bytes), (error) => fail(id, error));
    else __bao_respond(id, response.status, headers, body ?? undefined);
  } catch (error) { fail(id, error); }
};
const receive = (id, server, method, target, headers, body) => {
  const { object, options } = servers.get(server) ?? {};
  if (!object) return fail(id, new Error('a request came after the server stopped'));
  const recover = (error) => {
    if (typeof options.error !== 'function') return fail(id, error);
    try {
      Promise.resolve(options.error(error)).then((response) => answer(id, response), (error) => fail(id, error));
    } catch (error) { fail(id, error); }
  };
  let response;
  try { response = options.fetch(makeRequest(method, target, headers, body, object.url.host), object); } catch (error) { return recover(error); }
  if (response instanceof Response) return answer(id, response);
  Promise.resolve(response).then((response) => answer(id, response), recover);
};

class Server {
  #id; #port; #hostname; #stopped;
  constructor(id, hostname, port) { this.#id = id; this.#hostname = hostname; this.#port = port; }
  get port() { return this.#port; }
  get hostname() { return this.#hostname; }
  get url() {
    const host = this.#hostname === '0.0.0.0' || this.#hostname === '::' ? 'localhost' : this.#hostname;
    return new URL(`http://${host.includes(':') ? `[${host}]` : host}:${this.#port}/`);
  }
  // Stops listening, and is done when the requests in progress are answered; with `true` it
  // does not wait for them.
  stop(now = false) {
    return (this.#stopped ??= operation(STOP, this.#id, now ? 'now' : '').then(() => { if (now) servers.delete(this.#id); }));
  }
  [Symbol.asyncDispose]() { return this.stop(); }
}

// TypeScript and JSX to JavaScript, for sending to browsers for example. Imports stay as written.
class Transpiler {
  #loader; #source;
  constructor({ loader = 'tsx', jsxImportSource = '' } = {}) {
    if (!['js', 'jsx', 'ts', 'tsx'].includes(loader)) throw new TypeError(`Bao.Transpiler: there is no loader ${loader}`);
    this.#loader = loader;
    this.#source = String(jsxImportSource);
  }
  transformSync(code, loader = this.#loader) {
    return __bao_transpile([loader, this.#source, `input.${loader}`, ''].join('\0'), typeof code === 'string' ? code : viewOf(code));
  }
  async transform(code, loader) { return this.transformSync(code, loader); }
}

expose({
  Bao: {
    Transpiler,
    version: VERSIONS.bao,
    argv: process.argv, env,
    serve(options) {
      const { port = env.PORT || 3000, hostname = '127.0.0.1', fetch } = options ?? {};
      if (typeof fetch !== 'function') throw new TypeError('Bao.serve: fetch must be a function');
      const number = Number(port);
      if (!Number.isInteger(number) || number < 0 || number > 65535) throw new TypeError('Bao.serve: port must be an integer from 0 to 65535');
      const id = ++lastServer, host = hostname === 'localhost' ? '127.0.0.1' : String(hostname);
      let real;
      try { real = __bao_serve(id, host, number, receive); } catch (error) {
        throw Object.assign(new Error(`cannot listen on port ${number}: ${error.message}`), { code: codeOf(error.message) });
      }
      const object = new Server(id, String(hostname), real);
      servers.set(id, { object, options });
      return object;
    },
  },
});
