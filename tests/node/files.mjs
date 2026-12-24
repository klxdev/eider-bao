// Descriptors, file streams, compression, child processes and lines.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { exec, execFileSync, execSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

const dir = fs.mkdtempSync('/tmp/bao-files-'), at = (name) => `${dir}/${name}`;
const failure = (run) => { try { run(); return 'no error'; } catch (e) { return [e.code, e.syscall, e.message.replaceAll(dir, '')]; } };
try {
  const handle = await fs.promises.open(at('f'), 'w+');
  await handle.write('hello world');
  const { buffer, bytesRead } = await handle.read(Buffer.alloc(5), 0, 5, 6);
  console.log(String(buffer), bytesRead, (await handle.stat()).size);
  await handle.truncate(5);
  console.log(await handle.readFile('utf8') === '', (await fs.promises.readFile(at('f'), 'utf8')));
  await handle.close();
  const fd = fs.openSync(at('g'), 'a+', 0o640);
  console.log(fs.writeSync(fd, 'one'), fs.writeSync(fd, Buffer.from('xtwo'), 1), fs.readSync(fd, Buffer.alloc(9), 0, 9, 0), (fs.fstatSync(fd).mode & 0o777).toString(8));
  fs.closeSync(fd);
  fs.linkSync(at('f'), at('h'));
  fs.symlinkSync('f', at('s'));
  fs.utimesSync(at('f'), 1, 2.5);
  const s = fs.statSync(at('f'));
  console.log(s.nlink, s.mtimeMs, s.atime.toISOString(), s.isFile(), fs.lstatSync(at('s')).isSymbolicLink(), fs.readlinkSync(at('s')), fs.statSync(at('f'), { bigint: true }).size);
  console.log(fs.readdirSync(dir, { withFileTypes: true }).map((e) => [e.name, e.isFile(), e.isSymbolicLink()]));
  for (const run of [() => fs.openSync(at('no/x')), () => fs.closeSync(9999), () => fs.rmdirSync(at('f')), () => fs.renameSync(at('no'), at('yes')), () => fs.mkdirSync(at('f')), () => fs.readFileSync(dir), () => fs.openSync(at('f'), 'wx'), () => fs.unlinkSync(at('no'))]) console.log(failure(run));

  const out = fs.createWriteStream(at('lines'));
  for (let i = 0; i < 3; i++) out.write(`line ${i}\r\n`);
  out.end('last');
  await once(out, 'close');
  const lines = [];
  for await (const line of createInterface({ input: fs.createReadStream(at('lines')) })) lines.push(line);
  console.log(out.bytesWritten, lines);
  let part = '';
  for await (const chunk of fs.createReadStream(at('lines'), { start: 5, end: 12, encoding: 'utf8', highWaterMark: 3 })) part += `[${chunk}]`;
  console.log(JSON.stringify(part));
  console.log(await once(fs.createReadStream(at('none')), 'error').then(([e]) => e.code));

  const data = Buffer.from('compress me, '.repeat(9000));
  for (const [make, undo] of [['gzip', 'gunzip'], ['deflate', 'inflate'], ['deflateRaw', 'inflateRaw'], ['gzip', 'unzip'], ['zstdCompress', 'zstdDecompress']]) {
    const small = await promisify(zlib[make])(data);
    console.log(make, small.length < 2000, zlib[`${undo}Sync`](small).equals(data), (await promisify(zlib[undo])(zlib[`${make}Sync`](data))).equals(data));
  }
  await pipeline(fs.createReadStream(at('lines')), zlib.createGzip(), fs.createWriteStream(at('gz')));
  let text = '';
  await pipeline(fs.createReadStream(at('gz')), zlib.createGunzip(), async (source) => { for await (const chunk of source) text += chunk; });
  console.log(JSON.stringify(text), failure(() => zlib.gunzipSync('not gzip at all'))[0], failure(() => zlib.gunzipSync(zlib.gzipSync('cut').subarray(0, 12)))[0], zlib.crc32('hello'));
  const flushed = zlib.createDeflateRaw(), seen = [];
  flushed.on('data', (chunk) => seen.push(chunk));
  flushed.write('a message');
  await new Promise((resolve) => flushed.flush(resolve));
  console.log(String(zlib.inflateRawSync(Buffer.concat(seen), { finishFlush: zlib.constants.Z_SYNC_FLUSH })));

  const cat = spawn('cat');
  let through = '';
  cat.stdout.on('data', (chunk) => { through += chunk; });
  cat.stdin.write('through ');
  cat.stdin.end('a pipe');
  console.log(await once(cat, 'close'), through);
  const sleeper = spawn('sleep', ['9']);
  setTimeout(() => sleeper.kill(), 20);
  console.log(await once(sleeper, 'exit'), sleeper.killed, sleeper.signalCode);
  console.log(await once(spawn('/no/such'), 'error').then(([e]) => [e.code, e.syscall, e.message]));
  console.log(await promisify(exec)('echo out; echo err >&2; exit 3').catch((e) => [e.code, e.stdout, e.stderr]));
  console.log(await promisify(exec)('sleep 9', { timeout: 30 }).catch((e) => [e.killed, e.signal]));
  console.log(execSync('echo $X; pwd', { env: { X: 'env' }, cwd: '/' }).toString(), execFileSync('printf', ['%s', 'a b'], { encoding: 'utf8' }));
  const sync = spawnSync('sh', ['-c', 'cat; echo e >&2; exit 2'], { input: 'in', encoding: 'utf8' });
  console.log(sync.status, sync.signal, sync.stdout, sync.stderr, spawnSync('/no/such').error.code, spawnSync('sh', ['-c', 'kill -9 $$']).signal);
  const big = spawn('head', ['-c', '3000000', '/dev/zero']);
  let size = 0;
  for await (const chunk of big.stdout) size += chunk.length;
  console.log(size);
} finally { fs.rmSync(dir, { recursive: true }); }
console.log(fs.existsSync(dir));
