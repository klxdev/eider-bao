// node:stream. As in Node, the constructors are functions, which older packages call on their
// own objects, and the state is in _readableState and _writableState, where some look at it.
// What builds on the four kinds of stream (operators, compose, web streams) is in bao:streams,
// which is loaded when it is used first.
const EventEmitter = require('events');
const { StringDecoder } = require('string_decoder');
const { check } = globalThis.__bao_internal;
const more = () => require('bao:streams');

const inherit = (Type, Parent) => {
  Object.setPrototypeOf(Type.prototype, Parent.prototype);
  Object.setPrototypeOf(Type, Parent);
};
const define = (Type, members) => {
  for (const key of Reflect.ownKeys(members)) Object.defineProperty(Type.prototype, key, { ...Object.getOwnPropertyDescriptor(members, key), enumerable: false });
};
const coded = (code, message, Type = Error) => check.make(Type, code, message);
const tick = (run, ...args) => process.nextTick(run, ...args);
const nothing = () => {};
const abortError = (signal) => Object.assign(new Error('The operation was aborted', signal && { cause: signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' });
const early = () => coded('ERR_STREAM_PREMATURE_CLOSE', 'Premature close');
const destroyedBefore = (what) => coded('ERR_STREAM_DESTROYED', `Cannot call ${what} after a stream was destroyed`);
const twice = () => coded('ERR_MULTIPLE_CALLBACK', 'Callback called multiple times');
const missing = (name) => coded('ERR_METHOD_NOT_IMPLEMENTED', `The ${name} method is not implemented`);
let defaultBytes = 65536, defaultObjects = 16;

function Stream(options) { EventEmitter.call(this, options); }
inherit(Stream, EventEmitter);
// Of streams that are neither Readable nor Writable.
define(Stream, {
  pipe(target, options) {
    const source = this, own = !target._isStdio && options?.end !== false;
    let ended = false;
    const data = (chunk) => { if (target.writable && target.write(chunk) === false) source.pause?.(); };
    const drain = () => { if (source.readable) source.resume?.(); };
    const end = () => { if (!ended) { ended = true; target.end(); } };
    const close = () => { if (!ended) { ended = true; if (typeof target.destroy === 'function') target.destroy(); } };
    const failed = function (error) { stop(); if (!EventEmitter.prototype.listenerCount.call(this, 'error')) this.emit('error', error); };
    const pairs = [[source, 'data', data], [target, 'drain', drain], ...own ? [[source, 'end', end], [source, 'close', close]] : [], [source, 'error', failed], [target, 'error', failed]];
    const stop = () => {
      for (const [emitter, name, listener] of pairs) emitter.removeListener(name, listener);
      for (const [emitter, name] of [[source, 'end'], [source, 'close'], [target, 'close']]) emitter.removeListener(name, stop);
    };
    for (const [emitter, name, listener] of pairs) name === 'error' && typeof emitter.prependListener === 'function' ? emitter.prependListener(name, listener) : emitter.on(name, listener);
    for (const [emitter, name] of [[source, 'end'], [source, 'close'], [target, 'close']]) emitter.on(name, stop);
    target.emit('pipe', source);
    return target;
  },
  eventNames() { return Reflect.ownKeys(this._events ?? {}).filter((name) => this._events[name] !== undefined); },
});

// ---- The end of a stream, whether good or bad

const kConstructing = Symbol('constructing'); // what to do about a `destroy` before _construct is done
const statesOf = (stream) => [stream._readableState, stream._writableState];
const note = (error, r, w) => {
  if (!error) return;
  error.stack; // made now, where it happened
  if (w) w.errored ??= error;
  if (r) r.errored ??= error;
};
const tellError = (stream, error) => {
  const [r, w] = statesOf(stream);
  if (r?.errorEmitted || w?.errorEmitted) return;
  if (w) w.errorEmitted = true;
  if (r) r.errorEmitted = true;
  stream.emit('error', error);
};
const tellClose = (stream) => {
  const [r, w] = statesOf(stream);
  if (w) w.closeEmitted = true;
  if (r) r.closeEmitted = true;
  if (!r?.emitClose && !w?.emitClose) return;
  if (stream.hadError === undefined) stream.emit('close'); else stream.emit('close', stream.hadError); // a socket says how it ended
};
const both = (error, later) => {
  if (!error || !later || error === later) return error || later;
  if (Array.isArray(later.errors)) { later.errors.push(error); return later; }
  return Object.assign(new AggregateError([later, error], later.message), { code: later.code });
};
const runDestroy = (stream, error, callback) => {
  let called = false;
  const done = (failed) => {
    if (called) return;
    called = true;
    const [r, w] = statesOf(stream);
    note(failed, r, w);
    if (w) w.closed = true;
    if (r) r.closed = true;
    if (typeof callback === 'function') callback(failed);
    tick(() => { try { if (failed) tellError(stream, failed); } finally { tellClose(stream); } });
  };
  try { stream._destroy(error || null, done); } catch (thrown) { done(thrown); }
};
const destroy = function (error, callback) {
  const [r, w] = statesOf(this), state = w ?? r;
  if (w?.destroyed || r?.destroyed) {
    if (typeof callback === 'function') callback();
    return this;
  }
  note(error, r, w);
  if (w) w.destroyed = true;
  if (r) r.destroyed = true;
  if (!state) runDestroy(this, error, callback);
  else if (!state.constructed) this[kConstructing] = (failed) => runDestroy(this, both(failed, error), callback);
  else runDestroy(this, error, callback);
  return this;
};
// What went wrong ends the stream, unless its options say that it goes on.
const fail = (stream, error, sync = false) => {
  const [r, w] = statesOf(stream);
  if (w?.destroyed || r?.destroyed) return;
  if (r?.autoDestroy || w?.autoDestroy) { stream.destroy(error); return; }
  if (!error) return;
  note(error, r, w);
  if (sync) tick(tellError, stream, error); else tellError(stream, error);
};
const construct = (stream, run = stream._construct) => {
  if (typeof run !== 'function') return;
  const [r, w] = statesOf(stream);
  if (r) r.constructed = false;
  if (w) w.constructed = false;
  let called = false;
  const over = (error) => {
    if (called) return fail(stream, error ?? twice());
    called = true;
    if (r) r.constructed = true;
    if (w) w.constructed = true;
    const waits = stream[kConstructing];
    if (waits) { stream[kConstructing] = undefined; waits(error); } else if (error) fail(stream, error, true); else {
      if (r?.needReadable) fill(stream);
      if (w) writableReady(stream);
    }
  };
  tick(() => { try { run.call(stream, (error) => tick(over, error)); } catch (error) { tick(over, error); } });
};
const shared = {
  _destroy(error, callback) { callback(error); },
  // As new, for a stream that can open again.
  _undestroy() {
    const [r, w] = statesOf(this);
    if (r) {
      const over = r.readable === false;
      Object.assign(r, { constructed: true, closed: false, closeEmitted: false, destroyed: false, errored: null, errorEmitted: false, reading: false, buffer: [], length: 0, ended: over, endEmitted: over });
    }
    if (w) { // another one, so that callbacks of before change nothing
      const { objectMode, highWaterMark, decodeStrings, defaultEncoding, emitClose, autoDestroy, writable } = w, over = writable === false;
      this._writableState = Object.assign(new WritableState(null, this, false), { objectMode, highWaterMark, decodeStrings, defaultEncoding, emitClose, autoDestroy, ended: over, ending: over, finished: over });
      if (over) this._writableState.writable = false;
    }
  },
  [Symbol.asyncDispose]() {
    let error = null;
    if (!this.destroyed) {
      error = (this._writableState ? this.writableFinished : true) && (this._readableState ? this.readableEnded : true) ? null : abortError();
      this.destroy(error);
    }
    return new Promise((resolve, reject) => finished(this, (failed) => (failed && failed !== error && failed.name !== 'AbortError' ? reject(failed) : resolve(null))));
  },
  [EventEmitter.captureRejectionSymbol](error) { this.destroy(error); },
};
// These are not closed, so nothing waits for their end.
const isStandard = (stream) => stream === process.stdout || stream === process.stderr || stream?.fd === 1 || stream?.fd === 2;
const limitOf = (options, name, own, objects) => {
  const value = options?.highWaterMark ?? (own ? options?.[name] : undefined);
  if (value === undefined || value === null) return objects ? defaultObjects : defaultBytes;
  if (!Number.isInteger(value) || value < 0) throw check.make(TypeError, 'ERR_INVALID_ARG_VALUE', `The property 'options.${own ? name : 'highWaterMark'}' is invalid. Received ${globalThis.__bao_internal.inspect(value)}`);
  return value;
};

// ---- Readable

function ReadableState(options, stream, isDuplex) {
  this.objectMode = !!(options?.objectMode || (isDuplex && options?.readableObjectMode));
  this.highWaterMark = limitOf(options, 'readableHighWaterMark', isDuplex, this.objectMode);
  this.buffer = [];
  this.length = 0;
  this.pipes = [];
  this.flowing = null;
  this.paused = null;
  this.ended = this.endEmitted = this.reading = false;
  this.constructed = this.sync = true;
  this.needReadable = this.emittedReadable = this.readableListening = this.resumeScheduled = this.readingMore = this.dataEmitted = this.owed = false;
  this.destroyed = this.closed = this.closeEmitted = this.errorEmitted = false;
  this.errored = null;
  this.emitClose = options?.emitClose !== false;
  this.autoDestroy = options?.autoDestroy !== false;
  this.defaultEncoding = encodingOf(options?.defaultEncoding);
  this.awaitDrainWriters = null;
  this.multiAwaitDrain = false;
  this.decoder = this.encoding = null;
  if (options?.encoding) {
    this.decoder = new StringDecoder(options.encoding);
    this.encoding = options.encoding;
  }
}
const unknownEncoding = (encoding) => coded('ERR_UNKNOWN_ENCODING', `Unknown encoding: ${typeof encoding === 'string' ? encoding : globalThis.__bao_internal.inspect(encoding)}`, TypeError);
const encodingOf = (encoding) => {
  if (encoding === undefined || encoding === null || encoding === 'utf8' || encoding === 'utf-8') return 'utf8';
  if (!Buffer.isEncoding(encoding)) throw unknownEncoding(encoding);
  return encoding;
};
const readableEvents = () => ({ __proto__: null, close: undefined, error: undefined, data: undefined, end: undefined, readable: undefined });

function Readable(options) {
  if (!(this instanceof Readable)) return new Readable(options);
  this._events ??= readableEvents();
  this._readableState = new ReadableState(options, this, false);
  if (options) {
    if (typeof options.read === 'function') this._read = options.read;
    if (typeof options.destroy === 'function') this._destroy = options.destroy;
    if (typeof options.construct === 'function') this._construct = options.construct;
    if (options.signal) addAbortSignal(options.signal, this);
  }
  Stream.call(this, options);
  construct(this);
}
inherit(Readable, Stream);

const hasRoom = (state) => !state.ended && (state.length < state.highWaterMark || state.length === 0);
const viewBuffer = (view) => (Buffer.isBuffer(view) ? view : Buffer.from(view.buffer, view.byteOffset, view.byteLength));
const wrongChunk = (chunk) => check.invalidType('chunk', ['string', 'Buffer', 'TypedArray', 'DataView'], chunk);
const push = (stream, chunk, encoding, front) => {
  const state = stream._readableState;
  if (chunk === null) {
    state.reading = false;
    endOfSource(stream, state);
    return false;
  }
  if (!state.objectMode) {
    if (typeof chunk === 'string') {
      encoding ||= state.defaultEncoding;
      if (encoding !== state.encoding) {
        if (front && state.encoding) chunk = Buffer.from(chunk, encoding).toString(state.encoding);
        else { chunk = Buffer.from(chunk, encoding); encoding = ''; }
      }
    } else if (ArrayBuffer.isView(chunk)) { chunk = viewBuffer(chunk); encoding = ''; } else if (chunk !== undefined) { fail(stream, wrongChunk(chunk)); return false; }
    if (!chunk || chunk.length <= 0) {
      if (!front) { state.reading = false; fillLater(stream, state); }
      return hasRoom(state);
    }
  }
  if (front) {
    if (state.endEmitted) fail(stream, coded('ERR_STREAM_UNSHIFT_AFTER_END_EVENT', 'stream.unshift() after end event'));
    else if (state.destroyed || state.errored) return false;
    else accept(stream, state, chunk, true);
  } else if (state.ended) fail(stream, coded('ERR_STREAM_PUSH_AFTER_EOF', 'stream.push() after EOF'));
  else if (state.destroyed || state.errored) return false;
  else {
    state.reading = false;
    if (state.decoder && !encoding) {
      chunk = state.decoder.write(chunk);
      if (state.objectMode || chunk.length) accept(stream, state, chunk, false); else fillLater(stream, state);
    } else accept(stream, state, chunk, false);
  }
  return hasRoom(state);
};
const drainForgotten = (state) => { if (state.multiAwaitDrain) state.awaitDrainWriters.clear(); else state.awaitDrainWriters = null; };
const accept = (stream, state, chunk, front) => {
  if (state.flowing && !state.length && !state.sync && stream.listenerCount('data')) {
    drainForgotten(state);
    state.dataEmitted = true;
    stream.emit('data', chunk);
  } else {
    state.length += state.objectMode ? 1 : chunk.length;
    if (front) state.buffer.unshift(chunk); else state.buffer.push(chunk);
    if (state.needReadable) announce(stream);
  }
  fillLater(stream, state);
};
const endOfSource = (stream, state) => {
  if (state.ended) return;
  const rest = state.decoder?.end();
  if (rest) { state.buffer.push(rest); state.length += state.objectMode ? 1 : rest.length; }
  state.ended = true;
  if (state.sync) announce(stream);
  else {
    state.needReadable = false;
    state.emittedReadable = true;
    tellReadable(stream);
  }
};
const announce = (stream) => {
  const state = stream._readableState;
  state.needReadable = false;
  if (state.emittedReadable) return;
  state.emittedReadable = true;
  tick(tellReadable, stream);
};
const tellReadable = (stream) => {
  const state = stream._readableState;
  if (!state.destroyed && !state.errored && (state.length || state.ended)) {
    // An end that nobody heard of is still to be told, to whoever listens later.
    state.owed = !stream.emit('readable') && state.ended;
    state.emittedReadable = false;
  }
  state.needReadable = !state.flowing && !state.ended && state.length <= state.highWaterMark;
  flow(stream);
};
// Fills the buffer up to its limit, once whoever is running now has finished.
const fillLater = (stream, state) => {
  if (state.readingMore || !state.constructed) return;
  state.readingMore = true;
  tick(fill, stream);
};
const fill = (stream) => {
  const state = stream._readableState;
  while (!state.reading && !state.ended && (state.length < state.highWaterMark || (state.flowing && !state.length))) {
    const before = state.length;
    stream.read(0);
    if (before === state.length) break;
  }
  state.readingMore = false;
};
const flow = (stream) => {
  const state = stream._readableState;
  while (state.flowing && stream.read() !== null);
};
const goOn = (stream) => {
  const state = stream._readableState;
  if (!state.reading) stream.read(0);
  state.resumeScheduled = false;
  stream.emit('resume');
  flow(stream);
  if (state.flowing && !state.reading) stream.read(0);
};
const endLater = (stream) => {
  const state = stream._readableState;
  if (state.endEmitted) return;
  state.ended = true;
  tick(tellEnd, stream);
};
const tellEnd = (stream) => {
  const state = stream._readableState;
  if (state.errored || state.closeEmitted || state.endEmitted || state.length) return;
  state.endEmitted = true;
  stream.emit('end');
  if (stream.writable && stream.allowHalfOpen === false) tick(() => { if (stream.writable && !stream.writableEnded && !stream.destroyed) stream.end(); });
  else if (state.autoDestroy) {
    const w = stream._writableState;
    if (!w || (w.autoDestroy && (w.finished || w.writable === false))) stream.destroy();
  }
};
// How much `read(n)` gives now.
const available = (state, n) => {
  if (n <= 0 || (!state.length && state.ended)) return 0;
  if (state.objectMode) return state.length ? 1 : 0;
  // Without a size each piece is passed on as it came; only text that waits is put together.
  if (Number.isNaN(n)) return state.length && (state.flowing || !state.decoder) ? state.buffer[0].length : state.length;
  if (n <= state.length) return n;
  return state.ended ? state.length : 0;
};
const takeOut = (state, n) => {
  const { buffer } = state;
  if (state.objectMode) return buffer.shift();
  if (buffer.length && buffer[0].length === n) return buffer.shift();
  if (n >= state.length) {
    state.buffer = [];
    return state.decoder ? buffer.join('') : Buffer.concat(buffer, state.length);
  }
  const parts = [];
  let left = n, used = 0;
  while (left > 0 && buffer[used].length <= left) { parts.push(buffer[used]); left -= buffer[used++].length; }
  if (left > 0) { parts.push(buffer[used].slice(0, left)); buffer[used] = buffer[used].slice(left); }
  if (used) buffer.splice(0, used);
  return parts.length === 1 ? parts[0] : state.decoder ? parts.join('') : Buffer.concat(parts, n);
};
const MOST = 0x40000000;
const updateListening = (stream) => {
  const state = stream._readableState;
  state.readableListening = stream.listenerCount('readable') > 0;
  if (state.resumeScheduled && state.paused === false) state.flowing = true;
  else if (stream.listenerCount('data')) stream.resume();
  else if (!state.readableListening) state.flowing = null;
};
const readableMembers = {
  _read() { throw missing('_read()'); },
  push(chunk, encoding) { return push(this, chunk, encoding, false); },
  unshift(chunk, encoding) { return push(this, chunk, encoding, true); },
  read(n) {
    const state = this._readableState;
    if (n === undefined) n = NaN;
    else if (!Number.isInteger(n)) n = Number.parseInt(n, 10);
    const asked = n;
    if (n > state.highWaterMark) {
      if (n > MOST) throw check.outOfRange('size', '<= 1GiB', n);
      state.highWaterMark = 2 ** Math.ceil(Math.log2(n));
    }
    if (n !== 0) state.emittedReadable = state.owed = false;
    if (n === 0 && state.needReadable && ((state.highWaterMark ? state.length >= state.highWaterMark : state.length > 0) || state.ended)) {
      if (!state.length && state.ended) endLater(this); else announce(this);
      return null;
    }
    n = available(state, n);
    if (n === 0 && state.ended) {
      if (!state.length) endLater(this);
      return null;
    }
    if ((state.needReadable || !state.length || state.length - n < state.highWaterMark) && !state.ended && !state.reading && !state.destroyed && !state.errored && state.constructed) {
      state.reading = state.sync = true;
      if (!state.length) state.needReadable = true;
      try { this._read(state.highWaterMark); } catch (error) { fail(this, error); }
      state.sync = false;
      if (!state.reading) n = available(state, asked); // it has pushed already
    }
    let out = null;
    if (n > 0) {
      out = takeOut(state, n);
      state.length -= n;
      drainForgotten(state);
    } else {
      state.needReadable = state.length <= state.highWaterMark;
      n = 0;
    }
    if (!state.length) {
      if (!state.ended) state.needReadable = true;
      if (asked !== n && state.ended) endLater(this);
    }
    if (out !== null && !state.errorEmitted) {
      state.dataEmitted = true;
      this.emit('data', out);
    }
    return out;
  },
  on(name, listener) {
    const result = Stream.prototype.on.call(this, name, listener), state = this._readableState;
    if (name === 'data') {
      state.readableListening = this.listenerCount('readable') > 0;
      if (state.flowing !== false) this.resume();
    } else if (name === 'readable' && !state.endEmitted && !state.readableListening) {
      state.readableListening = state.needReadable = true;
      state.flowing = state.emittedReadable = false;
      if (state.length || state.owed) announce(this);
      else if (!state.reading) tick(() => this.read(0));
    }
    return result;
  },
  removeListener(name, listener) {
    const result = Stream.prototype.removeListener.call(this, name, listener);
    if (name === 'readable') tick(updateListening, this);
    return result;
  },
  removeAllListeners(name) {
    const result = Stream.prototype.removeAllListeners.apply(this, arguments);
    if (name === 'readable' || name === undefined) tick(updateListening, this);
    return result;
  },
  resume() {
    const state = this._readableState;
    if (state.destroyed) return this;
    if (!state.flowing) {
      state.flowing = !state.readableListening;
      if (!state.resumeScheduled) { state.resumeScheduled = true; tick(goOn, this); }
    }
    state.paused = false;
    return this;
  },
  pause() {
    const state = this._readableState;
    if (state.destroyed) return this;
    if (state.flowing !== false) { state.flowing = false; this.emit('pause'); }
    state.paused = true;
    return this;
  },
  isPaused() { return this._readableState.paused === true || this._readableState.flowing === false; },
  setEncoding(encoding) {
    const state = this._readableState, decoder = new StringDecoder(encoding);
    state.decoder = decoder;
    state.encoding = decoder.encoding;
    let text = '';
    for (const chunk of state.buffer) text += decoder.write(chunk);
    if (state.ended) text += decoder.end();
    state.buffer = text ? [text] : [];
    state.length = text.length;
    return this;
  },
  pipe(target, options) {
    const source = this, state = this._readableState;
    if (state.pipes.length === 1 && !state.multiAwaitDrain) {
      state.multiAwaitDrain = true;
      state.awaitDrainWriters = new Set(state.awaitDrainWriters ? [state.awaitDrainWriters] : []);
    }
    state.pipes.push(target);
    let over = false, drained;
    const end = () => target.end(), leave = () => source.unpipe(target);
    const atEnd = options?.end !== false && !isStandard(target) ? end : leave;
    const waits = () => {
      if (!over) {
        if (state.pipes.length === 1 && state.pipes[0] === target) { state.awaitDrainWriters = target; state.multiAwaitDrain = false; }
        else if (state.pipes.length > 1 && state.pipes.includes(target)) state.awaitDrainWriters.add(target);
        source.pause();
      }
      if (drained) return;
      drained = () => {
        if (state.awaitDrainWriters === target) state.awaitDrainWriters = null;
        else if (state.multiAwaitDrain) state.awaitDrainWriters.delete(target);
        if ((!state.awaitDrainWriters || state.awaitDrainWriters.size === 0) && source.listenerCount('data')) source.resume();
      };
      target.on('drain', drained);
    };
    const data = (chunk) => { try { if (target.write(chunk) === false) waits(); } catch (error) { target.destroy(error); } };
    const failed = (error) => {
      leave();
      target.removeListener('error', failed);
      if (target.listenerCount('error')) return;
      const s = target._writableState ?? target._readableState;
      if (s && !s.errorEmitted) fail(target, error); else target.emit('error', error);
    };
    const closed = () => { target.removeListener('finish', done); leave(); };
    const done = () => { target.removeListener('close', closed); leave(); };
    const unpiped = (from, info) => {
      if (from !== source || !info || info.hasUnpiped) return;
      info.hasUnpiped = true;
      for (const [name, listener] of [['close', closed], ['finish', done], ['error', failed], ['unpipe', unpiped]]) target.removeListener(name, listener);
      if (drained) target.removeListener('drain', drained);
      source.removeListener('end', atEnd);
      source.removeListener('data', data);
      over = true;
      if (drained && state.awaitDrainWriters && (!target._writableState || target._writableState.needDrain)) drained();
    };
    if (state.endEmitted) tick(atEnd); else source.once('end', atEnd);
    target.on('unpipe', unpiped);
    source.on('data', data);
    if (typeof target.prependListener === 'function') target.prependListener('error', failed); else target.on('error', failed);
    target.once('close', closed);
    target.once('finish', done);
    target.emit('pipe', source);
    if (target.writableNeedDrain === true) waits(); else if (!state.flowing) source.resume();
    return target;
  },
  unpipe(target) {
    const state = this._readableState;
    if (!state.pipes.length) return this;
    if (!target) {
      const all = state.pipes;
      state.pipes = [];
      this.pause();
      for (const one of all) one.emit('unpipe', this, { hasUnpiped: false });
      return this;
    }
    const at = state.pipes.indexOf(target);
    if (at < 0) return this;
    state.pipes.splice(at, 1);
    if (!state.pipes.length) this.pause();
    target.emit('unpipe', this, { hasUnpiped: false });
    return this;
  },
  // Makes this stream one of an older kind, which only has events.
  wrap(old) {
    let paused = false;
    old.on('data', (chunk) => { if (!this.push(chunk) && old.pause) { paused = true; old.pause(); } });
    old.on('end', () => this.push(null));
    old.on('error', (error) => fail(this, error));
    old.on('close', () => this.destroy());
    old.on('destroy', () => this.destroy());
    this._read = () => { if (paused && old.resume) { paused = false; old.resume(); } };
    for (const name of Object.keys(old)) if (this[name] === undefined && typeof old[name] === 'function') this[name] = old[name].bind(old);
    return this;
  },
  iterator(options) {
    if (options !== undefined) check.object(options, 'options');
    return iterate(this, options);
  },
  [Symbol.asyncIterator]() { return iterate(this); },
  get readable() { const s = this._readableState; return !!s && s.readable !== false && !s.destroyed && !s.errorEmitted && !s.errored && !s.endEmitted; },
  set readable(value) { if (this._readableState) this._readableState.readable = !!value; },
  get readableDidRead() { return this._readableState.dataEmitted; },
  get readableAborted() { const s = this._readableState; return s.readable !== false && (s.destroyed || !!s.errored) && !s.endEmitted; },
  get readableHighWaterMark() { return this._readableState.highWaterMark; },
  get readableBuffer() { return this._readableState?.buffer; },
  get readableFlowing() { return this._readableState.flowing; },
  set readableFlowing(value) { if (this._readableState) this._readableState.flowing = value; },
  get readableLength() { return this._readableState.length; },
  get readableObjectMode() { return this._readableState?.objectMode ?? false; },
  get readableEncoding() { return this._readableState?.encoding ?? null; },
  get readableEnded() { return this._readableState?.endEmitted ?? false; },
  get errored() { return this._readableState?.errored ?? null; },
  get closed() { return this._readableState?.closed ?? false; },
  get destroyed() { return this._readableState?.destroyed ?? false; },
  set destroyed(value) { if (this._readableState) this._readableState.destroyed = value; },
};
define(Readable, shared);
define(Readable, readableMembers);
define(Readable, { destroy, off: readableMembers.removeListener, addListener: readableMembers.on });

const iterate = (stream, options) => {
  if (typeof stream.read !== 'function') stream = Readable.wrap(stream, { objectMode: true });
  const iterator = chunksOf(stream, options);
  iterator.stream = stream;
  return iterator;
};
async function* chunksOf(stream, options) {
  let wake = nothing, failed; // null once it has ended well
  const go = () => { wake(); wake = nothing; };
  stream.on('readable', go);
  const stop = finished(stream, { writable: false }, (error) => { failed = error ? both(failed, error) : null; go(); });
  try {
    while (true) {
      const chunk = stream.destroyed ? null : stream.read();
      if (chunk !== null) yield chunk;
      else if (failed) throw failed;
      else if (failed === null) return;
      else await new Promise((resolve) => { wake = resolve; });
    }
  } catch (error) {
    failed = both(failed, error);
    throw failed;
  } finally {
    if ((failed || options?.destroyOnReturn !== false) && (failed === undefined || stream._readableState?.autoDestroy)) end(stream, null);
    else { stream.removeListener('readable', go); stop(); }
  }
}
Object.defineProperties(ReadableState.prototype, {
  pipesCount: { get() { return this.pipes.length; } },
});

Readable.ReadableState = ReadableState;
Readable._fromList = (n, state) => {
  if (!state.length) return null;
  if (!n || n >= state.length) return state.objectMode ? state.buffer.shift() : takeOut(state, state.length);
  return takeOut(state, n);
};
Readable.from = (source, options) => from(Readable, source, options);
const from = (Type, source, options) => {
  if (typeof source === 'string' || Buffer.isBuffer(source)) return new Type({ objectMode: true, ...options, read() { this.push(source); this.push(null); } });
  const waits = typeof source?.[Symbol.asyncIterator] === 'function';
  if (!waits && typeof source?.[Symbol.iterator] !== 'function') throw check.invalidType('iterable', ['Iterable'], source);
  const iterator = waits ? source[Symbol.asyncIterator]() : source[Symbol.iterator]();
  const stream = new Type({ objectMode: true, highWaterMark: 1, ...options });
  let reading = false;
  stream._read = () => { if (!reading) { reading = true; next(); } };
  stream._destroy = (error, callback) => { close(error).then(() => tick(callback, error), (failed) => tick(callback, failed ?? error)); };
  const close = async (error) => {
    if (error !== undefined && error !== null && typeof iterator.throw === 'function') {
      const { value, done } = await iterator.throw(error);
      await value;
      if (done) return;
    }
    if (typeof iterator.return === 'function') { const { value } = await iterator.return(); await value; }
  };
  const next = async () => {
    try {
      while (true) {
        const { value, done } = waits ? await iterator.next() : iterator.next();
        if (done) return void stream.push(null);
        const chunk = typeof value?.then === 'function' ? await value : value;
        if (chunk === null) { reading = false; throw coded('ERR_STREAM_NULL_VALUES', 'May not write null values to stream', TypeError); }
        if (!stream.push(chunk)) { reading = false; return; }
      }
    } catch (error) { stream.destroy(error); }
  };
  return stream;
};
Readable.wrap = (source, options) => new Readable({
  objectMode: source.readableObjectMode ?? source.objectMode ?? true, ...options,
  destroy(error, callback) { end(source, error); callback(error); },
}).wrap(source);

// ---- Writable

function WritableState(options, stream, isDuplex) {
  this.objectMode = !!(options?.objectMode || (isDuplex && options?.writableObjectMode));
  this.highWaterMark = limitOf(options, 'writableHighWaterMark', isDuplex, this.objectMode);
  this.finalCalled = this.needDrain = this.ending = this.ended = this.finished = this.prefinished = false;
  this.destroyed = this.closed = this.closeEmitted = this.errorEmitted = false;
  this.decodeStrings = options?.decodeStrings !== false;
  this.defaultEncoding = encodingOf(options?.defaultEncoding);
  this.length = this.corked = this.pendingcb = 0;
  this.writing = this.bufferProcessing = false;
  this.sync = this.constructed = true;
  this.writelen = 0;
  this.writecb = null;
  this.onwrite = (error) => written(stream, this, error);
  this.buffered = [];
  this.waiting = null; // callbacks of `end`
  this.batch = null;
  this.emitClose = options?.emitClose !== false;
  this.autoDestroy = options?.autoDestroy !== false;
  this.errored = null;
}
Object.defineProperties(WritableState.prototype, {
  getBuffer: { value() { return this.buffered.slice(); }, writable: true, configurable: true },
  bufferedRequestCount: { get() { return this.buffered.length; }, configurable: true },
});
const useWritable = (stream, options) => {
  if (typeof options.write === 'function') stream._write = options.write;
  if (typeof options.writev === 'function') stream._writev = options.writev;
  if (typeof options.final === 'function') stream._final = options.final;
};
const writableReady = (stream) => {
  const state = stream._writableState;
  if (!state.writing) clear(stream, state);
  maybeFinish(stream, state);
};

function Writable(options) {
  if (!(this instanceof Writable)) return new Writable(options);
  this._events ??= { __proto__: null, close: undefined, error: undefined, prefinish: undefined, finish: undefined, drain: undefined };
  this._writableState = new WritableState(options, this, false);
  if (options) {
    useWritable(this, options);
    if (typeof options.destroy === 'function') this._destroy = options.destroy;
    if (typeof options.construct === 'function') this._construct = options.construct;
    if (options.signal) addAbortSignal(options.signal, this);
  }
  Stream.call(this, options);
  construct(this);
}
inherit(Writable, Stream);

const write = (stream, chunk, encoding, callback) => {
  const state = stream._writableState;
  if (chunk === null) throw coded('ERR_STREAM_NULL_VALUES', 'May not write null values to stream', TypeError);
  if (!state.objectMode) {
    if (typeof chunk === 'string') {
      if (!encoding) encoding = state.defaultEncoding;
      else if (encoding !== 'utf8' && !Buffer.isEncoding(encoding)) throw unknownEncoding(encoding);
      if (state.decodeStrings) { chunk = Buffer.from(chunk, encoding); encoding = 'buffer'; }
    } else if (ArrayBuffer.isView(chunk)) { chunk = viewBuffer(chunk); encoding = 'buffer'; } else throw wrongChunk(chunk);
  } else encoding ??= undefined;
  const error = state.ending ? coded('ERR_STREAM_WRITE_AFTER_END', 'write after end') : state.destroyed ? destroyedBefore('write') : null;
  if (error) {
    tick(callback, error);
    fail(stream, error, true);
    return error;
  }
  state.pendingcb++;
  const size = state.objectMode ? 1 : chunk.length;
  state.length += size;
  const room = state.length < state.highWaterMark;
  if (!room) state.needDrain = true;
  if (state.writing || state.corked || state.errored || !state.constructed) state.buffered.push({ chunk, encoding, callback });
  else {
    state.writelen = size;
    state.writecb = callback;
    state.writing = state.sync = true;
    stream._write(chunk, encoding, state.onwrite);
    state.sync = false;
  }
  return room && !state.errored && !state.destroyed;
};
// `_write` has called back.
const written = (stream, state, error) => {
  const { sync, writecb: callback } = state;
  if (typeof callback !== 'function') { fail(stream, twice()); return; }
  state.writing = false;
  state.writecb = null;
  state.length -= state.writelen;
  state.writelen = 0;
  if (error) {
    note(error, stream._readableState, state);
    if (sync) tick(writeFailed, stream, state, error, callback); else writeFailed(stream, state, error, callback);
    return;
  }
  if (state.buffered.length) clear(stream, state);
  if (!sync) { afterWrite(stream, state, 1, callback); return; }
  // Writes that are done at once are told of together.
  if (state.batch?.callback === callback) state.batch.count++;
  else {
    const batch = state.batch = { count: 1, callback };
    tick(() => { if (state.batch === batch) state.batch = null; afterWrite(stream, state, batch.count, callback); });
  }
};
const afterWrite = (stream, state, count, callback) => {
  if (state.needDrain && !state.ending && !state.length && !state.destroyed) {
    state.needDrain = false;
    stream.emit('drain');
  }
  while (count-- > 0) {
    state.pendingcb--;
    callback(null);
  }
  if (state.destroyed) abandon(state);
  maybeFinish(stream, state);
};
const writeFailed = (stream, state, error, callback) => {
  state.pendingcb--;
  callback(error);
  abandon(state);
  fail(stream, error);
};
// Writes that will not happen any more: whoever waits for them hears so.
const abandon = (state) => {
  if (state.writing) return;
  for (const { chunk, callback } of state.buffered.splice(0)) {
    state.length -= state.objectMode ? 1 : chunk.length;
    callback(state.errored ?? destroyedBefore('write'));
  }
  tellWaiting(state, state.errored ?? destroyedBefore('end'));
};
const tellWaiting = (state, error) => {
  const { waiting } = state;
  state.waiting = null;
  if (waiting) for (const callback of waiting) callback(error);
};
// Writes what waits.
const clear = (stream, state) => {
  if (state.corked || state.bufferProcessing || state.destroyed || !state.constructed || !state.buffered.length) return;
  state.bufferProcessing = true;
  if (state.buffered.length > 1 && stream._writev) {
    const entries = state.buffered;
    state.buffered = [];
    state.pendingcb -= entries.length - 1;
    entries.allBuffers = entries.every(({ encoding }) => encoding === 'buffer');
    state.writelen = state.length;
    state.writecb = (error) => { for (const { callback } of entries) callback(state.errored ?? error ?? null); };
    state.writing = state.sync = true;
    if (state.destroyed) state.onwrite(destroyedBefore('write')); else stream._writev(entries, state.onwrite);
    state.sync = false;
  } else {
    let used = 0;
    const entries = state.buffered;
    try {
      do {
        const { chunk, encoding, callback } = entries[used++];
        state.writelen = state.objectMode ? 1 : chunk.length;
        state.writecb = callback;
        state.writing = state.sync = true;
        stream._write(chunk, encoding, state.onwrite);
        state.sync = false;
      } while (used < entries.length && !state.writing && !state.destroyed);
    } finally { entries.splice(0, used); }
  }
  state.bufferProcessing = false;
};
const mayFinish = (state) => state.ending && !state.destroyed && state.constructed && !state.length && !state.errored && !state.buffered.length && !state.finished && !state.writing && !state.errorEmitted && !state.closeEmitted;
const maybeFinish = (stream, state, sync) => {
  if (!mayFinish(state)) return;
  if (!state.prefinished && !state.finalCalled) {
    if (typeof stream._final === 'function' && !state.destroyed) {
      state.finalCalled = true;
      runFinal(stream, state);
    } else {
      state.prefinished = true;
      stream.emit('prefinish');
    }
  }
  if (state.pendingcb) return;
  if (sync) {
    state.pendingcb++;
    tick(() => { if (mayFinish(state)) finish(stream, state); else state.pendingcb--; });
  } else if (mayFinish(state)) {
    state.pendingcb++;
    finish(stream, state);
  }
};
const runFinal = (stream, state) => {
  let called = false;
  const done = (error) => {
    if (called) return fail(stream, error ?? twice());
    called = true;
    state.pendingcb--;
    if (error) {
      note(error, stream._readableState, state);
      tellWaiting(state, error);
      fail(stream, error, state.sync);
    } else if (mayFinish(state)) {
      state.prefinished = true;
      stream.emit('prefinish');
      state.pendingcb++;
      tick(finish, stream, state);
    }
  };
  state.sync = true;
  state.pendingcb++;
  try { stream._final(done); } catch (error) { done(error); }
  state.sync = false;
};
const finish = (stream, state) => {
  state.pendingcb--;
  state.finished = true;
  tellWaiting(state, null);
  stream.emit('finish');
  if (!state.autoDestroy) return;
  const r = stream._readableState;
  if (!r || (r.autoDestroy && (r.endEmitted || r.readable === false))) stream.destroy();
};
const writableMembers = {
  _write(chunk, encoding, callback) {
    if (!this._writev) throw missing('_write()');
    this._writev([{ chunk, encoding }], callback);
  },
  _writev: null,
  write(chunk, encoding, callback) {
    if (typeof encoding === 'function') { callback = encoding; encoding = null; }
    return write(this, chunk, encoding, typeof callback === 'function' ? callback : nothing) === true;
  },
  end(chunk, encoding, callback) {
    const state = this._writableState;
    if (typeof chunk === 'function') { callback = chunk; chunk = encoding = null; } else if (typeof encoding === 'function') { callback = encoding; encoding = null; }
    let error;
    if (chunk !== null && chunk !== undefined) {
      const answer = write(this, chunk, encoding, nothing);
      if (answer instanceof Error) error = answer;
    }
    if (state.corked) { state.corked = 1; this.uncork(); }
    if (!error) {
      if (!state.errored && !state.ending) {
        state.ending = true;
        maybeFinish(this, state, true);
        state.ended = true;
      } else if (state.finished) error = coded('ERR_STREAM_ALREADY_FINISHED', 'Cannot call end after a stream was finished');
      else if (state.destroyed) error = destroyedBefore('end');
    }
    if (typeof callback === 'function') {
      if (error) tick(callback, error);
      else if (state.errored) tick(callback, state.errored);
      else if (state.finished) tick(callback, null);
      else (state.waiting ??= []).push(callback);
    }
    return this;
  },
  cork() { this._writableState.corked++; },
  uncork() {
    const state = this._writableState;
    if (state.corked && --state.corked === 0 && !state.writing) clear(this, state);
  },
  setDefaultEncoding(encoding) {
    if (typeof encoding === 'string') encoding = encoding.toLowerCase();
    if (!Buffer.isEncoding(encoding)) throw unknownEncoding(encoding);
    this._writableState.defaultEncoding = encoding;
    return this;
  },
  destroy(error, callback) {
    const state = this._writableState;
    if (!state.destroyed && (state.buffered.length || state.waiting)) tick(abandon, state);
    return destroy.call(this, error, callback);
  },
  get writable() { const s = this._writableState; return !!s && s.writable !== false && !s.destroyed && !s.errored && !s.ending && !s.ended; },
  set writable(value) { if (this._writableState) this._writableState.writable = !!value; },
  get writableFinished() { return this._writableState?.finished ?? false; },
  get writableObjectMode() { return this._writableState?.objectMode ?? false; },
  get writableBuffer() { return this._writableState?.getBuffer(); },
  get writableEnded() { return this._writableState?.ending ?? false; },
  get writableNeedDrain() { const s = this._writableState; return !!s && !s.destroyed && !s.ending && s.needDrain; },
  get writableHighWaterMark() { return this._writableState?.highWaterMark; },
  get writableCorked() { return this._writableState?.corked ?? 0; },
  get writableLength() { return this._writableState?.length; },
  get writableAborted() { const s = this._writableState; return s.writable !== false && (s.destroyed || !!s.errored) && !s.finished; },
};
define(Writable, shared);
define(Writable, writableMembers);
define(Writable, {
  get errored() { return this._writableState?.errored ?? null; },
  get closed() { return this._writableState?.closed ?? false; },
  get destroyed() { return this._writableState?.destroyed ?? false; },
  set destroyed(value) { if (this._writableState) this._writableState.destroyed = value; },
  pipe() { fail(this, coded('ERR_STREAM_CANNOT_PIPE', 'Cannot pipe, not readable')); },
});
Writable.WritableState = WritableState;
Object.defineProperty(Writable, Symbol.hasInstance, {
  value(object) { return Function.prototype[Symbol.hasInstance].call(this, object) || (this === Writable && object?._writableState instanceof WritableState); },
});

// ---- Duplex, Transform, PassThrough

function Duplex(options) {
  if (!(this instanceof Duplex)) return new Duplex(options);
  this._events ??= { __proto__: null, close: undefined, error: undefined, prefinish: undefined, finish: undefined, drain: undefined, data: undefined, end: undefined, readable: undefined };
  this._readableState = new ReadableState(options, this, true);
  this._writableState = new WritableState(options, this, true);
  this.allowHalfOpen = options?.allowHalfOpen !== false;
  if (options) {
    if (options.readable === false) { const r = this._readableState; r.readable = false; r.ended = r.endEmitted = true; }
    if (options.writable === false) { const w = this._writableState; w.writable = false; w.ending = w.ended = w.finished = true; }
    if (typeof options.read === 'function') this._read = options.read;
    useWritable(this, options);
    if (typeof options.destroy === 'function') this._destroy = options.destroy;
    if (typeof options.construct === 'function') this._construct = options.construct;
    if (options.signal) addAbortSignal(options.signal, this);
  }
  Stream.call(this, options);
  construct(this);
}
inherit(Duplex, Readable);
define(Duplex, writableMembers);
define(Duplex, {
  get destroyed() { return !!(this._readableState?.destroyed && this._writableState?.destroyed); },
  set destroyed(value) { if (this._readableState && this._writableState) this._readableState.destroyed = this._writableState.destroyed = value; },
});

const kCallback = Symbol('callback');
function Transform(options) {
  if (!(this instanceof Transform)) return new Transform(options);
  const limit = options ? limitOf(options, 'readableHighWaterMark', true, !!(options.objectMode || options.readableObjectMode)) : undefined;
  // With no room for reading, writing has none either unless it says so: nothing is taken in advance.
  if (limit === 0) options = { ...options, highWaterMark: null, readableHighWaterMark: limit, writableHighWaterMark: options.writableHighWaterMark || 0 };
  Duplex.call(this, options);
  this._readableState.sync = false;
  this[kCallback] = null;
  if (typeof options?.transform === 'function') this._transform = options.transform;
  if (typeof options?.flush === 'function') this._flush = options.flush;
  this.on('prefinish', prefinish);
}
inherit(Transform, Duplex);
const flush = function (callback) {
  if (typeof this._flush !== 'function' || this.destroyed) {
    this.push(null);
    return callback?.();
  }
  this._flush((error, value) => {
    if (error) { if (callback) callback(error); else this.destroy(error); return; }
    if (value !== undefined && value !== null) this.push(value);
    this.push(null);
    callback?.();
  });
};
// A program with a `_final` of its own still gets its `_flush`.
function prefinish() { if (this._final !== flush) flush.call(this); }
define(Transform, {
  _final: flush,
  _transform() { throw missing('_transform()'); },
  _write(chunk, encoding, callback) {
    const r = this._readableState, w = this._writableState, before = r.length;
    this._transform(chunk, encoding, (error, value) => {
      if (error) return callback(error);
      if (value !== undefined && value !== null) this.push(value);
      if (r.ended || w.ended || before === r.length || r.length < r.highWaterMark) callback();
      else this[kCallback] = callback; // until somebody reads
    });
  },
  _read() {
    const callback = this[kCallback];
    if (!callback) return;
    this[kCallback] = null;
    callback();
  },
});

function PassThrough(options) {
  if (!(this instanceof PassThrough)) return new PassThrough(options);
  Transform.call(this, options);
}
inherit(PassThrough, Transform);
define(PassThrough, { _transform(chunk, encoding, callback) { callback(null, chunk); } });

// ---- What a stream is, of whichever make

const isWebReadable = (value) => value instanceof ReadableStream;
const isWebWritable = (value) => value instanceof WritableStream;
const isWebPair = (value) => value instanceof TransformStream;
const isWeb = (value) => isWebReadable(value) || isWebWritable(value) || isWebPair(value);
const isNode = (value) => !!value && (!!value._readableState || !!value._writableState || (typeof value.write === 'function' && typeof value.on === 'function') || (typeof value.pipe === 'function' && typeof value.on === 'function'));
const readsNode = (value, strict = false) => !!value && typeof value.pipe === 'function' && typeof value.on === 'function' && (!strict || (typeof value.pause === 'function' && typeof value.resume === 'function')) &&
  (!value._writableState || value._readableState?.readable !== false) && (!value._writableState || !!value._readableState);
const writesNode = (value) => !!value && typeof value.write === 'function' && typeof value.on === 'function' && (!value._readableState || value._writableState?.writable !== false);
const isIterable = (value) => value !== undefined && value !== null && (typeof value[Symbol.asyncIterator] === 'function' || typeof value[Symbol.iterator] === 'function');
const isReadable = (value) => {
  if (isWebReadable(value)) return webState(value).state === 'readable';
  if (!value || typeof value.readable !== 'boolean') return null;
  return !value.destroyed && readsNode(value) && value.readable && !readEnded(value, true);
};
const isWritable = (value) => {
  if (isWebWritable(value)) return webState(value).state === 'writable';
  if (!value || typeof value.writable !== 'boolean') return null;
  return !value.destroyed && writesNode(value) && value.writable && !value.writableEnded;
};
const readEnded = (value, loose) => {
  const s = value._readableState;
  if (s?.errored) return false;
  if (typeof s?.endEmitted !== 'boolean') return null;
  return s.endEmitted || (loose === false && s.ended === true && s.length === 0);
};
const writeEnded = (value, loose) => {
  if (value.writableFinished === true) return true;
  const s = value._writableState;
  if (s?.errored) return false;
  if (typeof s?.finished !== 'boolean') return value.writableFinished === undefined ? null : false;
  return s.finished || (loose === false && s.ended === true && s.length === 0);
};
const isMessage = (value) => typeof value._closed === 'boolean' && typeof value._defaultKeepAlive === 'boolean'; // of HTTP, on its way out
const isAnswer = (value) => isMessage(value) && !!value.req;
const isRequest = (value) => !!value.setHeader && typeof value.abort === 'function';
const isClosed = (value) => {
  const [r, w] = statesOf(value);
  if (typeof w?.closed === 'boolean' || typeof r?.closed === 'boolean') return !!(w?.closed || r?.closed);
  return isMessage(value) ? value._closed : null;
};
const closesItself = (value) => {
  const state = value._writableState ?? value._readableState;
  return (!state && isAnswer(value)) || !!(state && state.autoDestroy && state.emitClose && state.closed === false);
};
const webState = (value) => globalThis.__bao_internal.streamState(value);
// Destroys a stream of any make.
const end = (stream, error) => {
  if (!stream || stream.destroyed) return;
  if (!error && !(readEnded(stream) !== false && writeEnded(stream) !== false && (stream._readableState || stream._writableState))) error = abortError();
  // The connection of a request that a server got is still there for the answer.
  if (stream.socket && stream.method && stream.httpVersion) stream.socket = null;
  if (typeof stream.setHeader === 'function' && typeof stream.abort === 'function') stream.abort();
  else if (isRequest(stream.req ?? {}) && !stream._readableState) stream.req.abort();
  else if (typeof stream.destroy === 'function') stream.destroy(error);
  else if (typeof stream.close === 'function') stream.close();
  if (!stream.destroyed) try { stream.destroyed = true; } catch { /* it does not say so */ }
};

// ---- finished and pipeline

// Calls back once the stream has ended, failed or closed. Answers a function that stops waiting.
const finished = (stream, options, callback) => {
  if (callback === undefined) { callback = options; options = {}; } else if (options === undefined || options === null) options = {}; else check.object(options, 'options');
  check.function(callback, 'callback');
  check.signal(options.signal, 'options.signal');
  const { signal } = options;
  let told = false, onAbort;
  const tell = (error) => {
    if (told) return;
    told = true;
    if (onAbort) signal.removeEventListener('abort', onAbort);
    if (error === undefined) callback.call(stream); else callback.call(stream, error);
  };
  const watchSignal = (stop) => {
    if (!signal) return;
    onAbort = () => { stop(); tell(abortError(signal)); };
    if (signal.aborted) tick(onAbort); else signal.addEventListener('abort', onAbort, { once: true });
  };
  if (isWebReadable(stream) || isWebWritable(stream)) {
    let quiet = false;
    watchSignal(() => { quiet = true; });
    webState(stream).whenOver((error) => tick(() => { if (!quiet) tell(error); }));
    return nothing;
  }
  if (!isNode(stream)) throw check.invalidType('stream', ['ReadableStream', 'WritableStream', 'Stream'], stream);
  const readable = options.readable ?? readsNode(stream), writable = options.writable ?? writesNode(stream);
  const [r, w] = statesOf(stream);
  let closes = closesItself(stream) && readsNode(stream) === readable && writesNode(stream) === writable;
  let wrote = writeEnded(stream, false), read = readEnded(stream, false), closed = isClosed(stream);
  const listeners = [];
  const on = (emitter, name, listener) => { listeners.push([emitter, name, listener]); emitter.on(name, listener); };
  const onFinish = () => {
    wrote = true;
    if (stream.destroyed) closes = false; // `close` may be over
    if (closes && (!stream.writable || readable)) return;
    if (!readable || read) tell();
  };
  const onEnd = () => {
    read = true;
    if (stream.destroyed) closes = false;
    if (closes && (!stream.readable || writable)) return;
    if (!writable || wrote) tell();
  };
  const failure = () => { const error = w?.errored ?? r?.errored ?? (w || r ? null : stream.errored); return error && typeof error !== 'boolean' ? error : null; };
  const onClose = () => {
    closed = true;
    const error = failure();
    if (error) return tell(error);
    if (readable && !read && readsNode(stream, true) && !readEnded(stream, false)) return tell(early());
    if (writable && !wrote && !writeEnded(stream, false)) return tell(early());
    tell();
  };
  const onOver = () => { closed = true; const error = failure(); if (error) tell(error); else tell(); };
  if (isRequest(stream)) {
    on(stream, 'complete', onFinish);
    if (!closes) on(stream, 'abort', onClose);
    if (stream.req) on(stream.req, 'finish', onFinish);
    else on(stream, 'request', () => on(stream.req, 'finish', onFinish));
  } else if (writable && !w && !isMessage(stream)) { // of an older kind
    const over = () => { if (!stream.writable) onFinish(); };
    on(stream, 'end', over);
    on(stream, 'close', over);
  }
  if (!closes && typeof stream.aborted === 'boolean') on(stream, 'aborted', onClose);
  on(stream, 'end', onEnd);
  on(stream, 'finish', onFinish);
  if (options.error !== false) on(stream, 'error', (error) => tell(error));
  on(stream, 'close', onClose);
  if (closed) tick(onClose);
  else if (w?.errorEmitted || r?.errorEmitted) { if (!closes) tick(onOver); }
  else if (!readable && (!closes || isReadable(stream)) && (wrote || isWritable(stream) === false) && (!w || w.pendingcb === undefined || w.pendingcb === 0)) tick(onOver);
  else if (!writable && (!closes || isWritable(stream)) && (read || isReadable(stream) === false)) tick(onOver);
  else if (r && stream.req && stream.aborted) tick(onOver);
  const stop = () => {
    told = true;
    if (onAbort) signal.removeEventListener('abort', onAbort);
    for (const [emitter, name, listener] of listeners) emitter.removeListener(name, listener);
  };
  if (signal) watchSignal(() => { for (const [emitter, name, listener] of listeners) emitter.removeListener(name, listener); });
  return stop;
};
const addAbortSignal = (signal, stream) => {
  if (typeof signal !== 'object' || signal === null || !('aborted' in signal)) throw check.invalidType('signal', 'AbortSignal', signal);
  if (!isNode(stream) && !isWeb(stream)) throw check.invalidType('stream', ['ReadableStream', 'WritableStream', 'Stream'], stream);
  const stop = () => { if (isNode(stream)) stream.destroy(abortError(signal)); else webState(stream).fail(abortError(signal)); };
  if (signal.aborted) stop();
  else {
    signal.addEventListener('abort', stop, { once: true });
    finished(stream, () => signal.removeEventListener('abort', stop));
  }
  return stream;
};

// Writes what an iterable gives to a stream, as fast as that takes it.
const pour = async (source, target, done, ends) => {
  let failed, wake = null;
  const go = (error) => { if (error) failed = error; if (wake) { const run = wake; wake = null; run(); } };
  const room = () => new Promise((resolve, reject) => { if (failed) reject(failed); else wake = () => (failed ? reject(failed) : resolve()); });
  target.on('drain', go);
  const stop = finished(target, { readable: false }, go);
  try {
    if (target.writableNeedDrain) await room();
    for await (const chunk of source) if (!target.write(chunk)) await room();
    if (ends) { target.end(); await room(); }
    done();
  } catch (error) { done(failed !== error ? both(failed, error) : error); } finally {
    stop();
    target.removeListener('drain', go);
  }
};
const pourWeb = async (source, target, done, ends) => {
  const writer = (isWebPair(target) ? target.writable : target).getWriter();
  try {
    for await (const chunk of source) { await writer.ready; writer.write(chunk).catch(nothing); }
    await writer.ready;
    if (ends) await writer.close();
    done();
  } catch (error) { try { await writer.abort(error); done(error); } catch (failed) { done(failed); } }
};
async function* oldChunks(value) { yield* iterate(value); }
const iterableOf = (value) => (isIterable(value) ? value : readsNode(value) ? oldChunks(value) : undefined);
const wrongAnswer = (expected, name, value) => coded('ERR_INVALID_RETURN_VALUE', `Expected ${expected} to be returned from the "${name}" function but got ${value?.constructor?.name ? `an instance of ${value.constructor.name}` : `type ${typeof value}`}.`, TypeError);

const pipeline = (...steps) => {
  const callback = steps.pop();
  check.function(callback, 'streams[stream.length - 1]');
  return pipeSteps(steps, callback);
};
const pipeSteps = (steps, callback, options) => {
  if (steps.length === 1 && Array.isArray(steps[0])) [steps] = steps;
  if (steps.length < 2) throw check.missing('streams');
  const own = new AbortController(), { signal } = own, outer = options?.signal, ends = options?.end !== false;
  check.signal(outer, 'options.signal');
  const closers = [], atSuccess = [];
  let failure, value, waiting = 0, over = false;
  const settle = (error, last) => {
    // Streams that were closed because of an error may be the first to say so.
    if (error && (!failure || failure.code === 'ERR_STREAM_PREMATURE_CLOSE' || (failure.name === 'AbortError' && !outer?.aborted && error.code !== 'ERR_STREAM_PREMATURE_CLOSE'))) failure = error;
    if (!failure && !last) return;
    for (const close of closers.splice(0)) close(failure);
    outer?.removeEventListener('abort', abort);
    own.abort();
    if (!last || over) return;
    over = true;
    const cause = failure; // what the closing of the others brings is not its cause
    if (!cause) for (const run of atSuccess) run();
    tick(() => callback(cause, value));
  };
  const done = (error) => settle(error, --waiting === 0);
  const noticed = (error) => settle(error, false);
  const abort = () => settle(abortError(outer), false);
  outer?.addEventListener('abort', abort, { once: true });
  // Closes the stream when another one fails, unless it is over by then.
  const guard = (stream, reads, writes) => {
    let ended = false;
    stream.on('close', () => { ended = true; });
    const stop = finished(stream, { readable: reads, writable: writes }, (error) => { ended = !error; });
    closers.push((error) => { if (!ended) { ended = true; end(stream, error ?? destroyedBefore('pipe')); } });
    return stop;
  };
  const join = (source, target) => {
    waiting += 2;
    let ended = false;
    target.on('close', () => { if (!ended) noticed(early()); });
    source.pipe(target, { end: false });
    if (isStandard(target)) { ended = true; done(); } else if (ends) {
      const close = () => { ended = true; target.end(); };
      if (readEnded(source)) tick(close); else source.once('end', close);
    } else done();
    finished(source, { readable: true, writable: false }, (error) => {
      const s = source._readableState;
      // It may close before its last data has been read.
      if (error?.code === 'ERR_STREAM_PREMATURE_CLOSE' && s?.ended && !s.errored && !s.errorEmitted) source.once('end', done).once('error', done);
      else done(error);
    });
    return isStandard(target) ? nothing : finished(target, { readable: false, writable: true }, done);
  };
  let current;
  steps.forEach((step, i) => {
    const reads = i < steps.length - 1, writes = i > 0, last = !reads;
    if (isNode(step)) {
      const stop = (reads || ends) && !(last && isStandard(step)) ? guard(step, reads, writes) : nothing;
      const failed = (error) => { if (error && error.name !== 'AbortError' && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') noticed(error); };
      step.on('error', failed);
      if (last && isReadable(step)) atSuccess.push(() => { step.removeListener('error', failed); stop(); });
    }
    if (!writes) {
      if (typeof step === 'function') {
        current = step({ signal });
        if (!isIterable(current)) throw wrongAnswer('Iterable, AsyncIterable or Stream', 'source', current);
      } else current = isIterable(step) || readsNode(step) || isWebPair(step) ? step : Duplex.from(step);
    } else if (typeof step === 'function') {
      const answer = step(isWebPair(current) ? current.readable : iterableOf(current), { signal }), then = reads ? undefined : answer?.then;
      if (reads) {
        if (typeof answer?.[Symbol.asyncIterator] !== 'function' && !isWebPair(answer)) throw wrongAnswer('AsyncIterable', `transform[${i - 1}]`, answer);
        current = answer;
        return;
      }
      // The last one's result goes to the caller; what a generator yields can be read.
      const rest = new PassThrough({ objectMode: true });
      waiting++;
      if (typeof then === 'function') {
        then.call(answer, (result) => {
          value = result;
          if (result !== undefined && result !== null) rest.write(result);
          if (ends) rest.end();
          tick(done);
        }, (error) => { rest.destroy(error); tick(done, error); });
      } else if (typeof answer?.[Symbol.asyncIterator] === 'function') pour(answer, rest, done, ends);
      else if (isWebPair(answer)) pour(answer.readable, rest, done, ends);
      else throw wrongAnswer('AsyncIterable or Promise', 'destination', answer);
      current = rest;
      const stop = guard(rest, false, true);
      if (last) atSuccess.push(stop);
    } else if (isNode(step)) {
      if (readsNode(current)) {
        const stop = join(current, step);
        if (last && isReadable(step)) atSuccess.push(stop);
      } else if (isWebPair(current) || isIterable(current)) { waiting++; pour(isWebPair(current) ? current.readable : current, step, done, ends); }
      else throw check.invalidType('val', ['Readable', 'Iterable', 'AsyncIterable', 'ReadableStream', 'TransformStream'], current);
      current = step;
    } else if (isWeb(step)) {
      waiting++;
      pourWeb(isWebPair(current) ? current.readable : iterableOf(current), step, done, ends);
      current = step;
    } else current = Duplex.from(step);
  });
  if (signal.aborted || outer?.aborted) tick(abort);
  return current;
};

const promises = {
  finished(stream, options) {
    let cleanup = false;
    if (options === null) options = undefined;
    if (options?.cleanup) { check.boolean(options.cleanup, 'cleanup'); ({ cleanup } = options); }
    return new Promise((resolve, reject) => { const stop = finished(stream, options, (error) => { if (cleanup) stop(); if (error) reject(error); else resolve(); }); });
  },
  pipeline(...steps) {
    return new Promise((resolve, reject) => {
      const last = steps.at(-1);
      let options;
      if (last && typeof last === 'object' && !isNode(last) && !isIterable(last) && !isWeb(last)) options = steps.pop();
      pipeSteps(steps, (error, value) => (error ? reject(error) : resolve(value)), options);
    });
  },
};
for (const [run, name] of [[finished, 'finished'], [pipeline, 'pipeline']]) Object.defineProperty(run, Symbol.for('nodejs.util.promisify.custom'), { enumerable: true, value: promises[name] });

// Two streams, each of which reads what the other writes.
const duplexPair = (options) => {
  const waiting = new Map(), make = (other) => new Duplex({
    ...options,
    read() { const go = waiting.get(this); waiting.delete(this); go?.(); },
    write(chunk, encoding, callback) { if (!chunk.length && !options?.objectMode) return void process.nextTick(callback); waiting.set(other(), callback); other().push(chunk); },
    final(callback) { other().on('end', callback); other().push(null); },
    destroy(error, callback) { if (error) tick(() => other().destroy()); callback(error); }, // which has no error of its own
  });
  const one = make(() => two), two = make(() => one);
  return [one, two];
};

for (const Type of [Stream, Readable, Writable, Duplex, Transform, PassThrough]) Object.defineProperty(Type.prototype, 'constructor', { value: Type, writable: true, configurable: true, enumerable: false });
// Those of bao:streams have their name and their number of arguments before it is loaded.
for (const [name, length] of Object.entries({ map: 2, filter: 2, flatMap: 2, drop: 1, take: 1, compose: 2, asIndexedPairs: 0, forEach: 2, toArray: 1, some: 1, find: 2, every: 1, reduce: 3 })) {
  if (name === 'asIndexedPairs') continue;
  const { [name]: method } = { [name](...args) { return more().operators[name].apply(this, args); } };
  Object.defineProperty(method, 'length', { value: length, configurable: true });
  Object.defineProperty(Readable.prototype, name, { value: method, writable: true, configurable: true, enumerable: false });
}
Object.assign(Readable, { fromWeb: (stream, options) => more().readableFromWeb(stream, options), toWeb: (stream, options) => more().readableToWeb(stream, options) });
Object.assign(Writable, { fromWeb: (stream, options) => more().writableFromWeb(stream, options), toWeb: (stream) => more().writableToWeb(stream) });
Object.assign(Duplex, { from: (source) => more().duplexFrom(source), fromWeb: (pair, options) => more().duplexFromWeb(pair, options), toWeb: (stream, options) => more().duplexToWeb(stream, options) });

module.exports = Object.assign(Stream, {
  duplexPair,
  Stream, Readable, Writable, Duplex, Transform, PassThrough, finished, pipeline, addAbortSignal, destroy: end,
  compose: (...steps) => more().compose(...steps),
  isReadable, isWritable, isDestroyed: (stream) => (isNode(stream) ? !!(stream.destroyed || stream._readableState?.destroyed || stream._writableState?.destroyed) : null),
  isErrored: (stream) => !!(stream && (isWeb(stream) && !isWebPair(stream) ? webState(stream).state === 'errored' : stream.readableErrored ?? stream.writableErrored ?? stream._readableState?.errored ?? stream._writableState?.errored ?? stream.errored)),
  isDisturbed: (stream) => !!(stream && (isWebReadable(stream) ? webState(stream).disturbed : stream.readableDidRead || stream.readableAborted)),
  getDefaultHighWaterMark: (objects) => (objects ? defaultObjects : defaultBytes),
  setDefaultHighWaterMark(objects, value) { check.integer(value, 'value', 0); if (objects) defaultObjects = value; else defaultBytes = value; },
  _uint8ArrayToBuffer: viewBuffer, _isArrayBufferView: ArrayBuffer.isView,
});
Object.defineProperty(module.exports, 'promises', { enumerable: true, configurable: true, get: () => promises });
// For bao:streams.
Object.defineProperty(module.exports, Symbol.for('bao.stream'), { value: {
  constructWith: construct, coded, abortError, early, tick, nothing, fail, end, from, pipeSteps, wrongAnswer, isWebReadable, isWebWritable, isWebPair, isWeb, isNode, readsNode, writesNode, isIterable, isReadable, isWritable, writeEnded, readEnded, closesItself,
} });
