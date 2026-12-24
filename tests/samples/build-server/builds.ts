// The builds: each runs its steps as processes, keeps their log in a file, and packs what they made.
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';

export type State = 'waiting' | 'running' | 'passed' | 'failed' | 'cancelled';
export interface Step { name: string; run: string }
export interface Recipe { steps: Step[]; files?: Record<string, string>; env?: Record<string, string> }
export type Event = { type: 'state'; state: State } | { type: 'step'; name: string } | { type: 'line'; text: string };

export class Build {
  state: State = 'waiting';
  failedAt: string | null = null;
  readonly events: Event[] = [];
  readonly #heard = new Set<() => void>();
  readonly #stop = new AbortController();
  readonly done = Promise.withResolvers<void>();
  constructor(readonly id: number, readonly directory: string, readonly recipe: Recipe) {}

  get work(): string { return join(this.directory, 'work'); }
  get out(): string { return join(this.directory, 'out'); }
  get over(): boolean { return this.state !== 'waiting' && this.state !== 'running'; }

  #tell(event: Event): void {
    this.events.push(event);
    for (const hear of this.#heard) hear();
  }
  #become(state: State): void { this.state = state; this.#tell({ type: 'state', state }); }

  /** What happened so far, and then what happens, until the build is over. */
  async *follow(from = 0): AsyncGenerator<[number, Event]> {
    for (let at = from; ; ) {
      while (at < this.events.length) { yield [at, this.events[at]!]; at++; }
      if (this.over) return;
      const { promise, resolve } = Promise.withResolvers<void>();
      this.#heard.add(resolve);
      try { await promise; } finally { this.#heard.delete(resolve); }
    }
  }
  cancel(): boolean {
    if (this.over) return false;
    this.#stop.abort();
    return true;
  }
  async run(): Promise<void> {
    const log = Bao.file(join(this.directory, 'log.txt'));
    await mkdir(this.work, { recursive: true });
    await mkdir(this.out, { recursive: true });
    for (const [name, text] of Object.entries(this.recipe.files ?? {})) await Bao.write(join(this.work, name), text);
    this.#become('running');
    const writer = log.writer();
    let state: State = 'passed';
    for (const step of this.recipe.steps) {
      if (this.#stop.signal.aborted) { state = 'cancelled'; break; }
      this.#tell({ type: 'step', name: step.name });
      const code = await this.#step(step, (line) => { writer.write(`${line}\n`); this.#tell({ type: 'line', text: line }); });
      if (code === 0) continue;
      state = this.#stop.signal.aborted ? 'cancelled' : 'failed';
      this.failedAt = step.name;
      break;
    }
    await writer.end();
    this.#become(state);
    this.done.resolve();
  }
  async #step({ run }: Step, line: (text: string) => void): Promise<number> {
    await using child = Bao.spawn(['sh', '-ec', `exec 2>&1\n${run}`], { cwd: this.work, env: { PATH: process.env.PATH!, OUT: this.out, BUILD: String(this.id), ...this.recipe.env } });
    const stop = () => child.kill();
    this.#stop.signal.addEventListener('abort', stop);
    let rest = '';
    for await (const text of child.stdout!.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + text).split('\n');
      rest = lines.pop()!;
      lines.forEach(line);
    }
    if (rest) line(rest);
    this.#stop.signal.removeEventListener('abort', stop);
    return child.exited;
  }
  async artifacts(): Promise<{ name: string; size: number; type: string }[]> {
    const names = (await readdir(this.out)).sort();
    return names.map((name) => { const file = Bao.file(join(this.out, name)); return { name, size: file.size, type: file.type }; });
  }
}

export class Builder {
  readonly builds = new Map<number, Build>();
  #queue: Build[] = [];
  #running = 0;
  constructor(readonly directory: string, readonly atOnce: number) {}
  add(recipe: Recipe): Build {
    const id = this.builds.size + 1, build = new Build(id, join(this.directory, String(id)), recipe);
    this.builds.set(id, build);
    this.#queue.push(build);
    this.#next();
    return build;
  }
  #next(): void {
    while (this.#running < this.atOnce && this.#queue.length) {
      this.#running++;
      this.#queue.shift()!.run().finally(() => { this.#running--; this.#next(); });
    }
  }
}
