// process and performance.
const started = __bao_now(), timeOrigin = Date.now();
const performance = {
  timeOrigin,
  now: () => __bao_now() - started,
  toJSON() { return { timeOrigin }; },
};

const VERSIONS = { bao: '0.0.1', node: '24.0.0' }; // the Node version whose behaviour is followed
const env = Object.fromEntries(__bao_env().map((entry) => {
  const at = entry.indexOf('=', 1);
  return [entry.slice(0, at), entry.slice(at + 1)];
}));
const listeners = new Map();
let exitCode, exiting = false;
const checkCode = (code) => {
  if (code === undefined || code === null) return 0;
  if (!Number.isInteger(Number(code)) || code === '') throw new TypeError(`process: ${String(code)} is not an exit code`);
  return Number(code);
};
const output = (fd) => ({
  fd,
  isTTY: __bao_system(`tty${fd}`) || undefined,
  get columns() { return __bao_system('columns'); },
  write(data, encoding, callback) {
    __bao_write(fd, typeof data === 'string' ? data : viewOf(data));
    const done = typeof encoding === 'function' ? encoding : callback;
    if (done) queueMicrotask(done);
    return true;
  },
  on() { return this; }, once() { return this; }, end() {},
});
const hrtime = (before) => {
  const ns = BigInt(Math.round(__bao_now() * 1e6)), [s, n] = [Number(ns / 1000000000n), Number(ns % 1000000000n)];
  if (!before) return [s, n];
  return n < before[1] ? [s - before[0] - 1, n - before[1] + 1e9] : [s - before[0], n - before[1]];
};
hrtime.bigint = () => BigInt(Math.round(__bao_now() * 1e6));

const [execPath, ...programArguments] = __bao_arguments();
const process = {
  title: 'bao', argv: [execPath, ...programArguments], argv0: 'bao', execPath, execArgv: [], env,
  pid: __bao_system('pid'), platform: 'linux', arch: 'x64', version: `v${VERSIONS.node}`, versions: VERSIONS, release: { name: 'node' },
  stdout: output(1), stderr: output(2),
  get exitCode() { return exitCode; },
  set exitCode(code) { exitCode = code; __bao_exit_code(checkCode(code)); },
  cwd: () => __bao_system('cwd'),
  uptime: () => performance.now() / 1000,
  hrtime,
  memoryUsage: Object.assign(() => ({ rss: __bao_system('rss') }), { rss: () => __bao_system('rss') }),
  nextTick(callback, ...args) { queueMicrotask(() => callback(...args)); },
  exit(code) {
    if (code !== undefined) this.exitCode = code;
    if (!exiting) {
      exiting = true;
      this.emit('exit', checkCode(exitCode));
    }
    __bao_exit(checkCode(exitCode));
  },
  // Only 'exit' is ever sent; signals and the rest are for later.
  on(name, listener) { listeners.set(name, [...(listeners.get(name) ?? []), listener]); return this; },
  once(name, listener) {
    const once = (...args) => { this.off(name, once); listener.apply(this, args); };
    once.listener = listener;
    return this.on(name, once);
  },
  off(name, listener) { listeners.set(name, (listeners.get(name) ?? []).filter((l) => l !== listener && l.listener !== listener)); return this; },
  emit(name, ...args) {
    const all = listeners.get(name) ?? [];
    for (const listener of all) listener.apply(this, args);
    return all.length > 0;
  },
  listeners: (name) => [...(listeners.get(name) ?? [])],
  listenerCount: (name) => (listeners.get(name) ?? []).length,
  emitWarning(warning) { __bao_write(2, `(bao) ${warning instanceof Error ? warning : `Warning: ${warning}`}\n`); },
};
process.addListener = process.on;
process.removeListener = process.off;
Object.defineProperty(process, Symbol.toStringTag, { value: 'process' });
__bao_at_exit(() => {
  if (exiting) return;
  exiting = true;
  process.emit('exit', checkCode(exitCode));
});
expose({ performance, process, global: globalThis });
