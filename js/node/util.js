// node:util
const internal = globalThis.__bao_internal;
const { inspect, format, formatWith, check, kindOf, withoutColors, colorful } = internal;
const isDeepEqual = require('bao:equal');

const HEX = /^#(?:([\da-f])([\da-f])([\da-f])|([\da-f]{2})([\da-f]{2})([\da-f]{2}))$/i;
const styleText = (names, text, options) => {
  check.string(text, 'text');
  if (options !== undefined) check.object(options, 'options');
  const { validateStream = true, stream = process.stdout } = options ?? {};
  check.boolean(validateStream, 'options.validateStream');
  if (validateStream && !(stream instanceof ReadableStream || stream instanceof WritableStream || (stream !== null && typeof stream === 'object' && (stream._readableState || stream._writableState || (typeof stream.write === 'function' && typeof stream.on === 'function') || (typeof stream.pipe === 'function' && typeof stream.on === 'function'))))) throw check.invalidType('stream', ['ReadableStream', 'WritableStream', 'Stream'], stream);
  const plain = validateStream && !colorful(stream);
  let before = '', after = '', inner = text;
  for (const name of [names].flat()) {
    if (name === 'none') continue;
    const hex = typeof name === 'string' && HEX.exec(name)?.slice(1).filter(Boolean);
    if (!hex && typeof name === 'string' && name.startsWith('#')) throw check.invalidValue('format', name, 'must be a valid hex color (#RGB or #RRGGBB)');
    const [on, off] = hex ? [`38;2;${hex.map((part) => parseInt(part.length === 1 ? part + part : part, 16)).join(';')}`, 39] : inspect.colors[name] ?? check.oneOf(name, 'format', Object.getOwnPropertyNames(inspect.colors));
    const start = `\x1b[${on}m`, end = `\x1b[${off}m`, parts = inner.split(end), last = parts.length > 1 && parts.at(-1) === '' ? end + parts.pop() : '';
    // What ends inside the text begins again after it. Bold and dim have one end for both.
    inner = parts.join(on === 1 || on === 2 ? end + start : start) + last;
    before += start;
    after = end + after;
  }
  return plain ? text : before + inner + after;
};

const promisify = (original) => {
  check.function(original, 'original');
  const own = original[promisify.custom];
  if (own) { check.function(own, 'util.promisify.custom'); return Object.defineProperty(own, promisify.custom, { value: own, enumerable: false, writable: false, configurable: true }); }
  const names = original[internal.resultNames];
  const promised = function (...args) {
    return new Promise((resolve, reject) => {
      const result = Reflect.apply(original, this, [...args, (error, ...values) => (error ? reject(error) : resolve(names && values.length > 1 ? Object.fromEntries(names.map((name, i) => [name, values[i]])) : values[0]))]);
      if (kindOf(result) === 'Promise') process.emitWarning('Calling promisify on a function that returns a Promise is likely a mistake.', 'DeprecationWarning', 'DEP0174');
    });
  };
  Object.setPrototypeOf(promised, Object.getPrototypeOf(original));
  Object.defineProperty(promised, promisify.custom, { value: promised, enumerable: false, writable: false, configurable: true });
  return Object.defineProperties(promised, Object.getOwnPropertyDescriptors(original));
};
promisify.custom = Symbol.for('nodejs.util.promisify.custom');
const sleep = require('timers/promises');
Object.defineProperty(setTimeout, promisify.custom, { get: () => sleep.setTimeout, enumerable: true, configurable: true });
Object.defineProperty(setImmediate, promisify.custom, { get: () => sleep.setImmediate, enumerable: true, configurable: true });
const callbackify = (original) => {
  check.function(original, 'original');
  const run = function (...args) {
    const last = args.pop();
    check.function(last, 'last argument');
    const callback = last.bind(this);
    Reflect.apply(original, this, args).then((value) => process.nextTick(callback, null, value), (error) => {
      if (!error) error = Object.assign(check.make(Error, 'ERR_FALSY_VALUE_REJECTION', 'Promise was rejected with falsy value'), { reason: error });
      process.nextTick(callback, error);
    });
  };
  const properties = Object.getOwnPropertyDescriptors(original);
  if (typeof properties.length?.value === 'number') properties.length.value++;
  if (typeof properties.name?.value === 'string') properties.name.value += 'Callbackified';
  return Object.defineProperties(run, properties);
};
const inherits = (Type, Parent) => {
  if (Type === undefined || Type === null) throw check.invalidType('ctor', 'Function', Type);
  if (Parent === undefined || Parent === null) throw check.invalidType('superCtor', 'Function', Parent);
  if (Parent.prototype === undefined) throw check.invalidType('superCtor.prototype', 'Object', Parent.prototype);
  Object.defineProperty(Type, 'super_', { value: Parent, writable: true, configurable: true });
  Object.setPrototypeOf(Type.prototype, Parent.prototype);
};
const warned = new Set();
const deprecate = (run, message, code, { modifyPrototype = true } = {}) => {
  if (code !== undefined) check.string(code, 'code');
  let done = false;
  const wrapper = function (...args) {
    if (!done && !process.noDeprecation) {
      done = true;
      if (code === undefined || !warned.has(code)) process.emitWarning(message, 'DeprecationWarning', code, wrapper);
      if (code !== undefined) warned.add(code);
    }
    return new.target ? Reflect.construct(run, args, new.target) : Reflect.apply(run, this, args);
  };
  if (modifyPrototype) {
    Object.setPrototypeOf(wrapper, run);
    if (run.prototype) wrapper.prototype = run.prototype;
    Object.defineProperty(wrapper, 'length', Object.getOwnPropertyDescriptor(run, 'length'));
  }
  return wrapper;
};
const debuglog = (section, made) => {
  let enabled, told = false;
  section = section.toUpperCase();
  const isOn = () => (enabled ??= (process.env.NODE_DEBUG ?? '').split(',').some((one) => new RegExp(`^${one.trim().replace(/[|\\{}()[\]^$+?.]/g, '\\$&').replaceAll('*', '.*')}$`, 'i').test(section)));
  const log = (...args) => {
    if (!isOn()) return;
    if (!told && typeof made === 'function') { told = true; made(log); }
    process.stderr.write(formatWith({ colors: colorful(process.stderr) }, ['%s %s: %s\n', section, String(process.pid), formatWith({ colors: colorful(process.stderr) }, args)]));
  };
  return Object.defineProperty(log, 'enabled', { get: isOn, configurable: true, enumerable: true });
};

const tag = (value) => Object.prototype.toString.call(value).slice(8, -1);
const typedName = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag).get;
const ofKind = (...kinds) => (value) => kinds.includes(kindOf(value));
const types = {
  isKeyObject: (value) => !!internal.keyObjects?.isKey(value), isCryptoKey: (value) => internal.keys.isWebKey(value),
  isDate: ofKind('Date'), isRegExp: ofKind('RegExp'), isMap: ofKind('Map'), isSet: ofKind('Set'), isPromise: ofKind('Promise'), isWeakMap: ofKind('WeakMap'), isWeakSet: ofKind('WeakSet'), isNativeError: ofKind('Error'), isDataView: ofKind('DataView'),
  isArrayBuffer: ofKind('ArrayBuffer'), isAnyArrayBuffer: ofKind('ArrayBuffer', 'SharedArrayBuffer'), isSharedArrayBuffer: ofKind('SharedArrayBuffer'), isTypedArray: ofKind('TypedArray'), isArrayBufferView: ArrayBuffer.isView,
  isAsyncFunction: (v) => typeof v === 'function' && kindOf(v) !== 'Proxy' && /^Async/.test(tag(v)), isGeneratorFunction: (v) => typeof v === 'function' && kindOf(v) !== 'Proxy' && /GeneratorFunction$/.test(tag(v)),
  isGeneratorObject: ofKind('Generator'), isMapIterator: ofKind('Map Iterator'), isSetIterator: ofKind('Set Iterator'), isModuleNamespaceObject: ofKind('Module'),
  isNumberObject: ofKind('Number'), isStringObject: ofKind('String'), isBooleanObject: ofKind('Boolean'), isSymbolObject: ofKind('Symbol'), isBigIntObject: ofKind('BigInt'),
  isBoxedPrimitive: ofKind('Number', 'String', 'Boolean', 'Symbol', 'BigInt'), isArgumentsObject: ofKind('Arguments'), isProxy: ofKind('Proxy'), isExternal: () => false, isEventTarget: (value) => value instanceof EventTarget,
};
for (const name of ['Uint8', 'Uint8Clamped', 'Uint16', 'Uint32', 'Int8', 'Int16', 'Int32', 'Float16', 'Float32', 'Float64', 'BigInt64', 'BigUint64']) types[`is${name}Array`] = (value) => kindOf(value) === 'TypedArray' && typedName.call(value) === `${name}Array`;
const parseEnv = (text) => {
  check.string(text, 'content');
  const out = { __proto__: null };
  for (const { name, value } of internal.parseEnvFile(text)) out[name] = value;
  return out;
};
const convertProcessSignalToExitCode = (name) => {
  const { SIGNALS } = internal;
  if (typeof name !== 'string' || !(name in SIGNALS)) throw check.invalidValue('signalCode', name, `must be one of: ${Object.keys(SIGNALS).map((one) => `'${one}'`).join(', ')}`);
  return 128 + SIGNALS[name];
};

// Where the callers are, the nearest first.
const getCallSites = (count = 8, options) => {
  if (count !== null && typeof count === 'object') { options = count; count = 8; }
  check.integer(count, 'frameCount', 1, 200);
  if (options !== undefined) { check.object(options, 'options'); if (options.sourceMap !== undefined) check.boolean(options.sourceMap, 'options.sourceMap'); }
  const limit = Error.stackTraceLimit;
  let stack;
  try { Error.stackTraceLimit = count + 1; stack = new Error().stack; } finally { Error.stackTraceLimit = limit; }
  return stack.split('\n').slice(1).map((line) => {
    const [, name = '', file = line, row = 0, column = 0] = /^(?:(.*?)@)?(.*?)(?::(\d+):(\d+))?$/.exec(line) ?? [];
    return { functionName: / code$/.test(name) ? '' : name, scriptId: '0', scriptName: file, lineNumber: +row, columnNumber: +column, column: +column };
  });
};

const { getSystemErrorName, getSystemErrorMessage, getSystemErrorMap } = require('bao:errno');
const _errnoException = (errno, syscall, original) => {
  const code = getSystemErrorName(errno), message = original ? `${syscall} ${code} ${original}` : `${syscall} ${code}`;
  const error = new Error(message);
  Error.captureStackTrace(error, _errnoException);
  return Object.assign(error, { errno, code, syscall });
};
const _exceptionWithHostPort = (errno, syscall, address, port, additional) => {
  const code = getSystemErrorName(errno), place = port && port > 0 ? ` ${address}:${port}` : address ? ` ${address}` : '';
  const error = Object.assign(new Error(`${syscall} ${code}${place}${additional ? ` - Local (${additional})` : ''}`), { errno, code, syscall, address });
  if (port) error.port = port;
  Error.captureStackTrace(error, _exceptionWithHostPort);
  return error;
};
const aborted = async (signal, resource) => {
  if (signal === undefined) throw check.invalidType('signal', 'AbortSignal', signal);
  check.signal(signal, 'signal');
  if (resource === null || (typeof resource !== 'object' && typeof resource !== 'function')) throw check.invalidType('resource', 'Object', resource);
  if (signal.aborted) return;
  await new Promise((resolve) => {
    // Nobody waits for it any more once `resource` is gone.
    const held = new WeakRef(resource);
    signal.addEventListener('abort', () => { if (held.deref()) resolve(); }, { once: true });
  });
};
module.exports = {
  _errnoException, _exceptionWithHostPort, getSystemErrorName, getSystemErrorMessage, getSystemErrorMap, parseEnv, convertProcessSignalToExitCode, getCallSites, inspect, format,
  formatWithOptions(options, ...args) { check.object(options, 'inspectOptions', { array: true }); return formatWith(options, args); },
  promisify, callbackify, inherits, deprecate, debuglog, debug: debuglog, types, styleText, aborted,
  _extend: deprecate((target, source) => (source !== null && typeof source === 'object' ? Object.assign(target, source) : target), 'The `util._extend` API is deprecated. Please use Object.assign() instead.', 'DEP0060'),
  isArray: deprecate(Array.isArray, 'The `util.isArray` API is deprecated. Please use `Array.isArray()` instead.', 'DEP0044'),
  isDeepStrictEqual: (a, b, skipPrototype) => isDeepEqual(a, b, skipPrototype ? 'bare' : 'strict'),
  isPartialDeepStrictEqual: (a, b) => isDeepEqual(a, b, 'partial'),
  stripVTControlCharacters(text) { check.string(text, 'str'); return withoutColors(text); },
  toUSVString: (text) => String(text).toWellFormed(), TextEncoder, TextDecoder,
  markPromiseAsHandled(promise) { if (!types.isPromise(promise)) throw check.invalidType('promise', 'Promise', promise); Promise.prototype.then.call(promise, undefined, () => {}); },
};
// What few programs use is loaded when they do.
for (const [from, names] of Object.entries({ 'bao:args': ['parseArgs'], 'bao:mime': ['MIMEType', 'MIMEParams'], 'bao:diff': ['diff'], 'bao:rates': ['debounce', 'throttle'] })) {
  for (const name of names) Object.defineProperty(module.exports, name, {
    get() { const value = require(from)[name]; Object.defineProperty(module.exports, name, { value, writable: true, enumerable: true, configurable: true }); return value; },
    set(value) { Object.defineProperty(module.exports, name, { value, writable: true, enumerable: true, configurable: true }); }, enumerable: true, configurable: true,
  });
}
