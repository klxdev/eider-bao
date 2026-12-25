// URL and URLSearchParams. The engine's own parser does the work.
const PART = { href: 0, origin: 1, protocol: 2, username: 3, password: 4, host: 5, hostname: 6, port: 7, pathname: 8, search: 9, hash: 10 };
const isObject = (value) => (typeof value === 'object' && value !== null) || typeof value === 'function';

const usv = (value) => { if (typeof value === 'symbol') throw new TypeError('Cannot convert a Symbol value to a string'); return `${value}`.toWellFormed(); };
const decodeForm = (text) => {
  text = text.replaceAll('+', ' ');
  if (!text.includes('%')) return text;
  try { return decodeURIComponent(text); } catch {
    // Not valid as a whole: decode byte by byte.
    const bytes = __bao_encode(text), out = [];
    for (let i = 0; i < bytes.length; i++) {
      const byte = bytes[i] === 37 ? parseInt(/^[0-9a-f]{2}$/i.exec(String.fromCharCode(bytes[i + 1], bytes[i + 2]))?.[0], 16) : NaN;
      out.push(byte >= 0 ? byte : bytes[i]);
      if (byte >= 0) i += 2;
    }
    return __bao_decode(new Uint8Array(out), false);
  }
};
const encodeForm = (text) => encodeURIComponent(text.toWellFormed())
  .replace(/%20|[!'()~]/g, (c) => (c === '%20' ? '+' : `%${c.charCodeAt(0).toString(16).toUpperCase()}`));

const wrongThis = (name) => checks.make(TypeError, 'ERR_INVALID_THIS', `Value of "this" must be of type ${name}`);
// The iterators of Headers, FormData and URLSearchParams see what changes while they run.
const listIterator = (name) => {
  const lists = new WeakMap(), rest = (it) => it.read().slice(it.at).map(it.pick), prototype = Object.create(Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())), {
    next: { value: function next() {
      const it = lists.get(this);
      if (!it) throw wrongThis(`${name}Iterator`);
      const list = it.read();
      return it.at < list.length ? { value: it.pick(list[it.at++]), done: false } : { value: undefined, done: true };
    }, writable: true, enumerable: true, configurable: true },
    [Symbol.toStringTag]: { value: `${name} Iterator`, configurable: true },
    [Symbol.for('nodejs.util.inspect.custom')]: { value: function (depth, options, inspect) {
      const it = lists.get(this);
      return !it ? this : depth < 0 ? '[Object]' : listed(`${name} Iterator {`, rest(it).map((one) => inspect(one, options)), options, '  }');
    }, writable: true, configurable: true },
  });
  return (read, pick) => { const iterator = Object.create(prototype); lists.set(iterator, { read, pick, at: 0 }); return iterator; };
};
const listed = (start, items, { breakLength = 80 }, none) => {
  if (!items.length) return start + none;
  const long = items.reduce((sum, item) => sum + item.length + 2, -2) > breakLength || items.some((item) => item.includes('\n'));
  return long ? `${start}\n  ${items.join(',\n  ')} }` : `${start} ${items.join(', ')} }`;
};
const pairOf = ([name, value]) => [name, value], nameOf = ([name]) => name, valueOf = ([, value]) => value;
const queryIterator = listIterator('URLSearchParams');

let attachParams, isURL;
class URLSearchParams {
  #list = []; #url = null;

  constructor(init = '') {
    if (isObject(init)) {
      const iterate = init[Symbol.iterator];
      if (iterate != null) {
        if (typeof iterate !== 'function') throw checks.make(TypeError, 'ERR_ARG_NOT_ITERABLE', 'Query pairs must be iterable');
        for (const pair of { [Symbol.iterator]: () => iterate.call(init) }) {
          const entry = isObject(pair) && typeof pair[Symbol.iterator] === 'function' ? [...pair] : [];
          if (entry.length !== 2) throw checks.make(TypeError, 'ERR_INVALID_TUPLE', 'Each query pair must be an iterable [name, value] tuple');
          this.#list.push(entry.map(usv));
        }
      } else {
        for (const key of Reflect.ownKeys(init)) {
          if (!Object.getOwnPropertyDescriptor(init, key)?.enumerable) continue;
          const name = usv(key), value = usv(init[key]), known = this.#list.find(([n]) => n === name);
          if (known) known[1] = value;
          else this.#list.push([name, value]);
        }
      }
    } else {
      this.#parse(usv(init));
    }
  }
  #parse(text) {
    if (text.startsWith('?')) text = text.slice(1);
    this.#list = text.split('&').filter(Boolean).map((part) => {
      const at = part.indexOf('=');
      return at < 0 ? [decodeForm(part), ''] : [decodeForm(part.slice(0, at)), decodeForm(part.slice(at + 1))];
    });
  }
  // The URL whose query this is, told of each change.
  static { attachParams = (params, text, changed) => { params.#url = null; params.#parse(text); params.#url = changed; }; }
  static #of(it, args, ...names) {
    if (!isObject(it) || !(#list in it)) throw wrongThis('URLSearchParams');
    if (args < names.length) throw checks.missing(...names);
    return it;
  }
  #changed() { this.#url?.(this.toString()); }

  get size() { return URLSearchParams.#of(this).#list.length; }
  append(name, value) { URLSearchParams.#of(this, arguments.length, 'name', 'value').#list.push([usv(name), usv(value)]); this.#changed(); }
  delete(name, value = undefined) {
    URLSearchParams.#of(this, arguments.length, 'name');
    name = usv(name);
    if (value !== undefined) value = usv(value);
    this.#list = this.#list.filter(([n, v]) => n !== name || (value !== undefined && v !== value));
    this.#changed();
  }
  get(name) { URLSearchParams.#of(this, arguments.length, 'name'); name = usv(name); return this.#list.find(([n]) => n === name)?.[1] ?? null; }
  getAll(name) { URLSearchParams.#of(this, arguments.length, 'name'); name = usv(name); return this.#list.filter(([n]) => n === name).map(([, v]) => v); }
  has(name, value = undefined) {
    URLSearchParams.#of(this, arguments.length, 'name');
    name = usv(name);
    if (value !== undefined) value = usv(value);
    return this.#list.some(([n, v]) => n === name && (value === undefined || v === value));
  }
  set(name, value) {
    URLSearchParams.#of(this, arguments.length, 'name', 'value');
    name = usv(name);
    value = usv(value);
    const first = this.#list.find(([n]) => n === name);
    if (first) {
      first[1] = value;
      this.#list = this.#list.filter((entry) => entry === first || entry[0] !== name);
    } else {
      this.#list.push([name, value]);
    }
    this.#changed();
  }
  sort() { URLSearchParams.#of(this).#list.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)); this.#changed(); }
  forEach(callback, self = undefined) {
    URLSearchParams.#of(this);
    checks.function(callback, 'callback');
    for (let i = 0; i < this.#list.length; i++) callback.call(self, this.#list[i][1], this.#list[i][0], this);
  }
  entries() { URLSearchParams.#of(this); return queryIterator(() => this.#list, pairOf); }
  keys() { URLSearchParams.#of(this); return queryIterator(() => this.#list, nameOf); }
  values() { URLSearchParams.#of(this); return queryIterator(() => this.#list, valueOf); }
  toString() { return URLSearchParams.#of(this).#list.map(([name, value]) => `${encodeForm(name)}=${encodeForm(value)}`).join('&'); }
  [Symbol.for('nodejs.util.inspect.custom')](depth, options, inspect) {
    URLSearchParams.#of(this);
    if (depth < 0) return '[Object]';
    return listed('URLSearchParams {', this.#list.map(([name, value]) => `${inspect(name, options)} => ${inspect(value, options)}`), options, '}');
  }
  get [Symbol.toStringTag]() { return 'URLSearchParams'; }
}
Object.defineProperty(URLSearchParams.prototype, Symbol.iterator, { value: URLSearchParams.prototype.entries, writable: true, configurable: true });
// What programs can list, as Web IDL has it.
const listable = (target, names) => { for (const name of names) Object.defineProperty(target, name, { enumerable: true }); };
listable(URLSearchParams.prototype, ['size', 'append', 'delete', 'get', 'getAll', 'has', 'set', 'sort', 'forEach', 'entries', 'keys', 'values', 'toString']);

class URL {
  #parts; #params;

  constructor(url, base = undefined) {
    if (!arguments.length) throw checks.missing('url');
    this.#parts = __bao_url(String(url), base === undefined ? undefined : String(base));
    if (!this.#parts) throw Object.assign(checks.make(TypeError, 'ERR_INVALID_URL', 'Invalid URL'), { input: String(url) }, base !== undefined && { base: String(base) });
  }
  static canParse(url, base = undefined) { if (!arguments.length) throw checks.missing('url'); return __bao_url(String(url), base === undefined ? undefined : String(base)) !== null; }
  static parse(url, base = undefined) { if (!arguments.length) throw checks.missing('url'); return URL.canParse(url, base) ? new URL(url, base) : null; }

  static {
    for (const [name, i] of Object.entries(PART)) {
      Object.defineProperty(this.prototype, name, {
        enumerable: true, configurable: true,
        get: Object.getOwnPropertyDescriptor({ get [name]() { return URL.#of(this, name === 'href' || name === 'search').#parts[i]; } }, name).get,
        set: name === 'origin' ? undefined : Object.getOwnPropertyDescriptor({ set [name](value) {
          URL.#of(this);
          if (name === 'href') this.#parts = new URL(value).#parts;
          else {
            value = `${value}`;
            if (name === 'port') {
              value = value.replace(/[\t\n\r]/g, '');
              if (parseInt(value, 10) > 65535) return;
            } else if (name.startsWith('host') && value.includes('\\') && !/^(?:https?|wss?|ftp|file):/.test(this.#parts[0])) return;
            this.#parts = __bao_url_set(this.#parts[0], i, value);
          }
          if (this.#params && (name === 'href' || name === 'search')) this.#attach();
        } }, name).set,
      });
    }
  }
  static #of(it, method) {
    if (!isObject(it) || !(#parts in it)) throw new TypeError(method ? 'Receiver must be an instance of class URL' : 'Cannot read private member #context from an object whose class did not declare it');
    return it;
  }
  #attach() {
    attachParams(this.#params, this.#parts[PART.search], (query) => {
      this.#parts = __bao_url_set(this.#parts[0], PART.search, query);
    });
  }
  get searchParams() {
    URL.#of(this);
    if (!this.#params) {
      this.#params = new URLSearchParams();
      this.#attach();
    }
    return this.#params;
  }
  static { isURL = (value) => #parts in value; }
  [Symbol.for('nodejs.util.inspect.custom')](depth, options, inspect) {
    if (!isObject(this) || !(#parts in this)) throw wrongThis('URL');
    if (typeof depth === 'number' && depth < 0) return this;
    const { href, origin, protocol, username, password, host, hostname, port, pathname, search, searchParams, hash } = this, name = this.constructor?.name || 'URL';
    return `${name} ${inspect({ href, origin, protocol, username, password, host, hostname, port, pathname, search, searchParams, hash }, options)}`;
  }
  toString() { return URL.#of(this, true).#parts[0]; }
  toJSON() { return URL.#of(this, true).#parts[0]; }
  get [Symbol.toStringTag]() { return 'URL'; }
}
listable(URL.prototype, ['searchParams', 'toString', 'toJSON']);
listable(URL, ['canParse', 'parse']);
expose({ URL, URLSearchParams });
