// node:worker_threads, on the threads of js/workers.js.
const EventEmitter = require('events');
const { startWorker, takeMessage, worker: self } = globalThis.__bao_internal;
const { resolve } = require('path');
const made = require('diagnostics_channel').channel('worker_threads');
const { fileURLToPath } = require('url');

const SHARE_ENV = Symbol.for('nodejs.worker_threads.SHARE_ENV');
const uncloneable = new WeakSet(), shared = new Map(self?.shared ?? []);

class Worker extends EventEmitter {
  #worker; #exit;
  constructor(file, options = {}) {
    super();
    const { workerData, transferList, argv, execArgv, name = '', eval: isCode } = options;
    if (options.env !== undefined && options.env !== null && typeof options.env !== 'object' && options.env !== SHARE_ENV) throw Object.assign(new TypeError('The "options.env" property must be of type object or one of undefined, null, or worker_threads.SHARE_ENV.'), { code: 'ERR_INVALID_ARG_TYPE' });
    let source;
    if (isCode) source = String(file);
    else if (file instanceof URL && file.protocol === 'data:') source = decodeURIComponent(file.href.slice(file.href.indexOf(',') + 1));
    else {
      if (typeof file !== 'string' && !(file instanceof URL)) throw Object.assign(new TypeError('The "filename" argument must be of type string or an instance of URL.'), { code: 'ERR_INVALID_ARG_TYPE' });
      if (typeof file === 'string' && !/^(\/|\.\.?\/)/.test(file)) throw Object.assign(new TypeError(`The worker script or module filename must be an absolute path or a relative path starting with './' or '../'. Received "${file}"`), { code: 'ERR_WORKER_PATH' });
      file = resolve(file instanceof URL ? fileURLToPath(file) : file);
    }
    this.#worker = startWorker({
      file: String(file), source, kind: 'node', data: workerData, transfer: transferList, name, argv, execArgv, shared: [...shared],
      env: options.env === SHARE_ENV ? undefined : options.env ?? undefined,
    }, { online: () => this.emit('online'), error: (error) => this.emit('error', error), exit: (code) => { this.#exit = code; this.threadId = -1; this.emit('exit', code); } });
    this.threadId = this.#worker.thread;
    this.threadName = name;
    this.resourceLimits = options.resourceLimits ?? {};
    this.stdin = this.stdout = this.stderr = null;
    const { port } = this.#worker;
    for (const type of ['message', 'messageerror']) port.on(type, (data) => this.emit(type, data));
    port.unref();
    this.performance = { eventLoopUtilization: () => ({ idle: 0, active: 0, utilization: 0 }) };
    if (made.hasSubscribers) made.publish({ worker: this });
  }
  postMessage(...args) { if (this.#exit === undefined) this.#worker.port.postMessage(...args); }
  terminate() { return this.#exit === undefined ? this.#worker.terminate() : Promise.resolve(undefined); }
  ref() { this.#worker.hold(true); }
  unref() { this.#worker.hold(false); }
  async [Symbol.asyncDispose]() { await this.terminate(); }
}

module.exports = {
  isMainThread: !self, isInternalThread: false, parentPort: self?.port ?? null, workerData: self?.data ?? null, threadId: self?.thread ?? 0, threadName: self?.name ?? '', resourceLimits: {}, SHARE_ENV,
  Worker, MessageChannel, MessagePort, BroadcastChannel: globalThis.BroadcastChannel,
  markAsUntransferable() {}, isMarkedAsUntransferable: () => false, markAsUncloneable(value) { uncloneable.add(value); },
  // Workers get a copy when they start.
  getEnvironmentData: (key) => shared.get(key), setEnvironmentData(key, value) { if (value === undefined) shared.delete(key); else shared.set(key, value); },
  receiveMessageOnPort(port) {
    if (!(port instanceof MessagePort)) throw Object.assign(new TypeError('The "port" argument must be a MessagePort instance'), { code: 'ERR_INVALID_ARG_TYPE' });
    const next = takeMessage(port);
    return next && { message: next.data };
  },
};
