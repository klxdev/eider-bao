// Plans the routes of an order on several threads, one route at a time on each.
import { Worker } from 'node:worker_threads';
import { split } from '@deliveries/routing/split';
import type { Order, Route } from '@deliveries/schema';
import type { Answer, Task } from './thread.ts';

export class Planner implements AsyncDisposable {
  #idle: Worker[] = [];
  #all: Worker[];
  #waiting: ((w: Worker) => void)[] = [];
  readonly used = new Set<number>();

  constructor(threads: number) {
    this.#all = Array.from({ length: threads }, () => new Worker(new URL('./thread.ts', import.meta.url)));
    this.#idle.push(...this.#all);
  }

  async plan(order: Order): Promise<Route[]> {
    return Promise.all(split(order.depot, order.stops, order.vans).map((stops) => this.#run({ depot: order.depot, stops })));
  }

  async #run(task: Task): Promise<Route> {
    const worker = this.#idle.pop() ?? (await new Promise<Worker>((done) => this.#waiting.push(done)));
    try {
      const { promise, resolve, reject } = Promise.withResolvers<Answer>();
      worker.once('message', resolve).once('error', reject);
      worker.postMessage(task);
      const answer = await promise;
      worker.off('error', reject);
      this.used.add(answer.thread);
      return answer.route;
    } finally {
      const next = this.#waiting.shift();
      if (next) next(worker);
      else this.#idle.push(worker);
    }
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await Promise.all(this.#all.map((w) => w.terminate()));
  }
}
