// process and performance.
const started = __bao_now(), timeOrigin = Date.now();
class PerformanceEntry {
  #values;
  constructor(token, values) { if (token !== started) throw new TypeError('Illegal constructor'); this.#values = values; }
  get name() { return this.#values.name; }
  get entryType() { return this.#values.entryType; }
  get startTime() { return this.#values.startTime; }
  get duration() { return this.#values.duration; }
  get detail() { return this.#values.detail; }
  toJSON() { return { ...this.#values }; }
}
class PerformanceMark extends PerformanceEntry {
  constructor(name, { startTime = performance.now(), detail = null } = {}) {
    if (!(Number(startTime) >= 0)) throw new TypeError('PerformanceMark: startTime must be 0 or more');
    super(started, { name: `${name}`, entryType: 'mark', startTime: Number(startTime), duration: 0, detail: structuredClone(detail) });
  }
}
class PerformanceMeasure extends PerformanceEntry {}
class PerformanceResourceTiming extends PerformanceEntry {}

// PerformanceObserver. Entries are handed over after the current turn, all of them at once.
const ENTRY_TYPES = Object.freeze(['function', 'mark', 'measure']);
const observers = new Set();
class PerformanceObserverEntryList {
  #entries;
  constructor(token, entries) { if (token !== started) throw new TypeError('Illegal constructor'); this.#entries = entries.toSorted((a, b) => a.startTime - b.startTime); }
  getEntries() { return [...this.#entries]; }
  getEntriesByType(type) { return this.#entries.filter(({ entryType }) => entryType === `${type}`); }
  getEntriesByName(name, type) { return this.#entries.filter((entry) => entry.name === `${name}` && (type === undefined || entry.entryType === type)); }
}
class PerformanceObserver {
  #callback; #types = new Set(); #entries = []; #waiting = false; #mode;
  static get supportedEntryTypes() { return ENTRY_TYPES; }
  constructor(callback) {
    if (typeof callback !== 'function') throw internal.check.invalidType('callback', 'Function', callback);
    this.#callback = callback;
  }
  observe(options = {}) {
    if (!isObject(options)) throw internal.check.invalidType('options', 'Object', options);
    const { entryTypes, type, buffered } = options;
    if (entryTypes === undefined && type === undefined) throw internal.check.make(TypeError, 'ERR_MISSING_ARGS', 'The "options.entryTypes" or "options.type" argument must be specified');
    if (entryTypes !== undefined && type !== undefined) throw internal.check.invalidValue('options.entryTypes', entryTypes, 'options.entryTypes can not set with options.type together');
    const mode = entryTypes === undefined ? 'one' : 'many';
    if (this.#mode && this.#mode !== mode) throw new DOMException(`PerformanceObserver can not change to ${mode === 'one' ? 'single' : 'multiple'} observations`, 'InvalidModificationError');
    if (mode === 'many') {
      if (!Array.isArray(entryTypes)) throw internal.check.invalidType('options.entryTypes', 'string[]', entryTypes);
      this.#types = new Set(entryTypes.filter((name) => ENTRY_TYPES.includes(name)));
    } else if (ENTRY_TYPES.includes(`${type}`)) {
      this.#types.add(`${type}`);
      if (buffered) for (const entry of performance.getEntriesByType(`${type}`)) this.#take(entry);
    }
    this.#mode = mode;
    if (this.#types.size) observers.add(this);
  }
  disconnect() { observers.delete(this); this.#types.clear(); this.#entries = []; this.#mode = undefined; }
  takeRecords() { const entries = this.#entries; this.#entries = []; return entries; }
  #take(entry) {
    this.#entries.push(entry);
    if (this.#waiting) return;
    this.#waiting = true;
    setImmediate(() => {
      this.#waiting = false;
      const entries = this.takeRecords();
      if (entries.length) this.#callback.call(this, new PerformanceObserverEntryList(started, entries), this);
    }).unref();
  }
  static tell(token, entry) { if (token === started) for (const observer of observers) if (observer.#types.has(entry.entryType)) observer.#take(entry); }
  get [Symbol.toStringTag]() { return 'PerformanceObserver'; }
}
const tellObservers = PerformanceObserver.tell.bind(null, started);
delete PerformanceObserver.tell;

function timerify(fn, { histogram } = {}) {
  if (typeof fn !== 'function') throw internal.check.invalidType('fn', 'Function', fn);
  if (histogram !== undefined && typeof histogram?.record !== 'function') throw internal.check.invalidType('options.histogram', 'RecordableHistogram', histogram);
  const finish = (start, values) => {
    const duration = performance.now() - start;
    histogram?.record(Math.max(1, Math.round(duration * 1e6)));
    if (!observers.size) return;
    const entry = new PerformanceEntry(started, { name: fn.name, entryType: 'function', startTime: start, duration, detail: values });
    values.forEach((value, i) => { entry[i] = value; });
    tellObservers(entry);
  };
  function timerified(...values) {
    const start = performance.now();
    const result = new.target ? Reflect.construct(fn, values, new.target === timerified ? fn : new.target) : Reflect.apply(fn, this, values);
    if (typeof result?.finally === 'function') return result.finally(() => finish(start, values));
    finish(start, values);
    return result;
  }
  return Object.defineProperties(timerified, { length: { value: fn.length, configurable: true }, name: { value: `timerified ${fn.name}`, configurable: true } });
}

class Performance extends EventTarget {
  #entries = [];
  get timeOrigin() { return timeOrigin; }
  now() { return __bao_now() - started; }
  toJSON() { return { timeOrigin }; }
  mark(name, options) { const mark = new PerformanceMark(name, options ?? undefined); this.#entries.push(mark); tellObservers(mark); return mark; }
  #at(place) {
    if (typeof place === 'number') return place;
    const mark = this.#entries.findLast(({ name, entryType }) => entryType === 'mark' && name === `${place}`);
    if (!mark) throw new DOMException(`The mark ${place} does not exist`, 'SyntaxError');
    return mark.startTime;
  }
  measure(name, from, to) {
    let detail = null, duration;
    if (isObject(from)) ({ start: from, end: to, duration, detail = null } = from);
    const end = to !== undefined ? this.#at(to) : duration !== undefined && from !== undefined ? this.#at(from) + duration : this.now();
    const start = from !== undefined ? this.#at(from) : duration !== undefined ? end - duration : 0;
    const measure = new PerformanceMeasure(started, { name: `${name}`, entryType: 'measure', startTime: start, duration: end - start, detail: structuredClone(detail) });
    this.#entries.push(measure);
    tellObservers(measure);
    return measure;
  }
  #clear(type, name) { this.#entries = this.#entries.filter((entry) => entry.entryType !== type || (name !== undefined && entry.name !== `${name}`)); }
  clearMarks(name) { this.#clear('mark', name); }
  clearMeasures(name) { this.#clear('measure', name); }
  getEntries() { return this.#entries.toSorted((a, b) => a.startTime - b.startTime); }
  getEntriesByType(type) { return this.getEntries().filter(({ entryType }) => entryType === type); }
  getEntriesByName(name, type) { return this.getEntries().filter((entry) => entry.name === `${name}` && (type === undefined || entry.entryType === type)); }
  eventLoopUtilization() { return { idle: 0, active: 0, utilization: 0 }; }
  get [Symbol.toStringTag]() { return 'Performance'; }
}
const performance = new Performance();
Object.defineProperty(Performance.prototype, 'timerify', { value: timerify, writable: true, enumerable: true, configurable: true });

// `node`: the version whose behaviour is followed. `openssl`: the version whose
// interface AWS-LC, the library in use, says it is compatible with.
const VERSIONS = { bao: '0.0.1', node: '24.0.0', openssl: '1.1.1', awslc: '5.12.0' };
const env = Object.fromEntries(__bao_env().map((entry) => {
  const at = entry.indexOf('=', 1);
  return [entry.slice(0, at), entry.slice(at + 1)];
}));
// The text of an `.env` file, as pairs. A value in quotes may have several lines.
const parseEnvFile = (text) => {
  const out = [], value = /(?:[^\S\n]*)(?:(["'`])([\s\S]*?)\1[^\n]*|([^\n]*))/y;
  text = text.replace(/\r\n?/g, '\n');
  for (let at = 0; at < text.length;) {
    let end = text.indexOf('\n', at);
    if (end < 0) end = text.length;
    const line = text.slice(at, end), equals = line.indexOf('=');
    if (equals < 0 || /^\s*#/.test(line)) { at = end + 1; continue; }
    const name = line.slice(0, equals).trim().replace(/^export\s+/, '');
    value.lastIndex = at + equals + 1;
    const [, quote, quoted, plain = ''] = value.exec(text);
    if (name) out.push({ name, quote, value: quote ? (quote === '"' ? quoted.replaceAll('\\n', '\n') : quoted) : plain.replace(/#.*/, '').trim() });
    at = value.lastIndex + 1;
  }
  return out;
};
// $NAME, ${NAME} and ${NAME:-otherwise}, but not in single quotes or after a backslash.
const expandEnv = (value, known) => value.replace(/\\\$|\$\{([A-Za-z_]\w*)(?::-([^}]*))?\}|\$([A-Za-z_]\w*)/g, (all, braced, otherwise = '', name = braced) => (name ? known(name) || otherwise : '$'));
// What is set already stays. A later file goes before an earlier one.
const loadEnv = (files, needed) => {
  const found = { __proto__: null };
  for (const file of files) {
    let text;
    try { text = internal.toText(__bao_file(1, file)); } catch (error) {
      if (!needed && internal.codeOf(error.message) !== 'EACCES') continue;
      throw Object.assign(new Error(`cannot read ${file}: ${error.message}`), { code: internal.codeOf(error.message), path: file });
    }
    for (const { name, quote, value } of parseEnvFile(text)) found[name] = { value, plain: quote === "'" };
  }
  // Names stand for the values that count in the end. One that needs itself is empty.
  const valueOf = (name, inside = []) => {
    if (Object.hasOwn(env, name)) return env[name];
    const one = found[name];
    if (!one || inside.includes(name)) return '';
    return one.plain ? one.value : expandEnv(one.value, (other) => valueOf(other, [...inside, name]));
  };
  Object.assign(env, Object.fromEntries(Object.keys(found).map((name) => [name, valueOf(name)])));
};
{
  const given = __bao_system('env');
  if (given === '') {
    const mode = env.NODE_ENV || (__bao_system('test') ? 'test' : 'development');
    loadEnv(['.env', `.env.${mode}`, ...(mode === 'test' ? [] : ['.env.local']), `.env.${mode}.local`], false);
  } else if (given !== '-') loadEnv(given.split('\0').slice(0, -1), true);
}
const listeners = new Map();
let exitCode, exiting = false;
const checkCode = (code) => {
  if (code === undefined || code === null) return 0;
  if (!Number.isInteger(Number(code)) || code === '') throw new TypeError(`process: ${String(code)} is not an exit code`);
  return Number(code);
};
// The standard streams are made when they are first used: they need node:stream.
const once = (make) => { let value; return () => (value ??= make()); };
const standardMade = []; // for console
const output = (fd) => once(() => (standardMade[fd] = new (requireBuiltin('tty').WriteStream)(fd)));
const standard = { stdin: once(() => new (requireBuiltin('tty').ReadStream)(0)), stdout: output(1), stderr: output(2) };
const hrtime = (before) => {
  const ns = BigInt(Math.round(__bao_now() * 1e6)), [s, n] = [Number(ns / 1000000000n), Number(ns % 1000000000n)];
  if (!before) return [s, n];
  return n < before[1] ? [s - before[0] - 1, n - before[1] + 1e9] : [s - before[0], n - before[1]];
};
hrtime.bigint = () => BigInt(Math.round(__bao_now() * 1e6));

const SIGNALS = {
  __proto__: null, // names from programs are looked up here
  SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGILL: 4, SIGTRAP: 5, SIGABRT: 6, SIGIOT: 6, SIGBUS: 7, SIGFPE: 8, SIGKILL: 9, SIGUSR1: 10, SIGSEGV: 11, SIGUSR2: 12, SIGPIPE: 13,
  SIGALRM: 14, SIGTERM: 15, SIGCHLD: 17, SIGSTKFLT: 16, SIGCONT: 18, SIGSTOP: 19, SIGTSTP: 20, SIGTTIN: 21, SIGTTOU: 22, SIGURG: 23, SIGXCPU: 24, SIGXFSZ: 25,
  SIGVTALRM: 26, SIGPROF: 27, SIGWINCH: 28, SIGIO: 29, SIGPOLL: 29, SIGPWR: 30, SIGSYS: 31,
};
const setListeners = (name, list) => {
  const before = listeners.get(name)?.length ?? 0, number = typeof name === 'string' ? SIGNALS[name] : undefined;
  if (list.length) listeners.set(name, list); else listeners.delete(name);
  if (number && !before !== !list.length) __bao_signal(number, list.length > 0);
  if (name === 'message' || name === 'disconnect') internal.channelListeners?.(name);
};
const onceListener = (name, listener) => {
  const wrapper = function (...args) { process.off(name, wrapper); return listener.apply(this, args); };
  wrapper.listener = listener;
  return wrapper;
};
const ownSignals = new Map(); // those on their way from the program to itself, which it must live to see
signalled = (number) => {
  const name = Object.keys(SIGNALS).find((key) => SIGNALS[key] === number);
  clearTimeout(ownSignals.get(number));
  ownSignals.delete(number);
  process.emit(name, name, number);
};

const [execPath, ...programArguments] = __bao_arguments();
const nodeOptions = __bao_system('options').split('\0').slice(0, -1);
for (const option of nodeOptions) {
  if (option === '--insecure-http-parser') internal.insecureHttp = true;
  else if (Number(option.split('=')[1]) > 0) internal.http1Limit = Math.floor(Number(option.split('=')[1]));
}
const process = {
  title: 'bao', argv: [execPath, ...programArguments], argv0: 'bao', execPath, execArgv: nodeOptions, env,
  pid: __bao_system('pid'), platform: 'linux', arch: __bao_system('arch'), version: `v${VERSIONS.node}`, versions: VERSIONS, release: { name: 'node' },
  get stdin() { return standard.stdin(); },
  get stdout() { return standard.stdout(); },
  get stderr() { return standard.stderr(); },
  get exitCode() { return exitCode; },
  set exitCode(code) { exitCode = code; __bao_exit_code(checkCode(code)); },
  cwd: () => __bao_system('cwd'),
  chdir(directory) {
    checks.string(directory, 'directory');
    if (internal.worker) throw checks.make(TypeError, 'ERR_WORKER_UNSUPPORTED_OPERATION', 'process.chdir() is not supported in workers');
    try { __bao_file(50, directory); } catch (error) {
      const number = Number(/^errno (\d+)$/.exec(error.message)?.[1]), [code, why] = { 2: ['ENOENT', 'no such file or directory'], 13: ['EACCES', 'permission denied'], 20: ['ENOTDIR', 'not a directory'], 36: ['ENAMETOOLONG', 'name too long'] }[number] ?? [`E${number}`, 'cannot change the directory'];
      throw Object.assign(new Error(`${code}: ${why}, chdir ${process.cwd()} -> '${directory}'`), { errno: -number, code, syscall: 'chdir', path: process.cwd(), dest: directory });
    }
  },
  loadEnvFile(path = '.env') {
    if (typeof path !== 'string' && !(path instanceof URL) && !(path instanceof Uint8Array)) throw checks.invalidType('path', ['string', 'Buffer', 'URL'], path);
    const file = path instanceof URL ? requireBuiltin('url').fileURLToPath(path) : `${path}`;
    let text;
    try { text = internal.toText(__bao_file(1, file)); } catch (error) { const code = internal.codeOf(error.message); throw Object.assign(new Error(`${code}: ${error.message.replace(/ \(os error.*/, '').toLowerCase()}, open '${file}'`), { code, syscall: 'open', path: file }); }
    for (const { name, value } of parseEnvFile(text)) if (!Object.hasOwn(env, name)) env[name] = value;
  },
  uptime: () => performance.now() / 1000,
  hrtime,
  memoryUsage: Object.assign(() => {
    const [heapTotal, heapUsed, external] = __bao_system('heap').split(' ').map(Number);
    // The engine counts buffers with everything else that is outside of its heap.
    return { rss: __bao_system('rss'), heapTotal, heapUsed, external, arrayBuffers: external };
  }, { rss: () => __bao_system('rss') }),
  nextTick(callback, ...args) { queueMicrotask(args.length === 0 ? () => callback() : args.length === 1 ? () => callback(args[0]) : () => callback(...args)); },
  exit(code) {
    if (code !== undefined) process.exitCode = code;
    if (!exiting) {
      exiting = true;
      process.emit('exit', checkCode(exitCode));
    }
    __bao_exit(checkCode(exitCode));
  },
  // The process is an event emitter, but does not need node:events for that. It is told of a
  // signal while something listens for it.
  on(name, listener) { return this.addTo(name, listener, false); },
  prependListener(name, listener) { return this.addTo(name, listener, true); },
  once(name, listener) { return this.on(name, onceListener(name, listener)); },
  prependOnceListener(name, listener) { return this.prependListener(name, onceListener(name, listener)); },
  off(name, listener) {
    const list = listeners.get(name) ?? [], at = list.findLastIndex((l) => l === listener || l.listener === listener);
    if (at >= 0) setListeners(name, list.toSpliced(at, 1));
    return this;
  },
  removeAllListeners(name) { for (const one of name === undefined ? [...listeners.keys()] : [name]) setListeners(one, []); return this; },
  emit(name, ...args) {
    const all = listeners.get(name) ?? [];
    for (const listener of all) listener.apply(this, args);
    return all.length > 0;
  },
  listeners: (name) => (listeners.get(name) ?? []).map((l) => l.listener ?? l),
  rawListeners: (name) => [...(listeners.get(name) ?? [])],
  listenerCount: (name) => (listeners.get(name) ?? []).length,
  eventNames: () => [...listeners.keys()],
  setMaxListeners() { return this; },
  getMaxListeners: () => 0,
  kill(pid, signal = 'SIGTERM') {
    if (!Number.isInteger(pid)) throw Object.assign(new TypeError('The "pid" argument must be of type number.'), { code: 'ERR_INVALID_ARG_TYPE' });
    const number = typeof signal === 'number' ? signal : SIGNALS[signal];
    if (number === undefined) throw Object.assign(new TypeError(`Unknown signal: ${signal}`), { code: 'ERR_UNKNOWN_SIGNAL' });
    // To itself: later, when the event loop knows which signals this program listens for.
    if (pid === process.pid && number) {
      if (listeners.has(signal) || listeners.has(Object.keys(SIGNALS).find((key) => SIGNALS[key] === number))) { clearTimeout(ownSignals.get(number)); ownSignals.set(number, setTimeout(() => ownSignals.delete(number), 1000)); }
      setImmediate(() => __bao_kill(pid, number));
      return true;
    }
    const error = __bao_kill(pid, number), code = { 1: 'EPERM', 3: 'ESRCH', 22: 'EINVAL' }[error];
    if (error) throw Object.assign(new Error(`kill ${code ?? error}`), { errno: -error, code, syscall: 'kill' });
    return true;
  },
  abort: () => __bao_kill(process.pid, SIGNALS.SIGABRT),
  umask: () => 0o22, getuid: () => __bao_system('uid'), geteuid: () => __bao_system('uid'), getgid: () => __bao_system('gid'), getegid: () => __bao_system('gid'),
  // Programs ask this whether a module is there, so one that bao lacks is undefined.
  getBuiltinModule(name) {
    let found;
    try { found = requireBuiltin(__bao_resolve(`node:${name.replace(/^node:/, '')}`, '/_')); } catch { return undefined; }
    return missing.has(found) ? undefined : found;
  },
  config: { variables: {} }, features: { typescript: 'transform' }, allowedNodeEnvironmentFlags: new Set(), report: {},
  emitWarning(warning, type, code, above) {
    let detail;
    if (type !== null && typeof type === 'object' && !Array.isArray(type)) ({ type, code, detail, ctor: above } = type);
    else if (typeof type === 'function') [type, code, above] = [undefined, undefined, type];
    if (type !== undefined) checks.string(type, 'type');
    if (typeof code === 'function') [code, above] = [undefined, code];
    else if (code !== undefined) checks.string(code, 'code');
    if (typeof warning === 'string') {
      warning = Object.assign(new Error(warning), { name: String(type || 'Warning') }, code !== undefined && { code }, typeof detail === 'string' && { detail });
      Error.captureStackTrace?.(warning, above ?? process.emitWarning);
    } else if (!(warning instanceof Error)) throw checks.invalidType('warning', ['Error', 'string'], warning);
    if (warning.name === 'DeprecationWarning') {
      if (process.noDeprecation) return;
      if (process.throwDeprecation) return void process.nextTick(() => { throw warning; });
    }
    process.nextTick(() => {
      if (process.env.NODE_NO_WARNINGS !== '1') __bao_write(2, `(bao) ${warning.code ? `[${warning.code}] ` : ''}${process.traceProcessWarnings && warning.stack ? warning.stack : warning}${typeof warning.detail === 'string' ? `\n${warning.detail}` : ''}\n`);
      process.emit('warning', warning);
    });
  },
};
process.addListener = process.on;
process.removeListener = process.off;
Object.defineProperty(process, 'addTo', {
  value(name, listener, first) {
    if (typeof listener !== 'function') throw Object.assign(new TypeError('The "listener" argument must be of type function.'), { code: 'ERR_INVALID_ARG_TYPE' });
    if (name === 'SIGKILL' || name === 'SIGSTOP') throw Object.assign(new Error('uv_signal_start EINVAL'), { code: 'EINVAL', syscall: 'uv_signal_start' });
    const list = listeners.get(name) ?? [];
    setListeners(name, first ? [listener, ...list] : [...list, listener]);
    return this;
  },
});
Object.defineProperty(process, Symbol.toStringTag, { value: 'process' });
// Whether the program itself deals with an error that nothing caught.
__bao_on_error((error, promise) => {
  if (promise && process.listenerCount('unhandledRejection')) return process.emit('unhandledRejection', error, promise);
  const origin = promise ? 'unhandledRejection' : 'uncaughtException';
  process.emit('uncaughtExceptionMonitor', error, origin);
  if (process.emit('uncaughtException', error, origin)) return true;
  return internal.worker ? internal.workerFailed(error) ?? true : false;
});
__bao_at_exit((code) => {
  if (exiting) return;
  exiting = true;
  process.emit('exit', code);
});
expose({ Performance, PerformanceEntry, PerformanceObserver, PerformanceObserverEntryList, PerformanceResourceTiming, PerformanceMark, PerformanceMeasure, performance, process, global: globalThis });
Object.assign(internal, { SIGNALS, parseEnvFile });

// What packages that look at their callers use: V8's CallSite objects, from the engine's text.
const captureStackTrace = Error.captureStackTrace;
Error.stackTraceLimit ??= 10;
Error.captureStackTrace = (object, from) => {
  captureStackTrace(object, from);
  if (typeof Error.prepareStackTrace !== 'function') return;
  const sites = String(object.stack).split('\n').flatMap((line) => {
    const [, name, file, row, column] = /^(.*?)@(.*?)(?::(\d+):(\d+))?$/.exec(line) ?? [];
    if (file === undefined || file.startsWith('bao:')) return [];
    const nothing = () => null, no = () => false;
    return [{
      getFileName: () => file, getLineNumber: () => Number(row) || null, getColumnNumber: () => Number(column) || null, getFunctionName: () => name || null, getTypeName: nothing,
      getMethodName: nothing, getThis: () => undefined, getFunction: () => undefined, getEvalOrigin: () => undefined, getScriptNameOrSourceURL: () => file,
      isNative: () => file === '[native code]', isToplevel: () => true, isEval: no, isConstructor: no, isAsync: no, isPromiseAll: no, getPromiseIndex: nothing,
      toString: () => `${name || '<anonymous>'} (${file}:${row}:${column})`,
    }];
  });
  Object.defineProperty(object, 'stack', { value: Error.prepareStackTrace(object, sites), writable: true, configurable: true });
};
