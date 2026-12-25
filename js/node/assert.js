// node:assert
const internal = globalThis.__bao_internal, { check, inspect, format, colorful, kindOf, errorTitle } = internal;
const isDeepEqual = require('bao:equal');
const isError = (value) => kindOf(value) === 'Error' || value instanceof Error;
const TITLES = {
  deepStrictEqual: 'Expected values to be strictly deep-equal:', partialDeepStrictEqual: 'Expected values to be partially and strictly deep-equal:', strictEqual: 'Expected values to be strictly equal:',
  strictEqualObject: 'Expected "actual" to be reference-equal to "expected":', deepEqual: 'Expected values to be loosely deep-equal:', notDeepStrictEqual: 'Expected "actual" not to be strictly deep-equal to:',
  notStrictEqual: 'Expected "actual" to be strictly unequal to:', notStrictEqualObject: 'Expected "actual" not to be reference-equal to "expected":', notDeepEqual: 'Expected "actual" not to be loosely deep-equal to:',
  notIdentical: 'Values have same structure but are not reference-equal:', notDeepEqualUnequal: 'Expected values not to be loosely deep-equal:',
};
const shown = (value) => inspect(value, { compact: false, customInspect: false, depth: 1000, maxArrayLength: Infinity, showHidden: false, showProxy: false, sorted: true, getters: true });
const cut = (text, most, to) => (text.length > most ? `${text.slice(0, to)}...` : text);

// ---- Differences
// The least that has to be put in and taken out (Myers): [1 | 0 | -1, line], from the first to the last.
const difference = (actual, expected, commas) => {
  const same = (a, b) => a === b || (commas && (`${a},` === b || a === `${b},`)), max = actual.length + expected.length, reach = new Int32Array(2 * max + 2), steps = [], out = [];
  let x, y;
  const search = () => {
    for (let level = 0; level <= max; level++) {
      steps.push(reach.slice(max - level, max + level + 2)); // only what this level looks at
      for (let k = -level; k <= level; k += 2) {
        x = k === -level || (k !== level && reach[max + k - 1] < reach[max + k + 1]) ? reach[max + k + 1] : reach[max + k - 1] + 1;
        y = x - k;
        while (x < actual.length && y < expected.length && same(actual[x], expected[y])) { x++; y++; }
        reach[max + k] = x;
        if (x >= actual.length && y >= expected.length) return level;
      }
    }
  };
  for (let level = search(); level >= 0; level--) {
    const old = (k) => steps[level][k + level] ?? 0, k = x - y, before = k === -level || (k !== level && old(k - 1) < old(k + 1)) ? k + 1 : k - 1, toX = level ? old(before) : 0, toY = level ? toX - before : 0;
    while (x > toX && y > toY) { x--; y--; out.push([0, commas && !actual[x].endsWith(',') ? expected[y] : actual[x]]); }
    if (level) out.push(x > toX ? [1, actual[--x]] : [-1, expected[--y]]);
  }
  return out.reverse();
};
const palette = () => {
  const on = colorful(process.stderr), code = (n) => (on ? `\x1b[${n}m` : '');
  return { on, green: code(32), red: code(31), white: code(39), blue: code(34), gray: code(90) };
};
const differenceText = (steps, partial, c) => {
  let out = '', same = [], skipped = false;
  const line = (text) => `${c.white}  ${text}\n`;
  // A long part that is the same is shown by its first five lines and its last.
  const flush = (more) => {
    out += same.slice(0, 5).map(line).join('');
    if (more && same.length > 7) { out += `${c.blue}...${c.white}\n${line(same.at(-1))}`; skipped = true; } else if (more) out += same.slice(5).map(line).join('');
    same = [];
  };
  for (const [step, text] of steps) {
    if (!step) { same.push(text); continue; }
    flush(true);
    out += step < 0 ? `${c.red}-${c.white} ${text}\n` : partial ? `${c.gray}${c.on ? ' ' : '+'} ${text}${c.white}\n` : `${c.green}+${c.white} ${text}\n`;
  }
  flush(false);
  return { text: `\n${out.trimEnd()}`, skipped };
};
const isShort = (actual, expected, a, b) => a.length === 1 && b.length === 1 && (typeof actual !== 'object' || actual === null || typeof expected !== 'object' || expected === null);
const compared = (actual, expected, operator, message, diff) => {
  if (operator === 'strictEqual' && ((typeof actual === 'object' && actual !== null && typeof expected === 'object' && expected !== null) || (typeof actual === 'function' && typeof expected === 'function'))) operator = 'strictEqualObject';
  const c = palette(), first = shown(actual), second = shown(expected), a = first.split('\n'), b = second.split('\n');
  let header = `${c.green}+ actual${c.white} ${c.red}- expected${c.white}`, text, skipped = false;
  if (isShort(actual, expected, a, b)) {
    const texts = typeof actual === 'string' && typeof expected === 'string', length = first.length + second.length - 2 * ((typeof actual === 'string') + (typeof expected === 'string'));
    if (length <= 12 && (actual !== 0 || expected !== 0)) { text = `${first} !== ${second}`; header = ''; } else if (texts && c.on) {
      header = `${c.green}actual${c.white} ${c.red}expected${c.white}`;
      text = `\n${difference(first.split(''), second.split('')).map(([step, one]) => `${step > 0 ? c.green : step < 0 ? c.red : c.white}${one}${c.white}`).join('')}`;
    } else {
      text = `\n${c.green}+${c.white} ${first}\n${c.red}- ${c.white}${second}`;
      if (texts && first.length + second.length <= (process.stderr.isTTY ? process.stderr.columns : 80)) {
        let at = 0;
        while (at < first.length && first[at] === second[at]) at++;
        if (at >= 3 && at < first.length) text += `\n${' '.repeat(at + 2)}^`;
      }
    }
  } else if (first === second) {
    operator = 'notIdentical';
    header = '';
    skipped = a.length > 50 && diff !== 'full';
    text = skipped ? `${a.slice(0, 50).join('\n')}\n...}` : first;
  } else {
    const partial = operator === 'partialDeepStrictEqual';
    ({ text, skipped } = differenceText(difference(a, b, actual !== null && typeof actual === 'object'), partial, c));
    if (partial) header = `${c.gray}${c.on ? '' : '+ '}actual${c.white} ${c.red}- expected${c.white}`;
  }
  return `${message || TITLES[operator]}\n${header}${skipped ? '\n... Skipped lines' : ''}\n${text}\n`;
};
const WITH_DIFFERENCE = new Set(['deepStrictEqual', 'strictEqual', 'partialDeepStrictEqual']);
const generated = (actual, expected, operator, diff) => {
  if (operator === 'notDeepStrictEqual' || operator === 'notStrictEqual') {
    const title = TITLES[operator === 'notStrictEqual' && ((typeof actual === 'object' && actual !== null) || typeof actual === 'function') ? 'notStrictEqualObject' : operator];
    let lines = shown(actual).split('\n');
    if (lines.length > 50 && diff !== 'full') { const c = palette(); lines = [...lines.slice(0, 46), `${c.blue}...${c.white}`]; }
    return lines.length === 1 ? `${title}${lines[0].length > 5 ? '\n\n' : ' '}${lines[0]}` : `${title}\n\n${lines.join('\n')}\n`;
  }
  const full = diff === 'full', first = shown(actual), second = shown(expected);
  if (operator === 'notDeepEqual' && first === second) return full ? `${TITLES[operator]}\n\n${first}` : cut(`${TITLES[operator]}\n\n${first}`, 1024, 1021);
  const a = full ? first : cut(first, 512, 509), b = full ? second : cut(second, 512, 509);
  if (operator === 'deepEqual') return `${TITLES[operator]}\n\n${a}\n\nshould loosely deep-equal\n\n${b}`;
  if (operator === 'notDeepEqual') return `${TITLES.notDeepEqualUnequal}\n\n${a}\n\nshould not loosely deep-equal\n\n${b}`;
  return `${a} ${operator} ${b}`;
};
// An error as one can compare it: without its stack.
const bareError = (error) => {
  const copy = Object.assign(Object.create(Object.getPrototypeOf(error)), error);
  Object.defineProperty(copy, 'message', { value: error.message });
  if (Object.hasOwn(error, 'cause')) Object.defineProperty(copy, 'cause', { value: isError(error.cause) ? bareError(error.cause) : error.cause });
  return copy;
};
const shortened = (text) => { const lines = text.split('\n'); return lines.length > 10 ? `${lines.slice(0, 10).join('\n')}\n...` : cut(text, 512, 512); };
class AssertionError extends Error {
  constructor(options) {
    check.object(options, 'options');
    const { message, operator, stackStartFn, stackStartFunction, details, diff = 'simple' } = options;
    let { actual, expected } = options, text;
    if (message !== null && message !== undefined) text = WITH_DIFFERENCE.has(operator) ? compared(actual, expected, operator, message, diff) : String(message);
    else {
      if (actual instanceof Error && expected instanceof Error) [actual, expected] = [bareError(actual), bareError(expected)];
      text = WITH_DIFFERENCE.has(operator) ? compared(actual, expected, operator, undefined, diff) : generated(actual, expected, operator, diff);
    }
    super(text);
    this.generatedMessage = !message;
    Object.defineProperty(this, 'name', { value: 'AssertionError', enumerable: false, writable: true, configurable: true });
    this.code = 'ERR_ASSERTION';
    this.actual = details ? undefined : actual;
    this.expected = details ? undefined : expected;
    this.operator = details ? undefined : operator;
    for (const [i, one] of details?.entries() ?? []) Object.assign(this, { [`message ${i}`]: one.message, [`actual ${i}`]: one.actual, [`expected ${i}`]: one.expected, [`operator ${i}`]: one.operator, [`stack trace ${i}`]: one.stack });
    Error.captureStackTrace(this, stackStartFn || stackStartFunction);
    this.diff = diff;
  }
  toString() { return `${this.name} [${this.code}]: ${this.message}`; }
  [inspect.custom](depth, options) {
    const { actual, expected } = this;
    if (typeof actual === 'string') this.actual = shortened(actual);
    if (typeof expected === 'string') this.expected = shortened(expected);
    try { return inspect(this, { ...options, customInspect: false, depth: 0 }); } finally { this.actual = actual; this.expected = expected; }
  }
}

// ---- Failing
// `message` holds what the program gave: nothing, a text with its values, an error, or a function that makes the text.
const fail = ({ message, generatedMessage, ...options }) => {
  const [first, ...rest] = message;
  let text;
  const extra = (what) => { if (rest.length) throw check.make(TypeError, 'ERR_AMBIGUOUS_ARGUMENT', `The "message" argument is ambiguous. The error message ${what} has trailing arguments that would be ignored.`); };
  if (typeof first === 'string') text = rest.length ? format(...message) : first;
  else if (isError(first)) { extra(`was passed as error object "${Error.prototype.toString.call(first)}"`); throw first; } else if (typeof first === 'function') {
    extra(`with function "${first.name || 'anonymous'}"`);
    try { text = first(options.actual, options.expected); } catch { /* then the usual one */ }
    if (typeof text !== 'string') text = undefined;
  } else if (message.length && first !== undefined) throw check.invalidType('message', ['string', 'function'], first);
  const error = new AssertionError({ ...options, message: text });
  if (generatedMessage !== undefined) error.generatedMessage = generatedMessage;
  throw error;
};
// The call as it stands in the program, for assert(x) without a message; only its first line, as in Node.
const WRAPPER = 61; // what is before a CommonJS file on its first line (kCommonJSStart in host/global.cpp)
const sourceOf = (caller) => {
  const at = {}, limit = Error.stackTraceLimit;
  try { Error.stackTraceLimit = 1; Error.captureStackTrace(at, caller); } finally { Error.stackTraceLimit = limit; }
  const [, file, row, column] = /^(?:.*@)?(?:file:\/\/)?(\/.*):(\d+):(\d+)$/.exec(String(at.stack).split('\n')[0]) ?? [];
  if (!file) return undefined;
  let line;
  try { line = require('fs').readFileSync(file, 'utf8').split('\n')[row - 1]; } catch { return undefined; }
  if (line === undefined) return undefined;
  const open = line[column - 1] === '(' ? column - 1 : row === '1' && line[column - 1 - WRAPPER] === '(' ? column - 1 - WRAPPER : line.lastIndexOf('(', column - 1);
  if (open < 0) return undefined;
  const text = line.slice(line.slice(0, open).search(/[\w$.?\u0080-\uffff]*$/)).trimStart();
  // To the bracket that closes the call; brackets in texts do not count.
  let depth = 0;
  for (const { 0: part, index } of text.matchAll(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\/\/.*|\/\*.*?\*\/|[()]/g)) {
    if (part === '(') depth++; else if (part === ')' && !--depth) return text.slice(0, index + 1);
  }
  return text;
};
const truthy = (caller, args) => {
  if (args[0]) return;
  const given = args.length > 1 && args[1] !== undefined && args[1] !== null;
  let message = args.slice(1);
  if (!args.length) message = ['No value argument passed to `assert.ok()`'];
  else if (!given) { const source = sourceOf(caller)?.replace(/[\0-\x08\v\f\x0e-\x1f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`); message = [source ? `The expression evaluated to a falsy value:\n\n  ${source}\n` : 'The expression evaluated to a falsy value']; }
  fail({ actual: args[0], expected: true, message, operator: '==', stackStartFn: caller, generatedMessage: !given });
};

// ---- What was thrown
const NOTHING = {};
class Comparison {
  constructor(from, keys, actual) { for (const key of keys) if (key in from) this[key] = actual && typeof actual[key] === 'string' && kindOf(from[key]) === 'RegExp' && from[key].exec(actual[key]) !== null ? actual[key] : from[key]; }
}
const asExpected = (actual, expected, message, caller, diff) => {
  const operator = caller.name, wrong = (text) => fail({ actual, expected, message: [message || text], operator, stackStartFn: caller, diff, generatedMessage: !message });
  if (kindOf(expected) === 'RegExp') { if (expected.exec(String(actual)) === null) wrong(`The input did not match the regular expression ${inspect(expected)}. Input:\n\n${inspect(String(actual))}\n`); } else if (typeof expected !== 'function') {
    if (typeof actual !== 'object' || actual === null) throw Object.assign(new AssertionError({ actual, expected, message, operator: 'deepStrictEqual', stackStartFn: caller, diff }), { operator });
    const keys = Object.keys(expected);
    if (expected instanceof Error) keys.push('name', 'message');
    else if (!keys.length) throw check.invalidValue('error', expected, 'may not be an empty object');
    for (const key of keys) {
      if (typeof actual[key] === 'string' && kindOf(expected[key]) === 'RegExp' && expected[key].exec(actual[key]) !== null) continue;
      if (key in actual && isDeepEqual(actual[key], expected[key])) continue;
      if (message) wrong();
      throw Object.assign(new AssertionError({ actual: new Comparison(actual, keys), expected: new Comparison(expected, keys, actual), operator: 'deepStrictEqual', stackStartFn: caller, diff }), { actual, expected, operator });
    }
  } else if (expected.prototype !== undefined && actual instanceof expected) return;
  else if (Object.prototype.isPrototypeOf.call(Error, expected)) {
    let text = `The error is expected to be an instance of "${expected.name}". Received `;
    if (isError(actual)) {
      const name = actual.constructor?.name || actual.name;
      text += (expected.name === name ? 'an error with identical name but a different prototype.' : `"${name}"`) + (actual.message ? `\n\nError message:\n\n${actual.message}` : '');
    } else text += `"${inspect(actual, { depth: -1 })}"`;
    wrong(text);
  } else {
    const answer = expected.call({}, actual);
    if (answer !== true) wrong(`The ${expected.name ? `"${expected.name}" ` : ''}validation function is expected to return "true". Received ${inspect(answer)}${isError(actual) ? `\n\nCaught error:\n\n${errorTitle(actual)}` : ''}`);
  }
};
const expectsError = (caller, actual, args, diff) => {
  let [expected, message] = args;
  if (typeof expected === 'string') {
    if (args.length === 2) throw check.invalidType('error', ['Object', 'Error', 'Function', 'RegExp'], expected);
    const ambiguous = (text) => check.make(TypeError, 'ERR_AMBIGUOUS_ARGUMENT', `The "error/message" argument is ambiguous. ${text} is identical to the message.`);
    if (typeof actual === 'object' && actual !== null) { if (actual.message === expected) throw ambiguous(`The error message "${actual.message}"`); } else if (actual === expected) throw ambiguous(`The error "${actual}"`);
    [expected, message] = [undefined, expected];
  } else if (expected !== null && expected !== undefined && typeof expected !== 'object' && typeof expected !== 'function') throw check.invalidType('error', ['Object', 'Error', 'Function', 'RegExp'], expected);
  if (actual === NOTHING) fail({ actual: undefined, expected, operator: caller.name, message: [`Missing expected ${caller.name === 'rejects' ? 'rejection' : 'exception'}${expected?.name ? ` (${expected.name})` : ''}${message ? `: ${message}` : '.'}`], stackStartFn: caller, diff });
  if (expected) asExpected(actual, expected, message, caller, diff);
};
const matchesError = (actual, expected) => {
  if (kindOf(expected) === 'RegExp') return expected.exec(String(actual)) !== null;
  if (typeof expected !== 'function') throw check.invalidType('expected', ['Function', 'RegExp'], expected);
  if (expected.prototype !== undefined && actual instanceof expected) return true;
  return !Object.prototype.isPrototypeOf.call(Error, expected) && expected.call({}, actual) === true;
};
const expectsNoError = (caller, actual, [expected, message], diff) => {
  if (actual === NOTHING) return;
  if (typeof expected === 'string') [expected, message] = [undefined, expected];
  if (!expected || matchesError(actual, expected)) fail({ actual, expected, operator: caller.name, message: [`Got unwanted ${caller.name === 'doesNotReject' ? 'rejection' : 'exception'}${message ? `: ${message}` : '.'}\nActual message: "${actual?.message}"`], stackStartFn: caller, diff });
  throw actual;
};
const thrownBy = (run) => { check.function(run, 'fn'); try { run(); } catch (error) { return error; } return NOTHING; };
const isPromise = (value) => kindOf(value) === 'Promise' || (value !== null && typeof value === 'object' && typeof value.then === 'function' && typeof value.catch === 'function');
const rejectionOf = async (promise) => {
  if (typeof promise === 'function') {
    const made = promise();
    if (!isPromise(made)) throw check.make(TypeError, 'ERR_INVALID_RETURN_VALUE', `Expected instance of Promise to be returned from the "promiseFn" function but got ${made?.constructor?.name ? `an instance of ${made.constructor.name}` : made === null || made === undefined || typeof made === 'object' ? inspect(made, { depth: -1 }) : `type ${typeof made} (${inspect(made)})`}.`);
    promise = made;
  } else if (!isPromise(promise)) throw check.invalidType('promiseFn', ['Function', 'Promise'], promise);
  try { await promise; } catch (error) { return error; }
  return NOTHING;
};

// ---- The functions
const settings = new WeakMap(); // of an Assert
const compare = (name, holds, operator = name) => ({ [name](actual, expected, ...message) {
  if (arguments.length < 2) throw check.missing('actual', 'expected');
  if (!holds(actual, expected, settings.get(this))) fail({ actual, expected, message, operator, stackStartFn: functions[name], diff: settings.get(this)?.diff });
} });
const isLoose = (a, b) => a == b || (a !== a && b !== b), isStrict = (a, b, own) => isDeepEqual(a, b, own?.skipPrototype ? 'bare' : 'strict');
const matching = (name, wanted) => ({ [name](text, pattern, ...message) {
  if (kindOf(pattern) !== 'RegExp') throw check.invalidType('regexp', 'RegExp', pattern);
  if (typeof text === 'string' && (pattern.exec(text) !== null) === wanted) return;
  const usual = !message.length;
  message[0] ||= typeof text !== 'string' ? `The "string" argument must be of type string. Received type ${typeof text} (${inspect(text)})` : `${wanted ? 'The input did not match the regular expression ' : 'The input was expected to not match the regular expression '}${inspect(pattern)}. Input:\n\n${inspect(text)}\n`;
  fail({ actual: text, expected: pattern, message, operator: name, stackStartFn: functions[name], diff: settings.get(this)?.diff, generatedMessage: usual });
} });
const functions = {
  ok: function ok(...args) { truthy(ok, args); },
  fail: function fail(message) {
    if (isError(message)) throw message;
    throw Object.assign(new AssertionError({ operator: 'fail', stackStartFn: fail, message: message === undefined ? 'Failed' : message, diff: settings.get(this)?.diff }), message === undefined && { generatedMessage: true });
  },
  ...compare('equal', isLoose, '=='), ...compare('notEqual', (a, b) => !isLoose(a, b), '!='),
  ...compare('deepEqual', (a, b) => isDeepEqual(a, b, 'loose')), ...compare('notDeepEqual', (a, b) => !isDeepEqual(a, b, 'loose')),
  ...compare('deepStrictEqual', isStrict), ...compare('notDeepStrictEqual', (a, b, own) => !isStrict(a, b, own)),
  ...compare('strictEqual', (a, b) => Object.is(a, b)), ...compare('notStrictEqual', (a, b) => !Object.is(a, b)),
  ...compare('partialDeepStrictEqual', (a, b) => isDeepEqual(a, b, 'partial')),
  ...matching('match', true), ...matching('doesNotMatch', false),
  throws: function throws(run, ...args) { expectsError(throws, thrownBy(run), args, settings.get(this)?.diff); },
  rejects: async function rejects(promise, ...args) { expectsError(rejects, await rejectionOf(promise), args, settings.get(this)?.diff); },
  doesNotThrow: function doesNotThrow(run, ...args) { expectsNoError(doesNotThrow, thrownBy(run), args, settings.get(this)?.diff); },
  doesNotReject: async function doesNotReject(promise, ...args) { expectsNoError(doesNotReject, await rejectionOf(promise), args, settings.get(this)?.diff); },
  ifError: function ifError(value) {
    if (value === null || value === undefined) return;
    const text = typeof value === 'object' && typeof value.message === 'string' ? (!value.message && value.constructor ? value.constructor.name : value.message) : inspect(value);
    const error = new AssertionError({ actual: value, expected: null, operator: 'ifError', message: `ifError got unwanted exception: ${text}`, stackStartFn: ifError, diff: settings.get(this)?.diff });
    // Where the error came from is worth more than where it was found.
    if (typeof value.stack === 'string' && value.stack) {
      const lines = value.stack.split('\n'), own = error.stack.split('\n'), common = own.findIndex((line) => lines.includes(line));
      error.stack = [...own.slice(0, common < 0 ? own.length : common), ...lines].join('\n');
    }
    throw error;
  },
};
// The same functions with other settings.
function Assert(options) {
  if (!new.target) throw check.make(TypeError, 'ERR_CONSTRUCT_CALL_REQUIRED', "Class constructor Assert cannot be invoked without `new`");
  options = { __proto__: null, strict: true, skipPrototype: false, ...options };
  if (options.diff !== undefined) check.oneOf(options.diff, 'options.diff', ['simple', 'full']);
  settings.set(this, options);
  this.AssertionError = AssertionError;
  if (options.strict) for (const [name, other] of Object.entries(STRICT)) this[name] = this[other];
}
const STRICT = { equal: 'strictEqual', deepEqual: 'deepStrictEqual', notEqual: 'notStrictEqual', notDeepEqual: 'notDeepStrictEqual' };
Object.assign(Assert.prototype, functions);
function assert(...args) { truthy(assert, args); }
function strict(...args) { truthy(strict, args); }
Object.assign(assert, { AssertionError }, functions, { Assert });
Object.assign(strict, assert, Object.fromEntries(Object.entries(STRICT).map(([name, other]) => [name, functions[other]])));
assert.strict = strict.strict = strict;
module.exports = assert;
