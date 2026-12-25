// ReadableStream, WritableStream, TransformStream and what goes with them: the algorithms of
// https://streams.spec.whatwg.org, with its names shortened. The state of each object is in a
// record of its own (s: a stream, r: a reader, w: a writer, c: a controller), which the algorithms
// use; the classes only check their arguments.
const { ReadableStream, WritableStream, TransformStream, TextDecoderStream, streamParts } = (() => {
const nothing = () => {};
const chain = Function.prototype.call.bind(Promise.prototype.then); // whatever programs do to Promise
const PromiseOf = Promise, whenAborted = onAbort;
const resolvedWith = (value) => new PromiseOf((resolve) => resolve(value));
const rejectedWith = (error) => PromiseOf.reject(error);
const handled = (promise) => { chain(promise, undefined, nothing); return promise; };
const deferred = () => {
  let resolve, reject;
  const promise = new PromiseOf((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject, pending: true };
};
const settle = (d, value) => { if (d.pending) { d.pending = false; d.resolve(value); } };
const refuse = (d, error) => { if (d.pending) { d.pending = false; d.reject(error); } handled(d.promise); };
const refusedNow = (error) => { const d = deferred(); refuse(d, error); return d; };
const settledNow = (value) => { const d = deferred(); settle(d, value); return d; };

// First in, first out, with the sizes that a strategy gave.
class Queue {
  #items = []; #head = 0; total = 0;
  get length() { return this.#items.length - this.#head; }
  get first() { return this.#items[this.#head]; }
  push(value, size) {
    if (typeof size !== 'number' || !(size >= 0) || size === Infinity) throw new RangeError('the size of a chunk must be a finite number that is not negative');
    this.#items.push({ value, size });
    this.total += size;
  }
  shift() {
    const { value, size } = this.#items[this.#head];
    this.#items[this.#head++] = undefined;
    if (this.#head > 64 && this.#head * 2 > this.#items.length) { this.#items = this.#items.slice(this.#head); this.#head = 0; }
    this.total = Math.max(0, this.total - size);
    return value;
  }
  clear() { this.#items = []; this.#head = 0; this.total = 0; }
}

// ---- Arguments

const isDictionary = (value) => value === undefined || value === null || typeof value === 'object' || typeof value === 'function';
const dictionary = (value, what) => { if (!isDictionary(value)) throw new TypeError(`${what} must be an object`); return value ?? {}; };
const callback = (from, name) => {
  const value = from[name];
  if (value !== undefined && typeof value !== 'function') throw internal.check.invalidType(name, 'function', value);
  return value;
};
// A method that answers a promise, whatever it does.
const promising = (method, self) => (method === undefined ? () => resolvedWith(undefined) : (...args) => { try { return resolvedWith(Reflect.apply(method, self, args)); } catch (error) { return rejectedWith(error); } });
const strategyOf = (value) => {
  const strategy = dictionary(value, 'the strategy'), highWaterMark = strategy.highWaterMark, size = callback(strategy, 'size');
  return { highWaterMark: highWaterMark === undefined ? undefined : Number(highWaterMark), size: size && ((chunk) => Number(size(chunk))) };
};
const highWaterMarkOf = ({ highWaterMark }, usual) => {
  if (highWaterMark === undefined) return usual;
  if (Number.isNaN(highWaterMark) || highWaterMark < 0) throw new RangeError('highWaterMark must be a number that is not negative');
  return highWaterMark;
};
const one = () => 1;
const naturalNumber = (value, what) => {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n) || n < 0 || n > Number.MAX_SAFE_INTEGER) throw new TypeError(`${what} must be a number that is not negative`);
  return n;
};
const illegal = (name) => new TypeError(`${name} cannot be constructed`);
const wrongThis = (what) => new TypeError(`this is not a ${what}`);
const MAKE = Symbol('make');

// ---- Readable streams

let readableOf, isReadable;
const newReadable = () => ({ state: 'readable', reader: null, error: undefined, disturbed: false, controller: null, object: null });
const makeReadable = (s) => new ReadableStream(MAKE, s);

// Those of node:stream who wait for the end of a stream.
const tellOver = (s, error) => { const all = s.watchers; s.watchers = undefined; for (const one of all ?? []) one(error); };
const rsClose = (s) => {
  s.state = 'closed';
  tellOver(s);
  const r = s.reader;
  if (!r) return;
  settle(r.closed);
  if (!r.byob) for (const request of r.requests.splice(0)) request.close();
};
const rsError = (s, error) => {
  s.state = 'errored';
  s.error = error;
  tellOver(s, error);
  const r = s.reader;
  if (!r) return;
  refuse(r.closed, error);
  for (const request of r.requests.splice(0)) request.error(error);
};
const rsCancel = (s, reason) => {
  s.disturbed = true;
  if (s.state === 'closed') return resolvedWith(undefined);
  if (s.state === 'errored') return rejectedWith(s.error);
  rsClose(s);
  if (s.reader?.byob) for (const request of s.reader.requests.splice(0)) request.close(undefined);
  return chain(s.controller.cancelSteps(reason), nothing);
};
const waiting = (s, byob) => (s.reader && s.reader.byob === byob ? s.reader.requests.length : 0);

const attachReader = (s, byob) => {
  if (s.reader) throw new TypeError('ReadableStream: the stream is locked');
  if (byob && !s.controller.bytes) throw new TypeError('ReadableStream: a BYOB reader needs a stream of type "bytes"');
  const r = { s, byob, requests: [], closed: s.state === 'closed' ? settledNow() : s.state === 'errored' ? refusedNow(s.error) : deferred() };
  handled(r.closed.promise);
  s.reader = r;
  return r;
};
const releaseReader = (r) => {
  const { s } = r, error = new TypeError('ReadableStream: the reader has released the stream');
  if (r.closed.pending) refuse(r.closed, error); else r.closed = refusedNow(error);
  s.controller.releaseSteps();
  s.reader = null;
  r.s = null;
  for (const request of r.requests.splice(0)) request.error(error);
};
const readFrom = (r, request) => {
  const { s } = r;
  s.disturbed = true;
  if (s.state === 'closed') request.close();
  else if (s.state === 'errored') request.error(s.error);
  else s.controller.pullSteps(request);
};
const readPromise = (r) => new PromiseOf((resolve, reject) => readFrom(r, { chunk: (value) => resolve({ value, done: false }), close: () => resolve({ value: undefined, done: true }), error: reject }));

// What both kinds of controller do: ask the source for more, one request at a time.
class PullingController {
  started = false; closeRequested = false; pulling = false; again = false;
  pull = undefined; cancel = undefined; s = null; highWaterMark = 0; size = undefined;
  constructor(s, highWaterMark) { this.s = s; this.highWaterMark = highWaterMark; s.controller = this; }
  get desired() { return this.s.state === 'errored' ? null : this.s.state === 'closed' ? 0 : this.highWaterMark - this.queue.total; }
  callPull() {
    if (!this.shouldPull()) return;
    if (this.pulling) { this.again = true; return; }
    this.pulling = true;
    chain(this.pull(), () => {
      this.pulling = false;
      if (this.again) { this.again = false; this.callPull(); }
    }, (error) => this.fail(error));
  }
  begin(start) {
    chain(resolvedWith(start()), () => { this.started = true; this.callPull(); }, (error) => this.fail(error));
  }
  clear() { this.pull = this.cancel = this.size = undefined; }
}

class DefaultControls extends PullingController {
  bytes = false; queue = new Queue();
  constructor(s, highWaterMark, size) { super(s, highWaterMark); this.size = size; }
  get open() { return !this.closeRequested && this.s.state === 'readable'; }
  shouldPull() { return this.open && this.started && (waiting(this.s, false) > 0 || this.desired > 0); }
  close() {
    if (!this.open) return;
    this.closeRequested = true;
    if (!this.queue.length) { this.clear(); rsClose(this.s); }
  }
  enqueue(chunk) {
    if (!this.open) return;
    if (waiting(this.s, false)) this.s.reader.requests.shift().chunk(chunk);
    else {
      try { this.queue.push(chunk, this.size === one ? 1 : this.size(chunk)); } catch (error) { this.fail(error); throw error; }
    }
    this.callPull();
  }
  fail(error) {
    if (this.s.state !== 'readable') return;
    this.queue.clear();
    this.clear();
    rsError(this.s, error);
  }
  cancelSteps(reason) {
    this.queue.clear();
    const result = this.cancel(reason);
    this.clear();
    return result;
  }
  pullSteps(request) {
    if (this.queue.length) {
      const chunk = this.queue.shift();
      if (this.closeRequested && !this.queue.length) { this.clear(); rsClose(this.s); } else this.callPull();
      request.chunk(chunk);
    } else {
      this.s.reader.requests.push(request);
      this.callPull();
    }
  }
  releaseSteps() {}
}

const transferred = (buffer) => {
  if (!(buffer instanceof ArrayBuffer)) throw new TypeError('the buffer cannot be transferred');
  if (buffer.detached) throw new TypeError('the buffer is detached');
  return buffer.transfer();
};
class ByteControls extends PullingController {
  bytes = true; chunks = []; total = 0; into = []; request = null; autoAllocate = undefined;
  constructor(s, highWaterMark, autoAllocate) { super(s, highWaterMark); this.autoAllocate = autoAllocate; }
  get queue() { return this; } // for `desired`
  shouldPull() { return this.s.state === 'readable' && !this.closeRequested && this.started && (waiting(this.s, false) > 0 || waiting(this.s, true) > 0 || this.desired > 0); }
  reset() { this.chunks = []; this.total = 0; }
  invalidate() { if (this.request) { this.request.c = null; this.request.view = null; this.request = null; } }
  push(buffer, offset, length) { this.chunks.push({ buffer, offset, length }); this.total += length; }
  close() {
    if (this.closeRequested || this.s.state !== 'readable') return;
    if (this.total > 0) { this.closeRequested = true; return; }
    const [first] = this.into;
    if (first && first.filled % first.elementSize) {
      const error = new TypeError('ReadableStream: the stream was closed in the middle of an element');
      this.fail(error);
      throw error;
    }
    this.clear();
    rsClose(this.s);
  }
  enqueue(view) {
    if (this.closeRequested || this.s.state !== 'readable') return;
    const { byteOffset, byteLength } = view, buffer = transferred(view.buffer), [first] = this.into;
    if (first) {
      if (first.buffer.detached) throw new TypeError('the buffer of the BYOB request is detached');
      this.invalidate();
      first.buffer = transferred(first.buffer);
      if (first.kind === 'none') this.keepDetached(first);
    }
    if (this.s.reader && !this.s.reader.byob) {
      while (this.s.reader.requests.length && this.total) this.answerFromQueue(this.s.reader.requests.shift());
      if (!this.s.reader.requests.length) this.push(buffer, byteOffset, byteLength);
      else {
        if (this.into.length) this.into.shift();
        this.s.reader.requests.shift().chunk(new Uint8Array(buffer, byteOffset, byteLength));
      }
    } else {
      this.push(buffer, byteOffset, byteLength);
      if (this.s.reader) this.commit(this.fillFromQueue());
    }
    this.callPull();
  }
  pushCopy(buffer, offset, length) {
    let copy;
    try { copy = buffer.slice(offset, offset + length); } catch (error) { this.fail(error); throw error; }
    this.push(copy, 0, length);
  }
  keepDetached(d) { if (d.filled) this.pushCopy(d.buffer, d.offset, d.filled); this.into.shift(); }
  // Copies what is there into `d`; whether that is enough.
  fill(d) {
    const most = d.filled + Math.min(this.total, d.length - d.filled), aligned = most - (most % d.elementSize), ready = aligned >= d.least;
    let left = (ready ? aligned : most) - d.filled;
    while (left > 0) {
      const [head] = this.chunks, n = Math.min(left, head.length);
      new Uint8Array(d.buffer, d.offset + d.filled, n).set(new Uint8Array(head.buffer, head.offset, n));
      if (head.length === n) this.chunks.shift(); else { head.offset += n; head.length -= n; }
      this.total -= n;
      d.filled += n;
      left -= n;
    }
    return ready;
  }
  drained() { if (!this.total && this.closeRequested) { this.clear(); rsClose(this.s); } else this.callPull(); }
  fillFromQueue() {
    const filled = [];
    while (this.into.length && this.total) { if (this.fill(this.into[0])) filled.push(this.into.shift()); }
    return filled;
  }
  answerFromQueue(request) {
    const { buffer, offset, length } = this.chunks.shift();
    this.total -= length;
    this.drained();
    request.chunk(new Uint8Array(buffer, offset, length));
  }
  viewOf(d) { return new d.View(transferred(d.buffer), d.offset, d.filled / d.elementSize); }
  commit(list) {
    for (const d of list) {
      const done = this.s.state === 'closed', view = this.viewOf(d), request = this.s.reader.requests.shift();
      if (done) request.close(view); else request.chunk(view);
    }
  }
  pullInto(view, min, request) {
    const { s } = this, View = view instanceof DataView ? DataView : TYPED.get(Object.prototype.toString.call(view)), elementSize = View.BYTES_PER_ELEMENT ?? 1, { byteOffset: offset, byteLength: length } = view;
    let buffer;
    try { buffer = transferred(view.buffer); } catch (error) { request.error(error); return; }
    const d = { buffer, whole: buffer.byteLength, offset, length, filled: 0, least: min * elementSize, elementSize, View, kind: 'byob' };
    if (!this.into.length) {
      if (s.state === 'closed') { request.close(new View(d.buffer, d.offset, 0)); return; }
      if (this.total) {
        if (this.fill(d)) { const full = this.viewOf(d); this.drained(); request.chunk(full); return; }
        if (this.closeRequested) { const error = new TypeError('ReadableStream: the stream ended before the view was full enough'); this.fail(error); request.error(error); return; }
      }
      this.into.push(d);
      s.reader.requests.push(request);
      this.callPull();
      return;
    }
    this.into.push(d);
    s.reader.requests.push(request);
  }
  respond(n) {
    const [first] = this.into;
    if (this.s.state === 'closed') { if (n) throw new TypeError('ReadableStream: the stream is closed, so nothing can be written'); } else {
      if (!n) throw new TypeError('ReadableStream: respond(0) needs a closed stream');
      if (first.filled + n > first.length) throw new RangeError('ReadableStream: more bytes than the view holds');
    }
    first.buffer = transferred(first.buffer);
    this.responded(n);
  }
  respondWith(view) {
    const [first] = this.into;
    if (this.s.state === 'closed') { if (view.byteLength) throw new TypeError('ReadableStream: the stream is closed, so nothing can be written'); } else if (!view.byteLength) throw new TypeError('ReadableStream: an empty view needs a closed stream');
    if (first.offset + first.filled !== view.byteOffset) throw new RangeError('ReadableStream: the view starts at another place');
    if (first.whole !== view.buffer.byteLength) throw new RangeError('ReadableStream: the view has a buffer of another size');
    if (first.filled + view.byteLength > first.length) throw new RangeError('ReadableStream: more bytes than the view holds');
    const { byteLength } = view;
    first.buffer = transferred(view.buffer);
    this.responded(byteLength);
  }
  responded(n) {
    const [first] = this.into;
    this.invalidate();
    if (this.s.state === 'closed') {
      if (first.kind === 'none') this.into.shift();
      const list = [];
      while (list.length < waiting(this.s, true)) list.push(this.into.shift());
      this.commit(list);
    } else {
      first.filled += n;
      if (first.kind === 'none') { this.keepDetached(first); this.commit(this.fillFromQueue()); } else if (first.filled >= first.least) {
        this.into.shift();
        const rest = first.filled % first.elementSize;
        if (rest) { const end = first.offset + first.filled; this.pushCopy(first.buffer, end - rest, rest); }
        first.filled -= rest;
        const list = this.fillFromQueue();
        this.commit([first, ...list]);
      }
    }
    this.callPull();
  }
  fail(error) {
    if (this.s.state !== 'readable') return;
    this.invalidate();
    this.into = [];
    this.reset();
    this.clear();
    rsError(this.s, error);
  }
  cancelSteps(reason) {
    this.invalidate();
    this.into = [];
    this.reset();
    const result = this.cancel(reason);
    this.clear();
    return result;
  }
  pullSteps(request) {
    if (this.total) { this.answerFromQueue(request); return; }
    if (this.autoAllocate !== undefined) {
      let buffer;
      try { buffer = new ArrayBuffer(this.autoAllocate); } catch (error) { request.error(error); return; }
      this.into.push({ buffer, whole: this.autoAllocate, offset: 0, length: this.autoAllocate, filled: 0, least: 1, elementSize: 1, View: Uint8Array, kind: 'default' });
    }
    this.s.reader.requests.push(request);
    this.callPull();
  }
  releaseSteps() { if (this.into.length) { this.into[0].kind = 'none'; this.into.length = 1; } }
}
const TYPED = new Map([Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array, ...(globalThis.Float16Array ? [Float16Array] : [])].map((View) => [`[object ${View.name}]`, View]));

// Streams that the runtime makes for itself.
const readableFrom = (start, pull, cancel, highWaterMark = 1, size = one) => {
  const s = newReadable(), c = new DefaultControls(s, highWaterMark, size);
  c.pull = pull;
  c.cancel = cancel;
  c.begin(start);
  return s;
};
const readableBytesFrom = (start, pull, cancel) => {
  const s = newReadable(), c = new ByteControls(s, 0, undefined);
  c.pull = pull;
  c.cancel = cancel;
  c.begin(start);
  return s;
};

const rsTee = (s, clone = false) => (s.controller.bytes ? teeBytes(s) : teeDefault(s, clone));
const teeDefault = (s, clone) => {
  const r = attachReader(s, false), canceled = [false, false], reasons = [], finished = deferred(), branches = [];
  let reading = false, again = false;
  const pull = () => {
    if (reading) { again = true; return resolvedWith(undefined); }
    reading = true;
    readFrom(r, {
      chunk(value) {
        queueMicrotask(() => {
          again = false;
          let second = value;
          if (!canceled[1] && clone) {
            try { second = structuredClone(value); } catch (error) {
              for (const branch of branches) branch.controller.fail(error);
              settle(finished, rsCancel(s, error));
              return;
            }
          }
          if (!canceled[0]) branches[0].controller.enqueue(value);
          if (!canceled[1]) branches[1].controller.enqueue(second);
          reading = false;
          if (again) pull();
        });
      },
      close() {
        reading = false;
        branches.forEach((branch, i) => { if (!canceled[i]) branch.controller.close(); });
        if (!canceled[0] || !canceled[1]) settle(finished);
      },
      error() { reading = false; },
    });
    return resolvedWith(undefined);
  };
  const cancel = (i) => (reason) => {
    canceled[i] = true;
    reasons[i] = reason;
    if (canceled[1 - i]) settle(finished, rsCancel(s, [reasons[0], reasons[1]]));
    return finished.promise;
  };
  for (const i of [0, 1]) branches.push(readableFrom(nothing, pull, cancel(i)));
  chain(r.closed.promise, undefined, (error) => {
    for (const branch of branches) branch.controller.fail(error);
    if (!canceled[0] || !canceled[1]) settle(finished);
  });
  return branches;
};
const copyOf = (view) => new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
const teeBytes = (s) => {
  let r = attachReader(s, false), reading = false;
  const canceled = [false, false], again = [false, false], reasons = [], finished = deferred(), branches = [];
  const watch = (reader) => chain(reader.closed.promise, undefined, (error) => {
    if (reader !== r) return;
    for (const branch of branches) branch.controller.fail(error);
    if (!canceled[0] || !canceled[1]) settle(finished);
  });
  const next = () => {
    reading = false;
    if (again[0]) pull(0); else if (again[1]) pull(1);
  };
  const failBoth = (error) => { for (const branch of branches) branch.controller.fail(error); settle(finished, rsCancel(s, error)); };
  const pullDefault = () => {
    if (r.byob) { releaseReader(r); r = attachReader(s, false); watch(r); }
    readFrom(r, {
      chunk(value) {
        queueMicrotask(() => {
          again[0] = again[1] = false;
          let second = value;
          if (!canceled[0] && !canceled[1]) { try { second = copyOf(value); } catch (error) { failBoth(error); return; } }
          if (!canceled[0]) branches[0].controller.enqueue(value);
          if (!canceled[1]) branches[1].controller.enqueue(second);
          next();
        });
      },
      close() {
        reading = false;
        branches.forEach((branch, i) => { if (!canceled[i]) branch.controller.close(); });
        for (const { controller } of branches) if (controller.into.length) controller.respond(0);
        if (!canceled[0] || !canceled[1]) settle(finished);
      },
      error() { reading = false; },
    });
  };
  const pullInto = (view, i) => {
    if (!r.byob) { releaseReader(r); r = attachReader(s, true); watch(r); }
    const mine = branches[i], other = branches[1 - i];
    s.disturbed = true;
    const request = {
      chunk(value) {
        queueMicrotask(() => {
          again[0] = again[1] = false;
          if (!canceled[1 - i]) {
            let copy;
            try { copy = copyOf(value); } catch (error) { failBoth(error); return; }
            if (!canceled[i]) mine.controller.respondWith(value);
            other.controller.enqueue(copy);
          } else if (!canceled[i]) mine.controller.respondWith(value);
          next();
        });
      },
      close(value) {
        reading = false;
        if (!canceled[i]) mine.controller.close();
        if (!canceled[1 - i]) other.controller.close();
        if (value !== undefined) {
          if (!canceled[i]) mine.controller.respondWith(value);
          if (!canceled[1 - i] && other.controller.into.length) other.controller.respond(0);
        }
        if (!canceled[0] || !canceled[1]) settle(finished);
      },
      error() { reading = false; },
    };
    if (s.state === 'errored') request.error(s.error); else s.controller.pullInto(view, 1, request);
  };
  const pull = (i) => {
    if (reading) { again[i] = true; return resolvedWith(undefined); }
    reading = true;
    const request = byobRequestOf(branches[i].controller);
    if (request) pullInto(request.view, i); else pullDefault();
    return resolvedWith(undefined);
  };
  const cancel = (i) => (reason) => {
    canceled[i] = true;
    reasons[i] = reason;
    if (canceled[1 - i]) settle(finished, rsCancel(s, [reasons[0], reasons[1]]));
    return finished.promise;
  };
  for (const i of [0, 1]) branches.push(readableBytesFrom(nothing, () => pull(i), cancel(i)));
  watch(r);
  return branches;
};

const pipe = (s, to, { preventClose, preventAbort, preventCancel, signal }) => {
  const r = attachReader(s, false), w = attachWriter(to), done = deferred();
  s.disturbed = true;
  let stopping = false, writing = resolvedWith(undefined), onAbort;
  const finish = (failed, error) => {
    releaseWriter(w);
    releaseReader(r);
    onAbort = nothing;
    if (failed) done.reject(error); else done.resolve(undefined);
  };
  const written = () => { const before = writing; return chain(before, () => (before === writing ? undefined : written())); };
  const stop = (action, failed, error) => {
    if (stopping) return;
    stopping = true;
    const act = () => {
      if (action) chain(action(), () => finish(failed, error), (other) => finish(true, other));
      else finish(failed, error);
    };
    if (to.state === 'writable' && !closing(to)) chain(written(), act); else act();
  };
  if (signal) {
    onAbort = () => {
      const error = signal.reason;
      stop(() => {
        const actions = [];
        if (!preventAbort) actions.push(to.state === 'writable' ? wsAbort(to, error) : resolvedWith(undefined));
        if (!preventCancel) actions.push(s.state === 'readable' ? rsCancel(s, error) : resolvedWith(undefined));
        return PromiseOf.all(actions);
      }, true, error);
    };
    if (signal.aborted) { onAbort(); return done.promise; }
    whenAborted(signal, () => onAbort());
  }
  const sourceFailed = (error) => (preventAbort ? stop(undefined, true, error) : stop(() => wsAbort(to, error), true, error));
  const targetFailed = (error) => (preventCancel ? stop(undefined, true, error) : stop(() => rsCancel(s, error), true, error));
  const sourceClosed = () => (preventClose ? stop() : stop(() => closeSafely(w)));
  if (s.state === 'errored') sourceFailed(s.error); else chain(r.closed.promise, undefined, sourceFailed);
  if (to.state === 'errored') targetFailed(to.error); else chain(w.closed.promise, undefined, targetFailed);
  if (s.state === 'closed') sourceClosed(); else chain(r.closed.promise, sourceClosed, nothing);
  if (closing(to) || to.state === 'closed') {
    const error = new TypeError('WritableStream: the stream is closed');
    if (preventCancel) stop(undefined, true, error); else stop(() => rsCancel(s, error), true, error);
  }
  const step = () => {
    if (stopping) return resolvedWith(true);
    return chain(w.ready.promise, () => new PromiseOf((resolve, reject) => {
      if (stopping) { resolve(true); return; }
      readFrom(r, { chunk: (value) => {
        // What has been read is written, also when something ends the pipe before that.
        const before = deferred();
        writing = before.promise;
        queueMicrotask(() => { chain(w.s ? writeTo(w, value) : resolvedWith(), before.resolve, before.resolve); resolve(false); });
      }, close: () => resolve(true), error: reject });
    }));
  };
  const loop = () => chain(step(), (over) => { if (!over) loop(); }, nothing);
  loop();
  return done.promise;
};

class ReadableStream {
  #s;
  static {
    readableOf = (stream) => stream.#s;
    isReadable = (value) => typeof value === 'object' && value !== null && #s in value;
  }
  constructor(source = {}, strategy = {}) {
    if (source === MAKE) { this.#s = strategy; strategy.object = this; return; }
    if (source === null) throw new TypeError('ReadableStream: the source must be an object');
    dictionary(source, 'the source');
    const { highWaterMark, size } = strategyOf(strategy);
    const autoAllocate = source.autoAllocateChunkSize, cancel = callback(source, 'cancel'), pull = callback(source, 'pull'), start = callback(source, 'start');
    let { type } = source;
    if (type !== undefined && (type = String(type)) !== 'bytes') throw new TypeError(`ReadableStream: there is no type ${type}`);
    const s = this.#s = newReadable();
    s.object = this;
    let c, object;
    if (type) {
      if (size) throw new RangeError('ReadableStream: a stream of bytes has no size function');
      const limit = highWaterMarkOf({ highWaterMark }, 0), chunk = autoAllocate === undefined ? undefined : naturalNumber(autoAllocate, 'autoAllocateChunkSize');
      if (chunk === 0) throw new TypeError('ReadableStream: autoAllocateChunkSize must not be 0');
      c = new ByteControls(s, limit, chunk);
      object = new ReadableByteStreamController(MAKE, c);
    } else {
      c = new DefaultControls(s, highWaterMarkOf({ highWaterMark }, 1), size ?? one);
      object = new ReadableStreamDefaultController(MAKE, c);
    }
    const pulling = promising(pull, source);
    c.pull = () => pulling(object);
    c.cancel = promising(cancel, source);
    c.begin(() => (start ? Reflect.apply(start, source, [object]) : undefined));
  }
  get locked() { return this.#s.reader !== null; }
  cancel(reason) {
    if (!isReadable(this)) return rejectedWith(wrongThis('ReadableStream'));
    if (this.#s.reader) return rejectedWith(new TypeError('ReadableStream: the stream is locked'));
    return rsCancel(this.#s, reason);
  }
  getReader(options) {
    if (!isReadable(this)) throw wrongThis('ReadableStream');
    let { mode } = dictionary(options, 'the options');
    if (mode === undefined) return new ReadableStreamDefaultReader(this);
    if ((mode = String(mode)) !== 'byob') throw new TypeError(`ReadableStream: there is no mode ${mode}`);
    return new ReadableStreamBYOBReader(this);
  }
  pipeThrough(transform, options) {
    if (!isReadable(this)) throw wrongThis('ReadableStream');
    if (typeof transform !== 'object' || transform === null) throw new TypeError('ReadableStream: pipeThrough needs { readable, writable }');
    const { readable } = transform;
    if (!isReadable(readable)) throw new TypeError('ReadableStream: readable must be a ReadableStream');
    const { writable } = transform;
    if (!isWritable(writable)) throw new TypeError('ReadableStream: writable must be a WritableStream');
    const chosen = pipeOptions(options);
    if (this.#s.reader) throw new TypeError('ReadableStream: the stream is locked');
    if (writableOf(writable).writer) throw new TypeError('WritableStream: the stream is locked');
    handled(pipe(this.#s, writableOf(writable), chosen));
    return readable;
  }
  pipeTo(target, options) {
    try {
      if (!isReadable(this)) throw wrongThis('ReadableStream');
      if (!isWritable(target)) throw new TypeError('ReadableStream: pipeTo needs a WritableStream');
      const chosen = pipeOptions(options);
      if (this.#s.reader) throw new TypeError('ReadableStream: the stream is locked');
      if (writableOf(target).writer) throw new TypeError('WritableStream: the stream is locked');
      return pipe(this.#s, writableOf(target), chosen);
    } catch (error) { return rejectedWith(error); }
  }
  tee() {
    if (!isReadable(this)) throw wrongThis('ReadableStream');
    return rsTee(this.#s).map(makeReadable);
  }
  values(options) {
    if (!isReadable(this)) throw wrongThis('ReadableStream');
    const { preventCancel } = dictionary(options, 'the options');
    return makeIterator(attachReader(this.#s, false), !!preventCancel);
  }
  static from(iterable) {
    if (iterable === null || typeof iterable !== 'object' && typeof iterable !== 'function') throw new TypeError('ReadableStream.from needs something to iterate over');
    let method = iterable[Symbol.asyncIterator];
    if (method === undefined || method === null) method = iterable[Symbol.iterator];
    if (typeof method !== 'function') throw new TypeError('ReadableStream.from needs something to iterate over');
    const iterator = Reflect.apply(method, iterable, []);
    if (typeof iterator !== 'object' && typeof iterator !== 'function' || iterator === null) throw new TypeError('ReadableStream.from: the iterator must be an object');
    const { next } = iterator, sync = method !== iterable[Symbol.asyncIterator];
    const s = readableFrom(nothing, () => {
      let result;
      try { result = PromiseOf.resolve(Reflect.apply(next, iterator, [])); } catch (error) { return rejectedWith(error); }
      return chain(result, (step) => {
        if (typeof step !== 'object' && typeof step !== 'function' || step === null) throw new TypeError('ReadableStream.from: the iterator must answer an object');
        if (step.done) { s.controller.close(); return undefined; }
        const { value } = step;
        if (!sync) { s.controller.enqueue(value); return undefined; }
        return chain(PromiseOf.resolve(value), (chunk) => s.controller.enqueue(chunk));
      });
    }, (reason) => {
      let result;
      try {
        const end = iterator.return;
        if (end === undefined || end === null) return resolvedWith(undefined);
        result = PromiseOf.resolve(Reflect.apply(end, iterator, [reason]));
      } catch (error) { return rejectedWith(error); }
      return chain(result, (step) => { if (typeof step !== 'object' && typeof step !== 'function' || step === null) throw new TypeError('ReadableStream.from: the iterator must answer an object'); });
    }, 0);
    return makeReadable(s);
  }
}
const pipeOptions = (options) => {
  const { preventAbort, preventCancel, preventClose, signal } = dictionary(options, 'the options');
  if (signal !== undefined && !(signal instanceof AbortSignal)) throw new TypeError('signal must be an AbortSignal');
  return { preventAbort: !!preventAbort, preventCancel: !!preventCancel, preventClose: !!preventClose, signal };
};

const iterators = new WeakMap();
const iteratorPrototype = Object.create(Object.getPrototypeOf(Object.getPrototypeOf(async function* () {}).prototype), {
  next: { value: function next() {
    const it = iterators.get(this);
    if (!it) return rejectedWith(new TypeError('this is not an iterator of a ReadableStream'));
    const step = () => {
      if (it.over) return PromiseOf.resolve({ value: undefined, done: true });
      return new PromiseOf((resolve, reject) => {
        const end = () => { it.over = true; releaseReader(it.r); };
        readFrom(it.r, { chunk: (value) => queueMicrotask(() => resolve({ value, done: false })), close() { end(); resolve({ value: undefined, done: true }); }, error(error) { end(); reject(error); } });
      });
    };
    return (it.last = it.last ? chain(it.last, step, step) : step());
  }, writable: true, enumerable: true, configurable: true },
  return: { value: { return(value) {
    const it = iterators.get(this);
    if (!it) return rejectedWith(new TypeError('this is not an iterator of a ReadableStream'));
    const end = () => {
      if (it.over) return PromiseOf.resolve({ value, done: true });
      it.over = true;
      const { s } = it.r;
      const canceled = it.preventCancel ? undefined : rsCancel(s, value);
      releaseReader(it.r);
      return canceled ? chain(canceled, () => ({ value, done: true })) : PromiseOf.resolve({ value, done: true });
    };
    return (it.last = it.last ? chain(it.last, end, end) : end());
  } }.return, writable: true, enumerable: true, configurable: true },
});
const makeIterator = (r, preventCancel) => {
  const iterator = Object.create(iteratorPrototype);
  iterators.set(iterator, { r, preventCancel, over: false, last: null });
  return iterator;
};

const released = () => new TypeError('ReadableStream: the reader has released the stream');
class ReadableStreamDefaultReader {
  #r;
  constructor(stream) {
    if (!isReadable(stream)) throw new TypeError('ReadableStreamDefaultReader needs a ReadableStream');
    this.#r = attachReader(readableOf(stream), false);
  }
  get closed() { return typeof this === 'object' && #r in this ? this.#r.closed.promise : rejectedWith(wrongThis('ReadableStreamDefaultReader')); }
  cancel(reason) {
    if (!(typeof this === 'object' && #r in this)) return rejectedWith(wrongThis('ReadableStreamDefaultReader'));
    return this.#r.s ? rsCancel(this.#r.s, reason) : rejectedWith(released());
  }
  read() {
    if (!(typeof this === 'object' && #r in this)) return rejectedWith(wrongThis('ReadableStreamDefaultReader'));
    return this.#r.s ? readPromise(this.#r) : rejectedWith(released());
  }
  releaseLock() { if (this.#r.s) releaseReader(this.#r); }
}
class ReadableStreamBYOBReader {
  #r;
  constructor(stream) {
    if (!isReadable(stream)) throw new TypeError('ReadableStreamBYOBReader needs a ReadableStream');
    this.#r = attachReader(readableOf(stream), true);
  }
  get closed() { return typeof this === 'object' && #r in this ? this.#r.closed.promise : rejectedWith(wrongThis('ReadableStreamBYOBReader')); }
  cancel(reason) {
    if (!(typeof this === 'object' && #r in this)) return rejectedWith(wrongThis('ReadableStreamBYOBReader'));
    return this.#r.s ? rsCancel(this.#r.s, reason) : rejectedWith(released());
  }
  read(view, options) {
    let min;
    try {
      if (!(typeof this === 'object' && #r in this)) throw wrongThis('ReadableStreamBYOBReader');
      if (!ArrayBuffer.isView(view)) throw new TypeError('ReadableStreamBYOBReader: read needs a view of a buffer');
      ({ min = 1 } = dictionary(options, 'the options'));
      min = naturalNumber(min, 'min');
      if (!view.byteLength) throw new TypeError('ReadableStreamBYOBReader: the view is empty');
      if (!view.buffer.byteLength) throw new TypeError('ReadableStreamBYOBReader: the buffer is empty');
      if (view.buffer.detached) throw new TypeError('ReadableStreamBYOBReader: the buffer is detached');
      if (!min) throw checks.invalidValue('options.min', min, 'must be a positive integer');
      if (min > (view instanceof DataView ? view.byteLength : view.length)) throw checks.outOfRange('options.min', `<= ${view instanceof DataView ? view.byteLength : view.length}`, min);
      if (!this.#r.s) throw released();
    } catch (error) { return rejectedWith(error); }
    const { s } = this.#r;
    return new PromiseOf((resolve, reject) => {
      s.disturbed = true;
      const request = { chunk: (value) => resolve({ value, done: false }), close: (value) => resolve({ value, done: true }), error: reject };
      if (s.state === 'errored') reject(s.error); else s.controller.pullInto(view, min, request);
    });
  }
  releaseLock() { if (this.#r.s) releaseReader(this.#r); }
}
class ReadableStreamDefaultController {
  #c;
  constructor(key, c) { if (key !== MAKE) throw illegal('ReadableStreamDefaultController'); this.#c = c; }
  get desiredSize() { return this.#c.desired; }
  close() { if (!this.#c.open) throw new TypeError('ReadableStream: the stream is closed'); this.#c.close(); }
  enqueue(chunk) { if (!this.#c.open) throw new TypeError('ReadableStream: the stream is closed'); this.#c.enqueue(chunk); }
  error(error) { this.#c.fail(error); }
}
const byobRequestOf = (c) => {
  if (!c.request && c.into.length) {
    const [first] = c.into;
    c.request = { c, view: new Uint8Array(first.buffer, first.offset + first.filled, first.length - first.filled), object: null };
  }
  return c.request;
};
class ReadableByteStreamController {
  #c;
  constructor(key, c) { if (key !== MAKE) throw illegal('ReadableByteStreamController'); this.#c = c; }
  get byobRequest() {
    const request = byobRequestOf(this.#c);
    return request && (request.object ??= new ReadableStreamBYOBRequest(MAKE, request));
  }
  get desiredSize() { return this.#c.desired; }
  close() {
    if (this.#c.closeRequested || this.#c.s.state !== 'readable') throw new TypeError('ReadableStream: the stream is closed');
    this.#c.close();
  }
  enqueue(chunk) {
    if (!ArrayBuffer.isView(chunk)) throw new TypeError('ReadableStream: a stream of bytes needs a view of a buffer');
    if (!chunk.byteLength || !chunk.buffer.byteLength) throw new TypeError('ReadableStream: the chunk is empty');
    if (this.#c.closeRequested || this.#c.s.state !== 'readable') throw new TypeError('ReadableStream: the stream is closed');
    this.#c.enqueue(chunk);
  }
  error(error) { this.#c.fail(error); }
}
class ReadableStreamBYOBRequest {
  #q;
  constructor(key, q) { if (key !== MAKE) throw illegal('ReadableStreamBYOBRequest'); this.#q = q; }
  get view() { return this.#q.view; }
  respond(bytesWritten) {
    const q = this.#q, n = naturalNumber(bytesWritten, 'bytesWritten');
    if (!q.c) throw new TypeError('ReadableStream: this request has been answered');
    if (q.view.buffer.detached) throw new TypeError('ReadableStream: the buffer is detached');
    q.c.respond(n);
  }
  respondWithNewView(view) {
    if (!ArrayBuffer.isView(view)) throw new TypeError('ReadableStream: respondWithNewView needs a view of a buffer');
    if (!this.#q.c) throw new TypeError('ReadableStream: this request has been answered');
    if (view.buffer.detached) throw new TypeError('ReadableStream: the buffer is detached');
    this.#q.c.respondWith(view);
  }
}

// ---- Writable streams

let writableOf, isWritable;
const newWritable = () => ({ state: 'writable', error: undefined, writer: null, controller: null, inFlightWrite: null, closeRequest: null, inFlightClose: null, abort: null, writes: [], pressure: false });
const makeWritable = (s) => new WritableStream(MAKE, s);
const closing = (s) => s.closeRequest !== null || s.inFlightClose !== null;
const CLOSE = Symbol('close');

const attachWriter = (s) => {
  if (s.writer) throw new TypeError('WritableStream: the stream is locked');
  const w = { s, ready: null, closed: null };
  s.writer = w;
  if (s.state === 'writable') { w.ready = !closing(s) && s.pressure ? deferred() : settledNow(); w.closed = deferred(); }
  else if (s.state === 'erroring') { w.ready = refusedNow(s.error); w.closed = deferred(); }
  else if (s.state === 'closed') { w.ready = settledNow(); w.closed = settledNow(); }
  else { w.ready = refusedNow(s.error); w.closed = refusedNow(s.error); }
  handled(w.ready.promise);
  handled(w.closed.promise);
  return w;
};
const refuseReady = (w, error) => { if (w.ready.pending) refuse(w.ready, error); else w.ready = refusedNow(error); };
const releaseWriter = (w) => {
  const error = new TypeError('WritableStream: the writer has released the stream');
  refuseReady(w, error);
  if (w.closed.pending) refuse(w.closed, error); else w.closed = refusedNow(error);
  w.s.writer = null;
  w.s = null;
};
const setPressure = (s, pressure) => {
  if (s.writer && pressure !== s.pressure) { if (pressure) s.writer.ready = deferred(); else settle(s.writer.ready); }
  if (s.writer && pressure !== s.pressure) handled(s.writer.ready.promise);
  s.pressure = pressure;
};
const rejectClose = (s) => {
  if (s.closeRequest) { s.closeRequest.reject(s.error); s.closeRequest = null; }
  if (s.writer) refuse(s.writer.closed, s.error);
  tellOver(s, s.error);
};
const finishErroring = (s) => {
  s.state = 'errored';
  s.controller.queue.clear();
  for (const write of s.writes.splice(0)) write.reject(s.error);
  const { abort } = s;
  if (!abort) { rejectClose(s); return; }
  s.abort = null;
  if (abort.wasErroring) { abort.reject(s.error); rejectClose(s); return; }
  const result = s.controller.abort(abort.reason);
  s.controller.clear();
  chain(result, () => { abort.resolve(); rejectClose(s); }, (error) => { abort.reject(error); rejectClose(s); });
};
const startErroring = (s, error) => {
  s.state = 'erroring';
  s.error = error;
  if (s.writer) refuseReady(s.writer, error);
  if (!s.inFlightWrite && !s.inFlightClose && s.controller.started) finishErroring(s);
};
const dealWithRejection = (s, error) => { if (s.state === 'writable') startErroring(s, error); else finishErroring(s); };
const wsAbort = (s, reason) => {
  if (s.state === 'closed' || s.state === 'errored') return resolvedWith(undefined);
  s.controller.aborter.abort(reason);
  if (s.state === 'closed' || s.state === 'errored') return resolvedWith(undefined);
  if (s.abort) return s.abort.promise;
  const wasErroring = s.state === 'erroring';
  s.abort = { ...deferred(), reason: wasErroring ? undefined : reason, wasErroring };
  const { promise } = s.abort;
  if (!wasErroring) startErroring(s, reason);
  return promise;
};
const wsClose = (s) => {
  if (s.state === 'closed' || s.state === 'errored') return rejectedWith(new TypeError(`WritableStream: the stream is ${s.state === 'closed' ? 'closed' : 'broken'}`));
  s.closeRequest = deferred();
  const { promise } = s.closeRequest;
  if (s.writer && s.pressure && s.state === 'writable') settle(s.writer.ready);
  s.controller.queue.push(CLOSE, 0);
  s.controller.advance();
  return promise;
};
const closeSafely = (w) => {
  const { s } = w;
  if (closing(s) || s.state === 'closed') return resolvedWith(undefined);
  if (s.state === 'errored') return rejectedWith(s.error);
  return wsClose(s);
};
const writeTo = (w, chunk) => {
  const { s } = w, c = s.controller, size = c.sizeOf(chunk);
  if (s !== w.s) return rejectedWith(new TypeError('WritableStream: the writer has released the stream'));
  if (s.state === 'errored') return rejectedWith(s.error);
  if (closing(s) || s.state === 'closed') return rejectedWith(new TypeError('WritableStream: the stream is closed'));
  if (s.state === 'erroring') return rejectedWith(s.error);
  const write = deferred();
  s.writes.push(write);
  c.write(chunk, size);
  return write.promise;
};
class WritableControls {
  queue = new Queue(); started = false; aborter = new AbortController();
  sink = undefined; close = undefined; abort = undefined; s = null; highWaterMark = 0; size = undefined;
  constructor(s, highWaterMark, size) { this.s = s; this.highWaterMark = highWaterMark; this.size = size; s.controller = this; s.pressure = this.desired <= 0; }
  get desired() { return this.highWaterMark - this.queue.total; }
  clear() { this.sink = this.close = this.abort = this.size = undefined; }
  begin(start) {
    chain(resolvedWith(start()), () => { this.started = true; this.advance(); }, (error) => { this.started = true; dealWithRejection(this.s, error); });
  }
  sizeOf(chunk) {
    if (!this.size) return 1;
    if (this.size === one) return 1;
    try { return this.size(chunk); } catch (error) { this.failIfNeeded(error); return 1; }
  }
  write(chunk, size) {
    try { this.queue.push(chunk, size); } catch (error) { this.failIfNeeded(error); return; }
    if (!closing(this.s) && this.s.state === 'writable') setPressure(this.s, this.desired <= 0);
    this.advance();
  }
  failIfNeeded(error) { if (this.s.state === 'writable') this.fail(error); }
  fail(error) { this.clear(); startErroring(this.s, error); }
  advance() {
    const { s } = this;
    if (!this.started || s.inFlightWrite) return;
    if (s.state === 'erroring') { finishErroring(s); return; }
    if (!this.queue.length) return;
    const chunk = this.queue.first.value;
    if (chunk === CLOSE) this.processClose(); else this.processWrite(chunk);
  }
  processClose() {
    const { s } = this;
    s.inFlightClose = s.closeRequest;
    s.closeRequest = null;
    this.queue.shift();
    const result = this.close();
    this.clear();
    chain(result, () => {
      s.inFlightClose.resolve();
      s.inFlightClose = null;
      if (s.state === 'erroring') { s.error = undefined; if (s.abort) { s.abort.resolve(); s.abort = null; } }
      s.state = 'closed';
      if (s.writer) settle(s.writer.closed);
      tellOver(s);
    }, (error) => {
      s.inFlightClose.reject(error);
      s.inFlightClose = null;
      if (s.abort) { s.abort.reject(error); s.abort = null; }
      dealWithRejection(s, error);
    });
  }
  processWrite(chunk) {
    const { s } = this;
    s.inFlightWrite = s.writes.shift();
    chain(this.sink(chunk), () => {
      s.inFlightWrite.resolve();
      s.inFlightWrite = null;
      this.queue.shift();
      if (!closing(s) && s.state === 'writable') setPressure(s, this.desired <= 0);
      this.advance();
    }, (error) => {
      if (s.state === 'writable') this.clear();
      s.inFlightWrite.reject(error);
      s.inFlightWrite = null;
      dealWithRejection(s, error);
    });
  }
}
class WritableStream {
  #s;
  static {
    writableOf = (stream) => stream.#s;
    isWritable = (value) => typeof value === 'object' && value !== null && #s in value;
  }
  constructor(sink = {}, strategy = {}) {
    if (sink === MAKE) { this.#s = strategy; return; }
    if (sink === null) throw new TypeError('WritableStream: the sink must be an object');
    dictionary(sink, 'the sink');
    const { highWaterMark, size } = strategyOf(strategy);
    const abort = callback(sink, 'abort'), close = callback(sink, 'close'), start = callback(sink, 'start');
    if (sink.type !== undefined) throw new RangeError('WritableStream: type must not be given');
    const write = callback(sink, 'write'), s = this.#s = newWritable(), c = new WritableControls(s, highWaterMarkOf({ highWaterMark }, 1), size ?? one), object = new WritableStreamDefaultController(MAKE, c), writing = promising(write, sink), ending = promising(close, sink);
    c.sink = (chunk) => writing(chunk, object);
    c.close = () => ending();
    c.abort = promising(abort, sink);
    c.begin(() => (start ? Reflect.apply(start, sink, [object]) : undefined));
  }
  get locked() { return this.#s.writer !== null; }
  abort(reason) {
    if (!isWritable(this)) return rejectedWith(wrongThis('WritableStream'));
    return this.#s.writer ? rejectedWith(new TypeError('WritableStream: the stream is locked')) : wsAbort(this.#s, reason);
  }
  close() {
    if (!isWritable(this)) return rejectedWith(wrongThis('WritableStream'));
    if (this.#s.writer) return rejectedWith(new TypeError('WritableStream: the stream is locked'));
    return closing(this.#s) ? rejectedWith(new TypeError('WritableStream: the stream is closed')) : wsClose(this.#s);
  }
  getWriter() { if (!isWritable(this)) throw wrongThis('WritableStream'); return new WritableStreamDefaultWriter(this); }
}
class WritableStreamDefaultWriter {
  #w;
  constructor(stream) {
    if (!isWritable(stream)) throw new TypeError('WritableStreamDefaultWriter needs a WritableStream');
    this.#w = attachWriter(writableOf(stream));
  }
  static #check(writer) {
    if (!(typeof writer === 'object' && writer !== null && #w in writer)) throw wrongThis('WritableStreamDefaultWriter');
    if (!writer.#w.s) throw new TypeError('WritableStream: the writer has released the stream');
    return writer.#w;
  }
  get closed() { return typeof this === 'object' && #w in this ? this.#w.closed.promise : rejectedWith(wrongThis('WritableStreamDefaultWriter')); }
  get ready() { return typeof this === 'object' && #w in this ? this.#w.ready.promise : rejectedWith(wrongThis('WritableStreamDefaultWriter')); }
  get desiredSize() {
    const { s } = WritableStreamDefaultWriter.#check(this);
    return s.state === 'errored' || s.state === 'erroring' ? null : s.state === 'closed' ? 0 : s.controller.desired;
  }
  abort(reason) { try { return wsAbort(WritableStreamDefaultWriter.#check(this).s, reason); } catch (error) { return rejectedWith(error); } }
  close() {
    try {
      const { s } = WritableStreamDefaultWriter.#check(this);
      return closing(s) ? rejectedWith(new TypeError('WritableStream: the stream is closed')) : wsClose(s);
    } catch (error) { return rejectedWith(error); }
  }
  write(chunk) { try { return writeTo(WritableStreamDefaultWriter.#check(this), chunk); } catch (error) { return rejectedWith(error); } }
  releaseLock() { if (this.#w.s) releaseWriter(this.#w); }
}
class WritableStreamDefaultController {
  #c;
  constructor(key, c) { if (key !== MAKE) throw illegal('WritableStreamDefaultController'); this.#c = c; }
  get signal() { return this.#c.aborter.signal; }
  error(error) { if (this.#c.s.state === 'writable') this.#c.fail(error); }
}

// ---- Transform streams

// Both sides of a transform. `transform`, `flush` and `cancel` answer promises.
const makeTransform = (start, transform, flush, cancel, { writableLimit = 1, writableSize = one, readableLimit = 0, readableSize = one } = {}) => {
  const t = { pressure: true, change: deferred(), transform, flush, cancel, finish: null, readable: null, writable: null };
  const setBackpressure = (pressure) => { settle(t.change); t.change = deferred(); t.pressure = pressure; };
  const clear = () => { t.transform = t.flush = t.cancel = undefined; };
  const failWritable = (error) => {
    clear();
    t.writable.controller.failIfNeeded(error);
    if (t.pressure) setBackpressure(false);
  };
  t.fail = (error) => { t.readable.controller.fail(error); failWritable(error); };
  t.enqueue = (chunk) => {
    const c = t.readable.controller;
    if (!c.open) throw new TypeError('TransformStream: the readable side is closed');
    try { c.enqueue(chunk); } catch (error) { failWritable(error); throw t.readable.error; }
    const pressure = !c.shouldPull();
    if (pressure !== t.pressure) setBackpressure(true);
  };
  t.terminate = () => { t.readable.controller.close(); failWritable(new TypeError('TransformStream: the stream was terminated')); };
  const run = (chunk) => chain(t.transform(chunk), undefined, (error) => { t.fail(error); throw error; });
  const once = (action, over) => {
    if (t.finish) return t.finish.promise;
    t.finish = deferred();
    handled(t.finish.promise);
    const { promise } = t.finish, result = action();
    clear();
    over(result);
    return promise;
  };
  const w = t.writable = newWritable(), wc = new WritableControls(w, writableLimit, writableSize);
  wc.sink = (chunk) => {
    if (!t.pressure) return run(chunk);
    return chain(t.change.promise, () => { if (w.state === 'erroring') throw w.error; return run(chunk); });
  };
  wc.abort = (reason) => once(() => t.cancel(reason), (result) => chain(result, () => {
    if (t.readable.state === 'errored') t.finish.reject(t.readable.error); else { t.readable.controller.fail(reason); t.finish.resolve(); }
  }, (error) => { t.readable.controller.fail(error); t.finish.reject(error); }));
  wc.close = () => once(() => t.flush(), (result) => chain(result, () => {
    if (t.readable.state === 'errored') t.finish.reject(t.readable.error); else { t.readable.controller.close(); t.finish.resolve(); }
  }, (error) => { t.readable.controller.fail(error); t.finish.reject(error); }));
  const r = t.readable = newReadable(), rc = new DefaultControls(r, readableLimit, readableSize), started = deferred();
  rc.pull = () => { setBackpressure(false); return t.change.promise; };
  rc.cancel = (reason) => once(() => t.cancel(reason), (result) => chain(result, () => {
    if (w.state === 'errored') t.finish.reject(w.error); else { wc.failIfNeeded(reason); if (t.pressure) setBackpressure(false); t.finish.resolve(); }
  }, (error) => { wc.failIfNeeded(error); if (t.pressure) setBackpressure(false); t.finish.reject(error); }));
  wc.begin(() => started.promise);
  rc.begin(() => started.promise);
  started.resolve(start(t));
  return t;
};
class TransformStream {
  #t;
  constructor(transformer = {}, writableStrategy = {}, readableStrategy = {}) {
    if (transformer === null) throw new TypeError('TransformStream: the transformer must be an object');
    dictionary(transformer, 'the transformer');
    const writable = strategyOf(writableStrategy), readable = strategyOf(readableStrategy);
    const cancel = callback(transformer, 'cancel'), flush = callback(transformer, 'flush');
    if (transformer.readableType !== undefined) throw new RangeError('TransformStream: readableType must not be given');
    const start = callback(transformer, 'start'), transform = callback(transformer, 'transform');
    if (transformer.writableType !== undefined) throw new RangeError('TransformStream: writableType must not be given');
    const options = { readableLimit: highWaterMarkOf(readable, 0), readableSize: readable.size ?? one, writableLimit: highWaterMarkOf(writable, 1), writableSize: writable.size ?? one };
    const transforming = promising(transform, transformer), flushing = promising(flush, transformer);
    let object, t;
    t = makeTransform((made) => { t = this.#t = made; object = new TransformStreamDefaultController(MAKE, made); return start ? Reflect.apply(start, transformer, [object]) : undefined; },
      transform ? (chunk) => transforming(chunk, object) : (chunk) => { try { t.enqueue(chunk); return resolvedWith(undefined); } catch (error) { return rejectedWith(error); } },
      () => flushing(object), promising(cancel, transformer), options);
  }
  get readable() { return this.#t.readable.object ?? makeReadable(this.#t.readable); }
  get writable() { return (this.#t.writable.object ??= makeWritable(this.#t.writable)); }
}
class TransformStreamDefaultController {
  #t;
  constructor(key, t) { if (key !== MAKE) throw illegal('TransformStreamDefaultController'); this.#t = t; }
  get desiredSize() { return this.#t.readable.controller.desired; }
  enqueue(chunk) { this.#t.enqueue(chunk); }
  error(reason) { this.#t.fail(reason); }
  terminate() { this.#t.terminate(); }
}

// ---- Strategies, and the transforms that come with them

const strategy = (name, size) => {
  const Strategy = { [name]: class {
    #highWaterMark;
    constructor(options) {
      if (typeof options !== 'object' && typeof options !== 'function' || options === null || options.highWaterMark === undefined) throw new TypeError(`${name} needs { highWaterMark }`);
      this.#highWaterMark = Number(options.highWaterMark);
    }
    get highWaterMark() { return this.#highWaterMark; }
    get size() { this.#highWaterMark; return size; }
  } }[name];
  return Strategy;
};
const CountQueuingStrategy = strategy('CountQueuingStrategy', { size: () => 1 }.size);
const ByteLengthQueuingStrategy = strategy('ByteLengthQueuingStrategy', { size: (chunk) => chunk.byteLength }.size);

// A transform given as functions: `step(chunk)` and `end()` answer a chunk, or undefined for none.
const simpleTransform = (step, end, cancel = nothing) => {
  const give = (t, make) => { const send = (chunk) => { if (chunk !== undefined) t.enqueue(chunk); }; try { const out = make(); return typeof out?.then === 'function' ? chain(out, send) : resolvedWith(send(out)); } catch (error) { return rejectedWith(error); } };
  let t;
  t = makeTransform((made) => { t = made; }, (chunk) => give(t, () => step(chunk)), () => give(t, end), () => { cancel(); return resolvedWith(undefined); });
  return { t, get readable() { return t.readable.object ?? makeReadable(t.readable); }, get writable() { return (t.writable.object ??= makeWritable(t.writable)); } };
};
const bytesIn = (chunk) => {
  if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk);
  if (ArrayBuffer.isView(chunk) && chunk.buffer instanceof ArrayBuffer) return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  if (chunk === null) throw internal.check.make(TypeError, 'ERR_STREAM_NULL_VALUES', 'May not write null values to stream');
  throw internal.check.invalidType('chunk', ['ArrayBuffer', 'Buffer', 'TypedArray', 'DataView'], chunk);
};
class TextEncoderStream {
  #pair;
  constructor() {
    const encoder = new TextEncoder();
    let high = ''; // half of a surrogate pair, from the end of the last chunk
    this.#pair = simpleTransform((chunk) => {
      let text = high + String(chunk);
      high = '';
      const last = text.charCodeAt(text.length - 1);
      if (last >= 0xd800 && last <= 0xdbff) { high = text.slice(-1); text = text.slice(0, -1); }
      return text ? encoder.encode(text) : undefined;
    }, () => (high ? new Uint8Array([0xef, 0xbf, 0xbd]) : undefined));
  }
  get encoding() { this.#pair; return 'utf-8'; }
  get readable() { return this.#pair.readable; }
  get writable() { return this.#pair.writable; }
}
class TextDecoderStream {
  #pair; #decoder;
  constructor(label = 'utf-8', options = {}) {
    const decoder = this.#decoder = new TextDecoder(label, options);
    this.#pair = simpleTransform((chunk) => decoder.decode(bytesIn(chunk), { stream: true }) || undefined, () => decoder.decode() || undefined);
  }
  get encoding() { return this.#decoder.encoding; }
  get fatal() { return this.#decoder.fatal; }
  get ignoreBOM() { return this.#decoder.ignoreBOM; }
  get readable() { return this.#pair.readable; }
  get writable() { return this.#pair.writable; }
}

// The coder is node:zlib's, which works on another thread.
const codec = (makers) => {
  const pieces = [];
  let coder, failed = null, wake = null, ended = false;
  const start = () => {
    coder = makers(requireBuiltin('zlib'));
    coder.on('data', (data) => pieces.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)));
    coder.on('end', () => { ended = true; wake?.(); });
    coder.on('error', (error) => { failed = new TypeError(error.message, { cause: error }); wake?.(); });
  };
  const take = () => { if (failed) throw failed; return pieces.length ? concat(pieces.splice(0)).slice() : undefined; };
  return simpleTransform((chunk) => {
    const bytes = bytesIn(chunk).slice();
    if (!coder) start();
    if (!bytes.length) return undefined;
    if (ended) throw new TypeError('there is more data after the end of the compressed data');
    return new PromiseOf((resolve) => { wake = resolve; coder.write(bytes, () => resolve()); }).then(take);
  }, () => {
    if (!coder) start();
    return new PromiseOf((resolve) => { wake = resolve; if (ended) resolve(); else coder.end(); }).then(take);
  }, () => coder?.destroy());
};
const formatOf = (format, name) => {
  const text = String(format);
  if (!['gzip', 'deflate', 'deflate-raw', 'brotli'].includes(text)) throw internal.check.make(TypeError, 'ERR_INVALID_ARG_VALUE', `Failed to construct '${name}': 1st argument '${text}' is not a valid enum value of type CompressionFormat.`);
  return text;
};
class CompressionStream {
  #pair;
  constructor(format) { const how = formatOf(format, 'CompressionStream'); this.#pair = codec((zlib) => ({ gzip: zlib.createGzip, deflate: zlib.createDeflate, 'deflate-raw': zlib.createDeflateRaw, brotli: zlib.createBrotliCompress })[how]()); }
  get readable() { return this.#pair.readable; }
  get writable() { return this.#pair.writable; }
}
class DecompressionStream {
  #pair;
  constructor(format) { const how = formatOf(format, 'DecompressionStream'); this.#pair = codec((zlib) => ({ gzip: zlib.createGunzip, deflate: zlib.createInflate, 'deflate-raw': zlib.createInflateRaw, brotli: zlib.createBrotliDecompress })[how]({ rejectGarbageAfterEnd: true })); }
  get readable() { return this.#pair.readable; }
  get writable() { return this.#pair.writable; }
}

for (const Class of [CompressionStream, DecompressionStream, ReadableStream, ReadableStreamDefaultReader, ReadableStreamBYOBReader, ReadableStreamDefaultController, ReadableByteStreamController, ReadableStreamBYOBRequest, WritableStream, WritableStreamDefaultWriter, WritableStreamDefaultController, TransformStream, TransformStreamDefaultController, CountQueuingStrategy, ByteLengthQueuingStrategy, TextEncoderStream, TextDecoderStream]) {
  for (const name of Object.getOwnPropertyNames(Class.prototype)) if (name !== 'constructor') Object.defineProperty(Class.prototype, name, { enumerable: true });
  Object.defineProperty(Class.prototype, Symbol.toStringTag, { value: Class.name, configurable: true });
  expose({ [Class.name]: Class });
}
Object.defineProperty(ReadableStream, 'from', { enumerable: true });
Object.defineProperty(ReadableStream.prototype, Symbol.asyncIterator, { value: ReadableStream.prototype.values, writable: true, configurable: true });
// For node:stream: the state of a stream, a way to hear of its end, and one to end it.
// For FileHandle.readableWebStream: one that has a reader, too.
internal.cancelStream = (stream) => rsCancel(readableOf(stream));
internal.streamState = (stream) => {
  const reads = isReadable(stream), s = reads ? readableOf(stream) : writableOf(stream);
  return {
    get state() { return s.state; }, get disturbed() { return !!s.disturbed; }, get error() { return s.error; },
    whenOver(run) { if (s.state === 'closed') run(); else if (s.state === 'errored') run(s.error); else (s.watchers ??= []).push(run); },
    fail(error) { if (reads ? s.state === 'readable' : s.state === 'writable') s.controller.fail(error); },
  };
};
return { ReadableStream, WritableStream, TransformStream, TextDecoderStream, streamParts: { readableBytes: (pull) => { const s = readableBytesFrom(nothing, () => { pull(s.controller); return resolvedWith(undefined); }, () => resolvedWith(undefined)); return makeReadable(s); }, isDisturbed: (stream) => readableOf(stream).disturbed, tee: (stream) => rsTee(readableOf(stream), true).map(makeReadable) } };
})();
