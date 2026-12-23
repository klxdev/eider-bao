// node:fs: the promise functions (also node:fs/promises), the synchronous ones and those with
// a callback, over the same operations.
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const { operation, codeOf, FILE, asBuffer, fromText, viewOf } = globalThis.__bao_internal;
// core/files.ei has the same list.
const READ = 1, WRITE = 2, APPEND = 3, STAT = 4, LSTAT = 5, LIST = 6, MKDIR = 7, REMOVE = 8, RENAME = 9, COPY = 10, REALPATH = 11, SYMLINK = 12, CHMOD = 13;
const DESCRIPTION = {
  ENOENT: 'no such file or directory', EEXIST: 'file already exists', ENOTDIR: 'not a directory', EISDIR: 'illegal operation on a directory',
  EACCES: 'permission denied', EPERM: 'operation not permitted', ENOTEMPTY: 'directory not empty',
};
const ERRNO = { EPERM: -1, ENOENT: -2, EACCES: -13, EEXIST: -17, ENOTDIR: -20, EISDIR: -21, ENOTEMPTY: -39 };
const make = (code, syscall, path, message = DESCRIPTION[code]) =>
  Object.assign(new Error(`${code}: ${message}, ${syscall} '${path}'`), { errno: ERRNO[code], code, syscall, path });
const translate = (error, syscall, path) => {
  const code = codeOf(error.message);
  if (code === 'EISDIR' && syscall === 'open') return Object.assign(new Error('EISDIR: illegal operation on a directory, read'), { errno: -21, code, syscall: 'read' });
  return code ? make(code, syscall, path, DESCRIPTION[code] ?? error.message) : Object.assign(error, { syscall, path });
};
const pathOf = (path) => {
  if (path instanceof URL) path = fileURLToPath(path);
  else if (path instanceof Uint8Array) path = new TextDecoder().decode(path);
  if (typeof path !== 'string') throw Object.assign(new TypeError('The "path" argument must be of type string or an instance of Buffer or URL.'), { code: 'ERR_INVALID_ARG_TYPE' });
  if (path.includes('\0')) throw Object.assign(new TypeError('The path must not have null bytes'), { code: 'ERR_INVALID_ARG_VALUE' });
  return path;
};
const encodingOf = (options) => (typeof options === 'string' ? options : options?.encoding);
const bytesOf = (data, options) => (typeof data === 'string' ? fromText(data, encodingOf(options) ?? 'utf8') : viewOf(data));

class Stats {
  constructor(size, kind, mode, ns) {
    this.size = size;
    this.mode = mode;
    this.mtimeMs = ns / 1e6;
    this.mtime = new Date(this.mtimeMs);
    Object.defineProperty(this, 'kind', { value: kind });
  }
  isFile() { return this.kind === 1; }
  isDirectory() { return this.kind === 2; }
  isSymbolicLink() { return this.kind === 4; }
}
class Dirent {
  constructor(name, parentPath, kind) {
    this.name = name;
    this.parentPath = parentPath;
    Object.defineProperty(this, 'kind', { value: kind });
  }
  isFile() { return this.kind === 1; }
  isDirectory() { return this.kind === 2; }
  isSymbolicLink() { return this.kind === 4; }
}
const text = (bytes) => new TextDecoder().decode(bytes);

// Each function is a generator that yields operations: [operation, system call, path, data].
// It runs to its end at once for the synchronous form, and waits between them for the other.
const statWith = (name, op) => function* (path, options) {
  path = pathOf(path);
  try {
    const [size, kind, mode, ns] = text(yield [op, name, path]).split(' ').map(Number);
    return new Stats(size, kind, mode, ns);
  } catch (error) {
    if (error.code === 'ENOENT' && options?.throwIfNoEntry === false) return undefined;
    throw error;
  }
};
const statOf = statWith('stat', STAT), lstatOf = statWith('lstat', LSTAT);
const kindOf = function* (path) {
  try { return (yield* lstatOf(path)).kind; } catch (error) { if (error.code === 'ENOENT') return 0; throw error; }
};
function* list(path) {
  return text(yield [LIST, 'scandir', path]).split('\0').slice(0, -1).map((entry) => ({ kind: Number(entry[0]), name: entry.slice(1) }));
}
const functions = {
  *readFile(path, options) {
    const encoding = encodingOf(options), buffer = asBuffer(yield [READ, 'open', pathOf(path)]);
    return encoding && encoding !== 'buffer' ? buffer.toString(encoding) : buffer;
  },
  *writeFile(path, data, options) {
    path = pathOf(path);
    const flag = options?.flag ?? 'w';
    if (flag.includes('x') && (yield* kindOf(path))) throw make('EEXIST', 'open', path);
    yield [flag.startsWith('a') ? APPEND : WRITE, 'open', path, bytesOf(data, options)];
    if (options?.mode !== undefined) yield [CHMOD, 'chmod', path, String(options.mode)];
  },
  *appendFile(path, data, options) { yield [APPEND, 'open', pathOf(path), bytesOf(data, options)]; },
  stat: statOf,
  lstat: lstatOf,
  *access(path) { yield [STAT, 'access', pathOf(path)]; },
  *readdir(path, options) {
    path = pathOf(path);
    const out = [];
    const read = function* (directory, prefix) {
      for (const { name, kind } of yield* list(directory)) {
        out.push(options?.withFileTypes ? new Dirent(name, directory, kind) : prefix + name);
        if (options?.recursive && kind === 2) yield* read(join(directory, name), `${prefix}${name}/`);
      }
    };
    yield* read(path, '');
    return out;
  },
  *mkdir(path, options) {
    path = pathOf(path);
    if (options?.recursive) {
      let first;
      for (let at = resolve(path); !(yield* kindOf(at)); at = resolve(at, '..')) first = at;
      yield [MKDIR, 'mkdir', path];
      return first;
    }
    if (yield* kindOf(path)) throw make('EEXIST', 'mkdir', path);
    if (!(yield* kindOf(resolve(path, '..')))) throw make('ENOENT', 'mkdir', path);
    yield [MKDIR, 'mkdir', path];
  },
  *rm(path, options) {
    path = pathOf(path);
    const kind = yield* kindOf(path);
    if (!kind && !options?.force) throw make('ENOENT', 'lstat', path);
    if (kind === 2 && !options?.recursive) throw Object.assign(new Error(`Path is a directory: rm returned EISDIR (is a directory) ${path}`), { code: 'ERR_FS_EISDIR', syscall: 'rm', path });
    if (kind) yield [REMOVE, 'rm', path];
  },
  *unlink(path) {
    path = pathOf(path);
    const kind = yield* kindOf(path);
    if (!kind) throw make('ENOENT', 'unlink', path);
    if (kind === 2) throw make('EPERM', 'unlink', path);
    yield [REMOVE, 'unlink', path];
  },
  *rmdir(path) {
    path = pathOf(path);
    const kind = yield* kindOf(path);
    if (!kind) throw make('ENOENT', 'rmdir', path);
    if (kind !== 2) throw make('ENOTDIR', 'rmdir', path);
    if ((yield* list(path)).length) throw make('ENOTEMPTY', 'rmdir', path);
    yield [REMOVE, 'rmdir', path];
  },
  *rename(from, to) { yield [RENAME, 'rename', pathOf(from), pathOf(to)]; },
  *copyFile(from, to) {
    from = pathOf(from);
    if ((yield* statOf(from)).kind === 2) throw make('EISDIR', 'copyfile', from);
    yield [COPY, 'copyfile', from, pathOf(to)];
  },
  *cp(from, to, options) {
    from = pathOf(from);
    if ((yield* statOf(from)).kind === 2 && !options?.recursive) throw Object.assign(new Error(`Recursive option not enabled, cannot copy a directory: ${from}`), { code: 'ERR_FS_EISDIR' });
    yield [COPY, 'cp', from, pathOf(to)];
  },
  *realpath(path) { return text(yield [REALPATH, 'realpath', pathOf(path)]); },
  *symlink(target, path) { yield [SYMLINK, 'symlink', pathOf(path), pathOf(target)]; },
  *chmod(path, mode) { yield [CHMOD, 'chmod', pathOf(path), String(typeof mode === 'string' ? parseInt(mode, 8) : mode)]; },
  *mkdtemp(prefix) {
    const path = pathOf(prefix) + crypto.randomUUID().slice(0, 6);
    yield* functions.mkdir(path);
    return path;
  },
};

const now = (run) => (...args) => {
  const steps = run(...args);
  let step = steps.next();
  while (!step.done) {
    const [op, syscall, path, data] = step.value;
    let result, failed;
    try { result = __bao_file(op, path, data); } catch (error) { failed = translate(error, syscall, path); }
    step = failed ? steps.throw(failed) : steps.next(result);
  }
  return step.value;
};
const later = (run) => async (...args) => {
  const steps = run(...args);
  let step = steps.next();
  while (!step.done) {
    const [op, syscall, path, data] = step.value;
    let result, failed;
    try { result = await operation(FILE, op, path, data); } catch (error) { failed = translate(error, syscall, path); }
    step = failed ? steps.throw(failed) : steps.next(result);
  }
  return step.value;
};
const withCallback = (run) => (...args) => {
  const callback = args.pop();
  if (typeof callback !== 'function') throw Object.assign(new TypeError('The "cb" argument must be of type function.'), { code: 'ERR_INVALID_ARG_TYPE' });
  later(run)(...args).then((value) => queueMicrotask(() => callback(null, value)), (error) => queueMicrotask(() => callback(error)));
};
const named = (wrap, suffix = '') => Object.fromEntries(Object.entries(functions).map(([name, run]) => {
  const f = wrap(run);
  Object.defineProperty(f, 'name', { value: name + suffix });
  return [name + suffix, f];
}));

export const constants = { F_OK: 0, X_OK: 1, W_OK: 2, R_OK: 4, COPYFILE_EXCL: 1 };
export const promises = { ...named(later), constants };
export const { readFile, writeFile, appendFile, stat: statWithCallback, lstat, access, readdir, mkdir, rm, unlink, rmdir, rename, copyFile, cp, realpath, symlink, chmod, mkdtemp } = named(withCallback);
export { statWithCallback as stat };
export const {
  readFileSync, writeFileSync, appendFileSync, statSync, lstatSync, accessSync, readdirSync, mkdirSync, rmSync, unlinkSync, rmdirSync,
  renameSync, copyFileSync, cpSync, realpathSync, symlinkSync, chmodSync, mkdtempSync,
} = named(now, 'Sync');
export const existsSync = (path) => { try { return !!statSync(path); } catch { return false; } };
export default { ...named(withCallback), ...named(now, 'Sync'), existsSync, promises, constants, Stats, Dirent };
export { Stats, Dirent };
