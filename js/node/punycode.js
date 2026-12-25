// node:punycode: names of domains with other letters than ASCII's (RFC 3492).
const BASE = 36, LOW = 1, HIGH = 26, SKEW = 38, DAMP = 700, FIRST_BIAS = 72, FIRST = 128, MOST = 0x7fffffff;
const failure = (text) => new RangeError(text);
const DOTS = /[\u3002\uff0e\uff61]/g;
const eachLabel = (domain, change) => {
  const at = domain.lastIndexOf('@') + 1; // an address of e-mail: only what is after the @
  return domain.slice(0, at) + domain.slice(at).replace(DOTS, '.').split('.').map(change).join('.');
};
const adapt = (delta, points, first) => {
  let k = 0;
  delta = first ? Math.floor(delta / DAMP) : delta >> 1;
  delta += Math.floor(delta / points);
  for (; delta > (BASE - LOW) * HIGH >> 1; k += BASE) delta = Math.floor(delta / (BASE - LOW));
  return Math.floor(k + (BASE - LOW + 1) * delta / (delta + SKEW));
};
const limit = (k, bias) => (k <= bias ? LOW : k >= bias + HIGH ? HIGH : k - bias);
const ucs2 = {
  decode: (text) => Array.from(text, (one) => one.codePointAt(0)),
  encode: (points) => String.fromCodePoint(...points),
};
const digitOf = (unit) => (unit >= 0x30 && unit < 0x3a ? unit - 22 : unit >= 0x41 && unit < 0x5b ? unit - 0x41 : unit >= 0x61 && unit < 0x7b ? unit - 0x61 : BASE);
const decode = (text) => {
  const end = Math.max(0, text.lastIndexOf('-')), out = [];
  for (let i = 0; i < end; i++) { if (text.charCodeAt(i) >= 0x80) throw failure('Illegal input >= 0x80 (not a basic code point)'); out.push(text.charCodeAt(i)); }
  let n = FIRST, i = 0, bias = FIRST_BIAS;
  for (let at = end > 0 ? end + 1 : 0; at < text.length;) {
    const before = i;
    for (let weight = 1, k = BASE; ; k += BASE) {
      if (at >= text.length) throw failure('Invalid input');
      const digit = digitOf(text.charCodeAt(at++)), most = limit(k, bias);
      if (digit >= BASE) throw failure('Invalid input');
      if (digit > Math.floor((MOST - i) / weight)) throw failure('Overflow: input needs wider integers to process');
      i += digit * weight;
      if (digit < most) break;
      weight *= BASE - most;
      if (weight > MOST) throw failure('Overflow: input needs wider integers to process');
    }
    const count = out.length + 1;
    bias = adapt(i - before, count, before === 0);
    n += Math.floor(i / count);
    i %= count;
    if (n > 0x10ffff) throw failure('Invalid input');
    out.splice(i++, 0, n);
  }
  return ucs2.encode(out);
};
const letter = (digit) => String.fromCharCode(digit < 26 ? digit + 0x61 : digit + 22);
const encode = (text) => {
  const points = ucs2.decode(text), basic = points.filter((one) => one < 0x80);
  let out = String.fromCharCode(...basic), n = FIRST, delta = 0, bias = FIRST_BIAS, done = basic.length;
  if (done) out += '-';
  while (done < points.length) {
    const next = Math.min(...points.filter((one) => one >= n));
    if (next - n > Math.floor((MOST - delta) / (done + 1))) throw failure('Overflow: input needs wider integers to process');
    delta += (next - n) * (done + 1);
    n = next;
    for (const point of points) {
      if (point < n) delta++;
      if (point !== n) continue;
      let rest = delta;
      for (let k = BASE; ; k += BASE) {
        const most = limit(k, bias);
        if (rest < most) break;
        out += letter(most + (rest - most) % (BASE - most));
        rest = Math.floor((rest - most) / (BASE - most));
      }
      out += letter(rest);
      bias = adapt(delta, done + 1, done === basic.length);
      delta = 0;
      done++;
    }
    delta++;
    n++;
  }
  return out;
};
module.exports = {
  version: '2.1.0', ucs2, decode, encode,
  toASCII: (domain) => eachLabel(domain, (label) => (/[^\0-\x7f]/.test(label) ? `xn--${encode(label)}` : label)),
  toUnicode: (domain) => eachLabel(domain, (label) => (/^xn--/.test(label) ? decode(label.slice(4).toLowerCase()) : label)),
};
