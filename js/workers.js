// Messages to other threads, and the threads: Worker of the web, and what node:worker_threads is
// made of. A message between threads is a text and buffers (host/workers.cpp). The text is JSON: a
// list of the objects, each with its kind, in which [n] is the object number n and everything
// that JSON lacks is a list that starts with a letter.
const WORKER = 23, NOT_STARTED = -1000;
const { stringify: toJSON, parse: fromJSON } = JSON;
const pack = ({ data, ports }) => {
  const nodes = [], buffers = [], seen = new Map();
  const put = (v) => {
    switch (typeof v) {
      case 'string': case 'boolean': return v;
      case 'number': return Number.isFinite(v) && !Object.is(v, -0) ? v : ['n', Object.is(v, -0) ? '-0' : `${v}`];
      case 'undefined': return ['u'];
      case 'bigint': return ['i', `${v}`];
    }
    if (v === null) return null;
    let at = seen.get(v);
    if (at === undefined) {
      seen.set(v, at = nodes.length);
      nodes.push(null);
      nodes[at] = describe(v);
    }
    return [at];
  };
  const describe = (v) => {
    // Holes stay holes.
    if (Array.isArray(v)) return Object.keys(v).length === v.length ? ['a', ...Array.from(v, put)] : ['h', v.length, ...Object.keys(v).flatMap((key) => [key, put(v[key])])];
    if (Object.getPrototypeOf(v) !== Object.prototype) {
      if (isArrayBuffer(v)) return ['B', buffers.push(v) - 1];
      if (ArrayBuffer.isView(v)) return ['v', v instanceof DataView ? 'DataView' : v[Symbol.toStringTag], put(v.buffer), v.byteOffset, isTracking(v, v) ? null : v instanceof DataView ? v.byteLength : v.length];
      if (isA(v, Map)) return ['m', ...[...v].flatMap(([key, value]) => [put(key), put(value)])];
      if (isA(v, Set)) return ['s', ...Array.from(v, put)];
      if (isA(v, Date)) return ['d', put(+v)];
      if (isA(v, RegExp)) return ['r', v.source, v.flags];
      if (v instanceof MessagePort) return ['p', exportPort(v)];
      if (internal.fileHandles?.is(v)) return ['F', internal.fileHandles.take(v)];
      if (isWasm(v)) return ['W', __bao_wasm_give(v)];
      if (v instanceof DOMException) return ['D', v.message, v.name];
      if (Error.isError(v)) return ['e', v.name, Object.hasOwn(v, 'message') ? v.message : null, `${v.stack ?? ''}`, ...('cause' in v ? [put(v.cause)] : [])];
      if (v instanceof File) return ['f', put(blobBytes(v).slice().buffer), v.type, v.name, v.lastModified];
      if (v instanceof Blob) return ['b', put(blobBytes(v).slice().buffer), v.type];
      if (isA(v, Boolean) || isA(v, Number) || isA(v, String) || isA(v, BigInt)) return ['w', put(v.valueOf())];
      if (isWebKey(v)) return ['c', put(structuredClone(partsOfKey(v)))];
      if (internal.keyObjects?.is(v)) return ['k', put(structuredClone(internal.keyObjects.parts(v)))];
    }
    return ['o', ...Object.keys(v).flatMap((key) => [key, put(v[key])])];
  };
  const text = toJSON([put(data), ports.map(put), nodes]);
  return [text, buffers];
};
const ERRORS = { EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError };
const unpack = (text, buffers) => {
  const [data, ports, nodes] = fromJSON(text), made = [];
  const set = (object, key, value) => Object.defineProperty(object, key, { value, writable: true, enumerable: true, configurable: true });
  const get = (v) => {
    if (!Array.isArray(v)) return v;
    const [kind, value] = v;
    if (kind === 'u') return undefined;
    if (kind === 'n') return Number(value);
    if (kind === 'i') return BigInt(value);
    return made[kind] === undefined ? make(kind, nodes[kind]) : made[kind];
  };
  const make = (at, [kind, ...rest]) => {
    const keep = (object) => made[at] = object;
    switch (kind) {
      case 'o': { const o = keep({}); for (let i = 0; i < rest.length; i += 2) set(o, rest[i], get(rest[i + 1])); return o; }
      case 'a': { const a = keep(new Array(rest.length)); for (let i = 0; i < rest.length; i++) a[i] = get(rest[i]); return a; }
      case 'h': { const a = keep(new Array(rest[0])); for (let i = 1; i < rest.length; i += 2) set(a, rest[i], get(rest[i + 1])); return a; }
      case 'm': { const m = keep(new Map()); for (let i = 0; i < rest.length; i += 2) m.set(get(rest[i]), get(rest[i + 1])); return m; }
      case 's': { const s = keep(new Set()); for (const one of rest) s.add(get(one)); return s; }
      case 'B': return keep(buffers[rest[0]]);
      case 'v': return keep(new (globalThis[rest[0]])(get(rest[1]), rest[2], rest[3] ?? undefined));
      case 'd': return keep(new Date(get(rest[0])));
      case 'r': return keep(new RegExp(rest[0], rest[1]));
      case 'p': return keep(importPort(rest[0]));
      case 'F': requireBuiltin('fs'); return keep(internal.fileHandles.make(rest[0]));
      case 'W': return keep(__bao_wasm_take(rest[0]));
      case 'D': return keep(new DOMException(...rest));
      case 'e': {
        const e = keep(new (ERRORS[rest[0]] ?? Error)(...(rest[1] === null ? [] : [rest[1]])));
        Object.defineProperty(e, 'stack', { value: rest[2], writable: true, configurable: true });
        if (rest.length > 3) Object.defineProperty(e, 'cause', { value: get(rest[3]), writable: true, configurable: true });
        return e;
      }
      case 'f': return keep(new File([get(rest[0])], rest[2], { type: rest[1], lastModified: rest[3] }));
      case 'b': return keep(giveBlob(new Uint8Array(get(rest[0])), rest[1]));
      case 'w': return keep(Object(get(rest[0])));
      case 'c': return keep(keyOfParts(get(rest[0])));
      case 'k': requireBuiltin('crypto'); return keep(internal.keyObjects.make(get(rest[0])));
    }
  };
  return { data: get(data), ports: ports.map(get) };
};

// Ports whose other end is, or was, in another thread: by the number that the host knows them by.
const remotes = new Map();
const exportPort = (port) => {
  const end = takeEnd(port);
  if (!end.remote) {
    const id = __bao_ends(), { other } = end;
    end.remote = id;
    if (other) {
      other.remote = id + 1;
      other.other = undefined;
      remotes.set(id + 1, other);
      __bao_own(id + 1, true);
      holdPort(other.port);
    } else __bao_post(id + 1);
  } else {
    remotes.delete(end.remote);
    __bao_own(end.remote, false);
  }
  // What it was sent and nobody has read goes with it.
  for (const message of end.queue.reverse()) __bao_post(end.remote, ...pack(message), true);
  return end.remote;
};
const importPort = (id) => {
  const end = { queue: [], started: false, closed: false, remote: id }, port = portOf(end);
  remotes.set(id, end);
  if (!__bao_own(id, true)) end.closed = true;
  return port;
};
__bao_on_message((id, text, buffers) => {
  if (typeof id === 'string') return (id[0] === '#' ? heardBroadcast : internal.heardThread)(id.slice(1), unpack(text, buffers).data);
  const end = remotes.get(id);
  if (!end) return;
  if (text === undefined) {
    remotes.delete(id);
    end.closed = true;
    holdPort(end.port);
    // After the messages that are on their way to its listeners.
    return void setImmediate(() => { if (end.port && !end.started && !end.queue.length) takeEnd(end.port); end.port.dispatchEvent(trustedEvent(new Event('close'))); });
  }
  let message;
  try { message = unpack(text, buffers); } catch (error) { return void end.port.dispatchEvent(messageEvent('messageerror', { data: error })); }
  end.queue.push(message);
  deliver(end);
});
// The next message of a port that is not listened to.
internal.takeMessage = (port) => {
  if (port instanceof BroadcastChannel) return takeBroadcast(port);
  const end = endOf(port);
  if (!end) return undefined;
  if (end.queue.length) return end.queue.shift();
  const next = end.remote && __bao_receive(end.remote);
  return next && unpack(...next);
};
// Answers whether there is such a thread.
internal.sendToThread = (thread, name, message, transfer) => __bao_broadcast(Number(thread), name, ...pack(cloneWith(message, transfer)));

if (typeof SharedArrayBuffer === 'function') {
  // The engine's timer for a time limit does not wake the event loop, so one of ours does.
  const { waitAsync } = Atomics;
  Object.defineProperty(Atomics, 'waitAsync', { writable: true, configurable: true, value: function waitAsyncWithLimit(array, index, value, limit) {
    const result = waitAsync(array, index, value, limit);
    if (result.async && limit !== undefined && Number(limit) < Infinity) {
      const timer = setInterval(() => __bao_wake(), Math.max(1, Number(limit)));
      result.value.then(() => clearInterval(timer));
    }
    return result;
  } });
}

// Starts a thread. `hear` has what happens to it: online, error(error), exit(code). `file` is a path,
// or a name when `source` is given.
const startWorker = ({ file, source, kind, data, transfer = [], name = '', env: variables, argv = [], execArgv = [], shared, sharedEnv, stdin, trackFiles, limits }, hear) => {
  const { port1: port, port2: inside } = new MessageChannel(), { port1: control, port2: controlInside } = new MessageChannel();
  const boot = cloneWith({ data, port: inside, control: controlInside, kind, name, env: { ...(variables ?? env) }, argv: argv.map(String), execArgv, shared, sharedEnv, stdin, trackFiles, limits }, [inside, controlInside, ...transfer]);
  // What the program gives is a message of its own, which is read when the other side can make everything.
  const [text, buffers] = pack({ data: boot.data.data, ports: [] });
  boot.data.data = { text, buffers };
  const thread = __bao_worker(file, source, ...pack({ data: boot.data, ports: [] }));
  const asked = new Map();
  let lastAsked = 0;
  const told = ({ data: message }) => {
    if (message.type !== 'answer') return hear[message.type]?.(message);
    asked.get(message.id)?.(message.value);
    asked.delete(message.id);
  };
  control.addEventListener('message', told);
  control.start();
  const ended = operation(WORKER, thread), id = operation.last();
  const exited = ended.then((bytes) => {
    // What it said last comes before the news of its end.
    for (const [one, take] of [[port, (m) => port.dispatchEvent(messageEvent('message', m))], [control, told]]) {
      if (one === port && !endOf(port)?.started) continue;
      for (let m; (m = internal.takeMessage(one));) take(m);
    }
    let code = Number(__bao_decode(bytes, false));
    if (code === NOT_STARTED) {
      code = 1;
      hear.error?.({ error: checks.make(Error, 'ERR_WORKER_INIT_FAILED', 'Worker initialization failure: EMFILE') });
    }
    control.close();
    for (const answer of asked.values()) answer();
    hear.exit?.(code);
    return code;
  });
  port.unref();
  control.unref();
  // What the thread says about itself; undefined when it is over.
  const ask = (what) => new Promise((resolve) => { asked.set(++lastAsked, resolve); control.postMessage({ type: 'ask', id: lastAsked, what }); });
  return { port, thread, exited, ask, tell: (message) => control.postMessage(message), terminate() { __bao_terminate(thread); return exited; }, hold: (on) => __bao_hold(id, on) };
};

// Worker as the web has it. A path is relative to the working directory; `new URL('./x.ts',
// import.meta.url)` is relative to the module.
class Worker extends EventTarget {
  #worker; #over = false;
  constructor(url, { name = '', env, argv, ref = true } = {}) {
    if (!arguments.length) throw new TypeError('Worker: a URL is needed');
    super();
    let file = `${url}`, source;
    if (/^(blob|data):/.test(file)) {
      const blob = file.startsWith('blob:') && internal.resolveObjectURL(file);
      if (blob === undefined) throw new DOMException(`Worker: ${file} is not there any more`, 'NetworkError');
      source = blob ? __bao_decode(blobBytes(blob), false) : dataText(file);
    } else file = requireBuiltin('path').resolve(file.startsWith('file:') ? requireBuiltin('url').fileURLToPath(file) : file);
    this.#worker = startWorker({ file, source, kind: 'web', name: `${name}`, env, argv }, {
      online: () => this.dispatchEvent(trustedEvent(new Event('open'))),
      error: (told) => {
        const error = errorOf(told), event = new ErrorEvent('error', { message: error instanceof Error ? `${error.name}: ${error.message}` : String(error), error, cancelable: true });
        if (this.dispatchEvent(trustedEvent(event)) && !this.onerror) __bao_error(error);
      },
      exit: (code) => { this.#over = true; this.dispatchEvent(trustedEvent(new CloseEvent('close', { code, wasClean: code === 0 }))); },
    });
    const { port } = this.#worker;
    for (const type of ['message', 'messageerror']) port.addEventListener(type, ({ data, ports }) => this.dispatchEvent(messageEvent(type, { data, ports })));
    port.unref();
    port.start();
    if (!ref) this.unref();
  }
  postMessage(...args) { if (!this.#over) this.#worker.port.postMessage(...args); }
  terminate() { this.#worker.terminate(); }
  ref() { this.#worker.hold(true); return this; }
  unref() { this.#worker.hold(false); return this; }
  get threadId() { return this.#worker.thread; }
  get [Symbol.toStringTag]() { return 'Worker'; }
}
for (const type of ['message', 'messageerror', 'error', 'close', 'open']) eventAttribute(Worker, type);
expose({ Worker });
const dataText = (url) => {
  const [, type, body] = /^data:([^,]*),([^]*)$/.exec(url) ?? [];
  if (body === undefined) throw new DOMException('Worker: not a data: URL', 'SyntaxError');
  return /;\s*base64\s*$/i.test(type) ? __bao_decode(fromText(atob(decodeURIComponent(body)), 'latin1'), false) : decodeURIComponent(body);
};

// An error on its way out of a thread, with what the program has put on it.
const tellError = (control, error) => {
  const send = (more) => { control.postMessage({ type: 'error', ...more }); };
  if (typeof error === 'symbol') return send({ symbol: Symbol.keyFor(error) ?? error.description ?? '', error: Symbol.keyFor(error) !== undefined });
  const more = {};
  if (Error.isError(error)) {
    for (const key of Object.keys(error)) try { more[key] = cloneWith(error[key], []).data; } catch { /* it stays here */ }
    try { if (error.name !== 'Error' && !Object.hasOwn(ERRORS, error.name)) more.name = `${error.name}`; } catch { /* a getter */ }
    if (typeof Error.prepareStackTrace === 'function') try { more.stack = `${preparedStack(error)}`; } catch { more.stack = undefined; }
  }
  try { send({ error, more }); } catch {
    let text = 'an error that cannot be told';
    try { text = Error.isError(error) ? `${error.message}` : inspect(error); } catch { /* its own code failed */ }
    send({ error: Object.assign(new Error(text), Error.isError(error) && { stack: `${error.stack}` }), more });
  }
};
const errorOf = ({ error, symbol, more = {} }) => {
  if (symbol !== undefined) return error ? Symbol.for(symbol) : Symbol(symbol);
  for (const key of Object.keys(more)) Object.defineProperty(error, key, { value: more[key], writable: true, enumerable: key !== 'stack' && key !== 'name', configurable: true });
  return error;
};

const booted = __bao_boot();
if (booted) {
  const { data: { data, port, control, kind, name, env: variables, argv, execArgv, shared, sharedEnv, stdin, trackFiles, limits } } = unpack(booted[0], booted[1]);
  for (const key of Object.keys(env)) delete env[key];
  Object.assign(env, variables);
  if (sharedEnv) joinEnv(sharedEnv);
  process.argv.splice(kind === 'node' ? 1 : 2, Infinity, ...argv);
  process.execArgv = execArgv;
  let given;
  internal.worker = { stdin, trackFiles, limits, control, get data() { return (given ??= unpack(data.text, data.buffers)).data; }, port, thread: booted[2], name, kind, shared };
  // What nothing here has caught ends this thread, and is an error of the Worker outside. After
  // `failed`, a listener of the program's threw it.
  internal.workerFailed = (error, failed) => {
    if (!exiting) {
      exiting = true;
      process.exitCode = 1;
      if (!failed) try { process.emit('exit', 1); } catch { /* the first error counts */ }
    }
    tellError(control, error);
    process.reallyExit(exitCode);
  };
  control.addEventListener('message', ({ data: message }) => {
    if (message.type === 'ask') control.postMessage({ type: 'answer', id: message.id, value: message.what === 'cpu' ? process.threadCpuUsage() : requireBuiltin('v8').getHeapStatistics() });
    else internal.workerStreams?.hear(message);
  });
  control.start();
  control.unref();
  if (kind === 'node') {
    // To the Worker outside, which writes it or gives it to who reads there.
    internal.write = (fd, text) => { const stream = standardMade[fd]; if (stream) stream.write(text); else control.postMessage({ type: 'output', stream: fd, chunk: text, encoding: 'utf8' }); };
    const stream = (fd) => once(() => (standardMade[fd] = (requireBuiltin('worker_threads'), internal.workerStreams.make(fd))));
    Object.assign(standard, { stdin: stream(0), stdout: stream(1), stderr: stream(2) });
    const refuse = (what) => () => { throw checks.make(TypeError, 'ERR_WORKER_UNSUPPORTED_OPERATION', `process.${what} is not supported in workers`); }, channel = 'NODE_CHANNEL_FD' in env;
    for (const name of ['abort', 'chdir', ...(channel ? ['send', 'disconnect'] : []), 'setuid', 'seteuid', 'setgid', 'setegid', 'setgroups', 'initgroups']) process[name] = Object.assign(refuse(`${name}()`), { disabled: true });
    if (channel) for (const name of ['channel', 'connected']) Object.defineProperty(process, name, { get: refuse(name), configurable: true });
    process._fatalException = (error) => dealWith(error);
    process.traceProcessWarnings ||= execArgv.includes('--trace-warnings');
    if (execArgv.includes('--no-warnings')) env.NODE_NO_WARNINGS = '1';
  }
  control.postMessage({ type: 'online' });
  // The scope of a worker in the web. Its events are those of the port.
  const scope = {
    self: globalThis, name,
    postMessage: (...args) => port.postMessage(...args),
    close: () => process.exit(0),
    addEventListener(type, ...rest) { port.addEventListener(type, ...rest); if (type === 'message') port.start(); },
    removeEventListener: (...args) => port.removeEventListener(...args),
    dispatchEvent: (event) => port.dispatchEvent(event),
  };
  for (const [key, value] of Object.entries(scope)) Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  for (const type of ['onmessage', 'onmessageerror']) Object.defineProperty(globalThis, type, { get: () => port[type], set: (handler) => { port[type] = handler; }, configurable: true });
}
Object.assign(internal, { startWorker, pack, unpack, errorOf });
