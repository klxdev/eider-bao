// node:querystring
const { check } = globalThis.__bao_internal;
const HEX = Array.from({ length: 256 }, (_, i) => `%${i.toString(16).toUpperCase().padStart(2, '0')}`);
const escape = (text) => {
  text = typeof text === 'object' ? String(text) : `${text}`;
  try { return encodeURIComponent(text); } catch { /* half of a pair, which Node joins with whatever comes next */ }
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0xd800 || unit > 0xdfff) { out += encodeURIComponent(text[i]); continue; }
    if (++i >= text.length) throw check.make(URIError, 'ERR_INVALID_URI', 'URI malformed');
    const point = 0x10000 + ((unit & 0x3ff) << 10 | (text.charCodeAt(i) & 0x3ff));
    for (const byte of [0xf0 | point >> 18, 0x80 | (point >> 12 & 63), 0x80 | (point >> 6 & 63), 0x80 | (point & 63)]) out += HEX[byte];
  }
  return out;
};
const unescapeBuffer = (text, spaces) => Buffer.from(`${text}`.replace(spaces ? /%[0-9a-f]{2}|\+/gi : /%[0-9a-f]{2}/gi, (one) => (one === '+' ? ' ' : String.fromCharCode(parseInt(one.slice(1), 16)))), 'latin1');
const unescape = (text, spaces) => { try { return decodeURIComponent(text); } catch { return unescapeBuffer(text, spaces).toString(); } };
const plain = (value) => (typeof value === 'string' ? value : typeof value === 'number' ? (Number.isFinite(value) ? `${value}` : '') : typeof value === 'bigint' || typeof value === 'boolean' ? `${value}` : '');
const stringify = (object, separator, equals, options) => {
  if (object === null || typeof object !== 'object') return '';
  separator ||= '&';
  equals ||= '=';
  const encode = typeof options?.encodeURIComponent === 'function' ? options.encodeURIComponent : module.exports.escape;
  return Object.keys(object).flatMap((key) => {
    const value = object[key], name = `${encode(plain(key))}${equals}`;
    return Array.isArray(value) ? value.map((one) => name + encode(plain(one))) : [name + encode(plain(value))];
  }).join(separator);
};
const parse = (text, separator, equals, options) => {
  const out = Object.create(null);
  if (typeof text !== 'string' || !text) return out;
  separator = separator ? `${separator}` : '&';
  equals = equals ? `${equals}` : '=';
  const own = typeof options?.decodeURIComponent === 'function' ? options.decodeURIComponent : module.exports.unescape, custom = own !== unescape;
  const decode = (part) => {
    part = part.replaceAll('+', custom ? '%20' : ' ');
    if (!custom && !/%[0-9a-f]{2}/i.test(part)) return part;
    try { return own(part); } catch { return unescape(part, true); }
  };
  let parts = text.split(separator);
  const most = typeof options?.maxKeys === 'number' ? options.maxKeys : 1000;
  if (most > 0 && most < parts.length) parts = parts.slice(0, most);
  for (const part of parts) {
    if (!part) continue;
    const at = part.indexOf(equals), key = decode(at < 0 ? part : part.slice(0, at)), value = at < 0 ? '' : decode(part.slice(at + equals.length));
    if (!(key in out)) out[key] = value;
    else if (Array.isArray(out[key])) out[key].push(value);
    else out[key] = [out[key], value];
  }
  return out;
};
module.exports = { unescapeBuffer, unescape, escape, stringify, encode: stringify, parse, decode: parse };
