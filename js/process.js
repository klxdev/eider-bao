// process and performance.
// `milestones()`: when the process and this thread's engine started, when its loop did and ended (or 0), all as
// __bao_now does; for how long the loop waited, its rounds and its turns; and the time of day of the first.
const ENTRY = Symbol('entry');
const environmentAt = __bao_now(), milestones = __bao_milestones, { 0: began, 7: timeOrigin } = milestones();
const nameText = (name) => { if (typeof name === 'symbol') throw new TypeError('Cannot convert a Symbol value to a string'); return `${name}`; };
const sinceStart = () => __bao_now() - began;
const illegalEntry = () => internal.check.make(TypeError, 'ERR_ILLEGAL_CONSTRUCTOR', 'Illegal constructor');
const badThis = (name) => internal.check.make(TypeError, 'ERR_INVALID_THIS', `Value of "this" must be of type ${name}`);
const wrongTimestamp = (value) => internal.check.make(TypeError, 'ERR_PERFORMANCE_INVALID_TIMESTAMP', `${value} is not a valid timestamp`);
const tagged = (Class, names, tag = Class.name) => { listable(Class.prototype, names); Object.defineProperty(Class.prototype, Symbol.toStringTag, { value: tag, configurable: true }); };
class PerformanceEntry {
  #values;
  constructor(token, values) { if (token !== ENTRY) throw illegalEntry(); this.#values = values; }
  static of(entry, name) { if (!isObject(entry) || !(#values in entry)) throw badThis(name); return entry.#values; }
  get name() { return entryValues(this, 'PerformanceEntry').name; }
  get entryType() { return entryValues(this, 'PerformanceEntry').entryType; }
  get startTime() { return entryValues(this, 'PerformanceEntry').startTime; }
  get duration() { return entryValues(this, 'PerformanceEntry').duration; }
  toJSON() { return { ...entryValues(this, 'PerformanceEntry') }; }
  [CUSTOM](depth, options, inspect) { return depth < 0 ? this : `${this.constructor.name} ${inspect(this.toJSON(), { ...options, depth: options.depth == null ? null : options.depth - 1 })}`; }
}
const entryValues = PerformanceEntry.of;
delete PerformanceEntry.of;
listable(PerformanceEntry.prototype, ['name', 'entryType', 'startTime', 'duration', 'toJSON']);
// What node: modules tell of themselves.
class PerformanceNodeEntry extends PerformanceEntry { get detail() { return entryValues(this, 'NodePerformanceEntry').detail; } }

// The names of nodeTiming's own times can be measured from, but not marked.
const TIMES = new Set(['nodeStart', 'v8Start', 'environment', 'loopStart', 'loopExit', 'bootstrapComplete']);
const markTimes = new Map();
const copyDetail = (detail) => (detail === undefined || detail === null ? null : structuredClone(detail));
class PerformanceMark extends PerformanceEntry {
  constructor(name, options) {
    if (!arguments.length) throw internal.check.missing('name');
    name = nameText(name);
    if (TIMES.has(name)) throw internal.check.invalidValue('name', name);
    if (options !== undefined && options !== null) internal.check.object(options, 'options');
    const startTime = options?.startTime ?? sinceStart();
    internal.check.number(startTime, 'startTime');
    if (startTime < 0) throw wrongTimestamp(startTime);
    markTimes.set(name, startTime);
    super(ENTRY, { name, entryType: 'mark', startTime, duration: 0, detail: copyDetail(options?.detail) });
  }
  get detail() { return entryValues(this, 'PerformanceMark').detail; }
}
class PerformanceMeasure extends PerformanceEntry { get detail() { return entryValues(this, 'PerformanceMeasure').detail; } }
tagged(PerformanceMark, ['detail']);
tagged(PerformanceMeasure, ['detail']);

// `timing` is the "fetch timing info" of the Fetch standard.
class PerformanceResourceTiming extends PerformanceEntry {
  #more;
  constructor(token, values, more) { super(token, values); this.#more = more; }
  static of(entry) { if (!isObject(entry) || !(#more in entry)) throw badThis('PerformanceResourceTiming'); return entry.#more; }
  toJSON() { const { name, entryType, startTime, duration } = this, out = { name, entryType, startTime, duration }; for (const key of Object.keys(RESOURCE)) out[key] = this[key]; return out; }
}
const resourceParts = PerformanceResourceTiming.of;
delete PerformanceResourceTiming.of;
const RESOURCE = {
  initiatorType: ({ initiator }) => initiator,
  nextHopProtocol: ({ timing }) => timing.finalConnectionTimingInfo?.ALPNNegotiatedProtocol,
  workerStart: ({ timing }) => timing.finalServiceWorkerStartTime,
  redirectStart: ({ timing }) => timing.redirectStartTime,
  redirectEnd: ({ timing }) => timing.redirectEndTime,
  fetchStart: ({ timing }) => timing.postRedirectStartTime,
  domainLookupStart: ({ timing }) => timing.finalConnectionTimingInfo?.domainLookupStartTime,
  domainLookupEnd: ({ timing }) => timing.finalConnectionTimingInfo?.domainLookupEndTime,
  connectStart: ({ timing }) => timing.finalConnectionTimingInfo?.connectionStartTime,
  connectEnd: ({ timing }) => timing.finalConnectionTimingInfo?.connectionEndTime,
  secureConnectionStart: ({ timing }) => timing.finalConnectionTimingInfo?.secureConnectionStartTime,
  requestStart: ({ timing }) => timing.finalNetworkRequestStartTime,
  finalResponseHeadersStart: ({ timing }) => timing.finalNetworkResponseStartTime,
  firstInterimResponseStart: ({ timing }) => timing.firstInterimNetworkResponseStartTime ?? 0,
  responseStart: ({ timing }) => timing.firstInterimNetworkResponseStartTime || timing.finalNetworkResponseStartTime,
  responseEnd: ({ timing }) => timing.endTime,
  transferSize: ({ timing, cache }) => (cache === 'local' ? 0 : timing.encodedBodySize + 300),
  encodedBodySize: ({ timing }) => timing.encodedBodySize,
  decodedBodySize: ({ timing }) => timing.decodedBodySize,
  deliveryType: ({ delivery }) => delivery,
  responseStatus: ({ status }) => status,
  renderBlockingStatus: ({ timing }) => (timing.renderBlocking === true ? 'blocking' : 'non-blocking'),
  contentType: ({ body }) => body?.contentType ?? '',
  contentEncoding: ({ body }) => body?.contentEncoding ?? '',
};
for (const [name, read] of Object.entries(RESOURCE)) {
  const { get } = Object.getOwnPropertyDescriptor({ get [name]() { return read(resourceParts(this)); } }, name);
  Object.defineProperty(PerformanceResourceTiming.prototype, name, { get, configurable: true });
}
tagged(PerformanceResourceTiming, [...Object.keys(RESOURCE), 'toJSON']);

// Resources are kept up to a limit. Those above it wait for the listeners of `resourcetimingbufferfull`,
// which may make room.
let resources = [], resourceLimit = 250, resourcesWaiting = null;
const keepResource = (entry) => {
  if (resourcesWaiting) return void resourcesWaiting.push(entry);
  if (resources.length < resourceLimit) return void resources.push(entry);
  resourcesWaiting = [entry];
  setImmediate(() => {
    while (resourcesWaiting.length) {
      const before = resourcesWaiting.length;
      performance.dispatchEvent(trustedEvent(new Event('resourcetimingbufferfull')));
      resources.push(...resourcesWaiting.splice(0, Math.max(0, resourceLimit - resources.length)));
      if (resourcesWaiting.length >= before) break;
    }
    resourcesWaiting = null;
  });
};
function markResourceTiming(timing, url, initiator, global, cache, body, status, delivery = '') {
  if (cache !== '' && cache !== 'local') throw internal.check.make(Error, 'ERR_INTERNAL_ASSERTION', "cache must be an empty string or 'local'");
  const entry = new PerformanceResourceTiming(ENTRY, { name: url, entryType: 'resource', startTime: timing.startTime, duration: timing.endTime - timing.startTime }, { timing, initiator, cache, body, status, delivery });
  tellObservers(entry);
  keepResource(entry);
  return entry;
}
// For `fetch`: a call has started. Answers what to call when the head of the answer is here; that answers what
// to call when its body is, with the number of bytes in it.
internal.timedFetch = (url) => {
  const start = sinceStart();
  return (status, headers) => {
    const response = sinceStart(), type = headers.get('content-type'), encoding = headers.get('content-encoding'), sent = Number(headers.get('content-length') ?? NaN);
    return (size) => {
      const connection = { domainLookupStartTime: start, domainLookupEndTime: start, connectionStartTime: start, connectionEndTime: start, secureConnectionStartTime: start, ALPNNegotiatedProtocol: '' };
      markResourceTiming({
        startTime: start, redirectStartTime: 0, redirectEndTime: 0, postRedirectStartTime: start, finalServiceWorkerStartTime: 0, finalNetworkRequestStartTime: start, finalNetworkResponseStartTime: response,
        endTime: sinceStart(), encodedBodySize: Number.isNaN(sent) ? size : sent, decodedBodySize: size, finalConnectionTimingInfo: connection,
      }, url, 'fetch', globalThis, '', { contentType: type ? type.split(';', 1)[0].trim() : '', contentEncoding: encoding ?? '' }, status);
    };
  };
};

// performance.nodeTiming
const loopTime = (at) => (at ? at - began : -1);
class PerformanceNodeTiming {
  constructor() {
    const info = (as) => { const { 5: rounds, 6: turns } = milestones(); return { loopCount: as(rounds), events: as(turns), eventsWaiting: as(0) }; };
    const own = (name, value) => Object.defineProperty(this, name, { ...(typeof value === 'function' ? { get: value } : { value }), enumerable: name !== 'uvMetricsInfoBigInt', configurable: true });
    own('name', 'node');
    own('entryType', 'node');
    own('startTime', 0);
    own('duration', sinceStart);
    own('nodeStart', () => 0);
    own('v8Start', () => milestones()[1] - began);
    own('environment', () => environmentAt - began);
    own('loopStart', () => loopTime(milestones()[2]));
    own('loopExit', () => loopTime(milestones()[3]));
    own('bootstrapComplete', () => internal.readyAt - began);
    own('idleTime', () => milestones()[4]);
    own('uvMetricsInfo', () => info(Number));
    own('uvMetricsInfoBigInt', () => info(BigInt));
  }
  [CUSTOM](depth, options, inspect) { return depth < 0 ? this : `PerformanceNodeTiming ${inspect(this.toJSON(), { ...options, depth: options.depth == null ? null : options.depth - 1 })}`; }
  toJSON() {
    const { startTime, duration, nodeStart, v8Start, bootstrapComplete, environment, loopStart, loopExit, idleTime } = this;
    return { name: 'node', entryType: 'node', startTime, duration, nodeStart, v8Start, bootstrapComplete, environment, loopStart, loopExit, idleTime };
  }
}
Object.setPrototypeOf(PerformanceNodeTiming.prototype, PerformanceEntry.prototype);
const nodeTiming = new PerformanceNodeTiming();
// How much of its time the loop had something to do: since it started, since `one`, or from `two` to `one`.
function eventLoopUtilization(one, two) {
  const { 2: loopStart, 4: idle } = milestones();
  if (!loopStart) return { idle: 0, active: 0, utilization: 0 };
  const between = (idle, active) => ({ idle, active, utilization: active / (idle + active) });
  if (two) return between(one.idle - two.idle, one.active - two.active);
  const active = __bao_now() - loopStart - idle;
  return one ? between(idle - one.idle, active - one.active) : between(idle, active);
}

// PerformanceObserver. Entries are handed over after the current turn, all of them at once.
const ENTRY_TYPES = Object.freeze(['dns', 'function', 'http', 'mark', 'measure', 'net', 'resource']);
const observers = new Set();
class PerformanceObserverEntryList {
  #entries;
  constructor(token, entries) { if (token !== ENTRY) throw illegalEntry(); this.#entries = entries.toSorted((a, b) => a.startTime - b.startTime); }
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
      if (entries.length) this.#callback.call(this, new PerformanceObserverEntryList(ENTRY, entries), this);
    });
  }
  static wants(token, type) { if (token === ENTRY) for (const observer of observers) if (observer.#types.has(type)) return true; return false; }
  static tell(token, entry) { if (token === ENTRY) for (const observer of observers) if (observer.#types.has(entry.entryType)) observer.#take(entry); }
  get [Symbol.toStringTag]() { return 'PerformanceObserver'; }
}
const tellObservers = PerformanceObserver.tell.bind(null, ENTRY);
delete PerformanceObserver.tell;
const observed = PerformanceObserver.wants.bind(null, ENTRY);
delete PerformanceObserver.wants;
// For the node: modules: what they did, for observers of `entryType`. Answers what to call at the end with
// more details, or nothing if nobody asks. `detail` may be a function that makes it.
internal.timed = (entryType, name, detail) => {
  if (!observers.size || !observed(entryType)) return;
  const startTime = sinceStart();
  if (typeof detail === 'function') detail = detail();
  return (more) => { if (observed(entryType)) tellObservers(new PerformanceNodeEntry(ENTRY, { name, entryType, startTime, duration: sinceStart() - startTime, detail: { ...detail, ...more } })); };
};

function timerify(fn, { histogram } = {}) {
  if (typeof fn !== 'function') throw internal.check.invalidType('fn', 'Function', fn);
  if (histogram !== undefined && typeof histogram?.record !== 'function') throw internal.check.invalidType('options.histogram', 'RecordableHistogram', histogram);
  const finish = (start, values) => {
    const duration = performance.now() - start;
    histogram?.record(Math.max(1, Math.round(duration * 1e6)));
    if (!observers.size) return;
    const entry = new PerformanceNodeEntry(ENTRY, { name: fn.name, entryType: 'function', startTime: start, duration, detail: values });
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

// The time of a mark, or of nodeTiming, by its name; a number is one already.
const timeAt = (place) => {
  if (place === undefined) return undefined;
  if (typeof place === 'number') { if (place < 0) throw wrongTimestamp(place); return place; }
  place = `${place}`;
  if (TIMES.has(place)) return nodeTiming[place];
  if (!markTimes.has(place)) throw new DOMException(`The "${place}" performance mark has not been set`, 'SyntaxError');
  return markTimes.get(place);
};
const measured = (from, to) => {
  const wrong = (why) => internal.check.make(TypeError, 'ERR_PERFORMANCE_MEASURE_INVALID_OPTIONS', why);
  const { start, end, duration } = isObject(from) ? from : {}, given = start !== undefined || end !== undefined;
  if (given && to !== undefined) throw wrong('endMark must not be specified');
  if (start !== undefined && end !== undefined && duration !== undefined) throw wrong('Must not have options.start, options.end, and options.duration specified');
  let last;
  if (to !== undefined) last = timeAt(to);
  else if (end !== undefined) last = timeAt(end);
  else if (start !== undefined && duration !== undefined) last = timeAt(start) + timeAt(duration);
  else last = sinceStart();
  let first = 0;
  if (typeof from === 'string') first = timeAt(from);
  else if (start !== undefined) first = timeAt(start);
  else if (given && duration !== undefined) first = last - timeAt(duration);
  return { startTime: first, duration: last - first };
};
class Performance extends EventTarget {
  #marks = []; #measures = [];
  constructor(token) { if (token !== ENTRY) throw illegalEntry(); super(); }
  #check(given, name) { if (name && !given.length) throw internal.check.missing(name); }
  static #of(it) { if (!isObject(it) || !(#marks in it)) throw badThis('Performance'); return it; }
  get timeOrigin() { Performance.#of(this); return timeOrigin; }
  now() { return __bao_now() - began; }
  toJSON() { Performance.#of(this); return { nodeTiming: this.nodeTiming, timeOrigin, eventLoopUtilization: this.eventLoopUtilization() }; }
  mark(name, options) {
    Performance.#of(this).#check(arguments, 'name');
    const mark = new PerformanceMark(name, options);
    tellObservers(mark);
    this.#marks.push(mark);
    return mark;
  }
  measure(name, from, to) {
    Performance.#of(this).#check(arguments, 'name');
    internal.check.string(name, 'name');
    const { startTime, duration } = measured(from, to);
    const measure = new PerformanceMeasure(ENTRY, { name, entryType: 'measure', startTime, duration, detail: copyDetail(from?.detail) });
    tellObservers(measure);
    this.#measures.push(measure);
    return measure;
  }
  clearMarks(name) {
    Performance.#of(this);
    if (name === undefined) { this.#marks = []; markTimes.clear(); return; }
    name = nameText(name);
    if (TIMES.has(name)) throw internal.check.invalidValue('name', name);
    markTimes.delete(name);
    this.#marks = this.#marks.filter((entry) => entry.name !== name);
  }
  clearMeasures(name) { Performance.#of(this); if (name !== undefined) name = nameText(name); this.#measures = name === undefined ? [] : this.#measures.filter((entry) => entry.name !== name); }
  clearResourceTimings(name) { Performance.#of(this); if (name !== undefined) name = nameText(name); resources = name === undefined ? [] : resources.filter((entry) => entry.name !== name); }
  setResourceTimingBufferSize(maxSize) {
    Performance.#of(this).#check(arguments, 'maxSize');
    for (const [kind, text] of [['bigint', 'BigInt'], ['symbol', 'Symbol']]) if (typeof maxSize === kind) throw internal.check.make(TypeError, 'ERR_INVALID_ARG_TYPE', `maxSize is a ${text} and cannot be converted to a number.`);
    resourceLimit = Number(maxSize) >>> 0;
  }
  #sorted(entries) { return entries.sort((a, b) => a.startTime - b.startTime); }
  getEntries() { return Performance.#of(this).#sorted([...this.#marks, ...this.#measures, ...resources]); }
  getEntriesByType(type) {
    Performance.#of(this).#check(arguments, 'type');
    type = `${type}`;
    return this.#sorted([...(type === 'mark' ? this.#marks : type === 'measure' ? this.#measures : type === 'resource' ? resources : [])]);
  }
  getEntriesByName(name, type) {
    Performance.#of(this).#check(arguments, 'name');
    name = nameText(name);
    return (type === undefined ? this.getEntries() : this.getEntriesByType(type)).filter((entry) => entry.name === name);
  }
}
eventAttribute(Performance, 'resourcetimingbufferfull');
tagged(Performance, ['clearMarks', 'clearMeasures', 'clearResourceTimings', 'getEntries', 'getEntriesByName', 'getEntriesByType', 'mark', 'measure', 'now', 'timeOrigin', 'toJSON', 'setResourceTimingBufferSize']);
for (const [name, value] of Object.entries({ eventLoopUtilization, nodeTiming, markResourceTiming, timerify })) Object.defineProperty(Performance.prototype, name, { value, writable: true, configurable: true });
const performance = new Performance(ENTRY);

// `node`: the version whose behaviour is followed. `openssl`: the version whose
// interface AWS-LC, the library in use, says it is compatible with.
const VERSIONS = { bao: '0.0.1', node: '24.0.0', openssl: '3.0.0', awslc: '5.12.0', modules: '137' };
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
// What process.nextTick is given runs when what runs now is done, before promises, and again when they are.
const ticks = []; // callback, arguments and context of each
let nextTicks = 0;
const runTicks = () => {
  while (nextTicks < ticks.length) {
    const callback = ticks[nextTicks], args = ticks[nextTicks + 1];
    context.now = ticks[nextTicks + 2];
    nextTicks += 3;
    if (nextTicks > 3000) { ticks.splice(0, nextTicks); nextTicks = 0; }
    try { callback(...args); } catch (error) { uncaught(error); }
  }
  ticks.length = nextTicks = 0;
  context.now = undefined;
};
__bao_on_ticks(runTicks);

let exitCode, exiting = false;
const checkCode = (code) => (code === undefined || code === null ? 0 : Number(code));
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

// What the options of Node's (host/main.cpp) say of warnings and rejections.
let rejections = 'throw', warningsFile;
const quiet = new Set();
const isQuiet = ({ name, code }) => process.env.NODE_NO_WARNINGS === '1' || quiet.has('all') || quiet.has(name) || (code !== undefined && quiet.has(code));
const tellWarning = (text) => {
  if (warningsFile) try { return void requireBuiltin('fs').appendFileSync(warningsFile, text); } catch { warningsFile = undefined; /* so it is told here */ }
  internal.write(2, text);
};
const applyOptions = (options) => {
  for (const option of options) {
    if (option === '--no-warnings') quiet.add('all');
    else if (option === '--warnings') quiet.delete('all');
    else if (option === '--trace-warnings') process.traceProcessWarnings = true;
    else if (option === '--no-deprecation') process.noDeprecation = true;
    else if (option === '--trace-deprecation') process.traceDeprecation = true;
    else if (option === '--throw-deprecation') process.throwDeprecation = true;
    else if (option.startsWith('--disable-warning=')) quiet.add(option.slice(18));
    else if (/^--expose[-_]gc$/.test(option)) Object.defineProperty(globalThis, 'gc', { value: () => { __bao_collect(); }, writable: true, configurable: true });
  }
  rejections = optionOf(options, '--unhandled-rejections') ?? rejections;
  warningsFile = optionOf(options, '--redirect-warnings') ?? (env.NODE_REDIRECT_WARNINGS || undefined);
  const limit = Number(optionOf(options, '--stack-trace-limit') ?? optionOf(options, '--stack_trace_limit'));
  if (limit >= 0) Error.stackTraceLimit = limit;
  const title = optionOf(options, '--title');
  if (title !== undefined) process.title = title;
};
// Modules to load before the program, each once.
const preload = (options) => {
  const load = requireFrom(`${process.cwd()}/_`);
  internal.preloading = true;
  options.forEach((option, i) => { const name = /^(?:-r|--require|--import)$/.test(option) ? options[i + 1] : /^--(?:require|import)=(.*)$/s.exec(option)?.[1]; if (name) load(name.startsWith('file:') ? requireBuiltin('url').fileURLToPath(name) : name); });
  internal.preloading = false;
};

const [execPath, ...programArguments] = __bao_arguments();
const nodeOptions = __bao_system('options').split('\0').slice(0, -1);
const optionOf = (options, name) => options.findLast((option) => option.startsWith(`${name}=`))?.slice(name.length + 1);
if (nodeOptions.includes('--insecure-http-parser')) internal.insecureHttp = true;
if (Number(optionOf(nodeOptions, '--max-http-header-size')) > 0) internal.http1Limit = Math.floor(Number(optionOf(nodeOptions, '--max-http-header-size')));
// An error of the system, as Node writes it.
const systemError = (number, syscall, path) => {
  const [code, why] = { 1: ['EPERM', 'operation not permitted'], 2: ['ENOENT', 'no such file or directory'], 3: ['ESRCH', 'no such process'], 7: ['E2BIG', 'argument list too long'], 8: ['ENOEXEC', 'exec format error'], 13: ['EACCES', 'permission denied'], 20: ['ENOTDIR', 'not a directory'], 22: ['EINVAL', 'invalid argument'], 36: ['ENAMETOOLONG', 'name too long'] }[number] ?? [`E${number}`, 'failed'];
  const text = syscall === 'kill' ? `kill ${code}` : `${code}: ${why}, ${syscall}${path === undefined ? '' : ` '${path}'`}`;
  return Object.assign(new Error(text), { errno: -number, code, syscall, ...(path !== undefined && { path }) });
};
const RESOURCES = ['userCPUTime', 'systemCPUTime', 'maxRSS', 'sharedMemorySize', 'unsharedDataSize', 'unsharedStackSize', 'minorPageFault', 'majorPageFault', 'swappedOut', 'fsRead', 'fsWrite', 'ipcSent', 'ipcReceived', 'signalsCount', 'voluntaryContextSwitches', 'involuntaryContextSwitches'];
const usageOf = (which) => (before) => {
  const [user, system] = __bao_system(which).split(' ', 2).map(Number);
  if (!before) return { user, system };
  if (typeof before !== 'object' || Array.isArray(before)) checks.object(before, 'prevValue');
  for (const name of ['user', 'system']) {
    const value = checks.number(before[name], `prevValue.${name}`);
    if (!(value >= 0 && value <= Number.MAX_SAFE_INTEGER)) { const { code, message } = checks.invalidValue(`prevValue.${name}`, value); throw checks.make(RangeError, code, message); }
  }
  return { user: user - before.user, system: system - before.system };
};
const textAt = (path) => { try { return internal.toText(__bao_file(1, path)); } catch { return ''; } };
// What the control group of the process may use, if there is a limit.
const memoryLimit = () => {
  const group = /^0::(.*)$/m.exec(textAt('/proc/self/cgroup'))?.[1] ?? '/', at = (...names) => names.map(textAt).find(Boolean) ?? '';
  const most = Number.parseInt(at(`/sys/fs/cgroup${group}/memory.max`, '/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes'));
  if (!(most > 0 && most < 2 ** 60)) return undefined;
  return { most, used: Number.parseInt(at(`/sys/fs/cgroup${group}/memory.current`, '/sys/fs/cgroup/memory.current', '/sys/fs/cgroup/memory/memory.usage_in_bytes')) || 0 };
};
const running = internal.running = { files: 0 }; // operations of node:fs
let capture = null; // gets the errors that nothing caught, instead of the listeners
const moreCaptures = [];
// The environment, which holds only text.
const asText = (value) => { if (typeof value === 'symbol') throw new TypeError('Cannot convert a Symbol value to a string'); return `${value}`; };
const setTimeZone = (name) => { if (!internal.worker) __bao_timezone(name && name.replace(/^:/, '')); };
const envTraps = {
  set(target, name, value) {
    [name, value] = [asText(name), asText(value)];
    if (name) target[name] = value;
    if (name === 'TZ') setTimeZone(value);
    return true;
  },
  deleteProperty(target, name) { if (name === 'TZ') setTimeZone(); return delete target[name]; },
  defineProperty(target, name, given) {
    const wrong = (why) => checks.make(TypeError, 'ERR_INVALID_OBJECT_DEFINE_PROPERTY', `'process.env' ${why}`);
    if ('get' in given || 'set' in given) throw wrong('does not accept an accessor(getter/setter) descriptor');
    if (!given.configurable || !given.writable || !given.enumerable) throw wrong('only accepts a configurable, writable, and enumerable data descriptor');
    return Reflect.defineProperty(target, asText(name), { ...given, value: asText(given.value) });
  },
};
const environment = new Proxy(env, envTraps);
// SHARE_ENV of node:worker_threads: the host keeps the variables for the threads that share them, and
// each reads them again when another has changed one.
let envShared = 0;
const joinEnv = (id) => {
  envShared = id;
  let seen = -1;
  const read = () => {
    const found = __bao_shared_env(id, seen);
    if (!found) return;
    seen = found[0];
    for (const key of Object.keys(env)) delete env[key];
    for (let i = 1; i < found.length; i += 2) env[found[i]] = found[i + 1];
  };
  const { set, deleteProperty, defineProperty } = envTraps, write = (name) => { __bao_share_env(id, name, env[name]); return true; };
  Object.assign(envTraps, {
    get(target, name) { read(); return target[name]; }, has(target, name) { read(); return name in target; }, ownKeys(target) { read(); return Reflect.ownKeys(target); },
    getOwnPropertyDescriptor(target, name) { read(); return Reflect.getOwnPropertyDescriptor(target, name); },
    set(target, name, value) { read(); return set(target, name, value) && write(`${name}`); },
    deleteProperty(target, name) { read(); return deleteProperty(target, name) && (typeof name === 'symbol' || write(name)); },
    defineProperty(target, name, given) { read(); return defineProperty(target, name, given) && write(`${name}`); },
  });
  read();
};
internal.shareEnv = () => {
  if (!envShared) {
    const id = __bao_shared_env();
    for (const name of Object.keys(env)) __bao_share_env(id, name, env[name]);
    joinEnv(id);
  }
  return envShared;
};
// process.finalization: functions for the end of the program, for objects that still exist by then.
const makeFinalization = () => {
  const kept = { exit: new Set(), beforeExit: new Set() }, run = {};
  const drop = (event, ref) => { if (kept[event].delete(ref) && !kept[event].size) process.off(event, run[event]); };
  const gone = new FinalizationRegistry((ref) => { drop('exit', ref); drop('beforeExit', ref); });
  for (const event of ['exit', 'beforeExit']) run[event] = () => {
    for (const ref of kept[event]) { const object = ref.deref(); if (object !== undefined) ref.run(object, event); }
    kept[event].clear();
  };
  const register = (event) => (object, callback) => {
    if (typeof object !== 'function') checks.object(object, 'obj');
    if (!kept[event].size) process.on(event, run[event]);
    const ref = Object.assign(new WeakRef(object), { run: callback });
    gone.register(object, ref, ref);
    kept[event].add(ref);
    return () => { gone.unregister(ref); drop(event, ref); };
  };
  return { register: register('exit'), registerBeforeExit: register('beforeExit'), unregister(object) { for (const event of ['exit', 'beforeExit']) for (const ref of kept[event]) if ([undefined, object].includes(ref.deref())) drop(event, ref); } };
};
const process = {
  title: 'bao', argv: [execPath, ...programArguments], get argv0() { return textAt('/proc/self/cmdline').split('\0', 1)[0] || 'bao'; }, execPath, execArgv: nodeOptions, env: environment,
  pid: __bao_system('pid'), get ppid() { return __bao_system('ppid'); }, debugPort: 9229, domain: null, platform: 'linux', arch: __bao_system('arch'), version: `v${VERSIONS.node}`, versions: VERSIONS, release: { name: 'node' },
  get stdin() { return standard.stdin(); },
  get stdout() { return standard.stdout(); },
  get stderr() { return standard.stderr(); },
  get exitCode() { return exitCode; },
  set exitCode(code) {
    if (code !== undefined && code !== null) code = checks.integer(typeof code === 'string' && code !== '' && !Number.isNaN(Number(code)) ? Number(code) : code, 'code');
    exitCode = code ?? undefined;
    __bao_exit_code(checkCode(code));
  },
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
    for (const { name, value } of parseEnvFile(text)) if (!Object.hasOwn(env, name)) process.env[name] = value;
  },
  uptime: () => performance.now() / 1000,
  hrtime,
  memoryUsage: Object.assign(() => {
    const [heapTotal, heapUsed, external] = __bao_system('heap').split(' ').map(Number);
    // The engine counts buffers with everything else that is outside of its heap.
    return { rss: __bao_system('rss'), heapTotal, heapUsed, external, arrayBuffers: external };
  }, { rss: () => __bao_system('rss') }),
  nextTick(callback, ...args) {
    callable('nextTick', callback);
    if (exiting) return;
    if (internal.hooks) { callback = internal.hooks.wrap('TickObject', { callback, args }, callback, true); }
    if (ticks.length === nextTicks) __bao_tick();
    ticks.push(callback, args, context.now);
  },
  exit(code) {
    if (arguments.length !== 0) process.exitCode = code;
    if (!exiting) {
      exiting = true;
      process.emit('exit', checkCode(exitCode));
    }
    process.reallyExit(checkCode(exitCode));
  },
  reallyExit: (code) => __bao_exit(checkCode(code)),
  get _exiting() { return exiting; },
  set _exiting(value) { exiting = !!value; },
  // The process is an event emitter, but does not need node:events for that. It is told of a
  // signal while something listens for it.
  on(name, listener) { return this.addTo(name, listener, false); },
  prependListener(name, listener) { return this.addTo(name, listener, true); },
  once(name, listener) { return this.on(name, onceListener(name, listener)); },
  prependOnceListener(name, listener) { return this.prependListener(name, onceListener(name, listener)); },
  off(name, listener) {
    const list = listeners.get(name) ?? [], at = list.findLastIndex((l) => l === listener || l.listener === listener);
    if (at >= 0) setListeners(name, list.toSpliced(at, 1));
    if (at >= 0 && listeners.has('removeListener')) this.emit('removeListener', name, listener);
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
  kill(pid, signal) {
    if (pid != (pid | 0)) throw checks.invalidType('pid', 'number', pid);
    if (signal !== (signal | 0)) {
      signal ||= 'SIGTERM';
      if (!SIGNALS[signal]) throw checks.make(TypeError, 'ERR_UNKNOWN_SIGNAL', `Unknown signal: ${signal}`);
      signal = SIGNALS[signal];
    }
    const error = process._kill(pid, signal);
    if (error) throw systemError(error, 'kill');
    return true;
  },
  _kill(pid, number) {
    if (Number(pid) !== process.pid || !(number > 0 && number < 65)) return __bao_kill(Number(pid), number);
    // To itself: later, when the event loop knows which signals this program listens for.
    if (listeners.has(Object.keys(SIGNALS).find((key) => SIGNALS[key] === number))) { clearTimeout(ownSignals.get(number)); ownSignals.set(number, setTimeout(() => ownSignals.delete(number), 1000)); }
    setImmediate(() => __bao_kill(process.pid, number));
    return 0;
  },
  abort: () => __bao_kill(process.pid, SIGNALS.SIGABRT),
  umask(mask) {
    if (mask === undefined) return __bao_umask();
    if (internal.worker) throw checks.make(TypeError, 'ERR_WORKER_UNSUPPORTED_OPERATION', 'Setting process.umask() is not supported in workers');
    if (typeof mask === 'string') {
      if (!/^[0-7]+$/.test(mask)) throw checks.invalidValue('mask', mask, 'must be a 32-bit unsigned integer or an octal string');
      mask = parseInt(mask, 8);
    }
    return __bao_umask(checks.uint32(mask, 'mask') & 0o777);
  },
  getuid: () => __bao_system('uid'), geteuid: () => __bao_system('euid'), getgid: () => __bao_system('gid'), getegid: () => __bao_system('egid'),
  getgroups: () => [...new Set([...__bao_system('groups').split(' ').filter(Boolean).map(Number), __bao_system('egid')])],
  cpuUsage: usageOf('usage'), threadCpuUsage: usageOf('threadusage'),
  resourceUsage: () => { const all = __bao_system('usage').split(' ').map(Number); return Object.fromEntries(RESOURCES.map((name, i) => [name, all[i]])); },
  constrainedMemory: () => memoryLimit()?.most ?? 0,
  availableMemory() {
    const free = Number(/^MemAvailable:\s+(\d+)/m.exec(textAt('/proc/meminfo'))?.[1] ?? 0) * 1024, limit = memoryLimit();
    return limit ? Math.min(free, Math.max(limit.most - limit.used, 0)) : free;
  },
  // What keeps the program alive.
  getActiveResourcesInfo: () => [
    ...Array(running.files).fill('FSReqCallback'),
    ...process._getActiveHandles().map((one) => (one instanceof requireBuiltin('net').Server ? 'TCPServerWrap' : 'TCPSocketWrap')),
    ...Array.from(waiting.values()).filter((one) => one.hasRef()).map((one) => (one instanceof Timeout ? 'Timeout' : 'Immediate')),
  ],
  _getActiveHandles: () => Array.from(internal.connections.values(), ({ of }) => of).filter((one) => one && !one.destroyed && (one.listening ?? true)),
  _getActiveRequests: () => Array.from({ length: running.files }, () => ({})),
  ref(one) { (one?.[Symbol.for('nodejs.ref')] ?? one?.[Symbol.for('node:ref')] ?? one?.ref)?.call(one); },
  unref(one) { (one?.[Symbol.for('nodejs.unref')] ?? one?.[Symbol.for('node:unref')] ?? one?.unref)?.call(one); },
  openStdin() { process.stdin.resume(); return process.stdin; },
  _rawDebug(...args) { __bao_write(2, `${requireBuiltin('util').format(...args)}\n`); },
  setUncaughtExceptionCaptureCallback(fn) {
    if (fn !== null && typeof fn !== 'function') throw checks.invalidType('fn', ['Function', 'null'], fn);
    if (fn && capture) throw checks.make(Error, 'ERR_UNCAUGHT_EXCEPTION_CAPTURE_ALREADY_SET', '`process.setupUncaughtExceptionCapture()` was called while a capture callback was already active');
    capture = fn;
  },
  addUncaughtExceptionCaptureCallback(fn) { checks.function(fn, 'fn'); moreCaptures.push(fn); },
  hasUncaughtExceptionCaptureCallback: () => capture !== null,
  sourceMapsEnabled: true, // errors always tell the place in the source
  setSourceMapsEnabled(value) { checks.boolean(value, 'val'); },
  execve(file, args = [], environment = process.env) {
    if (internal.worker) throw checks.make(TypeError, 'ERR_WORKER_UNSUPPORTED_OPERATION', 'Calling process.execve is not supported in workers');
    checks.string(file, 'execPath');
    checks.array(args, 'args');
    args.forEach((one, i) => { if (typeof one !== 'string' || one.includes('\0')) throw checks.invalidValue(`args[${i}]`, one, 'must be a string without null bytes'); });
    checks.object(environment, 'env');
    const pairs = Object.entries(environment);
    for (const [name, value] of pairs) if (typeof value !== 'string' || `${name}${value}`.includes('\0')) throw checks.invalidValue('env', environment, 'must be an object with string keys and values without null bytes');
    const ended = (all) => all.map((one) => `${one}\0`).join(''), error = __bao_exec(file, ended(args), ended(pairs.map(([name, value]) => `${name}=${value}`)));
    throw Object.assign(systemError(error, 'execve', file), { errno: error });
  },
  // Programs ask this whether a module is there, so one that bao lacks is undefined.
  getBuiltinModule(name) {
    let found;
    try { found = requireBuiltin(__bao_resolve(`node:${name.replace(/^node:/, '')}`, '/_')); } catch { return undefined; }
    return missing.has(found) ? undefined : found;
  },
  config: Object.freeze({ target_defaults: Object.freeze({}), variables: Object.freeze({ node_module_version: Number(VERSIONS.modules) }) }),
  features: { inspector: false, debug: false, uv: false, ipv6: true, tls_alpn: true, tls_sni: true, tls_ocsp: false, tls: true, openssl_is_boringssl: false, cached_builtins: true, require_module: true, dtls: false, quic: false, typescript: 'transform' }, allowedNodeEnvironmentFlags: new Set(), report: {},
  emitWarning(warning, type, code, above) {
    if (process.noDeprecation && type === 'DeprecationWarning') return;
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
      if (!isQuiet(warning)) tellWarning(`(bao) ${warning.code ? `[${warning.code}] ` : ''}${(process.traceProcessWarnings || (process.traceDeprecation && warning.name === 'DeprecationWarning')) && warning.stack ? `${warning.name}: ${warning.message}\n${warning.stack}` : typeof warning.toString === 'function' ? warning : Error.prototype.toString.call(warning)}${typeof warning.detail === 'string' ? `\n${warning.detail}` : ''}\n`);
      process.emit('warning', warning);
    });
  },
};
for (const [name, kind] of [['setuid', 'User'], ['seteuid', 'User'], ['setgid', 'Group'], ['setegid', 'Group'], ['setgroups', 'Group'], ['initgroups', 'Group']]) {
  if (internal.worker) break;
  const id = (value, what) => { if (typeof value === 'number') return checks.uint32(value, what); if (typeof value !== 'string') throw checks.invalidType(what, ['number', 'string'], value); return value; };
  const become = (...ids) => {
    const result = __bao_identity(name, ...ids);
    if (result < 0) throw checks.make(Error, 'ERR_UNKNOWN_CREDENTIAL', `${name === 'initgroups' && result === -1 ? 'User' : kind} identifier does not exist: ${ids[-result - 1]}`);
    if (result) throw systemError(result, name);
  };
  process[name] = name === 'setgroups' ? (groups) => become(...checks.array(groups, 'groups').map((one, i) => id(one, `groups[${i}]`)))
    : name === 'initgroups' ? (user, extraGroup) => become(id(user, 'user'), id(extraGroup, 'extraGroup')) : (one) => become(id(one, 'id'));
}
{
  let made;
  Object.defineProperty(process, 'finalization', { get: () => (made ??= makeFinalization()), set(value) { made = value; }, enumerable: true, configurable: true });
}
// An instance of `process`, which node:events makes an event emitter when a program asks for that.
Object.setPrototypeOf(process, (function process() {}).prototype);
process.addListener = process.on;
if (env.TZ && __bao_env().every((entry) => entry !== `TZ=${env.TZ}`)) setTimeZone(env.TZ); // from a file
process.removeListener = process.off;
Object.defineProperty(process, 'addTo', {
  value(name, listener, first) {
    if (typeof listener !== 'function') throw Object.assign(new TypeError('The "listener" argument must be of type function.'), { code: 'ERR_INVALID_ARG_TYPE' });
    if (name === 'SIGKILL' || name === 'SIGSTOP') throw Object.assign(new Error('uv_signal_start EINVAL'), { code: 'EINVAL', syscall: 'uv_signal_start' });
    if (listeners.has('newListener')) this.emit('newListener', name, listener.listener ?? listener);
    const list = listeners.get(name) ?? [];
    setListeners(name, first ? [listener, ...list] : [...list, listener]);
    return this;
  },
});
Object.defineProperty(process, Symbol.toStringTag, { value: 'process' });
const warnOfRejection = (error) => {
  if (rejections === 'none') return true;
  const warning = new Error('Unhandled promise rejection. This error originated either by throwing inside of an async function without a catch block, or by rejecting a promise which was not handled with .catch(). To terminate the process on unhandled promise rejection, use the CLI flag `--unhandled-rejections=strict` (see https://nodejs.org/api/cli.html#cli_unhandled_rejections_mode).');
  warning.name = 'UnhandledPromiseRejectionWarning';
  process.emitWarning(Error.isError(error) ? `${error.name}: ${error.message}\n${error.stack}` : internal.inspect(error), 'UnhandledPromiseRejectionWarning');
  process.emitWarning(warning);
  if (rejections === 'warn-with-error-codes') process.exitCode = 1;
  return true;
};
// Whether the program itself deals with an error that nothing caught.
const dealWith = (error, promise) => {
  if (promise && rejections !== 'strict' && process.listenerCount('unhandledRejection')) {
    process.emit('unhandledRejection', error, promise);
    return rejections === 'warn' ? warnOfRejection(error) : true;
  }
  if (promise && rejections !== 'throw' && rejections !== 'strict') return warnOfRejection(error);
  const origin = promise ? 'unhandledRejection' : 'uncaughtException';
  process.emit('uncaughtExceptionMonitor', error, origin);
  const handled = () => { internal.hooks?.settle(); return true; };
  if (capture) { capture(error); return handled(); }
  if (moreCaptures.some((one) => one(error, origin) === true)) return handled();
  if (process.emit('uncaughtException', error, origin)) return handled();
  return internal.worker ? internal.workerFailed(error) ?? true : false;
};
__bao_on_error((error, promise) => {
  // With what AsyncLocalStorage had in the callback that the error left.
  const { thrown } = context, stores = !promise && thrown && Object.is(thrown.error, error) ? thrown.stores : undefined;
  context.thrown = null;
  if (stores) context.now = stores;
  if (!internal.worker) return dealWith(error, promise);
  if (internal.worker.kind === 'node' && typeof process._fatalException !== 'function') process.reallyExit(6);
  try { return dealWith(error, promise); } catch (thrown) { return internal.workerFailed(thrown, true) ?? true; }
});
__bao_at_exit((code, idle) => {
  if (exiting) return false;
  if (idle) return process.emit('beforeExit', code);
  exiting = true;
  process.emit('exit', code);
});
expose({ Performance, PerformanceEntry, PerformanceObserver, PerformanceObserverEntryList, PerformanceResourceTiming, PerformanceMark, PerformanceMeasure, performance, process, global: globalThis });
class Navigator {
  constructor(key) { if (key !== internal) throw checks.make(TypeError, 'ERR_ILLEGAL_CONSTRUCTOR', 'Illegal constructor'); }
  get hardwareConcurrency() { return requireBuiltin('os').availableParallelism(); }
  get language() { return this.languages[0]; }
  get languages() { return Object.freeze([Intl.DateTimeFormat().resolvedOptions().locale || 'en-US']); }
  get platform() { return `Linux ${process.arch === 'x64' ? 'x86_64' : process.arch}`; }
  get userAgent() { return `Bao/${VERSIONS.bao}`; }
}
for (const name of ['hardwareConcurrency', 'language', 'languages', 'platform', 'userAgent']) Object.defineProperty(Navigator.prototype, name, { enumerable: true });
expose({ Navigator });
const theNavigator = new Navigator(internal);
Object.defineProperty(globalThis, 'navigator', { get: () => theNavigator, configurable: true });
// Those that `for (name in globalThis)` finds in Node too.
for (const name of ['global', 'atob', 'btoa', 'performance', 'structuredClone', 'fetch', 'crypto', 'navigator']) if (name in globalThis) Object.defineProperty(globalThis, name, { enumerable: true });
Object.assign(internal, { SIGNALS, parseEnvFile });

// What packages that look at their callers use: V8's CallSite objects, from the engine's text.
const captureStackTrace = Error.captureStackTrace;
Error.stackTraceLimit ??= 10;
Error.captureStackTrace = (object, from) => {
  captureStackTrace(object, from);
  if (typeof Error.prepareStackTrace === 'function') Object.defineProperty(object, 'stack', { value: preparedStack(object), writable: true, configurable: true });
};
const preparedStack = (object) => {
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
  return Error.prepareStackTrace(object, sites);
};
