// Text and bytes: TextEncoder, TextDecoder, atob, btoa, Buffer, crypto's random numbers, structuredClone.
class TextEncoder {
  get encoding() { return 'utf-8'; }
  encode(text = '') { return __bao_encode(`${text}`); }
  get [Symbol.toStringTag]() { return 'TextEncoder'; }
  encodeInto(text, into) {
    if (Object.prototype.toString.call(into) !== '[object Uint8Array]') throw new TypeError('encodeInto: the target must be a Uint8Array');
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
const ENCODINGS = new Map(Object.entries(ENCODING_LABELS).flatMap(([name, labels]) => labels.split(' ').map((label) => [label, name])));
const converters = new FinalizationRegistry((id) => __bao_converter_end(id));
// How many bytes at the end begin a UTF-8 sequence that is not complete, but may become valid.
const unfinished = (bytes) => {
  for (let back = 1; back <= Math.min(3, bytes.length); back++) {
    const at = bytes.length - back, byte = bytes[at];
    if (byte < 0x80) return 0;
    if (byte < 0xc0) continue;
    if (byte < 0xc2 || byte > 0xf4 || back >= (byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : 2)) return 0;
    const second = bytes[at + 1], low = { 0xe0: 0xa0, 0xf0: 0x90 }[byte] ?? 0x80, high = { 0xed: 0x9f, 0xf4: 0x8f }[byte] ?? 0xbf;
    return back === 1 || (second >= low && second <= high) ? back : 0;
  }
  return 0;
};
const invalidData = () => Object.assign(new TypeError('The encoded data was not valid'), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' });
class TextDecoder {
  #encoding; #fatal; #ignoreBOM; #left = new Uint8Array(0); #started = false; #more = false; #converter = 0;
  constructor(label = 'utf-8', options) {
    if (options !== undefined && options !== null && !isObject(options)) throw new TypeError('TextDecoder: the options must be an object');
    this.#encoding = ENCODINGS.get(`${label}`.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '').toLowerCase());
    if (!this.#encoding || this.#encoding === 'replacement') throw Object.assign(new RangeError(`TextDecoder: the encoding ${label} is not supported`), { code: 'ERR_ENCODING_NOT_SUPPORTED' });
    this.#fatal = !!options?.fatal;
    this.#ignoreBOM = !!options?.ignoreBOM;
  }
  get encoding() { return this.#encoding; }
  get fatal() { return this.#fatal; }
  get ignoreBOM() { return this.#ignoreBOM; }
  decode(data, options) {
    const stream = !!options?.stream, table = SINGLE_BYTE[this.#encoding];
    let bytes = data === undefined ? new Uint8Array(0) : (data?.buffer ?? data)?.detached ? new Uint8Array(0) : viewOf(data), text;
    if (!this.#more) { this.#started = false; this.#left = new Uint8Array(0); }
    this.#more = stream;
    if (this.#left.length) { bytes = concat([this.#left, bytes]); this.#left = new Uint8Array(0); }
    if (this.#encoding === 'utf-8') {
      const keep = stream ? unfinished(bytes) : 0;
      if (keep) { this.#left = bytes.slice(-keep); bytes = bytes.subarray(0, -keep); }
      text = __bao_decode(bytes, this.#fatal);
      if (text === null) { this.#more = false; throw invalidData(); }
    } else if (table) {
      text = latin1(bytes);
      if (/[\x80-\xff]/.test(text)) text = text.replace(/[\x80-\xff]/g, (c) => table[c.charCodeAt(0) - 128]);
      if (this.#fatal && text.includes('\ufffd')) { this.#more = false; throw invalidData(); }
    } else if (this.#encoding === 'x-user-defined') text = latin1(bytes).replace(/[\x80-\xff]/g, (c) => String.fromCharCode(0xf700 + c.charCodeAt(0)));
    else if (this.#encoding.startsWith('utf-16')) text = this.#utf16(bytes, stream);
    else {
      if (!this.#converter) { this.#converter = __bao_converter(this.#encoding, this.#fatal); converters.register(this, this.#converter, this); }
      text = __bao_convert(this.#converter, bytes, !stream);
      if (text === null) { this.#more = false; throw invalidData(); }
    }
    if (!this.#started && text && (this.#encoding === 'utf-8' || this.#encoding.startsWith('utf-16'))) {
      if (!this.#ignoreBOM && text[0] === '\ufeff') text = text.slice(1);
      this.#started = true;
    }
    return text;
  }
  #utf16(bytes, stream) {
    const high = this.#encoding === 'utf-16be' ? 0 : 1;
    let even = bytes.length & ~1;
    if (stream && even >= 2 && (bytes[even - 2 + high] & 0xfc) === 0xd8) even -= 2; // half of a pair
    const left = bytes.subarray(even), units = new Uint16Array(even / 2);
    for (let i = 0; i < units.length; i++) units[i] = (bytes[2 * i + high] << 8) | bytes[2 * i + 1 - high];
    let text = '';
    for (let i = 0; i < units.length; i += 8192) text += String.fromCharCode.apply(null, units.subarray(i, i + 8192));
    if (stream) this.#left = left.slice();
    else if (left.length && (units.at(-1) & 0xfc00) !== 0xd800) text += '\ufffd'; // the end of the input ends a pair and a unit at once
    if (this.#fatal && ((!stream && left.length) || !text.isWellFormed())) { this.#more = false; throw invalidData(); }
    return text.toWellFormed();
  }
  get [Symbol.toStringTag]() { return 'TextDecoder'; }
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
  // write(text), (text, encoding), (text, at, encoding) or (text, at, most, encoding)
  write(text, at, most, encoding) {
    if (typeof at === 'string') [at, encoding] = [undefined, at];
    else if (typeof most === 'string') [most, encoding] = [undefined, most];
    at ??= 0;
    const left = this.length - at;
    if (!Number.isInteger(at) || left < 0) throw Object.assign(new RangeError(`The value of "offset" is out of range. It must be >= 0 && <= ${this.length}. Received ${at}`), { code: 'ERR_OUT_OF_RANGE' });
    const bytes = viewOf(fromText(text, encoding ?? 'utf8'));
    let n = Math.min(most ?? left, left, bytes.length);
    if (n < bytes.length) { // only whole characters
      if (/^utf-?8$/i.test(encoding ?? 'utf8')) while (n > 0 && (bytes[n] & 0xc0) === 0x80) n--;
      else if (/^(utf-?16le|ucs-?2)$/i.test(encoding)) n -= n % 2;
    }
    this.set(bytes.subarray(0, n), at);
    return n;
  }
  fill(value, start, end, encoding) {
    if (typeof start === 'string') [start, encoding] = [undefined, start];
    else if (typeof end === 'string') [end, encoding] = [undefined, end];
    start ??= 0; end ??= this.length; encoding ??= 'utf8';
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
    if (!ArrayBuffer.isView(view) || !/^(?:Big)?(?:Int|Uint)/.test(view[Symbol.toStringTag])) {
      throw new DOMException('getRandomValues: expected an array of integers', 'TypeMismatchError');
    }
    if (view.byteLength > 65536) throw new QuotaExceededError('getRandomValues: more than 65536 bytes');
    return __bao_random(view);
};
const randomUUID = () => {
    const bytes = __bao_random(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    return bytes.toHex().replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
};

const checkIndex = Function.prototype.call.bind(Object.getPrototypeOf(Uint8Array.prototype).at);
// Whether a view has the size of its buffer, also when that changes. A view that cannot grow now
// is taken for one of a fixed size.
const isTracking = ({ buffer, byteLength }, view) => {
  if (!buffer.resizable) return false;
  const size = buffer.byteLength, more = size + (view.BYTES_PER_ELEMENT ?? 1);
  if (more > buffer.maxByteLength) return false;
  buffer.resize(more);
  try { return view.byteLength !== byteLength; } finally { buffer.resize(size); }
};
// The copy of a value, and the new ports for those in the transfer list, in its order.
const cloneWith = (value, transfer) => {
  const seen = new Map(), refuse = (what) => { throw new DOMException(`${what} could not be cloned.`, 'DataCloneError'); };
  if (new Set(transfer).size !== transfer.length) throw new DOMException('An object is there twice in the transfer list', 'DataCloneError');
  const check = (one) => {
    if (one instanceof ArrayBuffer) {
      if (one.detached) throw new DOMException('The buffer is detached', 'DataCloneError');
    } else if (!(one instanceof MessagePort)) throw new DOMException('The value cannot be transferred', 'DataCloneError');
    else if (!portUsable(one)) throw new DOMException('The port is closed or was transferred', 'DataCloneError');
  };
  transfer.forEach(check);
  const clone = (v) => {
    if (typeof v === 'function' || typeof v === 'symbol') refuse(String(v));
    if (!isObject(v)) return v;
    if (seen.has(v)) return seen.get(v);
    const keep = (copy) => { seen.set(v, copy); return copy; };
    if (transfer.includes(v)) { check(v); return keep(v instanceof ArrayBuffer ? v.transfer() : movePort(v)); }
    const prototype = Object.getPrototypeOf(v);
    if (prototype !== Object.prototype && !Array.isArray(v)) {
      if (v instanceof Date) return keep(new Date(+v));
      if (v instanceof RegExp) return keep(new RegExp(v.source, v.flags));
      if (v instanceof Boolean || v instanceof Number || v instanceof String || v instanceof BigInt) return keep(Object(v.valueOf()));
      if (v instanceof ArrayBuffer) {
        if (v.detached) refuse('A detached ArrayBuffer');
        if (!v.resizable) return keep(v.slice(0));
        const copy = keep(new ArrayBuffer(v.byteLength, { maxByteLength: v.maxByteLength }));
        new Uint8Array(copy).set(new Uint8Array(v));
        return copy;
      }
      if (isArrayBuffer(v)) return keep(v);
      if (ArrayBuffer.isView(v)) {
        const isData = v instanceof DataView;
        try { isData ? v.byteLength : checkIndex(v, 0); } catch { refuse('A view outside of its buffer'); }
        const { byteOffset } = v, length = isTracking(v, v) ? undefined : isData ? v.byteLength : v.length;
        const Type = isData ? DataView : globalThis[v[Symbol.toStringTag]];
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
      if (v instanceof DOMException) return keep(v instanceof QuotaExceededError ? new QuotaExceededError(v.message, v) : new DOMException(v.message, v.name));
      if (v instanceof Error) {
        const Type = { EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError }[v.name] ?? Error, message = Object.getOwnPropertyDescriptor(v, 'message');
        const copy = keep(message && 'value' in message ? new Type(message.value) : new Type());
        Object.defineProperty(copy, 'stack', { value: v.stack, writable: true, configurable: true });
        if ('cause' in v) Object.defineProperty(copy, 'cause', { value: clone(v.cause), writable: true, configurable: true });
        return copy;
      }
      if (v instanceof File) return keep(new File([v], v.name, { type: v.type, lastModified: v.lastModified }));
      if (v instanceof Blob) return keep(giveBlob(blobBytes(v), v.type));
      if (v instanceof CryptoKey) return keep(copyKey(v));
      if (v instanceof Promise || v instanceof WeakMap || v instanceof WeakSet || v instanceof WeakRef) refuse(Object.prototype.toString.call(v));
      for (let p = prototype; p; p = Object.getPrototypeOf(p)) if (platform.has(p)) refuse(Object.prototype.toString.call(v));
    }
    const copy = keep(Array.isArray(v) ? new Array(v.length) : {});
    for (const key of Object.keys(v)) if (Object.hasOwn(v, key)) Object.defineProperty(copy, key, { value: clone(v[key]), writable: true, enumerable: true, configurable: true });
    return copy;
  };
  const data = clone(value), ports = [];
  for (const one of transfer) {
    const moved = seen.get(one);
    if (one instanceof ArrayBuffer) { if (!moved) { check(one); one.transfer(); } } else { if (!moved) check(one); ports.push(moved ?? movePort(one)); }
  }
  return { data, ports };
};
function structuredClone(value, options) {
  if (!arguments.length) throw new TypeError('structuredClone: a value is needed');
  return cloneWith(value, [...(options?.transfer ?? [])]).data;
}
Object.assign(internal, { Buffer, asBuffer, fromText, viewOf });
expose({ TextEncoder, TextDecoder, atob, btoa, Buffer, structuredClone });
