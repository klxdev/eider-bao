// node:child_process over core/jobs.ei.
const EventEmitter = require('events');
const net = require('net');
const { operation, FILE, nextId, codeOf, SIGNALS } = globalThis.__bao_internal;
const SPAWN = 102, WAIT = 103, RUN = 104, ADOPT = 22;
const decode = (bytes) => new TextDecoder().decode(bytes);
const invalid = (name, type, value) => Object.assign(new TypeError(`The "${name}" argument must be of type ${type}. Received ${value === null ? 'null' : typeof value}`), { code: 'ERR_INVALID_ARG_TYPE' });
const spawnError = (error, file, args, sync) => {
  const code = codeOf(error.message) ?? 'ENOENT', syscall = `${sync ? 'spawnSync' : 'spawn'} ${file}`;
  return Object.assign(new Error(`${syscall} ${code}`), { errno: { ENOENT: -2, EACCES: -13, ENOTDIR: -20 }[code], code, syscall, path: file, spawnargs: args });
};
const signalName = (number) => Object.keys(SIGNALS).find((name) => SIGNALS[name] === number) ?? null;
const optional = (file, args, options) => {
  if (typeof file !== 'string' || !file) throw invalid('file', 'string', file);
  if (!Array.isArray(args)) [args, options] = [[], args ?? options];
  return [file, args.map(String), { ...options }];
};
// stdin, stdout and stderr as core/jobs.ei has them.
const stdioOf = (stdio = 'pipe') => {
  const list = Array.isArray(stdio) ? [...stdio] : [stdio, stdio, stdio];
  while (list.length < 3) list.push('pipe');
  return list.slice(0, 3).map((one, i) => {
    if (one === undefined || one === null || one === 'overlapped') return 'pipe';
    if (one === 'pipe' || one === 'ignore' || one === 'inherit') return one;
    if (one === 'ipc') throw Object.assign(new Error('bao has no IPC channel to child processes yet'), { code: 'ERR_METHOD_NOT_IMPLEMENTED' });
    const fd = typeof one === 'number' ? one : one.fd;
    if (!Number.isInteger(fd)) throw Object.assign(new TypeError(`The argument 'stdio' is invalid. Received ${String(one)}`), { code: 'ERR_INVALID_ARG_VALUE' });
    return fd === i ? 'inherit' : String(fd);
  });
};
const describe = (file, args, options, stdio) => {
  if (options.shell) {
    const line = [file, ...args].join(' ');
    [file, args] = [typeof options.shell === 'string' ? options.shell : '/bin/sh', ['-c', line]];
  }
  const env = Object.entries(options.env ?? process.env).filter(([, value]) => value !== undefined).map(([name, value]) => `${name}=${value}`);
  const cwd = options.cwd instanceof URL ? require('url').fileURLToPath(options.cwd) : options.cwd ?? '';
  // The program is looked for on the PATH that it gets.
  const parts = [...stdio, options.detached ? '1' : '', cwd, String(env.length), ...env, file, ...args];
  if (parts.some((part) => part.includes('\0'))) throw Object.assign(new TypeError('The arguments must be strings without null bytes'), { code: 'ERR_INVALID_ARG_VALUE' });
  return `${parts.join('\0')}\0`;
};

class ChildProcess extends EventEmitter {
  #running = false; #watch;
  constructor() {
    super();
    this.pid = undefined;
    this.exitCode = this.signalCode = null;
    this.killed = this.connected = false;
    this.stdin = this.stdout = this.stderr = null;
    this.stdio = [null, null, null];
  }
  _start(file, args, options) {
    this.spawnfile = file;
    this.spawnargs = [options.argv0 ?? file, ...args];
    const stdio = stdioOf(options.stdio), what = describe(file, args, options, stdio);
    let started;
    try { started = decode(__bao_file(SPAWN, what)).split(' ').map(Number); } catch (error) {
      // As in Node, the streams are there, and empty.
      this.stdio = stdio.map((kind) => { if (kind !== 'pipe') return null; const s = new net.Socket(); process.nextTick(() => s.destroy()); return s; });
      [this.stdin, this.stdout, this.stderr] = this.stdio;
      const failed = spawnError(error, options.cwd && !require('fs').existsSync(options.cwd) ? file : file, args);
      process.nextTick(() => { this.emit('error', failed); this.emit('close', failed.errno, null); });
      return this;
    }
    this.pid = started[0];
    this.#running = true;
    let open = 1;
    const closed = () => { if (--open === 0) this.emit('close', this.exitCode, this.signalCode); };
    this.stdio = started.slice(1).map((fd, i) => {
      if (fd < 0) return null;
      const id = nextId(), socket = new net.Socket({ id, allowHalfOpen: i === 0 });
      __bao_queue(id, ADOPT, fd * 2 + (i === 0 ? 1 : 0));
      if (i > 0) { open++; socket.on('close', closed); socket.writable = false; } else socket.on('error', () => {});
      return socket;
    });
    [this.stdin, this.stdout, this.stderr] = this.stdio;
    process.nextTick(() => this.emit('spawn'));
    const wait = operation(FILE, WAIT, String(this.pid));
    this.#watch = operation.last();
    wait.then((text) => {
      const [code, signal] = decode(text).split(' ').map(Number);
      this.#running = false;
      if (signal) this.signalCode = signalName(signal);
      else this.exitCode = code;
      this.stdin?.destroy();
      this.emit('exit', this.exitCode, this.signalCode);
      // What is left in the pipes is read even when nobody asked for it.
      for (const stream of [this.stdout, this.stderr]) if (stream && stream._readableState.flowing === null && !stream.listenerCount('readable')) stream.resume();
      closed();
    }, (error) => this.emit('error', error));
    if (options.signal) {
      const stop = () => { if (this.kill(options.killSignal)) this.emit('error', Object.assign(new Error('The operation was aborted', { cause: options.signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' })); };
      if (options.signal.aborted) process.nextTick(stop); else { options.signal.addEventListener('abort', stop, { once: true }); this.once('exit', () => options.signal.removeEventListener('abort', stop)); }
    }
    if (options.timeout > 0) { const timer = setTimeout(() => this.kill(options.killSignal), options.timeout); this.once('exit', () => clearTimeout(timer)); }
    return this;
  }
  kill(signal = 'SIGTERM') {
    if (!this.#running) return false;
    const number = typeof signal === 'number' ? signal : SIGNALS[signal];
    if (number === undefined) throw Object.assign(new TypeError(`Unknown signal: ${signal}`), { code: 'ERR_UNKNOWN_SIGNAL' });
    const sent = __bao_kill(this.pid, number) === 0;
    if (sent && number) this.killed = true;
    return sent;
  }
  ref() { if (this.#running) __bao_hold(this.#watch, true); return this; }
  unref() { if (this.#running) __bao_hold(this.#watch, false); return this; }
  [Symbol.dispose]() { this.kill(); }
}
const spawn = (...args) => { const [file, list, options] = optional(...args); return new ChildProcess()._start(file, list, options); };

const failure = (command, code, signal, killed, out) => Object.assign(new Error(`Command failed: ${command}\n${out.stderr ?? ''}`), { code, killed, signal, cmd: command });
const execFile = (file, ...rest) => {
  const callback = typeof rest.at(-1) === 'function' ? rest.pop() : undefined;
  const [, args, options] = optional(file, ...rest), child = spawn(file, args, { ...options, stdio: 'pipe', timeout: undefined });
  const encoding = options.encoding === undefined ? 'utf8' : options.encoding, most = options.maxBuffer ?? 1048576;
  const parts = { stdout: [], stderr: [] };
  let failed, ended = false;
  const timer = options.timeout > 0 ? setTimeout(() => child.kill(options.killSignal), options.timeout) : undefined;
  for (const name of ['stdout', 'stderr']) {
    let size = 0;
    child[name]?.on('data', (chunk) => {
      size += chunk.length;
      if (size > most && !failed) {
        parts[name].push(chunk.subarray(0, Math.max(0, most - size + chunk.length)));
        failed = Object.assign(new RangeError(`${name} maxBuffer length exceeded`), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' });
        child.kill(options.killSignal);
      } else if (!failed) parts[name].push(chunk);
    });
  }
  const end = (error) => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    const out = Object.fromEntries(Object.entries(parts).map(([name, list]) => {
      const bytes = Buffer.concat(list);
      return [name, encoding && encoding !== 'buffer' ? bytes.toString(encoding) : bytes];
    }));
    error ??= failed;
    if (!error && (child.exitCode || child.signalCode)) error = failure([file, ...args].join(' '), child.exitCode, child.signalCode, child.killed, out);
    if (error) Object.assign(error, out.stdout !== undefined && { stdout: out.stdout, stderr: out.stderr }, { cmd: options.shell ? file : [file, ...args].join(' ') });
    callback?.(error ?? null, out.stdout, out.stderr);
  };
  child.on('error', end);
  child.on('close', () => end());
  return child;
};
const exec = (command, options, callback) => {
  if (typeof options === 'function') [options, callback] = [undefined, options];
  return execFile(command, [], { ...options, shell: options?.shell ?? true }, callback);
};
const promised = (run) => (...args) => {
  let child;
  const promise = new Promise((resolve, reject) => { child = run(...args, (error, stdout, stderr) => (error ? reject(error) : resolve({ stdout, stderr }))); });
  return Object.assign(promise, { child });
};
const { promisify } = require('util');
for (const run of [exec, execFile]) Object.defineProperty(run, promisify.custom, { value: promised(run) });

const spawnSync = (...given) => {
  const [file, args, options] = optional(...given), stdio = stdioOf(options.stdio);
  const { input } = options, encoding = options.encoding && options.encoding !== 'buffer' ? options.encoding : null;
  const show = (bytes) => (encoding ? Buffer.from(bytes).toString(encoding) : Buffer.from(bytes));
  let out;
  try {
    out = __bao_file(RUN, `${options.timeout || 0}\0${describe(file, args, options, stdio)}`, input === undefined ? undefined : typeof input === 'string' ? Buffer.from(input) : new Uint8Array(input.buffer ?? input, input.byteOffset ?? 0, input.byteLength));
  } catch (error) {
    return { pid: 0, status: null, signal: null, output: null, stdout: null, stderr: null, error: spawnError(error, file, args, true) };
  }
  const first = out.indexOf(0), second = out.indexOf(0, first + 1), code = Number(decode(out.subarray(0, first))), size = Number(decode(out.subarray(first + 1, second)));
  const stdout = stdio[1] === 'pipe' ? show(out.slice(second + 1, second + 1 + size)) : null, stderr = stdio[2] === 'pipe' ? show(out.slice(second + 1 + size)) : null;
  const signal = code === -1 ? options.killSignal ?? 'SIGTERM' : code >= 256 ? signalName(code - 256) : null;
  return {
    pid: 0, status: signal ? null : code, signal, output: [null, stdout, stderr], stdout, stderr,
    ...(code === -1 && { error: Object.assign(new Error(`spawnSync ${file} ETIMEDOUT`), { errno: -110, code: 'ETIMEDOUT', syscall: `spawnSync ${file}`, path: file, spawnargs: args }) }),
  };
};
const finish = (result, command) => {
  if (result.error) throw result.error;
  if (result.status !== 0) throw Object.assign(new Error(`Command failed: ${command}\n${result.stderr ?? ''}`), result);
  return result.stdout;
};
// Unless told otherwise, the child's errors are shown.
const withErrors = (options) => ({ ...options, stdio: options?.stdio ?? ['pipe', 'pipe', 'pipe'] });
const shown = (options, result) => { if (!options?.stdio && result.stderr?.length) process.stderr.write(result.stderr); return result; };
const execFileSync = (...given) => { const [file, args, options] = optional(...given); return finish(shown(options, spawnSync(file, args, withErrors(options))), [file, ...args].join(' ')); };
const execSync = (command, options) => finish(shown(options, spawnSync(command, [], { ...withErrors(options), shell: options?.shell ?? true })), command);
const fork = () => { throw Object.assign(new Error('bao has no child_process.fork yet; spawn(process.execPath, ...) runs another bao'), { code: 'ERR_METHOD_NOT_IMPLEMENTED' }); };
module.exports = { ChildProcess, spawn, exec, execFile, spawnSync, execSync, execFileSync, fork };
