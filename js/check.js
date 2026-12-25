// Checks of arguments for the node: modules, with the errors, codes and texts of Node.
const checks = (() => {
  const make = (Kind, code, message) => {
    const error = new Kind(message);
    Object.defineProperty(error, 'code', { __proto__: null, value: code, writable: true, enumerable: true, configurable: true });
    Object.defineProperty(error, 'toString', { __proto__: null, value() { return `${this.name} [${code}]: ${this.message}`; }, writable: true, enumerable: false, configurable: true });
    return error;
  };
  const show = (value, depth = 0) => internal.inspect?.(value, { depth, colors: false }) ?? String(value);
  const received = (value) => {
    if (value === null || value === undefined) return ` Received ${value}`;
    if (typeof value === 'function') return ` Received function ${value.name}`;
    if (typeof value === 'object') return value.constructor?.name ? ` Received an instance of ${value.constructor.name}` : ` Received ${show(value, -1)}`;
    let text = show(value);
    if (text.length > 28) text = `${text.slice(0, 25)}...`;
    return ` Received type ${typeof value} (${text})`;
  };
  const PLAIN = new Set(['string', 'function', 'number', 'object', 'Function', 'Object', 'boolean', 'bigint', 'symbol']);
  const list = (all, word = 'or') => (all.length > 2 ? `${all.slice(0, -1).join(', ')}, ${word} ${all.at(-1)}` : all.join(` ${word} `));
  const invalidType = (name, expected, value) => {
    const all = [expected].flat(), types = [], classes = [], other = [];
    for (const one of all) if (PLAIN.has(one)) types.push(one.toLowerCase()); else if (/^([A-Z][a-z\d]*)+$/.test(one)) classes.push(one); else other.push(one);
    // An object is also an instance of something
    if (classes.length && types.includes('object')) { types.splice(types.indexOf('object'), 1); classes.push('Object'); }
    let text = `The ${name.endsWith(' argument') ? name : `"${name}" ${name.includes('.') ? 'property' : 'argument'}`} must be `;
    if (types.length) { text += `${types.length > 1 ? 'one of type' : 'of type'} ${list(types)}`; if (classes.length || other.length) text += ' or '; }
    if (classes.length) { text += `an instance of ${list(classes)}`; if (other.length) text += ' or '; }
    if (other.length) text += other.length > 1 ? `one of ${list(other)}` : `${other[0].toLowerCase() !== other[0] ? 'an ' : ''}${other[0]}`;
    return make(TypeError, 'ERR_INVALID_ARG_TYPE', `${text}.${received(value)}`);
  };
  const invalidValue = (name, value, reason = 'is invalid') => {
    let text = show(value);
    if (text.length > 128) text = `${text.slice(0, 128)}...`;
    return make(TypeError, 'ERR_INVALID_ARG_VALUE', `The ${name.includes('.') ? 'property' : 'argument'} '${name}' ${reason}. Received ${text}`);
  };
  const separated = (text) => { let out = '', i = text.length; const start = text[0] === '-' ? 1 : 0; for (; i >= start + 4; i -= 3) out = `_${text.slice(i - 3, i)}${out}`; return `${text.slice(0, i)}${out}`; };
  const outOfRange = (name, range, value) => {
    let text;
    if (Number.isInteger(value) && Math.abs(value) > 2 ** 32) text = separated(String(value));
    else if (typeof value === 'bigint') { text = String(value); if (value > 2n ** 32n || value < -(2n ** 32n)) text = separated(text); text += 'n'; } else text = show(value);
    return make(RangeError, 'ERR_OUT_OF_RANGE', `The value of "${name}" is out of range. It must be ${range}. Received ${text}`);
  };
  const type = (kind) => (value, name) => { if (typeof value !== kind) throw invalidType(name, kind, value); return value; };
  const number = (value, name, min, max) => {
    if (typeof value !== 'number') throw invalidType(name, 'number', value);
    if ((min !== undefined && value < min) || (max !== undefined && value > max) || ((min !== undefined || max !== undefined) && Number.isNaN(value))) {
      throw outOfRange(name, `${min !== undefined ? `>= ${min}` : ''}${min !== undefined && max !== undefined ? ' && ' : ''}${max !== undefined ? `<= ${max}` : ''}`, value);
    }
    return value;
  };
  const integer = (value, name, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER) => {
    if (typeof value !== 'number') throw invalidType(name, 'number', value);
    if (!Number.isInteger(value)) throw outOfRange(name, 'an integer', value);
    if (value < min || value > max) throw outOfRange(name, `>= ${min} && <= ${max}`, value);
    return value;
  };
  return {
    make, received, invalidType, invalidValue, outOfRange, number, integer,
    string: type('string'), boolean: type('boolean'), function: type('function'),
    int32: (value, name, min = -2147483648, max = 2147483647) => integer(value, name, min, max),
    uint32: (value, name, positive) => integer(value, name, positive ? 1 : 0, 4294967295),
    object(value, name, { nullable, array, functions } = {}) {
      if ((value === null && !nullable) || (!array && Array.isArray(value)) || (typeof value !== 'object' && !(functions && typeof value === 'function'))) throw invalidType(name, 'Object', value);
      return value;
    },
    oneOf(value, name, allowed) {
      if (!allowed.includes(value)) throw invalidValue(name, value, `must be one of: ${allowed.map((one) => (typeof one === 'string' ? `'${one}'` : String(one))).join(', ')}`);
      return value;
    },
    signal(value, name) { if (value !== undefined && (value === null || typeof value !== 'object' || !('aborted' in value))) throw invalidType(name, 'AbortSignal', value); return value; },
    array(value, name, min = 0) {
      if (!Array.isArray(value)) throw invalidType(name, 'Array', value);
      if (value.length < min) throw invalidValue(name, value, `must be longer than ${min}`);
      return value;
    },
    view(value, name, expected = ['Buffer', 'TypedArray', 'DataView']) { if (!ArrayBuffer.isView(value)) throw invalidType(name, expected, value); return value; },
    port(value, name = 'Port', zero = true) {
      if ((typeof value !== 'number' && typeof value !== 'string') || (typeof value === 'string' && !value.trim()) || +value !== +value >>> 0 || +value > 65535 || (+value === 0 && !zero)) {
        throw make(RangeError, 'ERR_SOCKET_BAD_PORT', `${name} should be ${zero ? '>=' : '>'} 0 and < 65536.${received(value)}.`);
      }
      return +value | 0;
    },
    missing: (...names) => make(TypeError, 'ERR_MISSING_ARGS', `The ${list(names.map((name) => (Array.isArray(name) ? list(name.map((one) => `"${one}"`)) : `"${name}"`)), 'and')} argument${names.length > 1 ? 's' : ''} must be specified`),
  };
})();
internal.check = checks;
// `value instanceof Class` for the language's classes, also those of another context, once
// node:vm has made one.
const isA = (() => {
  const getter = (Class, name) => Object.getOwnPropertyDescriptor(Class.prototype, name).get, KEY = {};
  // What only the real ones allow, where the tag could be a program's own.
  const PROBES = new Map([
    [Map, getter(Map, 'size')], [Set, getter(Set, 'size')], [ArrayBuffer, getter(ArrayBuffer, 'byteLength')], [Promise, null],
    [WeakMap, WeakMap.prototype.has], [WeakSet, WeakSet.prototype.has], [Symbol, Symbol.prototype.valueOf], [BigInt, BigInt.prototype.valueOf],
  ]);
  return (value, Class) => {
    if (value instanceof Class) return true;
    if (!internal.contexts || value === null || typeof value !== 'object' || Object.prototype.toString.call(value) !== `[object ${Class.name}]`) return false;
    const probe = PROBES.get(Class);
    if (probe === undefined) return value[Symbol.toStringTag] === undefined;
    if (probe === null) return typeof value.then === 'function';
    try { Reflect.apply(probe, value, [KEY]); return true; } catch { return false; }
  };
})();
internal.isA = isA;
// The class, which older programs call without `new`, also as `Class.call(this)` in constructors of their
// own. A class cannot set up an object that is there already. But what it extends in the end is a function
// (EventEmitter, Duplex): for this one call another stands there, which runs it on the object and returns
// that, and then the classes give it their fields.
const plainClasses = new WeakMap(); // a Proxy has no source
const sourceOf = (value) => Function.prototype.toString.call(plainClasses.get(value) ?? value);
const callableClass = (Class) => {
  const both = new Proxy(Class, {
    apply(target, self, args) {
      if (!(self instanceof target)) return new target(...args);
      let last = target, root;
      while ((root = Object.getPrototypeOf(last)) !== Function.prototype && /^class\b/.test(sourceOf(root))) last = root;
      if (root === Function.prototype) throw new TypeError(`Class constructor ${target.name} cannot be invoked without 'new': extend it with \`class\``);
      const restore = () => Object.setPrototypeOf(last, root);
      Object.setPrototypeOf(last, function (...given) {
        restore();
        Reflect.apply(root, self, given);
        return self;
      });
      try { new target(...args); } finally { restore(); }
    },
  });
  plainClasses.set(both, Class);
  Object.defineProperty(Class.prototype, 'constructor', { value: both, writable: true, configurable: true });
  return both;
};
internal.callable = callableClass;
