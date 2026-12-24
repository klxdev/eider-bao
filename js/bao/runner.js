// `bao test`: finds the test files, runs each in a process of its own, several at a time, and
// prints what they print, one file after the other.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const USAGE = `usage: bao test [options] [<part of a path>...]

Runs *.test.*, *.spec.*, *_test.* and *_spec.* files (ts, tsx, js, jsx, mts, mjs, cts, cjs).

  -t, --test-name-pattern <regex>  Only tests whose full name matches
  -u, --update-snapshots           Writes snapshots again, and removes those not used
  --timeout <ms>                   How long a test may take (5000)
  --bail[=<n>]                     Stops after n failures (1)
  --retry <n>                      Tries a failing test again, up to n times
  --todo                           Runs the tests marked as todo as well
  --only                           Runs only tests marked with .only, in every file
  --preload <file>                 Loads a file before each test file; may be repeated
  --concurrency <n>                How many files to run at a time (the number of CPUs)
  --coverage                       Reports which lines ran
  --coverage-reporter <text|lcov>  How; lcov writes coverage/lcov.info
  --reporter <dots|junit>          Another form of output; junit needs --reporter-outfile <file>
  --ci                             Does not write new snapshots (also when CI is set)
  --pass-with-no-tests             No test files is not an error
  --watch                          Runs again when a loaded file changes`;

const args = process.argv.slice(2);
const cwd = process.cwd();
const options = { cwd, preload: [], ci: !!process.env.CI && process.env.CI !== 'false', color: !process.env.NO_COLOR && (!!process.env.FORCE_COLOR || !!process.stderr.isTTY) };
const names = [], reporters = [];
let concurrency = Math.max(1, os.availableParallelism?.() ?? os.cpus().length), empty = false, outfile;
const stop = (text) => { process.stderr.write(`error: ${text}\n`); process.exit(2); };
for (let i = 0; i < args.length; i++) {
  const [flag, given] = args[i].startsWith('--') && args[i].includes('=') ? [args[i].slice(0, args[i].indexOf('=')), args[i].slice(args[i].indexOf('=') + 1)] : [args[i]];
  const value = () => given ?? args[++i] ?? stop(`${flag} needs a value`);
  const number = () => { const n = Number(value()); return Number.isFinite(n) && n >= 0 ? n : stop(`${flag} needs a number`); };
  if (flag === '-h' || flag === '--help') { console.log(USAGE); process.exit(0); }
  else if (flag === '-t' || flag === '--test-name-pattern') { options.pattern = value(); try { new RegExp(options.pattern); } catch (error) { stop(error.message); } }
  else if (flag === '-u' || flag === '--update-snapshots') options.update = true;
  else if (flag === '--timeout') options.timeout = number();
  else if (flag === '--bail') options.bail = given === undefined ? 1 : number();
  else if (flag === '--retry') options.retry = number();
  else if (flag === '--todo') options.todo = true;
  else if (flag === '--only') options.only = true;
  else if (flag === '--preload') options.preload.push(value());
  else if (flag === '--concurrency') concurrency = Math.max(1, number());
  else if (flag === '--coverage') options.coverage = true;
  else if (flag === '--coverage-reporter') { reporters.push(value()); options.coverage = true; }
  else if (flag === '--reporter') { const kind = value(); if (kind === 'dots') options.dots = true; else if (kind === 'junit') options.junit = true; else stop(`there is no reporter ${kind}`); }
  else if (flag === '--reporter-outfile') outfile = value();
  else if (flag === '--ci') options.ci = true;
  else if (flag === '--pass-with-no-tests') empty = true;
  else if (flag.startsWith('-')) stop(`unknown option ${flag}; see bao test --help`);
  else names.push(args[i]);
}
if (options.junit && !outfile) stop('--reporter=junit needs --reporter-outfile');

const TEST = /[._](?:test|spec)\.[cm]?[jt]sx?$/;
const files = [];
const walk = (directory) => {
  let entries;
  try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return; }
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) { if (entry.name !== 'node_modules' && !entry.name.startsWith('.')) walk(full); }
    else if (TEST.test(entry.name)) files.push(full);
  }
};
// A name that starts with ./ or / is a file or a directory; others are parts of paths.
const parts = [];
for (const name of names) {
  if (!/^\.{0,2}\//.test(name) && name !== '.') { parts.push(name); continue; }
  const full = path.resolve(name), stat = fs.statSync(full, { throwIfNoEntry: false });
  if (!stat) stop(`there is no ${name}`);
  if (stat.isDirectory()) walk(full); else files.push(full);
}
if (parts.length || !names.length) {
  const chosen = files.splice(0);
  walk(cwd);
  const found = files.splice(0).filter((file) => !parts.length || parts.some((part) => path.relative(cwd, file).includes(part)));
  files.push(...new Set([...chosen, ...found]));
}
if (!files.length) {
  process.stderr.write(names.length ? `No test files match ${names.join(' ')}.\n` : 'There are no test files (such as name.test.ts) here.\n');
  process.exit(empty ? 0 : 1);
}

const paint = (code, text) => (options.color ? `\x1b[${code}m${text}\x1b[0m` : text);
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bao-test-'));
const start = performance.now(), results = new Array(files.length), running = new Set();
let next = 0, printed = 0, failures = 0, stopped = false;
const flush = () => {
  for (; printed < files.length && results[printed]; printed++) {
    const { output, result } = results[printed];
    if (options.dots && !result.fail) { process.stderr.write(output); continue; }
    process.stderr.write(`\n${paint(1, path.relative(cwd, files[printed]))}:\n`);
    for (const { stream, data } of output instanceof Array ? output : []) process[stream].write(data);
  }
};
const runOne = (index) => new Promise((resolve) => {
  const report = path.join(directory, `${index}.json`), output = [];
  const child = spawn(process.execPath, ['node:bao:testfile', files[index], JSON.stringify({ ...options, report }), ...(options.coverage ? ['--coverage'] : [])], { stdio: ['ignore', 'pipe', 'pipe'] });
  running.add(child);
  for (const stream of ['stdout', 'stderr']) child[stream].on('data', (data) => output.push({ stream, data }));
  child.on('error', (error) => output.push({ stream: 'stderr', data: `${error.message}\n` }));
  child.on('close', (code, signal) => {
    running.delete(child);
    let result;
    try { result = JSON.parse(fs.readFileSync(report, 'utf8')); } catch {
      result = { file: files[index], tests: [], pass: 0, fail: stopped ? 0 : 1, skip: 0, todo: 0, asserted: 0, error: !stopped };
      if (!stopped) output.push({ stream: 'stderr', data: `${paint(31, 'error')}: the test file ended before its tests did (${signal ? `signal ${signal}` : `exit code ${code}`})\n` });
    }
    failures += result.fail;
    results[index] = { output: options.dots && !result.fail ? Buffer.concat(output.map(({ data }) => Buffer.from(data))) : output, result };
    flush();
    if (options.bail && failures >= options.bail && !stopped) {
      stopped = true;
      for (const other of running) other.kill('SIGKILL');
    }
    resolve();
  });
});
const worker = async () => { while (next < files.length && !stopped) await runOne(next++); };
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { for (const child of running) child.kill('SIGKILL'); fs.rmSync(directory, { recursive: true, force: true }); process.exit(130); });

const xml = (text) => String(text).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const junit = (all) => {
  const suites = all.map((result) => {
    const name = xml(path.relative(cwd, result.file)), cases = result.tests.map((test) => {
      const head = `    <testcase name="${xml(test.name.at(-1))}" classname="${xml(test.name.slice(0, -1).join(' > ') || path.relative(cwd, result.file))}" time="${((test.ms ?? 0) / 1000).toFixed(6)}" file="${name}"`;
      if (test.status === 'fail') return `${head}>\n      <failure message="${xml((test.error ?? 'failed').split('\n')[0])}">${xml(test.error ?? '')}</failure>\n    </testcase>\n`;
      return test.status === 'pass' ? `${head} />\n` : `${head}>\n      <skipped />\n    </testcase>\n`;
    });
    return `  <testsuite name="${name}" tests="${result.tests.length}" failures="${result.fail}" skipped="${result.skip + result.todo}">\n${cases.join('')}  </testsuite>\n`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n${suites.join('')}</testsuites>\n`;
};

Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker)).then(() => {
  const all = results.filter(Boolean).map(({ result }) => result), sum = (key) => all.reduce((total, result) => total + (result[key] ?? 0), 0);
  const ms = performance.now() - start, print = (text) => process.stderr.write(`${text}\n`);
  if (options.coverage) require('bao:coverage').report(all.flatMap((result) => result.coverage ?? []), cwd, reporters.length ? reporters : ['text'], print);
  if (options.junit) { fs.mkdirSync(path.dirname(path.resolve(outfile)), { recursive: true }); fs.writeFileSync(outfile, junit(all)); }
  fs.rmSync(directory, { recursive: true, force: true });
  // The failures again, as they may have scrolled away.
  const failed = all.flatMap((result) => result.tests.filter(({ status }) => status === 'fail').map(({ name }) => `${path.relative(cwd, result.file)}: ${name.join(' > ')}`));
  if (failed.length && all.length > 1) print(`\n${failed.length} failed:\n${failed.map((line) => `${paint(31, '✗')} ${line}`).join('\n')}`);
  const pass = sum('pass'), fail = sum('fail'), skip = sum('skip'), todo = sum('todo'), snapshots = { added: 0, updated: 0, removed: 0 };
  for (const result of all) for (const key of Object.keys(snapshots)) snapshots[key] += result.snapshots?.[key] ?? 0;
  print('');
  print(paint(pass ? 32 : 2, ` ${pass} pass`));
  if (skip) print(paint(33, ` ${skip} skip`));
  if (todo) print(paint(35, ` ${todo} todo`));
  print(paint(fail ? 31 : 2, ` ${fail} fail`));
  const changed = Object.entries(snapshots).filter(([, n]) => n).map(([key, n]) => `${n} ${key}`);
  if (changed.length) print(` snapshots: ${changed.join(', ')}`);
  print(` ${sum('asserted')} expect() calls`);
  if (stopped) print(` stopped after ${fail} failure${fail === 1 ? '' : 's'} (--bail)`);
  print(`Ran ${pass + fail + skip + todo} tests in ${all.length} files. ${paint(2, `[${ms < 1000 ? `${ms.toFixed(0)}ms` : `${(ms / 1000).toFixed(2)}s`}]`)}`);
  if (options.pattern && !pass && !fail) { print(`error: no test matches ${options.pattern}`); process.exit(1); }
  process.exit(fail ? 1 : 0);
});
