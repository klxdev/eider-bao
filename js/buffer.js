// Node's Buffer: a Uint8Array with text encodings, numbers and searching.
const NAMED_ENCODINGS = new Map([['utf8', 'utf8'], ['utf-8', 'utf8'], ['hex', 'hex'], ['base64', 'base64'], ['base64url', 'base64url'], ['latin1', 'latin1'], ['binary', 'latin1'],
  ['ascii', 'ascii'], ['utf16le', 'utf16le'], ['utf-16le', 'utf16le'], ['ucs2', 'utf16le'], ['ucs-2', 'utf16le']]);
const encodingNamed = (name) => NAMED_ENCODINGS.get(name) ?? NAMED_ENCODINGS.get(`${name}`.toLowerCase());
const encodingOf = (name) => {
  const found = encodingNamed(name);
  if (!found) throw checks.make(TypeError, 'ERR_UNKNOWN_ENCODING', `Unknown encoding: ${name}`);
  return found;
};
const encoders = {
  utf8: (text) => __bao_encode(text),
  hex: (text) => Uint8Array.fromHex(/^(?:[0-9a-f]{2})*/i.exec(text)[0]),
  base64(text) {
    const end = text.search(/=/); // what follows the padding does not count
    const clean = (end < 0 ? text : text.slice(0, end)).replaceAll('-', '+').replaceAll('_', '/').replace(/[^A-Za-z0-9+/]/g, '');
    return Uint8Array.fromBase64(clean.length % 4 === 1 ? clean.slice(0, -1) : clean);
  },
  latin1(text) { const out = new Uint8Array(text.length); for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i); return out; },
  utf16le(text) {
    const out = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i++) { const unit = text.charCodeAt(i); out[2 * i] = unit; out[2 * i + 1] = unit >> 8; }
    return out;
  },
};
encoders.base64url = encoders.base64;
encoders.ascii = encoders.latin1;
const decoders = {
  utf8: (bytes) => __bao_decode(bytes, false),
  hex: (bytes) => bytes.toHex(),
  base64: (bytes) => bytes.toBase64(),
  base64url: (bytes) => bytes.toBase64({ alphabet: 'base64url', omitPadding: true }),
  latin1,
  ascii: (bytes) => latin1(Uint8Array.from(bytes, (byte) => byte & 127)),
  utf16le(bytes) { // halves of pairs stay as they are
    const units = new Uint16Array(bytes.length >> 1);
    for (let i = 0; i < units.length; i++) units[i] = bytes[2 * i] | (bytes[2 * i + 1] << 8);
    let out = '';
    for (let i = 0; i < units.length; i += 8192) out += String.fromCharCode.apply(null, units.subarray(i, i + 8192));
    return out;
  },
};
const fromText = (text, encoding = 'utf8') => encoders[encodingOf(encoding)](text);
const toText = (bytes, encoding = 'utf8') => decoders[encodingOf(encoding)](bytes);

const MOST_BYTES = 2 ** 32, MOST_TEXT = 2 ** 31 - 1;
const isBytes = (value) => value instanceof Uint8Array || Object.prototype.toString.call(value) === '[object Uint8Array]';
const needBytes = (value, name) => { if (!isBytes(value)) throw checks.invalidType(name, ['Buffer', 'Uint8Array'], value); };
// Before a very large one, those that are not used any more go: the collector may not have come round.
const needSize = (size) => { checks.number(size, 'size', 0, MOST_BYTES); if (size >= 1073741824) __bao_collect(); };
const hasSize = (value) => { try { return value.byteLength >= 0; } catch { return false; } }; // not for an object with a buffer's prototype
const outOfBounds = (name) => checks.make(RangeError, 'ERR_BUFFER_OUT_OF_BOUNDS', name ? `"${name}" is outside of buffer bounds` : 'Attempt to access memory outside buffer bounds');
const asOffset = (value, otherwise) => { value = +value; return value >= Number.MIN_SAFE_INTEGER && value <= Number.MAX_SAFE_INTEGER ? Math.floor(value) : otherwise; };
const asBuffer = (bytes) => Object.setPrototypeOf(bytes, Buffer.prototype);

// Buffers are often made by changing the prototype, so the class cannot have private members.
class BufferClass extends Uint8Array {
  static from(value, encoding, length) {
    if (typeof value === 'string') return asBuffer(fromText(value, typeof encoding === 'string' && encoding ? encoding : 'utf8'));
    if (typeof value === 'object' && value !== null) {
      if (isArrayBuffer(value) && hasSize(value)) {
        const at = encoding === undefined ? 0 : +encoding || 0, most = value.byteLength - at;
        if (most < 0) throw outOfBounds('offset');
        if (length === undefined) length = most;
        else { length = +length; if (!(length > 0)) length = 0; else if (length > most) throw outOfBounds('length'); }
        return new BufferClass(value, at, length);
      }
      const inner = value.valueOf?.();
      if (inner !== null && inner !== undefined && inner !== value && (typeof inner === 'string' || typeof inner === 'object')) return Buffer.from(inner, encoding, length);
      if (value.length !== undefined || isArrayBuffer(value.buffer)) return typeof value.length === 'number' ? bufferOfList(value) : new BufferClass(0);
      if (value.type === 'Buffer' && Array.isArray(value.data)) return bufferOfList(value.data);
      if (typeof value[Symbol.toPrimitive] === 'function') {
        const text = value[Symbol.toPrimitive]('string');
        if (typeof text === 'string') return Buffer.from(text, encoding);
      }
    }
    throw checks.invalidType('first argument', ['string', 'Buffer', 'ArrayBuffer', 'Array', 'Array-like Object'], value);
  }
  static of(...bytes) { return bufferOfList(bytes); }
  static copyBytesFrom(view, offset, length) {
    checks.view(view, 'view', 'TypedArray');
    if (view instanceof DataView) throw checks.invalidType('view', 'TypedArray', view);
    if (offset !== undefined) { checks.integer(offset, 'offset', 0); if (offset >= view.length) return new BufferClass(0); }
    if (length !== undefined) checks.integer(length, 'length', 0);
    const start = offset ?? 0, part = view.subarray(start, length === undefined ? view.length : start + length);
    return new BufferClass(viewOf(part));
  }
  static alloc(size, fill, encoding) {
    needSize(size);
    const out = new BufferClass(size);
    return fill !== undefined && fill !== 0 && size > 0 ? fillBuffer(out, fill, 0, size, encoding) : out;
  }
  static allocUnsafe(size) { needSize(size); return new BufferClass(size); }
  static allocUnsafeSlow(size) { needSize(size); return new BufferClass(size); }
  static isBuffer(value) { return value instanceof Buffer; }
  static isEncoding(name) { return typeof name === 'string' && name.length > 0 && encodingNamed(name) !== undefined; }
  static byteLength(value, encoding) {
    if (typeof value !== 'string') {
      if (ArrayBuffer.isView(value) || isArrayBuffer(value)) return value.byteLength;
      throw checks.invalidType('string', ['string', 'Buffer', 'ArrayBuffer'], value);
    }
    const { length } = value;
    switch (encoding ? encodingNamed(encoding) : 'utf8') {
      case 'latin1': case 'ascii': return length;
      case 'utf16le': return length * 2;
      case 'hex': return length >>> 1;
      case 'base64': case 'base64url': return ((length - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0)) * 3) >>> 2;
      default: return __bao_encode(value).length;
    }
  }
  static stringLength(value, encoding) {
    if ((!ArrayBuffer.isView(value) && !isArrayBuffer(value)) || value instanceof DataView) throw checks.invalidType('input', ['ArrayBuffer', 'Buffer', 'TypedArray'], value);
    if (encoding !== undefined) checks.string(encoding, 'encoding');
    const kind = encodingOf(encoding ?? 'utf8'), length = value.byteLength;
    switch (kind) {
      case 'latin1': case 'ascii': return length;
      case 'utf16le': return length >> 1;
      case 'hex': return length * 2;
      case 'base64': return Math.ceil(length / 3) * 4;
      case 'base64url': return Math.ceil(length * 4 / 3);
      default: return length ? toText(viewOf(value)).length : 0;
    }
  }
  static concat(list, length) {
    checks.array(list, 'list');
    if (!list.length) return new BufferClass(0);
    if (length === undefined) { length = 0; for (const one of list) if (one) length += isBytes(one) ? one.byteLength : one.length || 0; } else checks.integer(length, 'length', 0, MOST_BYTES);
    const out = Buffer.allocUnsafe(length);
    let at = 0;
    for (let i = 0; i < list.length; i++) {
      const one = list[i];
      if (!isBytes(one)) throw checks.invalidType(`list[${i}]`, ['Buffer', 'Uint8Array'], one);
      if (at >= length) continue;
      const { byteLength } = one;
      out.set(byteLength > length - at ? one.subarray(0, length - at) : viewOf(one), at);
      at += byteLength;
    }
    return out;
  }
  static compare(a, b) {
    needBytes(a, 'buf1');
    needBytes(b, 'buf2');
    return a === b ? 0 : compareBytes(a, b);
  }
  get parent() { return this instanceof Buffer ? this.buffer : undefined; }
  get offset() { return this instanceof Buffer ? this.byteOffset : undefined; }
  toString(encoding, start, end) {
    let part = this;
    if (arguments.length > 1) {
      const { length } = this;
      start = start <= 0 ? 0 : Math.trunc(start) || 0;
      end = end === undefined || end > length ? length : Math.trunc(end) || 0;
      if (start >= length || end <= start) return '';
      if (start || end < length) part = new Uint8Array(this.buffer, this.byteOffset + start, end - start);
    }
    if (part.length > MOST_TEXT) throw checks.make(Error, 'ERR_STRING_TOO_LONG', `Cannot create a string longer than 0x${MOST_TEXT.toString(16)} characters`);
    return encoding === undefined ? __bao_decode(part, false) : toText(part, encoding);
  }
  toJSON() { return { type: 'Buffer', data: Array.from(this) }; }
  equals(other) {
    needBytes(other, 'otherBuffer');
    return this === other || (this.byteLength === other.byteLength && compareBytes(this, other) === 0);
  }
  compare(target, targetStart, targetEnd, sourceStart, sourceEnd) {
    needBytes(target, 'target');
    if (arguments.length === 1) return compareBytes(this, target);
    if (targetStart === undefined) targetStart = 0; else checks.integer(targetStart, 'targetStart', 0);
    if (targetEnd === undefined) targetEnd = target.length; else checks.integer(targetEnd, 'targetEnd', 0, target.length);
    if (sourceStart === undefined) sourceStart = 0; else checks.integer(sourceStart, 'sourceStart', 0);
    if (sourceEnd === undefined) sourceEnd = this.length; else checks.integer(sourceEnd, 'sourceEnd', 0, this.length);
    if (sourceStart >= sourceEnd) return targetStart >= targetEnd ? 0 : -1;
    if (targetStart >= targetEnd) return 1;
    return compareBytes(this.subarray(sourceStart, sourceEnd), target.subarray(targetStart, targetEnd));
  }
  slice(start, end) { return this.subarray(start, end); }
  subarray(start, end) {
    if (this instanceof Buffer) return super.subarray(start, end);
    const part = super.subarray.call(this, start, end); // of an array that is not a Buffer it makes one
    return new BufferClass(part.buffer, part.byteOffset, part.byteLength);
  }
  copy(target, targetStart, sourceStart, sourceEnd) {
    if (!ArrayBuffer.isView(this)) throw checks.invalidType('source', ['Buffer', 'Uint8Array'], this);
    if (!ArrayBuffer.isView(target)) throw checks.invalidType('target', ['Buffer', 'Uint8Array'], target);
    const size = this.byteLength;
    targetStart = targetStart === undefined ? 0 : asOffset(targetStart, 0);
    if (targetStart < 0) throw checks.outOfRange('targetStart', '>= 0', targetStart);
    sourceStart = sourceStart === undefined ? 0 : asOffset(sourceStart, 0);
    if (sourceStart < 0 || sourceStart > size) throw checks.outOfRange('sourceStart', `>= 0 && <= ${size}`, sourceStart);
    sourceEnd = sourceEnd === undefined ? size : asOffset(sourceEnd, 0);
    if (sourceEnd < 0) throw checks.outOfRange('sourceEnd', '>= 0', sourceEnd);
    const n = Math.min(sourceEnd - sourceStart, target.byteLength - targetStart, size - sourceStart);
    if (n <= 0) return 0;
    viewOf(target).set(viewOf(this).subarray(sourceStart, sourceStart + n), targetStart);
    return n;
  }
  // write(text), (text, encoding), (text, offset, encoding) or (text, offset, length, encoding)
  write(text, offset, length, encoding) {
    const size = this.length;
    if (typeof text !== 'string') throw checks.invalidType('string', 'string', text);
    if (offset === undefined) { offset = 0; length = size; } else if (length === undefined && typeof offset === 'string') { encoding = offset; offset = 0; length = size; } else {
      checks.integer(offset, 'offset', 0, size);
      const left = size - offset;
      if (length === undefined) length = left;
      else if (typeof length === 'string') { encoding = length; length = left; } else { checks.integer(length, 'length', 0, size); length = Math.min(length, left); }
    }
    return writeText(this, text, offset, length, encoding ? encodingOf(encoding) : 'utf8');
  }
  fill(value, offset, end, encoding) { return fillBuffer(this, value, offset, end, encoding); }
  indexOf(value, offset, encoding) { return search(this, value, offset, encoding, true); }
  lastIndexOf(value, offset, encoding) { return search(this, value, offset, encoding, false); }
  includes(value, offset, encoding) { return search(this, value, offset, encoding, true) !== -1; }
  inspect(depth, options) {
    const most = internal.shownBytes?.() ?? 50, more = this.length - most;
    let text = this.subarray(0, Math.min(most, this.length)).toHex().replace(/..(?!$)/g, '$& ');
    if (more > 0) text += ` ... ${more} more byte${more > 1 ? 's' : ''}`;
    // Listing the names of a large buffer makes a string for each byte.
    const own = options && this.length < 65536 ? Object.keys(this).slice(this.length) : [];
    if (own.length) {
      const shown = internal.inspect(Object.fromEntries(own.map((key) => [key, this[key]])), { ...options, breakLength: Infinity, compact: true });
      text += `${this.length ? ', ' : ''}${shown.slice(2, -2)}`;
    }
    return `<${this.constructor.name || 'Buffer'} ${text}>`;
  }
  swap16() { return swapped(this, 2); }
  swap32() { return swapped(this, 4); }
  swap64() { return swapped(this, 8); }
}
const bufferOfList = (list) => {
  if (!(list.length > 0)) return new BufferClass(0);
  const out = new BufferClass(list.length);
  if (ArrayBuffer.isView(list) || Array.isArray(list)) { if (typeof list[0] !== 'bigint') { out.set(list); return out; } }
  for (let i = 0; i < out.length; i++) out[i] = Number(list[i]);
  return out;
};
const compareBytes = (a, b) => {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return Math.sign(a.length - b.length);
};
const writeText = (into, text, offset, length, encoding) => {
  if (length === 0 || !text) return 0;
  // No more text than can fit, for programs that write a long text in parts.
  const bytes = encoders[encoding](encoding === 'utf8' && text.length > length ? text.slice(0, length + 1) : text);
  let n = Math.min(length, bytes.length);
  if (n < bytes.length) { // only whole characters
    if (encoding === 'utf8') while (n > 0 && (bytes[n] & 0xc0) === 0x80) n--;
    else if (encoding === 'utf16le') n -= n % 2;
  }
  into.set(n < bytes.length ? bytes.subarray(0, n) : bytes, offset);
  return n;
};
const fillBuffer = (into, value, offset, end, encoding) => {
  if (typeof value === 'string') {
    if (offset === undefined || typeof offset === 'string') { encoding = offset; offset = 0; end = into.length; } else if (typeof end === 'string') { encoding = end; end = into.length; }
    if (encoding !== undefined && encoding !== null && encoding !== '') { checks.string(encoding, 'encoding'); encoding = encodingOf(encoding); } else encoding = 'utf8';
    if (!value) value = 0;
  }
  if (offset === undefined) { offset = 0; end = into.length; } else {
    checks.number(offset, 'offset', 0);
    if (end === undefined) end = into.length; else checks.number(end, 'end', 0, into.length);
    if (offset >= end) return into;
  }
  if (typeof value === 'string' || ArrayBuffer.isView(value)) {
    const bytes = typeof value === 'string' ? encoders[encoding](value) : viewOf(value), whole = viewOf(into);
    if (!bytes.length) throw checks.invalidValue('value', value);
    let done = Math.min(bytes.length, end - offset);
    whole.set(bytes.subarray(0, done), offset);
    for (; done < end - offset; done *= 2) whole.copyWithin(offset + done, offset, offset + Math.min(done, end - offset - done));
    return into;
  }
  if (offset > end || end > into.byteLength) throw outOfBounds();
  Uint8Array.prototype.fill.call(into, typeof value === 'number' ? value : Number(value) & 255, offset, end);
  return into;
};
// Where the search begins, or -1; as in Node, an empty value is found everywhere.
const startOf = (length, offset, needed, forward) => {
  if (offset < 0) return offset + length >= 0 ? length + offset : forward || needed === 0 ? 0 : -1;
  if (offset + needed <= length) return offset;
  return needed === 0 ? length : forward ? -1 : length - 1;
};
const findByte = Uint8Array.prototype.indexOf, findLastByte = Uint8Array.prototype.lastIndexOf;
const search = (bytes, value, offset, encoding, forward) => {
  needBytes(bytes, 'buffer');
  const { length } = bytes;
  if (typeof offset === 'string') { encoding = offset; offset = undefined; }
  offset = Math.trunc(Math.min(Math.max(+offset, -0x80000000), 0x7fffffff));
  if (Number.isNaN(offset)) offset = forward ? 0 : length;
  if (typeof value === 'number') {
    const from = startOf(length, offset, 1, forward);
    return from < 0 || !length ? -1 : (forward ? findByte : findLastByte).call(bytes, value & 255, from);
  }
  let step = 1;
  if (typeof value === 'string' || isBytes(value)) {
    const kind = encoding === undefined ? 'utf8' : typeof value === 'string' ? encodingOf(encoding) : encodingNamed(encoding);
    if (typeof value === 'string') value = encoders[kind](value);
    if (kind === 'utf16le') step = 2;
  } else throw checks.invalidType('value', ['number', 'string', 'Buffer', 'Uint8Array'], value);
  const needed = value.length;
  let at = startOf(length, offset, needed, forward);
  if (needed === 0) return at;
  if (!length || at < 0 || needed > length || (forward && at + needed > length) || (step === 2 && (length < 2 || needed < 2))) return -1;
  if (step === 2) at += forward ? at % 2 : -(at % 2);
  const last = length - needed, first = value[0];
  if (!forward) at = Math.min(at, last);
  for (;;) {
    at = (forward ? findByte : findLastByte).call(bytes, first, at);
    if (at < 0 || at > last) return -1;
    if (at % step === 0) {
      let i = 1;
      while (i < needed && bytes[at + i] === value[i]) i++;
      if (i === needed) return at;
    }
    if (forward) at++; else if (--at < 0) return -1;
  }
};
const swapped = (bytes, size) => {
  if (bytes.length % size) throw checks.make(RangeError, 'ERR_INVALID_BUFFER_SIZE', `Buffer size must be a multiple of ${size * 8}-bits`);
  for (let at = 0; at < bytes.length; at += size) for (let i = 0; i < size / 2; i++) { const kept = bytes[at + i]; bytes[at + i] = bytes[at + size - 1 - i]; bytes[at + size - 1 - i] = kept; }
  return bytes;
};

// Old packages call Buffer without `new`, which a class does not allow, so Buffer is a function
// that has the class's members.
function Buffer(value, encoding, length) {
  let out;
  if (typeof value === 'number') {
    if (typeof encoding === 'string') throw checks.invalidType('string', 'string', value);
    out = Buffer.alloc(value);
  } else out = Buffer.from(value, encoding, length);
  return new.target && new.target !== Buffer ? Object.setPrototypeOf(out, new.target.prototype) : out;
}
{
  const { prototype, length, name, ...members } = Object.getOwnPropertyDescriptors(BufferClass);
  for (const member of Object.values(members)) member.enumerable = true; // packages copy them
  Object.defineProperties(Buffer, members);
  Object.setPrototypeOf(Buffer, Uint8Array);
  Object.defineProperty(Buffer, 'prototype', { value: BufferClass.prototype, writable: false });
  Object.defineProperty(Buffer, Symbol.species, { get: () => BufferClass, configurable: true });
  Object.defineProperty(BufferClass, Symbol.species, { get: () => BufferClass, configurable: true });
  Object.defineProperty(Buffer.prototype, 'constructor', { value: Buffer, writable: true, configurable: true });
  Object.defineProperty(Buffer.prototype, Symbol.for('nodejs.util.inspect.custom'), { value: Buffer.prototype.inspect, writable: true, configurable: true });
  Object.defineProperty(Buffer.prototype, 'toLocaleString', { value: Buffer.prototype.toString, writable: true, configurable: true });
}
Buffer.poolSize = 8192;

// The names of Node's native methods, which some packages call.
for (const name of ['latin1', 'utf8', 'ascii', 'hex', 'base64', 'base64url', 'ucs2']) {
  const kind = encodingOf(name);
  Object.defineProperties(Buffer.prototype, {
    [`${name}Slice`]: {
      value(start = 0, end = this.length) {
        if (start < 0 || end < 0) throw checks.make(RangeError, 'ERR_OUT_OF_RANGE', 'Index out of range');
        return decoders[kind](this.subarray(start, Math.max(start, end)));
      }, writable: true, configurable: true },
    [`${name}Write`]: {
      value(text, offset = 0, length = this.length - offset) {
        if (typeof text !== 'string') throw checks.make(TypeError, 'ERR_INVALID_ARG_TYPE', 'argument must be a string');
        if (offset > this.length) throw outOfBounds('offset');
        if (offset < 0 || length < 0 || length > this.length - offset) throw outOfBounds(length < 0 || offset >= 0 ? 'length' : 'offset');
        return writeText(this, text, offset, length, kind);
      }, writable: true, configurable: true },
  });
}

// ---- Numbers

const badOffset = (value, most, name) => {
  if (Math.floor(value) !== value) { checks.number(value, name ?? 'offset'); return checks.outOfRange(name ?? 'offset', 'an integer', value); }
  if (most < 0) return outOfBounds();
  return checks.outOfRange(name ?? 'offset', `>= ${name ? 1 : 0} and <= ${most}`, value);
};
const needRoom = (bytes, at, size) => {
  if (typeof at !== 'number') throw checks.invalidType('offset', 'number', at);
  if (bytes[at] === undefined || bytes[at + size - 1] === undefined) throw badOffset(at, bytes.length - size);
};
const needFit = (value, min, max, size) => {
  if (!(value > max || value < min)) return;
  const n = typeof min === 'bigint' ? 'n' : '', bits = size * 8;
  throw checks.outOfRange('value', size <= 4 ? `>= ${min}${n} and <= ${max}${n}` : min === 0 || min === 0n ? `>= 0${n} and < 2${n} ** ${bits}${n}` : `>= -(2${n} ** ${bits - 1}${n}) and < 2${n} ** ${bits - 1}${n}`, value);
};
const readNumber = (bytes, at, size, little, signed) => {
  let out = 0;
  if (little) for (let i = size - 1; i >= 0; i--) out = out * 256 + bytes[at + i];
  else for (let i = 0; i < size; i++) out = out * 256 + bytes[at + i];
  return signed && out >= 2 ** (size * 8 - 1) ? out - 2 ** (size * 8) : out;
};
const writeNumber = (bytes, value, at, size, little) => {
  value = Math.trunc(value) || 0;
  if (value < 0) value += 2 ** (size * 8);
  for (let i = 0; i < size; i++) { bytes[little ? at + i : at + size - 1 - i] = value % 256; value = Math.floor(value / 256); }
  return at + size;
};
{
  const define = (name, value) => {
    for (const alias of new Set([name, name.replace('UInt', 'Uint')])) Object.defineProperty(Buffer.prototype, alias, { value, writable: true, configurable: true, enumerable: true });
  };
  for (const signed of [false, true]) {
    const kind = signed ? 'Int' : 'UInt', limits = (size) => (signed ? [-(2 ** (size * 8 - 1)), 2 ** (size * 8 - 1) - 1] : [0, 2 ** (size * 8) - 1]);
    for (const size of [1, 2, 4]) {
      const [min, max] = limits(size);
      for (const end of size === 1 ? [''] : ['LE', 'BE']) {
        const little = end !== 'BE';
        define(`read${kind}${size * 8}${end}`, function (offset = 0) { needRoom(this, offset, size); return readNumber(this, offset, size, little, signed); });
        define(`write${kind}${size * 8}${end}`, function (value, offset = 0) {
          value = +value;
          if (size === 1) checks.number(offset, 'offset');
          needFit(value, min, max, size);
          needRoom(this, offset, size);
          return writeNumber(this, value, offset, size, little);
        });
      }
    }
    for (const little of [true, false]) {
      const needSizeOf = (size) => { if (!(size >= 1 && size <= 6 && Number.isInteger(size))) throw badOffset(size, 6, 'byteLength'); };
      define(`read${kind}${little ? 'LE' : 'BE'}`, function (offset, size) {
        if (offset === undefined) throw checks.invalidType('offset', 'number', offset);
        needSizeOf(size);
        needRoom(this, offset, size);
        return readNumber(this, offset, size, little, signed);
      });
      define(`write${kind}${little ? 'LE' : 'BE'}`, function (value, offset, size) {
        needSizeOf(size);
        value = +value;
        if (size === 1) checks.number(offset, 'offset');
        needFit(value, ...limits(size), size);
        needRoom(this, offset, size);
        return writeNumber(this, value, offset, size, little);
      });
    }
  }
  const viewed = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const [name, type, size, min, max] of [['Float', 'Float32', 4], ['Double', 'Float64', 8], ['BigInt64', 'BigInt64', 8, -(2n ** 63n), 2n ** 63n - 1n], ['BigUInt64', 'BigUint64', 8, 0n, 2n ** 64n - 1n]]) {
    for (const end of ['LE', 'BE']) {
      define(`read${name}${end}`, function (offset = 0) { needRoom(this, offset, size); return viewed(this)[`get${type}`](offset, end === 'LE'); });
      define(`write${name}${end}`, function (value, offset = 0) {
        if (min === undefined) value = +value; else { needFit(value, min, max, size); if (typeof value !== 'bigint') throw new TypeError('Cannot mix BigInt and other types, use explicit conversions'); }
        needRoom(this, offset, size);
        viewed(this)[`set${type}`](offset, value, end === 'LE');
        return offset + size;
      });
    }
  }
}
Object.assign(internal, { Buffer, asBuffer, fromText, toText });
expose({ Buffer });
