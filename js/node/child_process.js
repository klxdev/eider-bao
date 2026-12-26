// node:child_process. host/spawn.cpp starts the programs, core/jobs.ei waits for them.
const EventEmitter = require('events');
const net = require('net');
const { channel: told, tracingChannel } = require('diagnostics_channel');
const made = told('child_process'), started = tracingChannel('child_process.spawn');
const { operation, FILE, SIGNALS, check } = globalThis.__bao_internal;
const { promisify } = require('util');
const errno = require('bao:errno');
const { open } = require('bao:channel');
const SPAWN = 46, WAIT = 103, RUN = 58;
const MAX_BUFFER = 1024 * 1024;
const decode = (bytes) => new TextDecoder().decode(bytes);
const signalName = (number) => Object.keys(SIGNALS).find((name) => SIGNALS[name] === number) ?? null;

// ---- Options
const noNulls = (value, name) => { if (typeof value === 'string' && value.includes('\0')) throw check.invalidValue(name, value, 'must be a string without null bytes'); return value; };
const allNoNulls = (list, name) => { for (let i = 0; i < list.length; i++) noNulls(list[i], `${name}[${i}]`); };
const pathOf = (path, name) => {
  if (path instanceof URL) path = require('url').fileURLToPath(path);
  if (ArrayBuffer.isView(path)) path = Buffer.from(path.buffer, path.byteOffset, path.byteLength).toString();
  if (typeof path !== 'string') throw check.invalidType(name, ['string', 'Buffer', 'URL'], path);
  return noNulls(path, name);
};
const signalOf = (signal) => {
  if (typeof signal === 'number' && signalName(signal)) return signal;
  const number = typeof signal === 'string' ? SIGNALS[signal] ?? SIGNALS[signal.toUpperCase()] : undefined;
  if (number === undefined) throw check.make(TypeError, 'ERR_UNKNOWN_SIGNAL', `Unknown signal: ${signal}`);
  return number;
};
const killSignalOf = (signal) => {
  if (signal === undefined || signal === null) return undefined;
  if (typeof signal !== 'string' && typeof signal !== 'number') throw check.invalidType('options.killSignal', ['string', 'number'], signal);
  return signalOf(signal);
};
const checkTimeout = (timeout) => { if (timeout !== undefined && timeout !== null) check.integer(timeout, 'timeout', 0); };
const checkMost = (most) => { if (most !== undefined && most !== null) check.number(most, 'options.maxBuffer', 0); };
const checkName = (name) => { if (name !== undefined && name !== null) noNulls(check.string(name, 'options.argv0'), 'options.argv0'); };

let warned = false;
// What a program is started with, from the three arguments of `spawn`.
const normalize = (file, args, options) => {
  noNulls(check.string(file, 'file'), 'file');
  if (!file) throw check.invalidValue('file', file, 'cannot be empty');
  if (Array.isArray(args)) args = [...args];
  else if (args === undefined || args === null) args = [];
  else if (typeof args !== 'object') throw check.invalidType('args', 'object', args);
  else [args, options] = [[], args];
  allNoNulls(args, 'args');
  if (options !== undefined) check.object(options, 'options');
  options = { __proto__: null, ...options };
  const { detached, uid, gid, shell, windowsHide, windowsVerbatimArguments, argv0 } = options, given = (value) => value !== undefined && value !== null;
  const cwd = given(options.cwd) ? pathOf(options.cwd, 'options.cwd') : undefined;
  if (given(detached)) check.boolean(detached, 'options.detached');
  if (given(uid)) check.int32(uid, 'options.uid');
  if (given(gid)) check.int32(gid, 'options.gid');
  if (given(shell) && typeof shell !== 'boolean' && typeof shell !== 'string') throw check.invalidType('options.shell', ['boolean', 'string'], shell);
  checkName(argv0);
  if (given(windowsHide)) check.boolean(windowsHide, 'options.windowsHide');
  if (given(windowsVerbatimArguments)) check.boolean(windowsVerbatimArguments, 'options.windowsVerbatimArguments');
  if (shell) {
    noNulls(shell, 'options.shell');
    if (args.length && !warned) {
      warned = true;
      process.emitWarning('Passing args to a child process with shell option true can lead to security vulnerabilities, as the arguments are not escaped, only concatenated.', 'DeprecationWarning', 'DEP0190');
    }
    args = ['-c', args.length ? `${file} ${args.join(' ')}` : file];
    file = typeof shell === 'string' ? shell : '/bin/sh';
  }
  args.unshift(typeof argv0 === 'string' ? argv0 : file);
  const env = options.env || process.env, envPairs = [];
  for (const name in env) { // also what it inherits
    const value = env[name];
    if (value === undefined) continue;
    noNulls(name, `options.env['${name}']`);
    noNulls(value, `options.env['${name}']`);
    envPairs.push(`${name}=${value}`);
  }
  return { __proto__: null, ...options, args, cwd, detached: !!detached, envPairs, file, windowsHide: !!windowsHide, windowsVerbatimArguments: !!windowsVerbatimArguments };
};
const listOf = (stdio, channel) => {
  if (stdio === 'ignore' || stdio === 'pipe' || stdio === 'overlapped') stdio = [stdio, stdio, stdio];
  else if (stdio === 'inherit') stdio = [0, 1, 2];
  else throw check.invalidValue('stdio', stdio);
  return channel ? [...stdio, channel] : stdio;
};
// The streams of the child: for each what `spawnProgram` in host/spawn.cpp is told.
const streamsOf = (stdio, sync) => {
  if (typeof stdio === 'string') stdio = listOf(stdio);
  else if (!Array.isArray(stdio)) throw check.invalidValue('stdio', stdio);
  while (stdio.length < 3) stdio.push(undefined);
  let ipc = -1;
  const streams = Array.from(stdio, (one, i) => {
    one ??= i < 3 ? 'pipe' : 'ignore';
    if (one === 'ignore') return { type: 'ignore', kind: 'ignore' };
    if (one === 'pipe' || one === 'overlapped' || (typeof one === 'number' && one < 0)) return { type: one === 'overlapped' ? one : 'pipe', kind: i < 3 || sync ? 'pipe' : 'duplex' };
    if (one === 'ipc') {
      if (sync) throw check.make(Error, 'ERR_IPC_SYNC_FORK', 'IPC cannot be used with synchronous forks');
      if (ipc >= 0) throw check.make(Error, 'ERR_IPC_ONE_PIPE', 'Child process can have only one IPC pipe');
      ipc = i;
      return { type: 'pipe', kind: 'duplex', ipc: true };
    }
    if (one === 'inherit') return { type: 'inherit', kind: 'inherit', fd: i };
    const own = typeof one === 'number' ? one : typeof one.fd === 'number' && one.fd >= 0 ? one.fd : undefined;
    if (own !== undefined) return { type: 'fd', kind: own === i ? 'inherit' : String(own), fd: own };
    const handle = one._handle ?? one.handle;
    if (handle?.fd >= 0) return { type: 'wrap', kind: String(handle.fd), handle, _stdio: one };
    if (ArrayBuffer.isView(one) || typeof one === 'string') {
      if (!sync) throw check.make(TypeError, 'ERR_INVALID_SYNC_FORK_INPUT', `Asynchronous forks do not support Buffer, TypedArray, DataView or string input: ${require('util').inspect(one)}`);
      return { type: 'pipe', kind: 'pipe', input: one };
    }
    throw check.invalidValue('stdio', one);
  });
  return { streams, ipc };
};
const describe = ({ file, args = [], cwd, envPairs = [], detached, uid, gid }, streams) =>
  `${[streams.length, ...streams.map(({ kind }) => kind), detached ? '1' : '', cwd ?? '', uid ?? '', gid ?? '', file, envPairs.length, ...envPairs, ...(args.length ? args : [file])].join('\0')}\0`;

// ---- A program that runs
const LENT = Symbol('lent'); // a stream that another program uses
const LATER = new Set(['EACCES', 'EAGAIN', 'EMFILE', 'ENFILE', 'ENOENT']); // told as an event
class ChildProcess extends EventEmitter {
  #left = 1; #watch;
  constructor() {
    super();
    this.connected = false;
    this.signalCode = this.exitCode = null;
    this.killed = this.timedOut = false;
    this.spawnfile = null;
    this._handle = null;
    if (made.hasSubscribers) made.publish({ process: this });
  }
  spawn(options) {
    check.object(options, 'options');
    const { streams, ipc } = streamsOf(options.stdio || 'pipe', false);
    options.stdio = streams;
    check.oneOf(options.serialization, 'options.serialization', [undefined, 'json', 'advanced']);
    const serialization = options.serialization || 'json';
    if (ipc >= 0) {
      if (options.envPairs === undefined) options.envPairs = []; else check.array(options.envPairs, 'options.envPairs');
      options.envPairs.push(`NODE_CHANNEL_FD=${ipc}`, `NODE_CHANNEL_SERIALIZATION_MODE=${serialization}`);
    }
    this.spawnfile = check.string(options.file, 'options.file');
    if (options.args !== undefined) check.array(options.args, 'options.args');
    this.spawnargs = options.args ?? [];
    if (started.hasSubscribers) started.start.publish({ process: this, options });
    let fds = [], failed = 0;
    try { [this.pid, ...fds] = decode(__bao_file(SPAWN, describe(options, streams))).split(' ').map(Number); } catch (error) {
      failed = errno.numberIn(error);
      this.pid = undefined;
      const wrong = errno.failure(failed, 'spawn');
      if (started.hasSubscribers) started.error.publish({ process: this, error: wrong });
      if (!LATER.has(wrong.code)) throw wrong;
      process.nextTick(() => this.#ended(failed, 0));
      if (failed === -23 || failed === -24) return failed; // there are no descriptors for the streams either
    }
    if (!failed) {
      if (started.hasSubscribers) started.end.publish({ process: this });
      process.nextTick(() => this.emit('spawn'));
    }
    const closed = () => this.#closed();
    this.stdio = streams.map(({ kind, ipc: channel, type, _stdio }, i) => {
      if (type === 'wrap') { _stdio._lend?.(); _stdio[LENT] = true; }
      if ((kind !== 'pipe' && kind !== 'duplex') || channel) return null;
      if (failed) return new net.Socket({ readable: i > 0 });
      const socket = streams[i].socket = new net.Socket({ fd: fds[i], [net.Socket.WAY]: i === 0 ? 1 : i > 2 ? 2 : 0, readable: i > 0 });
      if (i > 0) { this.#left++; socket.on('close', closed); }
      if (i === 1 || i === 2) socket.writable = false;
      return socket;
    });
    [this.stdin, this.stdout, this.stderr] = this.stdio;
    if (failed) return failed;
    const { pid } = this;
    if (ipc >= 0) {
      this.#left++;
      let over = false;
      const { listening } = open(this, fds[ipc], serialization === 'advanced', () => { if (!over) { over = true; closed(); } });
      this.on('newListener', (name) => { if (name === 'message') listening(); });
    }
    const wait = operation(FILE, WAIT, String(pid)), watch = this.#watch = operation.last();
    this._handle = { pid, kill: (signal) => -__bao_kill(pid, signal), ref: () => __bao_hold(watch, true), unref: () => __bao_hold(watch, false), hasRef: () => true };
    wait.then((text) => { const [code, signal] = decode(text).split(' ').map(Number); this.#ended(signal ? 0 : code, signal, 3); }, (error) => this.emit('error', error));
    return 0;
  }
  #ended(code, signal, rounds) {
    // What the channel still has, and its end, come first. With much to do that takes a moment; it is not waited for
    // long, as a program that the child started may still have the channel.
    if (this.connected && rounds) {
      const again = () => this.#ended(code, signal, rounds - 1);
      return void (rounds > 1 ? setImmediate(again) : setTimeout(again, 50));
    }
    if (signal) this.signalCode = signalName(signal); else this.exitCode = code;
    this.stdin?.destroy();
    this._handle = null;
    if (code < 0) this.emit('error', errno.failure(code, this.spawnfile ? `spawn ${this.spawnfile}` : 'spawn', { ...(this.spawnfile && { path: this.spawnfile }), spawnargs: this.spawnargs.slice(1) }));
    else this.emit('exit', this.exitCode, this.signalCode);
    // What is left in the pipes is read even when nobody asked for it.
    process.nextTick(() => { for (const stream of this.stdio ?? []) if (stream?.readable && !stream[LENT]) stream.resume(); });
    this.#closed();
  }
  #closed() { if (--this.#left === 0) this.emit('close', this.exitCode, this.signalCode); }
  kill(signal) {
    const number = signal === 0 ? 0 : signalOf(signal === undefined ? 'SIGTERM' : signal);
    if (!this._handle) return false;
    const error = this._handle.kill(number);
    if (!error) return (this.killed = true);
    const name = errno.nameOf(error);
    if (name === 'EINVAL' || name === 'ENOSYS') throw errno.failure(error, 'kill');
    if (name !== 'ESRCH') this.emit('error', errno.failure(error, 'kill'));
    return false;
  }
  ref() { this._handle?.ref(); }
  unref() { this._handle?.unref(); }
  [Symbol.dispose]() { if (!this.killed) this.kill(); }
}

const spawn = (file, args, options) => {
  options = normalize(file, args, options);
  checkTimeout(options.timeout);
  check.signal(options.signal, 'options.signal');
  const killSignal = killSignalOf(options.killSignal), child = new ChildProcess(), { signal, timeout } = options;
  child.spawn(options);
  if (timeout > 0) {
    const timer = setTimeout(() => { try { child.timedOut = child.kill(killSignal); } catch (error) { child.emit('error', error); } }, timeout);
    child.once('close', () => clearTimeout(timer));
  }
  if (signal) {
    const stop = () => {
      try { if (child.kill(killSignal)) child.emit('error', Object.assign(new Error('The operation was aborted', { cause: signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' })); } catch (error) { child.emit('error', error); }
    };
    if (signal.aborted) process.nextTick(stop);
    else {
      const listening = EventEmitter.addAbortListener(signal, stop);
      child.once('exit', () => listening[Symbol.dispose]());
    }
  }
  return child;
};

// ---- With what it writes, all at once
const optionsOfFile = (file, args, options, callback) => {
  if (Array.isArray(args)) args = [...args];
  else if (args !== undefined && args !== null && typeof args === 'object') [args, options, callback] = [undefined, args, options];
  else if (typeof args === 'function') [args, options, callback] = [undefined, undefined, args];
  args ??= [];
  if (typeof options === 'function') [options, callback] = [undefined, options];
  else if (options !== undefined && options !== null) check.object(options, 'options');
  options ??= {};
  if (callback !== undefined && callback !== null) check.function(callback, 'callback');
  checkName(options.argv0);
  return { file, args, options, callback };
};
const optionsOfCommand = (command, options, callback) => {
  noNulls(check.string(command, 'command'), 'command');
  if (typeof options === 'function') [options, callback] = [undefined, options];
  options = { __proto__: null, ...options };
  options.shell = typeof options.shell === 'string' ? options.shell : true;
  return { options, callback };
};
const execFile = function execFile(file, args, options, callback) {
  ({ file, args, options, callback } = optionsOfFile(file, args, options, callback));
  options = { __proto__: null, encoding: 'utf8', timeout: 0, maxBuffer: MAX_BUFFER, killSignal: 'SIGTERM', cwd: null, env: null, shell: false, ...options };
  checkTimeout(options.timeout);
  checkMost(options.maxBuffer);
  const killSignal = killSignalOf(options.killSignal), { cwd, env, uid, gid, shell, signal, argv0 } = options;
  const child = spawn(file, args, { cwd, env, uid, gid, shell, signal, argv0, windowsHide: !!options.windowsHide, windowsVerbatimArguments: !!options.windowsVerbatimArguments });
  const encoding = options.encoding !== 'buffer' && Buffer.isEncoding(options.encoding) ? options.encoding : null;
  const got = { stdout: [], stderr: [] };
  let killed = false, over = false, timer, failed = null;
  const whole = (name) => (encoding || child[name]?.readableEncoding ? got[name].join('') : Buffer.concat(got[name]));
  const end = (code, how) => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    if (!callback) return;
    const stdout = whole('stdout'), stderr = whole('stderr');
    if (!failed && code === 0 && how === null) return void callback(null, stdout, stderr);
    const cmd = args.length ? `${file} ${args.join(' ')}` : file;
    failed ??= Object.assign(new Error(`Command failed: ${cmd}\n${stderr}`), { code: code < 0 ? errno.getSystemErrorName(code) : code, killed: child.killed || killed, signal: how });
    failed.cmd = cmd;
    failed.timedOut = child.timedOut;
    callback(failed, stdout, stderr);
  };
  const drop = () => { child.stdout?.destroy(); child.stderr?.destroy(); };
  const kill = () => {
    drop();
    killed = true;
    try { return child.kill(killSignal); } catch (error) { failed = error; end(); return false; }
  };
  if (options.timeout > 0) timer = setTimeout(() => { child.timedOut = kill(); }, options.timeout);
  for (const name of ['stdout', 'stderr']) {
    const stream = child[name], most = options.maxBuffer;
    let size = 0;
    if (!stream) continue;
    if (encoding) stream.setEncoding(encoding);
    stream.on('data', (chunk) => {
      if (most === Infinity) return void got[name].push(chunk);
      const length = stream.readableEncoding ? Buffer.byteLength(chunk, stream.readableEncoding) : chunk.length;
      size += length;
      if (size <= most) return void got[name].push(chunk);
      got[name].push(chunk.slice(0, most - (size - length)));
      failed = check.make(RangeError, 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', `${name} maxBuffer length exceeded`);
      kill();
    });
  }
  child.addListener('close', end);
  child.addListener('error', (error) => { failed = error; drop(); end(); });
  return child;
};
const exec = function exec(command, options, callback) {
  ({ options, callback } = optionsOfCommand(command, options, callback));
  return module.exports.execFile(command, options, callback);
};
for (const run of [exec, execFile]) {
  const promised = { [run.name](...args) {
    const { promise, resolve, reject } = Promise.withResolvers();
    promise.child = run(...args, (error, stdout, stderr) => { if (error === null) resolve({ stdout, stderr }); else reject(Object.assign(error, { stdout, stderr })); });
    return promise;
  } }[run.name];
  Object.defineProperty(run, promisify.custom, { value: promised, enumerable: false });
}

// ---- To its end, while everything else waits
const spawnSync = (file, args, options) => {
  options = { __proto__: null, maxBuffer: MAX_BUFFER, ...normalize(file, args, options) };
  const { timeout, maxBuffer, encoding } = options;
  checkTimeout(timeout);
  checkMost(maxBuffer);
  const killSignal = killSignalOf(options.killSignal) ?? SIGNALS.SIGTERM, { streams } = streamsOf(options.stdio || 'pipe', true);
  options.stdio = streams;
  if (options.input) streams[0] = { ...streams[0], input: options.input };
  streams.forEach((stream, i) => {
    const { input } = stream;
    if (input === undefined || input === null) return;
    if (!ArrayBuffer.isView(input) && typeof input !== 'string') throw check.invalidType(`options.stdio[${i}]`, ['Buffer', 'TypedArray', 'DataView', 'string'], input);
    stream.input = typeof input === 'string' ? Buffer.from(input, encoding === 'buffer' ? undefined : encoding) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  });
  const { kind, input } = streams[0], fail = (number) => errno.failure(number, `spawnSync ${options.file}`, { path: options.file, spawnargs: options.args.slice(1) });
  let out;
  try {
    out = __bao_file(RUN, `${timeout || 0}\0${maxBuffer > 0 && maxBuffer < Infinity ? Math.floor(maxBuffer) : -1}\0${killSignal}\0${describe(options, streams)}`, kind === 'pipe' ? input : undefined);
  } catch (error) { return { error: fail(errno.numberIn(error)), status: null, signal: null, output: null, pid: 0, stdout: undefined, stderr: undefined }; }
  let at = out.indexOf(0) + 1;
  const [pid, status, signal, wrong, ...sizes] = decode(out.subarray(0, at - 1)).split(' ').map(Number);
  const output = sizes.map((size) => {
    if (size < 0) return null;
    const bytes = Buffer.from(out.slice(at, at += size).buffer);
    return encoding && encoding !== 'buffer' ? bytes.toString(encoding) : bytes;
  });
  return { ...(wrong && { error: fail(-wrong) }), status: signal ? null : status, signal: signal ? signalName(signal) : null, output, pid, stdout: output[1], stderr: output[2] };
};
// What `execSync` and `execFileSync` answer. Unless told otherwise, the child's errors are shown.
const finish = (result, stdio, command) => {
  if (!stdio && result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw Object.assign(result.error, result);
  if (result.status !== 0) throw Object.assign(new Error(`Command failed: ${command}${result.stderr?.length ? `\n${result.stderr}` : ''}`), result);
  return result.stdout;
};
const execFileSync = (file, args, options) => {
  ({ file, args, options } = optionsOfFile(file, args, options));
  const { stdio } = options;
  return finish(spawnSync(file, args, options), stdio, [options.argv0 || file, ...args].join(' '));
};
const execSync = (command, options) => {
  ({ options } = optionsOfCommand(command, options));
  const { stdio } = options;
  return finish(spawnSync(command, options), stdio, command);
};

// Options for Node's engine and loaders mean nothing to bao, and it does not get them.
const fork = (path, args, options) => {
  path = pathOf(path, 'modulePath');
  if (args === undefined || args === null) args = [];
  else if (typeof args === 'object' && !Array.isArray(args)) [args, options] = [[], args];
  else check.array(args, 'args');
  if (options !== undefined && options !== null) check.object(options, 'options');
  options = { __proto__: null, ...options, shell: false };
  options.execPath ||= process.execPath;
  noNulls(options.execPath, 'options.execPath');
  const execArgv = options.execArgv || process.execArgv;
  allNoNulls(execArgv, 'options.execArgv');
  if (typeof options.stdio === 'string') options.stdio = listOf(options.stdio, 'ipc');
  else if (!Array.isArray(options.stdio)) options.stdio = listOf(options.silent ? 'pipe' : 'inherit', 'ipc');
  else if (!options.stdio.includes('ipc')) throw check.make(Error, 'ERR_CHILD_PROCESS_IPC_REQUIRED', "Forked processes must have an IPC channel, missing value 'ipc' in options.stdio");
  const own = options.execPath === process.execPath;
  if (own) {
    path = require('path').resolve(options.cwd ? pathOf(options.cwd, 'options.cwd') : '', path);
    options.env = { __proto__: options.env, ...(options.env ?? process.env), BAO_AS_BAO: '1' };
  }
  return spawn(options.execPath, [...execArgv, path, ...args], options);
};
module.exports = { ChildProcess: globalThis.__bao_internal.callable(ChildProcess), exec, execFile, execFileSync, execSync, fork, spawn, spawnSync };
