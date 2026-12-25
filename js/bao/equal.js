// bao:equal, for node:util and node:assert: whether two values are the same all the way down.
// Modes: 'loose' compares primitive values with ==; 'strict' also looks at the classes; 'bare' is
// strict without the classes; for 'partial' the first may have more than the second.
const internal = globalThis.__bao_internal, { kindOf } = internal;
const isObject = (value) => typeof value === 'object' && value !== null;
const enumerable = Function.prototype.call.bind(Object.prototype.propertyIsEnumerable), tagged = Function.prototype.call.bind(Object.prototype.toString);
const typedName = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag).get;
const isError = (value) => kindOf(value) === 'Error' || value instanceof Error;
const BOXED = { Number: Number.prototype.valueOf, String: String.prototype.valueOf, Boolean: Boolean.prototype.valueOf, BigInt: BigInt.prototype.valueOf, Symbol: Symbol.prototype.valueOf };
const BUILT_IN = new Set([Array, ArrayBuffer, BigInt, Boolean, Buffer, DataView, Date, Error, Function, Map, Number, Object, Promise, RegExp, Set, String, Symbol, WeakMap, WeakSet,
  ...['Int8', 'Uint8', 'Uint8Clamped', 'Int16', 'Uint16', 'Int32', 'Uint32', 'Float16', 'Float32', 'Float64', 'BigInt64', 'BigUint64'].map((name) => globalThis[`${name}Array`])]);
const isBuffer = (kind) => kind === 'ArrayBuffer' || kind === 'SharedArrayBuffer', isView = (kind) => kind === 'TypedArray' || kind === 'DataView';
const OWN_KINDS = new Set(['Array', 'TypedArray', 'DataView', 'Set', 'Map', 'Date', 'RegExp', 'ArrayBuffer', 'SharedArrayBuffer']);
const bytesOf = (value) => (ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : new Uint8Array(value));

const comparer = (mode, inside) => {
  const loose = mode === 'loose', partial = mode === 'partial';
  const equal = (a, b) => {
    if (a === b) return a !== 0 || loose || Object.is(a, b);
    if (!isObject(a) || !isObject(b)) return (a !== a && b !== b) || (loose && !isObject(a) && !isObject(b) && a == b);
    return same(a, b);
  };
  const otherKeys = (value) => (internal.names(value) ?? Reflect.ownKeys(value).filter((key) => typeof key === 'symbol' || !/^\d+$/.test(key))).filter((key) => (!loose || typeof key !== 'symbol') && enumerable(value, key));
  const allKeys = (value) => (loose ? Object.keys(value) : [...Object.keys(value), ...Object.getOwnPropertySymbols(value).filter((key) => enumerable(value, key))]);
  const sizes = (a, b) => a === b || (partial && a > b);
  const sameBytes = (a, b, floats) => {
    if (floats && a.byteLength === b.byteLength) { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
    if (!sizes(a.byteLength, b.byteLength)) return false;
    const x = bytesOf(a), y = bytesOf(b);
    if (x.length === y.length) return Buffer.compare(x, y) === 0;
    let at = 0;
    for (const byte of y) { at = x.indexOf(byte, at) + 1; if (!at) return false; }
    return true;
  };
  const sameErrors = (a, b) => ['message', 'name', 'cause', 'errors'].every((key) => enumerable(b, key) || (partial && (b[key] === undefined || (key === 'message' && b[key] === ''))) || equal(a[key], b[key]))
    && (Object.hasOwn(a, 'cause') === Object.hasOwn(b, 'cause') || (partial && !Object.hasOwn(b, 'cause')));
  const same = (a, b) => {
    if (mode === 'strict') {
      if (BUILT_IN.has(a.constructor) || (a.constructor !== undefined && !Object.hasOwn(a, 'constructor'))) { if (a.constructor !== b.constructor) return false; } else if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
    }
    if (Array.isArray(a)) {
      if (!Array.isArray(b) || !sizes(a.length, b.length) || a[Symbol.toStringTag] !== b[Symbol.toStringTag]) return false;
      const keys = otherKeys(b);
      return (partial || keys.length === otherKeys(a).length) && content(a, b, keys, sameItems);
    }
    const kind = kindOf(a), other = kindOf(b), tag = a[Symbol.toStringTag], otherTag = b[Symbol.toStringTag];
    if (isView(kind)) {
      if (!isView(other) || (kind === 'TypedArray' ? typedName.call(a) !== typedName.call(b) : other !== kind) || !sameBytes(a, b, loose && /^Float/.test(typedName.call(a)))) return false;
      const keys = otherKeys(b);
      return (partial || keys.length === otherKeys(a).length) && content(a, b, keys);
    }
    if (tag !== undefined && otherTag !== undefined ? tag !== otherTag : tagged(a) !== tagged(b)) return false;
    let items;
    if (kind === 'Set' || kind === 'Map') { if (other !== kind || !sizes(a.size, b.size)) return false; items = kind === 'Set' ? sameSets : sameMaps; } else if (kind === 'Date') { if (other !== kind || !Object.is(Date.prototype.getTime.call(a), Date.prototype.getTime.call(b))) return false; } else if (kind === 'RegExp') { if (other !== kind || a.source !== b.source || a.flags !== b.flags || a.lastIndex !== b.lastIndex) return false; } else if (isBuffer(kind)) { if (!isBuffer(other) || !sameBytes(a, b)) return false; } else if (OWN_KINDS.has(other)) return false;
    else if (isError(a)) { if (!isError(b) || !sameErrors(a, b)) return false; } else if (kind in BOXED) { if (other !== kind || !Object.is(BOXED[kind].call(a), BOXED[kind].call(b))) return false; } else if (internal.isURL(a)) { if (!internal.isURL(b) || a.href !== b.href) return false; } else if (internal.keyObjects?.isKey(a)) { if (!internal.keyObjects.isKey(b) || !internal.keyObjects.same(a, b)) return false; } else if (internal.keys.isWebKey(a)) {
      if (!internal.keys.isWebKey(b) || a.type !== b.type || a.extractable !== b.extractable || !equal(a.algorithm, b.algorithm) || !equal(a.usages, b.usages)) return false;
      const { KeyObject } = require('crypto');
      if (!KeyObject.from(a).equals(KeyObject.from(b))) return false;
    } else if (other in BOXED || isError(b) || kind === 'WeakMap' || kind === 'WeakSet' || kind === 'Promise') return false;
    const keys = allKeys(b);
    return (partial || keys.length === allKeys(a).length) && content(a, b, keys, items);
  };
  // One that is inside itself is the same if the other is too, at the same place.
  const content = (a, b, keys, items) => {
    if (!inside) return sameKeys(a, b, keys) && (!items || items(a, b));
    if (inside.has(a) || inside.has(b)) return inside.has(a) && inside.has(b);
    inside.add(a).add(b);
    try { return sameKeys(a, b, keys) && (!items || items(a, b)); } finally { inside.delete(a); inside.delete(b); }
  };
  const sameKeys = (a, b, keys) => keys.every((key) => enumerable(a, key) && equal(a[key], b[key]));
  const sameItems = (a, b) => {
    if (partial) { // the same order, with others in between
      const mine = Object.keys(a).filter((key) => /^\d+$/.test(key)), wanted = Object.keys(b).filter((key) => /^\d+$/.test(key));
      let at = 0;
      for (const key of wanted) { while (at < mine.length && !equal(a[mine[at]], b[key])) at++; if (at++ >= mine.length) return false; }
      return true;
    }
    for (let i = 0; i < a.length; i++) if (loose ? !equal(a[i], b[i]) || (i in a) !== (i in b) && a[i] !== null && b[i] !== null : !equal(a[i], b[i]) || (a[i] === undefined && Object.hasOwn(a, i) !== Object.hasOwn(b, i))) return false;
    return true;
  };
  // Each of `wanted` has its own among `given`.
  const pairUp = (given, wanted, matches) => {
    const left = [...given];
    return wanted.every((one) => {
      const at = left.findIndex((other) => matches(other, one));
      if (at >= 0) left.splice(at, 1);
      return at >= 0;
    });
  };
  const sameSets = (a, b) => {
    const wanted = [...b].filter((one) => !a.has(one));
    if (!wanted.length) return true;
    if (!loose && wanted.some((one) => !isObject(one))) return false;
    return pairUp([...a].filter((one) => !b.has(one)), wanted, equal);
  };
  const sameMaps = (a, b) => {
    const wanted = [];
    for (const [key, value] of b) {
      if (a.has(key) && equal(a.get(key), value)) continue;
      if (!isObject(key) && !loose) return false;
      wanted.push([key, value]);
    }
    return !wanted.length || pairUp([...a].filter(([key, value]) => !b.has(key) || !equal(value, b.get(key))), wanted, ([key, value], [wantedKey, wantedValue]) => equal(key, wantedKey) && equal(value, wantedValue));
  };
  return equal;
};
// Looking for objects inside themselves takes time, and few are.
const plain = Object.fromEntries(['loose', 'strict', 'bare', 'partial'].map((mode) => [mode, comparer(mode)]));
let careful = false; // after the first one was found
module.exports = (a, b, mode = 'strict') => {
  if (!careful) try { return plain[mode](a, b); } catch { careful = true; }
  return comparer(mode, new Set())(a, b);
};
