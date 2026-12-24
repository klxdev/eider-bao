// Bao.serve.
const servers = new Map(); // by id: { object, options }, or { raw } for node:http
let lastServer = 0;

const fail = (id, error) => {
  printError(error);
  __bao_respond(id, 500, 'content-type\0text/plain\0', 'Internal Server Error');
};
// Requests that were answered with an upgrade, until their handler returns.
const upgraded = new Set();
// Ways to answer (core/serve.ei), times 1000.
const STREAMED = 1000, WEBSOCKET = 2000, RAW = 3000;

// Sends a body as it comes. One that is over before the program waits for anything is sent
// whole, with its length.
const sendStream = async (id, status, headers, stream, headOnly) => {
  const reader = stream.getReader();
  const cancel = (reason) => reader.cancel(reason).catch(() => {});
  if (headOnly) {
    cancel(new DOMException('a HEAD request has no body', 'AbortError'));
    return __bao_respond(id, status, headers);
  }
  const chunk = ({ value }) => {
    if (typeof value === 'string') return __bao_encode(value);
    if (!isObject(value)) throw new TypeError('the body stream must give bytes');
    return viewOf(value);
  };
  let begun = false;
  const parts = [], line = -id;
  const begin = () => {
    if (begun) return;
    begun = true;
    connections.set(line, () => cancel(new DOMException('the client has gone', 'AbortError'))); // told only of the end
    __bao_respond(id, status + STREAMED, headers);
    for (const part of parts.splice(0)) writePiece(line, PIECE.binary, part).catch(() => {});
  };
  const soon = setImmediate(begin);
  try {
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      const part = chunk(r);
      if (!part.length) continue;
      if (!begun) parts.push(part.slice());
      else {
        try { await writePiece(line, PIECE.binary, part); } catch { return; }
      }
    }
    clearImmediate(soon);
    if (begun) writePiece(line, PIECE.end).catch(() => {});
    else __bao_respond(id, status, headers, concat(parts));
  } catch (error) {
    clearImmediate(soon);
    if (!begun) return fail(id, error);
    printError(error);
    dropConnection(line);
  }
};
const answer = (id, response, headOnly) => {
  if (upgraded.delete(id)) return;
  try {
    if (!(response instanceof Response)) throw new TypeError('the handler did not answer a Response');
    const headers = headOf(response), body = takeBody(response, true);
    if (body instanceof ReadableStream) sendStream(id, response.status, headers, body, headOnly);
    else __bao_respond(id, response.status, headers, body ?? undefined);
  } catch (error) { fail(id, error); }
};
const receive = (id, server, method, target, headers, body) => {
  const { object, options, raw } = servers.get(server) ?? {};
  if (raw) return raw(id, method, target, headers, body); // node:http
  if (!object) return fail(id, new Error('a request came after the server stopped'));
  const headOnly = method === 'HEAD';
  const recover = (error) => {
    if (upgraded.delete(id)) return uncaught(error);
    if (typeof options.error !== 'function') return fail(id, error);
    try {
      Promise.resolve(options.error(error)).then((response) => answer(id, response, headOnly), (error) => fail(id, error));
    } catch (error) { fail(id, error); }
  };
  let response;
  try { response = options.fetch(makeRequest(method, target, headers, body, object, id), object); } catch (error) { return recover(error); }
  if (response instanceof Response) return answer(id, response, headOnly);
  Promise.resolve(response).then((response) => answer(id, response, headOnly), recover);
};

// Certificates and key for the host, each PEM text or bytes.
const tlsText = ({ cert, key }) => {
  if (!cert || !key) throw new TypeError('tls: both `cert` and `key` are needed, as PEM');
  const text = (value) => [value].flat().map((v) => (typeof v === 'string' ? v : v instanceof Blob ? __bao_decode(blobBytes(v), false) : __bao_decode(viewOf(v), false))).join('\n');
  return `${text(cert)}\0${text(key)}\0`;
};

// The file of a Unix socket stays when nobody listens any more.
const removeSocket = (path) => { if (path?.startsWith('/')) try { __bao_file(UNLINK, path); } catch {} };

class Server {
  #id; #port; #hostname; #stopped; #secure; #topics = new Map();
  constructor(id, hostname, port, secure) { this.#secure = secure; this.#id = id; this.#hostname = hostname; this.#port = port; }
  get scheme() { return this.#secure ? 'https://' : 'http://'; }
  get port() { return this.#port; }
  get hostname() { return this.#hostname; }
  get url() {
    if (this.#hostname.startsWith('/')) return new URL(`unix://${this.#hostname}`);
    const host = this.#hostname === '0.0.0.0' || this.#hostname === '::' ? 'localhost' : this.#hostname;
    return new URL(`${this.#secure ? 'https' : 'http'}://${host.includes(':') ? `[${host}]` : host}:${this.#port}/`);
  }
  // Makes a WebSocket of the connection that the request came on; false if it did not ask.
  upgrade(request, { headers, data } = {}) {
    const handlers = servers.get(this.#id)?.options.websocket;
    if (!handlers) throw new TypeError('upgrade: Bao.serve needs `websocket` handlers');
    const id = requestId(request);
    if (id === undefined || request.headers.get('upgrade')?.toLowerCase() !== 'websocket' || !request.headers.has('sec-websocket-key')) return false;
    const extra = new Headers(headers), offered = request.headers.get('sec-websocket-protocol');
    const protocol = extra.get('sec-websocket-protocol') ?? offered?.split(',')[0].trim() ?? '';
    extra.delete('sec-websocket-protocol');
    upgraded.add(id);
    new ServerWebSocket(-id, handlers, this.#topics, data, this.requestIP(request)?.address);
    __bao_respond(id, 101 + WEBSOCKET, joinHeaders(extra), protocol);
    return true;
  }
  publish(topic, data) { return publishTo(this.#topics, topic, data); }
  subscriberCount(topic) { return this.#topics.get(String(topic))?.size ?? 0; }
  // Who sent the request: { address, port, family }.
  requestIP(request) { return peerOf(request); }
  // Stops listening, and is done when the requests in progress are answered; with `true` it
  // does not wait for them.
  stop(now = false) {
    if (!this.#stopped) removeSocket(this.#hostname);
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
      const { unix, hostname = unix ?? '127.0.0.1', port = unix ? 0 : env.PORT || 3000, fetch, tls } = options ?? {};
      if (typeof fetch !== 'function') throw new TypeError('Bao.serve: fetch must be a function');
      const number = Number(port);
      if (!Number.isInteger(number) || number < 0 || number > 65535) throw new TypeError('Bao.serve: port must be an integer from 0 to 65535');
      const id = ++lastServer, host = hostname === 'localhost' ? '127.0.0.1' : String(hostname);
      let real;
      try { real = __bao_serve(id, host, number, receive, tls ? tlsText(tls) : undefined); } catch (error) {
        throw Object.assign(new Error(`cannot listen on ${unix ?? `port ${number}`}: ${error.message}`), { code: codeOf(error.message) });
      }
      const object = new Server(id, String(hostname), real, !!tls);
      servers.set(id, { object, options });
      return object;
    },
  },
});
internal.http = { servers, lastServer: () => ++lastServer, receive, tlsText, STREAMED, RAW, removeSocket, stop: (id) => operation(STOP, id, '') };
