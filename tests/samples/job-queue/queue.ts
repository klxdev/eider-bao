export enum Status { Waiting, Running, Done, Failed }
export const enum Priority { Low = 1, Normal = Low << 1, High = Normal << 2 }

export namespace Backoff {
  export type Policy = (attempt: number) => number;
  export const fixed = (ms: number): Policy => () => ms;
  export function exponential(first: number, limit = Infinity): Policy {
    return (attempt) => Math.min(first * 2 ** (attempt - 1), limit);
  }
}

export interface Job<In, Out> {
  readonly name: string;
  readonly input: In;
  readonly priority: Priority;
  status: Status;
  attempts: number;
  result?: Out;
}

type Events<In, Out> = {
  start: [job: Job<In, Out>];
  retry: [job: Job<In, Out>, wait: number, reason: string];
  finish: [job: Job<In, Out>];
};

abstract class Emitter<E extends Record<string, unknown[]>> {
  #listeners: { [K in keyof E]?: Array<(...args: E[K]) => void> } = {};
  on<K extends keyof E>(event: K, listener: (...args: E[K]) => void): this {
    (this.#listeners[event] ??= []).push(listener);
    return this;
  }
  protected emit<K extends keyof E>(event: K, ...args: E[K]): void {
    this.#listeners[event]?.forEach((listener) => listener(...args));
  }
}

export class Queue<In, Out> extends Emitter<Events<In, Out>> implements AsyncDisposable {
  declare readonly brand: 'queue';
  private readonly waiting: Job<In, Out>[] = [];
  private readonly running = new Set<Promise<void>>();

  constructor(
    private readonly work: (input: In, signal: { attempt: number }) => Promise<Out>,
    public readonly workers: number = 2,
    protected backoff: Backoff.Policy = Backoff.fixed(1),
    private readonly maxAttempts = 3,
  ) {
    super();
  }

  add(name: string, input: In): Job<In, Out>;
  add(name: string, input: In, priority: Priority): Job<In, Out>;
  add(name: string, input: In, priority: Priority = Priority.Normal): Job<In, Out> {
    const job: Job<In, Out> = { name, input, priority, status: Status.Waiting, attempts: 0 };
    const after = this.waiting.findIndex((other) => other.priority < priority);
    this.waiting.splice(after < 0 ? this.waiting.length : after, 0, job);
    return job;
  }

  /** Runs everything, and yields each job as it ends. */
  async *drain(): AsyncGenerator<Job<In, Out>> {
    const ended: Job<In, Out>[] = [];
    while (this.waiting.length || this.running.size) {
      while (this.running.size < this.workers && this.waiting.length) {
        const job = this.waiting.shift()!;
        const task: Promise<void> = this.run(job).then(() => { this.running.delete(task); ended.push(job); });
        this.running.add(task);
      }
      await Promise.race(this.running);
      yield* ended.splice(0);
    }
  }

  private async run(job: Job<In, Out>): Promise<void> {
    job.status = Status.Running;
    this.emit('start', job);
    for (;;) {
      try {
        job.result = await this.work(job.input, { attempt: ++job.attempts });
        job.status = Status.Done;
        break;
      } catch (error: unknown) {
        if (job.attempts >= this.maxAttempts) { job.status = Status.Failed; break; }
        const wait = this.backoff(job.attempts);
        this.emit('retry', job, wait, (error as Error).message);
        await new Promise<void>((resolve) => setTimeout(resolve, wait));
      }
    }
    this.emit('finish', job);
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await Promise.all(this.running);
    console.log(`queue closed, ${this.waiting.length} jobs left`);
  }
}
