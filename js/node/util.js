// node:util
const { inspect: show, format, check } = globalThis.__bao_internal;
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
  if (typeof Type !== 'function' || typeof Parent?.prototype !== 'object') throw Object.assign(new TypeError('The "ctor" and "superCtor" arguments must be constructors'), { code: 'ERR_INVALID_ARG_TYPE' });
  Object.defineProperty(Type, 'super_', { value: Parent, writable: true, configurable: true });
  Object.setPrototypeOf(Type.prototype, Parent.prototype);
};
const warned = new Set();
const deprecate = (run, message, code) => {
  let done = false;
  const wrapper = function (...args) {
    if (!done && !(code && warned.has(code)) && !process.noDeprecation) process.emitWarning(`${code ? `[${code}] ` : ''}DeprecationWarning: ${message}`);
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
  isKeyObject: (value) => value !== null && typeof value === 'object' && value instanceof require('crypto').KeyObject,
  isCryptoKey: (value) => value instanceof CryptoKey,
  isDate: (v) => v instanceof Date, isRegExp: (v) => v instanceof RegExp, isMap: (v) => v instanceof Map, isSet: (v) => v instanceof Set, isPromise: (v) => v instanceof Promise,
  isWeakMap: (v) => v instanceof WeakMap, isWeakSet: (v) => v instanceof WeakSet, isNativeError: (v) => Error.isError?.(v) ?? v instanceof Error, isDataView: (v) => v instanceof DataView,
  isArrayBuffer: (v) => v instanceof ArrayBuffer, isAnyArrayBuffer: (v) => v instanceof ArrayBuffer || tag(v) === 'SharedArrayBuffer', isSharedArrayBuffer: (v) => tag(v) === 'SharedArrayBuffer',
  isTypedArray: (v) => ArrayBuffer.isView(v) && !(v instanceof DataView), isArrayBufferView: ArrayBuffer.isView,
  isAsyncFunction: (v) => typeof v === 'function' && /^Async/.test(tag(v)), isGeneratorFunction: (v) => typeof v === 'function' && /GeneratorFunction$/.test(tag(v)),
  isGeneratorObject: (v) => tag(v) === 'Generator', isMapIterator: (v) => tag(v) === 'Map Iterator', isSetIterator: (v) => tag(v) === 'Set Iterator', isModuleNamespaceObject: (v) => tag(v) === 'Module',
  isNumberObject: (v) => v instanceof Number, isStringObject: (v) => v instanceof String, isBooleanObject: (v) => v instanceof Boolean, isSymbolObject: (v) => v instanceof Symbol, isBigIntObject: (v) => v instanceof BigInt,
  isBoxedPrimitive: (v) => [Number, String, Boolean, Symbol, BigInt].some((Type) => v instanceof Type), isArgumentsObject: (v) => tag(v) === 'Arguments', isProxy: () => false, isExternal: () => false,
};
for (const name of ['Uint8', 'Uint8Clamped', 'Uint16', 'Uint32', 'Int8', 'Int16', 'Int32', 'Float16', 'Float32', 'Float64', 'BigInt64', 'BigUint64']) types[`is${name}Array`] = typed(`${name}Array`);

// Whether two values are the same all the way down; `loose` compares primitives with ==.
const isDeepEqual = (a, b, loose = false, seen = new Map()) => {
  if (Object.is(a, b) || (loose && (a == b || (a !== a && b !== b)))) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (!loose && Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (tag(a) !== tag(b) || Array.isArray(a) !== Array.isArray(b)) return false;
  if (seen.get(a) === b) return true;
  seen.set(a, b);
  const same = (x, y) => isDeepEqual(x, y, loose, seen);
  if (a instanceof Date && b instanceof Date) { if (!Object.is(+a, +b)) return false; }
  else if (a instanceof RegExp) { if (String(a) !== String(b) || a.lastIndex !== b.lastIndex) return false; }
  else if (a instanceof Error) { if (a.message !== b.message || a.name !== b.name || !same(a.cause, b.cause) || !same(a.errors, b.errors)) return false; }
  else if (types.isBoxedPrimitive(a)) { if (!Object.is(a.valueOf(), b.valueOf())) return false; }
  else if (a instanceof ArrayBuffer) return same(new Uint8Array(a), new Uint8Array(b));
  else if (a instanceof Set || a instanceof Map) {
    if (a.size !== b.size) return false;
    const rest = [...b];
    for (const item of a) {
      if (a instanceof Set ? b.has(item) : b.has(item[0]) && same(item[1], b.get(item[0]))) continue;
      const at = rest.findIndex((other) => !(a instanceof Set ? a.has(other) : a.has(other[0])) && same(item, other));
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

module.exports = {
  getCallSites, inspect, format, formatWithOptions: (options, ...args) => format(...args), promisify, callbackify, inherits, _extend: (target, source) => (source !== null && typeof source === 'object' ? Object.assign(target, source) : target), deprecate, debuglog, debug: debuglog, types, styleText,
  isDeepStrictEqual: (a, b) => isDeepEqual(a, b), stripVTControlCharacters: (text) => String(text).replace(/[\x1b\x9b][[\]()#;?]*(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]/g, ''),
  toUSVString: (text) => String(text).toWellFormed(), aborted: (signal) => new Promise((resolve) => (signal.aborted ? resolve() : signal.addEventListener('abort', () => resolve(), { once: true }))),
  TextEncoder, TextDecoder, isArray: Array.isArray,
};
Object.defineProperty(globalThis.__bao_internal, 'isDeepEqual', { value: isDeepEqual, configurable: true });
