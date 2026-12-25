// bao:streams: what node:stream builds on its four kinds of stream: the operators of Readable,
// `compose`, `Duplex.from`, and streams made of web streams and the other way round.
const stream = require('stream');
const { Readable, Writable, Duplex, finished, addAbortSignal } = stream;
const {
  coded, abortError, early, tick, nothing, end, from, pipeSteps, wrongAnswer, isWebReadable, isWebWritable, isWebPair, isWeb, isNode, readsNode, writesNode, isIterable, isReadable, isWritable,
} = stream[Symbol.for('bao.stream')];
const { check } = globalThis.__bao_internal;

// ---- Operators

const optionsOf = (options) => {
  if (options !== undefined && options !== null) check.object(options, 'options');
  check.signal(options?.signal, 'options.signal');
  return options ?? {};
};
const LEFT_OUT = Symbol('left out');
// Calls `run` for each chunk, `concurrency` at a time, and gives the results in order.
const mapped = (source, run, options) => {
  check.function(run, 'fn');
  options = optionsOf(options);
  let concurrency = 1;
  if (options.concurrency !== undefined && options.concurrency !== null) concurrency = Math.floor(options.concurrency);
  let ahead = concurrency - 1;
  if (options.highWaterMark !== undefined && options.highWaterMark !== null) ahead = Math.floor(options.highWaterMark);
  check.integer(concurrency, 'options.concurrency', 1);
  check.integer(ahead, 'options.highWaterMark', 0);
  ahead += concurrency;
  return results(source, run, options, concurrency, ahead);
};
async function* results(source, run, options, concurrency, ahead) {
  const signal = AbortSignal.any([options.signal].filter(Boolean)), more = { signal };
  const queue = [];
  let wake, room, over = false, busy = 0;
  const call = (which) => { which?.(); };
  const settled = () => { busy--; if (room && busy < concurrency && queue.length < ahead) { const go = room; room = undefined; go(); } };
  const pump = async () => {
    try {
      for await (let value of source) {
        if (over) return;
        if (signal.aborted) throw abortError(signal);
        try {
          value = run(value, more);
          if (value === LEFT_OUT) continue;
          value = Promise.resolve(value);
        } catch (error) { value = Promise.reject(error); }
        busy++;
        value.then(settled, () => { over = true; settled(); });
        queue.push(value);
        const go = wake;
        wake = undefined;
        call(go);
        if (!over && (queue.length >= ahead || busy >= concurrency)) await new Promise((resolve) => { room = resolve; });
      }
      queue.push(LEFT_OUT);
    } catch (error) {
      const value = Promise.reject(error);
      value.catch(nothing);
      queue.push(value);
    } finally {
      over = true;
      call(wake);
      wake = undefined;
    }
  };
  pump();
  try {
    while (true) {
      while (queue.length) {
        const value = await queue[0];
        if (signal.aborted) throw abortError(signal);
        if (value === LEFT_OUT) return;
        yield value;
        queue.shift();
        if (room && busy < concurrency && queue.length < ahead) { const go = room; room = undefined; go(); }
      }
      await new Promise((resolve) => { wake = resolve; });
    }
  } finally {
    over = true;
    call(room);
    room = undefined;
  }
}
const filtered = (source, run, options) => {
  check.function(run, 'fn');
  // Its own marker, since that of `mapped` ends the stream when it comes out of a promise.
  const OUT = Symbol('out'), all = mapped(source, async (value, more) => ((await run(value, more)) ? value : OUT), options);
  return (async function* () { for await (const value of all) if (value !== OUT) yield value; })();
};
const amount = (n) => {
  n = Number(n);
  if (Number.isNaN(n)) return 0;
  if (n < 0) throw check.outOfRange('number', '>= 0', n);
  return n;
};
const needsFunction = (run) => { check.function(run, 'fn'); };
const operators = {
  map(run, options) { return Readable.from(mapped(this, run, options)); },
  filter(run, options) { return Readable.from(filtered(this, run, options)); },
  flatMap(run, options) {
    const values = mapped(this, run, options);
    return Readable.from((async function* () { for await (const value of values) yield* value; })());
  },
  drop(n, options) {
    const { signal } = optionsOf(options), source = this;
    let left = amount(n);
    return Readable.from((async function* () {
      if (signal?.aborted) throw abortError();
      for await (const value of source) {
        if (signal?.aborted) throw abortError();
        if (left-- <= 0) yield value;
      }
    })());
  },
  take(n, options) {
    const { signal } = optionsOf(options), source = this;
    let left = amount(n);
    return Readable.from((async function* () {
      if (signal?.aborted) throw abortError();
      for await (const value of source) {
        if (signal?.aborted) throw abortError();
        if (left-- > 0) yield value;
        if (left <= 0) return; // without waiting for another one
      }
    })());
  },
  compose(target, options) {
    const { signal } = optionsOf(options);
    if (isNode(target) && !isWritable(target)) throw check.invalidValue('stream', target, 'must be writable');
    const made = compose(this, target);
    if (signal) addAbortSignal(signal, made);
    return made;
  },
  async forEach(run, options) {
    needsFunction(run);
    // eslint-disable-next-line no-unused-vars
    for await (const nobody of mapped(this, async (value, more) => { await run(value, more); return undefined; }, options));
  },
  async toArray(options) {
    const { signal } = optionsOf(options), all = [];
    for await (const value of this) {
      if (signal?.aborted) throw abortError(signal);
      all.push(value);
    }
    return all;
  },
  async some(run, options) {
    needsFunction(run);
    // eslint-disable-next-line no-unused-vars
    for await (const value of filtered(this, run, options)) return true;
    return false;
  },
  async every(run, options) {
    needsFunction(run);
    // eslint-disable-next-line no-unused-vars
    for await (const value of filtered(this, async (...args) => !(await run(...args)), options)) return false;
    return true;
  },
  async find(run, options) {
    for await (const value of filtered(this, run, options)) return value;
    return undefined;
  },
  async reduce(run, first, options) {
    check.function(run, 'reducer');
    const given = arguments.length > 1, { signal } = optionsOf(options);
    if (signal?.aborted) {
      const error = abortError(signal);
      this.once('error', nothing);
      await stream.promises.finished(this.destroy(error)).catch(nothing);
      throw error;
    }
    const own = new AbortController(), stop = () => own.abort();
    signal?.addEventListener('abort', stop, { once: true });
    let result = first, some = false;
    try {
      for await (const value of this) {
        if (signal?.aborted) throw abortError();
        if (!some && !given) result = value; else result = await run(result, value, { signal: own.signal });
        some = true;
      }
      if (!some && !given) throw coded('ERR_MISSING_ARGS', 'Reduce of an empty stream requires an initial value', TypeError);
    } finally {
      own.abort();
      signal?.removeEventListener('abort', stop);
    }
    return result;
  },
};

// ---- Two streams, or something else, as one Duplex

// The side of a Duplex that writes to `to`, and the side that reads from `source`. `over` is told of the end.
const passOn = (made, to, source) => {
  let drained, finishedTo, readable, closing;
  if (to) {
    made._write = (chunk, encoding, callback) => { if (to.write(chunk, encoding)) callback(); else drained = callback; };
    made._final = (callback) => { finishedTo = callback; to.end(); };
    to.on('drain', () => { const go = drained; drained = undefined; go?.(); });
  }
  if (source) {
    source.on('readable', () => { const go = readable; readable = undefined; go?.(); });
    source.on('end', () => made.push(null));
    made._read = () => {
      while (true) {
        const chunk = source.read();
        if (chunk === null) { readable = made._read; return; }
        if (!made.push(chunk)) return;
      }
    };
  }
  return {
    finish() { const go = finishedTo; finishedTo = undefined; go?.(); },
    // The streams have ended, all of them: whoever destroys this one may wait for that.
    over(error) {
      const go = closing;
      closing = null;
      if (go) go(error); else if (error || (!to && !source)) made.destroy(error);
    },
    destroyWith(close) {
      made._destroy = (error, callback) => {
        if (!error && closing !== null) error = abortError();
        readable = drained = finishedTo = undefined;
        if (closing === null) callback(error);
        else { closing = callback; close(error); }
      };
    },
  };
};
const paired = (pair) => {
  const source = pair.readable && typeof pair.readable.read !== 'function' ? Readable.wrap(pair.readable) : pair.readable, to = pair.writable;
  const reads = !!isReadable(source), writes = !!isWritable(to);
  const made = new Duplex({ readableObjectMode: !!source?.readableObjectMode, writableObjectMode: !!to?.writableObjectMode, readable: reads, writable: writes });
  const side = passOn(made, writes && to, reads && source);
  let left = Number(reads) + Number(writes);
  const over = (error) => {
    if (error) { end(source, error); end(to, error); }
    if (--left <= 0 || error) side.over(error);
  };
  if (writes) { finished(to, over); to.on('finish', side.finish); }
  if (reads) finished(source, over);
  side.destroyWith((error) => { end(to, error); end(source, error); });
  return made;
};
// Runs a function that takes an iterable: what is written comes out of that.
const running = (run) => {
  let next = Promise.withResolvers();
  const own = new AbortController(), { signal } = own;
  let last = false;
  const give = (what) => { const { resolve } = next; resolve(what); };
  const value = run((async function* () {
    while (true) {
      const { chunk, done, callback, stopped } = await next.promise;
      if (stopped) throw abortError(signal);
      next = Promise.withResolvers();
      tick(callback);
      if (done) return;
      if (signal.aborted) throw abortError(signal);
      yield chunk;
    }
  })(), { signal });
  const running_ = {
    value,
    write(chunk, encoding, callback) { give({ chunk, done: false, callback }); },
    get last() { return last; },
    final(callback) { last = true; give({ done: true, callback }); },
    stop() { own.abort(); give({ stopped: true }); }, // it may be waiting for more
    destroy(error, callback) { running_.stop(); callback(error); },
  };
  return running_;
};
const duplexFrom = (body, name = 'body') => {
  if (isNode(body)) {
    const reads = readsNode(body), writes = writesNode(body);
    if (reads && writes && (body._readableState || body.readable !== undefined)) return body;
    return paired(reads ? { readable: body } : writes ? { writable: body } : {});
  }
  if (isWebReadable(body)) return paired({ readable: readableFromWeb(body) });
  if (isWebWritable(body)) return paired({ writable: writableFromWeb(body) });
  if (typeof body === 'function') {
    const run = running(body), { value, write, final, destroy } = run;
    if (value instanceof Duplex) return value;
    if (isIterable(value)) {
      const made = from(Duplex, value, { objectMode: true, write, final }), close = made._destroy;
      made._destroy = (error, callback) => { run.stop(); close(error, callback); };
      return made;
    }
    if (typeof value?.then !== 'function') throw wrongAnswer('Iterable, AsyncIterable or AsyncFunction', name, value);
    const over = value.then((result) => { if (result !== undefined && result !== null) throw wrongAnswer('nully', 'body', result); if (!run.last) end(made); /* it does not want the rest */ }, (error) => { end(made, error); });
    const made = new Duplex({
      objectMode: true, readable: false, write, destroy,
      final(callback) { final(() => { over.then(() => tick(callback, null), (error) => tick(callback, error)); }); },
    });
    return made;
  }
  if (body instanceof Blob) return duplexFrom(body.arrayBuffer());
  if (isIterable(body)) return from(Duplex, body, { objectMode: true, writable: false });
  if (isWebReadable(body?.readable) && isWebWritable(body?.writable)) return duplexFromWeb(body);
  if (typeof body?.writable === 'object' || typeof body?.readable === 'object') {
    const { readable, writable } = body;
    return paired({
      readable: readable ? (readsNode(readable) ? readable : duplexFrom(readable)) : undefined,
      writable: writable ? (writesNode(writable) ? writable : duplexFrom(writable)) : undefined,
    });
  }
  if (typeof body?.then === 'function') {
    const made = new Duplex({ objectMode: true, writable: false, read() {} });
    body.then((value) => { if (value !== undefined && value !== null) made.push(value); made.push(null); }, (error) => { end(made, error); });
    return made;
  }
  throw check.invalidType(name, ['Blob', 'ReadableStream', 'WritableStream', 'Stream', 'Iterable', 'AsyncIterable', 'Function', '{ readable, writable } pair', 'Promise'], body);
};
const compose = (...steps) => {
  if (!steps.length) throw check.missing('streams');
  if (steps.length === 1) return duplexFrom(steps[0]);
  const given = [...steps];
  for (const i of [0, steps.length - 1]) if (typeof steps[i] === 'function') steps[i] = duplexFrom(steps[i]);
  steps.forEach((step, i) => {
    if (!isNode(step) && !isWeb(step)) return;
    if (i < steps.length - 1 && !(isReadable(step) || isWebReadable(step) || isWebPair(step))) throw check.invalidValue(`streams[${i}]`, given[i], 'must be readable');
    if (i > 0 && !(isWritable(step) || isWebWritable(step) || isWebPair(step))) throw check.invalidValue(`streams[${i}]`, given[i], 'must be writable');
  });
  let side;
  const head = steps[0], tail = pipeSteps(steps, (error) => side.over(error));
  const writes = !!(isWritable(head) || isWebWritable(head) || isWebPair(head)), reads = !!(isReadable(tail) || isWebReadable(tail) || isWebPair(tail));
  const made = new Duplex({ writableObjectMode: !!head?.writableObjectMode, readableObjectMode: !!tail?.readableObjectMode, writable: writes, readable: reads });
  side = passOn(made, writes && isNode(head) && head, reads && isNode(tail) && tail);
  if (writes) {
    if (isWeb(head)) {
      const writer = (isWebPair(head) ? head.writable : head).getWriter();
      made._write = async (chunk, encoding, callback) => {
        try { await writer.ready; writer.write(chunk).catch(nothing); callback(); } catch (error) { callback(error); }
      };
      made._final = async (callback) => {
        try { await writer.ready; writer.close().catch(nothing); ends = callback; } catch (error) { callback(error); }
      };
    }
    let ends;
    const last = isWebPair(tail) ? tail.readable : tail;
    finished(last, () => { const go = ends; ends = undefined; go?.(); side.finish(); });
  }
  if (reads && isWeb(tail)) {
    const reader = (isWebPair(tail) ? tail.readable : tail).getReader();
    made._read = async () => {
      while (true) {
        try {
          const { value, done } = await reader.read();
          if (done) return void made.push(null);
          if (!made.push(value)) return;
        } catch { return; }
      }
    };
  }
  if (reads && isNode(tail)) finished(tail, { writable: false }, (error) => { if (error) made.destroy(error); }); // also after all has been read
  side.destroyWith((error) => { if (isNode(tail)) end(tail, error); });
  return made;
};

// ---- Web streams

const needs = (value, is, name, type) => { if (!is(value)) throw check.invalidType(name, type, value); };
const readableToWeb = (source, options) => {
  if (options !== undefined) check.object(options, 'options');
  check.oneOf(options?.type, 'options.type', ['bytes', undefined]);
  const bytes = options?.type === 'bytes', kind = bytes ? { type: 'bytes' } : {};
  if (typeof source?._readableState !== 'object') throw check.invalidType('streamReadable', 'stream.Readable', source);
  if (source.destroyed || !isReadable(source)) {
    const made = new ReadableStream({ ...kind });
    made.cancel();
    return made;
  }
  const objects = source.readableObjectMode, highWaterMark = source.readableHighWaterMark;
  const strategy = bytes ? { highWaterMark } : options?.strategy ?? (objects ? new CountQueuingStrategy({ highWaterMark }) : new ByteLengthQueuingStrategy({ highWaterMark }));
  let controls, canceled = false;
  source.pause();
  const stop = finished(source, { writable: false }, (error) => {
    stop();
    source.on('error', nothing); // whoever destroys it now has been told
    if (canceled) return;
    canceled = true;
    if (error) return void controls.error(error);
    controls.close();
    if (bytes) controls.byobRequest?.respond(0);
  });
  source.on('data', (chunk) => {
    if (canceled) return;
    if (Buffer.isBuffer(chunk) && !objects) chunk = bytes ? new Uint8Array(chunk) : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    controls.enqueue(chunk);
    if (controls.desiredSize <= 0) source.pause();
  });
  return new ReadableStream({
    ...kind,
    start(controller) { controls = controller; source.pause(); },
    pull() { source.resume(); },
    cancel(reason) { canceled = true; end(source, reason); },
  }, strategy);
};
const readableFromWeb = (web, options = {}) => {
  needs(web, isWebReadable, 'readableStream', 'ReadableStream');
  check.object(options, 'options');
  const { highWaterMark, encoding, objectMode = false, signal } = options;
  if (encoding !== undefined && !Buffer.isEncoding(encoding)) throw check.invalidValue('options.encoding', encoding);
  check.boolean(objectMode, 'options.objectMode');
  const reader = web.getReader();
  let closed = false;
  const made = new Readable({ objectMode, highWaterMark, encoding, signal, read() { readTo(reader, made); }, destroy(error, callback) { cancelWith(reader, closed, error, callback); } });
  reader.closed.then(() => { closed = true; }, (error) => { closed = true; end(made, error); });
  return made;
};
const readTo = (reader, made) => { reader.read().then(({ value, done }) => { made.push(done ? null : value); }, (error) => end(made, error)); };
const cancelWith = (reader, closed, error, callback) => {
  const done = () => tick(() => callback(error));
  if (closed) done(); else reader.cancel(error).then(done, done);
};
// The writing side for `new Writable` or `new Duplex`.
const writingTo = (writer, state, get) => {
  const told = (callback, error) => tick(() => { try { callback(error); } catch (thrown) { tick(() => end(get(), thrown)); } });
  return {
    writev(entries, callback) {
      const done = (error) => told(callback, error);
      writer.ready.then(() => Promise.all(entries.map(({ chunk }) => writer.write(chunk))).then(() => done(), done), done);
    },
    write(chunk, encoding, callback) {
      const done = (error) => told(callback, error);
      writer.ready.then(() => writer.write(chunk).then(() => done(), done), done);
    },
    final(callback) {
      if (state.closed) return void tick(callback);
      writer.close().then(() => told(callback), (error) => told(callback, error));
    },
  };
};
const endWriter = (writer, state, error) => (state.closed ? Promise.resolve() : (error !== undefined && error !== null ? writer.abort(error) : writer.close()).catch(nothing));
const watchWriter = (writer, state, get) => {
  writer.closed.then(() => {
    state.closed = true;
    if (!get().writableEnded) end(get(), early());
  }, (error) => { state.closed = true; end(get(), error); });
};
const writableFromWeb = (web, options = {}) => {
  needs(web, isWebWritable, 'writableStream', 'WritableStream');
  check.object(options, 'options');
  const { highWaterMark, decodeStrings = true, objectMode = false, signal } = options;
  check.boolean(objectMode, 'options.objectMode');
  check.boolean(decodeStrings, 'options.decodeStrings');
  const writer = web.getWriter(), state = { closed: false };
  const made = new Writable({
    highWaterMark, objectMode, decodeStrings, signal, ...writingTo(writer, state, () => made),
    destroy(error, callback) { endWriter(writer, state, error).then(() => tick(() => callback(error))); },
  });
  watchWriter(writer, state, () => made);
  return made;
};
const writableToWeb = (target) => {
  if (!writesNode(target)) throw check.invalidType('streamWritable', 'stream.Writable', target);
  if (target.destroyed || isWritable(target) === false) {
    const made = new WritableStream();
    made.close();
    return made;
  }
  const highWaterMark = target.writableHighWaterMark, objects = !!target.writableObjectMode;
  let controls, room, closing;
  const stop = finished(target, { readable: false }, (error) => {
    stop();
    target.on('error', nothing);
    if (error) {
      room?.reject(error);
      if (closing) { closing.reject(error); closing = undefined; }
      controls?.error(error);
    } else if (closing) { closing.resolve(); closing = undefined; } else controls?.error(abortError());
    controls = undefined;
  });
  target.on('drain', () => room?.resolve());
  return new WritableStream({
    start(controller) { controls = controller; },
    write(chunk) {
      if (!objects && (chunk instanceof ArrayBuffer || (globalThis.SharedArrayBuffer && chunk instanceof SharedArrayBuffer))) chunk = new Uint8Array(chunk);
      try {
        if (!target.writableNeedDrain && target.write(chunk)) return undefined;
      } catch (error) { end(target, error); throw error; }
      if (target.destroyed) return undefined;
      room = Promise.withResolvers();
      return room.promise.finally(() => { room = undefined; });
    },
    abort(reason) { end(target, reason); },
    close() {
      if (closing || target.writableEnded) return closing?.promise;
      closing = Promise.withResolvers();
      const { promise } = closing;
      target.end();
      return promise;
    },
  }, objects ? new CountQueuingStrategy({ highWaterMark }) : { highWaterMark });
};
const duplexToWeb = (duplex, options) => {
  if (options !== undefined) check.object(options, 'options');
  if (typeof duplex?._writableState !== 'object' || typeof duplex?._readableState !== 'object') throw check.invalidType('duplex', 'stream.Duplex', duplex);
  if (duplex.destroyed) {
    const writable = new WritableStream(), readable = new ReadableStream(options?.type || options?.readableType ? { type: 'bytes' } : {});
    writable.close();
    readable.cancel();
    return { readable, writable };
  }
  const type = options?.readableType ?? options?.type;
  if (options?.type !== undefined) process.emitWarning("Passing 'options.type' to Duplex.toWeb() is deprecated. Please use 'options.readableType' instead.", 'DeprecationWarning', 'DEP0201');
  const writable = writableToWeb(duplex);
  return { writable, readable: readableToWeb(duplex, type === undefined ? undefined : { type }) };
};
const duplexFromWeb = (pair, options = {}) => {
  check.object(pair, 'pair');
  const { readable, writable } = pair;
  needs(readable, isWebReadable, 'pair.readable', 'ReadableStream');
  needs(writable, isWebWritable, 'pair.writable', 'WritableStream');
  check.object(options, 'options');
  const { allowHalfOpen = false, objectMode = false, encoding, decodeStrings = true, highWaterMark, signal } = options;
  check.boolean(objectMode, 'options.objectMode');
  if (encoding !== undefined && !Buffer.isEncoding(encoding)) throw check.invalidValue('options.encoding', encoding);
  const writer = writable.getWriter(), reader = readable.getReader(), state = { closed: false };
  let readClosed = false;
  const made = new Duplex({
    allowHalfOpen, highWaterMark, objectMode, encoding, decodeStrings, signal, ...writingTo(writer, state, () => made),
    read() { readTo(reader, made); },
    destroy(error, callback) {
      const done = () => tick(() => callback(error));
      Promise.all([endWriter(writer, state, error), readClosed ? undefined : reader.cancel(error).catch(nothing)]).then(done, done);
    },
  });
  watchWriter(writer, state, () => made);
  reader.closed.then(() => { readClosed = true; }, (error) => { readClosed = true; end(made, error); });
  return made;
};

module.exports = { operators, compose, duplexFrom, readableToWeb, readableFromWeb, writableToWeb, writableFromWeb, duplexToWeb, duplexFromWeb };
