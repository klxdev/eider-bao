// Text and bytes: TextEncoder, TextDecoder, atob, btoa, Buffer, crypto's random numbers, structuredClone.
class TextEncoder {
  get encoding() { return 'utf-8'; }
  encode(text = '') { return __bao_encode(String(text)); }
  encodeInto(text, into) {
    let read = 0, written = 0;
    for (const c of String(text)) {
      const bytes = __bao_encode(c);
      if (written + bytes.length > into.length) break;
      into.set(bytes, written);
      written += bytes.length;
      read += c.length;
    }
    return { read, written };
  }
}

// The engine has SharedArrayBuffer only when it is turned on.
const isArrayBuffer = (value) => value instanceof ArrayBuffer || Object.prototype.toString.call(value) === '[object SharedArrayBuffer]';
const viewOf = (data) => {
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (isArrayBuffer(data)) return new Uint8Array(data);
  throw new TypeError('expected an ArrayBuffer or a view of one');
};
const concat = (parts) => {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
};
const latin1 = (bytes) => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return out;
};
const WINDOWS_1252 = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ';
const ENCODINGS = {
  'utf-8': 'utf-8', utf8: 'utf-8', 'unicode-1-1-utf-8': 'utf-8', 'utf-16le': 'utf-16le', 'utf-16': 'utf-16le', 'ucs-2': 'utf-16le',
  latin1: 'windows-1252', 'iso-8859-1': 'windows-1252', ascii: 'windows-1252', 'us-ascii': 'windows-1252', 'windows-1252': 'windows-1252',
};
// How many bytes at the end begin a UTF-8 sequence that is not complete.
const unfinished = (bytes) => {
  for (let back = 1; back <= Math.min(3, bytes.length); back++) {
    const byte = bytes[bytes.length - back];
    if (byte < 0x80) return 0;
    if (byte >= 0xc0) return back < (byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : 2) ? back : 0;
  }
  return 0;
};
class TextDecoder {
  #encoding; #fatal; #ignoreBOM; #left = new Uint8Array(0); #started = false;
  constructor(label = 'utf-8', { fatal = false, ignoreBOM = false } = {}) {
    this.#encoding = ENCODINGS[String(label).trim().toLowerCase()];
    if (!this.#encoding) throw new RangeError(`TextDecoder: the encoding ${label} is not supported`);
    this.#fatal = !!fatal;
    this.#ignoreBOM = !!ignoreBOM;
  }
  get encoding() { return this.#encoding; }
  get fatal() { return this.#fatal; }
  get ignoreBOM() { return this.#ignoreBOM; }
  decode(data = new Uint8Array(0), { stream = false } = {}) {
    let bytes = viewOf(data), text;
    if (this.#left.length) bytes = concat([this.#left, bytes]);
    this.#left = new Uint8Array(0);
    const keep = !stream ? 0 : this.#encoding === 'utf-8' ? unfinished(bytes) : this.#encoding === 'utf-16le' ? bytes.length % 2 : 0;
    if (keep) {
      this.#left = bytes.slice(-keep);
      bytes = bytes.subarray(0, -keep);
    }
    if (this.#encoding === 'utf-8') {
      text = __bao_decode(bytes, this.#fatal);
      if (text === null) throw Object.assign(new TypeError('The encoded data was not valid'), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' });
    } else if (this.#encoding === 'utf-16le') {
      const units = [];
      for (let i = 0; i + 1 < bytes.length; i += 2) units.push(bytes[i] | (bytes[i + 1] << 8));
      text = units.map((unit) => String.fromCharCode(unit)).join('').toWellFormed() + (bytes.length % 2 ? '\ufffd' : '');
    } else {
      text = latin1(bytes).replace(/[\x80-\x9f]/g, (c) => WINDOWS_1252[c.charCodeAt(0) - 0x80]);
    }
    if (!this.#started && text) {
      if (!this.#ignoreBOM && text[0] === '\ufeff') text = text.slice(1);
      this.#started = true;
    }
    if (!stream) this.#started = false;
    return text;
  }
}

const btoa = (text) => {
  text = String(text);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit > 255) throw new DOMException('btoa: the text has characters outside Latin-1', 'InvalidCharacterError');
    bytes[i] = unit;
  }
  return bytes.toBase64();
};
const atob = (text) => {
  try { return latin1(Uint8Array.fromBase64(String(text))); } catch {
    throw new DOMException('atob: the text is not valid base64', 'InvalidCharacterError');
  }
};

// The part of Node's Buffer that programs use most. It is a Uint8Array, as in Node.
const fromText = (text, encoding = 'utf8') => {
  switch (String(encoding).toLowerCase()) {
    case 'utf8': case 'utf-8': return __bao_encode(text);
    case 'hex': return Uint8Array.fromHex(/^(?:[0-9a-f]{2})*/i.exec(text)[0]);
    case 'base64': case 'base64url': {
      const clean = text.replaceAll('-', '+').replaceAll('_', '/').replace(/[^A-Za-z0-9+/]/g, '');
      return Uint8Array.fromBase64(clean.length % 4 === 1 ? clean.slice(0, -1) : clean);
    }
    case 'latin1': case 'binary': case 'ascii': return Uint8Array.from(text, (c) => c.charCodeAt(0));
    case 'utf16le': case 'ucs2': case 'utf-16le': case 'ucs-2': {
      const out = new Uint8Array(text.length * 2);
      for (let i = 0; i < text.length; i++) { out[2 * i] = text.charCodeAt(i); out[2 * i + 1] = text.charCodeAt(i) >> 8; }
      return out;
    }
    default: throw Object.assign(new TypeError(`Unknown encoding: ${encoding}`), { code: 'ERR_UNKNOWN_ENCODING' });
  }
};
const toText = (bytes, encoding = 'utf8') => {
  switch (String(encoding).toLowerCase()) {
    case 'utf8': case 'utf-8': return __bao_decode(bytes, false);
    case 'hex': return bytes.toHex();
    case 'base64': return bytes.toBase64();
    case 'base64url': return bytes.toBase64({ alphabet: 'base64url', omitPadding: true });
    case 'latin1': case 'binary': return latin1(bytes);
    case 'ascii': return latin1(bytes.map((byte) => byte & 127));
    case 'utf16le': case 'ucs2': case 'utf-16le': case 'ucs-2': return new TextDecoder('utf-16le', { ignoreBOM: true }).decode(bytes);
    default: throw Object.assign(new TypeError(`Unknown encoding: ${encoding}`), { code: 'ERR_UNKNOWN_ENCODING' });
  }
};
const asBuffer = (bytes) => Object.setPrototypeOf(bytes, Buffer.prototype);
// Buffers are made by changing the prototype, so the class cannot have private members.
// Old packages call Buffer without `new`, which a class does not allow, so it is a function that
// has the class's members.
class BufferClass extends Uint8Array {
  constructor(value, encoding, length) {
    if (typeof value === 'string') super(fromText(value, encoding));
    else super(value, encoding, length);
  }
  static from(value, encoding, length) {
    if (typeof value === 'string') return asBuffer(fromText(value, encoding ?? undefined));
    if (isArrayBuffer(value)) return asBuffer(new Uint8Array(value, encoding, length));
    if (value?.type === 'Buffer' && Array.isArray(value.data)) value = value.data;
    if (!isObject(value)) throw new TypeError('Buffer.from: expected a string, an array or a buffer');
    return asBuffer(Uint8Array.from(value));
  }
  static alloc(size, fill, encoding) { const out = asBuffer(new Uint8Array(size)); return fill === undefined ? out : out.fill(fill, 0, size, encoding); }
  static allocUnsafe(size) { return Buffer.alloc(size); }
  static isBuffer(value) { return value instanceof Buffer; }
  static isEncoding(name) { try { fromText('', name); return true; } catch { return false; } }
  static byteLength(value, encoding) { return typeof value === 'string' ? fromText(value, encoding).length : value.byteLength; }
  static concat(list, length) {
    const all = concat(list);
    if (length === undefined || length === all.length) return asBuffer(all);
    const out = Buffer.alloc(length);
    out.set(all.subarray(0, length));
    return out;
  }
  static compare(a, b) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
    return Math.sign(a.length - b.length);
  }
  toString(encoding, start = 0, end = this.length) { return toText(this.subarray(start, end), encoding); }
  toJSON() { return { type: 'Buffer', data: Array.from(this) }; }
  equals(other) { return Buffer.compare(this, other) === 0; }
  compare(other) { return Buffer.compare(this, other); }
  slice(start, end) { return this.subarray(start, end); }
  subarray(start, end) { return asBuffer(super.subarray(start, end)); }
  copy(target, at = 0, start = 0, end = this.length) {
    const part = this.subarray(start, Math.min(end, start + target.length - at));
    target.set(part, at);
    return part.length;
  }
  write(text, at = 0, encoding = 'utf8') { return Buffer.from(fromText(text, encoding)).copy(this, at); }
  fill(value, start = 0, end = this.length, encoding = 'utf8') {
    if (typeof value === 'number') return super.fill(value, start, end);
    const bytes = typeof value === 'string' ? fromText(value, encoding) : value;
    for (let i = start; i < end; i++) this[i] = bytes.length ? bytes[(i - start) % bytes.length] : 0;
    return this;
  }
  indexOf(value, from = 0) {
    const wanted = typeof value === 'number' ? Uint8Array.of(value) : typeof value === 'string' ? __bao_encode(value) : value;
    for (let i = Math.max(0, from); i + wanted.length <= this.length; i++) {
      if (wanted.every((byte, j) => this[i + j] === byte)) return i;
    }
    return -1;
  }
  includes(value, from) { return this.indexOf(value, from) >= 0; }
  swap16() { for (let i = 0; i + 1 < this.length; i += 2) [this[i], this[i + 1]] = [this[i + 1], this[i]]; return this; }
}
function Buffer(value, encoding, length) { return Reflect.construct(BufferClass, [value, encoding, length], new.target ?? Buffer); }
{
  const { prototype, length, name, ...members } = Object.getOwnPropertyDescriptors(BufferClass);
  for (const member of Object.values(members)) member.enumerable = true; // packages copy them
  Object.defineProperties(Buffer, members);
  Object.setPrototypeOf(Buffer, Uint8Array);
  Object.defineProperty(Buffer, 'prototype', { value: BufferClass.prototype, writable: false });
  Object.defineProperty(Buffer.prototype, 'constructor', { value: Buffer, writable: true, configurable: true });
}
Buffer.poolSize = 8192;
Buffer.allocUnsafeSlow = (size) => Buffer.alloc(size);
// readUInt32BE and its relatives.
// The names of Node's native methods, which some packages call.
for (const name of ['latin1', 'utf8', 'ascii', 'hex', 'base64', 'base64url', 'ucs2']) {
  Object.defineProperties(BufferClass.prototype, {
    [`${name}Slice`]: { value(start, end) { return this.toString(name, start, end); }, writable: true, configurable: true },
    [`${name}Write`]: { value(text, at, length) { return this.write(text, at ?? 0, length ?? this.length - (at ?? 0), name); }, writable: true, configurable: true },
  });
}
for (const [name, get, size] of [['Int8', 'Int8', 1], ['UInt8', 'Uint8', 1], ['Int16', 'Int16', 2], ['UInt16', 'Uint16', 2], ['Int32', 'Int32', 4], ['UInt32', 'Uint32', 4],
  ['Float', 'Float32', 4], ['Double', 'Float64', 8], ['BigInt64', 'BigInt64', 8], ['BigUInt64', 'BigUint64', 8]]) {
  for (const end of size === 1 ? [''] : ['LE', 'BE']) {
    const check = (bytes, at) => {
      if (!(at >= 0 && at + size <= bytes.length)) throw Object.assign(new RangeError(`The value of "offset" is out of range. Received ${at}`), { code: 'ERR_OUT_OF_RANGE' });
      return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    };
    const methods = {
      [`read${name}${end}`](at = 0) { return check(this, at)[`get${get}`](at, end === 'LE'); },
      [`write${name}${end}`](value, at = 0) { check(this, at)[`set${get}`](at, value, end === 'LE'); return at + size; },
    };
    for (const [method, run] of Object.entries(methods)) {
      for (const alias of [method, method.replace('UInt', 'Uint')]) Object.defineProperty(Buffer.prototype, alias, { value: run, writable: true, configurable: true });
    }
  }
}
Object.assign(Buffer.prototype, {
  readUIntBE(at, size) { return this.subarray(at, at + size).reduce((n, byte) => n * 256 + byte, 0); },
  readUIntLE(at, size) { return this.subarray(at, at + size).reduceRight((n, byte) => n * 256 + byte, 0); },
  writeUIntBE(value, at, size) { for (let i = size - 1; i >= 0; i--) { this[at + i] = value % 256; value = Math.floor(value / 256); } return at + size; },
  writeUIntLE(value, at, size) { for (let i = 0; i < size; i++) { this[at + i] = value % 256; value = Math.floor(value / 256); } return at + size; },
});

const getRandomValues = (view) => {
    if (!ArrayBuffer.isView(view) || view instanceof DataView || view instanceof Float32Array || view instanceof Float64Array) {
      throw new DOMException('getRandomValues: expected an array of integers', 'TypeMismatchError');
    }
    if (view.byteLength > 65536) throw new DOMException('getRandomValues: more than 65536 bytes', 'QuotaExceededError');
    return __bao_random(view);
};
const randomUUID = () => {
    const bytes = __bao_random(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    return bytes.toHex().replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
};

const structuredClone = (value, options) => {
  const seen = new Map();
  // What is transferred is not copied: a buffer moves, and a port stays what it is.
  const transfer = [...(options?.transfer ?? [])];
  if (new Set(transfer).size !== transfer.length) throw new DOMException('An object is there twice in the transfer list', 'DataCloneError');
  for (const one of transfer) {
    if (one instanceof ArrayBuffer) {
      if (one.detached) throw new DOMException('The buffer is detached', 'DataCloneError');
    } else if (!(one instanceof MessagePort)) throw new DOMException('The value cannot be transferred', 'DataCloneError');
  }
  const refuse = (what) => { throw new DOMException(`${what} could not be cloned.`, 'DataCloneError'); };
  const clone = (v) => {
    if (typeof v === 'function') refuse(String(v));
    if (typeof v === 'symbol') refuse(String(v));
    if (!isObject(v)) return v;
    if (seen.has(v)) return seen.get(v);
    const keep = (copy) => { seen.set(v, copy); return copy; };
    if (v instanceof Date) return keep(new Date(+v));
    if (v instanceof RegExp) return keep(new RegExp(v.source, v.flags));
    if (v instanceof Boolean || v instanceof Number || v instanceof String) return keep(Object(v.valueOf()));
    if (transfer.includes(v)) return keep(v instanceof ArrayBuffer ? v.transfer() : v);
    if (v instanceof MessagePort) refuse('A MessagePort that is not transferred');
    if (v instanceof ArrayBuffer) return keep(v.slice(0));
    if (ArrayBuffer.isView(v)) {
      const { byteOffset } = v, length = v instanceof DataView ? v.byteLength : v.length;
      const Type = v instanceof DataView ? DataView : globalThis[v[Symbol.toStringTag]];
      return keep(new Type(clone(v.buffer), byteOffset, length));
    }
    if (v instanceof Map) {
      const copy = keep(new Map());
      for (const [key, inner] of [...v]) copy.set(clone(key), clone(inner));
      return copy;
    }
    if (v instanceof Set) {
      const copy = keep(new Set());
      for (const inner of [...v]) copy.add(clone(inner));
      return copy;
    }
    if (v instanceof Error) {
      const Type = { EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError }[v.name] ?? Error;
      const copy = keep(new Type(v.message));
      Object.defineProperty(copy, 'stack', { value: v.stack, writable: true, configurable: true });
      if ('cause' in v) Object.defineProperty(copy, 'cause', { value: clone(v.cause), writable: true, configurable: true });
      return copy;
    }
    if (v instanceof Promise || v instanceof WeakMap || v instanceof WeakSet || v instanceof WeakRef) refuse(Object.prototype.toString.call(v));
    const copy = keep(Array.isArray(v) ? new Array(v.length) : {});
    for (const key of Object.keys(v)) copy[key] = clone(v[key]);
    return copy;
  };
  const copy = clone(value);
  for (const one of transfer) if (one instanceof ArrayBuffer && !one.detached) one.transfer();
  return copy;
};
Object.assign(internal, { Buffer, asBuffer, fromText, viewOf });
expose({ TextEncoder, TextDecoder, atob, btoa, Buffer, structuredClone });
