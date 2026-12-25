// node:cluster with servers of node:http and node:net.
import cluster from 'node:cluster';
import http from 'node:http';
import { once } from 'node:events';
if (cluster.isPrimary) {
  const seen = [];
  for (const name of ['fork', 'online', 'listening', 'disconnect', 'exit']) cluster.on(name, (worker) => seen.push(`${name} ${worker.id}`));
  const workers = [cluster.fork({ NAME: 'one' }), cluster.fork({ NAME: 'two' })];
  const ports = await Promise.all(workers.map((worker) => once(worker, 'listening').then(([{ port }]) => port)));
  console.log('one port', ports[0] === ports[1], ports[0] > 0);
  const get = () => new Promise((resolve, reject) => http.get({ port: ports[0], agent: false }, (res) => { let text = ''; res.on('data', (c) => { text += c; }).on('end', () => resolve(text)); }).on('error', reject));
  const names = new Set();
  for (let i = 0; i < 200 && names.size < 2; i++) names.add(await get());
  console.log([...names].sort());
  workers[0].send('hello');
  console.log((await once(workers[0], 'message'))[0]);
  // One that is killed is replaced, and the port goes on.
  workers[0].process.kill('SIGKILL');
  const [, signal] = await once(workers[0], 'exit');
  console.log(signal, workers[0].exitedAfterDisconnect, workers[0].isDead(), '2' in cluster.workers);
  const third = cluster.fork({ NAME: 'three' });
  await once(third, 'listening');
  for (let i = 0; i < 200 && !names.has('three'); i++) names.add(await get());
  console.log(names.has('three'));
  const ended = Promise.all([once(third, 'exit'), once(workers[1], 'exit')]);
  await new Promise((resolve) => cluster.disconnect(resolve));
  await ended;
  while (Object.keys(cluster.workers).length) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 50));
  console.log(third.exitedAfterDisconnect, third.process.exitCode, seen.sort());
} else {
  http.createServer((req, res) => res.end(process.env.NAME)).listen(0);
  process.on('message', (message) => process.send(`${message} from ${cluster.worker.id}`));
}
