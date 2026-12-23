import process, { argv } from 'node:process';
import path, { basename } from 'node:path';
import { setTimeout as sleep, setImmediate as soon } from 'node:timers/promises';
console.log(argv.slice(2), basename(argv[1]), path.isAbsolute(argv[0]), path.isAbsolute(argv[1]), process.env.NAME, process.env.NOT_SET, process === globalThis.process, path.basename(process.cwd()), global === globalThis);
console.log(typeof process.pid, process.platform, /^v\d+\.\d+\.\d+$/.test(process.version), process.exitCode, typeof process.hrtime.bigint(), process.hrtime().length, process.uptime() < 10);
const start = performance.now(); console.log(await sleep(20, 'slept'), performance.now() - start >= 19, await soon('soon'), Math.abs(performance.timeOrigin + performance.now() - Date.now()) < 1000);
await sleep(1000, null, { signal: AbortSignal.timeout(5) }).catch((e) => console.log(e.name === 'AbortError' || e.name === 'TimeoutError'));
process.nextTick((x) => console.log('tick', x), 1); process.stdout.write('no newline;'); process.stdout.write(new Uint8Array([33, 10]));
for (const [f, ...args] of [['join', 'a', '', '../b/', './c'], ['join'], ['normalize', '/../a//b/./..'], ['normalize', './'], ['resolve', '/a', 'b', '../c'], ['resolve', '/a', '/b/'], ['dirname', '/a/b/'], ['dirname', 'a'], ['dirname', '/a'], ['dirname', '//a'], ['basename', '/a/b.html', '.html'], ['basename', '.html', '.html'], ['basename', '/'],
  ['extname', 'a.b.c'], ['extname', '.a'], ['extname', 'a.'], ['extname', '..'], ['relative', '/a/b', '/a/b/c'], ['relative', '/a/b', '/a/b'], ['relative', '/a/bc', '/a/b'], ['parse', '/home/x.tar.gz'], ['parse', 'x'], ['parse', '/'], ['parse', './a/b'], ['format', { dir: '/a', name: 'b', ext: 'c' }], ['format', { root: '/', base: 'b' }], ['isAbsolute', 'a']]) console.log(f, args, path[f](...args));
try { path.join(1); } catch (e) { console.log(e.name, e.code); } console.log(path.posix === path, path.sep, path.delimiter);
process.on('exit', (code) => { console.log('exit', code, process.exitCode); process.exitCode = 9; }); process.once('exit', () => console.log('once')); process.exitCode = 4;
setTimeout(() => console.log('last timer'), 5);
