// node:util
const { inspect: show, format, check, isA } = globalThis.__bao_internal;
const custom = Symbol.for('nodejs.util.inspect.custom');
const inspect = (value, options, ...old) => {
  if (typeof options === 'boolean') options = { depth: old[0] }; // showHidden, depth, colors
  const depth = options?.depth === null ? Infinity : options?.depth ?? 2;
  return show(value, { ...options, depth, breakLength: options?.breakLength ?? 80 });
};
inspect.custom = custom;
inspect.defaultOptions = { depth: 2, colors: false };
inspect.colors = Object.fromEntries(Object.entries({
  reset: [0, 0], bold: [1, 22], dim: [2, 22], italic: [3, 23], underline: [4, 24], blink: [5, 25], inverse: [7, 27], hidden: [8, 28], strikethrough: [9, 29],
  black: [30, 39], red: [31, 39], green: [32, 39], yellow: [33, 39], blue: [34, 39], magenta: [35, 39], cyan: [36, 39], white: [37, 39], gray: [90, 39], grey: [90, 39],
  redBright: [91, 39], greenBright: [92, 39], yellowBright: [93, 39], blueBright: [94, 39], magentaBright: [95, 39], cyanBright: [96, 39], whiteBright: [97, 39],
  bgBlack: [40, 49], bgRed: [41, 49], bgGreen: [42, 49], bgYellow: [43, 49], bgBlue: [44, 49], bgMagenta: [45, 49], bgCyan: [46, 49], bgWhite: [47, 49],
}));
inspect.styles = { special: 'cyan', number: 'yellow', string: 'green', name: undefined };
const colorful = (stream) => {
  const { FORCE_COLOR, NO_COLOR, NODE_DISABLE_COLORS } = process.env;
  if (FORCE_COLOR !== undefined) return FORCE_COLOR !== '0' && FORCE_COLOR !== 'false';
  return !!stream?.isTTY && !NO_COLOR && !NODE_DISABLE_COLORS;
};
const styleText = (names, text, { validateStream = true, stream = process.stdout } = {}) => {
  const plain = validateStream && !colorful(stream);
  for (const name of [names].flat().toReversed()) {
    if (name === 'none') continue;
    const hex = /^#(?:([\da-f])([\da-f])([\da-f])|([\da-f]{2})([\da-f]{2})([\da-f]{2}))$/i.exec(name)?.slice(1).filter(Boolean);
    if (hex) { if (!plain) text = `\x1b[38;2;${hex.map((part) => parseInt(part.length === 1 ? part + part : part, 16)).join(';')}m${text}\x1b[39m`; continue; }
    const style = Object.hasOwn(inspect.colors, name) ? inspect.colors[name] : undefined;
    if (!style) throw Object.assign(new TypeError(`The argument 'format' must be one of the known styles. Received '${name}'`), { code: 'ERR_INVALID_ARG_VALUE' });
    if (!plain) text = `\x1b[${style[0]}m${text}\x1b[${style[1]}m`;
  }
  return text;
};

const promisify = (run) => {
  if (typeof run !== 'function') throw Object.assign(new TypeError('The "original" argument must be of type function.'), { code: 'ERR_INVALID_ARG_TYPE' });
  if (run[promisify.custom]) return run[promisify.custom];
  const promised = function (...args) {
    return new Promise((resolve, reject) => run.call(this, ...args, (error, ...values) => (error ? reject(error) : resolve(values[0]))));
  };
  return Object.defineProperties(Object.setPrototypeOf(promised, Object.getPrototypeOf(run)), Object.getOwnPropertyDescriptors(run));
};
promisify.custom = Symbol.for('nodejs.util.promisify.custom');
const sleep = require('timers/promises');
Object.defineProperty(setTimeout, promisify.custom, { value: sleep.setTimeout, configurable: true });
Object.defineProperty(setImmediate, promisify.custom, { value: sleep.setImmediate, configurable: true });
const callbackify = (run) => function (...args) {
  const callback = args.pop();
  run.apply(this, args).then((value) => process.nextTick(callback, null, value), (error) => process.nextTick(callback, error ?? new Error('Promise was rejected with a falsy value')));
};
const inherits = (Type, Parent) => {
  check.function(Type, 'ctor');
  check.function(Parent, 'superCtor');
  if (Parent.prototype === undefined) throw check.invalidType('superCtor.prototype', 'Object', Parent.prototype);
  Object.defineProperty(Type, 'super_', { value: Parent, writable: true, configurable: true });
  Object.setPrototypeOf(Type.prototype, Parent.prototype);
};
const warned = new Set();
const deprecate = (run, message, code) => {
  let done = false;
  const wrapper = function (...args) {
    if (!done && !(code && warned.has(code)) && !process.noDeprecation) process.emitWarning(message, 'DeprecationWarning', code);
    done = true;
    warned.add(code);
    return new.target ? Reflect.construct(run, args, new.target) : run.apply(this, args);
  };
  Object.setPrototypeOf(wrapper, run);
  if (run.prototype) wrapper.prototype = run.prototype;
  return wrapper;
};
const debuglog = (section) => {
  const enabled = new RegExp(`(^|,)(${section}|\\*)(,|$)`, 'i').test(process.env.NODE_DEBUG ?? '');
  return Object.assign((...args) => { if (enabled) process.stderr.write(`${section.toUpperCase()} ${process.pid}: ${format(...args)}\n`); }, { enabled });
};

const tag = (value) => Object.prototype.toString.call(value).slice(8, -1);
const typed = (name) => (value) => ArrayBuffer.isView(value) && !(value instanceof DataView) && value[Symbol.toStringTag] === name;
const types = {
  isKeyObject: (value) => !!globalThis.__bao_internal.keyObjects?.isKey(value),
  isCryptoKey: (value) => globalThis.__bao_internal.keys.isWebKey(value),
  isDate: (v) => isA(v, Date), isRegExp: (v) => isA(v, RegExp), isMap: (v) => isA(v, Map), isSet: (v) => isA(v, Set), isPromise: (v) => isA(v, Promise),
  isWeakMap: (v) => isA(v, WeakMap), isWeakSet: (v) => isA(v, WeakSet), isNativeError: (v) => Error.isError?.(v) ?? v instanceof Error, isDataView: (v) => v instanceof DataView,
  isArrayBuffer: (v) => isA(v, ArrayBuffer), isAnyArrayBuffer: (v) => isA(v, ArrayBuffer) || tag(v) === 'SharedArrayBuffer', isSharedArrayBuffer: (v) => tag(v) === 'SharedArrayBuffer',
  isTypedArray: (v) => ArrayBuffer.isView(v) && !(v instanceof DataView), isArrayBufferView: ArrayBuffer.isView,
  isAsyncFunction: (v) => typeof v === 'function' && /^Async/.test(tag(v)), isGeneratorFunction: (v) => typeof v === 'function' && /GeneratorFunction$/.test(tag(v)),
  isGeneratorObject: (v) => tag(v) === 'Generator', isMapIterator: (v) => tag(v) === 'Map Iterator', isSetIterator: (v) => tag(v) === 'Set Iterator', isModuleNamespaceObject: (v) => tag(v) === 'Module',
  isNumberObject: (v) => isA(v, Number), isStringObject: (v) => isA(v, String), isBooleanObject: (v) => isA(v, Boolean), isSymbolObject: (v) => isA(v, Symbol), isBigIntObject: (v) => isA(v, BigInt),
  isBoxedPrimitive: (v) => [Number, String, Boolean, Symbol, BigInt].some((Type) => isA(v, Type)), isArgumentsObject: (v) => tag(v) === 'Arguments', isProxy: () => false, isExternal: () => false,
};
for (const name of ['Uint8', 'Uint8Clamped', 'Uint16', 'Uint32', 'Int8', 'Int16', 'Int32', 'Float16', 'Float32', 'Float64', 'BigInt64', 'BigUint64']) types[`is${name}Array`] = typed(`${name}Array`);

// Whether two values are the same all the way down; `loose` compares primitives with ==.
const isDeepEqual = (a, b, loose = false, seen = new Map()) => {
  if (Object.is(a, b) || (loose && (a == b || (a !== a && b !== b)))) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (!loose && Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (tag(a) !== tag(b) || Array.isArray(a) !== Array.isArray(b)) return false;
  if (types.isKeyObject(a) && !(types.isKeyObject(b) && globalThis.__bao_internal.keyObjects.same(a, b))) return false;
  if (seen.get(a) === b) return true;
  seen.set(a, b);
  const same = (x, y) => isDeepEqual(x, y, loose, seen);
  if (isA(a, Date) && b instanceof Date) { if (!Object.is(+a, +b)) return false; }
  else if (isA(a, RegExp)) { if (String(a) !== String(b) || a.lastIndex !== b.lastIndex) return false; }
  else if (a instanceof Error) { if (a.message !== b.message || a.name !== b.name || !same(a.cause, b.cause) || !same(a.errors, b.errors)) return false; }
  else if (types.isBoxedPrimitive(a)) { try { if (!Object.is(a.valueOf(), b.valueOf())) return false; } catch { return false; } } // one that only has the prototype
  else if (isA(a, ArrayBuffer)) return same(new Uint8Array(a), new Uint8Array(b));
  else if (isA(a, Set) || isA(a, Map)) {
    if (a.size !== b.size) return false;
    const rest = [...b];
    for (const item of a) {
      if (isA(a, Set) ? b.has(item) : b.has(item[0]) && same(item[1], b.get(item[0]))) continue;
      const at = rest.findIndex((other) => !(isA(a, Set) ? a.has(other) : a.has(other[0])) && same(item, other));
      if (at < 0) return false;
      rest.splice(at, 1);
    }
  } else if (a instanceof WeakMap || a instanceof WeakSet || a instanceof Promise) return false;
  if ((Array.isArray(a) || types.isTypedArray(a)) && a.length !== b.length) return false;
  if (types.isTypedArray(a) && a.length > 64) { // listing the names of all is slow; only a small one is looked at for more properties
    for (let i = 0; i < a.length; i++) if (!(Object.is(a[i], b[i]) || (loose && a[i] === b[i]))) return false;
    if (a.length > 65536) return true;
  }
  const keys = (v) => [...Object.keys(v), ...(loose ? [] : Object.getOwnPropertySymbols(v).filter((key) => Object.prototype.propertyIsEnumerable.call(v, key)))];
  const mine = keys(a);
  return mine.length === keys(b).length && mine.every((key) => Object.prototype.propertyIsEnumerable.call(b, key) && same(a[key], b[key]));
};

// Whether `a` has all that `b` has; arrays and sets may have more in between.
const isPartialDeepEqual = (a, b, seen = new Map()) => {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || tag(a) !== tag(b) || Array.isArray(a) !== Array.isArray(b)) return false;
  if (seen.get(a) === b) return true;
  seen.set(a, b);
  const same = (x, y) => isPartialDeepEqual(x, y, seen);
  if (isA(a, Map)) { for (const [key, value] of b) if (!(a.has(key) ? same(a.get(key), value) : [...a].some(([k, v]) => isDeepEqual(k, key) && same(v, value)))) return false; } else if (isA(a, Set)) {
    const left = [...a];
    for (const item of b) { const at = left.findIndex((one) => same(one, item)); if (at < 0) return false; left.splice(at, 1); }
  } else if (Array.isArray(a) || types.isTypedArray(a) || types.isAnyArrayBuffer(a) || a instanceof DataView) { // the same order
    if (types.isAnyArrayBuffer(a)) return same(new Uint8Array(a), new Uint8Array(b));
    if (a instanceof DataView) return same(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
    let at = 0;
    for (let i = 0; i < b.length; i++) { while (at < a.length && !same(a[at], b[i])) at++; if (at++ >= a.length) return false; }
    return Object.keys(b).slice(b.length).every((key) => Object.hasOwn(a, key) && same(a[key], b[key]));
  } else if (isA(a, Date) || isA(a, RegExp) || types.isBoxedPrimitive(a) || a instanceof WeakMap || a instanceof WeakSet || a instanceof Promise) { if (!isDeepEqual(a, b)) return false; } else if (a instanceof Error && (a.message !== b.message || a.name !== b.name)) return false;
  for (const key of [...Object.keys(b), ...Object.getOwnPropertySymbols(b).filter((one) => Object.prototype.propertyIsEnumerable.call(b, one))]) if (!(key in a) || !same(a[key], b[key])) return false;
  return true;
};
const parseEnv = (text) => {
  check.string(text, 'content');
  const out = { __proto__: null };
  for (const { name, value } of globalThis.__bao_internal.parseEnvFile(text)) out[name] = value;
  return out;
};
const convertProcessSignalToExitCode = (name) => {
  const { SIGNALS } = globalThis.__bao_internal;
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
module.exports = {
  getSystemErrorName, getSystemErrorMessage, getSystemErrorMap,
  isPartialDeepStrictEqual: (a, b) => isPartialDeepEqual(a, b), parseEnv, convertProcessSignalToExitCode, getCallSites, inspect, format, formatWithOptions: (options, ...args) => format(...args), promisify, callbackify, inherits, _extend: (target, source) => (source !== null && typeof source === 'object' ? Object.assign(target, source) : target), deprecate, debuglog, debug: debuglog, types, styleText,
  isDeepStrictEqual: (a, b) => isDeepEqual(a, b), stripVTControlCharacters: (text) => String(text).replace(/[\x1b\x9b][[\]()#;?]*(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]/g, ''),
  toUSVString: (text) => String(text).toWellFormed(), aborted: (signal) => new Promise((resolve) => (signal.aborted ? resolve() : signal.addEventListener('abort', () => resolve(), { once: true }))),
  TextEncoder, TextDecoder, isArray: Array.isArray,
};
globalThis.__bao_internal.isPartialDeepEqual = isPartialDeepEqual;
Object.defineProperty(globalThis.__bao_internal, 'isDeepEqual', { value: isDeepEqual, configurable: true });
