// node:string_decoder: text from pieces of bytes that may be cut inside a character.
const normal = (encoding = 'utf8') => {
  const name = String(encoding ?? 'utf8').toLowerCase();
  if (!Buffer.isEncoding(name)) throw Object.assign(new TypeError(`Unknown encoding: ${encoding}`), { code: 'ERR_UNKNOWN_ENCODING' });
  return { 'utf-8': 'utf8', ucs2: 'utf16le', 'ucs-2': 'utf16le', 'utf-16le': 'utf16le', binary: 'latin1' }[name] ?? name;
};
class Decoder {
  constructor(encoding) {
    this.encoding = normal(encoding);
    this.rest = Buffer.alloc(0);
    if (this.encoding === 'utf8') this.utf8 = new TextDecoder('utf-8', { ignoreBOM: true });
  }
  write(bytes) {
    if (typeof bytes === 'string') return bytes;
    if (this.utf8) return this.utf8.decode(bytes, { stream: true });
    const unit = { utf16le: 2, base64: 3, base64url: 3 }[this.encoding] ?? 1;
    if (unit === 1) return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(this.encoding);
    const all = Buffer.concat([this.rest, bytes]);
    let whole = all.length - (all.length % unit);
    // A surrogate pair stays together.
    if (unit === 2 && whole >= 2 && (all[whole - 1] & 0xfc) === 0xd8) whole -= 2;
    this.rest = all.subarray(whole);
    return all.toString(this.encoding, 0, whole);
  }
  end(bytes) {
    let out = bytes === undefined ? '' : this.write(bytes);
    if (this.utf8) out += this.utf8.decode();
    else if (this.rest.length) out += this.rest.toString(this.encoding);
    this.rest = Buffer.alloc(0);
    return out;
  }
}
function StringDecoder(encoding) { return new.target ? Reflect.construct(Decoder, [encoding], new.target) : Object.setPrototypeOf(Object.assign(this ?? {}, new Decoder(encoding)), Decoder.prototype); }
StringDecoder.prototype = Decoder.prototype;
module.exports = { StringDecoder };
