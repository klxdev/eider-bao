// node:zlib over core/jobs.ei: gzip, zlib, raw deflate and zstd. There is no Brotli, and its
// functions are left out, so that packages which look for them do without.
const { Transform } = require('stream');
const { operation, FILE, connections, writePiece, dropConnection, PIECE, TOLD, nextId, viewOf } = globalThis.__bao_internal;
const CODEC = 100, CODER = 21;

const constants = {
  Z_NO_FLUSH: 0, Z_PARTIAL_FLUSH: 1, Z_SYNC_FLUSH: 2, Z_FULL_FLUSH: 3, Z_FINISH: 4, Z_BLOCK: 5, Z_OK: 0, Z_STREAM_END: 1, Z_NEED_DICT: 2, Z_ERRNO: -1, Z_STREAM_ERROR: -2,
  Z_DATA_ERROR: -3, Z_MEM_ERROR: -4, Z_BUF_ERROR: -5, Z_VERSION_ERROR: -6, Z_NO_COMPRESSION: 0, Z_BEST_SPEED: 1, Z_BEST_COMPRESSION: 9, Z_DEFAULT_COMPRESSION: -1, Z_FILTERED: 1,
  Z_HUFFMAN_ONLY: 2, Z_RLE: 3, Z_FIXED: 4, Z_DEFAULT_STRATEGY: 0, Z_MIN_WINDOWBITS: 8, Z_MAX_WINDOWBITS: 15, Z_DEFAULT_WINDOWBITS: 15, Z_MIN_CHUNK: 64, Z_MAX_CHUNK: Infinity,
  Z_DEFAULT_CHUNK: 16384, Z_MIN_MEMLEVEL: 1, Z_MAX_MEMLEVEL: 9, Z_DEFAULT_MEMLEVEL: 8, Z_MIN_LEVEL: -1, Z_MAX_LEVEL: 9, Z_DEFAULT_LEVEL: -1,
  ZSTD_e_continue: 0, ZSTD_e_flush: 1, ZSTD_e_end: 2, ZSTD_c_compressionLevel: 100, ZSTD_c_windowLog: 101, ZSTD_c_checksumFlag: 201, ZSTD_d_windowLogMax: 100, ZSTD_CLEVEL_DEFAULT: 3,
};
const MESSAGES = [
  [/cut short|truncat|end of|unexpected end|incomplete/i, 'Z_BUF_ERROR', 'unexpected end of file'],
  [/header|magic/i, 'Z_DATA_ERROR', 'incorrect header check'], [/checksum|crc|adler/i, 'Z_DATA_ERROR', 'incorrect data check'],
];
const translate = (error) => {
  const [, code, message] = MESSAGES.find(([pattern]) => pattern.test(error.message)) ?? [, 'Z_DATA_ERROR', error.message];
  return Object.assign(new Error(message, { cause: error }), { code, errno: constants[code] });
};
// name: [format, whether it decodes]
const KINDS = { __proto__: null,
  Gzip: ['gzip', ''], Gunzip: ['gzip', '1'], Deflate: ['zlib', ''], Inflate: ['zlib', '1'], DeflateRaw: ['raw', ''], InflateRaw: ['raw', '1'], Unzip: ['auto', '1'],
  ZstdCompress: ['zstd', ''], ZstdDecompress: ['zstd', '1'],
};
const how = (kind, options = {}) => {
  const [format, decode] = KINDS[kind];
  if (options?.dictionary) throw Object.assign(new Error('bao: zlib does not take a dictionary yet'), { code: 'ERR_METHOD_NOT_IMPLEMENTED' });
  const level = options?.level ?? -1;
  if (!Number.isInteger(level) || level < -1 || level > 9) throw Object.assign(new RangeError(`The value of "options.level" is out of range. It must be >= -1 and <= 9. Received ${level}`), { code: 'ERR_OUT_OF_RANGE' });
  return [format, decode, String(level), options?.finishFlush === constants.Z_SYNC_FLUSH ? '1' : '', ''].join('\0');
};

class Coder extends Transform {
  #id; #opened = false;
  constructor(kind, options) {
    super(options);
    this.#id = nextId();
    this.bytesWritten = 0;
    this._how = how(kind, options);
  }
  #send(piece, data, callback) {
    if (!this.#opened) {
      this.#opened = true;
      connections.set(this.#id, (told, bytes) => { if (told === TOLD.binary && !this.destroyed) this.push(Buffer.from(bytes.buffer)); });
      __bao_queue(this.#id, CODER, 0, this._how);
    }
    // Only work keeps the program going, not a stream that is never ended.
    const over = () => { if (connections.has(this.#id)) __bao_hold(this.#id, false); };
    __bao_hold(this.#id, true);
    writePiece(this.#id, piece, data).then(() => { over(); callback(); }, (error) => { over(); callback(translate(error)); });
  }
  _transform(chunk, encoding, callback) { this.bytesWritten += chunk.length; this.#send(PIECE.binary, chunk, callback); }
  _flush(callback) { this.#send(PIECE.end, undefined, callback); }
  _destroy(error, callback) { if (this.#opened && connections.has(this.#id)) dropConnection(this.#id); callback(error); }
  // Everything written so far can be read at the other end after this.
  flush(kind, callback) {
    if (typeof kind === 'function') callback = kind;
    const go = () => { if (this.destroyed || this.writableEnded) callback?.(); else this.#send(PIECE.text, undefined, () => callback?.()); };
    if (this.writableLength) this.write(Buffer.alloc(0), go);
    else go();
  }
  close(callback) { if (callback) this.once('close', callback); this.destroy(); }
  params(level, strategy, callback) { callback?.(); }
  reset() {}
}
const input = (data) => (typeof data === 'string' ? Buffer.from(data) : viewOf(data));
const checkSize = (bytes, options) => {
  if (options?.maxOutputLength !== undefined && bytes.length > options.maxOutputLength) throw Object.assign(new RangeError(`Cannot create a Buffer larger than ${options.maxOutputLength} bytes`), { code: 'ERR_BUFFER_TOO_LARGE' });
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
};
const functions = {};
for (const kind of Object.keys(KINDS)) {
  // Older packages call these without `new`.
  const Type = function (options) { return Reflect.construct(Coder, [kind, options], new.target ?? Type); };
  Object.defineProperty(Type, 'name', { value: kind });
  Type.prototype = Object.create(Coder.prototype, { constructor: { value: Type, writable: true, configurable: true } });
  const name = kind[0].toLowerCase() + kind.slice(1);
  functions[kind] = Type;
  functions[`create${kind}`] = (options) => new Type(options);
  functions[`${name}Sync`] = (data, options) => {
    let out;
    try { out = __bao_file(CODEC, how(kind, options), input(data)); } catch (error) { throw error.code ? error : translate(error); }
    return checkSize(out, options);
  };
  functions[name] = (data, options, callback) => {
    if (typeof options === 'function') [options, callback] = [undefined, options];
    operation(FILE, CODEC, how(kind, options), input(data)).then((out) => checkSize(out, options), (error) => { throw translate(error); })
      .then((out) => process.nextTick(callback, null, out), (error) => process.nextTick(callback, error));
  };
}
const table = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = (data, value = 0) => {
  let crc = ~value;
  for (const byte of input(data)) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
};
module.exports = { ...functions, crc32, constants, codes: { ...constants }, ...Object.fromEntries(Object.entries(constants).filter(([name]) => name.startsWith('Z_'))) };
