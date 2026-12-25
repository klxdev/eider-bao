// More of node:fs: how it may be called, glob, handles, streams with functions of the program's own.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bao-more-')), at = (...names) => path.join(root, ...names);
const say = (run) => { try { const value = run(); console.log(value); } catch (error) { console.log(error.name, error.code, error.message.replaceAll(root, 'ROOT')); } };
const call = (run) => new Promise((resolve) => run((...answer) => resolve(answer)));

fs.writeFileSync(at('text'), 'hello world');
const fd = fs.openSync(at('text'), 'r+'), room = Buffer.alloc(5);
for (const args of [[fd, room], [fd, room, 0, 2, 0], [fd, room, { offset: 1, length: 3, position: 6n }], [fd, room, 6], [fd, room, 0, 9, 0], [fd, room, 0, 1, 'x'], [fd, 'room'], [-1, room]]) say(() => [fs.readSync(...args), String(room)]);
for (const args of [[fd, 'HE', 0], [fd, Buffer.from('xLLx'), 1, 2, 2], [fd, Buffer.from('ab'), 3], [fd, {}], [fd, 'abc', 0, 'hex']]) say(() => fs.writeSync(...args));
console.log(fs.readFileSync(at('text'), 'utf8'), (await call((done) => fs.read(fd, { buffer: room, position: 0 }, done))).map(String));
fs.closeSync(fd);
say(() => fs.close('1'));
say(() => fs.truncateSync(at('text'), 1.5));
say(() => fs.readdirSync(root, 'nonsense'));
say(() => fs.openSync(at('text'), 'rr'));
say(() => fs.mkdirSync(at('text', 'inside'), { recursive: true }));
say(() => fs.symlinkSync('a', at('b'), 'folder'));

fs.mkdirSync(at('src', 'deep', '.hidden'), { recursive: true });
for (const name of ['src/a.js', 'src/b.ts', 'src/deep/c.js', 'src/deep/.hidden/d.js']) fs.writeFileSync(at(name), name);
fs.symlinkSync(at('src'), at('src', 'deep', 'round'));
for (const [pattern, more] of [['**/*.js'], ['src/*.{js,ts}'], ['src/!(a).*'], ['**/.hidden/*'], ['**', { exclude: ['**/deep/**'] }], [['src/*', '*'], { exclude: (name) => name.endsWith('.ts') }], ['**/*.js', { followSymlinks: true }], ['src/**', { maxDepth: 2 }]]) console.log(pattern, fs.globSync(pattern, { cwd: root, ...more }).sort());
for await (const entry of fs.promises.glob('src/*.js', { cwd: root, withFileTypes: true })) console.log(entry.name, entry.isFile(), entry.parentPath === at('src'));
console.log(fs.readdirSync(at('src'), { recursive: true }).filter((name) => !name.includes('round')), fs.readdirSync(at('src', 'deep'), 'hex'));

const made = fs.mkstempSync(at('new-'));
fs.writeSync(made.fd, 'made');
fs.closeSync(made.fd);
console.log(path.basename(made.path).length, fs.readFileSync(made.path, 'utf8'), (fs.statSync(made.path).mode & 0o777).toString(8));
const gone = fs.mkdtempDisposableSync(at('gone-'));
console.log(fs.existsSync(gone.path), gone.remove(), fs.existsSync(gone.path));

const stats = fs.statSync(at('text')), big = fs.statSync(at('text'), { bigint: true });
console.log(stats instanceof fs.Stats, stats.mtime.getTime() === Math.round(stats.mtimeMs), big.mtimeNs / 1000000n === big.mtimeMs, stats.birthtimeMs <= stats.mtimeMs, typeof fs.statfsSync(root, { bigint: true }).type);

const handle = await fs.promises.open(at('text'));
let read = '';
for await (const part of handle.readableWebStream()) read += Buffer.from(part);
await handle.close();
console.log(read, handle.fd, await handle.stat().catch(({ code, syscall }) => [code, syscall]));
const stop = AbortSignal.abort(new Error('enough'));
console.log(await fs.promises.writeFile(at('never'), 'x', { signal: stop }).catch(({ name, cause }) => [name, cause.message]), fs.existsSync(at('never')));
console.log((await call((done) => fs.stat(at('text'), { signal: stop }, done)))[0].name);
await fs.promises.writeFile(at('parts'), (async function* () { yield 'one '; yield Buffer.from('two'); })(), { flush: true });
console.log(fs.readFileSync(at('parts'), 'utf8'));

const calls = [], spied = { ...fs, open: (...args) => { calls.push('open'); fs.open(...args); }, write: (...args) => { calls.push('write'); fs.write(...args); }, writev: null, close: (...args) => { calls.push('close'); fs.close(...args); } };
const out = fs.createWriteStream(at('stream'), { fs: spied, flush: true });
out.write('some ');
out.end('text');
await once(out, 'close');
const back = new fs.ReadStream(at('stream'), { start: 2, end: 6, encoding: 'utf8' });
console.log(calls, out.bytesWritten, out.pending, (await once(back, 'data'))[0], back.autoClose);
for (const options of [{ start: 'a' }, { start: 3, end: 1 }, { fd: 'x' }, { fs: { open: 1 } }]) say(() => fs.createReadStream(at('stream'), options));

const blob = await fs.openAsBlob(at('stream'), { type: 'text/plain' });
console.log(blob.size, blob.type, await blob.text(), await blob.slice(5).text());
fs.appendFileSync(at('stream'), '!');
console.log(await blob.text().catch(({ name }) => name));

fs.cpSync(at('src'), at('copy'), { recursive: true, preserveTimestamps: true });
// Whole milliseconds: a time in seconds, as a double, does not hold every nanosecond.
const copied = [at('copy', 'deep'), at('src', 'deep')].map((name) => Math.round(fs.statSync(name).mtimeMs));
console.log(Math.abs(copied[0] - copied[1]) <= 1);
say(() => fs.cpSync(at('src'), at('copy'), { recursive: true, force: false, errorOnExist: true }));
using directory = fs.opendirSync(at('src'));
const names = [];
for (let one = directory.readSync(); one; one = directory.readSync()) names.push(one.name);
console.log(names.sort());
fs.rmSync(root, { recursive: true });
