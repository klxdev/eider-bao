// Bao.file, Bao.write and Bao.spawn, and the small things of Bao.
const FILES = { read: 1, write: 2, stat: 4, mkdir: 7, remove: 8, copy: 10, chmod: 13, part: 14 };
const TYPES = Object.fromEntries(`html text/html htm text/html css text/css js text/javascript mjs text/javascript cjs text/javascript jsx text/javascript ts text/javascript tsx text/javascript
json application/json map application/json webmanifest application/manifest+json txt text/plain md text/markdown csv text/csv xml application/xml svg image/svg+xml png image/png jpg image/jpeg
jpeg image/jpeg gif image/gif webp image/webp avif image/avif ico image/x-icon bmp image/bmp woff font/woff woff2 font/woff2 ttf font/ttf otf font/otf mp3 audio/mpeg wav audio/wav ogg audio/ogg
mp4 video/mp4 webm video/webm mov video/quicktime pdf application/pdf zip application/zip gz application/gzip tar application/x-tar wasm application/wasm toml application/toml yaml text/yaml yml text/yaml`
  .split(/\s+/).reduce((all, word, i, words) => { if (i % 2) all.push([words[i - 1], word]); return all; }, []));
const typeOf = (path) => {
  const type = TYPES[/\.([^./]+)$/.exec(path)?.[1].toLowerCase()] ?? 'application/octet-stream';
  return /^text\/|javascript|json$/.test(type) ? `${type};charset=utf-8` : type;
};
const pathOf = (path) => {
  if (path instanceof URL) return requireBuiltin('url').fileURLToPath(path);
  if (typeof path === 'number') return `/dev/fd/${path}`;
  if (typeof path === 'string') return path.startsWith('file:') ? requireBuiltin('url').fileURLToPath(path) : path;
  return __bao_decode(viewOf(path), false);
};
// An error of the system as node:fs has it.
const fileError = (error, syscall, path) => {
  const code = codeOf(error.message), [, number] = /^errno (\d+)/.exec(error.message) ?? [];
  return Object.assign(new Error(`${code ?? error.message}: ${syscall} '${path}'`), { code, syscall, path, ...(number && { errno: -number }) });
};
const fileOp = async (name, path, data) => {
  try { return await operation(FILE, FILES[name], path, data); } catch (error) { throw fileError(error, name === 'part' || name === 'read' ? 'open' : name, path); }
};
const statOf = (path) => {
  let text;
  try { text = __bao_decode(__bao_file(FILES.stat, path), false); } catch { return null; }
  const [size, kind, , time] = text.split(' ').map(Number);
  return { size, kind, time: Math.floor(time / 1e6) };
};
const BLOCK = 65536;

// For openAsBlob of node:fs: a part of a file, which must not have changed.
class PathBlob extends Blob {
  #path; #same; #from; #size;
  constructor(path, type, size, same, from = 0) {
    super();
    [this.#path, this.#same, this.#from, this.#size] = [path, same, from, size];
    deferBlob(this, () => { this.#check(); return __bao_file(FILES.part, path, `${from} ${size}`); }, type);
  }
  #check() { if (!this.#same()) throw new DOMException('The blob could not be read', 'NotReadableError'); }
  get size() { return this.#size; }
  async bytes() { this.#check(); return this.#size ? fileOp('part', this.#path, `${this.#from} ${this.#size}`) : new Uint8Array(0); }
  async arrayBuffer() { return (await this.bytes()).buffer; }
  async text() { return new TextDecoder().decode(await this.bytes()); }
  stream() { return new ReadableStream({ type: 'bytes', pull: async (controller) => { const all = await this.bytes(); if (all.length) controller.enqueue(all); controller.close(); } }); }
  slice(start = 0, end = this.#size, type = '') {
    const place = (at) => { at = Math.trunc(Number(at)) || 0; return at < 0 ? Math.max(0, this.#size + at) : Math.min(at, this.#size); }, from = place(start);
    return new PathBlob(this.#path, `${type}`, Math.max(0, place(end) - from), this.#same, this.#from + from);
  }
}
Object.defineProperty(PathBlob, 'name', { value: 'Blob' });
Object.defineProperty(PathBlob.prototype, 'constructor', { value: Blob });
internal.fileBlob = (path, type, size, same) => new PathBlob(path, type, size, same);

// A file that is read when its content is asked for. With `from` and `to`, a part of it.
class BaoFile extends Blob {
  #path; #from; #to;
  constructor(path, { type } = {}, from = 0, to = Infinity) {
    super();
    this.#path = pathOf(path);
    this.#from = from;
    this.#to = to;
    deferBlob(this, () => {
      try { return this.#whole ? __bao_file(FILES.read, this.#path) : __bao_file(FILES.part, this.#path, `${this.#from} ${this.size}`); } catch (error) { throw fileError(error, 'open', this.#path); }
    }, type === undefined ? typeOf(this.#path) : `${type}`);
  }
  static place(file) { return [file.#path, file.#from]; }
  get #whole() { return this.#from === 0 && this.#to === Infinity; }
  get name() { return this.#path; }
  get size() { return Math.max(0, Math.min(this.#to, statOf(this.#path)?.size ?? 0) - this.#from); }
  get lastModified() { return statOf(this.#path)?.time ?? 0; }
  async exists() { return statOf(this.#path)?.kind === 1; }
  async bytes() { return this.#whole ? fileOp('read', this.#path) : fileOp('part', this.#path, `${this.#from} ${this.size}`); }
  async arrayBuffer() { return (await this.bytes()).buffer; }
  async text() { return new TextDecoder().decode(await this.bytes()); }
  async json() { return JSON.parse(await this.text()); }
  async formData() { return new Response(this).formData(); }
  slice(start = 0, end = Infinity, type = this.type) {
    if (typeof start === 'string') [start, end, type] = [0, Infinity, start];
    if (typeof end === 'string') [end, type] = [Infinity, end];
    const place = (at) => { at = Math.trunc(at) || (at === Infinity ? at : 0); return at < 0 ? Math.max(0, this.size + at) : at; };
    const from = this.#from + place(start);
    return new BaoFile(this.#path, { type }, from, Math.max(from, Math.min(this.#to, this.#from + place(end))));
  }
  stream() {
    let at = this.#from;
    const path = this.#path, to = this.#to;
    return new ReadableStream({ type: 'bytes', async pull(controller) {
      const piece = await fileOp('part', path, `${at} ${Math.min(BLOCK * 4, to - at)}`);
      at += piece.length;
      if (piece.length) controller.enqueue(piece);
      if (!piece.length || at >= to) { controller.close(); controller.byobRequest?.respond(0); }
    } }, { highWaterMark: 0 });
  }
  async stat() { return requireBuiltin('fs/promises').stat(this.#path); }
  async delete() { return requireBuiltin('fs/promises').unlink(this.#path); }
  unlink() { return this.delete(); }
  write(data, options) { return writeFile(this, data, options); }
  // Writes piece by piece, in order: write, flush and end answer how many bytes.
  writer() {
    const file = requireBuiltin('fs').createWriteStream(this.#path);
    let waiting = 0, failed, wrote = Promise.resolve();
    file.on('error', (error) => { failed = error; });
    const check = () => { if (failed) throw failed; };
    return {
      write(data) {
        check();
        const bytes = typeof data === 'string' ? __bao_encode(data) : viewOf(data).slice();
        waiting += bytes.length;
        wrote = new Promise((resolve) => { file.write(bytes, resolve); });
        return bytes.length;
      },
      async flush() { await wrote; check(); const n = waiting; waiting = 0; return n; },
      async end(error) { const n = waiting; await new Promise((resolve) => { file.once('close', resolve); if (error) file.destroy(error); else file.end(); }); check(); return n; },
      ref() {}, unref() {},
    };
  }
}
const placeOf = BaoFile.place;
delete BaoFile.place;

const writeFile = async (to, data, { createPath = true, mode } = {}) => {
  const path = to instanceof BaoFile ? placeOf(to)[0] : pathOf(to);
  if (data instanceof Response || data instanceof Request) {
    const { body } = data;
    if (!body) data = '';
    else {
      const out = new BaoFile(path).writer(); // a large body does not stay in memory
      let size = 0;
      for await (const piece of body) { size += out.write(piece); if (size % (1 << 22) < piece.length) await out.flush(); }
      await out.end();
      return size;
    }
  }
  if (Array.isArray(data)) data = new Blob(data);
  const bytes = typeof data === 'string' ? data : data instanceof Blob ? await data.bytes() : viewOf(data);
  try { await operation(FILE, FILES.write, path, bytes); } catch (error) {
    if (!createPath || codeOf(error.message) !== 'ENOENT' || !path.includes('/')) throw fileError(error, 'open', path);
    await fileOp('mkdir', path.replace(/\/[^/]*$/, '') || '/');
    await fileOp('write', path, bytes);
  }
  if (mode !== undefined) await fileOp('chmod', path, String(mode));
  return typeof bytes === 'string' ? __bao_encode(bytes).length : bytes.length;
};

const escapeHTML = (text) => `${text}`.replace(/[&<>"']/g, (c) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": '#x27' }[c]};`);
const which = (name, { PATH = env.PATH, cwd = '' } = {}) => {
  const fs = requireBuiltin('fs'), path = requireBuiltin('path');
  for (const dir of name.includes('/') ? [cwd] : `${PATH ?? ''}`.split(':')) {
    const file = path.resolve(dir, name);
    try { fs.accessSync(file, fs.constants.X_OK); if (fs.statSync(file).isFile()) return file; } catch {}
  }
  return null;
};
const EXTRAS = {
  file: (path, options) => new BaoFile(path, options),
  write: writeFile,
  sleep: (time) => new Promise((resolve) => { setTimeout(resolve, time instanceof Date ? time - Date.now() : time); }),
  which, escapeHTML,
  nanoseconds: () => Math.round(performance.now() * 1e6),
  inspect: (value, options) => requireBuiltin('util').inspect(value, options),
  deepEquals: (a, b) => requireBuiltin('util').isDeepStrictEqual(a, b),
  fileURLToPath: (url) => requireBuiltin('url').fileURLToPath(url),
  pathToFileURL: (path) => requireBuiltin('url').pathToFileURL(path),
  resolveSync: (name, from) => __bao_resolve(name, from.endsWith('/') ? `${from}_` : `${from}/_`),
  gzipSync: (data) => new Uint8Array(requireBuiltin('zlib').gzipSync(data)), gunzipSync: (data) => new Uint8Array(requireBuiltin('zlib').gunzipSync(data)),
  spawn: (...args) => requireBuiltin('bao:spawn').spawn(...args),
  spawnSync: (...args) => requireBuiltin('bao:spawn').spawnSync(...args),
  build: async (options) => requireBuiltin('bao:build')(options),
};
