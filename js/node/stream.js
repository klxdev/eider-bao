// node:stream. As in Node, the constructors are functions, which older packages call on their
// own objects, and the state is in _readableState and _writableState, where some look at it.
const EventEmitter = require('events');
const { StringDecoder } = require('string_decoder');

const inherit = (Type, Parent) => {
  Object.setPrototypeOf(Type.prototype, Parent.prototype);
  Object.setPrototypeOf(Type, Parent);
};
const define = (Type, members) => {
  for (const [name, property] of Object.entries(Object.getOwnPropertyDescriptors(members))) {
    Object.defineProperty(Type.prototype, name, { ...property, enumerable: false });
  }
  for (const key of Object.getOwnPropertySymbols(members)) Object.defineProperty(Type.prototype, key, { value: members[key], writable: true, configurable: true });
};
const coded = (code, message, Type = Error) => Object.assign(new Type(message), { code });
const later = (run) => process.nextTick(run);
let defaultBytes = 65536, defaultObjects = 16;

function Stream(options) { EventEmitter.call(this, options); }
inherit(Stream, EventEmitter);
// Of streams that are neither Readable nor Writable.
define(Stream, {
  pipe(target, options) {
    this.on('data', (chunk) => { if (target.write(chunk) === false) this.pause?.(); });
    target.on('drain', () => this.resume?.());
    if (options?.end !== false) this.on('end', () => target.end());
    target.emit('pipe', this);
    return target;
  },
});

// What Readable and Writable share.
const shared = {
  destroy(error, callback) {
    const r = this._readableState, w = this._writableState;
    if ((r ?? w).destroyed) { callback?.(error); return this; }
    for (const state of [r, w]) {
      if (!state) continue;
      state.destroyed = true;
      if (error) state.errored ??= error;
    }
    const done = (failed) => {
      const final = failed; // what `_destroy` keeps to itself nobody hears
      if (final) for (const state of [r, w]) if (state) state.errored ??= final;
      callback?.(final);
      later(() => {
        const silent = (r?.errorEmitted || w?.errorEmitted);
        if (final && !silent) {
          if (r) r.errorEmitted = true;
          if (w) w.errorEmitted = true;
          this.emit('error', final);
        }
        for (const state of [r, w]) if (state) state.closed = true;
        if ((r ?? w).emitClose) { if (this.hadError === undefined) this.emit('close'); else this.emit('close', this.hadError); } // a socket says how it ended
      });
    };
    let called = false;
    const once = (failed) => { if (!called) { called = true; done(failed ?? null); } };
    try { this._destroy(error ?? null, once); } catch (thrown) { once(thrown); }
    abandon(w);
    return this;
  },
  _destroy(error, callback) { callback(error); },
  // As new, for a stream that can open again.
  _undestroy() {
    const { _readableState: r, _writableState: w } = this;
    if (r) Object.assign(r, { buffer: [], length: 0, ended: false, endEmitted: false, endScheduled: false, reading: false, destroyed: false, closed: false, errored: null, errorEmitted: false });
    if (w) Object.assign(w, { buffer: [], length: 0, ending: false, ended: false, finished: false, writing: false, needDrain: false, destroyed: false, closed: false, errored: null, errorEmitted: false, finalCalled: false });
  },
  [Symbol.asyncDispose]() {
    if (!this.destroyed) this.destroy();
    return new Promise((resolve) => finished(this, () => resolve()));
  },
};
const begin = (stream, options) => {
  if (typeof options?.destroy === 'function') stream._destroy = options.destroy;
  if (options?.signal) addAbortSignal(options.signal, stream);
  if (typeof options?.construct === 'function') stream._construct = options.construct;
  if (typeof stream._construct !== 'function') return;
  const states = [stream._readableState, stream._writableState].filter(Boolean);
  for (const state of states) state.constructed = false;
  later(() => stream._construct((error) => {
    for (const state of states) state.constructed = true;
    if (error) return stream.destroy(error);
    if (stream._readableState) more(stream);
    if (stream._writableState) advance(stream);
  }));
};
const fail = (stream, error) => {
  const state = stream._writableState ?? stream._readableState;
  if (state.autoDestroy) stream.destroy(error);
  else if (!state.errorEmitted) {
    state.errorEmitted = true;
    state.errored = error;
    stream.emit('error', error);
  }
};
// These are not closed, so nothing waits for their end.
const isStandard = (stream) => stream?.fd === 1 || stream?.fd === 2;
const limitOf = (options, side, objects) => options?.highWaterMark ?? options?.[`${side}HighWaterMark`] ?? (objects ? defaultObjects : defaultBytes);

// ---- Readable

function Readable(options) {
  if (!(this instanceof Readable)) return new Readable(options);
  setupReadable(this, options);
  Stream.call(this, options);
  if (typeof options?.read === 'function') this._read = options.read;
  if (!(this instanceof Duplex)) begin(this, options);
}
inherit(Readable, Stream);
const setupReadable = (stream, options) => {
  const objectMode = !!(options?.objectMode || (stream instanceof Duplex && options?.readableObjectMode));
  stream._readableState = {
    objectMode, highWaterMark: limitOf(options, 'readable', objectMode), buffer: [], length: 0, flowing: null, ended: false, endEmitted: false,
    reading: false, sync: true, destroyed: false, closed: false, errored: null, errorEmitted: false, constructed: true, pipes: [], resumeScheduled: false,
    emitClose: options?.emitClose !== false, autoDestroy: options?.autoDestroy !== false, encoding: null, decoder: null, needReadable: false, readableScheduled: false,
    dataEmitted: false,
  };
  if (options?.encoding) setEncoding(stream._readableState, options.encoding);
};
const setEncoding = (state, encoding) => {
  state.decoder = new StringDecoder(encoding);
  state.encoding = state.decoder.encoding;
};
const sizeOf = (state, chunk) => (state.objectMode ? 1 : chunk.length);

// Asks the source for more if there is room and it is not at work already.
const more = (stream) => {
  const state = stream._readableState;
  if (state.reading || state.ended || state.destroyed || state.errored || !state.constructed) return;
  if (state.length >= state.highWaterMark && state.length > 0) return;
  state.reading = true;
  state.sync = true;
  try { stream._read(state.highWaterMark); } catch (error) { fail(stream, error); }
  state.sync = false;
};
const moreLater = (stream) => {
  const state = stream._readableState;
  if (state.moreScheduled) return;
  state.moreScheduled = true;
  later(() => { state.moreScheduled = false; more(stream); });
};
const announce = (stream) => {
  const state = stream._readableState;
  if (state.readableScheduled) return;
  state.readableScheduled = true;
  later(() => {
    state.readableScheduled = false;
    if (state.destroyed || state.errored) return;
    if (state.length || state.ended) stream.emit('readable');
    // Without a reader there is no `end`, not even for an empty stream.
    if (state.flowing) flow(stream);
  });
};
const finishReading = (stream) => {
  const state = stream._readableState;
  if (state.endEmitted || state.endScheduled || state.length || !state.ended) return;
  state.endScheduled = true;
  later(() => {
    if (state.endEmitted || state.length || state.errored || state.destroyed && state.closed) return;
    state.endEmitted = true;
    stream.emit('end');
    const w = stream._writableState;
    if (w && stream.allowHalfOpen === false && !w.ending) stream.end();
    else if (state.autoDestroy && (!w || (w.finished && w.autoDestroy) || w.ending === undefined)) stream.destroy();
  });
};
const push = (stream, chunk, encoding, front) => {
  const state = stream._readableState;
  if (!front) state.reading = false;
  if (chunk === null) {
    if (state.ended) return false;
    state.ended = true;
    const rest = state.decoder?.end();
    if (rest) { state.buffer.push(rest); state.length += sizeOf(state, rest); }
    if (state.flowing && !state.sync) flow(stream);
    else announce(stream);
    return false;
  }
  if (!state.objectMode) {
    if (typeof chunk === 'string') {
      if (!state.decoder || (encoding && encoding !== state.encoding)) chunk = Buffer.from(chunk, encoding || 'utf8');
      else if (front) { state.buffer.unshift(chunk); state.length += chunk.length; announce(stream); return true; }
      else chunk = Buffer.from(chunk, encoding || state.encoding);
    } else if (ArrayBuffer.isView(chunk)) {
      if (!Buffer.isBuffer(chunk)) chunk = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    } else if (chunk !== undefined) {
      fail(stream, coded('ERR_INVALID_ARG_TYPE', `The "chunk" argument must be of type string or an instance of Buffer, TypedArray, or DataView. Received ${chunk?.constructor?.name ?? typeof chunk}`, TypeError));
      return false;
    }
  }
  if (state.ended && !front) { fail(stream, coded('ERR_STREAM_PUSH_AFTER_EOF', 'stream.push() after EOF')); return false; }
  if (state.destroyed || state.errored) return false;
  if (!front && state.decoder && !state.objectMode) chunk = state.decoder.write(chunk);
  if (state.objectMode || (chunk && chunk.length)) {
    if (state.flowing && !state.length && !state.sync && !front && stream.listenerCount('data')) {
      state.dataEmitted = true;
      stream.emit('data', chunk);
    } else {
      front ? state.buffer.unshift(chunk) : state.buffer.push(chunk);
      state.length += sizeOf(state, chunk);
      announce(stream);
    }
  }
  moreLater(stream);
  return !state.ended && (state.length < state.highWaterMark || state.length === 0);
};
const flow = (stream) => {
  const state = stream._readableState;
  while (state.flowing && stream.read() !== null);
};
const resumeLater = (stream) => {
  const state = stream._readableState;
  if (state.resumeScheduled) return;
  state.resumeScheduled = true;
  later(() => {
    state.resumeScheduled = false;
    if (!state.reading && !state.length) more(stream);
    stream.emit('resume');
    flow(stream);
    if (state.flowing && !state.reading) more(stream);
  });
};

define(Readable, {
  ...shared,
  _read() { throw coded('ERR_METHOD_NOT_IMPLEMENTED', 'The _read() method is not implemented'); },
  push(chunk, encoding) { return push(this, chunk, encoding, false); },
  unshift(chunk, encoding) { return push(this, chunk, encoding, true); },
  read(n) {
    const state = this._readableState;
    if (n !== undefined) n = Math.trunc(Number(n));
    if (n === 0) {
      if (state.ended && !state.length) finishReading(this);
      else if (state.length >= state.highWaterMark || state.ended) announce(this);
      else more(this);
      return null;
    }
    if (n > state.highWaterMark && !state.objectMode) state.highWaterMark = n;
    if (!state.length || (n > state.length && !state.ended)) more(this);
    let out = null;
    if (state.length && !(n > state.length && !state.ended)) {
      if (state.objectMode) out = state.buffer.shift();
      else if (n === undefined || n >= state.length || Number.isNaN(n)) {
        // Without a size, each piece is passed on as it came.
        if (n === undefined) out = state.buffer.shift();
        else {
          out = state.buffer.length === 1 ? state.buffer[0] : state.decoder ? state.buffer.join('') : Buffer.concat(state.buffer);
          state.buffer = [];
        }
      } else {
        const parts = [];
        for (let left = n; left > 0;) {
          const first = state.buffer.shift();
          parts.push(first.slice(0, left));
          if (first.length > left) state.buffer.unshift(first.slice(left));
          left -= first.length;
        }
        out = parts.length === 1 ? parts[0] : state.decoder ? parts.join('') : Buffer.concat(parts);
      }
      state.length -= sizeOf(state, out);
      if (!state.ended) moreLater(this);
    }
    if (out === null) {
      if (state.ended) finishReading(this);
    } else {
      if (state.ended && !state.length) finishReading(this);
      if (!state.errored) {
        state.dataEmitted = true;
        this.emit('data', out);
      }
    }
    return out;
  },
  on(name, listener) {
    const result = Stream.prototype.on.call(this, name, listener), state = this._readableState;
    if (name === 'data') {
      if (state.flowing !== false && !this.listenerCount('readable')) this.resume();
    } else if (name === 'readable') {
      state.flowing = false;
      if (state.length || state.ended) announce(this);
      else later(() => this.read(0));
    }
    return result;
  },
  removeListener(name, listener) {
    const result = Stream.prototype.removeListener.call(this, name, listener);
    if (name === 'readable' && !this.listenerCount('readable') && this.listenerCount('data')) this.resume();
    return result;
  },
  resume() {
    const state = this._readableState;
    if (!state.flowing) {
      state.flowing = !this.listenerCount('readable');
      resumeLater(this);
    }
    return this;
  },
  pause() {
    if (this._readableState.flowing !== false) {
      this._readableState.flowing = false;
      this.emit('pause');
    }
    return this;
  },
  isPaused() { return this._readableState.flowing === false; },
  setEncoding(encoding) {
    const state = this._readableState;
    setEncoding(state, encoding);
    const text = state.buffer.map((chunk) => (typeof chunk === 'string' ? chunk : state.decoder.write(chunk))).join('');
    state.buffer = text ? [text] : [];
    state.length = text.length;
    return this;
  },
  pipe(target, options) {
    const state = this._readableState;
    const data = (chunk) => {
      if (target.write(chunk) !== false) return;
      this.pause();
      target.once('drain', drained);
    };
    const drained = () => { if (state.pipes.some((p) => p.target === target)) this.resume(); };
    const ended = () => target.end();
    const failed = (error) => {
      this.unpipe(target);
      if (!target.listenerCount('error')) {
        const s = target._writableState ?? target._readableState;
        if (s && !s.errorEmitted) fail(target, error);
        else if (!s) target.emit('error', error);
      }
    };
    const closed = () => this.unpipe(target);
    const stop = () => {
      this.removeListener('data', data);
      this.removeListener('end', ended);
      for (const [name, listener] of [['drain', drained], ['error', failed], ['close', closed], ['finish', closed]]) target.removeListener(name, listener);
    };
    state.pipes.push({ target, stop });
    if (options?.end !== false && !isStandard(target)) {
      if (state.endEmitted) later(ended);
      else this.once('end', ended);
    }
    target.prependListener?.('error', failed);
    target.once('close', closed);
    target.once('finish', closed);
    target.emit('pipe', this);
    this.on('data', data);
    if (target.writableNeedDrain) { this.pause(); target.once('drain', drained); } else if (!state.flowing) this.resume();
    return target;
  },
  unpipe(target) {
    const state = this._readableState, going = state.pipes.filter((p) => !target || p.target === target);
    if (!going.length) return this;
    state.pipes = state.pipes.filter((p) => !going.includes(p));
    for (const p of going) {
      p.stop();
      p.target.emit('unpipe', this, { hasUnpiped: false });
    }
    if (!state.pipes.length && !this.listenerCount('data')) this.pause();
    return this;
  },
  wrap(old) {
    old.on('data', (chunk) => { if (!this.push(chunk)) old.pause?.(); });
    old.on('end', () => this.push(null));
    old.on('error', (error) => this.destroy(error));
    this._read = () => old.resume?.();
    return this;
  },
  async *iterator({ destroyOnReturn = true } = {}) {
    let wake = () => {}, failed;
    const ready = () => wake();
    this.on('readable', ready);
    let over = false;
    const stop = finished(this, { writable: false }, (error) => { failed = error; over = true; wake(); });
    try {
      while (true) {
        const chunk = this.destroyed ? null : this.read();
        if (chunk !== null) yield chunk;
        else if (failed) throw failed;
        else if (over) return;
        else await new Promise((resolve) => { wake = resolve; if (over) resolve(); });
      }
    } finally {
      stop();
      this.removeListener('readable', ready);
      if (destroyOnReturn && (!over || this._readableState.autoDestroy) && !this.destroyed) this.destroy();
    }
  },
  [Symbol.asyncIterator](options) { return this.iterator(options); },
  async toArray() { const all = []; for await (const chunk of this) all.push(chunk); return all; },
  async forEach(run) { for await (const chunk of this) await run(chunk); },
  map(run) { const source = this; return Readable.from((async function* () { for await (const chunk of source) yield run(chunk); })()); },
  filter(run) { const source = this; return Readable.from((async function* () { for await (const chunk of source) if (await run(chunk)) yield chunk; })()); },
  get destroyed() { return this._readableState?.destroyed ?? false; },
  set destroyed(value) { if (this._readableState) this._readableState.destroyed = value; },
  get closed() { return this._readableState.closed; },
  get errored() { return this._readableState.errored; },
  get readable() { const s = this._readableState; return s ? this._notReadable !== true && !s.destroyed && !s.endEmitted && !s.errored : false; },
  set readable(value) { Object.defineProperty(this, '_notReadable', { value: !value, writable: true, configurable: true }); },
  get readableFlowing() { return this._readableState.flowing; },
  get readableEnded() { return this._readableState.endEmitted; },
  get readableAborted() { const s = this._readableState; return (s.destroyed || !!s.errored) && !s.endEmitted; },
  get readableDidRead() { return this._readableState.dataEmitted; },
  get readableLength() { return this._readableState.length; },
  get readableHighWaterMark() { return this._readableState.highWaterMark; },
  get readableObjectMode() { return this._readableState.objectMode; },
  get readableEncoding() { return this._readableState.encoding; },
});
Object.defineProperty(Readable.prototype, 'off', { value: Readable.prototype.removeListener, writable: true, configurable: true });
Object.defineProperty(Readable.prototype, 'addListener', { value: Readable.prototype.on, writable: true, configurable: true });
Readable.from = (source, options) => {
  if (typeof source === 'string' || Buffer.isBuffer(source)) return new Readable({ objectMode: true, ...options, read() { this.push(source); this.push(null); } });
  const iterator = source?.[Symbol.asyncIterator]?.() ?? source?.[Symbol.iterator]?.();
  if (!iterator) throw coded('ERR_INVALID_ARG_TYPE', 'The "iterable" argument must be an instance of Iterable.', TypeError);
  let busy = false;
  return new Readable({
    objectMode: true, highWaterMark: 1, ...options,
    async read() {
      if (busy) return;
      busy = true;
      try {
        while (true) {
          const { value, done } = await iterator.next();
          const chunk = done ? null : await value;
          if (!done && chunk === null) throw coded('ERR_STREAM_NULL_VALUES', 'May not write null values to stream', TypeError);
          if (!this.push(chunk) || done) break;
        }
        busy = false;
      } catch (error) { this.destroy(error); }
    },
    destroy(error, callback) { Promise.resolve(iterator.return?.()).then(() => callback(error), (failed) => callback(error ?? failed)); },
  });
};
Readable.fromWeb = (stream, options) => Readable.from(stream, { objectMode: false, ...options });
Readable.toWeb = (stream) => ReadableStream.from(stream);

// ---- Writable

function Writable(options) {
  if (!(this instanceof Writable) && !(this instanceof Duplex)) return new Writable(options);
  setupWritable(this, options);
  Stream.call(this, options);
  useWritable(this, options);
  begin(this, options);
}
inherit(Writable, Stream);
const setupWritable = (stream, options) => {
  const objectMode = !!(options?.objectMode || (stream instanceof Duplex && options?.writableObjectMode));
  stream._writableState = {
    objectMode, highWaterMark: limitOf(options, 'writable', objectMode), buffer: [], length: 0, writing: false, corked: 0, ending: false, ended: false,
    finished: false, finalCalled: false, needDrain: false, destroyed: false, closed: false, errored: null, errorEmitted: false, constructed: true, sync: false,
    emitClose: options?.emitClose !== false, autoDestroy: options?.autoDestroy !== false, decodeStrings: options?.decodeStrings !== false,
    defaultEncoding: options?.defaultEncoding ?? 'utf8',
  };
};
const useWritable = (stream, options) => {
  if (typeof options?.write === 'function') stream._write = options.write;
  if (typeof options?.writev === 'function') stream._writev = options.writev;
  if (typeof options?.final === 'function') stream._final = options.final;
};
// Writes that will not happen any more: whoever waits for them hears so.
const abandon = (state) => {
  if (!state || state.writing || !state.buffer.length) return;
  const waiting = state.buffer.splice(0), error = state.errored ?? coded('ERR_STREAM_DESTROYED', 'Cannot call write after a stream was destroyed');
  state.length = 0;
  for (const { callback } of waiting) later(() => callback(error));
};
// Writes what waits, one piece at a time, and ends when there is nothing left.
const advance = (stream) => {
  const state = stream._writableState;
  while (!state.writing && !state.corked && state.buffer.length && state.constructed && !state.destroyed && !state.errored) {
    let entries;
    if (state.buffer.length === 1 || stream._writev) { entries = state.buffer; state.buffer = []; } else entries = [state.buffer.shift()];
    state.writing = true;
    state.sync = true;
    let size = 0;
    for (const entry of entries) size += entry.size;
    let called = false;
    const done = (error) => {
      if (called) return fail(stream, coded('ERR_MULTIPLE_CALLBACK', 'Callback called multiple times'));
      called = true;
      state.writing = false;
      state.length -= size;
      const after = () => {
        for (const entry of entries) entry.callback(error ?? null);
        if (state.destroyed) abandon(state);
        if (error) return fail(stream, error);
        if (state.needDrain && !state.length && !state.ending && !state.destroyed) {
          state.needDrain = false;
          stream.emit('drain');
        }
        advance(stream);
      };
      if (error) {
        for (const waiting of state.buffer.splice(0)) entries.push(waiting);
        state.errored = error;
      }
      state.sync ? later(after) : after();
    };
    try {
      if (entries.length > 1) stream._writev(entries.map(({ chunk, encoding }) => ({ chunk, encoding })), done);
      else if (stream._write === Writable.prototype._write && stream._writev) stream._writev([{ chunk: entries[0].chunk, encoding: entries[0].encoding }], done);
      else stream._write(entries[0].chunk, entries[0].encoding, done);
    } catch (error) { state.sync = false; if (!called) done(error); else throw error; }
    state.sync = false;
    if (called) return; // `after` goes on
  }
  if (state.ending && !state.finalCalled && !state.length && !state.writing && state.constructed && !state.destroyed && !state.errored) {
    state.finalCalled = true;
    const done = (error) => {
      if (error) return fail(stream, error);
      later(() => {
        if (state.errored || state.finished) return;
        state.finished = true;
        stream.emit('prefinish');
        stream.emit('finish');
        const r = stream._readableState;
        if (state.autoDestroy && (!r || r.endEmitted)) stream.destroy();
      });
    };
    if (typeof stream._final !== 'function') return done();
    try { stream._final(done); } catch (error) { fail(stream, error); }
  }
};
const writableMembers = {
  _advance() { advance(this); },
  _write(chunk, encoding, callback) { callback(coded('ERR_METHOD_NOT_IMPLEMENTED', 'The _write() method is not implemented')); },
  write(chunk, encoding, callback) {
    const state = this._writableState;
    if (typeof encoding === 'function') [encoding, callback] = [undefined, encoding];
    encoding ||= state.defaultEncoding;
    callback ??= () => {};
    if (chunk === null) throw coded('ERR_STREAM_NULL_VALUES', 'May not write null values to stream', TypeError);
    if (!state.objectMode) {
      if (typeof chunk === 'string') {
        if (state.decodeStrings) [chunk, encoding] = [Buffer.from(chunk, encoding), 'buffer'];
      } else if (ArrayBuffer.isView(chunk)) {
        if (!Buffer.isBuffer(chunk)) chunk = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
        encoding = 'buffer';
      } else throw globalThis.__bao_internal.check.invalidType('chunk', ['string', 'Buffer', 'TypedArray', 'DataView'], chunk);
    }
    const error = state.ending ? coded('ERR_STREAM_WRITE_AFTER_END', 'write after end') : state.destroyed ? coded('ERR_STREAM_DESTROYED', 'Cannot call write after a stream was destroyed') : null;
    if (error) {
      later(() => callback(error));
      if (!state.destroyed) fail(this, error);
      return false;
    }
    const size = sizeOf(state, chunk);
    state.length += size;
    const room = state.length < state.highWaterMark;
    if (!room) state.needDrain = true;
    state.buffer.push({ chunk, encoding, callback, size });
    advance(this);
    return room && !state.errored && !state.destroyed;
  },
  end(chunk, encoding, callback) {
    const state = this._writableState;
    if (typeof chunk === 'function') [chunk, callback] = [undefined, chunk];
    else if (typeof encoding === 'function') [encoding, callback] = [undefined, encoding];
    if (chunk !== undefined && chunk !== null) this.write(chunk, encoding);
    state.corked = 0;
    let error = null;
    if (state.finished) error = coded('ERR_STREAM_ALREADY_FINISHED', 'Cannot call end after a stream was finished');
    else if (state.destroyed) error = coded('ERR_STREAM_DESTROYED', 'Cannot call end after a stream was destroyed');
    if (typeof callback === 'function') {
      if (error) later(() => callback(error));
      else finished(this, { readable: false }, (failed) => callback(failed));
    }
    if (!state.ending && !state.destroyed) {
      state.ending = state.ended = true;
      advance(this);
    }
    return this;
  },
  cork() { this._writableState.corked++; },
  uncork() {
    const state = this._writableState;
    if (state.corked && --state.corked === 0) advance(this);
  },
  setDefaultEncoding(encoding) { this._writableState.defaultEncoding = encoding; return this; },
  get writable() { const s = this._writableState; return s ? this._notWritable !== true && !s.destroyed && !s.ending && !s.errored : false; },
  set writable(value) { Object.defineProperty(this, '_notWritable', { value: !value, writable: true, configurable: true }); },
  get writableEnded() { return this._writableState.ending; },
  get writableFinished() { return this._writableState.finished; },
  get writableAborted() { const s = this._writableState; return (s.destroyed || !!s.errored) && !s.finished; },
  get writableLength() { return this._writableState.length; },
  get writableHighWaterMark() { return this._writableState.highWaterMark; },
  get writableObjectMode() { return this._writableState.objectMode; },
  get writableNeedDrain() { const s = this._writableState; return !s.destroyed && !s.ending && s.needDrain; },
  get writableCorked() { return this._writableState.corked; },
};
define(Writable, {
  ...shared,
  get destroyed() { return this._writableState?.destroyed ?? false; },
  set destroyed(value) { if (this._writableState) this._writableState.destroyed = value; },
  get closed() { return this._writableState.closed; },
  get errored() { return this._writableState.errored; },
  pipe() { fail(this, coded('ERR_STREAM_CANNOT_PIPE', 'Cannot pipe, not readable')); },
});
define(Writable, writableMembers);
Object.defineProperty(Writable, Symbol.hasInstance, {
  value(object) { return Function.prototype[Symbol.hasInstance].call(this, object) || (this === Writable && !!object?._writableState && object instanceof Duplex); },
});

// ---- Duplex, Transform, PassThrough

function Duplex(options) {
  if (!(this instanceof Duplex)) return new Duplex(options);
  setupReadable(this, options);
  setupWritable(this, options);
  Stream.call(this, options);
  this.allowHalfOpen = options?.allowHalfOpen !== false;
  if (typeof options?.read === 'function') this._read = options.read;
  useWritable(this, options);
  if (options?.readable === false) { this._readableState.ended = this._readableState.endEmitted = true; this.readable = false; }
  if (options?.writable === false) { this._writableState.ending = this._writableState.ended = this._writableState.finished = true; this.writable = false; }
  begin(this, options);
}
inherit(Duplex, Readable);
define(Duplex, writableMembers);
define(Duplex, {
  get destroyed() { return !!(this._readableState?.destroyed && this._writableState?.destroyed); },
  set destroyed(value) { this._readableState.destroyed = this._writableState.destroyed = value; },
});
Duplex.from = (source) => (source instanceof Duplex ? source : Object.assign(new Duplex({ readableObjectMode: true, writable: false, read() {} }), { _read: (() => {
  const iterator = (source[Symbol.asyncIterator] ?? source[Symbol.iterator]).call(source);
  return function () { iterator.next().then(({ value, done }) => this.push(done ? null : value), (error) => this.destroy(error)); };
})() }));

function Transform(options) {
  if (!(this instanceof Transform)) return new Transform(options);
  Duplex.call(this, options);
  if (typeof options?.transform === 'function') this._transform = options.transform;
  if (typeof options?.flush === 'function') this._flush = options.flush;
  this._waiting = null;
}
inherit(Transform, Duplex);
define(Transform, {
  _transform() { throw coded('ERR_METHOD_NOT_IMPLEMENTED', 'The _transform() method is not implemented'); },
  _write(chunk, encoding, callback) {
    this._transform(chunk, encoding, (error, value) => {
      if (error) return callback(error);
      if (value !== undefined && value !== null) this.push(value);
      const state = this._readableState;
      if (state.ended || state.length < state.highWaterMark || state.length === 0) callback();
      else this._waiting = callback; // until somebody reads
    });
  },
  _read() {
    const callback = this._waiting;
    this._waiting = null;
    this._readableState.reading = false;
    callback?.();
  },
  _final(callback) {
    if (typeof this._flush !== 'function') { this.push(null); return callback(); }
    this._flush((error, value) => {
      if (error) return callback(error);
      if (value !== undefined && value !== null) this.push(value);
      this.push(null);
      callback();
    });
  },
});

function PassThrough(options) {
  if (!(this instanceof PassThrough)) return new PassThrough(options);
  Transform.call(this, options);
}
inherit(PassThrough, Transform);
define(PassThrough, { _transform(chunk, encoding, callback) { callback(null, chunk); } });

// ---- finished and pipeline

// Calls back once the stream has ended, failed or closed. Answers a function that stops waiting.
const finished = (stream, options, callback) => {
  if (typeof options === 'function') [options, callback] = [{}, options];
  const r = stream._readableState, w = stream._writableState;
  const wantRead = options?.readable !== false && (r ? r.endEmitted || stream.readable !== false || r.destroyed : !!stream.readable);
  const wantWrite = options?.writable !== false && (w ? true : !!stream.writable);
  const closes = !w && stream.req && stream._closed === false; // the answer of a server
  let reading = wantRead && !(r?.endEmitted), writing = wantWrite && !(w ? w.finished : stream.writableFinished), over = false;
  const done = (error) => { if (!over) { over = true; stop(); callback.call(stream, error); } };
  const early = () => coded('ERR_STREAM_PREMATURE_CLOSE', 'Premature close');
  const check = () => { if (!reading && !writing) done(); };
  const listeners = {
    end() { reading = false; check(); },
    finish() { writing = false; if (!closes) check(); },
    error(error) { done(error); },
    close() { if (reading && !r?.endEmitted || writing && !w?.finished) done(r?.errored ?? w?.errored ?? stream.errored ?? early()); else done(); },
    aborted() { if (typeof stream.abort === 'function') done(early()); },
  };
  const stop = () => { for (const [name, listener] of Object.entries(listeners)) stream.removeListener(name, listener); };
  for (const [name, listener] of Object.entries(listeners)) if (name !== 'error' || options?.error !== false) stream.on(name, listener);
  const failed = r?.errored ?? w?.errored ?? (w ? undefined : stream.errored);
  if (failed) later(() => done(failed));
  else if (!reading && !writing) later(() => done());
  else if (r?.closed || w?.closed || (!r && !w && stream.closed)) later(() => done(early()));
  options?.signal?.addEventListener('abort', () => done(abortError(options.signal)), { once: true });
  return stop;
};
const abortError = (signal) => Object.assign(new Error('The operation was aborted', { cause: signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' });
const addAbortSignal = (signal, stream) => {
  const stop = () => stream.destroy(abortError(signal));
  if (signal.aborted) stop();
  else {
    signal.addEventListener('abort', stop, { once: true });
    finished(stream, () => signal.removeEventListener('abort', stop));
  }
  return stream;
};

const isStream = (value) => typeof value?.on === 'function' && (typeof value.pipe === 'function' || typeof value.write === 'function');
const pipeline = (...steps) => {
  const callback = typeof steps.at(-1) === 'function' && steps.length > 1 && !isStream(steps.at(-1)) ? steps.pop() : () => {};
  if (Array.isArray(steps[0]) && steps.length === 1) steps = steps[0];
  if (steps.length < 2) throw coded('ERR_MISSING_ARGS', 'The "streams" argument must be specified', TypeError);
  let options = {};
  if (!isStream(steps.at(-1)) && typeof steps.at(-1) !== 'function' && !steps.at(-1)?.[Symbol.asyncIterator]) options = steps.pop();
  const streams = [], generated = new Set();
  let failure, waiting = 0, value;
  const settle = (error, from) => {
    if (error && (!failure || failure.code === 'ERR_STREAM_PREMATURE_CLOSE')) failure = error;
    if (error) {
      // A generator that throws closes its source first: what it threw is still to come.
      let end = error.code === 'ERR_STREAM_PREMATURE_CLOSE' && from ? streams.findIndex((stream, i) => i > streams.indexOf(from) && generated.has(stream)) : -1;
      if (end < 0) end = streams.length;
      for (const stream of streams.slice(0, end)) if (!stream.destroyed) stream.destroy(stream === streams.at(-1) ? error : undefined);
    }
    if (--waiting === 0) callback(failure, value);
  };
  const watch = (stream, first, last) => {
    waiting++;
    streams.push(stream);
    stream.on('error', () => {}); // the callback gets it
    finished(stream, { readable: !last, writable: !first }, (error) => settle(error, stream));
  };
  // Functions take an iterable of what came before, and answer one, or a promise if they are last.
  let current;
  steps.forEach((step, i) => {
    const first = i === 0, last = i === steps.length - 1;
    if (typeof step === 'function') {
      const answer = first ? step({ signal: options.signal }) : step(current, { signal: options.signal });
      if (last && typeof answer?.then === 'function') {
        waiting++;
        answer.then((result) => { value = result; settle(); }, settle);
        return;
      }
      current = Readable.from(answer);
      generated.add(current);
      watch(current, true, false);
      if (last) { // something has to run the generator; what it yields waits here for the caller
        const rest = new PassThrough({ objectMode: true });
        watch(rest, false, true);
        current = current.pipe(rest);
      }
      return;
    }
    if (!isStream(step)) step = Readable.from(step);
    if (!last || !isStandard(step)) watch(step, first, last);
    if (!first) current.pipe(step, { end: options.end });
    current = step;
  });
  options.signal?.addEventListener('abort', () => { for (const stream of streams) stream.destroy(abortError(options.signal)); }, { once: true });
  return current;
};
const promises = {
  finished: (stream, options) => new Promise((resolve, reject) => finished(stream, options ?? {}, (error) => (error ? reject(error) : resolve()))),
  pipeline: (...steps) => new Promise((resolve, reject) => pipeline(...steps, (error, value) => (error ? reject(error) : resolve(value)))),
};

for (const Type of [Stream, Readable, Writable, Duplex, Transform, PassThrough]) Object.defineProperty(Type.prototype, 'constructor', { value: Type, writable: true, configurable: true, enumerable: false });
// Two streams, each of which reads what the other writes.
const duplexPair = (options) => {
  const waiting = new Map(), make = (other) => new Duplex({
    ...options,
    read() { const go = waiting.get(this); waiting.delete(this); go?.(); },
    write(chunk, encoding, callback) { if (!chunk.length && !options?.objectMode) return void process.nextTick(callback); waiting.set(other(), callback); other().push(chunk); },
    final(callback) { other().on('end', callback); other().push(null); },
  });
  const one = make(() => two), two = make(() => one);
  return [one, two];
};
module.exports = Object.assign(Stream, {
  duplexPair,
  Stream, Readable, Writable, Duplex, Transform, PassThrough, finished, pipeline, addAbortSignal, promises,
  isReadable: (stream) => !!stream?.readable, isErrored: (stream) => !!(stream?.errored), isDisturbed: (stream) => !!stream?.readableDidRead,
  getDefaultHighWaterMark: (objects) => (objects ? defaultObjects : defaultBytes),
  setDefaultHighWaterMark(objects, value) { if (objects) defaultObjects = value; else defaultBytes = value; },
});
