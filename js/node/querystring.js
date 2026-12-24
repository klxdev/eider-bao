// node:querystring
const escape = (text) => encodeURIComponent(String(text)).replace(/[!'()*]/g, (c) => c);
const unescape = (text) => {
  try { return decodeURIComponent(text); } catch { return Buffer.from(text.replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))), 'latin1').toString(); }
};
const plain = (value) => (['string', 'number', 'bigint', 'boolean'].includes(typeof value) ? String(value) : '');
const stringify = (object, separator = '&', equals = '=', options) => {
  if (object === null || typeof object !== 'object') return '';
  const encode = options?.encodeURIComponent ?? module.exports.escape;
  return Object.entries(object).flatMap(([key, value]) => (Array.isArray(value) ? value : [value]).map((one) => `${encode(key)}${equals}${encode(plain(one))}`)).join(separator);
};
const parse = (text, separator = '&', equals = '=', options) => {
  const out = Object.create(null), decode = options?.decodeURIComponent ?? module.exports.unescape;
  if (typeof text !== 'string' || !text) return out;
  let parts = text.split(separator);
  const most = options?.maxKeys ?? 1000;
  if (most > 0) parts = parts.slice(0, most);
  for (const part of parts) {
    if (!part) continue;
    const at = part.indexOf(equals), clean = (s) => decode(s.replaceAll('+', ' '));
    const key = clean(at < 0 ? part : part.slice(0, at)), value = at < 0 ? '' : clean(part.slice(at + equals.length));
    if (!(key in out)) out[key] = value;
    else if (Array.isArray(out[key])) out[key].push(value);
    else out[key] = [out[key], value];
  }
  return out;
};
module.exports = { stringify, parse, escape, unescape, encode: stringify, decode: parse };
