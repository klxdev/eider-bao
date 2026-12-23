// A job queue with priorities, retries and typed events. It uses the TypeScript that emits
// code: enums, a namespace, parameter properties. Type stripping alone cannot run it.
import { Backoff, Priority, Queue, Status } from './queue.ts';

type Resize = { file: string; width: number };
const flaky = new Map<string, number>([['b.png', 1], ['d.png', 9]]);

{
  await using queue = new Queue<Resize, string>(
    async ({ file, width }, { attempt }) => {
      await new Promise((resolve) => setTimeout(resolve, 2));
      if (attempt <= (flaky.get(file) ?? 0)) throw new Error(`cannot read ${file}`);
      return `${file}@${width}`;
    },
    1,
    Backoff.exponential(2, 5),
  );

  queue
    .on('start', (job) => console.log(`start  ${job.name}`))
    .on('retry', (job, wait, reason) => console.log(`retry  ${job.name} in ${wait} ms: ${reason}`))
    .on('finish', (job) => console.log(`finish ${job.name}: ${Status[job.status]}`));

  queue.add('thumbnail a', { file: 'a.png', width: 64 }, Priority.Low);
  queue.add('thumbnail b', { file: 'b.png', width: 64 });
  queue.add('cover c', { file: 'c.png', width: 1280 }, Priority.High);
  queue.add('thumbnail d', { file: 'd.png', width: 64 });

  const totals = { [Status.Done]: 0, [Status.Failed]: 0 } as Record<Status, number>;
  for await (const job of queue.drain()) {
    totals[job.status]++;
    console.log(`       ${job.result ?? 'nothing'} after ${job.attempts} attempt${job.attempts === 1 ? '' : 's'}`);
  }
  console.log(`${totals[Status.Done]} done, ${totals[Status.Failed]} failed`);
}

const parallel = new Queue<number, number>(async (n) => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  return n * n;
}, 50);
for (let n = 1; n <= 200; n++) parallel.add(`square ${n}`, n);
const started = performance.now();
let sum = 0;
for await (const { result } of parallel.drain()) sum += result!;
const elapsed = performance.now() - started;
console.log(`200 jobs of 50 ms on ${parallel.workers} workers: sum ${sum}, ${elapsed < 2000 ? 'overlapped' : `slow: ${elapsed} ms`}`);
