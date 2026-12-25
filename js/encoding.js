// Text and bytes: TextEncoder, TextDecoder, atob, btoa, crypto's random numbers, structuredClone.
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
const isArrayBuffer = (value) => isA(value, ArrayBuffer) || Object.prototype.toString.call(value) === '[object SharedArrayBuffer]';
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
const latin1 = __bao_latin1;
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
    if (data !== undefined && !ArrayBuffer.isView(data) && !/^(Shared)?ArrayBuffer$/.test(__bao_kind(data) ?? '')) throw checks.invalidType('list', ['SharedArrayBuffer', 'ArrayBuffer', 'ArrayBufferView'], data);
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

const getRandomValues = (view) => {
    if (!ArrayBuffer.isView(view) || !/^(?:Big)?(?:Int|Uint)/.test(inner.kind(view))) {
      throw new DOMException('The data argument must be an integer-type TypedArray', 'TypeMismatchError');
    }
    if (inner.byteLength(view) > 65536) throw new QuotaExceededError('The requested length exceeds 65,536 bytes');
    __bao_random(new Uint8Array(inner.buffer(view), inner.byteOffset(view), inner.byteLength(view)));
    return view;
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
// What node:worker_threads has marked.
const untransferable = new WeakSet(), uncloneable = new WeakSet();
const isWasm = (v) => typeof WebAssembly === 'object' && Object.prototype.toString.call(v) === '[object WebAssembly.Module]' && v instanceof WebAssembly.Module;
// The copy of a value, and the new ports for those in the transfer list, in its order.
const cloneWith = (value, transfer) => {
  const seen = new Map(), refuse = (what) => { throw new DOMException(`${what} could not be cloned.`, 'DataCloneError'); };
  const wrong = (why) => { throw new DOMException(why, 'DataCloneError'); }, isHandle = (one) => !!internal.fileHandles?.is(one);
  const twice = transfer.find((one, i) => transfer.indexOf(one) !== i);
  if (twice !== undefined) wrong(`Transfer list contains duplicate ${isA(twice, ArrayBuffer) ? 'ArrayBuffer' : twice instanceof MessagePort ? 'MessagePort' : 'host object'}`);
  const check = (one) => {
    if (isObject(one) && untransferable.has(one)) wrong('Cannot transfer object of unsupported type.');
    if (isA(one, ArrayBuffer)) { if (one.detached) wrong('An ArrayBuffer is detached and could not be cloned.'); }
    else if (one instanceof MessagePort) { if (!portUsable(one)) wrong('MessagePort in transfer list is already detached'); }
    else if (!isHandle(one)) wrong('The value cannot be transferred');
    else if (!internal.fileHandles.free(one)) wrong('Cannot transfer FileHandle while in use');
  };
  transfer.forEach(check);
  const clone = (v) => {
    if (typeof v === 'function' || typeof v === 'symbol') refuse(String(v));
    if (!isObject(v)) return v;
    if (seen.has(v)) return seen.get(v);
    const keep = (copy) => { seen.set(v, copy); return copy; };
    if (transfer.includes(v)) { check(v); return keep(isA(v, ArrayBuffer) ? v.transfer() : isHandle(v) ? internal.fileHandles.move(v) : movePort(v)); }
    if (uncloneable.has(v) && !isArrayBuffer(v) && !ArrayBuffer.isView(v)) wrong('Cannot clone object of unsupported type.');
    const prototype = Object.getPrototypeOf(v);
    if (prototype !== Object.prototype && !Array.isArray(v)) {
      if (isA(v, Date)) return keep(new Date(+v));
      if (isA(v, RegExp)) return keep(new RegExp(v.source, v.flags));
      if (isA(v, Boolean) || isA(v, Number) || isA(v, String) || isA(v, BigInt)) return keep(Object(v.valueOf()));
      if (isA(v, ArrayBuffer)) {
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
      if (isA(v, Map)) {
        const copy = keep(new Map());
        for (const [key, inner] of [...v]) copy.set(clone(key), clone(inner));
        return copy;
      }
      if (isA(v, Set)) {
        const copy = keep(new Set());
        for (const inner of [...v]) copy.add(clone(inner));
        return copy;
      }
      if (v instanceof DOMException) return keep(v instanceof QuotaExceededError ? new QuotaExceededError(v.message, v) : new DOMException(v.message, v.name));
      if (Error.isError(v)) {
        const Type = { EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError }[v.name] ?? Error, message = Object.getOwnPropertyDescriptor(v, 'message');
        const copy = keep(message && 'value' in message ? new Type(message.value) : new Type());
        Object.defineProperty(copy, 'stack', { value: v.stack, writable: true, configurable: true });
        if ('cause' in v) Object.defineProperty(copy, 'cause', { value: clone(v.cause), writable: true, configurable: true });
        return copy;
      }
      if (v instanceof File) return keep(new File([v], v.name, { type: v.type, lastModified: v.lastModified }));
      if (v instanceof Blob) return keep(giveBlob(blobBytes(v), v.type));
      if (isWebKey(v)) return keep(copyKey(v));
      if (internal.keyObjects?.is(v)) return keep(internal.keyObjects.make(internal.keyObjects.parts(v)));
      if (v instanceof MessagePort || isHandle(v)) wrong('Object that needs transfer was found in message but not listed in transferList');
      if (isWasm(v)) return keep(v);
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
    if (isA(one, ArrayBuffer)) { if (!moved) { check(one); one.transfer(); } } else if (isHandle(one)) { if (!moved) internal.fileHandles.move(one); } else { if (!moved) check(one); ports.push(moved ?? movePort(one)); }
  }
  return { data, ports };
};
function structuredClone(value, options) {
  if (!arguments.length) throw Object.assign(new TypeError('The "value" argument must be specified'), { code: 'ERR_MISSING_ARGS' });
  return cloneWith(value, [...(options?.transfer ?? [])]).data;
}
Object.assign(internal, { viewOf, untransferable, uncloneable });
expose({ TextEncoder, TextDecoder, atob, btoa, structuredClone });
