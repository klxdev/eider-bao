// Bao.serve.
const servers = new Map(); // by id: { object, options }, or { raw } for node:http
let lastServer = 0;

const fail = (id, error) => {
  printError(error);
  leaving.delete(id);
  if (departed.delete(id)) return;
  __bao_respond(id, 500, 'content-type\0text/plain\0', 'Internal Server Error');
};
// Requests that were answered with an upgrade, until their handler returns.
const upgraded = new Set();
// Ways to answer (core/serve.ei), times 1000.
const STREAMED = 1000, WEBSOCKET = 2000, RAW = 3000, SENT_FILE = 4000, CUT = 5000;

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
    connections.set(line, () => { // told only of the end
      cancel(new DOMException('the client has gone', 'AbortError'));
      leaving.get(id)?.();
      leaving.delete(id);
    });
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
    leaving.delete(id);
    if (begun) writePiece(line, PIECE.end).catch(() => {});
    else __bao_respond(id, status, headers, concat(parts));
  } catch (error) {
    clearImmediate(soon);
    if (!begun) return fail(id, error);
    printError(error);
    dropConnection(line);
  }
};
// A file goes out without coming through JavaScript; a client may ask for one part of it.
const sendFile = (id, response, file, request) => {
  const [path, from] = placeOf(file), known = statOf(path);
  if (!known) throw Object.assign(new Error(`ENOENT: open '${path}'`), { code: 'ENOENT', syscall: 'open', path });
  if (known.kind !== 1) throw Object.assign(new Error(`EISDIR: read '${path}'`), { code: 'EISDIR', syscall: 'read', path });
  const { size } = file, headers = new Headers(response.headers);
  let { status } = response, start = 0, length = size;
  const range = status === 200 && !headers.has('content-range') && /^bytes=(\d*)-(\d*)$/.exec(headerOf(request, 'range') ?? '');
  headers.set('accept-ranges', 'bytes');
  if (!headers.has('last-modified')) headers.set('last-modified', new Date(known.time).toUTCString());
  if (range && (range[1] || range[2])) {
    const last = range[1] ? Math.min(range[2] ? Number(range[2]) : Infinity, size - 1) : size - 1;
    start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    if (range[1] && range[2] && Number(range[2]) < start) start = 0; // not a range, so all of it
    else if (start >= size) {
      headers.set('content-range', `bytes */${size}`);
      headers.delete('content-type');
      return __bao_respond(id, 416, joinHeaders(headers));
    } else {
      status = 206;
      length = last - start + 1;
      headers.set('content-range', `bytes ${start}-${last}/${size}`);
    }
  }
  headers.set('content-length', `${length}`);
  if (!length) return __bao_respond(id, status, joinHeaders(headers));
  __bao_respond(id, status + SENT_FILE, joinHeaders(headers), `${path}\0${from + start}\0${length}\0`);
};
const answer = (id, response, request, failed = fail) => {
  if (upgraded.delete(id)) return void leaving.delete(id);
  if (departed.delete(id)) { // nobody is there to get it
    const body = response instanceof Response && !response.bodyUsed ? takeBody(response, true) : undefined;
    if (body instanceof ReadableStream) body.cancel(new DOMException('the client has gone', 'AbortError')).catch(() => {});
    return;
  }
  try {
    if (!(response instanceof Response)) throw new TypeError('the handler did not answer a Response');
    const headers = headOf(response), body = takeBody(response, true);
    if (body instanceof ReadableStream) sendStream(id, response.status, headers, body, request.method === 'HEAD');
    else if (body instanceof BaoFile) sendFile(id, response, body, request);
    else __bao_respond(id, response.status, headers, body ?? undefined);
    if (!(body instanceof ReadableStream)) leaving.delete(id);
  } catch (error) { failed(id, error); }
};

// `routes`: paths with `:name` parts and `*` at the end, to a handler, a response, a file, or one of
// those for each method. A fixed part goes before a named one, and that before `*`.
const routeTree = (routes) => {
  const root = { fixed: new Map() };
  for (const [path, target] of Object.entries(routes)) {
    if (target === undefined || target === false) continue;
    if (!path.startsWith('/')) throw new TypeError(`Bao.serve: the route ${JSON.stringify(path)} must start with /`);
    let node = root;
    const names = [];
    for (const part of path.slice(1).split('/')) {
      if (part === '*') { node = node.rest ??= { fixed: new Map() }; break; }
      if (part.startsWith(':')) { names.push(part.slice(1)); node = node.named ??= { fixed: new Map() }; } else {
        if (!node.fixed.has(part)) node.fixed.set(part, { fixed: new Map() });
        node = node.fixed.get(part);
      }
    }
    node.route = { target, names };
  }
  return root;
};
const findRoute = (node, parts, at, values) => {
  if (at === parts.length) return node.route && { ...node.route, values } || (node.rest?.route && { ...node.rest.route, values });
  const fixed = node.fixed.get(parts[at]);
  return (fixed && findRoute(fixed, parts, at + 1, values)) || (node.named && parts[at] && findRoute(node.named, parts, at + 1, [...values, parts[at]]))
    || (node.rest?.route && { ...node.rest.route, values });
};
const plainPart = (part) => { if (!part.includes('%')) return part; try { return decodeURIComponent(part); } catch { return part; } };
const METHOD_NAMES = new Set(['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']);
const routed = (tree, request, method, target, server) => {
  const query = target.indexOf('?'), path = query < 0 ? target : target.slice(0, query);
  const found = findRoute(tree, path.slice(1).split('/').map(plainPart), 0, []);
  if (!found) return undefined;
  let handler = found.target;
  if (typeof handler === 'object' && !(handler instanceof Response) && !(handler instanceof Blob)) {
    handler = handler[method] ?? (method === 'HEAD' ? handler.GET : undefined);
    if (handler === undefined) return undefined;
  }
  Object.defineProperty(request, 'params', { value: Object.fromEntries(found.names.map((name, i) => [name, found.values[i]])), enumerable: true, configurable: true });
  if (typeof handler === 'function') return handler(request, server);
  if (method !== 'GET' && method !== 'HEAD' && handler === found.target) return undefined; // what is fixed is only read
  return handler instanceof Blob ? new Response(handler) : handler.clone();
};
const receive = (id, server, method, target, headers, body) => {
  const { object, options, raw } = servers.get(server) ?? {};
  if (raw) return raw(id, method, target, headers, body); // node:http
  if (!object) return fail(id, new Error('a request came after the server stopped'));
  const request = makeRequest(method, target, headers, body, object, id);
  const recover = (error) => {
    if (upgraded.delete(id)) return uncaught(error);
    if (typeof options.error !== 'function') return fail(id, error);
    try {
      Promise.resolve(options.error(error)).then((response) => answer(id, response, request), (error) => fail(id, error));
    } catch (error) { fail(id, error); }
  };
  const give = (response) => answer(id, response, request, (_, error) => recover(error));
  let response;
  try {
    if (options.tree) response = routed(options.tree, request, method, target, object);
    if (response === undefined) response = options.fetch ? options.fetch(request, object) : new Response('Not Found', { status: 404 });
  } catch (error) { return recover(error); }
  if (response instanceof Response) return give(response);
  Promise.resolve(response).then(give, recover);
};

// Certificates and key for the host, each PEM text or bytes.
const tlsText = (options) => {
  refuseTls(options);
  const cert = pemText(options.cert), key = pemText(options.key), { requestCert = false, rejectUnauthorized = true } = options;
  if (!cert || !key) throw new TypeError('tls: both `cert` and `key` are needed, as PEM');
  const ca = requestCert ? pemText(options.ca) : '';
  if (requestCert && !ca) throw new TypeError('tls: `requestCert` needs `ca`, the authorities whose certificates clients may show');
  return `${cert}\0${key}\0${ca}\0${!requestCert ? '' : rejectUnauthorized !== false ? 'require' : 'request'}\0`;
};

// The file of a Unix socket stays when nobody listens any more.
// What core/serve.ei wants to know: see `start` there.
const serveText = ({ tls, maxRequestBodySize = 134217728, idleTimeout = 10, http2 = !!tls }) => {
  if (!Number.isInteger(maxRequestBodySize) || maxRequestBodySize < 0) throw new TypeError('Bao.serve: maxRequestBodySize must be a number of bytes');
  if (!Number.isInteger(idleTimeout) || idleTimeout < 0 || idleTimeout > 255) throw new TypeError('Bao.serve: idleTimeout must be from 0 to 255 seconds');
  return `${tls ? tlsText(tls) : '\0\0\0\0'}${maxRequestBodySize}\0${idleTimeout || 1000000000}\0${http2 ? 1 : ''}\0`;
};
const optionsOf = (options) => {
  const { fetch, routes } = options;
  if (fetch !== undefined && typeof fetch !== 'function') throw new TypeError('Bao.serve: fetch must be a function');
  if (!fetch && !routes) throw new TypeError('Bao.serve: fetch must be a function, or there must be routes');
  return { ...options, tree: routes && routeTree(routes) };
};
// SIGTERM, when the program does not listen for it itself: the servers stop listening, and the
// process ends when the requests in progress are answered, or after 10 seconds.
const stopping = () => {
  if (process.listenerCount('SIGTERM') > 1) return; // the program has taken it over
  process.off('SIGTERM', stopping);
  const end = () => __bao_kill(process.pid, SIGNALS.SIGTERM);
  setTimeout(end, 10000);
  Promise.allSettled([...servers.values()].map(({ object }) => object?.stop())).then(() => setImmediate(end));
};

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
    if (id === undefined || departed.has(id) || request.headers.get('upgrade')?.toLowerCase() !== 'websocket' || !request.headers.has('sec-websocket-key')) return false;
    const extra = new Headers(headers), offered = request.headers.get('sec-websocket-protocol');
    const protocol = extra.get('sec-websocket-protocol') ?? offered?.split(',')[0].trim() ?? '';
    extra.delete('sec-websocket-protocol');
    upgraded.add(id);
    new ServerWebSocket(-id, handlers, this.#topics, data, this.requestIP(request)?.address);
    __bao_respond(id, 101 + WEBSOCKET, joinHeaders(extra), protocol);
    return true;
  }
  publish(topic, data) { return publishTo(this.#topics, topic, data); }
  // Other handlers or routes from now on.
  reload(options) { const server = servers.get(this.#id); if (server) server.options = optionsOf({ ...server.options, ...options }); return this; }
  // Handles a request that did not come from outside.
  async fetch(input, init) {
    const request = new Request(typeof input === 'string' ? new URL(input, this.url) : input, init), { options } = servers.get(this.#id), url = new URL(request.url);
    return (options.tree && await routed(options.tree, request, request.method, url.pathname, this)) ?? (options.fetch ? options.fetch(request, this) : new Response('Not Found', { status: 404 }));
  }
  get id() { return `${this.#id}`; }
  get development() { return false; }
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
    argv: process.argv, env, ...EXTRAS,
    get main() { return process.argv[1]; },
    get stdin() { return new BaoFile(0); }, get stdout() { return new BaoFile(1); }, get stderr() { return new BaoFile(2); },
    serve(options) {
      const { sharing } = internal, { unix, reusePort, hostname = unix ?? '127.0.0.1', port = unix ? 0 : env.PORT || 3000, tls } = options ?? {}, checked = optionsOf(options ?? {});
      const number = Number(port) || (unix ? 0 : sharing?.port() ?? 0);
      if (!Number.isInteger(number) || number < 0 || number > 65535) throw new TypeError('Bao.serve: port must be an integer from 0 to 65535');
      const id = ++lastServer, host = hostname === 'localhost' ? '127.0.0.1' : String(hostname);
      const how = serveText(checked);
      let real;
      try { real = __bao_serve(id, (sharing || reusePort) && !unix ? `+${host}` : host, number, receive, how); } catch (error) {
        throw Object.assign(new Error(`cannot listen on ${unix ?? `port ${number}`}: ${error.message}`), { code: codeOf(error.message) });
      }
      const object = new Server(id, String(hostname), real, !!tls);
      servers.set(id, { object, options: checked });
      sharing?.opened(object, { address: host, port: real });
      if (!process.listenerCount('SIGTERM')) process.on('SIGTERM', stopping);
      return object;
    },
  },
});
internal.http = { servers, lastServer: () => ++lastServer, receive, tlsText, trustText, refuseTls, pemText, systemAuthorities, extraAuthorities, setAuthorities: (text) => { authorities = text; }, getAuthorities: defaultAuthorities, STREAMED, RAW, CUT, removeSocket, stop: (id) => operation(STOP, id, '') };
