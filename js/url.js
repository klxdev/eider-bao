// URL and URLSearchParams. The engine's own parser does the work.
const PART = { href: 0, origin: 1, protocol: 2, username: 3, password: 4, host: 5, hostname: 6, port: 7, pathname: 8, search: 9, hash: 10 };
const isObject = (value) => (typeof value === 'object' && value !== null) || typeof value === 'function';

const usv = (value) => `${value}`.toWellFormed();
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

class URLSearchParams {
  #list = []; #url = null;

  constructor(init = '') {
    if (isObject(init)) {
      if (init[Symbol.iterator] != null) {
        for (const pair of init) {
          const entry = [...pair];
          if (entry.length !== 2) throw new TypeError('URLSearchParams: each entry must have a name and a value');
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
  static attach(params, text, changed) {
    params.#url = null;
    params.#parse(text);
    params.#url = changed;
  }
  #changed() { this.#url?.(this.toString()); }

  get size() { return this.#list.length; }
  append(name, value) { this.#list.push([usv(name), usv(value)]); this.#changed(); }
  delete(name, value) {
    this.#list = this.#list.filter(([n, v]) => n !== usv(name) || (value !== undefined && v !== usv(value)));
    this.#changed();
  }
  get(name) { return this.#list.find(([n]) => n === usv(name))?.[1] ?? null; }
  getAll(name) { return this.#list.filter(([n]) => n === usv(name)).map(([, v]) => v); }
  has(name, value) { return this.#list.some(([n, v]) => n === usv(name) && (value === undefined || v === usv(value))); }
  set(name, value) {
    const first = this.#list.find(([n]) => n === usv(name));
    if (first) {
      first[1] = usv(value);
      this.#list = this.#list.filter((entry) => entry === first || entry[0] !== usv(name));
    } else {
      this.#list.push([usv(name), usv(value)]);
    }
    this.#changed();
  }
  sort() { this.#list.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)); this.#changed(); }
  forEach(callback, self) { for (const [name, value] of this.#list) callback.call(self, value, name, this); }
  *entries() { for (let i = 0; i < this.#list.length; i++) yield [...this.#list[i]]; }
  *keys() { for (let i = 0; i < this.#list.length; i++) yield this.#list[i][0]; }
  *values() { for (let i = 0; i < this.#list.length; i++) yield this.#list[i][1]; }
  toString() { return this.#list.map(([name, value]) => `${encodeForm(name)}=${encodeForm(value)}`).join('&'); }
  get [Symbol.toStringTag]() { return 'URLSearchParams'; }
}
Object.defineProperty(URLSearchParams.prototype, Symbol.iterator, { value: URLSearchParams.prototype.entries, writable: true, configurable: true });
const attachParams = URLSearchParams.attach;
delete URLSearchParams.attach;

class URL {
  #parts; #params;

  constructor(url, base) {
    this.#parts = __bao_url(String(url), base === undefined ? undefined : String(base));
    if (!this.#parts) throw Object.assign(new TypeError('Invalid URL'), { code: 'ERR_INVALID_URL', input: String(url) });
  }
  static canParse(url, base) { return __bao_url(String(url), base === undefined ? undefined : String(base)) !== null; }
  static parse(url, base) { return URL.canParse(url, base) ? new URL(url, base) : null; }

  static {
    for (const [name, i] of Object.entries(PART)) {
      Object.defineProperty(this.prototype, name, {
        enumerable: true, configurable: true,
        get() { return this.#parts[i]; },
        set: name === 'origin' ? undefined : function (value) {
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
        },
      });
    }
  }
  #attach() {
    attachParams(this.#params, this.#parts[PART.search], (query) => {
      this.#parts = __bao_url_set(this.#parts[0], PART.search, query);
    });
  }
  get searchParams() {
    if (!this.#params) {
      this.#params = new URLSearchParams();
      this.#attach();
    }
    return this.#params;
  }
  toString() { return this.#parts[0]; }
  toJSON() { return this.#parts[0]; }
  get [Symbol.toStringTag]() { return 'URL'; }
}
expose({ URL, URLSearchParams });
