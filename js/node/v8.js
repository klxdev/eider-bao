// node:v8, for those who ask about memory or copy values. The engine is JavaScriptCore; the bytes
// that `serialize` makes are V8's, so Node can read them and the other way round.
const given = globalThis.__bao_internal, { isA } = given;
const heap = () => { const used = process.memoryUsage().rss; return { total_heap_size: used, used_heap_size: used, heap_size_limit: 4345298944, total_available_size: 4345298944, total_physical_size: used, malloced_memory: 0, peak_malloced_memory: 0, number_of_native_contexts: 1, number_of_detached_contexts: 0 }; };

const VERSION = 15;
const tag = (c) => c.charCodeAt(0);
const isIndex = (key) => /^(0|[1-9]\d{0,9})$/.test(key) && Number(key) < 4294967295;
// The order in which Node numbers the kinds of views; Buffer is one of its own.
const VIEWS = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, DataView, Buffer, BigInt64Array, BigUint64Array, ...(globalThis.Float16Array ? [Float16Array] : [])];
const CERTIFICATE = 100; // among them, for a certificate and those that vouch for it
const REGEXP_FLAGS = 'gimyus dv'; // by their bits; there is none for the space
const ERRORS = { __proto__: null, EvalError: 'E', RangeError: 'R', ReferenceError: 'F', SyntaxError: 'S', TypeError: 'T', URIError: 'U' };
const is = (kind) => { const get = Object.getOwnPropertyDescriptor; return (value) => { try { kind(get, value); return true; } catch { return false; } }; };
const isMap = is((get, value) => get(Map.prototype, 'size').get.call(value)), isSet = is((get, value) => get(Set.prototype, 'size').get.call(value));
const isShared = (value) => globalThis.SharedArrayBuffer && value instanceof SharedArrayBuffer;

class Serializer {
  #buffer = Buffer.allocUnsafe(256); #size = 0; #seen = new Map(); #hostViews = false; #transferred = new Map();
  #room(more) {
    if (this.#size + more <= this.#buffer.length) return;
    const bigger = Buffer.allocUnsafe(Math.max(this.#buffer.length * 2, this.#size + more));
    this.#buffer.copy(bigger, 0, 0, this.#size);
    this.#buffer = bigger;
  }
  #tag(c) { this.#room(1); this.#buffer[this.#size++] = typeof c === 'string' ? tag(c) : c; }
  #varint(n) { // up to 2**53
    this.#room(8);
    while (n > 127) { this.#buffer[this.#size++] = (n % 128) | 128; n = Math.floor(n / 128); }
    this.#buffer[this.#size++] = n;
  }
  writeHeader() { this.#tag(255); this.#tag(VERSION); }
  writeUint32(n) { this.#varint(n >>> 0); }
  writeUint64(high, low) { let n = (BigInt(high >>> 0) << 32n) | BigInt(low >>> 0); this.#room(10); while (n > 127n) { this.#buffer[this.#size++] = Number(n & 127n) | 128; n >>= 7n; } this.#buffer[this.#size++] = Number(n); }
  writeDouble(n) { this.#room(8); this.#buffer.writeDoubleLE(n, this.#size); this.#size += 8; }
  writeRawBytes(source) {
    if (!ArrayBuffer.isView(source)) throw Object.assign(new TypeError('source must be a TypedArray or a DataView'), { code: 'ERR_INVALID_ARG_TYPE' });
    this.#room(source.byteLength);
    this.#buffer.set(new Uint8Array(source.buffer, source.byteOffset, source.byteLength), this.#size);
    this.#size += source.byteLength;
  }
  releaseBuffer() { const all = this.#buffer.subarray(0, this.#size); this.#buffer = Buffer.allocUnsafe(256); this.#size = 0; return all; }
  transferArrayBuffer(id, buffer) { this.#transferred.set(buffer, id); }
  _setTreatArrayBufferViewsAsHostObjects(on) { this.#hostViews = !!on; }
  _getDataCloneError(message) { return new Error(message); }
  #fail(value) {
    let text; try { text = typeof value === 'symbol' ? value.toString() : typeof value === 'function' ? String(value) : `#<${value.constructor?.name ?? 'Object'}>`; } catch { text = '#<Object>'; }
    throw this._getDataCloneError(`${text} could not be cloned.`);
  }
  #string(s) {
    let wide = false;
    for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 255) { wide = true; break; }
    if (!wide) { this.#tag('"'); this.#varint(s.length); this.#room(s.length); this.#size += this.#buffer.latin1Write(s, this.#size, s.length); return; }
    const bytes = s.length * 2;
    let digits = 1;
    for (let n = bytes; n > 127; n = Math.floor(n / 128)) digits++;
    if ((this.#size + 1 + digits) & 1) this.#tag(0); // two-byte text is aligned
    this.#tag('c'); this.#varint(bytes); this.#room(bytes);
    this.#buffer.write(s, this.#size, 'utf16le');
    this.#size += bytes;
  }
  #bigint(n) {
    const bytes = [], negative = n < 0n;
    for (let rest = negative ? -n : n; rest; rest >>= 64n) for (let i = 0n; i < 64n; i += 8n) bytes.push(Number((rest >> i) & 255n));
    this.#varint(bytes.length * 2 + (negative ? 1 : 0));
    this.writeRawBytes(Uint8Array.from(bytes));
  }
  #members(object, keys) {
    let n = 0;
    for (const key of keys) {
      if (!Object.prototype.propertyIsEnumerable.call(object, key)) continue; // a getter took it away
      this.writeValue(isIndex(key) ? Number(key) : key);
      this.writeValue(object[key]);
      n++;
    }
    return n;
  }
  writeValue(value) {
    switch (typeof value) {
      case 'undefined': this.#tag('_'); return true;
      case 'boolean': this.#tag(value ? 'T' : 'F'); return true;
      case 'number':
        if (Number.isInteger(value) && !Object.is(value, -0) && value >= -2147483648 && value <= 2147483647) { this.#tag('I'); this.#varint(((value << 1) ^ (value >> 31)) >>> 0); } else { this.#tag('N'); this.writeDouble(value); }
        return true;
      case 'bigint': this.#tag('Z'); this.#bigint(value); return true;
      case 'string': this.#string(value); return true;
      case 'object': break;
      default: return this.#fail(value);
    }
    if (value === null) { this.#tag('0'); return true; }
    const view = ArrayBuffer.isView(value);
    if (view && !this.#hostViews && !this.#seen.has(value)) this.writeValue(value.buffer); // before the view, which refers to it
    const known = this.#seen.get(value);
    if (known !== undefined) { this.#tag('^'); this.#varint(known); return true; }
    this.#seen.set(value, this.#seen.size);
    if (view) {
      if (this.#hostViews) return this.#host(value);
      const kinds = { Int8Array: 'b', Uint8Array: 'B', Uint8ClampedArray: 'C', Int16Array: 'w', Uint16Array: 'W', Int32Array: 'd', Uint32Array: 'D', Float16Array: 'h', Float32Array: 'f', Float64Array: 'F', BigInt64Array: 'q', BigUint64Array: 'Q' };
      this.#tag('V'); this.#tag(kinds[value[Symbol.toStringTag]] ?? '?'); this.#varint(value.byteOffset); this.#varint(value.byteLength); this.#varint(0);
      return true;
    }
    if (isA(value, ArrayBuffer)) {
      if (this.#transferred.has(value)) { this.#tag('t'); this.#varint(this.#transferred.get(value)); return true; }
      this.#tag('B'); this.#varint(value.byteLength); this.writeRawBytes(new Uint8Array(value));
    } else if (isShared(value)) {
      if (typeof this._getSharedArrayBufferId !== 'function') this.#fail(value);
      this.#tag('u'); this.#varint(this._getSharedArrayBufferId(value));
    } else if (Array.isArray(value)) {
      const { length } = value, keys = Object.keys(value), extra = keys.filter((key) => !isIndex(key));
      if (keys.length - extra.length === length) {
        this.#tag('A'); this.#varint(length);
        // V8 keeps numbers that are not all small integers as doubles, and writes them so.
        const doubles = keys.every((key) => typeof value[key] === 'number') && keys.some((key) => !Number.isInteger(value[key]) || Object.is(value[key], -0) || value[key] !== (value[key] | 0));
        for (let i = 0; i < length; i++) if (!(i in value)) this.#tag('-'); else if (doubles) { this.#tag('N'); this.writeDouble(value[i]); } else this.writeValue(value[i]);
        const n = this.#members(value, extra);
        this.#tag('$'); this.#varint(n);
      } else {
        this.#tag('a'); this.#varint(length);
        const n = this.#members(value, keys);
        this.#tag('@'); this.#varint(n);
      }
      this.#varint(length);
    } else if (isA(value, Date)) { this.#tag('D'); this.writeDouble(value.getTime()); }
    else if (isA(value, RegExp)) { this.#tag('R'); this.#string(value.source); this.#varint([...value.flags].reduce((bits, flag) => bits | (1 << REGEXP_FLAGS.indexOf(flag)), 0)); }
    else if (isA(value, Number)) { this.#tag('n'); this.writeDouble(value.valueOf()); }
    else if (isA(value, Boolean)) this.#tag(value.valueOf() ? 'y' : 'x');
    else if (isA(value, String)) { this.#tag('s'); this.#string(value.valueOf()); }
    else if (isA(value, BigInt)) { this.#tag('z'); this.#bigint(value.valueOf()); }
    else if (isMap(value)) { this.#tag(';'); const all = [...value].flat(1); for (const one of all) this.writeValue(one); this.#tag(':'); this.#varint(all.length); }
    else if (isSet(value)) { this.#tag("'"); const all = [...value]; for (const one of all) this.writeValue(one); this.#tag(','); this.#varint(all.length); }
    else if (Error.isError(value)) {
      this.#tag('r');
      const kind = ERRORS[value.name];
      if (kind) this.#tag(kind);
      const own = (key) => Object.getOwnPropertyDescriptor(value, key);
      if (own('message')) { this.#tag('m'); this.#string(String(value.message)); }
      if (own('cause')) { this.#tag('c'); this.writeValue(value.cause); }
      if (typeof value.stack === 'string') { this.#tag('s'); this.#string(value.stack); }
      this.#tag('.');
    } else if (given.keyObjects?.is(value) && !given.keyObjects.isKey(value)) this.#host(value); // a certificate
    else if (value instanceof CryptoKey || given.keyObjects?.isKey(value) || value instanceof Promise || value instanceof WeakMap || value instanceof WeakSet || value instanceof WeakRef) this.#fail(value);
    else {
      this.#tag('o');
      const n = this.#members(value, Object.keys(value));
      this.#tag('{'); this.#varint(n);
    }
    return true;
  }
  #host(value) {
    if (typeof this._writeHostObject !== 'function') this.#fail(value);
    this.#tag('\\');
    this._writeHostObject(value);
    return true;
  }
}

class Deserializer {
  #at = 0; #end; #seen = []; #version = 0; #transferred = new Map();
  constructor(buffer) {
    if (!ArrayBuffer.isView(buffer)) throw Object.assign(new TypeError('buffer must be a TypedArray or a DataView'), { code: 'ERR_INVALID_ARG_TYPE' });
    this.buffer = buffer;
    this.#bytes = Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    this.#end = buffer.byteLength;
  }
  #bytes;
  #bad() { return new Error('Unable to deserialize cloned data.'); }
  #byte() { if (this.#at >= this.#end) throw this.#bad(); return this.#bytes[this.#at++]; }
  #varint() { let n = 0, scale = 1; for (;;) { const byte = this.#byte(); n += (byte & 127) * scale; if (byte < 128) return n; scale *= 128; } }
  #take(n) { if (this.#at + n > this.#end) throw this.#bad(); this.#at += n; return this.#bytes.subarray(this.#at - n, this.#at); }
  readHeader() {
    if (this.#bytes[this.#at] === 255) { this.#at++; this.#version = this.#varint(); }
    if (this.#version > VERSION) throw new Error('Unable to deserialize cloned data due to invalid or unsupported version.');
    return true;
  }
  getWireFormatVersion() { return this.#version; }
  readUint32() { return this.#varint() >>> 0; }
  readUint64() { let n = 0n; for (let shift = 0n; ; shift += 7n) { const byte = this.#byte(); n |= BigInt(byte & 127) << shift; if (byte < 128) return [Number(n >> 32n), Number(n & 0xffffffffn)]; } }
  readDouble() { return this.#take(8).readDoubleLE(0); }
  readRawBytes(length) { return this.#take(length); }
  _readRawBytes(length) { this.#take(length); return this.#at - length; }
  transferArrayBuffer(id, buffer) { this.#transferred.set(id, buffer); }
  #keep(value) { this.#seen.push(value); return value; }
  #bigint() {
    const bits = this.#varint(), bytes = this.#take(bits >> 1);
    let n = 0n;
    for (let i = bytes.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(bytes[i]);
    return bits & 1 ? -n : n;
  }
  #next() { let c; do c = String.fromCharCode(this.#byte()); while (c === '\0'); return c; }
  #peek() { while (this.#bytes[this.#at] === 0) this.#at++; if (this.#at >= this.#end) throw this.#bad(); return String.fromCharCode(this.#bytes[this.#at]); }
  #text(c = this.#next()) {
    if (c === '"') return this.#take(this.#varint()).latin1Slice();
    if (c === 'c') return this.#take(this.#varint()).toString('utf16le');
    if (c === 'S') return this.#take(this.#varint()).toString('utf8');
    throw this.#bad();
  }
  #members(object, end) {
    let n = 0;
    while (this.#peek() !== end) {
      const key = this.readValue();
      Object.defineProperty(object, typeof key === 'symbol' ? this.#fail() : key, { value: this.readValue(), writable: true, enumerable: true, configurable: true });
      n++;
    }
    this.#next();
    if (this.#varint() !== n) throw this.#bad();
    return object;
  }
  #fail() { throw this.#bad(); }
  readValue() {
    const c = this.#next();
    switch (c) {
      case '_': return undefined;
      case '0': return null;
      case 'T': return true;
      case 'F': return false;
      case 'I': { const n = this.#varint(); return (n >>> 1) ^ -(n & 1); }
      case 'U': return this.#varint();
      case 'N': return this.readDouble();
      case 'Z': return this.#bigint();
      case '"': case 'c': case 'S': return this.#text(c);
      case '^': { const id = this.#varint(); if (id >= this.#seen.length) throw this.#bad(); return this.#view(this.#seen[id]); }
      case 'o': return this.#members(this.#keep({}), '{');
      case 'A': {
        const length = this.#varint(), array = this.#keep([]);
        if (length > this.#end - this.#at) throw this.#bad();
        array.length = length;
        for (let i = 0; i < length; i++) if (this.#peek() === '-') this.#next(); else array[i] = this.readValue();
        this.#members(array, '$');
        if (this.#varint() !== length) throw this.#bad();
        return array;
      }
      case 'a': { const length = this.#varint(), array = this.#keep([]); array.length = length; this.#members(array, '@'); if (this.#varint() !== length) throw this.#bad(); return array; }
      case 'D': return this.#keep(new Date(this.readDouble()));
      case 'y': return this.#keep(Object(true));
      case 'x': return this.#keep(Object(false));
      case 'n': return this.#keep(Object(this.readDouble()));
      case 's': return this.#keep(Object(this.#text()));
      case 'z': return this.#keep(Object(this.#bigint()));
      case 'R': { const source = this.#text(), bits = this.#varint(); return this.#keep(new RegExp(source, [...REGEXP_FLAGS].filter((flag, i) => bits & (1 << i)).join(''))); }
      case ';': { const map = this.#keep(new Map()); let n = 0; while (this.#peek() !== ':') { const key = this.readValue(); map.set(key, this.readValue()); n += 2; } this.#next(); if (this.#varint() !== n) throw this.#bad(); return map; }
      case "'": { const set = this.#keep(new Set()); while (this.#peek() !== ',') set.add(this.readValue()); this.#next(); this.#varint(); return set; }
      case 'B': { const length = this.#varint(); return this.#view(this.#keep(new Uint8Array(this.#take(length)).buffer)); }
      case 't': { const id = this.#varint(); if (!this.#transferred.has(id)) throw this.#bad(); return this.#view(this.#keep(this.#transferred.get(id))); }
      case 'r': return this.#error();
      case '\\': {
        if (typeof this._readHostObject !== 'function') throw this.#bad();
        const at = this.#seen.push(undefined) - 1;
        return (this.#seen[at] = this._readHostObject());
      }
      default: throw this.#bad();
    }
  }
  // A view follows its buffer.
  #view(buffer) {
    if (!(buffer instanceof ArrayBuffer) || this.#at >= this.#end || this.#peek() !== 'V') return buffer;
    this.#next();
    const kinds = { b: Int8Array, B: Uint8Array, C: Uint8ClampedArray, w: Int16Array, W: Uint16Array, d: Int32Array, D: Uint32Array, h: globalThis.Float16Array, f: Float32Array, F: Float64Array, q: BigInt64Array, Q: BigUint64Array, '?': DataView };
    const Kind = kinds[String.fromCharCode(this.#byte())], offset = this.#varint(), length = this.#varint();
    if (this.#version >= 14) this.#varint();
    if (!Kind || offset + length > buffer.byteLength) throw this.#bad();
    return this.#keep(new Kind(buffer, offset, length / (Kind.BYTES_PER_ELEMENT ?? 1)));
  }
  #error() {
    const at = this.#seen.push(undefined) - 1, found = {};
    let Kind = Error;
    for (let c = this.#next(); c !== '.'; c = this.#next()) {
      if (c === 'm') found.message = this.#text();
      else if (c === 'c') { found.cause = this.readValue(); found.caused = true; } else if (c === 's') found.stack = this.#text();
      else { const name = Object.keys(ERRORS).find((key) => ERRORS[key] === c); if (!name) throw this.#bad(); Kind = globalThis[name]; }
    }
    const error = new Kind(found.message, found.caused ? { cause: found.cause } : undefined);
    Object.defineProperty(error, 'stack', { value: found.stack, writable: true, configurable: true });
    return (this.#seen[at] = error);
  }
}

// What `serialize` uses. Views go by themselves, without the rest of their buffer.
class DefaultSerializer extends Serializer {
  constructor() { super(); this._setTreatArrayBufferViewsAsHostObjects(true); }
  _writeHostObject(view) {
    if (given.keyObjects?.is(view)) {
      const { chain } = given.keyObjects.parts(view);
      this.writeUint32(CERTIFICATE);
      this.writeUint32(chain.length);
      for (const one of chain) { this.writeUint32(one.length); this.writeRawBytes(one); }
      return;
    }
    let kind = VIEWS.findIndex((Kind) => view.constructor === Kind);
    if (kind < 0) kind = Buffer.isBuffer(view) ? 10 : VIEWS.findIndex((Kind) => view instanceof Kind);
    if (kind < 0) throw this._getDataCloneError(`Unserializable host object: ${view}`);
    this.writeUint32(kind);
    this.writeUint32(view.byteLength);
    this.writeRawBytes(view);
  }
}
class DefaultDeserializer extends Deserializer {
  _readHostObject() {
    const kind = this.readUint32(), length = this.readUint32();
    if (kind === CERTIFICATE) {
      require('crypto');
      return given.keyObjects.make({ chain: Array.from({ length: Math.min(length, 1000) }, () => Buffer.from(this.readRawBytes(this.readUint32()))) });
    }
    const Kind = VIEWS[kind], bytes = this.readRawBytes(length);
    if (!Kind) throw new Error('Unable to deserialize cloned data.');
    if (Kind === Buffer) return Buffer.from(bytes);
    return new Kind(new Uint8Array(bytes).buffer, 0, length / (Kind.BYTES_PER_ELEMENT ?? 1));
  }
}
const serialize = (value) => { const s = new DefaultSerializer(); s.writeHeader(); s.writeValue(value); return s.releaseBuffer(); };
const deserialize = (buffer) => { const d = new DefaultDeserializer(buffer); d.readHeader(); return d.readValue(); };

module.exports = {
  serialize, deserialize, Serializer, Deserializer, DefaultSerializer, DefaultDeserializer,
  getHeapStatistics: heap, getHeapSpaceStatistics: () => [], getHeapCodeStatistics: () => ({}), setFlagsFromString() {}, cachedDataVersionTag: () => 0, startupSnapshot: { isBuildingSnapshot: () => false },
};
