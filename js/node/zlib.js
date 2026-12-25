// node:zlib over host/codec.cpp, which has zlib, Brotli and zstd: a stream for each way to
// compress and decompress, and functions that take everything at once.
const { Transform, finished } = require('stream');
const { kMaxLength } = require('buffer');
const { operation, FILE, check } = globalThis.__bao_internal;
const STEP = 55; // host/files.cpp

const constants = Object.freeze({
  __proto__: null,
  Z_NO_FLUSH: 0, Z_PARTIAL_FLUSH: 1, Z_SYNC_FLUSH: 2, Z_FULL_FLUSH: 3, Z_FINISH: 4, Z_BLOCK: 5, Z_OK: 0, Z_STREAM_END: 1, Z_NEED_DICT: 2, Z_ERRNO: -1, Z_STREAM_ERROR: -2,
  Z_DATA_ERROR: -3, Z_MEM_ERROR: -4, Z_BUF_ERROR: -5, Z_VERSION_ERROR: -6, Z_NO_COMPRESSION: 0, Z_BEST_SPEED: 1, Z_BEST_COMPRESSION: 9, Z_DEFAULT_COMPRESSION: -1,
  Z_FILTERED: 1, Z_HUFFMAN_ONLY: 2, Z_RLE: 3, Z_FIXED: 4, Z_DEFAULT_STRATEGY: 0, ZLIB_VERNUM: 0x1400, DEFLATE: 1, INFLATE: 2, GZIP: 3, GUNZIP: 4, DEFLATERAW: 5,
  INFLATERAW: 6, UNZIP: 7, BROTLI_DECODE: 8, BROTLI_ENCODE: 9, ZSTD_DECOMPRESS: 11, ZSTD_COMPRESS: 10, Z_MIN_WINDOWBITS: 8, Z_MAX_WINDOWBITS: 15, Z_DEFAULT_WINDOWBITS: 15,
  Z_MIN_CHUNK: 64, Z_MAX_CHUNK: Infinity, Z_DEFAULT_CHUNK: 16384, Z_MIN_MEMLEVEL: 1, Z_MAX_MEMLEVEL: 9, Z_DEFAULT_MEMLEVEL: 8, Z_MIN_LEVEL: -1, Z_MAX_LEVEL: 9,
  Z_DEFAULT_LEVEL: -1, BROTLI_OPERATION_PROCESS: 0, BROTLI_OPERATION_FLUSH: 1, BROTLI_OPERATION_FINISH: 2, BROTLI_OPERATION_EMIT_METADATA: 3, BROTLI_PARAM_MODE: 0,
  BROTLI_MODE_GENERIC: 0, BROTLI_MODE_TEXT: 1, BROTLI_MODE_FONT: 2, BROTLI_DEFAULT_MODE: 0, BROTLI_PARAM_QUALITY: 1, BROTLI_MIN_QUALITY: 0, BROTLI_MAX_QUALITY: 11,
  BROTLI_DEFAULT_QUALITY: 11, BROTLI_PARAM_LGWIN: 2, BROTLI_MIN_WINDOW_BITS: 10, BROTLI_MAX_WINDOW_BITS: 24, BROTLI_LARGE_MAX_WINDOW_BITS: 30, BROTLI_DEFAULT_WINDOW: 22,
  BROTLI_PARAM_LGBLOCK: 3, BROTLI_MIN_INPUT_BLOCK_BITS: 16, BROTLI_MAX_INPUT_BLOCK_BITS: 24, BROTLI_PARAM_DISABLE_LITERAL_CONTEXT_MODELING: 4, BROTLI_PARAM_SIZE_HINT: 5,
  BROTLI_PARAM_LARGE_WINDOW: 6, BROTLI_PARAM_NPOSTFIX: 7, BROTLI_PARAM_NDIRECT: 8, BROTLI_DECODER_RESULT_ERROR: 0, BROTLI_DECODER_RESULT_SUCCESS: 1,
  BROTLI_DECODER_RESULT_NEEDS_MORE_INPUT: 2, BROTLI_DECODER_RESULT_NEEDS_MORE_OUTPUT: 3, BROTLI_DECODER_PARAM_DISABLE_RING_BUFFER_REALLOCATION: 0,
  BROTLI_DECODER_PARAM_LARGE_WINDOW: 1, BROTLI_DECODER_NO_ERROR: 0, BROTLI_DECODER_SUCCESS: 1, BROTLI_DECODER_NEEDS_MORE_INPUT: 2, BROTLI_DECODER_NEEDS_MORE_OUTPUT: 3,
  BROTLI_DECODER_ERROR_FORMAT_EXUBERANT_NIBBLE: -1, BROTLI_DECODER_ERROR_FORMAT_RESERVED: -2, BROTLI_DECODER_ERROR_FORMAT_EXUBERANT_META_NIBBLE: -3,
  BROTLI_DECODER_ERROR_FORMAT_SIMPLE_HUFFMAN_ALPHABET: -4, BROTLI_DECODER_ERROR_FORMAT_SIMPLE_HUFFMAN_SAME: -5, BROTLI_DECODER_ERROR_FORMAT_CL_SPACE: -6,
  BROTLI_DECODER_ERROR_FORMAT_HUFFMAN_SPACE: -7, BROTLI_DECODER_ERROR_FORMAT_CONTEXT_MAP_REPEAT: -8, BROTLI_DECODER_ERROR_FORMAT_BLOCK_LENGTH_1: -9,
  BROTLI_DECODER_ERROR_FORMAT_BLOCK_LENGTH_2: -10, BROTLI_DECODER_ERROR_FORMAT_TRANSFORM: -11, BROTLI_DECODER_ERROR_FORMAT_DICTIONARY: -12,
  BROTLI_DECODER_ERROR_FORMAT_WINDOW_BITS: -13, BROTLI_DECODER_ERROR_FORMAT_PADDING_1: -14, BROTLI_DECODER_ERROR_FORMAT_PADDING_2: -15,
  BROTLI_DECODER_ERROR_FORMAT_DISTANCE: -16, BROTLI_DECODER_ERROR_FORMAT_BLOCK_SWITCH: -17, BROTLI_DECODER_ERROR_COMPOUND_DICTIONARY: -18,
  BROTLI_DECODER_ERROR_DICTIONARY_NOT_SET: -19, BROTLI_DECODER_ERROR_INVALID_ARGUMENTS: -20, BROTLI_DECODER_ERROR_ALLOC_CONTEXT_MODES: -21,
  BROTLI_DECODER_ERROR_ALLOC_TREE_GROUPS: -22, BROTLI_DECODER_ERROR_ALLOC_CONTEXT_MAP: -25, BROTLI_DECODER_ERROR_ALLOC_RING_BUFFER_1: -26,
  BROTLI_DECODER_ERROR_ALLOC_RING_BUFFER_2: -27, BROTLI_DECODER_ERROR_ALLOC_BLOCK_TYPE_TREES: -30, BROTLI_DECODER_ERROR_UNREACHABLE: -31, ZSTD_e_continue: 0,
  ZSTD_e_flush: 1, ZSTD_e_end: 2, ZSTD_fast: 1, ZSTD_dfast: 2, ZSTD_greedy: 3, ZSTD_lazy: 4, ZSTD_lazy2: 5, ZSTD_btlazy2: 6, ZSTD_btopt: 7, ZSTD_btultra: 8,
  ZSTD_btultra2: 9, ZSTD_c_compressionLevel: 100, ZSTD_c_windowLog: 101, ZSTD_c_hashLog: 102, ZSTD_c_chainLog: 103, ZSTD_c_searchLog: 104, ZSTD_c_minMatch: 105,
  ZSTD_c_targetLength: 106, ZSTD_c_strategy: 107, ZSTD_c_enableLongDistanceMatching: 160, ZSTD_c_ldmHashLog: 161, ZSTD_c_ldmMinMatch: 162, ZSTD_c_ldmBucketSizeLog: 163,
  ZSTD_c_ldmHashRateLog: 164, ZSTD_c_contentSizeFlag: 200, ZSTD_c_checksumFlag: 201, ZSTD_c_dictIDFlag: 202, ZSTD_c_nbWorkers: 400, ZSTD_c_jobSize: 401,
  ZSTD_c_overlapLog: 402, ZSTD_d_windowLogMax: 100, ZSTD_CLEVEL_DEFAULT: 3, ZSTD_error_no_error: 0, ZSTD_error_GENERIC: 1, ZSTD_error_prefix_unknown: 10,
  ZSTD_error_version_unsupported: 12, ZSTD_error_frameParameter_unsupported: 14, ZSTD_error_frameParameter_windowTooLarge: 16, ZSTD_error_corruption_detected: 20,
  ZSTD_error_checksum_wrong: 22, ZSTD_error_literals_headerWrong: 24, ZSTD_error_dictionary_corrupted: 30, ZSTD_error_dictionary_wrong: 32,
  ZSTD_error_dictionaryCreation_failed: 34, ZSTD_error_parameter_unsupported: 40, ZSTD_error_parameter_combination_unsupported: 41, ZSTD_error_parameter_outOfBound: 42,
  ZSTD_error_tableLog_tooLarge: 44, ZSTD_error_maxSymbolValue_tooLarge: 46, ZSTD_error_maxSymbolValue_tooSmall: 48, ZSTD_error_stabilityCondition_notRespected: 50,
  ZSTD_error_stage_wrong: 60, ZSTD_error_init_missing: 62, ZSTD_error_memory_allocation: 64, ZSTD_error_workSpace_tooSmall: 66, ZSTD_error_dstSize_tooSmall: 70,
  ZSTD_error_srcSize_wrong: 72, ZSTD_error_dstBuffer_null: 74, ZSTD_error_noForwardProgress_destFull: 80, ZSTD_error_noForwardProgress_inputEmpty: 82,
});
const {
  Z_NO_FLUSH, Z_BLOCK, Z_PARTIAL_FLUSH, Z_SYNC_FLUSH, Z_FULL_FLUSH, Z_FINISH, Z_MIN_CHUNK, Z_DEFAULT_CHUNK, DEFLATE, INFLATE, GZIP, GUNZIP, DEFLATERAW, INFLATERAW, UNZIP,
  BROTLI_DECODE, BROTLI_ENCODE, ZSTD_COMPRESS, ZSTD_DECOMPRESS,
} = constants;
const codes = { __proto__: null };
for (const name of ['Z_OK', 'Z_STREAM_END', 'Z_NEED_DICT', 'Z_ERRNO', 'Z_STREAM_ERROR', 'Z_DATA_ERROR', 'Z_MEM_ERROR', 'Z_BUF_ERROR', 'Z_VERSION_ERROR']) { codes[name] = constants[name]; codes[constants[name]] = name; }
Object.setPrototypeOf(codes, Object.prototype);

const tooLarge = (most) => check.make(RangeError, 'ERR_BUFFER_TOO_LARGE', `Cannot create a Buffer larger than ${most} bytes`);
const trailing = () => check.make(TypeError, 'ERR_TRAILING_JUNK_AFTER_STREAM_END', 'Trailing junk found after the end of the compressed stream');
// What the host says of an error: its message, its number and its code
const problem = (text) => {
  const [message, errno, code] = text.split('\0');
  if (code === 'ERR_TRAILING_JUNK_AFTER_STREAM_END') return trailing();
  if (code === 'ERR_OUT_OF_RANGE') return check.make(RangeError, code, message);
  return Object.assign(new Error(message), { errno: Number(errno), code });
};
const isBuffer = (value) => value instanceof ArrayBuffer || value instanceof SharedArrayBuffer;

// The number, or `other` if there is none
const finite = (value, name) => {
  if (value === undefined || Number.isNaN(value)) return false;
  if (typeof value !== 'number') throw check.invalidType(name, 'number', value);
  if (!Number.isFinite(value)) throw check.outOfRange(name, 'a finite number', value);
  return true;
};
const within = (value, name, min, max, other) => {
  if (!finite(value, name)) return other;
  if (value < min || value > max) throw check.outOfRange(name, `>= ${min} and <= ${max}`, value);
  return value;
};

// A codec of the host's. It is closed with its stream, or when nobody has it any more.
const left = new FinalizationRegistry((id) => __bao_codec_close(id));
const kOwner = Symbol('owner');
class Handle {
  #id; #busy = false; #state;
  constructor(state, mode, settings, dictionary, strict, pledged) {
    if (pledged !== undefined) check.integer(pledged, 'pledgedSrcSize', 0);
    const id = __bao_codec_open(mode, settings, dictionary, strict, pledged);
    if (typeof id === 'string') throw Object.assign(new Error(mode < ZSTD_COMPRESS ? 'Initialization failed' : id.split('\0')[0]), { code: 'ERR_ZLIB_INITIALIZATION_FAILED' });
    this.#id = id;
    this.#state = state;
    left.register(this, id, this);
  }
  close() { left.unregister(this); __bao_codec_close(this.#id); }
  #failed(text) {
    const error = problem(text);
    if (error.code === 'ERR_OUT_OF_RANGE') throw error;
    this.onerror(error.message, error.errno, error.code);
  }
  writeSync(flush, input, from, length, output, at, room) {
    const text = __bao_codec_write(this.#id, flush, input, from, length, output, at, room, this.#state);
    if (text) this.#failed(text);
  }
  // A step on another thread, and then `done`. Without `input` it goes on with what was left.
  write(flush, input, output, at, room, done) {
    this.#busy = true;
    __bao_codec_stage(this.#id, flush, input, room);
    const after = () => {
      this.#busy = false;
      const text = __bao_codec_take(this.#id, output, at, this.#state);
      if (text) this.#failed(text); else done();
    };
    operation(FILE, STEP, String(this.#id), '').then(() => process.nextTick(after));
  }
  reset() {
    if (this.#busy) throw new Error('Cannot reset zlib stream while a write is in progress');
    const text = __bao_codec_reset(this.#id);
    if (text) this.#failed(text);
  }
  params(level, strategy) { const text = __bao_codec_tune(this.#id, level, strategy); if (text) this.#failed(text); }
}

const kError = Symbol('error'), kWhole = Symbol('whole');
const failed = function (message, errno, code) {
  const stream = this[kOwner], error = code === 'ERR_TRAILING_JUNK_AFTER_STREAM_END' ? trailing() : Object.assign(new Error(message), { errno, code });
  stream.destroy(error);
  stream[kError] = error;
};
// The kinds of flush that each library has: the least, the most, what a chunk gets, what the last one gets, and `flush()`
const ZLIB = [Z_NO_FLUSH, Z_BLOCK, Z_NO_FLUSH, Z_FINISH, Z_FULL_FLUSH];
const BROTLI = [constants.BROTLI_OPERATION_PROCESS, constants.BROTLI_OPERATION_EMIT_METADATA, constants.BROTLI_OPERATION_PROCESS, constants.BROTLI_OPERATION_FINISH, constants.BROTLI_OPERATION_FLUSH];
const ZSTD = [constants.ZSTD_e_continue, constants.ZSTD_e_end, constants.ZSTD_e_continue, constants.ZSTD_e_end, constants.ZSTD_e_flush];
const familyOf = (mode) => (mode >= ZSTD_COMPRESS ? ZSTD : mode >= BROTLI_DECODE ? BROTLI : ZLIB);

function ZlibBase(options, mode, open) {
  const family = familyOf(mode);
  let [least, most, flush, finishFlush] = family, chunkSize = Z_DEFAULT_CHUNK, maxOutputLength = kMaxLength;
  if (options) {
    if (finite(options.chunkSize, 'options.chunkSize')) {
      chunkSize = options.chunkSize;
      if (chunkSize < Z_MIN_CHUNK) throw check.outOfRange('options.chunkSize', `>= ${Z_MIN_CHUNK}`, chunkSize);
    }
    flush = within(options.flush, 'options.flush', least, most, flush);
    finishFlush = within(options.finishFlush, 'options.finishFlush', least, most, finishFlush);
    maxOutputLength = within(options.maxOutputLength, 'options.maxOutputLength', 1, kMaxLength, kMaxLength);
    if (options.rejectGarbageAfterEnd !== undefined) check.boolean(options.rejectGarbageAfterEnd, 'options.rejectGarbageAfterEnd');
    // It reads and writes bytes, whatever the options say.
    if (options.encoding || options.objectMode || options.writableObjectMode || options.decodeStrings === false) options = { ...options, encoding: null, objectMode: false, writableObjectMode: false, decodeStrings: true };
  }
  const state = new Uint32Array(2), handle = open(state);
  Transform.call(this, { autoDestroy: true, ...options });
  this[kError] = null;
  this.bytesWritten = 0;
  this._writeState = state;
  this._handle = handle;
  handle[kOwner] = this;
  handle.onerror = failed;
  this._outBuffer = Buffer.allocUnsafe(chunkSize);
  this._outOffset = 0;
  this._chunkSize = chunkSize;
  this._defaultFlushFlag = flush;
  this._finishFlushFlag = finishFlush;
  this._defaultFullFlushFlag = family[4];
  this._info = options?.info;
  this._maxOutputLength = maxOutputLength;
  this._rejectGarbageAfterEnd = options?.rejectGarbageAfterEnd === true;
  this._mode = mode;
}
const inherit = (Class, Parent) => { Object.setPrototypeOf(Class.prototype, Parent.prototype); Object.setPrototypeOf(Class, Parent); };
inherit(ZlibBase, Transform);

// A chunk of no bytes that asks for a flush, so that this keeps its place among what is written
const kFlush = Symbol('flush'), ORDER = [Z_NO_FLUSH, Z_BLOCK, Z_PARTIAL_FLUSH, Z_SYNC_FLUSH, Z_FULL_FLUSH, Z_FINISH];
const flushes = ORDER.map((_, kind) => Object.assign(Buffer.from(new ArrayBuffer(0)), { [kFlush]: kind }));
const stronger = (a, b) => (ORDER.indexOf(a) > ORDER.indexOf(b) ? a : b);
const close = (stream) => { stream._handle?.close(); stream._handle = null; };

const members = {
  get _closed() { return !this._handle; },
  reset() {
    if (!this._handle) require('assert')(false, 'zlib binding closed');
    return this._handle.reset();
  },
  _flush(callback) { this._transform(Buffer.alloc(0), '', callback); },
  _final(callback) { callback(); },
  flush(kind, callback) {
    if (typeof kind === 'function' || (kind === undefined && !callback)) [kind, callback] = [this._defaultFullFlushFlag, kind];
    const [least, most] = familyOf(this._mode);
    kind = within(kind, 'kind', least, most, this._defaultFullFlushFlag);
    if (this.writableFinished) { if (callback) process.nextTick(callback); } else if (this.writableEnded) { if (callback) this.once('end', callback); } else this.write(flushes[kind], '', callback);
  },
  close(callback) { if (callback) finished(this, callback); this.destroy(); },
  _destroy(error, callback) { close(this); callback(error); },
  _transform(chunk, encoding, callback) {
    let flush = typeof chunk[kFlush] === 'number' ? chunk[kFlush] : this._defaultFlushFlag;
    if (this.writableEnded && this.writableLength === chunk.byteLength) flush = stronger(flush, this._finishFlushFlag); // the last one
    work(this, chunk, flush, callback);
  },
  // Not documented, but packages use it
  _processChunk(chunk, flush, callback) { return typeof callback === 'function' ? work(this, chunk, flush, callback) : workNow(this, chunk, flush); },
};
for (const [name, property] of Object.entries(Object.getOwnPropertyDescriptors(members))) Object.defineProperty(ZlibBase.prototype, name, property);

// Everything now, and then the stream is over.
function workNow(stream, chunk, flush) {
  const state = stream._writeState, size = stream._chunkSize, parts = [];
  let error, from = 0, total = 0;
  stream.on('error', (why) => { error = why; });
  for (;;) {
    const at = stream._outOffset, room = size - at;
    stream._handle.writeSync(flush, chunk, from, chunk.byteLength - from, stream._outBuffer, at, room);
    if (error ?? stream[kError]) throw error ?? stream[kError];
    const made = room - state[0];
    if (made) {
      parts.push(stream._outBuffer.subarray(at, at + made));
      total += made;
      stream._outOffset += made;
      if (total > stream._maxOutputLength) { close(stream); throw tooLarge(stream._maxOutputLength); }
    }
    from = chunk.byteLength - state[1];
    if (stream._outOffset >= size) { stream._outOffset = 0; stream._outBuffer = Buffer.allocUnsafe(size); }
    if (state[0]) break;
  }
  stream.bytesWritten = from;
  close(stream);
  if (state[1] && stream._rejectGarbageAfterEnd) throw trailing();
  return parts.length === 1 ? parts[0] : Buffer.concat(parts, total);
}

// A chunk, in as many steps on another thread as its output needs
function work(stream, chunk, flush, callback) {
  const handle = stream._handle, state = stream._writeState;
  if (!handle) return process.nextTick(callback);
  let before = chunk.byteLength;
  const step = (input) => {
    const output = stream._outBuffer, at = stream._outOffset, room = stream._chunkSize - at;
    handle.write(flush, input, output, at, room, () => {
      if (stream.destroyed) return callback();
      const made = room - state[0];
      let full = false;
      stream.bytesWritten += before - state[1];
      before = state[1];
      if (made) {
        const part = output.subarray(at, at + made);
        stream._outOffset += made;
        if (stream[kWhole]) keep(stream, part); else full = !stream.push(part);
      }
      if (stream.destroyed) return callback();
      if (!state[0] || stream._outOffset >= stream._chunkSize) {
        // Nobody sees the pieces of a whole result, so they can grow with it.
        if (!state[0] && stream[kWhole]) stream._chunkSize = Math.max(stream._chunkSize, Math.min(stream._chunkSize * 2, 1048576, stream._maxOutputLength - stream.nread + 1));
        stream._outOffset = 0;
        stream._outBuffer = Buffer.allocUnsafe(stream._chunkSize);
      }
      if (!state[0]) {
        if (!full) return step();
        const read = stream._read; // goes on when somebody reads
        stream._read = function (n) { stream._read = read; step(); this._read(n); };
        return;
      }
      if (state[1] && stream._rejectGarbageAfterEnd) return stream.destroy(trailing());
      // There is input left after the end of the compressed data.
      if (state[1] && !stream[kWhole]) stream.push(null);
      callback();
    });
  };
  step(chunk);
}

// The whole result, for a callback
const keep = (stream, part) => {
  stream.buffers.push(part);
  stream.nread += part.length;
  if (stream.nread > stream._maxOutputLength) {
    stream.close();
    stream.removeAllListeners('end');
    stream.cb(tooLarge(stream._maxOutputLength));
  }
};
const whole = (stream) => {
  const buffer = stream.buffers.length === 1 ? stream.buffers[0] : Buffer.concat(stream.buffers, stream.nread);
  stream.close();
  stream.cb(null, stream._info ? { buffer, engine: stream } : buffer);
};
const collect = (stream, data, callback, once) => {
  check.function(callback, 'callback');
  if (ArrayBuffer.isView(data) && !(data instanceof Uint8Array)) data = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  else if (isBuffer(data)) data = Buffer.from(data);
  Object.assign(stream, { buffers: [], nread: 0, cb: callback });
  stream.on('error', function (error) { this.removeAllListeners('end'); this.cb(error); });
  if (once && !stream._info && stream._defaultFlushFlag === familyOf(stream._mode)[0] && (typeof data === 'string' || data instanceof Uint8Array)) {
    stream[kWhole] = true;
    if (typeof data === 'string') data = Buffer.from(data, stream._writableState.defaultEncoding);
    work(stream, data, stream._finishFlushFlag, () => { if (!stream.destroyed) whole(stream); });
    return;
  }
  stream.on('data', function (part) { keep(this, part); });
  stream.on('end', function () { whole(this); });
  stream.end(data);
};
const input = (data) => {
  if (typeof data === 'string' || isBuffer(data)) return Buffer.from(data);
  if (!ArrayBuffer.isView(data)) throw check.invalidType('buffer', ['string', 'Buffer', 'TypedArray', 'DataView', 'ArrayBuffer'], data);
  return data;
};
// Without options no stream is needed, which would take longer than a small result.
let spare;
const simple = (mode, data) => {
  data = input(data);
  const state = new Uint32Array(2), handle = new Handle(state, mode, settingsFor(mode)), parts = [];
  handle.onerror = (message, errno, code) => { throw Object.assign(new Error(message), { errno, code }); };
  const first = spare ?? Buffer.allocUnsafeSlow(Z_DEFAULT_CHUNK);
  spare = undefined;
  try {
    for (let from = 0, total = 0, output = first; ; output = Buffer.allocUnsafe(Math.min(1048576, Math.max(Z_DEFAULT_CHUNK, total)))) {
      handle.writeSync(familyOf(mode)[3], data, from, data.byteLength - from, output, 0, output.length);
      const part = output.subarray(0, output.length - state[0]);
      total += part.length;
      if (total > kMaxLength) throw tooLarge(kMaxLength);
      if (state[0] && !parts.length) return Buffer.from(part);
      parts.push(part);
      if (state[0]) return Buffer.concat(parts, total);
      from = data.byteLength - state[1];
    }
  } finally { handle.close(); spare = first; }
};

const dictionaryOf = (options) => {
  const dictionary = options?.dictionary;
  if (dictionary === undefined || ArrayBuffer.isView(dictionary)) return dictionary;
  if (isBuffer(dictionary)) return Buffer.from(dictionary);
  throw check.invalidType('options.dictionary', ['Buffer', 'TypedArray', 'DataView', 'ArrayBuffer'], dictionary);
};
const most = (prefix) => Math.max(...Object.entries(constants).map(([name, value]) => (name.startsWith(prefix) ? value : 0)));
const MOST = { [BROTLI_DECODE]: most('BROTLI_PARAM_'), [BROTLI_ENCODE]: most('BROTLI_PARAM_'), [ZSTD_COMPRESS]: most('ZSTD_c_'), [ZSTD_DECOMPRESS]: most('ZSTD_d_') };
const settingsFor = (mode) => (mode < BROTLI_DECODE ? new Int32Array([constants.Z_DEFAULT_WINDOWBITS, constants.Z_DEFAULT_COMPRESSION, constants.Z_DEFAULT_MEMLEVEL, constants.Z_DEFAULT_STRATEGY]) : new Int32Array(MOST[mode] + 1).fill(-1));
const parametersOf = (options, mode) => {
  const settings = settingsFor(mode), brotli = mode < ZSTD_COMPRESS;
  for (const [name, value] of Object.entries(options?.params ?? {})) {
    const key = +name;
    if (!(key >= 0 && key <= MOST[mode]) || (settings[key] | 0) !== -1) throw check.make(RangeError, brotli ? 'ERR_BROTLI_INVALID_PARAM' : 'ERR_ZSTD_INVALID_PARAM', `${name} is not a valid ${brotli ? 'Brotli' : 'zstd'} parameter`);
    if (typeof value !== 'number' && typeof value !== 'boolean') throw check.invalidType('options.params[key]', 'number', value);
    settings[key] = value;
  }
  return settings;
};

function Zlib(options, mode) {
  const settings = settingsFor(mode);
  let dictionary;
  if (options) {
    if ((options.windowBits == null || options.windowBits === 0) && (mode === INFLATE || mode === GUNZIP || mode === UNZIP)) settings[0] = 0; // as the data says
    // zlib makes no gzip with the smallest window.
    else settings[0] = within(options.windowBits, 'options.windowBits', constants.Z_MIN_WINDOWBITS + (mode === GZIP ? 1 : 0), constants.Z_MAX_WINDOWBITS, constants.Z_DEFAULT_WINDOWBITS);
    settings[1] = within(options.level, 'options.level', constants.Z_MIN_LEVEL, constants.Z_MAX_LEVEL, constants.Z_DEFAULT_COMPRESSION);
    settings[2] = within(options.memLevel, 'options.memLevel', constants.Z_MIN_MEMLEVEL, constants.Z_MAX_MEMLEVEL, constants.Z_DEFAULT_MEMLEVEL);
    settings[3] = within(options.strategy, 'options.strategy', constants.Z_DEFAULT_STRATEGY, constants.Z_FIXED, constants.Z_DEFAULT_STRATEGY);
    dictionary = dictionaryOf(options);
  }
  ZlibBase.call(this, options, mode, (state) => new Handle(state, mode, settings, dictionary, options?.rejectGarbageAfterEnd === true));
  this._level = settings[1];
  this._strategy = settings[3];
}
inherit(Zlib, ZlibBase);
// Another level or strategy, once what is written has been compressed with the old one
Zlib.prototype.params = function params(level, strategy, callback) {
  within(level, 'level', constants.Z_MIN_LEVEL, constants.Z_MAX_LEVEL);
  within(strategy, 'strategy', constants.Z_DEFAULT_STRATEGY, constants.Z_FIXED);
  if (this._level === level && this._strategy === strategy) return process.nextTick(callback);
  this.flush(Z_SYNC_FLUSH, (error) => {
    if (error || this.destroyed || !this._handle) return callback?.(error);
    this._handle.params(level, strategy);
    this._level = level;
    this._strategy = strategy;
    callback?.();
  });
};
function Brotli(options, mode) {
  const settings = parametersOf(options, mode), dictionary = dictionaryOf(options);
  ZlibBase.call(this, options, mode, (state) => new Handle(state, mode, settings, dictionary));
}
inherit(Brotli, Zlib);
class Zstd extends ZlibBase {
  constructor(options, mode) {
    const settings = parametersOf(options, mode), dictionary = dictionaryOf(options);
    super(options, mode, (state) => new Handle(state, mode, settings, dictionary, options?.rejectGarbageAfterEnd === true, options?.pledgedSrcSize));
  }
}

const bare = (Class, options) => {
  if (!bare[Class.name]) process.emitWarning(`Instantiating ${Class.name} without the 'new' keyword has been deprecated.`, 'DeprecationWarning', 'DEP0184');
  bare[Class.name] = true;
  return new Class(options);
};
function Deflate(options) { if (!(this instanceof Deflate)) return bare(Deflate, options); Zlib.call(this, options, DEFLATE); }
function Inflate(options) { if (!(this instanceof Inflate)) return bare(Inflate, options); Zlib.call(this, options, INFLATE); }
function Gzip(options) { if (!(this instanceof Gzip)) return bare(Gzip, options); Zlib.call(this, options, GZIP); }
function Gunzip(options) { if (!(this instanceof Gunzip)) return bare(Gunzip, options); Zlib.call(this, options, GUNZIP); }
function DeflateRaw(options) {
  if (options && options.windowBits === 8) options.windowBits = 9; // which zlib does not do without a header
  if (!(this instanceof DeflateRaw)) return bare(DeflateRaw, options);
  Zlib.call(this, options, DEFLATERAW);
}
function InflateRaw(options) { if (!(this instanceof InflateRaw)) return bare(InflateRaw, options); Zlib.call(this, options, INFLATERAW); }
function Unzip(options) { if (!(this instanceof Unzip)) return bare(Unzip, options); Zlib.call(this, options, UNZIP); }
for (const Class of [Deflate, Inflate, Gzip, Gunzip, DeflateRaw, InflateRaw, Unzip]) inherit(Class, Zlib);
function BrotliCompress(options) { if (!(this instanceof BrotliCompress)) return bare(BrotliCompress, options); Brotli.call(this, options, BROTLI_ENCODE); }
function BrotliDecompress(options) { if (!(this instanceof BrotliDecompress)) return bare(BrotliDecompress, options); Brotli.call(this, options, BROTLI_DECODE); }
for (const Class of [BrotliCompress, BrotliDecompress]) inherit(Class, Brotli);
class ZstdCompress extends Zstd { constructor(options) { super(options, ZSTD_COMPRESS); } }
class ZstdDecompress extends Zstd { constructor(options) { super(options, ZSTD_DECOMPRESS); } }

// zstd makes smaller tables when it knows how much there will be.
const pledged = (data, options) => {
  if (options?.pledgedSrcSize !== undefined) return options;
  let size;
  if (typeof data === 'string') {
    if (options?.defaultEncoding != null && !['utf8', 'utf-8'].includes(options.defaultEncoding)) return options;
    size = Buffer.byteLength(data);
  } else if (ArrayBuffer.isView(data) || isBuffer(data)) size = data.byteLength;
  else return options;
  return { __proto__: null, ...options, pledgedSrcSize: size };
};
const named = (name, run) => Object.defineProperty(run, 'name', { value: name });
const classes = { Deflate, Inflate, Gzip, Gunzip, DeflateRaw, InflateRaw, Unzip, BrotliCompress, BrotliDecompress, ZstdCompress, ZstdDecompress };
const MODES = { __proto__: null, Deflate: DEFLATE, Inflate: INFLATE, Gzip: GZIP, Gunzip: GUNZIP, DeflateRaw: DEFLATERAW, InflateRaw: INFLATERAW, Unzip: UNZIP, BrotliCompress: BROTLI_ENCODE, BrotliDecompress: BROTLI_DECODE, ZstdCompress: ZSTD_COMPRESS, ZstdDecompress: ZSTD_DECOMPRESS };
const functions = {}, makers = {};
for (const [name, Class] of Object.entries(classes)) {
  const short = name[0].toLowerCase() + name.slice(1), zstd = Class === ZstdCompress;
  functions[short] = named('asyncBufferWrapper', (data, options, callback) => {
    if (typeof options === 'function') [options, callback] = [{}, options];
    return collect(new Class(zstd ? pledged(data, options) : options), data, callback, !zstd);
  });
  functions[`${short}Sync`] = named('syncBufferWrapper', (data, options) => {
    if (options === undefined) return simple(MODES[name], data);
    const stream = new Class(options), buffer = workNow(stream, input(data), stream._finishFlushFlag);
    return stream._info ? { buffer, engine: stream } : buffer;
  });
  makers[`create${name}`] = { value: named(`create${name}`, (options) => new Class(options)), enumerable: true, configurable: true };
}

const checksum = (castagnoli) => (data, value = 0) => {
  if (typeof data !== 'string' && !ArrayBuffer.isView(data)) throw check.invalidType('data', ['Buffer', 'TypedArray', 'DataView', 'string'], data);
  check.uint32(value, 'value');
  return __bao_crc(typeof data === 'string' ? Buffer.from(data) : data, value, castagnoli);
};
module.exports = { crc32: named('crc32', checksum(false)), crc32c: named('crc32c', checksum(true)), ...classes, ...functions };
Object.defineProperties(module.exports, {
  ...makers,
  constants: { value: constants, enumerable: true },
  codes: { value: Object.freeze(codes), enumerable: true },
});
// Old names of the constants
for (const [name, value] of Object.entries(constants)) if (!name.startsWith('BROTLI')) Object.defineProperty(module.exports, name, { value });
