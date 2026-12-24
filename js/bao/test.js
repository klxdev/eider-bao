// bao:test, in the style of Jest: what test files import (or find as globals). js/bao/testfile.js
// loads the files and runs what they declare here.
const util = require('util');
const { requireFrom, requireCache, actuals, loadActual } = globalThis.__bao_internal;
const real = { setTimeout, clearTimeout, setInterval, clearInterval, setImmediate, clearImmediate, Date, now: performance.now.bind(performance) };

// ---- Declaring

const makeBlock = (name, parent, options = {}) => ({ name, parent, children: [], hooks: { beforeAll: [], beforeEach: [], afterEach: [], afterAll: [] }, ...options });
const root = makeBlock('', null);
let current = root;
const state = { root, only: false, test: null, asserted: 0, defaultTimeout: 5000, snapshots: null };
const optionsOf = (value) => (typeof value === 'number' ? { timeout: value } : value ?? {});
// printf as in Jest: %s %d %i %f %j %o %p %# %%, and $name for a table of objects.
const titled = (title, args, index) => {
  let used = 0;
  const [first] = args;
  let out = String(title).replace(/%([sdifjop#%])/g, (all, kind) => {
    if (kind === '%') return '%';
    if (kind === '#') return String(index);
    if (used >= args.length) return all;
    const value = args[used++];
    if (kind === 's') return typeof value === 'object' && value !== null ? util.inspect(value) : String(value);
    if (kind === 'i') return String(Math.trunc(Number(value)));
    if (kind === 'd' || kind === 'f') return String(Number(value));
    return kind === 'j' ? JSON.stringify(value) : format(value).replace(/\n\s*/g, ' ');
  });
  if (first !== null && typeof first === 'object' && !Array.isArray(first)) out = out.replace(/\$([\w$]+(?:\.[\w$]+)*)/g, (all, path) => { const value = path.split('.').reduce((at, key) => at?.[key], first); return value === undefined ? all : typeof value === 'string' ? value : format(value).replace(/\n\s*/g, ' '); });
  return out;
};
const rowsOf = (table, values) => {
  if (!table.raw) return [...table].map((row) => (Array.isArray(row) ? row : [row]));
  // each`a | b ...`: the first line has the names.
  const names = table.raw[0].split('\n').map((line) => line.trim()).filter(Boolean)[0].split('|').map((name) => name.trim()), rows = [];
  for (let i = 0; i < values.length; i += names.length) rows.push([Object.fromEntries(names.map((name, n) => [name, values[i + n]]))]);
  return rows;
};
const declare = (block, base) => {
  const add = (name, body, options) => {
    if (typeof body !== 'function' && typeof options === 'function') [body, options] = [options, body];
    if (typeof name === 'function') name = name.name;
    options = { ...base, ...optionsOf(options) };
    if (options.only) state.only = true;
    if (block) {
      const made = makeBlock(String(name), current, options), before = current;
      current.children.push(made);
      current = made;
      try {
        const result = body?.();
        if (typeof result?.then === 'function') throw new TypeError(`describe("${name}"): the function must not be async`);
      } finally { current = before; }
      return;
    }
    if (state.test) throw new Error(`test("${name}") is inside another test`);
    if (typeof body !== 'function' && !options.todo) throw new TypeError(`test("${name}") needs a function`);
    current.children.push({ test: true, name: String(name), body, parent: current, ...options });
  };
  const variant = (more) => declare(block, { ...base, ...more });
  const lazily = { only: { only: true }, skip: { skip: true }, todo: { todo: true }, concurrent: { concurrent: true }, serial: { concurrent: false }, failing: { failing: true } };
  for (const [name, more] of Object.entries(lazily)) Object.defineProperty(add, name, { get: () => variant(more), configurable: true });
  Object.assign(add, {
    if: (condition) => variant(condition ? {} : { skip: true }), skipIf: (condition) => variant(condition ? { skip: true } : {}), runIf: (condition) => variant(condition ? {} : { skip: true }),
    todoIf: (condition) => variant(condition ? { todo: true } : {}),
    each: (table, ...values) => (name, body, options) => rowsOf(table, values).forEach((row, i) => {
      const run = block || body.length <= row.length ? () => body(...row) : (done) => body(...row, done);
      add(titled(name, row, i), run, options);
    }),
  });
  return add;
};
const describe = declare(true, {}), test = declare(false, {});
const hook = (kind) => (body, options) => { if (state.test) { if (kind === 'afterEach' || kind === 'afterAll') return void state.test.finished.push(body); throw new Error(`${kind} is inside a test`); } current.hooks[kind].push({ body, ...optionsOf(options) }); };
const onTestFinished = (body) => { if (!state.test) throw new Error('onTestFinished must be called in a test'); state.test.finished.unshift(body); };

// ---- Comparing

const ASYMMETRIC = Symbol('bao.asymmetric');
const isObject = (value) => value !== null && typeof value === 'object';
const tagOf = (value) => Object.prototype.toString.call(value);
const ownKeys = (value) => [...Object.keys(value), ...Object.getOwnPropertySymbols(value).filter((key) => Object.prototype.propertyIsEnumerable.call(value, key))];
// strict: undefined properties, holes and types count. subset: b may lack what a has.
const equals = (a, b, { strict = false, subset = false } = {}, seen = []) => {
  if (b?.[ASYMMETRIC]) return b.asymmetricMatch(a);
  if (a?.[ASYMMETRIC]) return a.asymmetricMatch(b);
  if (typeof b?.asymmetricMatch === 'function') return b.asymmetricMatch(a);
  for (const same of testers) { const answer = same.call({ equals }, a, b, testers); if (answer !== undefined) return answer; }
  if (Object.is(a, b)) return true;
  if (!isObject(a) || !isObject(b)) return typeof a === 'function' && typeof b === 'function' ? a === b : false;
  const tag = tagOf(a);
  if (tag !== tagOf(b)) return false;
  if (strict && a.constructor !== b.constructor) return false;
  if (seen.some(([x, y]) => x === a && y === b)) return true;
  seen = [...seen, [a, b]];
  const next = (x, y) => equals(x, y, { strict, subset }, seen);
  if (a instanceof Error && b instanceof Error) return a.name === b.name && a.message === b.message && (!('cause' in b) || next(a.cause, b.cause)) && (!strict || next({ ...a }, { ...b }));
  if (tag === '[object Date]') return Object.is(a.getTime(), b.getTime());
  if (tag === '[object RegExp]') return String(a) === String(b);
  if (['[object Number]', '[object String]', '[object Boolean]', '[object Symbol]', '[object BigInt]'].includes(tag)) return Object.is(a.valueOf(), b.valueOf());
  if (tag === '[object URL]') return a.href === b.href;
  if (tag === '[object Promise]' || tag === '[object WeakMap]' || tag === '[object WeakSet]') return false;
  if (tag === '[object ArrayBuffer]') return next(new Uint8Array(a), new Uint8Array(b));
  if (ArrayBuffer.isView(a)) return a.byteLength === b.byteLength && (tag === '[object DataView]' ? next(a.buffer, b.buffer) : a.length === b.length && a.every((value, i) => Object.is(value, b[i])));
  if (tag === '[object Map]') return a.size === b.size && [...b].every(([key, value]) => (a.has(key) ? next(a.get(key), value) : [...a].some(([k, v]) => next(k, key) && next(v, value))));
  if (tag === '[object Set]') return a.size === b.size && [...b].every((value) => a.has(value) || [...a].some((other) => next(other, value)));
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if ((strict && i in a !== i in b) || !next(a[i], b[i])) return false;
  }
  const defined = (value) => ownKeys(value).filter((key) => strict || value[key] !== undefined);
  const wanted = defined(b);
  if (!subset && defined(a).length !== wanted.length) return false;
  return wanted.every((key) => (key in a) && (subset || Object.hasOwn(a, key) || !strict) && next(a[key], b[key]));
};
const testers = [];

// ---- Showing values, as Jest's snapshots do

const serializers = [];
const format = (value, depth = 0, seen = []) => {
  const pad = '  '.repeat(depth), inner = '  '.repeat(depth + 1);
  const custom = serializers.find((one) => one.test(value));
  if (custom) return custom.serialize ? custom.serialize(value, {}, pad, depth, seen, (v) => format(v, depth, seen)) : custom.print(value, (v) => format(v, depth, seen), (text) => text, {}, {});
  if (typeof value === 'string') return depth || format.quotes ? `"${value.replace(/["\\]/g, '\\$&')}"` : `"${value.replace(/["\\]/g, '\\$&')}"`;
  if (Object.is(value, -0)) return '-0';
  if (typeof value === 'bigint') return `${value}n`;
  if (typeof value === 'function') return value.mock ? `[MockFunction${value.getMockName?.() && value.getMockName() !== 'jest.fn()' ? ` ${value.getMockName()}` : ''}]` : `[Function${value.name ? ` ${value.name}` : ' anonymous'}]`;
  if (!isObject(value)) return String(value);
  if (value[ASYMMETRIC]) return value.describe((v) => format(v, depth, seen));
  if (seen.includes(value)) return '[Circular]';
  seen = [...seen, value];
  const list = (name, open, items, close) => `${name}${open}${items.length ? `\n${items.map((item) => `${inner}${item},\n`).join('')}${pad}` : ''}${close}`;
  const sub = (v) => format(v, depth + 1, seen), tag = tagOf(value);
  if (value instanceof Error) return `[${value.name}: ${value.message}]`;
  if (tag === '[object Date]') return Number.isNaN(value.getTime()) ? 'Date { NaN }' : value.toISOString();
  if (tag === '[object RegExp]') return String(value);
  if (tag === '[object Promise]') return 'Promise {}';
  if (tag === '[object URL]') return `"${value.href}"`;
  if (tag === '[object Map]') return list('Map ', '{', [...value].map(([k, v]) => `${sub(k)} => ${sub(v)}`), '}');
  if (tag === '[object Set]') return list('Set ', '{', [...value].map(sub), '}');
  if (['[object Number]', '[object String]', '[object Boolean]'].includes(tag)) return `${tag.slice(8, -1)} {${format(value.valueOf(), 1)}}`;
  const name = value.constructor?.name;
  if (Array.isArray(value)) return list(name === 'Array' || !name ? '' : `${name} `, '[', Array.from(value, sub), ']');
  if (ArrayBuffer.isView(value) && tag !== '[object DataView]') return list(`${name} `, '[', Array.from(value, sub), ']');
  const plain = !name || name === 'Object';
  return list(plain ? '' : `${name} `, '{', ownKeys(value).sort((a, b) => (String(a) < String(b) ? -1 : 1)).map((key) => `${typeof key === 'symbol' ? String(key) : `"${key.replace(/["\\]/g, '\\$&')}"`}: ${sub(value[key])}`), '}');
};
// The lines that differ, by the longest common subsequence; long texts are compared from both ends.
const diff = (expected, received) => {
  const a = expected.split('\n'), b = received.split('\n');
  let start = 0, end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const x = a.slice(start, a.length - end), y = b.slice(start, b.length - end), out = a.slice(Math.max(0, start - 3), start).map((line) => `  ${line}`);
  if (x.length * y.length > 4e6) out.push(...x.slice(0, 50).map((line) => `- ${line}`), ...y.slice(0, 50).map((line) => `+ ${line}`), '  ...');
  else {
    const best = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) best[i][j] = x[i] === y[j] ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
    for (let i = 0, j = 0; i < x.length || j < y.length;) {
      if (i < x.length && j < y.length && x[i] === y[j]) { out.push(`  ${x[i++]}`); j++; } else if (i < x.length && (j === y.length || best[i + 1][j] >= best[i][j + 1])) out.push(`- ${x[i++]}`); else out.push(`+ ${y[j++]}`);
    }
  }
  if (end) out.push(...a.slice(a.length - end, a.length - end + 3).map((line) => `  ${line}`));
  return out.join('\n');
};

// ---- expect

class AssertionError extends Error {
  constructor(message, details) { super(message); Object.defineProperty(this, 'name', { value: 'AssertionError', configurable: true }); Object.assign(this, details); }
}
const compared = (expected, received) => {
  const [e, r] = [format(expected), format(received)];
  return e.includes('\n') || r.includes('\n') ? `\n\n${diff(e, r)}\n\n- Expected\n+ Received` : `\n\nExpected: ${e}\nReceived: ${r}`;
};
const answer = (pass, name, detail) => ({ pass, message: (not) => `expect(received)${not ? '.not' : ''}.${name}${detail === undefined ? '' : typeof detail === 'function' ? detail(not) : detail}` });
const versus = (pass, name, expected, received) => answer(pass, `${name}(expected)`, (not) => (not ? `\n\nExpected: not ${format(expected)}` : compared(expected, received)));
const calls = (spy, name) => { if (!spy?.mock) throw new TypeError(`expect(received).${name}: the value must be a mock function`); return spy.mock.calls; };
const wasCalledWith = (args) => (call) => equals(call, args);
const listCalls = (list) => (list.length ? list.slice(0, 5).map((call, i) => `\n  ${i + 1}: ${call.map((v) => format(v)).join(', ')}`).join('') : ' none');
const pathOf = (path) => (Array.isArray(path) ? path : String(path).replace(/\[(\w+)\]/g, '.$1').split('.').filter((part) => part !== ''));
const errorOf = (received, name, fromPromise) => {
  if (fromPromise) return { thrown: true, error: received };
  if (typeof received !== 'function') throw new TypeError(`expect(received).${name}: the value must be a function`);
  try { received(); return { thrown: false }; } catch (error) { return { thrown: true, error }; }
};
const messageOf = (error) => (isObject(error) && 'message' in error ? String(error.message) : String(error));
const numeric = (name, symbol, compare) => (received, expected) => {
  if (!['number', 'bigint'].includes(typeof received) && !(received instanceof Date)) throw new TypeError(`expect(received).${name}: the value must be a number or a bigint, not ${format(received)}`);
  return answer(compare(received, expected), `${name}(expected)`, (not) => `\n\nExpected: ${not ? 'not ' : ''}${symbol} ${format(expected)}\nReceived: ${format(received)}`);
};
const kind = (name, what, holds) => (received) => answer(holds(received), `${name}()`, () => `\n\nReceived: ${format(received)}${what ? ` (${what})` : ''}`);
const matchers = {
  toBe: (received, expected) => answer(Object.is(received, expected), 'toBe(expected)', (not) => (not ? `\n\nExpected: not ${format(expected)}` : `${compared(expected, received)}${equals(received, expected) ? '\n\nThe values look the same, but are different objects: use toEqual to compare what they hold.' : ''}`)),
  toEqual: (received, expected) => versus(equals(received, expected), 'toEqual', expected, received),
  toStrictEqual: (received, expected) => versus(equals(received, expected, { strict: true }), 'toStrictEqual', expected, received),
  toMatchObject: (received, expected) => versus(isObject(received) && equals(received, expected, { subset: true }), 'toMatchObject', expected, received),
  toBeTruthy: kind('toBeTruthy', '', Boolean), toBeFalsy: kind('toBeFalsy', '', (v) => !v), toBeNull: kind('toBeNull', '', (v) => v === null), toBeUndefined: kind('toBeUndefined', '', (v) => v === undefined),
  toBeDefined: kind('toBeDefined', '', (v) => v !== undefined), toBeNaN: kind('toBeNaN', '', Number.isNaN), toBeNil: kind('toBeNil', '', (v) => v == null), toBeTrue: kind('toBeTrue', '', (v) => v === true), toBeFalse: kind('toBeFalse', '', (v) => v === false),
  toBeString: kind('toBeString', '', (v) => typeof v === 'string'), toBeNumber: kind('toBeNumber', '', (v) => typeof v === 'number'), toBeBoolean: kind('toBeBoolean', '', (v) => typeof v === 'boolean'), toBeFunction: kind('toBeFunction', '', (v) => typeof v === 'function'),
  toBeObject: kind('toBeObject', '', (v) => isObject(v) || typeof v === 'function'), toBeSymbol: kind('toBeSymbol', '', (v) => typeof v === 'symbol'), toBeArray: kind('toBeArray', '', Array.isArray), toBeDate: kind('toBeDate', '', (v) => v instanceof real.Date), toBeInteger: kind('toBeInteger', '', Number.isInteger),
  toBeFinite: kind('toBeFinite', '', Number.isFinite), toBePositive: kind('toBePositive', '', (v) => v > 0), toBeNegative: kind('toBeNegative', '', (v) => v < 0), toBeEven: kind('toBeEven', '', (v) => Number(v) % 2 === 0), toBeOdd: kind('toBeOdd', '', (v) => Math.abs(Number(v) % 2) === 1),
  toBeEmpty: kind('toBeEmpty', '', (v) => (typeof v === 'string' || Array.isArray(v) ? v.length === 0 : v?.size !== undefined ? v.size === 0 : v?.[Symbol.iterator] ? [...v].length === 0 : isObject(v) && Object.keys(v).length === 0)),
  toBeArrayOfSize: (received, size) => answer(Array.isArray(received) && received.length === size, `toBeArrayOfSize(${size})`, `\n\nReceived: ${format(received)}`),
  toBeTypeOf: (received, type) => answer(typeof received === type, 'toBeTypeOf(expected)', `\n\nExpected: ${format(type)}\nReceived: ${format(typeof received)}`),
  toBeWithin: (received, low, high) => answer(received >= low && received < high, 'toBeWithin(low, high)', `\n\nExpected: from ${format(low)} up to ${format(high)}\nReceived: ${format(received)}`),
  toBeOneOf: (received, list) => answer([...list].some((one) => equals(received, one)), 'toBeOneOf(expected)', `\n\nExpected one of: ${format(list)}\nReceived: ${format(received)}`),
  toSatisfy: (received, holds) => answer(!!holds(received), 'toSatisfy(predicate)', `\n\nReceived: ${format(received)}`),
  toBeCloseTo(received, expected, digits = 2) {
    const pass = received === expected || Math.abs(received - expected) < 10 ** -digits / 2;
    return answer(pass, 'toBeCloseTo(expected, digits)', (not) => `\n\nExpected: ${not ? 'not ' : ''}${format(expected)} to ${digits} digits\nReceived: ${format(received)}`);
  },
  toBeGreaterThan: numeric('toBeGreaterThan', '>', (a, b) => a > b), toBeGreaterThanOrEqual: numeric('toBeGreaterThanOrEqual', '>=', (a, b) => a >= b), toBeLessThan: numeric('toBeLessThan', '<', (a, b) => a < b), toBeLessThanOrEqual: numeric('toBeLessThanOrEqual', '<=', (a, b) => a <= b),
  toBeInstanceOf: (received, Type) => answer(received instanceof Type, 'toBeInstanceOf(expected)', `\n\nExpected: ${Type?.name}\nReceived: ${format(received)}`),
  toContain(received, item) {
    const pass = typeof received === 'string' ? received.includes(item) : received?.[Symbol.iterator] ? [...received].includes(item) : false;
    return answer(pass, 'toContain(expected)', (not) => `\n\nExpected ${not ? 'not ' : ''}to contain: ${format(item)}\nReceived: ${format(received)}`);
  },
  toContainEqual: (received, item) => answer([...received].some((one) => equals(one, item)), 'toContainEqual(expected)', (not) => `\n\nExpected ${not ? 'not ' : ''}to contain: ${format(item)}\nReceived: ${format(received)}`),
  toContainKey: (received, key) => answer(Object.hasOwn(received, key), 'toContainKey(expected)', `\n\nExpected key: ${format(key)}\nReceived: ${format(received)}`), toContainKeys: (received, keys) => answer(keys.every((key) => Object.hasOwn(received, key)), 'toContainKeys(expected)', `\n\nExpected keys: ${format(keys)}\nReceived: ${format(received)}`),
  toHaveLength: (received, length) => answer(received?.length === length, 'toHaveLength(expected)', (not) => `\n\nExpected length: ${not ? 'not ' : ''}${length}\nReceived length: ${received?.length}\nReceived: ${format(received)}`),
  toHaveProperty(received, path, ...wanted) {
    let at = received, there = true;
    const parts = Array.isArray(path) || !(isObject(received) && Object.hasOwn(received, path)) ? pathOf(path) : [path];
    for (const key of parts) { if (at === null || at === undefined || !(key in Object(at))) { there = false; break; } at = at[key]; }
    return answer(there && (!wanted.length || equals(at, wanted[0])), 'toHaveProperty(path)', (not) => `\n\nExpected ${not ? 'no ' : ''}property: ${format(Array.isArray(path) ? path.join('.') : path)}${wanted.length ? ` with ${format(wanted[0])}` : ''}\n${there ? `Received: ${format(at)}` : `Received: ${format(received)}`}`);
  },
  toMatch: (received, pattern) => { if (typeof received !== 'string') throw new TypeError(`expect(received).toMatch: the value must be a string, not ${format(received)}`); return answer(typeof pattern === 'string' ? received.includes(pattern) : new RegExp(pattern).test(received), 'toMatch(expected)', (not) => `\n\nExpected ${not ? 'not ' : ''}to match: ${format(pattern)}\nReceived: ${format(received)}`); },
  toStartWith: (received, text) => answer(String(received).startsWith(text), 'toStartWith(expected)', `\n\nExpected start: ${format(text)}\nReceived: ${format(received)}`), toEndWith: (received, text) => answer(String(received).endsWith(text), 'toEndWith(expected)', `\n\nExpected end: ${format(text)}\nReceived: ${format(received)}`),
  toInclude: (received, text) => answer(String(received).includes(text), 'toInclude(expected)', `\n\nExpected to include: ${format(text)}\nReceived: ${format(received)}`), toEqualIgnoringWhitespace: (received, text) => answer(received.replace(/\s/g, '') === text.replace(/\s/g, ''), 'toEqualIgnoringWhitespace(expected)', compared(text, received)),
  toThrow(received, expected) {
    const { thrown, error } = errorOf(received, 'toThrow', this.promise === 'rejects');
    let pass = thrown;
    if (thrown && expected !== undefined) {
      if (typeof expected === 'string') pass = messageOf(error).includes(expected);
      else if (expected instanceof RegExp) pass = expected.test(messageOf(error));
      else if (typeof expected === 'function') pass = error instanceof expected;
      else if (expected?.[ASYMMETRIC] || typeof expected?.asymmetricMatch === 'function') pass = expected.asymmetricMatch(error);
      else pass = messageOf(error) === messageOf(expected);
    }
    const wanted = expected === undefined ? 'an error' : typeof expected === 'function' ? expected.name : format(expected instanceof Error ? expected.message : expected);
    return answer(pass, 'toThrow(expected)', (not) => `\n\nExpected: ${not ? 'not ' : ''}${wanted}\n${thrown ? `Thrown: ${error instanceof Error ? `${error.name}: ${error.message}` : format(error)}` : 'Nothing was thrown'}`);
  },
  toHaveBeenCalled: (spy) => { const list = calls(spy, 'toHaveBeenCalled'); return answer(list.length > 0, 'toHaveBeenCalled()', `\n\nCalls:${listCalls(list)}`); },
  toHaveBeenCalledOnce: (spy) => { const list = calls(spy, 'toHaveBeenCalledOnce'); return answer(list.length === 1, 'toHaveBeenCalledOnce()', `\n\nCalled ${list.length} times`); },
  toHaveBeenCalledTimes: (spy, times) => { const list = calls(spy, 'toHaveBeenCalledTimes'); return answer(list.length === times, 'toHaveBeenCalledTimes(expected)', (not) => `\n\nExpected calls: ${not ? 'not ' : ''}${times}\nReceived calls: ${list.length}`); },
  toHaveBeenCalledWith: (spy, ...args) => { const list = calls(spy, 'toHaveBeenCalledWith'); return answer(list.some(wasCalledWith(args)), 'toHaveBeenCalledWith(...expected)', (not) => `\n\nExpected: ${not ? 'not ' : ''}${args.map((v) => format(v)).join(', ')}\nCalls:${listCalls(list)}`); },
  toHaveBeenLastCalledWith: (spy, ...args) => { const list = calls(spy, 'toHaveBeenLastCalledWith'); return answer(list.length > 0 && wasCalledWith(args)(list.at(-1)), 'toHaveBeenLastCalledWith(...expected)', `\n\nExpected: ${args.map((v) => format(v)).join(', ')}\nLast call: ${list.length ? list.at(-1).map((v) => format(v)).join(', ') : 'none'}`); },
  toHaveBeenNthCalledWith: (spy, n, ...args) => { const list = calls(spy, 'toHaveBeenNthCalledWith'); return answer(list.length >= n && wasCalledWith(args)(list[n - 1]), 'toHaveBeenNthCalledWith(n, ...expected)', `\n\nExpected call ${n}: ${args.map((v) => format(v)).join(', ')}\nCalls:${listCalls(list)}`); },
  toHaveReturned: (spy) => { calls(spy, 'toHaveReturned'); return answer(spy.mock.results.some((r) => r.type === 'return'), 'toHaveReturned()'); },
  toHaveReturnedTimes: (spy, times) => { calls(spy, 'toHaveReturnedTimes'); const n = spy.mock.results.filter((r) => r.type === 'return').length; return answer(n === times, 'toHaveReturnedTimes(expected)', `\n\nExpected returns: ${times}\nReceived returns: ${n}`); },
  toHaveReturnedWith: (spy, value) => { calls(spy, 'toHaveReturnedWith'); return answer(spy.mock.results.some((r) => r.type === 'return' && equals(r.value, value)), 'toHaveReturnedWith(expected)', `\n\nExpected: ${format(value)}\nReturned: ${format(spy.mock.results.map((r) => r.value))}`); },
  toHaveLastReturnedWith: (spy, value) => { calls(spy, 'toHaveLastReturnedWith'); return answer(equals(spy.mock.results.at(-1)?.value, value), 'toHaveLastReturnedWith(expected)', compared(value, spy.mock.results.at(-1)?.value)); },
  toHaveNthReturnedWith: (spy, n, value) => { calls(spy, 'toHaveNthReturnedWith'); return answer(equals(spy.mock.results[n - 1]?.value, value), 'toHaveNthReturnedWith(n, expected)', compared(value, spy.mock.results[n - 1]?.value)); },
  toMatchSnapshot(received, properties, hint) {
    if (typeof properties === 'string') [properties, hint] = [undefined, properties];
    if (properties && !equals(received, properties, { subset: true })) return versus(false, 'toMatchSnapshot', properties, received);
    return this.snapshot('toMatchSnapshot', properties ? { ...received, ...properties } : received, hint);
  },
  toMatchInlineSnapshot(received, properties, inline) {
    if (typeof properties === 'string') [properties, inline] = [undefined, properties];
    if (properties && !equals(received, properties, { subset: true })) return versus(false, 'toMatchInlineSnapshot', properties, received);
    return this.inline('toMatchInlineSnapshot', properties ? { ...received, ...properties } : received, inline);
  },
  toThrowErrorMatchingSnapshot(received, hint) { const { thrown, error } = errorOf(received, 'toThrowErrorMatchingSnapshot', this.promise === 'rejects'); return thrown ? this.snapshot('toThrowErrorMatchingSnapshot', messageOf(error), hint) : answer(false, 'toThrowErrorMatchingSnapshot()', '\n\nNothing was thrown'); },
  toThrowErrorMatchingInlineSnapshot(received, inline) { const { thrown, error } = errorOf(received, 'toThrowErrorMatchingInlineSnapshot', this.promise === 'rejects'); return thrown ? this.inline('toThrowErrorMatchingInlineSnapshot', messageOf(error), inline) : answer(false, 'toThrowErrorMatchingInlineSnapshot()', '\n\nNothing was thrown'); },
  pass: () => ({ pass: true, message: () => 'expect().pass()' }),
  fail: (received, message) => ({ pass: false, message: () => message ?? 'expect().fail()' }),
};
for (const [name, other] of Object.entries({ toThrowError: 'toThrow', toBeCalled: 'toHaveBeenCalled', toBeCalledTimes: 'toHaveBeenCalledTimes', toBeCalledWith: 'toHaveBeenCalledWith', lastCalledWith: 'toHaveBeenLastCalledWith', nthCalledWith: 'toHaveBeenNthCalledWith', toReturn: 'toHaveReturned', toReturnWith: 'toHaveReturnedWith' })) matchers[name] = matchers[other];

// Snapshots: one file next to each test file, in __snapshots__.
const snapshotKey = (hint) => {
  const { test } = state;
  if (!test) throw new Error('a snapshot needs a test');
  const name = fullName(test) + (hint ? `: ${hint}` : ''), counts = (test.snapshots ??= new Map()), n = (counts.get(name) ?? 0) + 1;
  counts.set(name, n);
  return `${name} ${n}`;
};
const context = {
  equals, isNot: false, utils: { ...util, stringify: format, printExpected: format, printReceived: format, diff: (a, b) => diff(format(a), format(b)), matcherHint: (name) => `expect(received).${name}(expected)`, EXPECTED_COLOR: String, RECEIVED_COLOR: String },
  snapshot(name, value, hint) {
    const { snapshots } = state, key = snapshotKey(hint), text = format(value), old = snapshots.saved.get(key);
    snapshots.used.add(key);
    if (old === text) return answer(true, name);
    if (old === undefined ? snapshots.create : snapshots.update) {
      snapshots.saved.set(key, text);
      snapshots.changed = true;
      snapshots[old === undefined ? 'added' : 'updated']++;
      return answer(true, name);
    }
    return answer(false, `${name}()`, old === undefined ? `\n\nThere is no snapshot "${key}", and with --ci none is written.\nReceived: ${text}` : `\n\nSnapshot: ${key}\n\n${diff(old, text)}\n\n- Snapshot\n+ Received\n\nRun \`bao test -u\` if the new value is right.`);
  },
  inline(name, value, inline) {
    const { snapshots } = state, text = format(value), old = inline === undefined ? undefined : dedent(inline);
    if (old === text) return answer(true, name);
    if (old === undefined ? snapshots.create : snapshots.update) {
      snapshots.inline.push({ name, text, at: callSite() });
      snapshots[old === undefined ? 'added' : 'updated']++;
      return answer(true, name);
    }
    return answer(false, `${name}(snapshot)`, `\n\n${diff(old ?? '', text)}\n\n- Snapshot\n+ Received`);
  },
};
const dedent = (text) => {
  if (!/^\n/.test(text)) return text;
  const lines = text.split('\n').slice(1);
  if (/^\s*$/.test(lines.at(-1))) lines.pop();
  const indent = /^\s*/.exec(lines[0] ?? '')[0];
  return lines.map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line)).join('\n');
};
// Where the test file called.
const callSite = () => {
  for (const line of new Error().stack.split('\n')) {
    const found = /@(\/.*):(\d+):(\d+)$/.exec(line);
    if (found && !found[1].includes('/node_modules/')) return { file: found[1], line: Number(found[2]), column: Number(found[3]) };
  }
  return null;
};
const fullName = (one) => { const names = []; for (let at = one; at; at = at.parent) if (at.name) names.unshift(at.name); return names.join(' '); };

const judge = (name, matcher, not, promise, received, args, label) => {
  state.asserted++;
  const verdict = matcher.call({ ...context, isNot: not, promise, testPath: state.file, currentTestName: state.test ? fullName(state.test) : '' }, received, ...args);
  const settle = (result) => {
    if (!isObject(result) || !('pass' in result)) throw new TypeError(`the matcher ${name} must answer { pass, message }`);
    if (!!result.pass !== not) return;
    const error = new AssertionError((label ? `${label}\n\n` : '') + (typeof result.message === 'function' ? result.message(not) : String(result.message ?? name)), { matcherResult: { pass: !!result.pass } });
    if (state.test && soft.has(received)) { state.test.soft.push(error); return; }
    throw error;
  };
  return typeof verdict?.then === 'function' ? verdict.then(settle) : settle(verdict);
};
const soft = { value: undefined, on: false, has() { return this.on; } };
const expectation = (received, not, promise, label) => new Proxy({}, {
  get(_, name) {
    if (name === 'not') return expectation(received, !not, promise, label);
    if ((name === 'resolves' || name === 'rejects') && !promise) return expectation(received, not, name, label);
    if (name === 'then' || typeof name === 'symbol') return undefined;
    const matcher = matchers[name];
    if (!matcher) throw new TypeError(`expect has no matcher ${name}`);
    if (!promise) return (...args) => judge(name, matcher, not, '', received, args, label);
    return async (...args) => {
      const target = typeof received === 'function' && promise === 'rejects' ? received() : received;
      if (typeof target?.then !== 'function') throw new AssertionError(`expect(received).${promise}: the value must be a promise, not ${format(target)}`);
      let value, failed = false;
      try { value = await target; } catch (error) { value = error; failed = true; }
      if (failed !== (promise === 'rejects')) throw new AssertionError(`expect(received).${promise}.${name}: the promise ${failed ? `rejected with ${value instanceof Error ? `${value.name}: ${value.message}` : format(value)}` : `resolved to ${format(value)}`}`);
      return judge(name, matcher, not, promise, value, args, label);
    };
  },
});
const expect = (received, label) => expectation(received, false, '', label);
const asymmetric = (name, holds, sample, not = false) => ({
  [ASYMMETRIC]: true, sample, asymmetricMatch: (other) => holds(other) !== not, describe: (show) => `${not ? 'Not' : ''}${name}${sample === undefined ? '' : ` ${show(sample)}`}`,
  toString: () => name, toAsymmetricMatcher() { return this.describe(format); },
});
const TYPES = new Map([[String, 'string'], [Number, 'number'], [Boolean, 'boolean'], [Function, 'function'], [BigInt, 'bigint'], [Symbol, 'symbol']]);
const shapes = (not) => ({
  objectContaining: (sample) => asymmetric('ObjectContaining', (v) => isObject(v) && ownKeys(sample).every((key) => key in v && equals(v[key], sample[key])), sample, not), arrayContaining: (sample) => asymmetric('ArrayContaining', (v) => Array.isArray(v) && sample.every((one) => v.some((other) => equals(other, one))), sample, not),
  stringContaining: (sample) => asymmetric('StringContaining', (v) => typeof v === 'string' && v.includes(sample), sample, not), stringMatching: (sample) => asymmetric('StringMatching', (v) => typeof v === 'string' && new RegExp(sample).test(v), sample, not),
  closeTo: (sample, digits = 2) => asymmetric('NumberCloseTo', (v) => typeof v === 'number' && matchers.toBeCloseTo(v, sample, digits).pass, sample, not),
});
Object.assign(expect, shapes(false), {
  not: shapes(true), any: (Type) => asymmetric(`Any<${Type.name}>`, (v) => (TYPES.has(Type) ? typeof v === TYPES.get(Type) || v instanceof Type : Type === Object ? isObject(v) : v instanceof Type)), anything: () => asymmetric('Anything', (v) => v !== null && v !== undefined),
  extend(more) {
    for (const [name, matcher] of Object.entries(more)) {
      matchers[name] = matcher;
      const make = (not) => (...args) => asymmetric(name, (v) => matcher.call({ ...context, isNot: not }, v, ...args).pass, args.length ? args[0] : undefined, not);
      expect[name] ??= make(false);
      expect.not[name] ??= make(true);
    }
  },
  assertions(count) { state.test.expected = count; }, hasAssertions() { state.test.expected ??= true; }, unreachable(message = 'this line must not be reached') { throw new AssertionError(message); },
  soft(received, label) { const inner = expectation(received, false, '', label); return new Proxy(inner, { get: (target, name) => (...args) => { soft.on = true; try { return inner[name](...args); } finally { soft.on = false; } } }); },
  addSnapshotSerializer(one) { serializers.unshift(one); }, addEqualityTesters(list) { testers.push(...list); }, getState: () => ({ testPath: state.file, currentTestName: state.test ? fullName(state.test) : undefined, assertionCalls: state.asserted }),
});

// ---- Mocks

const allMocks = new Set();
let order = 0;
const fn = (implementation) => {
  let once = [], given = implementation, name = '';
  const spy = function (...args) {
    const call = { type: 'incomplete', value: undefined }, run = once.shift() ?? given, { mock } = spy;
    mock.calls.push(args);
    mock.contexts.push(this);
    mock.invocationCallOrder.push(++order);
    mock.results.push(call);
    if (new.target) mock.instances.push(this); else mock.instances.push(this);
    try {
      const value = run ? (new.target ? (Object.setPrototypeOf(this, new.target.prototype), run.prototype ? Reflect.construct(run, args, new.target) : run.apply(this, args)) : run.apply(this, args)) : undefined;
      Object.assign(call, { type: 'return', value });
      return value;
    } catch (error) { Object.assign(call, { type: 'throw', value: error }); throw error; }
  };
  const fresh = () => { spy.mock = { calls: [], results: [], instances: [], contexts: [], invocationCallOrder: [], get lastCall() { return this.calls.at(-1); }, get settledResults() { return this.results.map(({ type, value }) => ({ type: type === 'return' ? 'fulfilled' : type, value })); } }; };
  fresh();
  const set = (run) => { given = run; return spy; }, next = (run) => { once.push(run); return spy; };
  Object.assign(spy, {
    mockClear() { fresh(); return spy; }, mockReset() { fresh(); once = []; given = spy.original ?? (spy.restore ? implementation : undefined); return spy; }, mockRestore() { spy.mockReset(); spy.restore?.(); }, mockImplementation: set, mockImplementationOnce: next,
    mockReturnValue: (value) => set(() => value), mockReturnValueOnce: (value) => next(() => value), mockResolvedValue: (value) => set(async () => value), mockResolvedValueOnce: (value) => next(async () => value),
    mockRejectedValue: (error) => set(async () => { throw error; }), mockRejectedValueOnce: (error) => next(async () => { throw error; }), mockReturnThis: () => set(function () { return this; }), mockName(text) { name = text; return spy; }, getMockName: () => name || 'jest.fn()',
    getMockImplementation: () => once[0] ?? given, withImplementation(run, body) { const before = given; given = run; const back = () => { given = before; }; let result; try { result = body(); } catch (error) { back(); throw error; } if (typeof result?.then === 'function') return result.finally(back); back(); },
    [Symbol.dispose]() { spy.mockRestore(); },
  });
  Object.defineProperty(spy, 'name', { value: implementation?.name || 'mockConstructor', configurable: true });
  Object.defineProperty(spy, 'length', { value: implementation?.length ?? 0, configurable: true });
  allMocks.add(spy);
  return spy;
};
const spyOn = (object, name, access) => {
  if (!isObject(object) && typeof object !== 'function') throw new TypeError('spyOn: expected an object');
  let owner = object;
  while (owner && !Object.hasOwn(owner, name)) owner = Object.getPrototypeOf(owner);
  if (!owner) throw new Error(`spyOn: there is no property ${String(name)}`);
  const property = Object.getOwnPropertyDescriptor(owner, name), kind = access ?? 'value', original = property[kind];
  if (original?.mock && original.restore) return original;
  if (typeof original !== 'function') throw new Error(`spyOn: ${String(name)} is not a function`);
  const spy = fn(original), own = Object.hasOwn(object, name);
  spy.original = original;
  Object.defineProperty(object, name, { ...property, [kind]: spy, configurable: true });
  spy.restore = () => { if (own) Object.defineProperty(object, name, property); else Reflect.deleteProperty(object, name); };
  return spy;
};
const automock = (value, seen = new Map()) => {
  if (seen.has(value)) return seen.get(value);
  if (typeof value === 'function') { const spy = fn(); seen.set(value, spy); for (const key of Object.keys(value)) spy[key] ??= automock(value[key], seen); if (value.prototype) for (const key of Object.getOwnPropertyNames(value.prototype)) if (key !== 'constructor') spy.prototype[key] = fn(); return spy; }
  if (!isObject(value) || Array.isArray(value)) return Array.isArray(value) ? [] : value;
  const out = {};
  seen.set(value, out);
  for (const key of Object.keys(value)) out[key] = automock(value[key], seen);
  return out;
};
// The module itself, whether it is mocked or not.
const actualPath = (name) => __bao_resolve(name, callSite()?.file ?? state.file);
const importActualFrom = async (path) => {
  try { return loadActual(path); } catch (error) {
    if (error?.code !== 'ERR_REQUIRE_ASYNC_MODULE') throw error;
    return import(`${require('url').pathToFileURL(path)}?actual`);
  }
};
// Imports of the module get what `make` answers. In a test file the call runs before the imports
// (`hoist` in core/typescript.ei), so `make` may need names that have no value yet: then it runs
// when the module is first imported.
const mockModule = (name, make) => {
  const path = __bao_resolve(name, callSite()?.file ?? state.file), key = path.replace(/^node:/, '');
  const marked = (value) => (value && 'default' in value && !value.__esModule ? { ...value, __esModule: true } : value);
  const install = (value) => {
    if (path.startsWith('node:')) {
      const module = require(key);
      if (!actuals.has(path)) actuals.set(path, { ...module });
      Object.assign(module, value.default ?? {}, value);
      return;
    }
    requireCache[path] = { id: path, exports: marked(value), loaded: true, mocked: true, children: [] };
    __bao_mock(path);
  };
  let exports;
  try { exports = make ? make(() => importActualFrom(path)) : automock(loadActual(path)); } catch (error) {
    if (!(error instanceof ReferenceError) || path.startsWith('node:')) throw error;
    let made;
    const later = { id: path, loaded: true, mocked: true, children: [], get exports() { return (made ??= { value: marked(make(() => importActualFrom(path))) }).value; } };
    requireCache[path] = later;
    __bao_mock(path);
    return;
  }
  if (typeof exports?.then === 'function') return exports.then(install);
  install(exports);
};
const clearAllMocks = () => { for (const spy of allMocks) spy.mockClear(); }, resetAllMocks = () => { for (const spy of allMocks) spy.mockReset(); };
const restoreAllMocks = () => { for (const spy of allMocks) if (spy.restore) spy.mockRestore(); };

// ---- Fake timers

let clock = null;
const useFakeTimers = (options = {}) => {
  useRealTimers();
  const start = new real.Date(options.now ?? real.Date.now()).getTime();
  clock = { now: start, start, timers: new Map(), id: 0 };
  const add = (kind) => (callback, ms = 0, ...args) => {
    const id = ++clock.id, delay = kind === 'immediate' ? 0 : Math.max(kind === 'interval' ? 1 : 0, Number(ms) || 0);
    if (kind === 'immediate') args = ms === 0 ? args : [ms, ...args];
    const timer = { id, at: clock.now + delay, every: kind === 'interval' ? delay : 0, callback, args, ref: () => timer, unref: () => timer, hasRef: () => true, refresh: () => timer, [Symbol.toPrimitive]: () => id };
    clock.timers.set(id, timer);
    return timer;
  };
  const drop = (timer) => { clock?.timers.delete(typeof timer === 'object' ? timer?.id : Number(timer)); };
  class FakeDate extends real.Date {
    constructor(...args) { if (args.length) super(...args); else super(clock ? clock.now : real.Date.now()); }
    static now() { return clock ? clock.now : real.Date.now(); }
  }
  Object.defineProperty(FakeDate, 'name', { value: 'Date' });
  Object.assign(globalThis, { setTimeout: add('timeout'), setInterval: add('interval'), setImmediate: add('immediate'), clearTimeout: drop, clearInterval: drop, clearImmediate: drop, Date: FakeDate });
  performance.now = () => clock.now - clock.start;
  return api;
};
const useRealTimers = () => {
  if (!clock) return api;
  const { now, ...rest } = real;
  Object.assign(globalThis, rest);
  performance.now = now;
  clock = null;
  return api;
};
const needClock = () => { if (!clock) throw new Error('the timers are real: call useFakeTimers() first'); };
const nextTimer = () => [...clock.timers.values()].reduce((first, one) => (!first || one.at < first.at ? one : first), null);
const fireTimer = (timer) => {
  clock.now = Math.max(clock.now, timer.at);
  if (timer.every) timer.at = clock.now + timer.every; else clock.timers.delete(timer.id);
  timer.callback(...timer.args);
};
const advance = (ms) => { needClock(); const end = clock.now + ms; for (let timer; (timer = nextTimer()) && timer.at <= end;) fireTimer(timer); clock.now = end; return api; };
const advanceAsync = async (ms) => { needClock(); const end = clock.now + ms, settle = () => new Promise((resolve) => real.setImmediate(resolve)); await settle(); for (let timer; (timer = nextTimer()) && timer.at <= end;) { fireTimer(timer); await settle(); } clock.now = end; return api; };
const runAll = () => { needClock(); for (let i = 0, timer; (timer = nextTimer()); i++) { if (i > 100000) throw new Error('runAllTimers: there are always more timers'); fireTimer(timer); } return api; };
const runPending = () => { needClock(); const last = Math.max(...[...clock.timers.values()].map(({ at }) => at)); for (const timer of [...clock.timers.values()].sort((a, b) => a.at - b.at)) if (timer.at <= last && clock.timers.has(timer.id)) fireTimer(timer); return api; };
const timers = {
  useFakeTimers, useRealTimers, isFakeTimers: () => clock !== null, advanceTimersByTime: advance, advanceTimersByTimeAsync: advanceAsync, runAllTimers: runAll, runOnlyPendingTimers: runPending, advanceTimersToNextTimer(n = 1) { needClock(); while (n-- > 0) { const timer = nextTimer(); if (timer) fireTimer(timer); } return api; },
  async runAllTimersAsync() { needClock(); for (let timer; (timer = nextTimer());) { fireTimer(timer); await new Promise((resolve) => real.setImmediate(resolve)); } return api; }, clearAllTimers() { needClock(); clock.timers.clear(); }, getTimerCount: () => { needClock(); return clock.timers.size; },
  setSystemTime(time) {
    if (time === undefined && clock) return useRealTimers();
    if (!clock) useFakeTimers({ now: time });
    clock.now = new real.Date(time ?? real.Date.now()).getTime();
    return api;
  }, getRealSystemTime: () => real.Date.now(), now: () => (clock ? clock.now : real.Date.now()),
};

const mock = Object.assign((run) => fn(run), { module: mockModule, restore: restoreAllMocks, clearAllMocks });
const api = {
  fn, spyOn, mock: (name, make) => mockModule(name, typeof make === 'function' ? make : undefined) ?? api, doMock: (name, make) => mockModule(name, make) ?? api, unmock: () => api, dontMock: () => api, clearAllMocks, resetAllMocks, restoreAllMocks, ...timers, setTimeout(ms) { state.defaultTimeout = ms; return api; },
  requireActual: (name) => loadActual(actualPath(name)), importActual: (name) => importActualFrom(actualPath(name)), requireMock: (name) => requireFrom(callSite()?.file ?? state.file)(name), mocked: (value) => value, isMockFunction: (value) => !!value?.mock && typeof value === 'function', hoisted: (make) => make(),
  waitFor: async (check, { timeout = 1000, interval = 50 } = {}) => { const end = real.now() + timeout; for (;;) { try { return await check(); } catch (error) { if (real.now() > end) throw error; } await new Promise((resolve) => real.setTimeout(resolve, interval)); } },
  stubEnv(name, value) { process.env[name] = value; return api; }, stubGlobal(name, value) { globalThis[name] = value; return api; },
};
const types = () => new Proxy(function () {}, { get: (_, name) => (name === 'then' ? undefined : types()), apply: () => types() });
const hooks = Object.fromEntries(['beforeAll', 'beforeEach', 'afterEach', 'afterAll'].map((kind) => [kind, hook(kind)]));
const exported = { describe, suite: describe, test, it: test, expect, ...hooks, onTestFinished, mock, spyOn, jest: api, vi: api, setSystemTime: timers.setSystemTime, setDefaultTimeout: (ms) => { state.defaultTimeout = ms; }, expectTypeOf: types, xit: test.skip, xtest: test.skip, xdescribe: describe.skip, fit: test.only, fdescribe: describe.only };
module.exports = exported;
Object.defineProperty(module.exports, 'internals', { value: { state, fullName, real, AssertionError, useRealTimers, format } });
