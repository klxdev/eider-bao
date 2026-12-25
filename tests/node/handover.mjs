// node:child_process: servers, connections and messages of V8's kind to a forked program; one that
// takes a server's place; spawnSync's limits; and cluster with SCHED_NONE and Unix sockets.
import { fork, spawnSync, execFileSync } from 'node:child_process';
import cluster from 'node:cluster';
import dgram from 'node:dgram';
import net from 'node:net';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const self = fileURLToPath(import.meta.url), role = process.env.ROLE;
const ask = (to) => new Promise((resolve, reject) => { let text = ''; net.connect(to).on('data', (c) => { text += c; }).on('end', () => resolve(text)).on('error', reject); });
if (role === 'child') {
  process.on('message', (message, handle) => {
    if (message === 'server') handle.on('connection', (socket) => socket.end('from the child')), process.send('has it');
    else if (message === 'socket') handle.end('this one too');
    else if (message === 'udp') handle.on('message', (data) => { process.send(`udp ${data}`); handle.close(); }), process.send('has it');
    else if (message === 'end') process.disconnect(), process.exit(3);
    else process.send({ map: message.map, big: message.big, bytes: message.bytes, date: message.date });
  });
} else if (cluster.isWorker) {
  net.createServer((socket) => socket.end(`worker ${cluster.worker.id}`)).listen(process.env.AT ? { path: process.env.AT } : { port: 0 });
} else {
  const child = fork(self, { env: { ...process.env, ROLE: 'child' }, serialization: 'advanced' });
  child.send({ map: new Map([['a', { b: 1 }]]), big: 12n, bytes: new Uint8Array([1, 2]), date: new Date(0) });
  console.log((await once(child, 'message'))[0]);

  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  child.send('server', server);
  await once(child, 'message');
  server.close();
  console.log(await ask(port));

  const other = net.createServer((socket) => child.send('socket', socket)).listen(0, '127.0.0.1');
  await once(other, 'listening');
  console.log(await ask(other.address().port));
  other.close();

  const udp = dgram.createSocket('udp4').bind(0, '127.0.0.1');
  await once(udp, 'listening');
  child.send('udp', udp);
  await once(child, 'message');
  const at = udp.address().port;
  udp.close();
  const from = dgram.createSocket('udp4');
  from.send('hello', at, '127.0.0.1', () => from.close());
  console.log((await once(child, 'message'))[0]);
  child.send('end');
  console.log('exit', ...await once(child, 'exit'));

  const late = spawnSync('sleep', ['5'], { timeout: 50 });
  console.log(late.error.code, late.signal, late.status);
  const much = spawnSync('head', ['-c', '3000000', '/dev/zero'], { maxBuffer: 1000 });
  console.log(much.error.code, much.stdout.length < 3000000);
  console.log(execFileSync('sh', ['-c', 'echo "$0"'], { argv0: 'named' }).toString().trim(), spawnSync('/no/such').error.code);
  try { execFileSync('sh', ['-c', 'echo why >&2; exit 4'], { stdio: 'pipe' }); } catch (error) { console.log(error.status, error.stderr.toString().trim()); }

  cluster.schedulingPolicy = cluster.SCHED_NONE;
  const dir = mkdtempSync(join(tmpdir(), 'bao-'));
  for (const AT of ['', join(dir, 'socket')]) {
    const workers = [cluster.fork({ AT }), cluster.fork({ AT })];
    const [[{ port }]] = await Promise.all(workers.map((worker) => once(worker, 'listening')));
    console.log(AT ? 'unix' : 'port', /^worker \d$/.test(await ask(AT || port)));
    await new Promise((resolve) => cluster.disconnect(resolve));
  }
  rmSync(dir, { recursive: true });
}
