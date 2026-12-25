// Blob, FormData, Headers, Request, Response and fetch.
const blobParts = (parts, options, what) => {
  const iterate = parts === undefined ? null : isObject(parts) ? parts[Symbol.iterator] : undefined;
  if (parts !== undefined && typeof iterate !== 'function') throw new TypeError(`${what}: the parts must be a list`);
  if (options !== undefined && options !== null && !isObject(options)) throw new TypeError(`${what}: the options must be an object`);
  const list = [];
  if (iterate) for (const part of { [Symbol.iterator]: () => iterate.call(parts) }) list.push(part instanceof Blob || isArrayBuffer(part) || ArrayBuffer.isView(part) ? part : `${part}`);
  const endings = options?.endings === undefined ? 'transparent' : `${options.endings}`;
  if (endings !== 'transparent' && endings !== 'native') throw new TypeError(`${what}: endings must be transparent or native`);
  return list.map((part) => {
    if (part instanceof Blob) return blobBytes(part);
    if (typeof part === 'string') return __bao_encode(endings === 'native' ? part.replace(/\r\n?|\n/g, '\n') : part);
    return (part.buffer ?? part).detached ? new Uint8Array(0) : viewOf(part);
  });
};
const showParts = (name, value, parts, options, inspect) => `${name} ${inspect(Object.fromEntries(parts.map((part) => [part, value[part]])), options)}`;
const CUSTOM = Symbol.for('nodejs.util.inspect.custom');
class Blob {
  #bytes; #type; #read = null;
  constructor(parts = undefined, options = undefined) {
    this.#bytes = concat(blobParts(parts, options, 'Blob'));
    const type = options?.type === undefined ? '' : `${options.type}`;
    this.#type = /^[\x20-\x7e]*$/.test(type) ? type.toLowerCase() : '';
  }
  static bytes(blob) { return blob.#read ? blob.#read() : blob.#bytes; }
  // One whose bytes are elsewhere: Bao.file.
  static defer(blob, read, type) { blob.#read = read; blob.#type = type; }
  // Without a copy of the bytes.
  static give(bytes, type) { const blob = new Blob([], { type }); blob.#bytes = bytes; return blob; }
  get size() { return this.#bytes.length; }
  get type() { return this.#type; }
  slice(start = 0, end = this.size, type = '') {
    // A half goes to the even number, as Web IDL rounds.
    const place = (at) => { at = Number(at) || 0; const down = Math.floor(at); at = at - down === 0.5 ? down + (down & 1) : Math.round(at); return at < 0 ? Math.max(0, this.size + at) : Math.min(at, this.size); };
    const from = place(start);
    return giveBlob(this.#bytes.subarray(from, Math.max(from, place(end))), `${type}`);
  }
  async text() { return new TextDecoder().decode(this.#bytes); }
  async bytes() { return this.#bytes.slice(); }
  async arrayBuffer() { return this.#bytes.slice().buffer; }
  stream() { return streamOf(this.#bytes); }
  textStream() { return this.stream().pipeThrough(new TextDecoderStream()); }
  [CUSTOM](depth, options, inspect) { return depth < 0 ? '[Blob]' : showParts('Blob', this, ['size', 'type'], options, inspect); }
  get [Symbol.toStringTag]() { return 'Blob'; }
}
const { bytes: blobBytes, give: giveBlob, defer: deferBlob } = Blob;
delete Blob.defer;
delete Blob.bytes;
delete Blob.give;

class File extends Blob {
  #name; #modified;
  constructor(parts, name, options) {
    if (arguments.length < 2) throw new TypeError('File: the parts and a name are needed');
    if (parts === undefined) throw new TypeError('File: the parts must be a list');
    super(parts, options);
    this.#name = `${name}`.toWellFormed();
    const modified = options?.lastModified;
    this.#modified = modified === undefined ? Date.now() : Math.trunc(+modified) || 0;
  }
  get name() { return this.#name; }
  get lastModified() { return this.#modified; }
  get webkitRelativePath() { return ''; }
  [CUSTOM](depth, options, inspect) { return depth < 0 ? '[File]' : showParts('File', this, ['size', 'type', 'name', 'lastModified'], options, inspect); }
  get [Symbol.toStringTag]() { return 'File'; }
}
for (const name of ['name', 'lastModified']) Object.defineProperty(File.prototype, name, { enumerable: true });

const formIterator = listIterator('FormData'), headersIterator = listIterator('Headers');

class FormData {
  #list = [];
  constructor(form) { if (form !== undefined) throw new TypeError('FormData: there are no forms here to read'); }
  #entry(name, value, filename) {
    if (value instanceof Blob && (!(value instanceof File) || filename !== undefined)) value = new File([value], filename ?? 'blob', { type: value.type, lastModified: value instanceof File ? value.lastModified : undefined });
    return [usv(name), value instanceof Blob ? value : usv(value)];
  }
  append(name, value, filename) { this.#list.push(this.#entry(name, value, filename)); }
  set(name, value, filename) {
    const at = this.#list.findIndex(([n]) => n === usv(name));
    if (at < 0) return this.append(name, value, filename);
    this.#list[at] = this.#entry(name, value, filename);
    this.#list = this.#list.filter(([n], i) => i <= at || n !== usv(name));
  }
  get(name) { return this.#list.find(([n]) => n === usv(name))?.[1] ?? null; }
  getAll(name) { return this.#list.filter(([n]) => n === usv(name)).map(([, v]) => v); }
  has(name) { return this.#list.some(([n]) => n === usv(name)); }
  delete(name) { this.#list = this.#list.filter(([n]) => n !== usv(name)); }
  forEach(callback, self) { for (const [name, value] of this.#list) callback.call(self, value, name, this); }
  entries() { return formIterator(() => this.#list, pairOf); }
  keys() { return formIterator(() => this.#list, nameOf); }
  values() { return formIterator(() => this.#list, valueOf); }
  [CUSTOM](depth, options, inspect) {
    const shown = {};
    for (const [name, value] of this.#list) shown[name] = !Object.hasOwn(shown, name) ? value : [shown[name], value].flat();
    return `FormData ${inspect(shown, { ...options, depth: options.depth ?? depth })}`;
  }
  get [Symbol.toStringTag]() { return 'FormData'; }
}
Object.defineProperty(FormData.prototype, Symbol.iterator, { value: FormData.prototype.entries, writable: true, configurable: true });

const quoteName = (name) => name.replace(/\r\n|\r|\n/g, '%0D%0A').replaceAll('"', '%22');
const formBytes = (form, boundary) => concat([...form].flatMap(([name, value]) => {
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="${quoteName(name)}"`;
  return typeof value === 'string'
    ? [__bao_encode(`${head}\r\n\r\n${value.replace(/\r\n|\r|\n/g, '\r\n')}\r\n`)]
    : [__bao_encode(`${head}; filename="${quoteName(value.name)}"\r\nContent-Type: ${value.type || 'application/octet-stream'}\r\n\r\n`), blobBytes(value), __bao_encode('\r\n')];
}).concat(__bao_encode(`--${boundary}--\r\n`)));
const parseForm = (bytes, boundary) => {
  // As Latin-1, one character is one byte, so text searches find places in the bytes.
  const text = latin1(bytes), form = new FormData(), mark = `--${boundary}`;
  const decode = (s) => __bao_decode(Uint8Array.from(s, (c) => c.charCodeAt(0)), false);
  let at = text.indexOf(mark);
  if (at < 0) throw new TypeError('formData: the body has no such boundary');
  while (text.slice(at + mark.length, at + mark.length + 2) !== '--') {
    const start = at + mark.length + 2, end = text.indexOf('\r\n\r\n', start), next = text.indexOf(`\r\n${mark}`, Math.max(start - 2, end));
    if (end < 0 || next < 0) throw new TypeError('formData: the body is cut short');
    const head = text.slice(start, end);
    const field = (name) => new RegExp(`[; ]${name}="([^"]*)"`, 'i').exec(head)?.[1];
    const name = field('name'), file = field('filename');
    if (name === undefined) throw new TypeError('formData: a part has no name');
    const plain = (s) => decode(s).replaceAll('%22', '"').replaceAll('%0D%0A', '\r\n');
    const type = /^content-type: *(.*)$/im.exec(head)?.[1] ?? 'text/plain';
    const body = bytes.slice(end + 4, next);
    form.append(plain(name), file === undefined ? __bao_decode(body, false) : new File([body], plain(file), { type }));
    at = next + 2;
  }
  return form;
};

const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const checkName = (name) => {
  name = String(name);
  if (!TOKEN.test(name)) throw new TypeError(`Headers: ${JSON.stringify(name)} is not a header name`);
  return name.toLowerCase();
};
const checkValue = (value) => {
  value = String(value).replace(/^[\t\n\r ]+|[\t\n\r ]+$/g, '');
  if (/[\0\r\n]|[^\0-\xff]/.test(value)) throw new TypeError(`Headers: ${JSON.stringify(value)} is not a header value`);
  return value;
};
const needArguments = (given, count) => { if (given.length < count) throw new TypeError(`Headers: ${count} argument${count > 1 ? 's' : ''} needed, but only ${given.length} present`); };
class Headers {
  #map = new Map(); #cookies = []; #fixed = false; #names = {};
  constructor(init) {
    if (init === undefined) return;
    if (!isObject(init)) throw new TypeError('Headers: expected an object or a list of pairs');
    const iterate = init[Symbol.iterator];
    if (#map in init && iterate === Headers.prototype.entries) {
      this.#map = new Map(init.#map);
      this.#cookies = [...init.#cookies];
      this.#names = { ...init.#names };
    } else if (iterate != null) {
      for (const pair of { [Symbol.iterator]: () => iterate.call(init) }) {
        const entry = [...pair];
        if (entry.length !== 2) throw new TypeError('Headers: each entry must have a name and a value');
        this.append(...entry);
      }
    } else {
      const list = [];
      for (const key of Reflect.ownKeys(init)) {
        if (Object.getOwnPropertyDescriptor(init, key)?.enumerable) list.push([checkName(key), checkValue(init[key]), key]);
      }
      for (const [name, value, given] of list) { this.#names[name] ??= given; this.#add(name, value); }
    }
  }
  // Those of a response that came from elsewhere cannot be changed.
  static fix(headers) { headers.#fixed = true; return headers; }
  #change() { if (this.#fixed) throw new TypeError('Headers: immutable'); }
  // From the host's form: name, NUL, value, NUL.
  static parse(text) {
    const headers = new Headers(), parts = text.split('\0');
    for (let i = 0; i + 1 < parts.length; i += 2) headers.#add(parts[i].toLowerCase(), parts[i + 1]);
    return headers;
  }
  static join(headers) {
    let out = '';
    for (const [name, value] of headers.#map) out += `${name}\0${value}\0`;
    for (const value of headers.#cookies) out += `set-cookie\0${value}\0`;
    return /[^\0-\x7f]/.test(out) ? Uint8Array.from(out, (c) => c.charCodeAt(0)) : out;
  }
  #add(name, value) {
    if (name === 'set-cookie') { this.#cookies.push(value); return; }
    const old = this.#map.get(name);
    this.#map.set(name, old === undefined ? value : `${old}${name === 'cookie' ? '; ' : ', '}${value}`);
  }
  // How the program wrote it, which is for those who look at it.
  append(name, value) { needArguments(arguments, 2); const given = `${name}`; name = checkName(name); value = checkValue(value); this.#change(); this.#names[name] ??= given; this.#add(name, value); }
  delete(name) { needArguments(arguments, 1); name = checkName(name); this.#change(); this.#map.delete(name); delete this.#names[name]; if (name === 'set-cookie') this.#cookies = []; }
  get(name) {
    needArguments(arguments, 1);
    name = checkName(name);
    if (name === 'set-cookie') return this.#cookies.length ? this.#cookies.join(', ') : null;
    return this.#map.get(name) ?? null;
  }
  getSetCookie() { return [...this.#cookies]; }
  has(name) { needArguments(arguments, 1); name = checkName(name); return name === 'set-cookie' ? this.#cookies.length > 0 : this.#map.has(name); }
  set(name, value) {
    needArguments(arguments, 2);
    const given = `${name}`;
    name = checkName(name);
    value = checkValue(value);
    this.#change();
    this.#names[name] = given;
    if (name === 'set-cookie') this.#cookies = [value];
    else this.#map.set(name, value);
  }
  forEach(callback, self) { for (const [name, value] of this.#sorted()) callback.call(self, value, name, this); }
  // Subclasses replace these one by one, so none of them calls another.
  #sorted() { return [...this.#map, ...this.#cookies.map((value) => ['set-cookie', value])].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)); }
  entries() { return headersIterator(() => this.#sorted(), pairOf); }
  keys() { return headersIterator(() => this.#sorted(), nameOf); }
  values() { return headersIterator(() => this.#sorted(), valueOf); }
  [CUSTOM](depth, options, inspect) {
    const shown = Object.fromEntries(Array.from(this.#map, ([name, value]) => [this.#names[name] ?? name, value]));
    if (this.#cookies.length) shown[this.#names['set-cookie'] ?? 'set-cookie'] = this.#cookies.length > 1 ? [...this.#cookies] : this.#cookies[0];
    return `Headers ${inspect(shown, { ...options, depth: options.depth ?? depth })}`;
  }
  get [Symbol.toStringTag]() { return 'Headers'; }
}
Object.defineProperty(Headers.prototype, Symbol.iterator, { value: Headers.prototype.entries, writable: true, configurable: true });
const parseHeaders = Headers.parse, joinHeaders = Headers.join, fixHeaders = Headers.fix;
delete Headers.fix;
delete Headers.parse;
delete Headers.join;

// A MIME type as the MIME Sniffing standard reads it, or null.
const parseMime = (text) => {
  const [, type, subtype, rest] = /^[\t\n\r ]*([^/;]*)\/([^;]*?)[\t\n\r ]*(;[^]*)?$/.exec(text) ?? [];
  if (type === undefined || !TOKEN.test(type) || !TOKEN.test(subtype)) return null;
  const parameters = new Map();
  for (const [, name, quoted, plain] of (rest ?? '').matchAll(/;[\t\n\r ]*([^;=]*)(?:=(?:"((?:[^"\\]|\\[^]?)*)"?[^;]*|([^;]*)))?/g)) {
    const value = quoted === undefined ? plain?.replace(/[\t\n\r ]+$/, '') : quoted.replace(/\\([^]?)/g, (_, c) => c || '\\'), key = name.toLowerCase();
    if (!TOKEN.test(name) || value === undefined || (quoted === undefined && !value) || !/^[\t\x20-\x7e\x80-\xff]*$/.test(value) || parameters.has(key)) continue;
    parameters.set(key, value);
  }
  return { essence: `${type}/${subtype}`.toLowerCase(), parameters };
};
const mimeText = ({ essence, parameters }) => [essence, ...[...parameters].map(([name, value]) => `${name}=${TOKEN.test(value) ? value : `"${value.replace(/["\\]/g, '\\$&')}"`}`)].join(';');

const streamOf = (bytes) => streamParts.readableBytes((c) => { if (bytes.length) c.enqueue(bytes.slice()); c.close(); if (c.into.length) c.respond(0); });
const readAll = async (stream) => {
  const parts = [], reader = stream.getReader(); // which is kept: a body is read once
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    if (!isObject(r.value)) throw new TypeError('the body stream must give bytes');
    parts.push(viewOf(r.value));
  }
  return parts.length === 1 ? parts[0] : concat(parts);
};

// What Request and Response share. The data is null, a string, bytes or a stream; a string or
// bytes become a stream only when a program asks for one.
class Body {
  #data = null; #used = false;
  static init(body, data) {
    let type = null;
    if (data === undefined || data === null) data = null;
    else if (data instanceof ReadableStream) {
      if (data.locked || streamParts.isDisturbed(data)) throw new TypeError('the body stream is locked or has been read');
    } else if (data instanceof Blob) {
      type = data.type || null;
      if (!(data instanceof BaoFile)) data = blobBytes(data); // a file is read when it is needed
    } else if (data instanceof URLSearchParams) {
      type = 'application/x-www-form-urlencoded;charset=UTF-8';
      data = data.toString();
    } else if (data instanceof FormData) {
      const boundary = `----bao${__bao_random(new Uint8Array(12)).toHex()}`;
      type = `multipart/form-data; boundary=${boundary}`;
      data = formBytes(data, boundary);
    } else if (ArrayBuffer.isView(data) || data instanceof ArrayBuffer) {
      data = viewOf(data).slice();
    } else {
      type = 'text/plain;charset=UTF-8';
      data = String(data);
    }
    body.#data = data;
    return type;
  }
  // For a body that nobody else has: no copy, no type.
  static give(body, bytes) { body.#data = bytes; }
  static check(body) {
    if (body.bodyUsed || (body.#data instanceof ReadableStream && body.#data.locked)) throw new TypeError('the body has been read already');
  }
  static has(body) { return body.#data !== null; }
  // The data for sending: null, a string or bytes, or a promise of bytes; the stream itself if
  // the caller can send one.
  static take(body, streams = false) {
    checkBody(body);
    const data = body.#data;
    if (data === null) return null;
    body.#used = true;
    if (streams) return data;
    return data instanceof ReadableStream ? readAll(data) : data instanceof BaoFile ? data.bytes() : data;
  }
  static copy(from, to) {
    checkBody(from);
    if (from.#data instanceof ReadableStream) [from.#data, to.#data] = streamParts.tee(from.#data);
    else to.#data = from.#data;
  }

  get body() {
    if (this.#data !== null && !(this.#data instanceof ReadableStream)) {
      this.#data = this.#data instanceof BaoFile ? this.#data.stream() : streamOf(typeof this.#data === 'string' ? __bao_encode(this.#data) : this.#data);
      if (this.#used) this.#data.getReader();
    }
    return this.#data;
  }
  get bodyUsed() { return this.#used || (this.#data instanceof ReadableStream && streamParts.isDisturbed(this.#data)); }
  async bytes() {
    const data = await takeBody(this);
    return data === null ? new Uint8Array(0) : typeof data === 'string' ? __bao_encode(data) : data;
  }
  async arrayBuffer() {
    const bytes = await this.bytes();
    return bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
  }
  async text() {
    const data = await takeBody(this);
    const text = data === null ? '' : typeof data === 'string' ? data : __bao_decode(data, false);
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  }
  async json() { return JSON.parse(await this.text()); }
  async blob() {
    const bytes = await this.bytes(), type = parseMime(this.headers.get('content-type') ?? '');
    return new Blob([bytes], { type: type ? mimeText(type) : '' });
  }
  async formData() {
    const bytes = await this.bytes(), type = parseMime(this.headers.get('content-type') ?? '');
    if (type?.essence === 'application/x-www-form-urlencoded') {
      const form = new FormData();
      for (const [name, value] of new URLSearchParams(`?${__bao_decode(bytes, false)}`)) form.append(name, value);
      return form;
    }
    const boundary = type?.essence === 'multipart/form-data' ? type.parameters.get('boundary') : undefined;
    if (!boundary) throw new TypeError('formData: the body is not a form');
    return parseForm(bytes, boundary);
  }
  textStream() {
    checkBody(this);
    return (this.body ?? streamOf(new Uint8Array(0))).pipeThrough(new TextDecoderStream());
  }
}
const { init: initBody, give: giveBody, check: checkBody, take: takeBody, copy: copyBody, has: hasBody } = Body;
for (const name of ['has', 'init', 'give', 'check', 'take', 'copy']) delete Body[name];

const METHODS = ['DELETE', 'GET', 'HEAD', 'OPTIONS', 'POST', 'PUT'];
// A target that the URL parser would leave as it is: nothing to escape, no `.` or `..` parts.
const PLAIN_TARGET = /^(?:\/(?!\.)[\w.~-]*)+(?:\?[\w.~&=+-]*)?$/;
// The origin for a Host header. Most requests have the same one as the request before.
let lastHost, lastOrigin;
const originOf = (host) => {
  if (host !== lastHost) {
    lastOrigin = __bao_url(`${host}/`)?.[1] ?? 'http://localhost';
    lastHost = host;
  }
  return lastOrigin;
};

// What a server has no use for, but programs may set and read: the values, the usual one first.
const REQUEST_OPTIONS = {
  cache: ['default', 'no-store', 'reload', 'no-cache', 'force-cache', 'only-if-cached'], credentials: ['same-origin', 'omit', 'include'], mode: ['cors', 'same-origin', 'no-cors'],
  redirect: ['follow', 'error', 'manual'], referrerPolicy: ['', 'no-referrer', 'no-referrer-when-downgrade', 'same-origin', 'origin', 'strict-origin', 'origin-when-cross-origin', 'strict-origin-when-cross-origin', 'unsafe-url'],
};
class Request extends Body {
  #options = null;
  #method = 'GET'; #url; #headers; #raw; #signal; #redirect = 'follow'; #host; #id; #peer;

  constructor(input, init = {}) {
    super();
    init ??= {};
    if (input === making) return; // Request.make
    const from = input instanceof Request ? input : null;
    // Where there is a page, as in tests of browser code, paths are taken from there.
    this.#url = from ? from.url : new URL(input, globalThis.location?.href).href;
    const url = from ? null : new URL(this.#url);
    if (url && (url.username || url.password)) throw new TypeError('Request: the URL has a user name or password');
    const method = String(init.method ?? from?.method ?? 'GET');
    if (!TOKEN.test(method) || /^(connect|trace|track)$/i.test(method)) throw new TypeError(`Request: ${JSON.stringify(method)} is not allowed as a method`);
    this.#method = METHODS.includes(method.toUpperCase()) ? method.toUpperCase() : method;
    this.#headers = new Headers(init.headers ?? from?.headers ?? undefined);
    this.#signal = init.signal === undefined ? from?.signal : init.signal ?? undefined;
    if (this.#signal !== undefined && !(this.#signal instanceof AbortSignal)) throw new TypeError('Request: signal must be an AbortSignal');
    this.#options = from ? { ...from.#options } : null;
    for (const [name, values] of Object.entries(REQUEST_OPTIONS)) {
      if (init[name] === undefined || init[name] === null) continue;
      const value = `${init[name]}`;
      if (!values.includes(value)) throw new TypeError(`Request: ${JSON.stringify(value)} is not a value for ${name}`);
      (this.#options ??= {})[name] = value;
    }
    if (init.window !== undefined && init.window !== null) throw new TypeError('Request: window must be null');
    if (init.integrity !== undefined || init.keepalive !== undefined) Object.assign(this.#options ??= {}, { integrity: `${init.integrity ?? ''}`, keepalive: !!init.keepalive });
    if (init.referrer !== undefined) (this.#options ??= {}).referrer = init.referrer === '' ? '' : `${init.referrer}` === 'about:client' ? 'about:client' : new URL(init.referrer, globalThis.location?.href).href;
    if (this.#options?.mode === 'no-cors' && !['GET', 'HEAD', 'POST'].includes(this.#method)) throw new TypeError(`Request: no-cors does not allow ${this.#method}`);
    if (this.#options?.cache === 'only-if-cached' && this.#options.mode !== 'same-origin') throw new TypeError('Request: only-if-cached needs the mode same-origin');
    this.#redirect = this.#options?.redirect ?? 'follow';
    if (init.body !== undefined && init.body !== null) {
      if (this.#method === 'GET' || this.#method === 'HEAD') throw new TypeError(`Request: a ${this.#method} request cannot have a body`);
      const type = initBody(this, init.body);
      if (type && !this.#headers.has('content-type')) this.#headers.set('content-type', type);
    } else if (from) {
      if (hasBody(from) && (this.#method === 'GET' || this.#method === 'HEAD')) throw new TypeError(`Request: a ${this.#method} request cannot have a body`);
      const data = takeBody(from);
      if (data instanceof Promise) initBody(this, new ReadableStream({ async pull(c) { c.enqueue(await data); c.close(); } }));
      else giveBody(this, data);
    }
  }
  // A request that the server received. The URL and headers are made when they are asked for.
  static make(method, target, headers, body, host, id) {
    making = {};
    try {
      const request = new Request(making);
      request.#method = method;
      request.#url = target;
      request.#raw = headers;
      request.#host = host;
      request.#id = id;
      if (body) giveBody(request, body);
      return request;
    } finally { making = false; }
  }
  static id(request) { return request.#id; }
  // One header, without making them all.
  static header(request, name) { return request.#headers ? request.#headers.get(name) : request.#raw.includes(`${name}\0`) ? request.headers.get(name) : null; }
  // The address is after the last header.
  static peer(request) {
    if (request.#id === undefined) return null;
    return (request.#peer ??= parsePeer(request.#raw.slice(request.#raw.lastIndexOf('\0') + 1)));
  }
  get method() { return this.#method; }
  get url() {
    if (this.#host !== undefined) {
      const target = this.#url, raw = this.#raw;
      const server = this.#host, scheme = server.scheme;
      const host = scheme + (raw.startsWith('host\0') ? raw.slice(5, raw.indexOf('\0', 5)) : server.url.host);
      this.#host = undefined;
      if (PLAIN_TARGET.test(target)) this.#url = originOf(host) + target;
      else {
        const parts = target.startsWith('/') ? __bao_url(host + target) : __bao_url(target);
        this.#url = parts?.[0] ?? `http://localhost${target}`;
      }
    }
    return this.#url;
  }
  get headers() { return (this.#headers ??= parseHeaders(this.#raw)); }
  // That of a request to a server is aborted when the client leaves.
  get signal() {
    if (this.#signal) return this.#signal;
    const signal = this.#signal = makeSignal(), gone = () => { fireSignal(signal, new DOMException('The connection was closed.', 'AbortError')); };
    if (this.#id !== undefined) departed.has(this.#id) ? gone() : leaving.set(this.#id, gone);
    return signal;
  }
  get redirect() { return this.#redirect; }
  get cache() { return this.#options?.cache ?? 'default'; }
  get credentials() { return this.#options?.credentials ?? 'same-origin'; }
  get mode() { return this.#options?.mode ?? 'cors'; }
  get referrer() { return this.#options?.referrer ?? 'about:client'; }
  get referrerPolicy() { return this.#options?.referrerPolicy ?? ''; }
  get integrity() { return this.#options?.integrity ?? ''; }
  get keepalive() { return this.#options?.keepalive ?? false; }
  get destination() { return ''; }
  get duplex() { return 'half'; }
  clone() {
    checkBody(this);
    const copy = new Request(this.url, { method: this.method, headers: this.headers, signal: this.#signal, redirect: this.#redirect });
    copy.#options = this.#options;
    copyBody(this, copy);
    return copy;
  }
  [CUSTOM](depth, options, inspect) { return depth < 0 ? '[Request]' : showParts('Request', this, ['method', 'url', 'headers', 'destination', 'referrer', 'referrerPolicy', 'mode', 'credentials', 'cache', 'redirect', 'integrity', 'keepalive', 'signal'], options, inspect); }
  get [Symbol.toStringTag]() { return 'Request'; }
}
const parsePeer = (text) => {
  text = text.split('\x01', 1)[0]; // what follows is the client's certificate
  const at = text.lastIndexOf(':');
  if (at < 0) return null;
  let address = text.slice(0, at).replace(/^\[|\]$/g, '');
  const family = address.includes(':') ? 'IPv6' : 'IPv4';
  if (family === 'IPv6') {
    const mapped = /^0:0:0:0:0:ffff:([\da-f]+):([\da-f]+)$/.exec(address);
    if (mapped) {
      const [high, low] = [parseInt(mapped[1], 16), parseInt(mapped[2], 16)];
      address = `::ffff:${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
    } else if (!address.includes('%')) address = __bao_url(`http://[${address}]/`)?.[2] ? new URL(`http://[${address}]/`).hostname.slice(1, -1) : address;
  }
  return { address, port: Number(text.slice(at + 1)), family };
};
internal.splitAddress = (text) => parsePeer(text) ?? { address: text, port: undefined, family: undefined };
const makeRequest = Request.make, requestId = Request.id, headerOf = Request.header, peerOf = Request.peer;
for (const name of ['make', 'id', 'peer', 'header']) delete Request[name];

// Certificates and keys as one PEM text. What separates the parts of an option cannot be in it.
const pemText = (value) => {
  const text = [value ?? []].flat().map((v) => (typeof v === 'string' ? v : __bao_decode(v instanceof Blob ? blobBytes(v) : viewOf(v), false))).join('\n');
  if (/[\0\x01]/.test(text)) throw new TypeError('tls: certificates and keys must be PEM text');
  return text;
};
const refuseTls = (options) => {
  for (const name of ['pfx', 'crl']) if (options[name] !== undefined && options[name] !== null) throw Object.assign(new TypeError(`tls: bao does not support the option \`${name}\``), { code: 'ERR_METHOD_NOT_IMPLEMENTED' });
};
// The authorities to trust when a program names none: nothing for the system's. A program can set
// them (tls.setDefaultCACertificates), and NODE_EXTRA_CA_CERTS adds a file of them.
let authorities;
const readText = (path) => __bao_decode(__bao_file(1, path), false);
const systemAuthorities = () => {
  for (const path of ['/etc/ssl/certs/ca-certificates.crt', '/etc/pki/tls/certs/ca-bundle.crt', '/etc/ssl/ca-bundle.pem', '/etc/ssl/cert.pem']) {
    try { return readText(path); } catch { /* the next */ }
  }
  return '';
};
const extraAuthorities = () => {
  const path = process.env.NODE_EXTRA_CA_CERTS;
  if (!path) return '';
  try { return readText(path); } catch (error) {
    process.stderr.write(`Warning: Ignoring extra certs from \`${path}\`, load failed: ${error.message}\n`);
    return '';
  }
};
const defaultAuthorities = () => {
  if (authorities === undefined) { const extra = extraAuthorities(); authorities = extra && `${systemAuthorities()}\n${extra}`; }
  return authorities;
};
// Whom a client trusts, and who it says it is: see `tls_for` in core/sockets.ei. Empty for the
// system's authorities.
const trustText = (options) => {
  refuseTls(options);
  const { rejectUnauthorized = true } = options, ca = pemText(options.ca) || defaultAuthorities(), cert = pemText(options.cert), key = pemText(options.key);
  if (!cert !== !key) throw new TypeError('tls: `cert` and `key` are needed together');
  return rejectUnauthorized !== false && !options.unnamed && !ca && !cert ? '' : [rejectUnauthorized !== false ? (options.unnamed ? 'unnamed' : '') : options.unnamed ? 'insecure unnamed' : 'insecure', ca, cert, key].join('\x01');
};

const NO_BODY = [101, 103, 204, 205, 304];
class Response extends Body {
  #status; #statusText; #url = ''; #redirected = false; #type = 'default';
  // Made when somebody asks for them: until then, only a content type is there, if any.
  #headers; #contentType = null;
  constructor(body = null, init = {}) {
    super();
    init ??= {};
    const status = init.status === undefined ? 200 : Math.trunc(Number(init.status));
    if (!(status >= 200 && status <= 599) && status !== 101) throw new RangeError(`Response: ${init.status} is not a status from 200 to 599`);
    this.#status = status;
    this.#statusText = `${init.statusText ?? ''}`;
    if (!/^[\t\x20-\x7e\x80-\xff]*$/.test(this.#statusText)) throw new TypeError('Response: the statusText has characters that are not allowed');
    if (init.headers !== undefined && init.headers !== null) this.#headers = new Headers(init.headers);
    if (body !== null) {
      if (NO_BODY.includes(status)) throw new TypeError(`Response: status ${status} cannot have a body`);
      const type = initBody(this, body);
      if (this.#headers === undefined) this.#contentType = type;
      else if (type && !this.#headers.has('content-type')) this.#headers.set('content-type', type);
    }
  }
  // In the host's form.
  static head(response) {
    if (response.#headers !== undefined) return joinHeaders(response.#headers);
    return response.#contentType === null ? '' : `content-type\0${response.#contentType}\0`;
  }
  static json(data, init = {}) {
    const text = JSON.stringify(data);
    if (text === undefined) throw new TypeError('Response.json: the value cannot be written as JSON');
    const response = new Response(text, init);
    if (init?.headers === undefined || init.headers === null) response.#contentType = 'application/json';
    else if (!new Headers(init.headers).has('content-type')) response.#headers.set('content-type', 'application/json');
    return response;
  }
  static redirect(url, status = 302) {
    if (![301, 302, 303, 307, 308].includes(status)) throw new RangeError(`Response.redirect: ${status} is not a redirect`);
    const response = new Response(null, { status, headers: { location: new URL(url, globalThis.location?.href).href } });
    fixHeaders(response.#headers);
    return response;
  }
  static error() {
    const response = new Response();
    response.#status = 0;
    response.#type = 'error';
    fixHeaders(response.headers);
    return response;
  }
  // What `fetch` got.
  static make(status, url, headers, bytes, redirected) {
    const response = new Response();
    response.#status = status;
    response.#statusText = STATUS_TEXT[status] ?? '';
    response.#headers = fixHeaders(headers);
    response.#url = url;
    response.#redirected = redirected;
    response.#type = 'basic';
    if (!NO_BODY.includes(status)) giveBody(response, bytes);
    return response;
  }
  get status() { return this.#status; }
  get statusText() { return this.#statusText; }
  get ok() { return this.#status >= 200 && this.#status < 300; }
  get headers() {
    if (this.#headers === undefined) {
      this.#headers = new Headers();
      if (this.#contentType !== null) this.#headers.set('content-type', this.#contentType);
    }
    return this.#headers;
  }
  get url() { return this.#url; }
  get redirected() { return this.#redirected; }
  get type() { return this.#type; }
  clone() {
    checkBody(this);
    const copy = new Response();
    copy.#status = this.#status;
    copy.#statusText = this.#statusText;
    copy.#headers = new Headers(this.headers);
    copy.#url = this.#url;
    copy.#redirected = this.#redirected;
    copy.#type = this.#type;
    copyBody(this, copy);
    return copy;
  }
  [CUSTOM](depth, options, inspect) { return depth < 0 ? '[Response]' : showParts('Response', this, ['status', 'statusText', 'headers', 'body', 'bodyUsed', 'ok', 'redirected', 'type', 'url'], options, inspect); }
  get [Symbol.toStringTag]() { return 'Response'; }
}
const makeResponse = Response.make, headOf = Response.head;
delete Response.make;
delete Response.head;
const STATUS_TEXT = {
  200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 206: 'Partial Content', 301: 'Moved Permanently', 302: 'Found',
  303: 'See Other', 304: 'Not Modified', 307: 'Temporary Redirect', 308: 'Permanent Redirect', 400: 'Bad Request', 401: 'Unauthorized',
  403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable', 408: 'Request Timeout', 409: 'Conflict',
  410: 'Gone', 413: 'Content Too Large', 415: 'Unsupported Media Type', 418: "I'm a Teapot", 422: 'Unprocessable Content',
  429: 'Too Many Requests', 500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

// data: and blob: URLs
const percentDecode = (text) => Uint8Array.from(text.replace(/%([0-9a-f]{2})/gi, (_, byte) => String.fromCharCode(parseInt(byte, 16))), (c) => c.charCodeAt(0));
const dataResponse = (href) => {
  const at = href.indexOf(',');
  if (at < 0) return null;
  let type = href.slice(5, at).replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, ''), bytes = percentDecode(href.slice(at + 1));
  const base64 = /; *base64$/i.exec(type);
  if (base64) {
    type = type.slice(0, base64.index);
    try { bytes = Uint8Array.fromBase64(latin1(bytes)); } catch { return null; }
  }
  const mime = parseMime(type.startsWith(';') ? `text/plain${type}` : type);
  return makeResponse(200, href, new Headers({ 'content-type': mime ? mimeText(mime) : 'text/plain;charset=US-ASCII' }), bytes, false);
};
const objectURLs = new Map();
Object.defineProperties(URL, {
  createObjectURL: { value(blob) {
    if (!(blob instanceof Blob)) throw new TypeError('URL.createObjectURL: expected a Blob');
    const url = `blob:nodedata:${randomUUID()}`;
    objectURLs.set(url, blob);
    return url;
  }, writable: true, enumerable: true, configurable: true },
  revokeObjectURL: { value(url) { if (!arguments.length) throw internal.check.missing('url'); objectURLs.delete(`${url}`); }, writable: true, enumerable: true, configurable: true },
});
internal.resolveObjectURL = (url) => { const blob = objectURLs.get(`${url}`); return blob && giveBlob(blobBytes(blob), blob.type); };
const localResponse = ({ method }, url) => {
  const href = url.href.slice(0, url.href.length - url.hash.length), blob = objectURLs.get(href);
  if (url.protocol === 'data:') return dataResponse(href);
  return blob && method === 'GET' ? makeResponse(200, href, new Headers({ 'content-type': blob.type, 'content-length': `${blob.size}` }), blobBytes(blob), false) : null;
};

const fetch = async (input, init) => {
  const request = new Request(input, init), url = new URL(request.url), { signal, redirect } = request;
  signal.throwIfAborted();
  const timed = internal.timedFetch(url.href);
  if (url.protocol === 'data:' || url.protocol === 'blob:') {
    const response = localResponse(request, url);
    if (!response) throw new TypeError('fetch failed', { cause: new Error(`there is nothing at this ${url.protocol} URL`) });
    return response;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TypeError('fetch failed', { cause: new Error(`the scheme ${url.protocol} is not supported`) });
  }
  url.hash = '';
  const { headers } = request;
  if (!headers.has('accept')) headers.set('accept', '*/*');
  if (!headers.has('user-agent')) headers.set('user-agent', 'bao');
  if (!headers.has('accept-encoding')) headers.set('accept-encoding', headers.has('range') ? 'identity' : 'gzip, deflate, zstd');
  const body = await takeBody(request);
  signal.throwIfAborted();
  const joined = joinHeaders(headers);
  // Whom to trust instead of the system's authorities, as in Bun.
  if (init?.tls?.checkServerIdentity !== undefined) throw new TypeError('fetch: bao cannot ask a checkServerIdentity of yours; node:https can');
  const trust = trustText(init?.tls ?? {});
  const start = `${request.method}\0${url.href}\0${redirect === 'follow' ? 20 : 0}\0${trust}\0`;
  const head = typeof joined === 'string' ? start + joined : concat([__bao_encode(start), joined]);

  const id = ++lastOperation, answer = __bao_op(id, FETCH, 0, head, body ?? undefined);
  let bytes, fail = null; // `fail` ends the body's stream
  const aborted = Promise.withResolvers();
  aborted.promise.catch(() => {});
  const giveUp = () => { __bao_abort(id); __bao_queue(id, ABORT); };
  const stop = () => { giveUp(); fail ? fail(signal.reason) : aborted.reject(signal.reason); };
  signal.addEventListener('abort', stop, { once: true });
  const over = () => signal.removeEventListener('abort', stop);
  try {
    bytes = await Promise.race([answer, aborted.promise]);
  } catch (error) {
    over();
    if (signal.aborted) throw signal.reason;
    throw new TypeError('fetch failed', { cause: Object.assign(error, { code: codeOf(error.message) }) });
  }
  const length = new DataView(bytes.buffer).getUint32(0, true);
  const text = latin1(bytes.subarray(4, 4 + length)), first = text.indexOf('\0'), second = text.indexOf('\0', first + 1);
  const status = Number(text.slice(0, first)), finalUrl = text.slice(first + 1, second), goesOn = text[second + 1] === '1';
  if (redirect === 'error' && status >= 300 && status < 400 && status !== 304) {
    over();
    if (goesOn) giveUp();
    throw new TypeError('fetch failed', { cause: new Error('unexpected redirect') });
  }
  let data = bytes.slice(4 + length);
  const answerHeaders = parseHeaders(text.slice(second + 3)), whole = timed(status, answerHeaders);
  if (!goesOn) { over(); whole(data.length); } else {
    let size = data.length;
    const start = data;
    data = new ReadableStream({
      start(controller) {
        fail = (reason) => controller.error(reason);
        if (start.length) controller.enqueue(start);
      },
      async pull(controller) {
        let piece;
        try { piece = await operation(PULL, id); } catch (error) {
          over();
          if (signal.aborted) return;
          throw new TypeError('terminated', { cause: Object.assign(error, { code: codeOf(error.message) }) });
        }
        if (signal.aborted) return;
        if (piece.length) { size += piece.length; controller.enqueue(piece); } else { over(); controller.close(); whole(size); }
      },
      cancel() { over(); giveUp(); },
    }, { highWaterMark: 0 });
    unread.register(data, id);
  }
  return makeResponse(status, finalUrl, answerHeaders, data, finalUrl !== url.href);
};
// A response that is dropped without being read gives its connection back.
const unread = new FinalizationRegistry((id) => __bao_queue(id, ABORT));
expose({ Blob, File, FormData, Headers, Request, Response, fetch });
