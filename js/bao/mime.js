// util.MIMEType and util.MIMEParams (the MIME Sniffing standard).
const { check } = globalThis.__bao_internal;
const TOKEN = /[^!#$%&'*+\-.^_`|~\dA-Za-z]/, QUOTED = /[^\t\x20-\x7e\x80-\xff]/, SPACE = '[\\t\\n\\r ]';
const FRONT = new RegExp(`^${SPACE}+`), BACK = new RegExp(`${SPACE}+$`);
const lower = (text) => text.replace(/[A-Z]+/g, (part) => part.toLowerCase());
const wrong = (what, text, at) => check.make(TypeError, 'ERR_INVALID_MIME_SYNTAX', `The MIME syntax for a ${what} in "${text}" is invalid${at < 0 ? '' : ` at ${at}`}`);
const checked = (what, value, pattern = TOKEN) => {
  const at = value.search(pattern);
  if (at >= 0 || (!value && pattern === TOKEN)) throw wrong(what, value, at);
  return value;
};

// What follows the first `;`. Those that are not as they should be are left out.
const readParameters = (text, found) => {
  let at = 0;
  while (at < text.length) {
    let end = at;
    while (end < text.length && text[end] !== ';' && text[end] !== '=') end++;
    const name = lower(text.slice(at, end).replace(FRONT, ''));
    at = end + 1;
    if (text[end] !== '=' || at >= text.length) continue;
    let value = '', quoted = text[at] === '"';
    if (quoted) {
      for (at++; at < text.length && text[at] !== '"'; at++) value += text[at] === '\\' ? (++at < text.length ? text[at] : '\\') : text[at];
      while (at < text.length && text[at] !== ';') at++;
    } else {
      const start = at;
      while (at < text.length && text[at] !== ';') at++;
      value = text.slice(start, at).replace(BACK, '');
    }
    at++;
    if ((value || quoted) && name && !TOKEN.test(name) && !QUOTED.test(value) && !found.has(name)) found.set(name, value);
  }
  return found;
};

class MIMEParams {
  #all = new Map();
  static read(text) { const params = new MIMEParams(); readParameters(text, params.#all); return params; }
  delete(name) { this.#all.delete(lower(`${name}`)); }
  get(name) { return this.#all.get(lower(`${name}`)) ?? null; }
  has(name) { return this.#all.has(lower(`${name}`)); }
  set(name, value) {
    name = lower(`${name}`);
    value = `${value}`;
    checked('parameter name', name);
    this.#all.set(name, checked('parameter value', value, QUOTED));
  }
  *entries() { yield* this.#all.entries(); }
  *keys() { yield* this.#all.keys(); }
  *values() { yield* this.#all.values(); }
  toString() { return [...this.#all].map(([name, value]) => `${name}=${value && !TOKEN.test(value) ? value : `"${value.replace(/["\\]/g, '\\$&')}"`}`).join(';'); }
}
const { read } = MIMEParams, { toString: paramsText } = MIMEParams.prototype;
delete MIMEParams.read;
const hidden = (target, name, value) => Object.defineProperty(target, name, { value, writable: true, configurable: true });
hidden(MIMEParams.prototype, Symbol.iterator, MIMEParams.prototype.entries);
hidden(MIMEParams.prototype, 'toJSON', paramsText);

const split = (text) => {
  const whole = text.replace(FRONT, ''), slash = whole.indexOf('/'), type = slash < 0 ? whole : whole.slice(0, slash);
  const badType = type.search(TOKEN);
  if (!type || badType >= 0 || slash < 0) return { error: wrong('type', text, badType) };
  const end = whole.indexOf(';', slash), subtype = whole.slice(slash + 1, end < 0 ? undefined : end).replace(BACK, ''), badSubtype = subtype.search(TOKEN);
  if (!subtype || badSubtype >= 0) return { error: wrong('subtype', text, badSubtype) };
  return { type: lower(type), subtype: lower(subtype), rest: end < 0 ? '' : whole.slice(end + 1).replace(BACK, '') };
};
class MIMEType {
  #type; #subtype; #params;
  constructor(text) {
    const { error, type, subtype, rest } = split(`${text}`);
    if (error) throw error;
    this.#type = type;
    this.#subtype = subtype;
    this.#params = read(rest);
  }
  static parse(text) { text = `${text}`; return split(text).error ? null : new MIMEType(text); }
  get type() { return this.#type; }
  set type(value) { this.#type = lower(checked('type', `${value}`)); }
  get subtype() { return this.#subtype; }
  set subtype(value) { this.#subtype = lower(checked('subtype', `${value}`)); }
  get essence() { return `${this.#type}/${this.#subtype}`; }
  get params() { return this.#params; }
  toString() { const params = paramsText.call(this.#params); return params ? `${this.essence};${params}` : this.essence; }
}
hidden(MIMEType.prototype, 'toJSON', MIMEType.prototype.toString);
module.exports = { MIMEType, MIMEParams };
