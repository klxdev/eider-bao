// What a compiled program can do: it is run by tests/compile/run.sh from another directory.
import { fork } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { greet } from './greet';
import data from './data.json';

const [what, ...rest] = process.argv.slice(2);
const answer = (child: ReturnType<typeof fork>) => new Promise((resolve) => child.on('message', resolve));

if (process.send && what === 'child') {
  process.send({ child: rest, asBao: process.env.BAO_AS_BAO ?? 'unset' });
  process.disconnect();
} else if (what === 'throw') {
  greet(null as any);
} else if (what === 'worker') {
  // The file is beside the executable: it is not in the program.
  const worker = new Worker(new URL('./worker.js', import.meta.url));
  worker.postMessage(20);
  worker.onmessage = ({ data }) => { console.log('worker', data); worker.terminate(); };
} else {
  console.log(greet('compiled'), data.list.length, what, rest.join('|'));
  console.log(basename(process.execPath), basename(process.argv[1]), basename(fileURLToPath(import.meta.url)));
  console.log(readFileSync(join(dirname(process.execPath), 'beside.txt'), 'utf8').trim(), existsSync('beside.txt'));
  console.log(process.env.FROM_ENV_FILE ?? 'no .env');
  console.log(await answer(fork(process.argv[1], ['child', 'itself'])));
  console.log(await answer(fork(join(dirname(process.execPath), 'other.mjs'), ['x'])));
  console.log(new Intl.NumberFormat('de-DE').format(1234.5));
}
