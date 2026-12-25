// URLPattern: each part of a URL against a pattern with :names, *, (regular expressions),
// {groups} and the modifiers ?, + and *.
const PARTS = ['protocol', 'username', 'password', 'hostname', 'port', 'pathname', 'search', 'hash'];
const DEFAULT_PORTS = { __proto__: null, http: '80', https: '443', ws: '80', wss: '443', ftp: '21' };
const escapeRegExp = (text) => text.replace(/[.+*?^${}()[\]|/\\]/g, '\\$&');
const patternFail = (message) => { throw new TypeError(`URLPattern: ${message}`); };
const NAME_START = /[\p{ID_Start}$_]/u, NAME_PART = /[\p{ID_Continue}$\u200c\u200d]/u;

// The tokens: { type, value }, where type is char, name, regexp, open, close, star, modifier or end.
const tokenize = (text, strict = true) => {
  const out = [], chars = [...text];
  for (let i = 0; i < chars.length;) {
    const start = i, c = chars[i++];
    const add = (type, value) => out.push({ type, value, at: chars.slice(0, start).join('').length });
    if (c === '*') add('star', c);
    else if (c === '+' || c === '?') add('modifier', c);
    else if (c === '{') add('open', c);
    else if (c === '}') add('close', c);
    else if (c === '\\') {
      if (i >= chars.length) { if (strict) patternFail('a backslash at the end'); add('char', c); } else add('escaped', chars[i++]);
    } else if (c === ':') {
      let name = '';
      while (i < chars.length && (name ? NAME_PART : NAME_START).test(chars[i])) name += chars[i++];
      if (name) add('name', name);
      else if (strict) patternFail('a colon without a name');
      else add('char', c);
    } else if (c === '(') {
      let depth = 1, body = '';
      while (i < chars.length) {
        const d = chars[i++];
        if (d === '\\') { body += d + (chars[i++] ?? ''); continue; }
        if (d === ')' && --depth === 0) break;
        if (d === '(') { depth++; if (chars[i] !== '?') patternFail('a capturing group inside a regular expression'); }
        body += d;
      }
      if (depth || !body || body.startsWith('?')) {
        if (strict) patternFail('a regular expression that is not valid');
        i = start + 1;
        add('char', c);
      } else add('regexp', body);
    } else add('char', c);
  }
  out.push({ type: 'end', value: '', at: text.length });
  return out;
};

// How literal text of each part is written in a URL.
const encoded = (part, text, protocol) => {
  if (!text) return text;
  const url = (value) => { try { return new URL(value); } catch { return patternFail(`${JSON.stringify(text)} cannot be in the ${part}`); } };
  switch (part) {
    case 'protocol': return url(`${text}://x`).protocol.slice(0, -1);
    case 'username': case 'password': { const u = url('http://x'); u[part] = text; return u[part]; }
    case 'hostname': if (/[\s#%/:<>?@\\^|]/.test(text) && !text.startsWith('[')) patternFail(`${JSON.stringify(text)} cannot be in the hostname`); return /[^\0-\x7f]/.test(text) ? url(`http://${text}`).hostname : text.toLowerCase();
    case 'port': if (!/^\d+$/.test(text) || Number(text) > 65535) patternFail(`${JSON.stringify(text)} is not a port`); return String(Number(text));
    case 'pathname': return protocol === 'opaque' ? text : url(`http://x/-${text}`).pathname.slice(2);
    case 'search': { const u = url('http://x'); u.search = text; return u.search.slice(1); }
    default: { const u = url('http://x'); u.hash = text; return u.hash.slice(1); }
  }
};

const parsePattern = (text, part, { delimiter = '', prefixes = '', ignoreCase = false, protocol } = {}) => {
  const tokens = tokenize(text), pieces = [], names = new Set();
  const segment = delimiter ? `[^${escapeRegExp(delimiter)}]+?` : '.+?';
  let at = 0, literal = '', unnamed = 0;
  const take = (type) => (tokens[at].type === type ? tokens[at++] : undefined);
  const modifier = () => (take('modifier') ?? take('star'))?.value ?? '';
  const flush = () => { if (literal) pieces.push({ text: encoded(part, literal, protocol), modifier: '' }); literal = ''; };
  const add = (prefix, name, regexp, star, suffix, mod) => {
    if (!name && !regexp && !star) {
      if (!mod) { literal += prefix; return; }
      flush();
      if (prefix) pieces.push({ text: encoded(part, prefix, protocol), modifier: mod });
      return;
    }
    flush();
    const source = star ? '.*' : regexp ? regexp.value === '.*' ? '.*' : regexp.value : segment;
    const key = name ? name.value : String(unnamed++);
    if (names.has(key)) patternFail(`the name ${key} is there twice`);
    names.add(key);
    pieces.push({ name: key, source, prefix: encoded(part, prefix, protocol), suffix: encoded(part, suffix, protocol), modifier: mod });
  };
  const plain = () => { let out = ''; for (let t; (t = take('char') ?? take('escaped'));) out += t.value; return out; };
  while (tokens[at].type !== 'end') {
    const char = take('char'), name = take('name'), regexp = take('regexp'), star = !name && !regexp ? take('star') : undefined;
    if (name || regexp || star) {
      let prefix = char?.value ?? '';
      if (prefix && !prefixes.includes(prefix)) { literal += prefix; prefix = ''; }
      add(prefix, name, regexp, star, '', modifier());
      continue;
    }
    const fixed = char ?? take('escaped');
    if (fixed) { literal += fixed.value; continue; }
    if (take('open')) {
      const prefix = plain(), inner = take('name'), pattern = take('regexp'), any = !inner && !pattern ? take('star') : undefined, suffix = plain();
      if (!take('close')) patternFail('a { without its }');
      if (!inner && !pattern && !any) add(prefix + suffix, undefined, undefined, undefined, '', modifier());
      else add(prefix, inner, pattern, any, suffix, modifier());
      continue;
    }
    patternFail(`unexpected ${JSON.stringify(tokens[at].value)} in ${JSON.stringify(text)}`);
  }
  flush();
  let source = '^';
  for (const p of pieces) {
    if (p.name === undefined) { source += p.modifier ? `(?:${escapeRegExp(p.text)})${p.modifier}` : escapeRegExp(p.text); continue; }
    const [before, after] = [escapeRegExp(p.prefix), escapeRegExp(p.suffix)];
    if (!before && !after) source += !p.modifier || p.modifier === '?' ? `(${p.source})${p.modifier}` : `((?:${p.source})${p.modifier})`;
    else if (!p.modifier || p.modifier === '?') source += `(?:${before}(${p.source})${after})${p.modifier}`;
    else source += `(?:${before}((?:${p.source})(?:${after}${before}(?:${p.source}))*)${after})${p.modifier === '*' ? '?' : ''}`;
  }
  let regexp;
  try { regexp = new RegExp(`${source}$`, ignoreCase ? 'vi' : 'v'); } catch (error) { patternFail(error.message); }
  return { text: normalized(pieces, segment, prefixes), regexp, names: [...names], hasRegExp: pieces.some((p) => p.name !== undefined && p.source !== '.*' && p.source !== segment) };
};
const escapePattern = (text) => text.replace(/[+*?:{}()\\]/g, '\\$&');
const normalized = (pieces, segment, prefixes) => pieces.map((p, i) => {
  if (p.name === undefined) return p.modifier ? `{${escapePattern(p.text)}}${p.modifier}` : escapePattern(p.text);
  const custom = !/^\d+$/.test(p.name), next = pieces[i + 1];
  const nextChar = next && (next.name === undefined ? !next.modifier && next.text[0] : next.prefix ? '' : /^\d+$/.test(next.name) ? '0' : '');
  let group = !!p.suffix || (!!p.prefix && (p.prefix.length > 1 || !prefixes.includes(p.prefix)));
  if (!group && custom && p.source === segment && !p.modifier && nextChar) group = NAME_PART.test(nextChar);
  if (!group && !p.prefix && i && pieces[i - 1].name === undefined && !pieces[i - 1].modifier && prefixes.includes(pieces[i - 1].text.at(-1)) && prefixes) group = true;
  let body = escapePattern(p.prefix) + (custom ? `:${p.name}` : '');
  if (p.source === '.*') body += custom || (i && pieces[i - 1].name !== undefined && !p.prefix && !group) ? '(.*)' : '*';
  else if (p.source === segment) body += custom ? '' : `(${segment})`;
  else body += `(${p.source})`;
  body += escapePattern(p.suffix);
  return (group ? `{${body}}` : body) + p.modifier;
}).join('');

// Splits a pattern written as one string into its parts.
const splitPattern = (text) => {
  const tokens = tokenize(text, false), out = {};
  let depth = 0, state = 'start', from = 0, i = 0;
  const char = (value, k = i) => (tokens[k]?.type === 'char' || tokens[k]?.type === 'escaped') && tokens[k].value === value;
  const isSearch = (k = i) => {
    if (char('?', k)) return true;
    if (tokens[k].type !== 'modifier' || tokens[k].value !== '?') return false;
    return !(k && ['name', 'regexp', 'close', 'star'].includes(tokens[k - 1].type)); // otherwise it is a modifier
  };
  const end = (part, next, skip) => { out[part] = text.slice(tokens[from].at, tokens[i].at); state = next; i += skip; from = i; };
  // With a protocol, or only a path, query or fragment?
  let colon = -1;
  for (let k = 0, d = 0; k < tokens.length; k++) {
    if (tokens[k].type === 'open') d++;
    else if (tokens[k].type === 'close') d--;
    else if (!d && char(':', k)) { colon = k; break; }
    else if (!d && (isSearch(k) || char('#', k) || (char('/', k) && k === 0))) break;
  }
  if (colon >= 0) {
    i = colon;
    out.protocol = text.slice(0, tokens[i].at);
    i++;
    const slashes = char('/') && char('/', i + 1);
    if (slashes) i += 2;
    from = i;
    let special = true;
    try { const { regexp } = parsePattern(out.protocol, 'protocol'); special = Object.keys(DEFAULT_PORTS).concat('file').some((name) => regexp.test(name)); } catch { /* reported later */ }
    state = slashes || special ? 'authority' : 'pathname';
    if (state === 'authority') {
      for (let k = i, d = 0; tokens[k].type !== 'end'; k++) {
        if (tokens[k].type === 'open') d++;
        else if (tokens[k].type === 'close') d--;
        else if (!d && (char('/', k) || isSearch(k) || char('#', k))) break;
        else if (!d && char('@', k)) {
          const split = tokens.findIndex((t, n) => n >= from && n < k && char(':', n));
          out.username = text.slice(tokens[from].at, tokens[split < 0 ? k : split].at);
          if (split >= 0) out.password = text.slice(tokens[split + 1].at, tokens[k].at);
          i = from = k + 1;
          break;
        }
      }
      state = 'hostname';
    }
  } else state = isSearch() ? (i = from = 1, 'search') : char('#') ? (i = from = 1, 'hash') : 'pathname';
  let bracket = 0;
  for (; tokens[i].type !== 'end';) {
    if (tokens[i].type === 'open') depth++;
    else if (tokens[i].type === 'close') depth--;
    else if (!depth) {
      if (state === 'hostname') {
        if (char('[')) bracket++; else if (char(']')) bracket--;
        else if (char(':') && !bracket) { end('hostname', 'port', 1); continue; }
      }
      if (state === 'hostname' || state === 'port') {
        if (char('/')) { end(state, 'pathname', 0); continue; }
      }
      if (state !== 'search' && state !== 'hash' && isSearch()) { end(state, 'search', 1); continue; }
      if (state !== 'hash' && char('#')) { end(state, 'hash', 1); continue; }
    }
    i++;
  }
  end(state, 'done', 0);
  if (out.hostname !== undefined && out.port === undefined) out.port = '';
  if (out.protocol !== undefined && out.hostname === undefined) out.hostname = out.port = '';
  // What is left out before a part that is there is empty.
  if (out.protocol !== undefined && out.pathname === undefined && (out.search ?? out.hash) !== undefined) out.pathname = '/';
  if (out.pathname !== undefined && out.search === undefined && out.hash !== undefined) out.search = '';
  return out;
};

// The members that are given, read in the order of their names.
const readParts = (input) => {
  const out = {};
  for (const name of ['baseURL', 'hash', 'hostname', 'password', 'pathname', 'port', 'protocol', 'search', 'username']) { const value = input[name]; if (value !== undefined) out[name] = String(value); }
  return out;
};
class URLPattern {
  #parts = {};
  static #of(it) { if (!isObject(it) || !(#parts in it)) throw new TypeError('Illegal invocation'); return it; }
  static #input(input, base) {
    if (input !== undefined && input !== null && typeof input !== 'string' && !isObject(input)) throw checks.invalidType('input', ['string', 'object'], input);
    if (base !== undefined) checks.string(base, 'baseURL');
  }
  constructor(input = {}, base = undefined, options = undefined) {
    if ((isObject(base) || base === null) && options === undefined) [base, options] = [undefined, base];
    URLPattern.#input(input, base);
    if (options != null) checks.object(options, 'options', { functions: true });
    input ??= {};
    let init;
    if (isObject(input)) {
      if (base !== undefined) patternFail('a base goes with a string only');
      init = readParts(input);
      base = init.baseURL;
    } else {
      init = splitPattern(String(input));
      if (init.protocol === undefined && base === undefined) patternFail('a pattern that is relative needs a base');
    }
    if (base !== undefined) {
      let url;
      try { url = new URL(base); } catch { patternFail('the base is not a valid URL'); }
      // What comes before the first part that is given is the base's.
      const order = ['protocol', 'hostname', 'port', 'pathname', 'search', 'hash'], given = order.findIndex((part) => init[part] !== undefined);
      const plain = (part) => escapePattern(url[part].replace(part === 'protocol' ? /:$/ : part === 'search' ? /^\?/ : part === 'hash' ? /^#/ : /^$/, ''));
      for (const part of given < 0 ? order.slice(0, 5) : order.slice(0, given)) init[part] = plain(part);
      if (init.pathname !== undefined && given === 3 && !/^(\/|\{\/|\\\/|\*|$)/.test(init.pathname)) init.pathname = plain('pathname').replace(/[^/]*$/, '') + init.pathname;
    }
    const strip = { protocol: /:$/, search: /^\?/, hash: /^#/ };
    for (const part of PARTS) if (init[part] !== undefined) init[part] = String(init[part]).replace(strip[part] ?? /^$/, '');
    if (init.protocol in DEFAULT_PORTS && init.port === DEFAULT_PORTS[init.protocol]) init.port = '';
    const ignoreCase = !!options?.ignoreCase;
    this.#parts.protocol = parsePattern(init.protocol ?? '*', 'protocol');
    const special = [...Object.keys(DEFAULT_PORTS), 'file'].some((name) => this.#parts.protocol.regexp.test(name));
    for (const part of PARTS.slice(1)) {
      this.#parts[part] = parsePattern(init[part] ?? '*', part, part === 'hostname' ? { delimiter: '.' }
        : part === 'pathname' ? (special ? { delimiter: '/', prefixes: '/', ignoreCase } : { ignoreCase, protocol: 'opaque' })
          : part === 'search' || part === 'hash' ? { ignoreCase } : {});
    }
  }
  #match(input, base) {
    let values;
    if (isObject(input)) {
      if (base !== undefined) patternFail('a base goes with a string only');
      input = readParts(input);
      let from = {};
      if (input.baseURL !== undefined) { try { from = URLPattern.values(new URL(input.baseURL)); } catch { return null; } }
      const order = ['protocol', 'hostname', 'port', 'pathname', 'search', 'hash'], given = order.findIndex((part) => input[part] !== undefined);
      values = Object.fromEntries(PARTS.map((part) => [part, '']));
      for (const part of given < 0 ? order.slice(0, 5) : order.slice(0, given)) values[part] = from[part] ?? '';
      try {
        for (const part of PARTS) if (input[part] !== undefined) values[part] = encoded(part, String(input[part]).replace({ protocol: /:$/, search: /^\?/, hash: /^#/ }[part] ?? /^$/, ''));
      } catch { return null; }
      if (given === 3 && from.pathname && !values.pathname.startsWith('/')) values.pathname = from.pathname.replace(/[^/]*$/, '') + values.pathname;
      if (values.port === DEFAULT_PORTS[values.protocol]) values.port = '';
      return { values, inputs: [input] };
    }
    const url = input instanceof URL ? input : URL.parse(String(input), base);
    return url && { values: URLPattern.values(url), inputs: base === undefined ? [input] : [input, base] };
  }
  static values(url) {
    return { protocol: url.protocol.slice(0, -1), username: url.username, password: url.password, hostname: url.hostname, port: url.port, pathname: url.pathname, search: url.search.slice(1), hash: url.hash.slice(1) };
  }
  test(input = {}, base = undefined) {
    URLPattern.#of(this);
    URLPattern.#input(input, base);
    input ??= {};
    const found = this.#match(input, base);
    return !!found && PARTS.every((part) => this.#parts[part].regexp.test(found.values[part]));
  }
  exec(input = {}, base = undefined) {
    URLPattern.#of(this);
    URLPattern.#input(input, base);
    input ??= {};
    const found = this.#match(input, base);
    if (!found) return null;
    const out = {};
    for (const part of ['hash', 'hostname', 'inputs', 'password', 'pathname', 'port', 'protocol', 'search', 'username']) {
      if (part === 'inputs') { out.inputs = found.inputs; continue; }
      const { regexp, names } = this.#parts[part], match = regexp.exec(found.values[part]);
      if (!match) return null;
      out[part] = { groups: Object.fromEntries(names.map((name, i) => [name, match[i + 1]])), input: found.values[part] };
    }
    return out;
  }
  get hasRegExpGroups() { return PARTS.some((part) => URLPattern.#of(this).#parts[part].hasRegExp); }
  static {
    for (const part of PARTS) Object.defineProperty(this.prototype, part, { get() { return URLPattern.#of(this).#parts[part].text; }, enumerable: true, configurable: true });
    Object.defineProperty(this.prototype, Symbol.toStringTag, { value: 'URLPattern', configurable: true });
  }
}

// Messages between two ports. A port whose other end is in another thread keeps this one alive
// while something listens for its messages; one that has both here does not.
const shown = (value) => (isObject(value) && Object.getPrototypeOf(value) === Object.prototype && !Object.keys(value).length ? '{}' : String(value));
let messageEvent; // one that nobody else made, whose data may be undefined
class MessageEvent extends Event {
  #data; #origin; #lastEventId; #source; #ports;
  constructor(type, init) {
    super(type, init);
    const { data = null, origin = '', lastEventId = '', source = null, ports = [] } = init ?? {}, wrong = (what, why) => new TypeError(`MessageEvent constructor: ${what} ${why}.`);
    const port = (one, name) => { if (!(one instanceof MessagePort)) throw wrong(`Expected eventInitDict.${name} ("${shown(one)}")`, 'to be an instance of MessagePort'); return one; };
    if (typeof ports?.[Symbol.iterator] !== 'function') throw wrong(`eventInitDict.ports (${shown(ports)})`, 'is not iterable');
    [this.#data, this.#origin, this.#lastEventId] = [data, `${origin}`, `${lastEventId}`];
    this.#source = source === null ? null : port(source, 'source');
    this.#ports = Object.freeze(Array.from(ports, (one, i) => port(one, `ports[${i}]`)));
  }
  static { messageEvent = (type, { data, ports, origin }) => { const event = new MessageEvent(type, { ports, origin }); event.#data = data; return trustedEvent(event); }; }
  get data() { return this.#data; }
  get origin() { return this.#origin; }
  get lastEventId() { return this.#lastEventId; }
  get source() { return this.#source; }
  get ports() { return this.#ports; }
}
class ErrorEvent extends Event {
  #init;
  constructor(type, init = {}) { super(type, init); this.#init = init; }
  get message() { return this.#init.message ?? ''; }
  get filename() { return this.#init.filename ?? ''; }
  get lineno() { return this.#init.lineno ?? 0; }
  get colno() { return this.#init.colno ?? 0; }
  get error() { return this.#init.error; }
}
// A port is a handle of an end, which has the messages: transferring the port gives the end to a
// new one, and the old one has none from then on. An end that was closed has no `other`; one whose
// other end is in another thread has a number, `remote` (js/workers.js).
let makingPort = null;
const deliver = (end) => {
  if (!end.started || !end.queue.length) return;
  end.delivering = true;
  try { end.port.dispatchEvent(messageEvent('message', end.queue.shift())); } finally { end.delivering = false; }
};
const listFrom = (given, name) => {
  try { if (isObject(given)) return Array.from({ [Symbol.iterator]: () => { const iterator = given[Symbol.iterator](); if (typeof iterator.next !== 'function') throw iterator; return iterator; } }); } catch { /* below */ }
  throw checks.make(TypeError, 'ERR_INVALID_ARG_TYPE', `Optional ${name} argument must be an iterable`);
};
const transferOf = (options) => {
  if (options === undefined || options === null) return [];
  if (!isObject(options)) return listFrom(options, 'transferList');
  if (options[Symbol.iterator] !== undefined) return listFrom(options, 'transferList');
  return options.transfer === undefined ? [] : listFrom(options.transfer, 'options.transfer');
};
const hybrid = new WeakMap(); // events of `emit`, whose Node listeners get the value itself
class Port extends EventTarget {
  #end; #handler = null; #run; #kept = 0; #wanted = false; #wrapped = new Map(); #told;
  constructor() {
    super();
    this.#end = makingPort;
    makingPort.port = this;
    makingPort = null;
    this.#told = internal.hooks?.made('MESSAGEPORT', this);
  }
  static pair() {
    const [a, b] = [0, 1].map(() => ({ queue: [], started: false, closed: false }));
    a.other = b;
    b.other = a;
    return [a, b].map(portOf);
  }
  static of(end) { makingPort = end; return new Port(); }
  static end(port) { return port.#end; }
  static takeEnd(port) { const end = port.#end; port.#end = null; port.#hold(); port.#told?.(); return end; }
  static hold(port) { port?.#hold(); }
  static usable(port) { return !!port.#end; }
  static move(port) {
    const end = takeEnd(port);
    end.started = false;
    return portOf(end);
  }
  postMessage(message, options) {
    if (!arguments.length) throw checks.missing('message');
    const transfer = transferOf(options), end = this.#end, other = end?.other;
    if (transfer.includes(this)) throw new DOMException('Transfer list contains source port', 'DataCloneError');
    const lost = other && transfer.includes(other.port), sent = cloneWith(message, transfer);
    if (lost) return void process.emitWarning('The target port was posted to itself, and the communication channel was lost');
    if (end?.remote) { if (!end.closed) __bao_post(end.remote, ...pack(sent)); return; }
    if (!other || other.closed) return;
    other.queue.push(sent);
    if (other.started) setImmediate(() => deliver(other));
  }
  start() {
    const end = this.#end;
    if (!end || end.started) return;
    end.started = true;
    for (const _ of end.queue) setImmediate(() => deliver(end));
  }
  // Both ends hear of it, as in Node. What was sent before still arrives at the other one, and at
  // this one when it is closed while it hears of a message.
  close(callback) {
    const end = this.#end, other = end?.other;
    if (typeof callback === 'function') this.once('close', callback);
    if (!end) return;
    this.#end = null;
    end.closed = true;
    if (!end.delivering) end.queue = [];
    this.#hold();
    if (end.remote) { remotes.delete(end.remote); __bao_post(end.remote); }
    setImmediate(() => { this.#told?.(); this.dispatchEvent(trustedEvent(new Event('close'))); });
    if (!other) return;
    end.other = other.other = undefined;
    setImmediate(() => { const { port } = other; if (port.#end === other && !other.queue.length) port.#end = null; port.#told?.(); port.dispatchEvent(trustedEvent(new Event('close'))); });
  }
  #hold() {
    const wanted = !!this.#end?.remote && !this.#end.closed && this.#wanted;
    if (wanted === !!this.#kept) return;
    // A timer that is never due.
    if (wanted) __bao_timer(this.#kept = ++lastOperation, 1e12);
    else { __bao_timer_stop(this.#kept); this.#kept = 0; }
  }
  // The first listener for messages holds the program, and the last one lets it go.
  #count(change) {
    const before = countListeners(this, 'message');
    change();
    const now = countListeners(this, 'message');
    if (!before !== !now) { this.#wanted = now > 0; this.#hold(); }
  }
  addEventListener(...args) { this.#count(() => EventTarget.prototype.addEventListener.apply(this, args)); }
  removeEventListener(...args) { this.#count(() => EventTarget.prototype.removeEventListener.apply(this, args)); }
  get onmessage() { return this.#handler; }
  set onmessage(handler) {
    this.#handler = typeof handler === 'function' ? handler : null;
    this.#run ??= (event) => this.#handler.call(this, event);
    if (!this.#handler) return this.removeEventListener('message', this.#run);
    this.addEventListener('message', this.#run);
    this.start();
  }
  ref() { this.#wanted = true; this.#hold(); return this; }
  unref() { this.#wanted = false; this.#hold(); return this; }
  hasRef() { return !!this.#end && this.#wanted; }
  // As in Node, whose listeners get the data itself. Without one, messages wait.
  #rest() { if (this.#end && !countListeners(this, 'message')) this.#end.started = false; }
  #listen(type, listener, options) {
    type = `${type}`;
    let all = this.#wrapped.get(type);
    if (!all) this.#wrapped.set(type, all = new Map());
    if (!all.has(listener)) {
      const wrapper = (event) => {
        if (options?.once) { all.delete(listener); if (type === 'message') this.#rest(); }
        const value = hybrid.has(event) ? hybrid.get(event) : type === 'message' || type === 'messageerror' ? event.data : event;
        if (typeof listener === 'function') listener.call(this, value); else listener.handleEvent(value);
      };
      all.set(listener, wrapper);
      this.addEventListener(type, wrapper, options);
    }
    if (type === 'message') this.start();
    return this;
  }
  on(type, listener) { return this.#listen(type, listener); }
  once(type, listener) { return this.#listen(type, listener, { once: true }); }
  off(type, listener) {
    const all = this.#wrapped.get(`${type}`);
    this.removeEventListener(type, all?.get(listener) ?? listener);
    all?.delete(listener);
    if (type === 'message') this.#rest();
    return this;
  }
  addListener(type, listener) { return this.on(type, listener); }
  removeListener(type, listener) { return this.off(type, listener); }
  removeAllListeners(type) { for (const name of type === undefined ? [...this.#wrapped.keys()] : [`${type}`]) for (const listener of [...this.#wrapped.get(name)?.keys() ?? []]) this.off(name, listener); return this; }
  emit(type, value) {
    const event = type === 'message' || type === 'messageerror' ? messageEvent(type, { data: value }) : new CustomEvent(type, { detail: value }), any = countListeners(this, type) > 0;
    hybrid.set(event, value);
    this.dispatchEvent(event);
    return any;
  }
  eventNames() { return [...this.#wrapped].filter(([, all]) => all.size).map(([name]) => name); }
  listenerCount(type) { return countListeners(this, type); }
  [Symbol.for('nodejs.util.inspect.custom')]() {
    if (!(#end in this)) return this;
    const active = !!this.#end && !this.#end.closed;
    return Object.assign(Object.create(MessagePort.prototype), active ? { active, refed: this.#wanted } : { active }, this);
  }
  get [Symbol.toStringTag]() { return 'MessagePort'; }
}
for (const type of ['messageerror', 'close']) eventAttribute(Port, type);
const { pair: portPair, usable: portUsable, move: movePort, of: portOf, end: endOf, takeEnd, hold: holdPort } = Port;
{ // What Node's ports inherit has a prototype of its own.
  const inherited = Object.create(EventTarget.prototype);
  for (const name of ['addEventListener', 'removeEventListener', 'on', 'once', 'off', 'addListener', 'removeListener', 'removeAllListeners', 'emit', 'eventNames', 'listenerCount', 'onclose']) {
    Object.defineProperty(inherited, name, Object.getOwnPropertyDescriptor(Port.prototype, name));
    delete Port.prototype[name];
  }
  Object.setPrototypeOf(Port.prototype, inherited);
}
// Functions, for the errors of a call without `new`.
function MessagePort() { throw checks.make(TypeError, 'ERR_CONSTRUCT_CALL_INVALID', 'Constructor cannot be called'); }
function MessageChannel() {
  if (!new.target) throw checks.make(TypeError, 'ERR_CONSTRUCT_CALL_REQUIRED', 'Cannot call constructor without `new`');
  [this.port1, this.port2] = portPair();
}
Object.setPrototypeOf(MessagePort, EventTarget);
Object.defineProperty(MessagePort, 'prototype', { value: Port.prototype, writable: false });
Object.defineProperty(MessagePort.prototype, 'constructor', { value: MessagePort, writable: true, configurable: true });
Object.defineProperty(MessageChannel, 'prototype', { writable: false });
Object.defineProperty(MessageChannel.prototype, Symbol.toStringTag, { value: 'MessageChannel', configurable: true });
const channels = new Map();
let heardBroadcast; // what another thread sent to all, by name
let takeBroadcast; // the next message, for one that is not listened to
class BroadcastChannel extends EventTarget {
  #name; #closed = false; #loose = false; #kept = 0; #queue = [];
  constructor(name) {
    if (!arguments.length) throw checks.missing('name');
    super();
    this.#name = asText(name);
    if (!channels.has(this.#name)) channels.set(this.#name, new Set());
    channels.get(this.#name).add(this);
  }
  static #check(it) { if (!isObject(it) || !(#name in it)) throw checks.make(TypeError, 'ERR_INVALID_THIS', 'Value of "this" must be of type BroadcastChannel'); return it; }
  get name() { return BroadcastChannel.#check(this).#name; }
  postMessage(message) {
    BroadcastChannel.#check(this);
    if (!arguments.length) throw checks.missing('message');
    if (this.#closed) throw new DOMException('BroadcastChannel is closed.', 'InvalidStateError');
    for (const other of channels.get(this.#name)) if (other !== this) other.#hear(structuredClone(message));
    for (const thread of __bao_threads()) __bao_broadcast(thread, `#${this.#name}`, ...pack(cloneWith(message, [])));
  }
  #hear(data) {
    this.#queue.push({ data, origin: globalThis.location?.origin });
    setImmediate(() => { if (!this.#closed && this.#queue.length) this.dispatchEvent(messageEvent('message', this.#queue.shift())); });
  }
  static { takeBroadcast = (channel) => (#name in channel ? channel.#queue.shift() : undefined); }
  static { heardBroadcast = (name, data) => { const all = [...channels.get(name) ?? []]; all.forEach((channel, i) => channel.#hear(i ? structuredClone(data) : data)); }; }
  // As in Node, one that listens keeps the program alive until it is closed.
  #hold() {
    const wanted = !this.#closed && !this.#loose && countListeners(this, 'message') > 0;
    if (wanted === !!this.#kept) return;
    if (wanted) __bao_timer(this.#kept = ++lastOperation, 1e12);
    else { __bao_timer_stop(this.#kept); this.#kept = 0; }
  }
  addEventListener(...args) { super.addEventListener(...args); this.#hold(); }
  removeEventListener(...args) { super.removeEventListener(...args); this.#hold(); }
  ref() { BroadcastChannel.#check(this).#loose = false; this.#hold(); return this; }
  unref() { BroadcastChannel.#check(this).#loose = true; this.#hold(); return this; }
  close() { BroadcastChannel.#check(this).#closed = true; this.#hold(); channels.get(this.#name).delete(this); }
  [Symbol.for('nodejs.util.inspect.custom')](depth, options, inspect) { return !(#name in this) ? this : depth < 0 ? 'BroadcastChannel' : `BroadcastChannel ${inspect({ name: this.#name, active: !this.#closed }, options)}`; }
  get [Symbol.toStringTag]() { return 'BroadcastChannel'; }
}
for (const type of ['message', 'messageerror']) eventAttribute(BroadcastChannel, type);
expose({ URLPattern, MessageEvent, ErrorEvent, MessagePort, MessageChannel, BroadcastChannel, reportError: (error) => uncaught(error) });
platform.delete(MessageChannel.prototype); // an object with two ports, which cannot be cloned themselves
