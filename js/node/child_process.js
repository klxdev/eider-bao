// node:child_process over core/jobs.ei.
const EventEmitter = require('events');
const net = require('net');
const { channel: told, tracingChannel } = require('diagnostics_channel');
const made = told('child_process'), started = tracingChannel('child_process.spawn');
const { operation, FILE, nextId, codeOf, SIGNALS } = globalThis.__bao_internal;
const SPAWN = 46, WAIT = 103, RUN = 104, ADOPT = 22;
const { open, coded } = require('bao:channel');
const decode = (bytes) => new TextDecoder().decode(bytes);
const invalid = (name, type, value) => Object.assign(new TypeError(`The "${name}" argument must be of type ${type}. Received ${value === null ? 'null' : typeof value}`), { code: 'ERR_INVALID_ARG_TYPE' });
const spawnError = (error, file, args, sync) => {
  const number = /^errno (\d+)$/.exec(error.message)?.[1], code = (number ? { 1: 'EPERM', 2: 'ENOENT', 7: 'E2BIG', 8: 'ENOEXEC', 9: 'EBADF', 11: 'EAGAIN', 12: 'ENOMEM', 13: 'EACCES', 20: 'ENOTDIR', 22: 'EINVAL', 24: 'EMFILE' }[number] : codeOf(error.message)) ?? 'ENOENT', syscall = `${sync ? 'spawnSync' : 'spawn'} ${file}`;
  return Object.assign(new Error(`${syscall} ${code}`), { errno: { ENOENT: -2, EACCES: -13, ENOTDIR: -20 }[code], code, syscall, path: file, spawnargs: args });
};
const signalName = (number) => Object.keys(SIGNALS).find((name) => SIGNALS[name] === number) ?? null;
const optional = (file, args, options) => {
  if (typeof file !== 'string' || !file) throw invalid('file', 'string', file);
  if (!Array.isArray(args)) [args, options] = [[], args ?? options];
  return [file, args.map(String), { ...options }];
};
// The child's streams, as host/spawn.cpp has them. One that runs to its end has only three.
const stdioOf = (stdio = 'pipe', sync = false) => {
  const list = Array.isArray(stdio) ? [...stdio] : [stdio, stdio, stdio];
  while (list.length < 3) list.push('pipe');
  if (list.filter((one) => one === 'ipc').length > (sync ? 0 : 1)) throw sync ? coded(Error, 'ERR_IPC_SYNC_FORK', 'IPC cannot be used with synchronous forks') : coded(Error, 'ERR_IPC_ONE_PIPE', 'Child process can have only one IPC pipe');
  return (sync ? list.slice(0, 3) : list).map((one, i) => {
    if (one === undefined || one === null) one = i < 3 ? 'pipe' : 'ignore';
    if (one === 'pipe' || one === 'overlapped') return i < 3 ? 'pipe' : 'duplex';
    if ( one === 'ignore' || one === 'inherit') return one;
    if (one === 'ipc') return one;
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
    if (made.hasSubscribers) made.publish({ process: this });
  }
  _start(file, args, options) {
    const watched = started.hasSubscribers && { process: this, options: { ...options, file, args: [options.argv0 ?? file, ...args] } };
    if (watched) started.start.publish(watched);
    this.spawnfile = file;
    this.spawnargs = [options.argv0 ?? file, ...args];
    const stdio = stdioOf(options.stdio), ipc = stdio.indexOf('ipc'), advanced = options.serialization === 'advanced';
    if (ipc >= 0) options.env = { ...(options.env ?? process.env), NODE_CHANNEL_FD: String(ipc), NODE_CHANNEL_SERIALIZATION_MODE: advanced ? 'advanced' : 'json' };
    const what = `${stdio.length}\0${describe(file, args, options, stdio.map((kind) => (kind === 'ipc' ? 'duplex' : kind)))}`;
    let ids, channel;
    try { ids = decode(__bao_file(SPAWN, what)).split(' ').map(Number); } catch (error) {
      // As in Node, the streams are there, and empty.
      this.stdio = stdio.map((kind) => { if (kind !== 'pipe' && kind !== 'duplex') return null; const s = new net.Socket(); process.nextTick(() => s.destroy()); return s; });
      [this.stdin, this.stdout, this.stderr] = this.stdio;
      const failed = spawnError(error, options.cwd && !require('fs').existsSync(options.cwd) ? file : file, args);
      if (watched) { watched.error = failed; started.error.publish(watched); }
      process.nextTick(() => { this.emit('error', failed); this.emit('close', failed.errno, null); });
      return this;
    }
    this.pid = ids[0];
    this.#running = true;
    let left = 1;
    const closed = () => { if (--left === 0) this.emit('close', this.exitCode, this.signalCode); };
    this.stdio = ids.slice(1).map((fd, i) => {
      if (fd < 0) return null;
      if (i === ipc) { channel = open(this, fd, advanced); this.on('newListener', (name) => { if (name === 'message') channel.listening(); }); return null; }
      const id = nextId(), socket = new net.Socket({ id, allowHalfOpen: i === 0 });
      __bao_queue(id, ADOPT, fd * 4 + (i === 0 ? 1 : i > 2 ? 2 : 0));
      if (i > 2) { left++; socket.on('close', closed); } else if (i > 0) { left++; socket.on('close', closed); socket.writable = false; } else socket.on('error', () => {});
      return socket;
    });
    [this.stdin, this.stdout, this.stderr] = this.stdio;
    if (watched) started.end.publish(watched);
    process.nextTick(() => this.emit('spawn'));
    const wait = operation(FILE, WAIT, String(this.pid));
    this.#watch = operation.last();
    wait.then(async (text) => {
      // What the child sent before it ended comes first.
      if (channel && this.channel) await Promise.race([channel.gone, new Promise((resolve) => setTimeout(resolve, 200))]);
      const [code, signal] = decode(text).split(' ').map(Number);
      this.#running = false;
      if (signal) this.signalCode = signalName(signal);
      else this.exitCode = code;
      this.stdin?.destroy();
      this.emit('exit', this.exitCode, this.signalCode);
      // What is left in the pipes is read even when nobody asked for it.
      for (const stream of this.stdio.slice(1)) if (stream && stream._readableState.flowing === null && !stream.listenerCount('readable')) stream.resume();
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
      if (list.some((part) => typeof part === 'string')) return [name, list.map((part) => (typeof part === 'string' ? part : part.toString(encoding))).join('')]; // after setEncoding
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
  const [file, args, options] = optional(...given), stdio = stdioOf(options.stdio, true);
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
// Options for Node's engine and loaders mean nothing to bao, and it does not get them.
const fork = (path, args, options) => {
  if (path instanceof URL) path = require('url').fileURLToPath(path);
  [path, args, options] = optional(path, args, options);
  const { execPath = process.execPath, silent = false, stdio = silent ? 'pipe' : 'inherit' } = options, list = Array.isArray(stdio) ? stdio : [silent || stdio === 'pipe' ? 'pipe' : stdio, stdio, stdio, 'ipc'];
  if (!list.includes('ipc')) throw coded(Error, 'ERR_CHILD_PROCESS_IPC_REQUIRED', "Forked processes must have an IPC channel, missing value 'ipc' in options.stdio");
  const own = execPath === process.execPath, file = own ? require('path').resolve(options.cwd instanceof URL ? require('url').fileURLToPath(options.cwd) : options.cwd ?? '', path) : path;
  return new ChildProcess()._start(execPath, [...(own ? [] : options.execArgv ?? process.execArgv), file, ...args], { ...options, ...(own && { env: { ...(options.env ?? process.env), BAO_AS_BAO: '1' } }), shell: false, stdio: list });
};
module.exports = { ChildProcess, spawn, exec, execFile, spawnSync, execSync, execFileSync, fork };
