// node:string_decoder: text from pieces of bytes that may be cut inside a character.
const { check } = globalThis.__bao_internal;
const normal = (encoding) => {
  const name = String(encoding || 'utf8').toLowerCase();
  if (!Buffer.isEncoding(name)) throw check.make(TypeError, 'ERR_UNKNOWN_ENCODING', `Unknown encoding: ${encoding}`);
  return { 'utf-8': 'utf8', ucs2: 'utf16le', 'ucs-2': 'utf16le', 'utf-16le': 'utf16le', binary: 'latin1' }[name] ?? name;
};
const utf8 = new TextDecoder('utf-8', { ignoreBOM: true });
const lengthOf = (lead) => (lead >= 0xc2 && lead < 0xe0 ? 2 : lead >= 0xe0 && lead < 0xf0 ? 3 : lead >= 0xf0 && lead < 0xf8 ? 4 : 1);
// How many bytes at the end begin a character that more bytes could complete.
const unfinished = (bytes) => {
  const { length } = bytes;
  for (let back = 1; back <= 3 && back <= length; back++) {
    const lead = bytes[length - back];
    if ((lead & 0xc0) === 0x80) continue;
    if (lengthOf(lead) <= back) return 0;
    const second = back > 1 ? bytes[length - back + 1] : 0x80;
    // Some second bytes make it no character at all.
    if (back > 1 && ((lead === 0xe0 && second < 0xa0) || (lead === 0xed && second > 0x9f) || (lead === 0xf0 && second < 0x90) || (lead === 0xf4 && second > 0x8f))) return 0;
    return back;
  }
  return 0;
};
class Decoder {
  #rest = Buffer.alloc(0);
  constructor(encoding) { this.encoding = normal(encoding); }
  get lastChar() { return Buffer.concat([this.#rest], 4); }
  get lastTotal() {
    const rest = this.#rest;
    return !rest.length ? 0 : this.encoding === 'utf8' ? lengthOf(rest[0]) : this.encoding === 'utf16le' ? (rest.length > 1 ? 4 : 2) : 3;
  }
  get lastNeed() { return Math.max(0, this.lastTotal - this.#rest.length); }
  write(bytes) {
    if (typeof bytes === 'string') return bytes;
    check.view(bytes, 'buf');
    if (!(bytes instanceof Uint8Array)) bytes = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const unit = { utf16le: 2, base64: 3, base64url: 3, utf8: 0 }[this.encoding] ?? 1;
    if (unit === 1) return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(this.encoding);
    const all = this.#rest.length ? Buffer.concat([this.#rest, bytes]) : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let whole = all.length - (unit ? all.length % unit : unfinished(all));
    // A surrogate pair stays together, unless the bytes were cut inside its second half at once.
    if (unit === 2 && whole >= 2 && (whole === all.length || this.#rest.length > 1) && (all[whole - 1] & 0xfc) === 0xd8) whole -= 2;
    this.#rest = Buffer.from(all.subarray(whole)); // a copy: the program may use its bytes again
    return unit ? all.toString(this.encoding, 0, whole) : utf8.decode(all.subarray(0, whole));
  }
  static is(value) { return #rest in value; }
  end(bytes) {
    const out = bytes === undefined ? '' : this.write(bytes), rest = this.#rest;
    this.#rest = Buffer.alloc(0);
    return rest.length ? out + (this.encoding === 'utf8' ? '\ufffd' : rest.toString(this.encoding, 0, this.encoding === 'utf16le' ? rest.length & ~1 : rest.length)) : out;
  }
  text(bytes, from) { this.#rest = Buffer.alloc(0); return this.write(bytes.slice(from)); }
}
// Programs also call it without `new`, on an object of their own.
const made = new WeakMap(), isDecoder = Decoder.is;
delete Decoder.is;
function StringDecoder(encoding) {
  if (new.target) return Reflect.construct(Decoder, [encoding], new.target);
  const decoder = new Decoder(encoding), self = this ?? Object.create(StringDecoder.prototype);
  made.set(self, decoder);
  self.encoding = decoder.encoding;
  return self;
}
for (const name of ['write', 'end', 'text']) { const run = Decoder.prototype[name]; Decoder.prototype[name] = function (...args) {
  const decoder = made.get(this) ?? this;
  if (!isDecoder(decoder)) throw check.make(TypeError, 'ERR_INVALID_THIS', 'Value of "this" must be of type StringDecoder');
  return Reflect.apply(run, decoder, args);
}; }
for (const name of ['lastChar', 'lastTotal', 'lastNeed']) {
  const { get } = Object.getOwnPropertyDescriptor(Decoder.prototype, name);
  Object.defineProperty(Decoder.prototype, name, { get() { return Reflect.apply(get, made.get(this) ?? this, []); }, enumerable: true, configurable: true });
}
StringDecoder.prototype = Decoder.prototype;
Object.defineProperty(StringDecoder.prototype, 'constructor', { value: StringDecoder, writable: true, configurable: true });
module.exports = { StringDecoder };
