// Runs the web platform tests listed in `suites` and compares the failures with `expected.json`:
// a test that fails and is not there is an error, and so is one that is there and passes, so that
// the file always says how far bao is. tests/wpt/run.sh fetches the tests and calls this.
//   bao run.mjs <root of the tests> [--update] [--verbose] [<part of a path>...]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const here = import.meta.dirname, [root, ...rest] = process.argv.slice(2);
const update = rest.includes('--update'), verbose = rest.includes('--verbose'), parts = rest.filter((arg) => !arg.startsWith('--'));
const suites = fs.readFileSync(path.join(here, 'suites'), 'utf8').split('\n').map((line) => line.replace(/#.*/, '').trim()).filter(Boolean);
const skipped = suites.filter((line) => line.startsWith('!')).map((line) => line.slice(1));
const tests = [];
const walk = (name) => {
  if (skipped.some((prefix) => name.startsWith(prefix))) return;
  if (fs.statSync(path.join(root, name)).isDirectory()) { for (const entry of fs.readdirSync(path.join(root, name)).sort()) walk(`${name}/${entry}`); return; }
  if (!/\.any\.js$/.test(name)) return;
  const text = fs.readFileSync(path.join(root, name), 'utf8'), variants = [...text.matchAll(/^\/\/ META: variant=(\S*)/gm)].map(([, variant]) => variant);
  for (const variant of variants.length ? variants : ['']) tests.push([name, variant]);
};
for (const name of suites) if (!name.startsWith('!')) walk(name);
const chosen = tests.filter(([name]) => !parts.length || parts.some((part) => name.includes(part)));

const runOne = ([name, variant]) => new Promise((resolve) => {
  const child = spawn(process.execPath, [path.join(here, 'one.mjs'), root, name, variant], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  child.stdout.on('data', (data) => { out += data; });
  child.stderr.on('data', (data) => { err += data; });
  const timer = setTimeout(() => child.kill('SIGKILL'), 30000);
  child.on('close', (code, signal) => {
    clearTimeout(timer);
    try { resolve(JSON.parse(out.slice(out.lastIndexOf('\n{') + 1))); } catch { resolve({ status: 'crash', message: `${signal ?? code}: ${err.trim().split('\n')[0]}`, results: [] }); }
  });
});
const expected = JSON.parse(fs.readFileSync(path.join(here, 'expected.json'), 'utf8')), found = {}, totals = new Map();
let next = 0, bad = 0;
const worker = async () => {
  while (next < chosen.length) {
    const test = chosen[next++], key = test.join(''), { status, message, results } = await runOne(test);
    const failed = results.filter(([, state]) => state !== 0 && state !== 4), names = [...new Set(failed.map(([name]) => name))].sort();
    if (status !== 'ok') names.unshift(`(${status})`);
    const suite = key.split('/')[0], total = totals.get(suite) ?? [0, 0];
    totals.set(suite, [total[0] + results.length - failed.length, total[1] + results.length + (status === 'ok' ? 0 : 1)]);
    if (names.length) found[key] = names;
    const before = new Set(expected[key] ?? []), now = new Set(names);
    const news = names.filter((name) => !before.has(name)), gone = [...before].filter((name) => !now.has(name));
    if (verbose && names.length) { console.log(`${key}${message ? `: ${message}` : ''}`); for (const [name, , why] of failed.slice(0, 40)) console.log(`   ${name}: ${why}`); }
    if (update || verbose) continue;
    for (const name of news) { bad++; console.log(`FAIL ${key}: ${name}${name[0] === '(' ? ` ${message}` : `: ${failed.find(([one]) => one === name)?.[2]}`}`); }
    for (const name of gone) { bad++; console.log(`now passes: ${key}: ${name}`); }
  }
};
await Promise.all(Array.from({ length: Math.min(os.availableParallelism(), 16) }, worker));
if (update) {
  const all = parts.length ? { ...expected } : {};
  for (const [name, variant] of chosen) Reflect.deleteProperty(all, name + variant);
  Object.assign(all, found);
  fs.writeFileSync(path.join(here, 'expected.json'), `${JSON.stringify(Object.fromEntries(Object.entries(all).sort(([a], [b]) => (a < b ? -1 : 1))), null, 1)}\n`);
}
let pass = 0, of = 0;
for (const [suite, [some, all]] of [...totals].sort()) { pass += some; of += all; console.log(`${suite.padEnd(16)} ${String(some).padStart(6)} of ${all}`); }
console.log(`${'all'.padEnd(16)} ${String(pass).padStart(6)} of ${of} (${((pass / of) * 100).toFixed(1)}%)`);
if (bad) console.log('If this is right, run tests/wpt/run.sh --update.');
process.exit(bad ? 1 : 0);
