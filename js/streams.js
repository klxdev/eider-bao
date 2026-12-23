// ReadableStream, with default readers. Writable and transform streams do not exist yet.
class ReadableStream {
  #source; #queue = []; #reads = []; #state = 'readable'; #error; #reader = null; #limit; #size;
  #closing = false; #pulling = false; #again = false; #started = false; #controller;

  constructor(source = {}, { highWaterMark = 1, size = () => 1 } = {}) {
    this.#source = source;
    this.#limit = highWaterMark;
    this.#size = size;
    const stream = this;
    this.#controller = {
      get desiredSize() { return stream.#state === 'errored' ? null : stream.#state === 'closed' ? 0 : stream.#limit - stream.#held(); },
      enqueue(chunk) {
        if (stream.#closing || stream.#state !== 'readable') throw new TypeError('ReadableStream: the stream is closed');
        if (stream.#reads.length) stream.#reads.shift().resolve({ value: chunk, done: false });
        else stream.#queue.push({ chunk, size: stream.#size(chunk) });
        stream.#pull();
      },
      close() {
        if (stream.#closing || stream.#state !== 'readable') throw new TypeError('ReadableStream: the stream is closed');
        stream.#closing = true;
        if (!stream.#queue.length) stream.#close();
      },
      error(reason) { stream.#fail(reason); },
    };
    const started = source.start?.(this.#controller);
    Promise.resolve(started).then(() => { this.#started = true; this.#pull(); }, (error) => this.#fail(error));
  }
  #held() { return this.#queue.reduce((n, { size }) => n + size, 0); }
  #close() {
    this.#state = 'closed';
    for (const read of this.#reads.splice(0)) read.resolve({ value: undefined, done: true });
    this.#reader?.closed.resolve();
  }
  #fail(error) {
    if (this.#state !== 'readable') return;
    this.#state = 'errored';
    this.#error = error;
    this.#queue = [];
    for (const read of this.#reads.splice(0)) read.reject(error);
    this.#reader?.closed.reject(error);
  }
  #pull() {
    if (!this.#started || this.#closing || this.#state !== 'readable' || !this.#source.pull) return;
    if (!this.#reads.length && this.#held() >= this.#limit) return;
    if (this.#pulling) { this.#again = true; return; }
    this.#pulling = true;
    (async () => this.#source.pull(this.#controller))().then(() => {
      this.#pulling = false;
      if (this.#again) { this.#again = false; this.#pull(); }
    }, (error) => this.#fail(error));
  }
  async #read() {
    if (this.#queue.length) {
      const { chunk } = this.#queue.shift();
      if (this.#closing && !this.#queue.length) this.#close();
      else this.#pull();
      return { value: chunk, done: false };
    }
    if (this.#state === 'errored') throw this.#error;
    if (this.#state === 'closed') return { value: undefined, done: true };
    const read = Promise.withResolvers();
    this.#reads.push(read);
    this.#pull();
    return read.promise;
  }
  async #cancel(reason) {
    if (this.#state === 'errored') throw this.#error;
    if (this.#state === 'closed') return;
    this.#queue = [];
    this.#close();
    await this.#source.cancel?.(reason);
  }

  get locked() { return this.#reader !== null; }
  getReader() {
    if (this.#reader) throw new TypeError('ReadableStream: the stream is locked');
    const closed = Promise.withResolvers(), stream = this;
    closed.promise.catch(() => {});
    if (this.#state === 'closed') closed.resolve();
    if (this.#state === 'errored') closed.reject(this.#error);
    this.#reader = { closed };
    let released = false;
    const held = () => { if (released) throw new TypeError('ReadableStream: the reader has released the stream'); };
    return {
      get closed() { return closed.promise; },
      async read() { held(); return stream.#read(); },
      async cancel(reason) { held(); return stream.#cancel(reason); },
      releaseLock() {
        if (released) return;
        released = true;
        stream.#reader = null;
        for (const read of stream.#reads.splice(0)) read.reject(new TypeError('ReadableStream: the reader has released the stream'));
      },
    };
  }
  async cancel(reason) {
    if (this.#reader) throw new TypeError('ReadableStream: the stream is locked');
    return this.#cancel(reason);
  }
  tee() {
    const reader = this.getReader(), controllers = [], canceled = [false, false];
    const pull = async () => {
      try {
        const { value, done } = await reader.read();
        controllers.forEach((c, i) => { if (!canceled[i]) done ? c.close() : c.enqueue(value); });
      } catch (error) { for (const c of controllers) c.error(error); }
    };
    let pulling = null;
    const once = () => (pulling ??= pull().finally(() => { pulling = null; }));
    return [0, 1].map((i) => new ReadableStream({
      start(c) { controllers[i] = c; },
      pull: once,
      async cancel(reason) { canceled[i] = true; if (canceled[0] && canceled[1]) await reader.cancel(reason); },
    }));
  }
  async *values({ preventCancel = false } = {}) {
    const reader = this.getReader();
    let finished = false;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) { finished = true; return; }
        yield value;
      }
    } catch (error) { finished = true; throw error; } finally {
      if (!finished && !preventCancel) await reader.cancel();
      reader.releaseLock();
    }
  }
  static from(iterable) {
    const iterator = (iterable[Symbol.asyncIterator] ?? iterable[Symbol.iterator]).call(iterable);
    return new ReadableStream({
      async pull(c) { const { value, done } = await iterator.next(); done ? c.close() : c.enqueue(await value); },
      async cancel(reason) { await iterator.return?.(reason); },
    }, { highWaterMark: 0 });
  }
  get [Symbol.toStringTag]() { return 'ReadableStream'; }
}
Object.defineProperty(ReadableStream.prototype, Symbol.asyncIterator, { value: ReadableStream.prototype.values, writable: true, configurable: true });
expose({ ReadableStream });
