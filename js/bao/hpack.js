// bao:hpack: the compression of HTTP/2's headers (RFC 7541), for node:http2. Names and values are
// strings of one byte for each character.
const STATIC = `
  :authority :method=GET :method=POST :path=/ :path=/index.html :scheme=http
  :scheme=https :status=200 :status=204 :status=206 :status=304 :status=400
  :status=404 :status=500 accept-charset accept-encoding=gzip,_deflate accept-language accept-ranges
  accept access-control-allow-origin age allow authorization cache-control
  content-disposition content-encoding content-language content-length content-location content-range
  content-type cookie date etag expect expires
  from host if-match if-modified-since if-none-match if-range
  if-unmodified-since last-modified link location max-forwards proxy-authenticate
  proxy-authorization range referer refresh retry-after server
  set-cookie strict-transport-security transfer-encoding user-agent vary via
  www-authenticate
`.trim().split(/\s+/).map((one) => { const at = one.indexOf('='); return at < 0 ? [one, ''] : [one.slice(0, at), one.slice(at + 1).replaceAll('_', ' ')]; });
const sizeOf = (name, value) => name.length + value.length + 32;

// The Huffman code is canonical: the lengths of the codes, for each byte and the end, say it all.
const LENGTHS = Array.from('=GLLLLLLLHNLLNLLLLLLLLNLLLLLLLLL6::<=68;::8;8666555666666678?6<:=67777777777777777777777878=C=>6?56565666577666567655677777?;>=LDFDDFFFGFGGGGGHGHHFGHGGGGEFGFGGHFEDFFGGEGFFHEFGGEEFEGFGGDFFFGFFGJJDCFGFIJJJKKJHICEJKKJKHEEJJLKKKDHDEFEEGFFIIHHJGJKJJKKKKKLKKKKKJN', (letter) => letter.charCodeAt(0) - 48);
const CODES = new Uint32Array(257);
// For decoding, a tree: two entries for each node, one for each bit. An entry is another node, or
// 0x8000 and the byte.
const TREE = new Uint16Array(1024);
{
  let code = 0, nodes = 1;
  for (let length = 1; length <= 30; length++, code *= 2) for (let byte = 0; byte < 257; byte++) if (LENGTHS[byte] === length) {
    CODES[byte] = code;
    let node = 0;
    for (let bit = length - 1; bit >= 0; bit--) {
      const at = node * 2 + ((code >>> bit) & 1);
      if (bit === 0) TREE[at] = 0x8000 | byte;
      else node = TREE[at] ||= nodes++;
    }
    code++;
  }
}
const huffmanLength = (text) => { let bits = 0; for (let i = 0; i < text.length; i++) bits += LENGTHS[text.charCodeAt(i)]; return (bits + 7) >>> 3; };
const putHuffman = (out, text) => {
  let held = 0, bits = 0;
  const put = (value, count) => { // up to 16 bits
    held = (held << count) | value;
    for (bits += count; bits >= 8; bits -= 8) out.push((held >>> (bits - 8)) & 255);
    held &= (1 << bits) - 1;
  };
  for (let i = 0; i < text.length; i++) {
    const byte = text.charCodeAt(i), length = LENGTHS[byte], code = CODES[byte];
    if (length > 16) { put(code >>> 16, length - 16); put(code & 0xffff, 16); } else put(code, length);
  }
  if (bits) put((1 << (8 - bits)) - 1, 8 - bits);
};
const wrong = (message) => { throw new Error(`hpack: ${message}`); };
const readHuffman = (bytes, from, to) => {
  let node = 0, text = '', depth = 0, ones = true;
  for (let i = from; i < to; i++) for (let bit = 7; bit >= 0; bit--) {
    const one = (bytes[i] >>> bit) & 1, next = TREE[node * 2 + one];
    depth++;
    ones &&= one === 1;
    if (!(next & 0x8000)) { node = next; continue; }
    if ((next & 0x7fff) === 256) wrong('the end is in a text');
    text += String.fromCharCode(next & 255);
    node = depth = 0;
    ones = true;
  }
  if (depth > 7 || !ones) wrong('the padding of a text is not valid');
  return text;
};

const putInteger = (out, bits, flags, value) => {
  const most = (1 << bits) - 1;
  if (value < most) return void out.push(flags | value);
  out.push(flags | most);
  for (value -= most; value >= 128; value = Math.floor(value / 128)) out.push((value % 128) | 128);
  out.push(value);
};
const putText = (out, text) => {
  const short = huffmanLength(text);
  if (short < text.length) { putInteger(out, 7, 128, short); putHuffman(out, text); return; }
  putInteger(out, 7, 0, text.length);
  for (let i = 0; i < text.length; i++) out.push(text.charCodeAt(i));
};

// What was sent before, the latest first.
class Table {
  entries = []; size = 0;
  constructor(limit) { this.limit = limit; }
  add(name, value) {
    const size = sizeOf(name, value);
    this.shrink(this.limit - size);
    if (size > this.limit) return;
    this.entries.unshift([name, value]);
    this.size += size;
  }
  shrink(limit) {
    while (this.size > limit && this.entries.length) this.size -= sizeOf(...this.entries.pop());
  }
  setLimit(limit) { this.limit = limit; this.shrink(limit); }
}
const EXACT = new Map(), NAMED = new Map();
STATIC.forEach(([name, value], i) => { EXACT.set(`${name}\0${value}`, i + 1); if (!NAMED.has(name)) NAMED.set(name, i + 1); });
// These are never kept in a table, so that no one can guess them by the size of what is sent; nor are short cookies.
const SECRET = new Set(['authorization', 'proxy-authorization']);
// Those whose values are different each time.
const FLEETING = new Set([':path', 'content-length', 'date', 'etag', 'if-modified-since', 'if-none-match', 'last-modified', 'location']);

class Encoder {
  #table = new Table(4096); #smallest = -1;
  // The other side's SETTINGS_HEADER_TABLE_SIZE. It hears of a change with the next headers.
  setLimit(limit) {
    limit = Math.min(limit, 4096);
    if (limit === this.#table.limit) return;
    this.#smallest = this.#smallest < 0 ? limit : Math.min(this.#smallest, limit);
    this.#table.setLimit(limit);
  }
  get size() { return this.#table.size; }
  // `pairs`: [name, value, secret]
  encode(pairs) {
    const out = [], { entries, limit } = this.#table;
    if (this.#smallest >= 0) {
      if (this.#smallest < limit) putInteger(out, 5, 32, this.#smallest);
      putInteger(out, 5, 32, limit);
      this.#smallest = -1;
    }
    for (const [name, value, secret] of pairs) {
      const never = secret || SECRET.has(name) || (name === 'cookie' && value.length < 20);
      let exact = never ? undefined : EXACT.get(`${name}\0${value}`), named = NAMED.get(name);
      if (!exact) for (let i = 0; i < entries.length; i++) if (entries[i][0] === name) {
        named ??= i + 62;
        if (!never && entries[i][1] === value) { exact = i + 62; break; }
      }
      if (exact) { putInteger(out, 7, 128, exact); continue; }
      const kept = !never && !FLEETING.has(name) && sizeOf(name, value) <= limit;
      if (kept) putInteger(out, 6, 64, named ?? 0);
      else putInteger(out, 4, never ? 16 : 0, named ?? 0);
      if (!named) putText(out, name);
      putText(out, value);
      if (kept) this.#table.add(name, value);
    }
    return Buffer.from(out);
  }
}

class Decoder {
  #table = new Table(4096); #most = 4096;
  // What this side allows with its SETTINGS_HEADER_TABLE_SIZE.
  setLimit(limit) { this.#most = limit; if (this.#table.limit > limit) this.#table.setLimit(limit); }
  get size() { return this.#table.size; }
  // Answers [name, value, secret] for each. What is over `most` bytes is left out, and `tooLong` is set.
  decode(bytes, most = Infinity) {
    const pairs = [];
    let at = 0, total = 0;
    const integer = (bits) => {
      const top = (1 << bits) - 1;
      let value = bytes[at++] & top;
      if (value < top) return value;
      for (let scale = 1; ; scale *= 128) {
        if (at >= bytes.length || scale > 0x10000000) wrong('a number is cut short or too large');
        const byte = bytes[at++];
        value += (byte & 127) * scale;
        if (byte < 128) return value;
      }
    };
    const text = () => {
      if (at >= bytes.length) wrong('a text is missing');
      const huffman = bytes[at] & 128, length = integer(7), from = at;
      at += length;
      if (at > bytes.length) wrong('a text is cut short');
      return huffman ? readHuffman(bytes, from, at) : bytes.latin1Slice(from, at);
    };
    const entry = (i) => STATIC[i - 1] ?? this.#table.entries[i - 62] ?? wrong('there is no such entry');
    const put = (name, value, secret) => {
      total += sizeOf(name, value);
      if (total <= most) pairs.push([name, value, secret]); else pairs.tooLong = true;
    };
    while (at < bytes.length) {
      const first = bytes[at];
      if (first & 128) { const [name, value] = entry(integer(7)); put(name, value, false); continue; }
      if ((first & 0xe0) === 32) {
        const limit = integer(5);
        if (pairs.length || limit > this.#most) wrong('the size of the table is not valid');
        this.#table.setLimit(limit);
        continue;
      }
      const kept = (first & 0xc0) === 64, i = integer(kept ? 6 : 4), name = i ? entry(i)[0] : text(), value = text();
      if (kept) this.#table.add(name, value);
      put(name, value, !kept && (first & 16) !== 0);
    }
    return pairs;
  }
}
module.exports = { Encoder, Decoder };
