// node:worker_threads, on the threads of js/workers.js.
const EventEmitter = require('events');
const { Readable, Writable } = require('stream');
const { startWorker, errorOf, takeMessage, untransferable, uncloneable, shareEnv, check, worker: self } = globalThis.__bao_internal;
const internal = globalThis.__bao_internal;
const { resolve } = require('path');
const made = require('diagnostics_channel').channel('worker_threads');
const { fileURLToPath } = require('url');

const SHARE_ENV = Symbol.for('nodejs.worker_threads.SHARE_ENV');
const shared = new Map(self?.shared ?? []);
const NAMES = ['stdin', 'stdout', 'stderr'];

// ---- The standard streams of a worker, which are at the other side of a port. Who writes waits until
// the reader wants more.
class Source extends Readable {
  constructor(tell, fd) { super({ read: () => { tell({ type: 'more', stream: fd }); } }); }
}
class Sink extends Writable {
  #waiting = null; #hold;
  constructor(send, hold) {
    super({
      decodeStrings: false,
      write: (chunk, encoding, callback) => {
        send(chunk, encoding);
        if (process._exiting) return callback();
        this.#waiting = callback;
        hold(true);
      },
      final: (callback) => { send(null); callback(); },
    });
    this.#hold = hold;
  }
  more() {
    const callback = this.#waiting;
    if (!callback) return;
    this.#waiting = null;
    this.#hold(false);
    callback();
  }
}
if (self) {
  const streams = [], { control } = self;
  let holds = 0;
  const hold = (on) => { holds += on ? 1 : -1; if (holds) control.ref(); else control.unref(); };
  internal.workerStreams = {
    make(fd) {
      if (fd) streams[fd] = new Sink((chunk, encoding) => { control.postMessage({ type: 'output', stream: fd, chunk, encoding }); }, hold);
      else {
        let held = false;
        const stream = streams[0] = new Source((message) => { if (!held && self.stdin) { held = true; hold(true); } control.postMessage(message); }, 0);
        stream.once('close', () => { if (held) hold(false); });
        if (!self.stdin) stream.push(null);
      }
      return Object.assign(streams[fd], { fd });
    },
    hear({ type, stream, chunk, encoding }) { if (type === 'more') streams[stream]?.more(); else if (type === 'input') process.stdin.push(chunk, encoding); },
  };
}

const LIMITS = { maxYoungGenerationSizeMb: 48, maxOldGenerationSizeMb: 2096, codeRangeSizeMb: 0, stackSizeMb: 4 };
const notRunning = () => check.make(Error, 'ERR_WORKER_NOT_RUNNING', 'Worker instance not running');
class Worker extends EventEmitter {
  #worker; #over = false; #name = 'WorkerThread'; #limits; #out = []; #piped; #stdin = null; #hold = { on: true };
  constructor(file, options = {}) {
    super();
    const { workerData, transferList, name, eval: isCode, env } = options;
    if (options.execArgv) check.array(options.execArgv, 'options.execArgv');
    if (options.argv) check.array(options.argv, 'options.argv');
    let source, path;
    if (isCode) {
      if (typeof file !== 'string') { const { code, message } = check.invalidValue('options.eval', isCode, "must be false when 'filename' is not a string"); throw check.make(TypeError, code, message); }
      source = file;
      path = '[worker eval]';
    } else if (file instanceof URL && file.protocol === 'data:') {
      source = `import ${JSON.stringify(file.href)};`;
      path = file.href;
    } else {
      if (typeof file !== 'string' && !(file instanceof URL)) throw check.invalidType('filename', ['string', 'URL'], file);
      if (typeof file === 'string' && !/^(\/|\.\.?\/)/.test(file)) {
        const wrap = /^(file:\/\/|data:)/.exec(file)?.[1];
        throw check.make(TypeError, 'ERR_WORKER_PATH', `The worker script or module filename must be an absolute path or a relative path starting with './' or '../'.${wrap ? ` Wrap ${wrap} URLs with \`new URL\`.` : ''} Received "${file}"`);
      }
      path = file = resolve(file instanceof URL ? fileURLToPath(file) : file);
    }
    if (env !== undefined && env !== null && typeof env !== 'object' && env !== SHARE_ENV) throw check.make(TypeError, 'ERR_INVALID_ARG_TYPE', `The "options.env" property must be of type object or one of undefined, null, or worker_threads.SHARE_ENV.${check.received(env)}`);
    if (name) this.#name = check.string(name, 'options.name').trim();
    this.#limits = { ...LIMITS };
    for (const key of Object.keys(LIMITS)) if (typeof options.resourceLimits?.[key] === 'number') this.#limits[key] = options.resourceLimits[key];
    this.#piped = [false, !options.stdout, !options.stderr];
    const held = this.#hold;
    held.gone = internal.hooks?.made('WORKER', { hasRef: () => held.on });
    this.#worker = startWorker({
      file: String(file), source, kind: 'node', data: workerData, transfer: transferList, name: this.#name, argv: [path, ...(options.argv ?? []).map(String)], execArgv: options.execArgv ?? process.execArgv, shared: [...shared],
      env: env === SHARE_ENV ? {} : env ? Object.fromEntries(Object.entries(env).map(([key, value]) => [key, `${value}`])) : undefined, sharedEnv: env === SHARE_ENV ? shareEnv() : 0,
      stdin: !!options.stdin, trackFiles: !!(options.trackUnmanagedFds ?? true), limits: this.#limits,
    }, {
      online: () => this.emit('online'), error: (told) => this.emit('error', errorOf(told)), exit: (code) => this.#exit(code),
      more: () => this.#stdin?.more(),
      output: ({ stream, chunk, encoding }) => {
        if (this.#out[stream]) return void this.#out[stream].push(chunk, encoding);
        if (!this.#piped[stream]) return void this.#output(stream).push(chunk, encoding);
        if (chunk !== null) { if (typeof chunk === 'string' && /^utf-?8$/i.test(encoding)) internal.write(stream, chunk); else process[NAMES[stream]].write(chunk, encoding); }
        this.#worker.tell({ type: 'more', stream });
      },
    });
    if (options.stdin) this.#stdin = new Sink((chunk, encoding) => { if (!this.#over) this.#worker.tell({ type: 'input', chunk, encoding }); }, () => {});
    const { port } = this.#worker;
    for (const type of ['message', 'messageerror']) port.on(type, (data) => this.emit(type, data));
    port.unref();
    const listened = (name, on) => { if (name === 'message' && !this.#over && this.listenerCount(name) === 0) { if (on) port.ref(); else port.unref(); } };
    super.on('newListener', (name) => listened(name, true));
    super.on('removeListener', (name) => listened(name, false));
    this.performance = { eventLoopUtilization: () => ({ idle: 0, active: 0, utilization: 0 }) };
    process.nextTick(() => process.emit('worker', this));
    if (made.hasSubscribers) made.publish({ worker: this });
  }
  #output(fd) {
    if (!this.#out[fd]) {
      const stream = this.#out[fd] = new Source((message) => { if (!this.#over) this.#worker.tell(message); }, fd);
      if (this.#piped[fd]) stream.on('data', (chunk) => { process[NAMES[fd]].write(chunk); });
      if (this.#over) stream.push(null);
    }
    return this.#out[fd];
  }
  #exit(code) {
    this.#over = true;
    this.removeAllListeners('message');
    this.removeAllListeners('messageerror');
    this.#worker.port.unref();
    for (const stream of this.#out) if (stream && !stream.readableEnded) stream.push(null);
    const held = this.#hold;
    held.on = true;
    setTimeout(() => { held.on = undefined; held.gone?.(); }, 0);
    this.emit('exit', code);
    this.removeAllListeners();
  }
  postMessage(...args) { if (!this.#over) this.#worker.port.postMessage(...args); }
  terminate() {
    if (this.#over) return Promise.resolve();
    this.ref();
    return this.#worker.terminate();
  }
  async [Symbol.asyncDispose]() { await this.terminate(); }
  #ref(on) { if (this.#over) return; this.#hold.on = on; this.#worker.hold(on); if (on) this.#worker.port.ref(); else this.#worker.port.unref(); }
  ref() { this.#ref(true); }
  unref() { this.#ref(false); }
  get threadId() { return this.#over ? -1 : this.#worker.thread; }
  get threadName() { return this.#over ? null : this.#name; }
  get stdin() { return this.#stdin; }
  get stdout() { return this.#output(1); }
  get stderr() { return this.#output(2); }
  get resourceLimits() { return this.#over ? {} : { ...this.#limits }; }
  async #ask(what) {
    const answer = this.#over ? undefined : await this.#worker.ask(what);
    if (!answer) throw notRunning();
    return answer;
  }
  cpuUsage(prev) {
    if (prev) {
      check.object(prev, 'prev');
      for (const key of ['user', 'system']) if (!(check.number(prev[key], `prev.${key}`) >= 0 && prev[key] <= Number.MAX_SAFE_INTEGER)) throw check.outOfRange(`prev.${key}`, `>= 0 && <= ${Number.MAX_SAFE_INTEGER}`, prev[key]);
    }
    return this.#ask('cpu').then(({ user, system }) => (prev ? { user: user - prev.user, system: system - prev.system } : { user, system }));
  }
  getHeapStatistics() { return this.#ask('heap'); }
}

// ---- Messages to any thread, which says by shared memory what became of them
const DELIVERED = 0, NOBODY = 1, FAILED = 2;
internal.heardThread = (source, { value, memory }) => {
  let result = NOBODY;
  try { if (process.emit('workerMessage', value, Number(source))) result = DELIVERED; } catch { result = FAILED; }
  const status = new Int32Array(memory);
  Atomics.store(status, 1, result);
  Atomics.store(status, 0, 1);
  Atomics.notify(status, 0, 1);
};
const threadId = self?.thread ?? 0;
async function postMessageToThread(target, value, transferList, timeout) {
  if (typeof transferList === 'number' && timeout === undefined) [timeout, transferList] = [transferList, []];
  if (timeout !== undefined && !(check.number(timeout, 'timeout') >= 0)) throw check.outOfRange('timeout', '>= 0', timeout);
  if (target === threadId) throw check.make(Error, 'ERR_WORKER_MESSAGING_SAME_THREAD', 'Cannot sent a message to the same thread');
  const memory = new SharedArrayBuffer(8), status = new Int32Array(memory), { value: answer } = Atomics.waitAsync(status, 0, 0, timeout);
  const known = internal.sendToThread(target, `!${threadId}`, { value, memory }, transferList ?? []);
  if (known && await answer === 'timed-out') throw check.make(Error, 'ERR_WORKER_MESSAGING_TIMEOUT', 'Sending a message to another thread timed out');
  if (!known || status[1] === NOBODY) throw check.make(Error, 'ERR_WORKER_MESSAGING_FAILED', 'Cannot find the destination thread or listener');
  if (status[1] === FAILED) throw check.make(Error, 'ERR_WORKER_MESSAGING_ERRORED', 'The destination thread threw an error while processing the message');
}

const markable = (value) => (typeof value === 'object' && value !== null) || typeof value === 'function';
module.exports = {
  isMainThread: !self, isInternalThread: false, parentPort: self?.port ?? null, workerData: self?.data ?? null, threadId, threadName: self?.name ?? '', resourceLimits: self?.limits ?? {}, SHARE_ENV,
  Worker, MessageChannel, MessagePort, BroadcastChannel: globalThis.BroadcastChannel, postMessageToThread,
  markAsUntransferable(value) { if (markable(value)) untransferable.add(value); }, isMarkedAsUntransferable: (value) => markable(value) && untransferable.has(value), markAsUncloneable(value) { if (markable(value)) uncloneable.add(value); },
  // Workers get a copy when they start.
  getEnvironmentData: (key) => shared.get(key), setEnvironmentData(key, value) { if (value === undefined) shared.delete(key); else shared.set(key, value); },
  receiveMessageOnPort(port) {
    if (!(port instanceof MessagePort) && !(port instanceof BroadcastChannel)) throw check.make(TypeError, 'ERR_INVALID_ARG_TYPE', 'The "port" argument must be a MessagePort instance');
    const next = takeMessage(port);
    return next && { message: next.data };
  },
};
