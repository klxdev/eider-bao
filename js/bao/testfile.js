// Runs one test file: `bao test` (js/bao/runner.js) starts a process for each. The options are the
// last argument, as JSON; the result goes to a file of its own.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const api = require('bao:test');
const { state, fullName, real, useRealTimers } = api.internals;
const [file, json] = process.argv.slice(2), options = JSON.parse(json);
const paint = (code, text) => (options.color ? `\x1b[${code}m${text}\x1b[0m` : text);
const print = (text) => process.stderr.write(`${text}\n`);
state.file = file;
globalThis.__bao_internal.testFile = file;
if (options.timeout) state.defaultTimeout = options.timeout;
const { describe, test, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest, vi, xit, xtest, xdescribe, fit, fdescribe } = api;
Object.assign(globalThis, { describe, test, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest, vi, xit, xtest, xdescribe, fit, fdescribe });
process.env.NODE_ENV ??= 'test';

const snapshotFile = path.join(path.dirname(file), '__snapshots__', `${path.basename(file)}.snap`);
const loadSnapshots = () => {
  const saved = new Map();
  let text = '';
  try { text = fs.readFileSync(snapshotFile, 'utf8'); } catch {}
  // exports[`name 1`] = `value`; with the text on its own lines when it has several.
  const unescape = (s) => s.replace(/\\([`\\$])/g, '$1');
  for (const [, key, value] of text.matchAll(/^exports\[`((?:[^`\\]|\\.)*)`\] = `((?:[^`\\]|\\.)*)`;$/gms)) {
    const plain = unescape(value);
    saved.set(unescape(key), plain.startsWith('\n') && plain.endsWith('\n') ? plain.slice(1, -1) : plain);
  }
  return { saved, used: new Set(), inline: [], added: 0, updated: 0, removed: 0, changed: false, update: options.update, create: !options.ci || options.update };
};
const escape = (text) => text.replace(/[`\\]|\$(?=\{)/g, '\\$&');
const saveSnapshots = (all) => {
  const { snapshots } = state;
  if (options.update && all) for (const key of [...snapshots.saved.keys()]) if (!snapshots.used.has(key)) { snapshots.saved.delete(key); snapshots.removed++; snapshots.changed = true; }
  if (snapshots.changed) {
    if (snapshots.saved.size) {
      fs.mkdirSync(path.dirname(snapshotFile), { recursive: true });
      const parts = [...snapshots.saved].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, text]) => `exports[\`${escape(key)}\`] = \`${text.includes('\n') ? `\n${escape(text)}\n` : escape(text)}\`;\n`);
      fs.writeFileSync(snapshotFile, `// Bao Snapshot v1, in Jest's format\n\n${parts.join('\n')}`);
    } else fs.rmSync(snapshotFile, { force: true });
  }
  // From the last to the first, so that the places before stay right.
  const files = Map.groupBy(snapshots.inline.filter(({ at }) => at), ({ at }) => at.file);
  for (const [name, edits] of files) {
    let text = fs.readFileSync(name, 'utf8');
    const starts = [0];
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
    const seen = new Set();
    for (const { name: matcher, text: value, at } of edits.sort((a, b) => b.at.line - a.at.line || b.at.column - a.at.column)) {
      if (seen.has(`${at.line}:${at.column}`)) continue;
      seen.add(`${at.line}:${at.column}`);
      const from = starts[at.line - 1], call = Math.max(text.lastIndexOf(`${matcher}(`, from + at.column + matcher.length), text.indexOf(`${matcher}(`, from));
      if (call < from) continue;
      const open = call + matcher.length + 1, old = /^\s*(?:`(?:[^`\\]|\\.)*`|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')?\s*,?\s*\)/.exec(text.slice(open));
      if (!old) continue;
      const indent = /^\s*/.exec(text.slice(starts[at.line - 1]))[0].replace(/\n/g, '');
      const literal = value.includes('\n') ? `\`\n${escape(value).split('\n').map((line) => (line ? `${indent}  ${line}` : line)).join('\n')}\n${indent}\`` : `\`${escape(value)}\``;
      text = `${text.slice(0, open)}${literal})${text.slice(open + old[0].length)}`;
    }
    fs.writeFileSync(name, text);
  }
};

const result = { file, tests: [], pass: 0, fail: 0, skip: 0, todo: 0, asserted: 0, error: false };
let bail = false;
const time = (ms) => paint(2, `[${ms.toFixed(2)}ms]`);
// The error, with the lines of the test file around the place it came from.
const explain = (error) => {
  if (!(error instanceof Error)) return `  ${paint(31, 'thrown')}: ${api.internals.format(error)}`;
  const own = String(error.stack ?? '').split('\n').filter((line) => !/@(?:bao:|node:)|^@?\[native code\]|native code\]$/.test(line) && line);
  const place = own.map((line) => /@?(\/[^@]*):(\d+):(\d+)$/.exec(line)).find((found) => found && !found[1].includes('/node_modules/'));
  let out = '';
  if (place) {
    try {
      const [, name, row, column] = place, lines = fs.readFileSync(name, 'utf8').split('\n'), n = Number(row);
      for (let i = Math.max(1, n - 3); i <= n; i++) out += `${paint(2, `${String(i).padStart(4)} |`)} ${lines[i - 1]}\n`;
      out += `${' '.repeat(Number(column) + 6)}${paint(31, '^')}\n`;
    } catch {}
  }
  const shown = error.name === 'AssertionError' ? error.message : `${error.name}: ${error.message}`;
  const colored = shown.split('\n').map((line) => (/^- |^Expected/.test(line) ? paint(32, line) : /^\+ |^Received|^Thrown/.test(line) ? paint(31, line) : line)).join('\n');
  out += `${paint(31, 'error')}: ${colored}\n`;
  for (const line of own.slice(0, 8)) {
    const [, name, where] = /^(.*?)@?(\/.*)$/.exec(line) ?? [, '', line];
    out += paint(2, `      at ${name || '<anonymous>'} (${path.relative(options.cwd, where) || where})\n`);
  }
  if (error.cause) out += `  caused by:\n${explain(error.cause)}`;
  return out.trimEnd();
};
const limited = (run, ms, what) => new Promise((resolve, reject) => {
  const timer = ms > 0 && ms !== Infinity ? real.setTimeout(() => reject(new Error(`${what} took longer than ${ms} ms`)), ms) : undefined;
  const over = (settle) => (value) => { real.clearTimeout(timer); settle(value); };
  Promise.try(run).then(over(resolve), over(reject));
});
// A function with a parameter gets a callback to say that it is done.
const call = (body, ms, what) => limited(() => (body.length ? new Promise((resolve, reject) => { const done = (error) => (error ? reject(error instanceof Error ? error : new Error(String(error))) : resolve()); done.fail = done; const got = body(done); if (typeof got?.then === 'function') got.then(undefined, reject); }) : body()), ms, what);
const hooksOf = (block, kind) => { const list = []; for (let at = block; at; at = at.parent) list[kind === 'beforeEach' ? 'unshift' : 'push'](...(kind === 'beforeEach' ? at.hooks[kind] : at.hooks[kind].toReversed())); return list; };
const inherited = (one, name) => { for (let at = one; at; at = at.parent) if (at[name] !== undefined) return at[name]; return undefined; };
const hasOnly = (one) => one.only || one.children?.some(hasOnly);
const underOnly = (one) => { for (let at = one; at; at = at.parent) if (at.only) return !one.children || !one.children.some(hasOnly) || at !== one; return false; };
const wanted = (one) => (!state.only || (options.onlyInFile !== false && (underOnly(one) || hasOnly(one)))) && (!options.pattern || (one.test ? new RegExp(options.pattern).test(fullName(one)) : one.children.some(wanted)));

const attempt = async (one) => {
  const context = { finished: [], soft: [], expected: undefined, name: one.name, parent: one.parent }, ms = inherited(one, 'timeout') ?? state.defaultTimeout;
  let error;
  state.test = context;
  const before = state.asserted;
  try {
    for (const hook of hooksOf(one.parent, 'beforeEach')) await call(hook.body, hook.timeout ?? ms, 'beforeEach');
    await call(one.body, ms, 'the test');
    if (typeof context.expected === 'number' && state.asserted - before !== context.expected) throw new Error(`expected ${context.expected} assertions, but there were ${state.asserted - before}`);
    if (context.expected === true && state.asserted === before) throw new Error('expected at least one assertion');
    if (context.soft.length) throw context.soft.length === 1 ? context.soft[0] : new AggregateError(context.soft, context.soft.map(({ message }) => message).join('\n\n'));
  } catch (thrown) { error = { thrown }; }
  for (const body of [...context.finished.map((body) => ({ body })), ...hooksOf(one.parent, 'afterEach')]) {
    try { await call(body.body, body.timeout ?? ms, 'afterEach'); } catch (thrown) { error ??= { thrown }; }
  }
  state.test = null;
  if (one.failing) return error ? undefined : { thrown: new Error('this test is marked as failing, but it passed') };
  return error;
};
const report = (one, status, ms, error) => {
  const names = [];
  for (let at = one; at; at = at.parent) if (at.name) names.unshift(at.name);
  const title = names.join(paint(2, ' > '));
  result[status]++;
  result.tests.push({ name: names, status, ms, ...(error && { error: String(error.thrown?.stack ? `${error.thrown.name}: ${error.thrown.message}\n${error.thrown.stack.split('\n').filter((line) => !/node:bao:|native code\]$/.test(line)).join('\n')}` : error.thrown) }) });
  if (error) print(explain(error.thrown));
  if (status === 'skip' && (options.pattern || state.only)) return;
  if (options.dots && status !== 'fail') return void process.stderr.write('.');
  print(`${{ pass: paint(32, '✓'), fail: paint(31, '✗'), skip: paint(33, '»'), todo: paint(35, '✎') }[status]} ${title}${ms === undefined ? '' : ` ${time(ms)}`}`);
};
const runTest = async (one) => {
  if (one.todo && !(options.todo && one.body)) return report(one, 'todo');
  if (inherited(one, 'skip') || bail || !wanted(one)) return report(one, 'skip');
  const start = real.now();
  let error;
  for (let again = 0; again <= (one.repeats ?? 0) && !error; again++) {
    for (let tries = 0; tries <= (one.retry ?? options.retry ?? 0); tries++) { error = await attempt(one); if (!error) break; }
  }
  report(one, error ? 'fail' : 'pass', real.now() - start, error);
  if (error && options.bail && result.fail >= options.bail) bail = true;
};
const testsIn = (block) => block.children.some((one) => (one.test ? !one.todo && !inherited(one, 'skip') && wanted(one) : testsIn(one)));
const runBlock = async (block) => {
  const active = testsIn(block);
  let failed;
  if (active) for (const hook of block.hooks.beforeAll) {
    try { await call(hook.body, hook.timeout ?? state.defaultTimeout, 'beforeAll'); } catch (thrown) { failed = { thrown }; break; }
  }
  if (failed) {
    print(explain(failed.thrown));
    const all = (one) => (one.test ? (wanted(one) && !inherited(one, 'skip') ? report(one, 'fail', 0) : report(one, 'skip')) : one.children.forEach(all));
    all(block);
    if (!result.fail) result.fail++;
  } else for (const one of block.children) await (one.test ? runTest(one) : runBlock(one));
  if (active) for (const hook of block.hooks.afterAll.toReversed()) {
    try { await call(hook.body, hook.timeout ?? state.defaultTimeout, 'afterAll'); } catch (thrown) { print(explain(thrown)); result.fail++; }
  }
};
const loose = (error) => {
  if (state.test) state.test.soft.push(error);
  else { print(`${explain(error)}\n${paint(31, 'error')}: outside of a test`); result.fail++; result.error = true; }
};
process.on('uncaughtException', loose);
process.on('unhandledRejection', loose);
const finish = () => {
  useRealTimers();
  try { saveSnapshots(!options.pattern && !state.only && !result.fail); } catch (error) { loose(error); }
  const { added, updated, removed } = state.snapshots;
  Object.assign(result, { asserted: state.asserted, snapshots: { added, updated, removed } });
  if (options.coverage) result.coverage = require('bao:coverage').measure(__bao_coverage(), options.cwd);
  fs.writeFileSync(options.report, JSON.stringify(result));
  process.exit(result.fail ? 1 : 0);
};

state.snapshots = loadSnapshots();
const load = async () => {
  try {
    for (const one of options.preload) await import(pathToFileURL(path.resolve(one)).href);
    await import(pathToFileURL(file).href);
  } catch (error) {
    print(explain(error));
    result.fail++;
    result.error = true;
    return finish();
  }
  if (options.only && !state.only) options.pattern = '(?!)';
  await runBlock(state.root);
  finish();
};
load();
