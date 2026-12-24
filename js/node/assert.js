// node:assert
const { inspect } = require('util');
const { isDeepEqual, isPartialDeepEqual, check } = globalThis.__bao_internal;
class AssertionError extends Error {
  constructor({ message, actual, expected, operator } = {}) {
    super(message === undefined ? `${inspect(actual)} ${operator} ${inspect(expected)}` : String(message));
    this.generatedMessage = message === undefined;
    this.code = 'ERR_ASSERTION';
    this.actual = actual;
    this.expected = expected;
    this.operator = operator;
  }
  get name() { return 'AssertionError'; }
}
const TITLES = {
  strictEqual: 'Expected values to be strictly equal:', deepStrictEqual: 'Expected values to be strictly deep-equal:', notStrictEqual: 'Expected "actual" to be strictly unequal to:',
  equal: 'Expected values to be loosely equal:', deepEqual: 'Expected values to be loosely deep-equal:', notDeepStrictEqual: 'Expected "actual" not to be strictly deep-equal to:',
};
const compare = (operator, holds) => (actual, expected, message) => {
  if (holds(actual, expected)) return;
  if (message instanceof Error) throw message;
  const generated = message === undefined;
  if (generated) message = `${TITLES[operator] ?? `The values fail ${operator}:`}\n\n${inspect(actual)} ${operator.startsWith('not') ? '==' : '!=='} ${inspect(expected)}\n`;
  throw Object.assign(new AssertionError({ message, actual, expected, operator }), { generatedMessage: generated });
};
const ok = (value, message) => {
  if (value) return;
  if (message instanceof Error) throw message;
  throw Object.assign(new AssertionError({ message: message ?? 'The expression evaluated to a falsy value', actual: value, expected: true, operator: '==' }), { generatedMessage: message === undefined });
};
// Whether what was thrown is what `expected` describes: a class, a pattern, a function or an object.
const matches = (error, expected, message, operator) => {
  if (expected === undefined) return;
  const wrong = () => { throw message instanceof Error ? message : Object.assign(new AssertionError({ message: message ?? `The error is not the expected one:\n\n${inspect(error)}`, actual: error, expected, operator }), { generatedMessage: message === undefined }); };
  if (expected instanceof RegExp) { if (!expected.test(String(error))) wrong(); }
  else if (typeof expected === 'function') {
    if (expected.prototype !== undefined && error instanceof expected) return;
    if (expected === Error || Error.isPrototypeOf(expected)) throw error;
    if (expected.call({}, error) !== true) wrong();
  } else for (const key of [...Object.keys(expected), ...(expected instanceof Error ? ['name', 'message'] : [])]) {
    if (expected[key] instanceof RegExp && typeof error?.[key] === 'string' ? !expected[key].test(error[key]) : !isDeepEqual(error?.[key], expected[key])) wrong();
  }
};
const split = (expected, message) => (typeof expected === 'string' ? [undefined, expected] : [expected, message]);
const nothing = (operator, message) => { throw message instanceof Error ? message : new AssertionError({ message: `Missing expected ${operator === 'rejects' ? 'rejection' : 'exception'}${message ? `: ${message}` : '.'}`, operator }); };
const throws = (run, expected, message) => {
  [expected, message] = split(expected, message);
  let error, thrown = false;
  try { run(); } catch (e) { error = e; thrown = true; }
  if (!thrown) nothing('throws', message);
  matches(error, expected, message, 'throws');
};
const rejects = async (promise, expected, message) => {
  [expected, message] = split(expected, message);
  let error, thrown = false;
  try { await (typeof promise === 'function' ? promise() : promise); } catch (e) { error = e; thrown = true; }
  if (!thrown) nothing('rejects', message);
  matches(error, expected, message, 'rejects');
};
const unwanted = (error, message, operator) => new AssertionError({ message: `Got unwanted ${operator === 'doesNotReject' ? 'rejection' : 'exception'}${message ? `: ${message}` : '.'}\nActual message: "${error?.message}"`, actual: error, operator });
const functions = {
  ok, fail(message = 'Failed') { throw message instanceof Error ? message : new AssertionError({ message, operator: 'fail' }); },
  equal: compare('equal', (a, b) => a == b || (a !== a && b !== b)), notEqual: compare('notEqual', (a, b) => !(a == b || (a !== a && b !== b))),
  strictEqual: compare('strictEqual', Object.is), notStrictEqual: compare('notStrictEqual', (a, b) => !Object.is(a, b)),
  deepEqual: compare('deepEqual', (a, b) => isDeepEqual(a, b, true)), notDeepEqual: compare('notDeepEqual', (a, b) => !isDeepEqual(a, b, true)),
  deepStrictEqual: compare('deepStrictEqual', (a, b) => isDeepEqual(a, b)), notDeepStrictEqual: compare('notDeepStrictEqual', (a, b) => !isDeepEqual(a, b)),
  partialDeepStrictEqual: compare('partialDeepStrictEqual', (a, b) => isPartialDeepEqual(a, b)),
  match: compare('match', (text, pattern) => typeof text === 'string' && pattern.test(text)), doesNotMatch: compare('doesNotMatch', (text, pattern) => typeof text !== 'string' || !pattern.test(text)),
  throws, rejects,
  doesNotThrow(run, expected, message) { try { return run(); } catch (error) { throw unwanted(error, split(expected, message)[1], 'doesNotThrow'); } },
  async doesNotReject(promise, expected, message) { try { await (typeof promise === 'function' ? promise() : promise); } catch (error) { throw unwanted(error, split(expected, message)[1], 'doesNotReject'); } },
  ifError(value) { if (value !== null && value !== undefined) throw new AssertionError({ message: `ifError got unwanted exception: ${value?.message ?? inspect(value)}`, actual: value, expected: null, operator: 'ifError' }); },
};
const strict = Object.assign((...args) => ok(...args), functions, { equal: functions.strictEqual, notEqual: functions.notStrictEqual, deepEqual: functions.deepStrictEqual, notDeepEqual: functions.notDeepStrictEqual, AssertionError });
strict.strict = strict;
// The same functions with other settings.
class Assert {
  constructor(options = {}) {
    check.object(options, 'options');
    if (options.diff !== undefined) check.oneOf(options.diff, 'options.diff', ['simple', 'full']);
    const { ok: truthy, ...rest } = options.strict === false ? functions : strict;
    Object.assign(this, { AssertionError, ok: truthy }, rest);
    delete this.strict;
  }
}
module.exports = Object.assign((...args) => ok(...args), functions, { AssertionError, Assert: globalThis.__bao_internal.callable(Assert), strict });
