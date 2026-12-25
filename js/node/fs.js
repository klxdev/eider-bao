// node:fs: the promise functions (also node:fs/promises), the synchronous ones and those with
// a callback, over the same operations.
const { join, resolve, basename, dirname, isAbsolute, sep } = require('path');
const { fileURLToPath } = require('url');
const { operation, codeOf, FILE, asBuffer, fromText, viewOf, check, running } = globalThis.__bao_internal;
// core/files.ei has the same list.
const READ = 15, REMOVE = 8, RENAME = 9, REALPATH = 11, SYMLINK = 12, CHMOD = 13;
// And host/files.cpp these.
const [OPEN, CLOSE, READ_FD, WRITE_FD, STAT, LSTAT, FSTAT, FTRUNCATE, FSYNC, READLINK, UTIMES, LINK, CHOWN, ACCESS, TRUNCATE, MKDIR_ONE, RMDIR, UNLINK, FUTIMES, FCHMOD, STATFS, FDATASYNC, LUTIMES,
  MKDTEMP, LCHOWN, FCHOWN] = Array.from({ length: 26 }, (_, i) => i + 20);
// The files that a worker leaves open are closed with it.
const tracks = !!globalThis.__bao_internal.worker?.trackFiles, tracked = (fd) => { if (tracks && __bao_track(fd, true)) process.emitWarning(`File descriptor ${fd} opened in unmanaged mode twice`); return fd; };
const COPY_OVER = 52, LIST = 56, MKSTEMP = 57;
const ERRORS = {
  EPERM: [1, 'operation not permitted'], ENOENT: [2, 'no such file or directory'], EINTR: [4, 'interrupted system call'], EIO: [5, 'i/o error'], ENXIO: [6, 'no such device or address'],
  EBADF: [9, 'bad file descriptor'], EAGAIN: [11, 'resource temporarily unavailable'], ENOMEM: [12, 'not enough memory'], EACCES: [13, 'permission denied'], EBUSY: [16, 'resource busy or locked'],
  EEXIST: [17, 'file already exists'], EXDEV: [18, 'cross-device link not permitted'], ENODEV: [19, 'no such device'], ENOTDIR: [20, 'not a directory'], EISDIR: [21, 'illegal operation on a directory'],
  EINVAL: [22, 'invalid argument'], ENFILE: [23, 'file table overflow'], EMFILE: [24, 'too many open files'], ENOTTY: [25, 'inappropriate ioctl for device'], ETXTBSY: [26, 'text file is busy'],
  EFBIG: [27, 'file too large'], ENOSPC: [28, 'no space left on device'], ESPIPE: [29, 'invalid seek'], EROFS: [30, 'read-only file system'], EMLINK: [31, 'too many links'], EPIPE: [32, 'broken pipe'],
  ENAMETOOLONG: [36, 'name too long'], ENOTEMPTY: [39, 'directory not empty'], ELOOP: [40, 'too many symbolic links encountered'], ENOTSUP: [95, 'operation not supported on socket'],
};
const DESCRIPTION = Object.fromEntries(Object.entries(ERRORS).map(([code, [, text]]) => [code, text]));
const ERRNO = Object.fromEntries(Object.entries(ERRORS).map(([code, [number]]) => [code, -number]));
const CODE = Object.fromEntries(Object.entries(ERRORS).map(([code, [number]]) => [number, code]));
const make = (code, syscall, path, message = DESCRIPTION[code], dest) =>
  Object.assign(new Error(`${code}: ${message}, ${syscall}${path === undefined ? '' : ` '${path}'`}${dest === undefined ? '' : ` -> '${dest}'`}`), { errno: ERRNO[code], code, syscall, ...(path !== undefined && { path }), ...(dest !== undefined && { dest }) });
const translate = (error, syscall, path, dest) => {
  const size = /^too large (\d+)$/.exec(error.message)?.[1];
  if (size) return check.make(RangeError, 'ERR_FS_FILE_TOO_LARGE', `File size (${size}) is greater than 2 GiB`);
  const number = /^errno (\d+)$/.exec(error.message)?.[1], code = number ? CODE[number] ?? `E${number}` : codeOf(error.message);
  if (code === 'EISDIR' && syscall === 'open') return Object.assign(new Error('EISDIR: illegal operation on a directory, read'), { errno: -21, code, syscall: 'read' });
  return code ? make(code, syscall, path, DESCRIPTION[code] ?? error.message, dest) : Object.assign(error, { syscall, path });
};
// The path as text or bytes, as it was given.
const plainPath = (path, name = 'path') => {
  if (path instanceof URL || (path !== null && typeof path === 'object' && path.href && path.protocol && path.auth === undefined && path.path === undefined)) path = fileURLToPath(path);
  if (typeof path !== 'string' && !(path instanceof Uint8Array)) throw check.invalidType(name, ['string', 'Buffer', 'URL'], path);
  if (path.includes(typeof path === 'string' ? '\0' : 0)) throw check.invalidValue(name, path, 'must be a string, Uint8Array, or URL without null bytes');
  return path;
};
const text = (bytes) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
const pathOf = (path, name) => { path = plainPath(path, name); return typeof path === 'string' ? path : text(path); };
const optionsOf = (options, otherwise) => {
  if (options === undefined || options === null || typeof options === 'function') return otherwise;
  if (typeof options === 'string') options = { ...otherwise, encoding: options };
  else if (typeof options !== 'object') throw check.invalidType('options', ['string', 'Object'], options);
  if (options.encoding && options.encoding !== 'buffer' && !Buffer.isEncoding(options.encoding)) throw check.invalidValue('encoding', options.encoding, 'is invalid encoding');
  check.signal(options.signal, 'options.signal');
  return options;
};
const encodingOf = (options) => optionsOf(options, {}).encoding || undefined;
// A name or path in the encoding that was asked for.
const encoded = (name, encoding) => (!encoding || encoding === 'utf8' || encoding === 'utf-8' ? name : encoding === 'buffer' ? Buffer.from(name) : Buffer.from(name).toString(encoding));
const aborted = (signal) => Object.assign(new Error('The operation was aborted', { cause: signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' });

const KIND = 0o170000, KINDS = { isFile: 0o100000, isDirectory: 0o040000, isSymbolicLink: 0o120000, isFIFO: 0o010000, isSocket: 0o140000, isCharacterDevice: 0o020000, isBlockDevice: 0o060000 };
const TIMES = ['atime', 'mtime', 'ctime', 'birthtime'], NS = Symbol('nanoseconds');
const setOwn = (object, name, value) => { Object.defineProperty(object, name, { value, enumerable: true, writable: true, configurable: true }); return value; };
class StatsBase {
  static fill(stats, [dev, mode, nlink, uid, gid, rdev, blksize, ino, size, blocks]) { return Object.assign(stats, { dev, mode, nlink, uid, gid, rdev, blksize, ino, size, blocks }); }
}
for (const name of Object.keys(KINDS)) Object.defineProperty(StatsBase.prototype, name, { value() { return (Number(this.mode) & KIND) === KINDS[name]; }, writable: true, configurable: true });
for (const name of TIMES) {
  const lazy = (field, make) => Object.defineProperty(StatsBase.prototype, field, {
    get() { return setOwn(this, field, make(this)); }, set(value) { setOwn(this, field, value); }, enumerable: true, configurable: true,
  });
  lazy(name, (stats) => new Date(Math.round(Number(stats[`${name}Ms`]))));
  lazy(`${name}Instant`, (stats) => new Temporal.Instant(stats[NS]?.[name] ?? stats[`${name}Ns`] ?? BigInt(Math.round(stats[`${name}Ms`])) * 1000000n));
}
const withTimes = (stats, times) => { // seconds and nanoseconds, in turn
  TIMES.forEach((name, i) => { stats[`${name}Ms`] = times[2 * i] * 1000 + times[2 * i + 1] / 1e6; });
  return stats;
};
function Stats(...values) {
  if (!new.target) return new Stats(...values);
  process.emitWarning('fs.Stats constructor is deprecated.', 'DeprecationWarning', 'DEP0180');
  return withTimes(StatsBase.fill(this, values), values.slice(10));
}
class BigIntStats extends StatsBase {}
Object.setPrototypeOf(Stats.prototype, StatsBase.prototype);
Object.setPrototypeOf(Stats, StatsBase);
const statsOf = (line, big) => {
  const words = line.split(' ');
  if (!big) {
    const values = words.map(Number), stats = withTimes(StatsBase.fill(Object.create(Stats.prototype), values), values.slice(10));
    Object.defineProperty(stats, NS, { value: Object.fromEntries(TIMES.map((name, i) => [name, BigInt(words[10 + 2 * i]) * 1000000000n + BigInt(words[11 + 2 * i])])) });
    return stats;
  }
  const values = words.map(BigInt), stats = StatsBase.fill(new BigIntStats(), values), ns = TIMES.map((_, i) => values[10 + 2 * i] * 1000000000n + values[11 + 2 * i]);
  TIMES.forEach((name, i) => { stats[`${name}Ms`] = ns[i] / 1000000n; });
  TIMES.forEach((name, i) => { stats[`${name}Ns`] = ns[i]; });
  return stats;
};
const NOTHING = Array(18).fill('0').join(' ');
// As core/files.ei has them.
const ENTRY = { isFile: 1, isDirectory: 2, isSymbolicLink: 4, isFIFO: 5, isSocket: 6, isCharacterDevice: 7, isBlockDevice: 8 };
const TYPE = Symbol('type');
class Dirent {
  constructor(name, parentPath, kind) {
    this.name = name;
    this.parentPath = parentPath;
    Object.defineProperty(this, TYPE, { value: kind });
  }
  // As it was called before.
  get path() { return this.parentPath; }
}
for (const name of Object.keys(KINDS)) Object.defineProperty(Dirent.prototype, name, { value() { return this[TYPE] === ENTRY[name]; }, writable: true, configurable: true });
const direntOf = (path, stats) => new Dirent(basename(path), dirname(path), ENTRY[Object.keys(KINDS).find((name) => stats[name]())] ?? 0);

// Each function is a generator that yields operations: [operation, system call, path, data].
// It runs to its end at once for the synchronous form, and waits between them for the other.
// What it yields besides: { signal } to stop there if it is aborted (not in the synchronous form),
// { sync: fd } for fsync as the module has it, and an answer of the user's to wait for.
const statWith = (name, op) => function* (path, options) {
  path = pathOf(path);
  const signal = options?.signal;
  check.signal(signal, 'options.signal');
  if (signal) yield { signal };
  try {
    const stats = statsOf(text(yield [op, name, path]), options?.bigint);
    if (signal) yield { signal };
    return stats;
  } catch (error) {
    if ((error.code === 'ENOENT' || error.code === 'ENOTDIR') && options?.throwIfNoEntry === false) return undefined;
    throw error;
  }
};
const statOf = statWith('stat', STAT), lstatOf = statWith('lstat', LSTAT);
// 0 if there is nothing, 2 for a directory, 1 for all else.
const kindOf = function* (path, stat = lstatOf) {
  try { return (yield* stat(path)).isDirectory() ? 2 : 1; } catch (error) { if (error.code === 'ENOENT') return 0; throw error; }
};
function* list(path, call = 'scandir') {
  return text(yield [LIST, call, path]).split('\0').slice(0, -1).map((entry) => ({ kind: Number(entry[0]), name: entry.slice(1) }));
}
// `given` is the path as it was given: the entries at the top have it, and all have bytes if it was bytes.
function* entriesOf(path, { recursive, withFileTypes, encoding } = {}, given = path, call = undefined) {
  const out = [], queue = [''], bytes = typeof given !== 'string' || encoding === 'buffer';
  for (const inner of queue) {
    const directory = inner ? join(path, inner) : path;
    for (const { name, kind } of yield* list(directory, call)) {
      const relative = inner ? `${inner}/${name}` : name;
      out.push(withFileTypes ? new Dirent(encoded(name, encoding), !inner ? given : bytes ? Buffer.from(directory) : directory, kind) : encoded(relative, encoding));
      if (!recursive) continue;
      let deeper = kind === 2;
      if (kind === 4) try { deeper = (yield* statOf(join(directory, name))).isDirectory(); } catch { /* it leads nowhere */ }
      if (deeper) queue.push(relative);
    }
  }
  return out;
}
const PIECE = 524288; // so much at a time, where a signal can stop it
function* writeAll(fd, bytes, signal) {
  for (let at = 0; at < bytes.length;) {
    if (signal) yield { signal };
    at += Number(text(yield [WRITE_FD, 'write', String(fd), at || bytes.length > PIECE ? bytes.subarray(at, at + PIECE) : bytes]));
  }
  if (signal) yield { signal };
}
const templateOf = (prefix) => {
  if (prefix.endsWith('X') && !templateOf.warned) {
    templateOf.warned = true;
    process.emitWarning('mkdtemp() and mkstemp() templates ending with X are not portable. For details see: https://nodejs.org/api/fs.html');
  }
  return prefix;
};
function* temporary(op, call, prefix) {
  try { return text(yield [op, call, prefix]); } catch (error) { throw make(error.code, call, `${prefix}XXXXXX`); }
}
// Links that lead to something without a name, as /dev/stdin does to a pipe.
function* realByHand(path, missing) {
  let done = '/', left = path.split('/').filter(Boolean);
  for (let links = 0; left.length;) {
    const at = join(done, left.shift());
    let link;
    try { yield* statOf(at); link = (yield* lstatOf(at)).isSymbolicLink(); } catch { throw missing; }
    if (!link) { done = at; continue; }
    const to = yield* functions.readlink(at);
    if (/^[a-z_]+:\[/.test(to)) { done = join(done, to); continue; }
    if (++links > 40) throw make('ELOOP', 'realpath', path);
    left = [...to.split('/').filter(Boolean), ...left];
    if (isAbsolute(to)) done = '/';
  }
  return done;
}
const functions = {
  *readFile(path, options) {
    options = optionsOf(options, {});
    const { encoding, signal, flag, buffer: room } = options, given = typeof path === 'number';
    if (room !== undefined && typeof room !== 'function' && !ArrayBuffer.isView(room)) throw check.invalidType('options.buffer', ['Buffer', 'TypedArray', 'DataView', 'Function'], room);
    let bytes;
    if (given || signal || (flag && flag !== 'r')) {
      if (given) checkFd(path); else path = pathOf(path);
      if (signal) yield { signal };
      const fd = given ? path : yield* functions.open(path, flag || 'r'), parts = [];
      try {
        for (;;) {
          if (signal) yield { signal };
          const part = yield [READ_FD, 'read', undefined, `${fd} ${signal ? PIECE : 65536} -1`];
          if (!part.length) break;
          parts.push(part);
        }
      } finally { if (!given) yield* functions.close(fd); }
      bytes = parts.length === 1 ? parts[0] : Buffer.concat(parts);
    } else bytes = yield [READ, 'open', pathOf(path)];
    let buffer = asBuffer(bytes);
    if (room !== undefined) { // memory of the program's own
      const own = viewOf(typeof room === 'function' ? room(buffer.length) : room);
      if (own.length < buffer.length) throw check.invalidValue('options.buffer', own, `is too small for ${buffer.length} bytes`);
      own.set(buffer);
      buffer = Buffer.from(own.buffer, own.byteOffset, buffer.length);
    }
    return encoding && encoding !== 'buffer' ? buffer.toString(encoding) : buffer;
  },
  *writeFile(path, data, options) {
    options = optionsOf(options, {});
    const { signal } = options, given = typeof path === 'number', mode = modeOf(options.mode, 0o666), sync = check.boolean(options.flush ?? false, 'options.flush');
    if (typeof data !== 'string' && !ArrayBuffer.isView(data)) throw check.invalidType('data', ['string', 'Buffer', 'TypedArray', 'DataView'], data);
    let bytes = typeof data === 'string' ? fromText(data, options.encoding || 'utf8') : viewOf(data);
    if (given) checkFd(path); else { path = pathOf(path); flagsOf(options.flag || 'w'); }
    // What the program does to its buffer after the call is not to be in the file.
    if (typeof data !== 'string' && bytes.length <= PIECE) bytes = Uint8Array.prototype.slice.call(bytes);
    if (signal) yield { signal };
    const fd = given ? path : yield* functions.open(path, options.flag || 'w', mode);
    try {
      yield* writeAll(fd, bytes, signal);
      if (sync) yield { sync: fd };
    } finally { if (!given) yield* functions.close(fd); }
  },
  *appendFile(path, data, options) {
    options = optionsOf(options, {});
    yield* functions.writeFile(path, data, { ...options, flag: options.flag || 'a' });
  },
  stat: statOf,
  lstat: lstatOf,
  *access(path, mode) { path = pathOf(path); yield [ACCESS, 'access', path, String(mode === undefined || mode === null ? 0 : check.int32(mode, 'mode', 0, 7))]; },
  *readdir(path, options) {
    options = optionsOf(options, {});
    const given = plainPath(path);
    path = pathOf(path);
    if (options.recursive !== undefined && options.recursive !== null) check.boolean(options.recursive, 'options.recursive');
    return yield* entriesOf(path, { ...options }, given);
  },
  *opendir(path, options) {
    path = pathOf(path);
    options = optionsOf(options, {});
    const entries = yield* entriesOf(path, { ...options, withFileTypes: true }, undefined, 'opendir');
    check.uint32(options.bufferSize === undefined ? 32 : options.bufferSize, 'options.bufferSize', true);
    return new Dir(path, entries);
  },
  *mkdir(path, options) {
    let mode = 0o777, recursive = false;
    if (typeof options === 'number' || typeof options === 'string') mode = modeOf(options);
    else if (options) {
      if (options.recursive !== undefined) recursive = check.boolean(options.recursive, 'options.recursive');
      if (options.mode !== undefined) mode = modeOf(options.mode, undefined, 'options.mode');
    }
    path = pathOf(path);
    if (!recursive) { yield [MKDIR_ONE, 'mkdir', path, String(mode)]; return undefined; }
    // `a/../b` needs an `a`, so the path stays as it is.
    const missing = [], whole = path.replace(/(.)\/+$/, '$1');
    for (let at = whole; ; at = at.includes('/') ? at.slice(0, at.lastIndexOf('/')) || '/' : '.') {
      let kind;
      try { kind = yield* kindOf(at, statOf); } catch (error) { throw make(error.code, 'mkdir', path); }
      if (kind === 1) throw make(at === whole ? 'EEXIST' : 'ENOTDIR', 'mkdir', path);
      if (kind) break;
      missing.unshift(at);
    }
    let first;
    for (const one of missing) {
      try { yield [MKDIR_ONE, 'mkdir', one, String(mode)]; first ??= resolve(one); } catch (error) {
        // Another program may have been faster.
        if (error.code !== 'EEXIST' || (yield* kindOf(one, statOf)) !== 2) throw make(error.code, 'mkdir', path);
      }
    }
    return first;
  },
  *rm(path, options) {
    path = pathOf(path);
    const { force, recursive, retryDelay, maxRetries } = { force: false, recursive: false, retryDelay: 100, maxRetries: 0, ...(options === undefined ? {} : check.object(options, 'options')) };
    check.boolean(force, 'options.force');
    check.boolean(recursive, 'options.recursive');
    check.int32(retryDelay, 'options.retryDelay', 0);
    check.uint32(maxRetries, 'options.maxRetries');
    const kind = yield* kindOf(path);
    if (!kind && !force) throw make('ENOENT', 'lstat', path);
    if (kind === 2 && !recursive) throw Object.assign(new Error(`Path is a directory: rm returned EISDIR (is a directory) ${path}`), { name: 'SystemError', code: 'ERR_FS_EISDIR', errno: 21, syscall: 'rm', path });
    if (kind) yield [REMOVE, 'rm', path];
  },
  *unlink(path) { yield [UNLINK, 'unlink', pathOf(path)]; },
  *rmdir(path, options) {
    if (options?.recursive !== undefined) throw check.invalidValue('options.recursive', options.recursive, 'is no longer supported');
    path = pathOf(path);
    if (options !== undefined) check.object(options, 'options');
    yield [RMDIR, 'rmdir', path];
  },
  *rename(from, to) { yield [RENAME, 'rename', pathOf(from, 'oldPath'), pathOf(to, 'newPath')]; },
  *copyFile(from, to, mode) {
    from = pathOf(from, 'src');
    to = pathOf(to, 'dest');
    mode = mode === undefined || mode === null ? 0 : check.integer(mode, 'mode', 0, 7);
    if ((yield* statOf(from)).isDirectory()) throw make('EISDIR', 'copyfile', from, undefined, to);
    yield [COPY_OVER, 'copyfile', from, (mode & 1) + to];
  },
  *cp(from, to, options) {
    options = copyOptions(options);
    yield* copyEntry(pathOf(from, 'src'), pathOf(to, 'dest'), options, true);
  },
  *realpath(path, options) {
    const encoding = encodingOf(options);
    path = pathOf(path);
    let real;
    try { real = text(yield [REALPATH, 'realpath', path]); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      real = yield* realByHand(resolve(path), error);
    }
    return encoded(real, encoding);
  },
  *symlink(target, path, type) {
    check.oneOf(type, 'type', ['dir', 'file', 'junction', null, undefined]);
    target = pathOf(target, 'target');
    yield [SYMLINK, 'symlink', pathOf(path), target];
  },
  *chmod(path, mode) { path = pathOf(path); yield [CHMOD, 'chmod', path, String(modeOf(mode) & 0o7777)]; },
  *mkdtemp(prefix, options) { const encoding = encodingOf(options); return encoded(yield* temporary(MKDTEMP, 'mkdtemp', templateOf(pathOf(prefix, 'prefix'))), encoding); },
  *mkdtempDisposable(prefix, options) {
    const path = yield* functions.mkdtemp(prefix, options);
    return { path, whole: resolve(typeof path === 'string' && !encodingOf(options) ? path : text(Buffer.from(path, encodingOf(options)))) };
  },
  *mkstemp(prefix, options) {
    const encoding = Buffer.isBuffer(prefix) ? 'buffer' : encodingOf(options);
    const made = yield* temporary(MKSTEMP, 'mkstemp', templateOf(pathOf(prefix, 'prefix'))), space = made.indexOf(' ');
    return { path: encoded(made.slice(space + 1), encoding), fd: tracked(Number(made.slice(0, space))) };
  },
  *readlink(path, options) { const encoding = encodingOf(options); return encoded(text(yield [READLINK, 'readlink', pathOf(path)]), encoding); },
  *link(from, to) { yield [LINK, 'link', pathOf(from, 'existingPath'), pathOf(to, 'newPath')]; },
  *truncate(path, length) {
    length = Math.max(0, check.integer(length === undefined ? 0 : length, 'len'));
    const fd = yield* functions.open(path, 'r+');
    try { yield* functions.ftruncate(fd, length); } finally { yield* functions.close(fd); }
  },
  *utimes(path, atime, mtime) { path = pathOf(path); yield [UTIMES, 'utime', path, `${secondsOf(atime)} ${secondsOf(mtime)}`]; },
  *lutimes(path, atime, mtime) { path = pathOf(path); yield [LUTIMES, 'lutime', path, `${secondsOf(atime)} ${secondsOf(mtime)}`]; },
  *chown(path, uid, gid) { path = pathOf(path); yield [CHOWN, 'chown', path, owners(uid, gid)]; },
  *lchown(path, uid, gid) { path = pathOf(path); yield [LCHOWN, 'lchown', path, owners(uid, gid)]; },
  *statfs(path, options) {
    const values = text(yield [STATFS, 'statfs', pathOf(path)]).split(' ').map(options?.bigint ? BigInt : Number);
    return Object.assign(new StatFs(), Object.fromEntries(['type', 'bsize', 'frsize', 'blocks', 'bfree', 'bavail', 'files', 'ffree'].map((name, i) => [name, values[i]])));
  },
  *glob(pattern, options = {}) {
    check.object(options, 'options');
    const { cwd, exclude, followSymlinks, maxDepth, withFileTypes } = options;
    if (followSymlinks !== undefined && followSymlinks !== null) check.boolean(followSymlinks, 'options.followSymlinks');
    if (maxDepth !== undefined) check.integer(maxDepth, 'options.maxDepth', 0);
    if (exclude !== undefined && exclude !== null && typeof exclude !== 'function') { if (!Array.isArray(exclude)) throw check.invalidType('options.exclude', ['string[]', 'function'], exclude); exclude.forEach((one, i) => check.string(one, `options.exclude[${i}]`)); }
    if (Array.isArray(pattern)) pattern.forEach((one, i) => check.string(one, `patterns[${i}]`)); else check.string(pattern, 'patterns');
    return yield* require('bao:glob')([pattern].flat(), { cwd: cwd === undefined || cwd === null ? undefined : pathOf(cwd), exclude, withFileTypes: !!withFileTypes, followSymlinks: !!followSymlinks, maxDepth },
      { list, stat: statOf, lstat: lstatOf, Dirent, dirent: direntOf });
  },
  // With descriptors.
  *open(path, flags, mode) { path = pathOf(path); return tracked(Number(text(yield [OPEN, 'open', path, `${flagsOf(flags)} ${modeOf(mode, 0o666)}`]))); },
  *close(fd) { checkFd(fd); if (tracks && !__bao_track(fd, false)) process.emitWarning(`File descriptor ${fd} closed but not opened in unmanaged mode`); yield [CLOSE, 'close', undefined, String(fd)]; },
  *read(fd, buffer, offset, length, position) {
    fd = checkFd(fd);
    check.view(buffer, 'buffer');
    offset = offset === undefined || offset === null ? 0 : check.integer(offset, 'offset', 0);
    length |= 0;
    position = position === undefined || position === null ? -1 : positionOf(position, length);
    if (!length) return { bytesRead: 0, buffer };
    if (!buffer.byteLength) throw check.invalidValue('buffer', buffer, 'is empty and cannot be written');
    if (length < 0) throw check.outOfRange('length', '>= 0', length);
    if (offset + length > buffer.byteLength) throw check.outOfRange('length', `<= ${buffer.byteLength - offset}`, length);
    const bytes = yield [READ_FD, 'read', undefined, `${fd} ${length} ${position}`];
    new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength).set(bytes, offset);
    return { bytesRead: bytes.length, buffer };
  },
  *write(fd, data, offset, length, position) {
    fd = checkFd(fd);
    let bytes;
    if (!ArrayBuffer.isView(data)) { // (fd, string, position, encoding)
      if (typeof data !== 'string') throw check.invalidType('buffer', ['string', 'Buffer', 'TypedArray', 'DataView'], data);
      if (`${length}`.toLowerCase() === 'hex' && data.length % 2) throw check.invalidValue('encoding', length, `is invalid for data of length ${data.length}`);
      position = offset;
      bytes = fromText(data, typeof length === 'string' ? length : 'utf8');
    } else {
      const size = data.byteLength;
      if (offset !== null && typeof offset === 'object') ({ offset = 0, length = size - offset, position = null } = offset);
      offset = offset === undefined || offset === null ? 0 : check.integer(offset, 'offset', 0);
      if (typeof length !== 'number') length = size - offset;
      if (offset > size) throw check.outOfRange('offset', `<= ${size}`, offset);
      if (length > size - offset) throw check.outOfRange('length', `<= ${size - offset}`, length);
      check.int32(length, 'length', 0);
      bytes = viewOf(data).subarray(offset, offset + length);
    }
    const written = yield [WRITE_FD, 'write', `${fd}${typeof position === 'number' || typeof position === 'bigint' ? ` ${position}` : ''}`, bytes];
    return { bytesWritten: Number(text(written)), buffer: data };
  },
  *readv(fd, buffers, position) {
    fd = checkFd(fd);
    const size = viewsOf(buffers).reduce((sum, one) => sum + one.byteLength, 0);
    const bytes = size ? yield [READ_FD, 'read', undefined, `${fd} ${size} ${typeof position === 'number' ? position : -1}`] : new Uint8Array(0);
    let at = 0;
    for (const one of buffers) {
      new Uint8Array(one.buffer, one.byteOffset, one.byteLength).set(bytes.subarray(at, at + one.byteLength));
      at += one.byteLength;
    }
    return { bytesRead: bytes.length, buffers };
  },
  *writev(fd, buffers, position) {
    fd = checkFd(fd);
    viewsOf(buffers);
    if (!buffers.length) return { bytesWritten: 0, buffers };
    return { bytesWritten: (yield* functions.write(fd, Buffer.concat(buffers.map(viewOf)), 0, null, position)).bytesWritten, buffers };
  },
  *fstat(fd, options) {
    fd = checkFd(fd);
    const signal = options?.signal;
    check.signal(signal, 'options.signal');
    if (signal) yield { signal };
    const stats = statsOf(text(yield [FSTAT, 'fstat', undefined, String(fd)]), options?.bigint);
    if (signal) yield { signal };
    return stats;
  },
  *ftruncate(fd, length = 0) { length = Math.max(0, check.integer(length, 'len')); yield [FTRUNCATE, 'ftruncate', undefined, `${checkFd(fd)} ${length}`]; },
  *fsync(fd) { yield [FSYNC, 'fsync', undefined, String(checkFd(fd))]; },
  *fdatasync(fd) { yield [FDATASYNC, 'fdatasync', undefined, String(checkFd(fd))]; },
  *futimes(fd, atime, mtime) { yield [FUTIMES, 'futime', undefined, `${checkFd(fd)} ${secondsOf(atime, 'atime')} ${secondsOf(mtime, 'mtime')}`]; },
  *fchmod(fd, mode) { fd = checkFd(fd); yield [FCHMOD, 'fchmod', undefined, `${fd} ${modeOf(mode)}`]; },
  *fchown(fd, uid, gid) { const to = owners(uid, gid); yield [FCHOWN, 'fchown', undefined, `${checkFd(fd)} ${to}`]; },
};
class StatFs {}
// How `read` may be called: with everything, with a buffer and options, or with options that have the buffer.
const nullable = { nullable: true };
const readBy = (buffer, { offset = 0, length = buffer?.byteLength - offset, position = null }) => [buffer, offset, length, position];
const readArguments = {
  callback(fd, ...rest) {
    fd = checkFd(fd);
    if (rest.length > 2) return [fd, ...rest];
    let [buffer, options] = rest;
    if (rest.length === 2) check.object(options, 'options', nullable);
    else if (!ArrayBuffer.isView(buffer)) {
      options = buffer;
      if (options !== undefined) check.object(options, 'options', nullable);
      ({ buffer = Buffer.alloc(16384) } = options ?? {});
    }
    return [fd, ...readBy(buffer, options ?? {})];
  },
  sync(fd, buffer, ...rest) {
    check.view(buffer, 'buffer');
    if (rest.length > 1 && (typeof rest[0] !== 'object')) return [fd, buffer, ...rest];
    if (rest[0] !== undefined) check.object(rest[0], 'options', nullable);
    return [fd, ...readBy(buffer, rest[0] ?? {})];
  },
  handle(fd, buffer, offset, length, position) {
    if (!ArrayBuffer.isView(buffer)) {
      const options = buffer;
      if (options !== undefined) check.object(options, 'options', nullable);
      ({ buffer = Buffer.alloc(16384) } = options ?? {});
      check.view(buffer, 'buffer');
      [, offset, length, position] = readBy(buffer, options ?? {});
    } else if (offset !== null && typeof offset === 'object') [, offset, length, position] = readBy(buffer, offset);
    if (offset !== undefined && offset !== null) check.integer(offset, 'offset', 0);
    return [fd, buffer, offset, length ?? buffer.byteLength - (offset ?? 0), position];
  },
};
const formOf = (name, form) => {
  if (name === 'read') return function* (...args) { return yield* functions.read(...readArguments[form](...args)); };
  // Sockets and pipes inside a directory are an error for the others.
  if (name === 'cp' && form === 'sync') return function* (from, to, options) { yield* copyEntry(pathOf(from, 'src'), pathOf(to, 'dest'), { ...copyOptions(options), skip: true }, true); };
  return functions[name];
};
// ---- cp, by the rules of Node
const copyOptions = (options) => {
  if (options !== undefined) check.object(options, 'options');
  const o = { dereference: false, errorOnExist: false, force: true, preserveTimestamps: false, recursive: false, verbatimSymlinks: false, ...options };
  for (const name of ['dereference', 'errorOnExist', 'force', 'preserveTimestamps', 'recursive', 'verbatimSymlinks']) check.boolean(o[name], `options.${name}`);
  o.mode = check.integer(o.mode ?? 0, 'options.mode', 0, 7);
  if (o.dereference && o.verbatimSymlinks) throw check.make(TypeError, 'ERR_INCOMPATIBLE_OPTION_PAIR', 'Option "dereference" cannot be used in combination with option "verbatimSymlinks"');
  if (o.filter !== undefined) check.function(o.filter, 'options.filter');
  return o;
};
const CP = {
  ERR_FS_CP_EINVAL: ['Invalid src or dest', 'EINVAL', 22], ERR_FS_CP_DIR_TO_NON_DIR: ['Cannot overwrite non-directory with directory', 'EISDIR', 21],
  ERR_FS_CP_NON_DIR_TO_DIR: ['Cannot overwrite directory with non-directory', 'ENOTDIR', 20], ERR_FS_CP_EEXIST: ['Target already exists', 'EEXIST', 17], ERR_FS_CP_SOCKET: ['Cannot copy a socket file', 'EINVAL', 22],
  ERR_FS_CP_FIFO_PIPE: ['Cannot copy a FIFO pipe', 'EINVAL', 22], ERR_FS_CP_UNKNOWN: ['Cannot copy an unknown file type', 'EINVAL', 22], ERR_FS_EISDIR: ['Path is a directory', 'EISDIR', 21],
  ERR_FS_CP_SYMLINK_TO_SUBDIRECTORY: ['Cannot overwrite symlink in subdirectory of self', 'EINVAL', 22],
};
const cannot = (code, why, path) => {
  const [text, name, errno] = CP[code];
  return Object.assign(new Error(`${text}: cp returned ${name} (${why}) ${path}`), { name: 'SystemError', code, errno, syscall: 'cp', path, info: { message: why, path, syscall: 'cp', errno, code: name } });
};
const inside = (outer, inner) => `${resolve(inner)}${sep}`.startsWith(`${resolve(outer)}${sep}`);
function* sameTimes({ atimeNs, mtimeNs }, to) { yield [UTIMES, 'utime', to, `${Number(atimeNs) / 1e9} ${Number(mtimeNs) / 1e9}`]; }
function* copyEntry(from, to, o, top) {
  if (o.filter) {
    const wanted = o.filter(from, to);
    if (!(typeof wanted?.then === 'function' ? yield wanted : wanted)) return;
  }
  const source = yield* (o.dereference ? statOf : lstatOf)(from, { bigint: true });
  let there;
  try { there = yield* (o.dereference ? statOf : lstatOf)(to, { bigint: true }); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (there) {
    if (there.ino === source.ino && there.dev === source.dev) throw cannot('ERR_FS_CP_EINVAL', 'src and dest cannot be the same', to);
    if (source.isDirectory() && !there.isDirectory()) throw cannot('ERR_FS_CP_DIR_TO_NON_DIR', `cannot overwrite non-directory ${to} with directory ${from}`, to);
    if (!source.isDirectory() && there.isDirectory()) throw cannot('ERR_FS_CP_NON_DIR_TO_DIR', `cannot overwrite directory ${to} with non-directory ${from}`, to);
  }
  if (source.isDirectory() && inside(from, to)) throw cannot('ERR_FS_CP_EINVAL', `cannot copy ${from} to a subdirectory of self ${to}`, to);
  if (top) {
    // Nor may a parent of the new one be the directory itself, by another name.
    for (let at = dirname(resolve(to)), last; source.isDirectory() && at !== last; last = at, at = dirname(at)) {
      let parent;
      try { parent = yield* statOf(at, { bigint: true }); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      if (parent.ino === source.ino && parent.dev === source.dev) throw cannot('ERR_FS_CP_EINVAL', `cannot copy ${from} to a subdirectory of self ${to}`, to);
    }
    if (!(yield* kindOf(dirname(resolve(to))))) yield* functions.mkdir(dirname(resolve(to)), { recursive: true });
  }
  const mode = Number(source.mode) & 0o7777;
  if (source.isDirectory()) {
    if (!o.recursive) throw cannot('ERR_FS_EISDIR', `Recursive option not enabled, cannot copy a directory: ${from}`, from);
    // Closed to others until everything is in it, and open to us, whatever its mode is to be.
    if (!there) yield [MKDIR_ONE, 'mkdir', to, String(0o700)];
    else if (o.errorOnExist && !o.force) throw cannot('ERR_FS_CP_EEXIST', `${to} already exists`, to);
    for (const { name } of yield* list(from)) yield* copyEntry(join(from, name), join(to, name), o);
    if (!there) yield* functions.chmod(to, mode);
    if (o.preserveTimestamps) yield* sameTimes(source, to);
  } else if (source.isSymbolicLink()) {
    let target = yield* functions.readlink(from);
    if (!o.verbatimSymlinks && !isAbsolute(target)) target = resolve(dirname(from), target);
    if (there) {
      let old;
      try { old = yield* functions.readlink(to); } catch (error) { if (error.code !== 'EINVAL') throw error; }
      if (old !== undefined) {
        if (!isAbsolute(old)) old = resolve(dirname(to), old);
        let directory = false;
        try { directory = (yield* statOf(from)).isDirectory(); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        if (directory && inside(target, old)) throw cannot('ERR_FS_CP_EINVAL', `cannot copy ${target} to a subdirectory of self ${old}`, to);
        if (directory && inside(old, target)) throw cannot('ERR_FS_CP_SYMLINK_TO_SUBDIRECTORY', `cannot overwrite ${old} with ${target}`, to);
        yield* functions.unlink(to);
      }
    }
    yield* functions.symlink(target, to);
  } else if (source.isFile() || source.isCharacterDevice() || source.isBlockDevice()) {
    if (there) {
      if (o.force) yield* functions.unlink(to);
      else if (o.errorOnExist) throw cannot('ERR_FS_CP_EEXIST', `${to} already exists`, to);
      else return;
    }
    yield [COPY_OVER, 'cp', from, (o.mode & 1) + to];
    if (o.preserveTimestamps) yield* sameTimes(source, to);
  } else if (o.skip && !top) return;
  else if (source.isSocket()) throw cannot('ERR_FS_CP_SOCKET', `cannot copy a socket file: ${to}`, to);
  else if (source.isFIFO()) throw cannot('ERR_FS_CP_FIFO_PIPE', `cannot copy a FIFO pipe: ${to}`, to);
  else throw cannot('ERR_FS_CP_UNKNOWN', `cannot copy an unknown file type: ${to}`, to);
}

const checkFd = (fd) => (Object.is(fd, -0) ? 0 : check.int32(fd, 'fd', 0));
const owners = (uid, gid) => `${check.integer(uid, 'uid', -1, 4294967295)} ${check.integer(gid, 'gid', -1, 4294967295)}`;
const viewsOf = (buffers) => { if (!Array.isArray(buffers) || !buffers.every((one) => ArrayBuffer.isView(one))) throw check.invalidType('buffers', 'ArrayBufferView[]', buffers); return buffers; };
const positionOf = (position, length) => {
  if (typeof position === 'number') return check.integer(position, 'position', -1);
  if (typeof position !== 'bigint') throw check.invalidType('position', ['integer', 'bigint'], position);
  const last = 2n ** 63n - 1n - BigInt(length);
  if (position < -1n || position > last) throw check.outOfRange('position', `>= -1 && <= ${last}`, position);
  return position;
};
const modeOf = (mode, otherwise, name = 'mode') => {
  if ((mode === undefined || mode === null) && otherwise !== undefined) return otherwise;
  if (typeof mode === 'string') {
    if (!/^[0-7]+$/.test(mode)) throw check.invalidValue(name, mode, 'must be a 32-bit unsigned integer or an octal string');
    mode = parseInt(mode, 8);
  }
  return check.uint32(mode, name);
};
const timeOf = (time, name = 'time') => {
  if (typeof time === 'string' && +time == time) return +time;
  if (Number.isFinite(time)) return time < 0 ? Date.now() / 1000 : time;
  if (time instanceof Date || Object.prototype.toString.call(time) === '[object Date]') return time.getTime() / 1000;
  throw check.invalidType(name, ['Date', 'Time in seconds'], time);
};
const secondsOf = timeOf;
const FLAGS = { __proto__: null, r: 0, rs: 1052672, sr: 1052672, 'r+': 2, 'rs+': 1052674, 'sr+': 1052674, w: 577, wx: 705, xw: 705, 'w+': 578, 'wx+': 706, 'xw+': 706, a: 1089, ax: 1217, xa: 1217, as: 1053761, sa: 1053761,
  'a+': 1090, 'ax+': 1218, 'xa+': 1218, 'as+': 1053762, 'sa+': 1053762 };
const flagsOf = (flags) => {
  if (typeof flags === 'number') return check.int32(flags, 'flags');
  if (flags === undefined || flags === null) return 0;
  if (typeof flags !== 'string' || !(flags in FLAGS)) throw check.invalidValue('flags', flags);
  return FLAGS[flags];
};

const destOf = (op, data) => (op === RENAME || op === LINK ? data : op === COPY_OVER ? data.slice(1) : undefined);
const now = (run) => (...args) => {
  const steps = run(...args);
  let step = steps.next();
  while (!step.done) {
    if (step.value.signal) { step = steps.next(); continue; }
    if (!Array.isArray(step.value) && step.value.sync === undefined) throw check.make(TypeError, 'ERR_INVALID_RETURN_VALUE', 'Expected boolean to be returned from the "filter" function but got an instance of Promise.');
    const [op, syscall, path, data] = Array.isArray(step.value) ? step.value : [];
    let result, failed;
    try { result = op ? __bao_file(op, path ?? '', data) : module.exports.fsyncSync(step.value.sync); } catch (error) { failed = op ? translate(error, syscall, path, destOf(op, data)) : error; }
    step = failed ? steps.throw(failed) : steps.next(result);
  }
  return step.value;
};
const later = (run) => async (...args) => {
  const steps = run(...args);
  let step = steps.next();
  while (!step.done) {
    const { signal, sync: fd } = step.value;
    if (signal) { step = signal.aborted ? steps.throw(aborted(signal)) : steps.next(); continue; }
    if (fd !== undefined) {
      const failed = await new Promise((done) => { module.exports.fsync(fd, done); });
      step = failed ? steps.throw(failed) : steps.next();
      continue;
    }
    if (!Array.isArray(step.value)) { step = steps.next(await step.value); continue; }
    const [op, syscall, path, data] = step.value;
    let result, failed;
    running.files++;
    try { result = await operation(FILE, op, path ?? '', data); } catch (error) { failed = translate(error, syscall, path, destOf(op, data)); }
    running.files--;
    step = failed ? steps.throw(failed) : steps.next(result);
  }
  return step.value;
};
// Those whose callback gets more than one value.
const SPREAD = { __proto__: null, read: ['bytesRead', 'buffer'], write: ['bytesWritten', 'buffer'], readv: ['bytesRead', 'buffers'], writev: ['bytesWritten', 'buffers'] };
const throwLate = (error) => { if (error) throw error; };
const withCallback = (run, name) => (...args) => {
  let callback = args.pop();
  if (callback === undefined && name === 'close') callback = throwLate;
  if (typeof callback !== 'function') args.push(callback);
  // Wrong arguments are thrown at once, and those before the callback first.
  const steps = run(...args), first = steps.next();
  check.function(callback, name === 'opendir' ? 'callback' : 'cb');
  const { hooks } = globalThis.__bao_internal, spread = SPREAD[name];
  if (hooks) callback = hooks.wrap('FSREQCALLBACK', {}, callback, true);
  const rest = function* () {
    let step = first;
    while (!step.done) {
      let result, failed;
      try { result = yield step.value; } catch (error) { failed = { error }; }
      step = failed ? steps.throw(failed.error) : steps.next(result);
    }
    return step.value;
  };
  later(rest)().then((value) => process.nextTick(() => (spread ? callback(null, value[spread[0]], value[spread[1]]) : value === undefined ? callback(null) : callback(null, value))),
    (error) => process.nextTick(() => (spread ? callback(error, 0, args[1]) : callback(error))));
};
const named = (wrap, form, suffix = '') => Object.fromEntries(Object.keys(functions).map((name) => {
  const f = wrap(formOf(name, form), name);
  Object.defineProperty(f, 'name', { value: name + suffix });
  return [name + suffix, f];
}));

const constants = {
  __proto__: null, UV_FS_SYMLINK_DIR: 1, UV_FS_SYMLINK_JUNCTION: 2, O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, UV_DIRENT_UNKNOWN: 0, UV_DIRENT_FILE: 1, UV_DIRENT_DIR: 2, UV_DIRENT_LINK: 3, UV_DIRENT_FIFO: 4,
  UV_DIRENT_SOCKET: 5, UV_DIRENT_CHAR: 6, UV_DIRENT_BLOCK: 7, S_IFMT: 61440, S_IFREG: 32768, S_IFDIR: 16384, S_IFCHR: 8192, S_IFBLK: 24576, S_IFIFO: 4096, S_IFLNK: 40960, S_IFSOCK: 49152, O_CREAT: 64, O_EXCL: 128,
  UV_FS_O_FILEMAP: 0, UV_FS_O_TEMPORARY: 0, UV_FS_O_SHORT_LIVED: 0, UV_FS_O_SEQUENTIAL: 0, UV_FS_O_RANDOM: 0,
  O_NOCTTY: 256, O_TRUNC: 512, O_APPEND: 1024, O_DIRECTORY: 65536, O_NOATIME: 262144, O_NOFOLLOW: 131072, O_SYNC: 1052672, O_DSYNC: 4096, O_DIRECT: 16384, O_NONBLOCK: 2048, S_IRWXU: 448, S_IRUSR: 256, S_IWUSR: 128,
  S_IXUSR: 64, S_IRWXG: 56, S_IRGRP: 32, S_IWGRP: 16, S_IXGRP: 8, S_IRWXO: 7, S_IROTH: 4, S_IWOTH: 2, S_IXOTH: 1, F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1, UV_FS_COPYFILE_EXCL: 1, COPYFILE_EXCL: 1,
  UV_FS_COPYFILE_FICLONE: 2, COPYFILE_FICLONE: 2, UV_FS_COPYFILE_FICLONE_FORCE: 4, COPYFILE_FICLONE_FORCE: 4,
};
const all = named(later, 'handle'), sync = named(now, 'sync', 'Sync'), callbacks = named(withCallback, 'callback');
for (const name of Object.keys(SPREAD)) {
  const whole = sync[`${name}Sync`], [count] = SPREAD[name];
  sync[`${name}Sync`] = (...args) => whole(...args)[count];
  Object.defineProperty(sync[`${name}Sync`], 'name', { value: `${name}Sync` });
}
callbacks.exists = (path, callback) => {
  check.function(callback, 'cb');
  try { callbacks.access(path, 0, (error) => callback(!error)); } catch { callback(false); }
};
callbacks.realpath.native = callbacks.realpath;
sync.realpathSync.native = sync.realpathSync;
// They are taken away with everything in them.
const disposable = ({ path, whole }, symbol, remove) => ({ __proto__: null, path, remove: () => remove(whole), [symbol]: () => remove(whole) });
const makeDisposable = sync.mkdtempDisposableSync;
sync.mkdtempDisposableSync = (prefix, options) => disposable(makeDisposable(prefix, options), Symbol.dispose, (path) => { sync.rmSync(path, { recursive: true, force: true }); });
delete callbacks.mkdtempDisposable;

const HOLD = Symbol('hold'), LET_GO = Symbol('let go');
const closedState = (text) => check.make(Error, 'ERR_INVALID_STATE', `Invalid state: ${text}`);
class FileHandle extends require('events') {
  #fd; #uses = 1; #closing = null; #done = null; #locked = false; #moved = false;
  constructor(fd) { super(); this.#fd = fd; }
  static { // `close` is each one's own, so that it can be passed on
    Object.defineProperty(this, 'closerOf', { value: (handle) => () => {
      if (handle.#fd === -1) return Promise.resolve();
      if (handle.#closing) return handle.#closing;
      handle.#closing = new Promise((resolve, reject) => { handle.#done = [resolve, reject]; }).finally(() => { handle.#closing = null; });
      handle[LET_GO]();
      handle.emit('close');
      return handle.#closing;
    } });
    // For messages to other ports, which take it along.
    globalThis.__bao_internal.fileHandles = {
      is: (one) => typeof one === 'object' && one !== null && #fd in one, free: (one) => one.#fd !== -1 && one.#uses === 1 && !one.#closing,
      take(one) { const fd = one.#fd; one.#fd = -1; one.#moved = true; if (tracks) __bao_track(fd, false); return fd; }, make: (fd) => new FileHandle(tracked(fd)), move(one) { return this.make(this.take(one)); },
    };
  }
  close = FileHandle.closerOf(this);
  [HOLD]() { this.#uses++; }
  [LET_GO]() {
    if (--this.#uses) return;
    const fd = this.#fd;
    this.#fd = -1;
    all.close(fd).then(...this.#done);
  }
  // It stays open while something is being done with it.
  async #use(name, ...args) {
    if (this.#fd === -1) throw Object.assign(new Error(this.#moved ? 'The FileHandle has been transferred' : 'file closed'), { code: 'EBADF', syscall: name });
    this[HOLD]();
    try { return await all[name](this.#fd, ...args); } finally { this[LET_GO](); }
  }
  get fd() { return this.#fd; }
  read(...args) { return this.#use('read', ...args); }
  write(data, ...args) { return data?.byteLength === 0 && this.#fd !== -1 ? Promise.resolve({ bytesWritten: 0, buffer: data }) : this.#use('write', data, ...args); }
  readv(buffers, position) { return this.#use('readv', buffers, position); }
  writev(buffers, position) { return this.#use('writev', buffers, position); }
  readFile(options) { return this.#use('readFile', options); }
  async writeFile(data, options) {
    if (!pieces(data)) return this.#use('writeFile', data, options);
    options = optionsOf(options, {});
    for await (const part of data) {
      if (options.signal?.aborted) throw aborted(options.signal);
      await this.#use('writeFile', typeof part === 'string' ? Buffer.from(part, options.encoding || 'utf8') : part, { signal: options.signal });
    }
    if (options.signal?.aborted) throw aborted(options.signal);
  }
  appendFile(data, options) { return this.writeFile(data, options); }
  stat(options) { return this.#use('fstat', options); }
  truncate(length) { return this.#use('ftruncate', length); }
  sync() { return this.#use('fsync'); }
  datasync() { return this.#use('fdatasync'); }
  utimes(atime, mtime) { return this.#use('futimes', atime, mtime); }
  chmod(mode) { return this.#use('fchmod', mode); }
  chown(uid, gid) { return this.#use('fchown', uid, gid); }
  createReadStream(options) { return new ReadStream(undefined, { ...options, fd: this }); }
  createWriteStream(options) { return new WriteStream(undefined, { ...options, fd: this }); }
  readLines(options) { return require('readline').createInterface({ input: this.createReadStream(options), crlfDelay: Infinity }); }
  readableWebStream(options = {}) {
    if (this.#fd === -1) throw closedState('The FileHandle is closed');
    if (this.#closing) throw closedState('The FileHandle is closing');
    if (this.#locked) throw closedState('The FileHandle is locked');
    this.#locked = true;
    check.object(options, 'options');
    const { type = 'bytes', autoClose = false } = options;
    check.boolean(autoClose, 'options.autoClose');
    if (type !== 'bytes') process.emitWarning('A non-"bytes" options.type has no effect. A byte-oriented steam is always created.', 'ExperimentalWarning');
    let over = false;
    const done = async () => {
      if (over) return;
      over = true;
      this[LET_GO]();
      if (autoClose) await this.close();
    };
    const stream = new ReadableStream({
      type: 'bytes',
      autoAllocateChunkSize: 16384,
      pull: async (controller) => {
        const { view } = controller.byobRequest, { bytesRead } = await this.read(view, 0, view.byteLength);
        if (over) return;
        if (!bytesRead) { controller.close(); await done(); }
        controller.byobRequest?.respond(bytesRead);
      },
      cancel: done,
    });
    this[HOLD]();
    this.once('close', () => { globalThis.__bao_internal.cancelStream(stream); });
    return stream;
  }
  async [Symbol.asyncDispose]() { await this.close(); }
}
// Data that comes in parts.
const pieces = (data) => data !== null && typeof data === 'object' && !ArrayBuffer.isView(data) && !!(data[Symbol.asyncIterator] || data[Symbol.iterator]);

const dirError = (code, message) => check.make(Error, code, message);
const dirClosed = () => dirError('ERR_DIR_CLOSED', 'Directory handle was closed');
class Dir {
  #path; #entries; #closed = false; #waiting = 0;
  constructor(path, entries) {
    if (entries === undefined) throw check.missing('handle');
    this.#path = path;
    this.#entries = entries;
  }
  get path() {
    if (!(#path in this)) throw check.make(TypeError, 'ERR_INVALID_THIS', 'Value of "this" must be of type Dir');
    return this.#path;
  }
  #free() {
    if (this.#closed) throw dirClosed();
    if (this.#waiting) throw dirError('ERR_DIR_CONCURRENT_OPERATION', 'Cannot do synchronous work on directory handle with concurrent asynchronous operations');
  }
  // In their order, each in a later turn.
  #later(run, callback) {
    this.#waiting++;
    process.nextTick(() => {
      this.#waiting--;
      let value, failed = null;
      try { value = run(); } catch (error) { failed = error; }
      if (failed || value === undefined) callback(failed); else callback(null, value);
    });
  }
  #promise(run) { return new Promise((done, fail) => { this.#later(run, (error, value) => (error ? fail(error) : done(value))); }); }
  #take() { return this.#entries.shift() ?? null; }
  readSync() { this.#free(); return this.#take(); }
  read(callback) {
    if (callback === undefined) return this.#closed ? Promise.reject(dirClosed()) : this.#promise(() => this.#take());
    if (this.#closed) throw dirClosed();
    check.function(callback, 'callback');
    return this.#later(() => this.#take(), callback);
  }
  #shut() { if (this.#closed) throw dirClosed(); this.#closed = true; }
  closeSync() { this.#free(); this.#closed = true; }
  close(callback) {
    if (callback === undefined) return this.#closed ? Promise.reject(dirClosed()) : this.#promise(() => this.#shut());
    check.function(callback, 'callback');
    return this.#later(() => this.#shut(), callback);
  }
  async *entries() { try { for (let one = await this.read(); one; one = await this.read()) yield one; } finally { await this.close(); } }
  [Symbol.dispose]() { if (!this.#closed) this.closeSync(); }
  async [Symbol.asyncDispose]() { if (!this.#closed) await this.close(); }
}
Object.defineProperty(Dir.prototype, Symbol.asyncIterator, { value: Dir.prototype.entries, writable: true, configurable: true });

const promises = {
  ...all, constants,
  async open(path, flags, mode) { return new FileHandle(await all.open(path, flags, mode)); },
  async readFile(path, options) { return path instanceof FileHandle ? path.readFile(options) : all.readFile(plainPath(path), options); },
  async writeFile(path, data, options) {
    if (path instanceof FileHandle) return path.writeFile(data, options);
    path = plainPath(path);
    if (!pieces(data)) return all.writeFile(path, data, options);
    options = optionsOf(options, {});
    const sync = check.boolean(options.flush ?? false, 'options.flush');
    if (options.signal?.aborted) throw aborted(options.signal);
    const file = await promises.open(path, options.flag || 'w', options.mode);
    try { await file.writeFile(data, options); if (sync) await file.sync(); } finally { await file.close(); }
  },
  async appendFile(path, data, options) {
    if (path instanceof FileHandle) return path.appendFile(data, options);
    options = optionsOf(options, {});
    return promises.writeFile(path, data, { ...options, flag: options.flag || 'a' });
  },
  async mkstemp(prefix, options) { const { path, fd } = await all.mkstemp(prefix, options); return { path, handle: new FileHandle(fd) }; },
  async mkdtempDisposable(prefix, options) { return disposable(await all.mkdtempDisposable(prefix, options), Symbol.asyncDispose, (path) => all.rm(path, { recursive: true, force: true })); },
  async *glob(pattern, options) { yield* await all.glob(pattern, options); },
  async *watch(path, options = {}) {
    path = pathOf(path);
    check.object(options, 'options');
    const { persistent = true, recursive = false, encoding = 'utf8', maxQueue = 2048, overflow = 'ignore', signal } = options;
    check.boolean(persistent, 'options.persistent');
    check.boolean(recursive, 'options.recursive');
    check.integer(maxQueue, 'options.maxQueue');
    check.oneOf(overflow, 'options.overflow', ['ignore', 'error', 'throw']);
    if (encoding && !Buffer.isEncoding(encoding) && encoding !== 'buffer') throw check.invalidValue('encoding', encoding, 'is invalid encoding');
    check.signal(signal, 'options.signal');
    if (signal?.aborted) throw aborted(signal);
    const events = [];
    let wake = () => {}, failed;
    const watcher = watch(path, { ...options, signal: undefined }, (eventType, filename) => {
      if (events.length < maxQueue) events.push({ eventType, filename });
      else if (overflow !== 'ignore') failed = check.make(Error, 'ERR_FS_WATCH_QUEUE_OVERFLOW', `fs.watch() queued more than ${maxQueue} events`);
      else process.emitWarning('fs.watch maxQueue exceeded');
      wake();
    });
    const stop = () => { failed = aborted(signal); wake(); };
    signal?.addEventListener('abort', stop, { once: true });
    try {
      for (;;) {
        while (events.length && !failed) yield events.shift();
        if (failed) throw failed;
        await new Promise((done) => { wake = done; });
      }
    } finally { signal?.removeEventListener('abort', stop); watcher.close(); }
  },
};
for (const name of ['read', 'write', 'readv', 'writev', 'close', 'fstat', 'ftruncate', 'fsync', 'fdatasync', 'futimes', 'fchmod', 'fchown']) Reflect.deleteProperty(promises, name);

// ---- Watching
const EventEmitter = require('events');
const watchers = new Map();
class StatWatcher extends EventEmitter {
  #timer; #uses = 1; #most = 1;
  constructor(path, { interval, persistent, bigint }) {
    super();
    const none = statsOf(NOTHING, bigint), look = () => { try { return sync.statSync(path, { throwIfNoEntry: false, bigint }) ?? none; } catch { return none; } };
    let last = look();
    if (last === none) setImmediate(() => { if (this.#timer) this.emit('change', none, none); });
    this.#timer = setInterval(() => {
      const next = look(), before = last;
      if (next.mtimeMs === before.mtimeMs && next.ctimeMs === before.ctimeMs && next.size === before.size && next.ino === before.ino && next.mode === before.mode) return;
      last = next;
      this.emit('change', next, before);
    }, interval);
    if (!persistent) this.unref();
  }
  start() {}
  stop() {
    if (!this.#timer) return;
    clearInterval(this.#timer);
    this.#timer = null;
    process.nextTick(() => this.emit('stop'));
  }
  count(more) { // of those who asked for this file
    if (more > 0) { if (!this.#uses++) this.#timer?.ref(); this.#most++; } else { this.#most--; this.unref(); }
  }
  ref() { if (this.#uses < this.#most && !this.#uses++) this.#timer?.ref(); return this; }
  unref() { if (this.#uses && !--this.#uses) this.#timer?.unref(); return this; }
}
const watchFile = (path, options, listener) => {
  const name = resolve(pathOf(path));
  if (options === null || typeof options !== 'object') [options, listener] = [null, options];
  options = { interval: 5007, persistent: true, ...options };
  check.function(listener, 'listener');
  let watcher = watchers.get(name);
  if (watcher) watcher.count(1);
  else {
    check.uint32(options.interval, 'interval');
    watcher = new StatWatcher(name, options);
    watchers.set(name, watcher);
  }
  watcher.on('change', listener);
  return watcher;
};
const unwatchFile = (path, listener) => {
  const name = resolve(pathOf(path)), watcher = watchers.get(name);
  if (!watcher) return;
  if (typeof listener === 'function') {
    const before = watcher.listenerCount('change');
    watcher.off('change', listener);
    if (watcher.listenerCount('change') < before) watcher.count(-1);
  } else watcher.removeAllListeners('change');
  if (!watcher.listenerCount('change')) { watcher.stop(); watchers.delete(name); }
};
// One descriptor of the system's has the messages for all watchers: for each number whom to tell.
const DELETE = 0x200, CREATE = 0x100, MOVED_TO = 0x80, ATTRIB = 4, MODIFY = 2, IGNORED = 0x8000, IS_DIRECTORY = 0x40000000, OVERFLOW = 0x4000;
const messages = { fd: undefined, users: new Map() };
const listenToSystem = () => {
  if (messages.fd !== undefined) return messages.fd;
  messages.fd = __bao_inotify();
  if (messages.fd < 0) return messages.fd;
  const net = require('net'), source = new net.Socket({ fd: messages.fd, [net.Socket.WAY]: 0, readable: true, writable: false });
  source.on('data', (bytes) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let at = 0; at + 16 <= bytes.length;) {
      const number = view.getInt32(at, true), mask = view.getUint32(at + 4, true), size = view.getUint32(at + 12, true), name = bytes.subarray(at + 16, at + 16 + size), end = name.indexOf(0);
      at += 16 + size;
      if (mask & OVERFLOW) continue;
      for (const user of [...messages.users.get(number) ?? []]) user(mask, Buffer.from(end < 0 ? name : name.subarray(0, end)));
      if (mask & IGNORED) messages.users.delete(number);
    }
  });
  source.on('error', () => {});
  source.unref();
  return messages.fd;
};
const follow = (path, user) => {
  const fd = listenToSystem(), number = fd < 0 ? fd : __bao_inotify(fd, path);
  if (number < 0) return undefined;
  let users = messages.users.get(number);
  if (!users) messages.users.set(number, users = new Set());
  users.add(user);
  return () => {
    if (!users.delete(user) || users.size || messages.users.get(number) !== users) return;
    messages.users.delete(number);
    __bao_inotify(messages.fd, number);
  };
};
// Has the system tell of what happens at `root`, and in the directories below it. False if it cannot.
const followAll = (root, single, recursive, ignored, tell) => {
  const ends = new Map();
  const stop = () => { for (const end of ends.values()) end(); ends.clear(); };
  const enter = (directory, prefix, fresh) => {
    if (ends.has(prefix)) return true;
    const end = follow(directory, (mask, name) => {
      if (mask & IGNORED) return void ends.delete(prefix);
      const kind = mask & ~(ATTRIB | MODIFY | IS_DIRECTORY) ? 'rename' : 'change';
      if (!name.length) { if (!prefix) tell(kind, Buffer.from(basename(root))); return; }
      const text = name.toString(), full = join(directory, text);
      tell(kind, prefix ? Buffer.concat([Buffer.from(prefix), name]) : name);
      if (recursive && mask & IS_DIRECTORY && mask & (CREATE | MOVED_TO) && !ignored(prefix + text)) enter(full, `${prefix}${text}/`, true);
      if (recursive && mask & IS_DIRECTORY && !(mask & (CREATE | MOVED_TO | ATTRIB | MODIFY))) for (const [key, leave] of ends) if (key.startsWith(`${prefix}${text}/`)) { ends.delete(key); if (!(mask & DELETE)) leave(); }
    });
    if (!end) return false;
    ends.set(prefix, end);
    if (!recursive || single) return true;
    let entries = [];
    try { entries = sync.readdirSync(directory, { withFileTypes: true }); } catch { /* gone, or not for us */ }
    for (const entry of entries) {
      if (ignored(prefix + entry.name)) continue;
      if (fresh) tell('rename', Buffer.from(prefix + entry.name)); // it came before we could listen
      if (entry.isDirectory() && !enter(join(directory, entry.name), `${prefix}${entry.name}/`, fresh)) return false;
    }
    return true;
  };
  if (enter(root, '')) return stop;
  stop();
  return undefined;
};
// Where the system does not tell, or has no room for more: by looking again and again.
const lookAgain = (root, single, recursive, ignored, tell) => {
  const scan = () => {
    const found = new Map(), add = (name, full) => {
      let s;
      try { s = sync.lstatSync(full, { throwIfNoEntry: false }); } catch { /* not for us */ }
      if (s) found.set(name, `${s.mtimeMs} ${s.size} ${s.ino}`);
      return s;
    };
    if (single) { add(basename(root), root); return found; }
    const walk = (directory, prefix) => {
      let names = [];
      try { names = sync.readdirSync(directory); } catch {}
      for (const name of names) if (!ignored(prefix + name) && add(prefix + name, join(directory, name))?.isDirectory() && recursive && name !== 'node_modules' && name !== '.git') walk(join(directory, name), `${prefix}${name}/`);
    };
    walk(root, '');
    return found;
  };
  let before = scan();
  return setInterval(() => {
    const next = scan(), changes = [];
    for (const [name, state] of next) if (before.get(name) !== state) changes.push([before.has(name) ? 'change' : 'rename', name]);
    for (const name of before.keys()) if (!next.has(name)) changes.push(['rename', name]);
    before = next;
    for (const [kind, name] of changes) tell(kind, Buffer.from(name));
  }, 100);
};
const watch = (path, options, listener) => {
  if (typeof options === 'function') [options, listener] = [{}, options];
  options = { persistent: true, recursive: false, encoding: 'utf8', ...optionsOf(options, {}) };
  if (options.persistent !== undefined) check.boolean(options.persistent, 'options.persistent');
  if (options.recursive !== undefined) check.boolean(options.recursive, 'options.recursive');
  if (listener !== undefined) check.function(listener, 'listener');
  const root = pathOf(path, 'filename'), watcher = new EventEmitter();
  // Globs (one without a slash is for the last part), patterns and functions
  const rules = [options.ignore ?? []].flat().map((rule, i) => {
    if (typeof rule === 'function') return rule;
    if (rule instanceof RegExp) return (name) => rule.test(name);
    const name = Array.isArray(options.ignore) ? `options.ignore[${i}]` : 'options.ignore';
    if (typeof rule !== 'string') throw check.invalidType(name, ['string', 'RegExp', 'Function'], rule);
    if (!rule) throw check.invalidValue(name, rule, 'must be a non-empty string');
    const { matchesGlob } = require('path');
    return (name) => matchesGlob(name, rule) || (!rule.includes('/') && matchesGlob(basename(name), rule));
  });
  let single;
  try { single = !sync.statSync(root).isDirectory(); } catch (error) { throw Object.assign(make(error.code, 'watch', root), { filename: root }); }
  const ignored = (name) => rules.some((rule) => rule(name));
  const tell = (kind, name) => { if (!watcher.over && !ignored(name.toString())) watcher.emit('change', kind, options.encoding === 'buffer' ? name : name.toString(options.encoding || 'utf8')); };
  const stop = followAll(root, single, options.recursive, ignored, tell);
  const timer = stop ? setInterval(() => {}, 2 ** 30) : lookAgain(root, single, options.recursive, ignored, tell); // it keeps the program running
  if (options.persistent === false) timer.unref();
  const close = () => { if (watcher.over) return; Object.defineProperty(watcher, 'over', { value: true }); stop?.(); clearInterval(timer); process.nextTick(() => watcher.emit('close')); };
  if (options.signal?.aborted) process.nextTick(close); else options.signal?.addEventListener('abort', close, { once: true });
  if (listener) watcher.on('change', listener);
  return Object.assign(watcher, { close, start() {}, ref() { timer.ref(); return watcher; }, unref() { timer.unref(); return watcher; } });
};

const existsSync = (path) => {
  try { path = pathOf(path); } catch {
    if (!existsSync.warned) { existsSync.warned = true; process.emitWarning('Passing invalid argument types to fs.existsSync is deprecated', 'DeprecationWarning', 'DEP0187'); }
    return false;
  }
  try { __bao_file(ACCESS, path, '0'); return true; } catch { return false; }
};
const openAsBlobSync = (path, options = {}) => {
  check.object(options, 'options');
  const type = check.string(options.type ?? (options.type === null ? null : ''), 'options.type');
  path = pathOf(path);
  const at = sync.statSync(path);
  return globalThis.__bao_internal.fileBlob(path, type, at.size, () => { try { const s = sync.statSync(path); return s.size === at.size && s.mtimeMs === at.mtimeMs; } catch { return false; } });
};
const openAsBlob = (path, options) => { const blob = openAsBlobSync(path, options); return Promise.resolve(blob); };
module.exports = {
  ...callbacks, ...sync, existsSync, promises, constants, ...Object.fromEntries(['F_OK', 'R_OK', 'W_OK', 'X_OK'].map((name) => [name, constants[name]])), Stats, Dirent, Dir,
  createReadStream: function createReadStream(path, options) { return new ReadStream(path, options); }, createWriteStream: function createWriteStream(path, options) { return new WriteStream(path, options); },
  watch, watchFile, unwatchFile, openAsBlob, openAsBlobSync, _toUnixTimestamp: timeOf,
};
// node:stream needs node:events only, so there is no circle.
const { ReadStream, WriteStream } = require('bao:filestreams')(module.exports, { optionsOf, plainPath, checkFd, FileHandle, hold: (handle) => handle[HOLD](), letGo: (handle) => handle[LET_GO]() });
// A program may put its own there.
for (const [name, first] of [['ReadStream', ReadStream], ['WriteStream', WriteStream]]) {
  let Type = first;
  for (const at of [name, `File${name}`]) Object.defineProperty(module.exports, at, { get: () => Type, set(value) { Type = value; }, enumerable: true, configurable: true });
}
for (const name of Object.keys(SPREAD)) {
  Object.defineProperty(callbacks[name], Symbol.for('nodejs.util.promisify.custom'), { value: (...args) => later(formOf(name, 'callback'))(...args) });
}
Object.defineProperty(callbacks.exists, Symbol.for('nodejs.util.promisify.custom'), { value: { exists: (path) => new Promise((done) => { callbacks.exists(path, done); }) }.exists });
