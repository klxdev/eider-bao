// node:fs: the promise functions (also node:fs/promises), the synchronous ones and those with
// a callback, over the same operations.
const { join, resolve, dirname, isAbsolute, sep } = require('path');
const { fileURLToPath } = require('url');
const { operation, codeOf, FILE, asBuffer, fromText, viewOf, check } = globalThis.__bao_internal;
// core/files.ei has the same list.
const READ = 1, WRITE = 2, APPEND = 3, LIST = 6, MKDIR = 7, REMOVE = 8, RENAME = 9, COPY = 10, REALPATH = 11, SYMLINK = 12, CHMOD = 13;
// And host/files.cpp these.
const [OPEN, CLOSE, READ_FD, WRITE_FD, STAT, LSTAT, FSTAT, FTRUNCATE, FSYNC, READLINK, UTIMES, LINK, CHOWN, ACCESS, TRUNCATE, MKDIR_ONE, RMDIR, UNLINK, FUTIMES, FCHMOD, STATFS, FDATASYNC, LUTIMES,
  MKDTEMP, LCHOWN, FCHOWN] = Array.from({ length: 26 }, (_, i) => i + 20);
const COPY_OVER = 52;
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
  const number = /^errno (\d+)$/.exec(error.message)?.[1], code = number ? CODE[number] ?? `E${number}` : codeOf(error.message);
  if (code === 'EISDIR' && syscall === 'open') return Object.assign(new Error('EISDIR: illegal operation on a directory, read'), { errno: -21, code, syscall: 'read' });
  return code ? make(code, syscall, path, DESCRIPTION[code] ?? error.message, dest) : Object.assign(error, { syscall, path });
};
const pathOf = (path, name = 'path') => {
  const given = path;
  if (path instanceof URL) path = fileURLToPath(path);
  else if (path instanceof Uint8Array) path = new TextDecoder().decode(path);
  if (typeof path !== 'string') throw check.invalidType(name, ['string', 'Buffer', 'URL'], path);
  if (path.includes('\0')) throw check.invalidValue(name, given, 'must be a string, Uint8Array, or URL without null bytes');
  return path;
};
const encodingOf = (options) => {
  if (options === undefined || options === null || typeof options === 'function') return undefined;
  if (typeof options !== 'string' && typeof options !== 'object') throw check.invalidType('options', ['string', 'Object'], options);
  const encoding = typeof options === 'string' ? options : options.encoding;
  if (encoding !== undefined && encoding !== null && encoding !== 'buffer' && !Buffer.isEncoding(encoding)) throw check.invalidValue('encoding', encoding, 'is invalid encoding');
  check.signal(options.signal, 'options.signal');
  return encoding ?? undefined;
};
const bytesOf = (data, options) => (typeof data === 'string' ? fromText(data, encodingOf(options) ?? 'utf8') : viewOf(data));

const KIND = 0o170000, KINDS = { isFile: 0o100000, isDirectory: 0o040000, isSymbolicLink: 0o120000, isFIFO: 0o010000, isSocket: 0o140000, isCharacterDevice: 0o020000, isBlockDevice: 0o060000 };
class Stats {
  constructor(values, big) {
    const [dev, ino, mode, nlink, uid, gid, rdev, size, blksize, blocks] = values.map((value) => (big ? BigInt(value.split('.')[0]) : Number(value)));
    const times = values.slice(10).map(Number);
    Object.assign(this, { dev, mode, nlink, uid, gid, rdev, blksize, ino, size, blocks });
    ['atime', 'mtime', 'ctime', 'birthtime'].forEach((name, i) => {
      const ms = times[Math.min(i, 2)];
      this[`${name}Ms`] = big ? BigInt(Math.floor(ms)) : ms;
      if (big) this[`${name}Ns`] = BigInt(Math.round(ms * 1000)) * 1000n;
      Object.defineProperty(this, name, { value: new Date(Math.floor(ms)), enumerable: true, writable: true, configurable: true });
    });
  }
}
// As core/files.ei has them.
const ENTRY = { isFile: 1, isDirectory: 2, isSymbolicLink: 4, isFIFO: 5, isSocket: 6, isCharacterDevice: 7, isBlockDevice: 8 };
class Dirent {
  constructor(name, parentPath, kind) {
    this.name = name;
    this.parentPath = this.path = parentPath;
    Object.defineProperty(this, 'kind', { value: kind });
  }
}
for (const name of Object.keys(KINDS)) {
  Object.defineProperty(Stats.prototype, name, { value() { return (Number(this.mode) & KIND) === KINDS[name]; }, writable: true, configurable: true });
  Object.defineProperty(Dirent.prototype, name, { value() { return this.kind === ENTRY[name]; }, writable: true, configurable: true });
}
const text = (bytes) => new TextDecoder().decode(bytes);

// Each function is a generator that yields operations: [operation, system call, path, data].
// It runs to its end at once for the synchronous form, and waits between them for the other.
const statWith = (name, op) => function* (path, options) {
  path = pathOf(path);
  try { return new Stats(text(yield [op, name, path]).split(' '), options?.bigint); } catch (error) {
    if ((error.code === 'ENOENT' || error.code === 'ENOTDIR') && options?.throwIfNoEntry === false) return undefined;
    throw error;
  }
};
const statOf = statWith('stat', STAT), lstatOf = statWith('lstat', LSTAT);
const kindOf = function* (path) {
  try { const s = yield* lstatOf(path); return s.isDirectory() ? 2 : 1; } catch (error) { if (error.code === 'ENOENT') return 0; throw error; }
};
function* list(path) {
  return text(yield [LIST, 'scandir', path]).split('\0').slice(0, -1).map((entry) => ({ kind: Number(entry[0]), name: entry.slice(1) }));
}
const functions = {
  *readFile(path, options) {
    const encoding = encodingOf(options), flag = options?.flag;
    let bytes;
    if (Number.isInteger(path) || (flag && flag !== 'r')) {
      const fd = Number.isInteger(path) ? path : yield* functions.open(path, flag), parts = [];
      for (;;) {
        const part = yield [READ_FD, 'read', undefined, `${fd} 65536 -1`];
        if (!part.length) break;
        parts.push(part);
      }
      if (fd !== path) yield* functions.close(fd);
      bytes = Buffer.concat(parts);
    } else bytes = yield [READ, 'open', pathOf(path)];
    const buffer = asBuffer(bytes);
    return encoding && encoding !== 'buffer' ? buffer.toString(encoding) : buffer;
  },
  *writeFile(path, data, options) {
    if (typeof data !== 'string' && !ArrayBuffer.isView(data)) throw check.invalidType('data', ['string', 'Buffer', 'TypedArray', 'DataView'], data);
    const bytes = bytesOf(data, options), flag = options?.flag ?? 'w';
    if (Number.isInteger(path)) { yield [WRITE_FD, 'write', String(path), bytes]; return; }
    const fd = yield* functions.open(path, flag, options?.mode);
    try { yield [WRITE_FD, 'write', String(fd), bytes]; } finally { yield* functions.close(fd); }
  },
  *appendFile(path, data, options) { yield* functions.writeFile(path, data, { ...(typeof options === 'string' ? { encoding: options } : options), flag: options?.flag ?? 'a' }); },
  stat: statOf,
  lstat: lstatOf,
  *access(path, mode = 0) { path = pathOf(path); yield [ACCESS, 'access', path, String(check.integer(mode, 'mode', 0, 7))]; },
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
    yield [MKDIR_ONE, 'mkdir', path, String(modeOf(typeof options === 'object' ? options?.mode : options, 0o777))];
  },
  *rm(path, options) {
    path = pathOf(path);
    const kind = yield* kindOf(path);
    if (!kind && !options?.force) throw make('ENOENT', 'lstat', path);
    if (kind === 2 && !options?.recursive) throw Object.assign(new Error(`Path is a directory: rm returned EISDIR (is a directory) ${path}`), { code: 'ERR_FS_EISDIR', syscall: 'rm', path });
    if (kind) yield [REMOVE, 'rm', path];
  },
  *unlink(path) { yield [UNLINK, 'unlink', pathOf(path)]; },
  *rmdir(path, options) {
    if (options?.recursive) return yield* functions.rm(path, { recursive: true });
    yield [RMDIR, 'rmdir', pathOf(path)];
  },
  *rename(from, to) { yield [RENAME, 'rename', pathOf(from, 'oldPath'), pathOf(to, 'newPath')]; },
  *copyFile(from, to, mode = 0) {
    from = pathOf(from, 'src');
    to = pathOf(to, 'dest');
    check.integer(mode, 'mode', 0, 7);
    if ((yield* statOf(from)).isDirectory()) throw make('EISDIR', 'copyfile', from, undefined, to);
    yield [COPY_OVER, 'copyfile', from, (mode & 1) + to];
  },
  *cp(from, to, options) {
    const o = copyOptions(options);
    yield* copyEntry(pathOf(from, 'src'), pathOf(to, 'dest'), o, true);
  },
  *realpath(path) { return text(yield [REALPATH, 'realpath', pathOf(path)]); },
  *symlink(target, path) { target = pathOf(target, 'target'); yield [SYMLINK, 'symlink', pathOf(path), target]; },
  *chmod(path, mode) { path = pathOf(path); yield [CHMOD, 'chmod', path, String(modeOf(mode) & 0o7777)]; },
  *mkdtemp(prefix) { prefix = pathOf(prefix, 'prefix'); try { return text(yield [MKDTEMP, 'mkdtemp', prefix]); } catch (error) { throw make(error.code, 'mkdtemp', `${prefix}XXXXXX`); } },
  *readlink(path) { return text(yield [READLINK, 'readlink', pathOf(path)]); },
  *link(from, to) { yield [LINK, 'link', pathOf(from, 'existingPath'), pathOf(to, 'newPath')]; },
  *truncate(path, length = 0) { yield [TRUNCATE, 'truncate', pathOf(path), String(length)]; },
  *utimes(path, atime, mtime) { yield [UTIMES, 'utime', pathOf(path), `${secondsOf(atime)} ${secondsOf(mtime)}`]; },
  *lutimes(path, atime, mtime) { yield [LUTIMES, 'lutime', pathOf(path), `${secondsOf(atime)} ${secondsOf(mtime)}`]; },
  *chown(path, uid, gid) { path = pathOf(path); yield [CHOWN, 'chown', path, owners(uid, gid)]; },
  *lchown(path, uid, gid) { path = pathOf(path); yield [LCHOWN, 'lchown', path, owners(uid, gid)]; },
  *statfs(path) {
    const [bsize, blocks, bfree, bavail, files, ffree] = text(yield [STATFS, 'statfs', pathOf(path)]).split(' ').map(Number);
    return { type: 0, bsize, blocks, bfree, bavail, files, ffree };
  },
  // With descriptors.
  *open(path, flags = 'r', mode) { return Number(text(yield [OPEN, 'open', pathOf(path), `${flagsOf(flags)} ${modeOf(mode, 0o666)}`])); },
  *close(fd) { yield [CLOSE, 'close', undefined, String(checkFd(fd))]; },
  *read(fd, buffer, offset, length, position) {
    if (!ArrayBuffer.isView(buffer)) ({ buffer = Buffer.alloc(16384), offset, length, position } = buffer ?? {});
    else if (offset !== null && typeof offset === 'object') ({ offset, length, position } = offset);
    offset ??= 0;
    length ??= buffer.byteLength - offset;
    if (offset < 0 || length < 0 || offset + length > buffer.byteLength) throw Object.assign(new RangeError('The value of "length" is out of range.'), { code: 'ERR_OUT_OF_RANGE' });
    const bytes = length ? yield [READ_FD, 'read', undefined, `${checkFd(fd)} ${length} ${typeof position === 'number' || typeof position === 'bigint' ? position : -1}`] : new Uint8Array(0);
    new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength).set(bytes, offset);
    return { bytesRead: bytes.length, buffer };
  },
  *write(fd, data, offset, length, position) {
    let bytes;
    if (typeof data === 'string') { // (fd, string, position, encoding)
      position = offset;
      bytes = fromText(data, typeof length === 'string' ? length : 'utf8');
    } else {
      if (offset !== null && typeof offset === 'object') ({ offset, length, position } = offset);
      bytes = viewOf(data).subarray(offset ?? 0, length === undefined || length === null ? undefined : (offset ?? 0) + length);
    }
    yield [WRITE_FD, 'write', `${checkFd(fd)}${typeof position === 'number' ? ` ${position}` : ''}`, bytes];
    return { bytesWritten: bytes.length, buffer: data };
  },
  *readv(fd, buffers, position) {
    let bytesRead = 0;
    for (const buffer of buffers) {
      const got = (yield* functions.read(fd, buffer, 0, buffer.byteLength, typeof position === 'number' ? position + bytesRead : null)).bytesRead;
      bytesRead += got;
      if (got < buffer.byteLength) break;
    }
    return { bytesRead, buffers };
  },
  *writev(fd, buffers, position) { return { bytesWritten: (yield* functions.write(fd, Buffer.concat(buffers.map(viewOf)), 0, null, position)).bytesWritten, buffers }; },
  *fstat(fd, options) { return new Stats(text(yield [FSTAT, 'fstat', undefined, String(checkFd(fd))]).split(' '), options?.bigint); },
  *ftruncate(fd, length = 0) { yield [FTRUNCATE, 'ftruncate', undefined, `${checkFd(fd)} ${length}`]; },
  *fsync(fd) { yield [FSYNC, 'fsync', undefined, String(checkFd(fd))]; },
  *fdatasync(fd) { yield [FDATASYNC, 'fdatasync', undefined, String(checkFd(fd))]; },
  *futimes(fd, atime, mtime) { yield [FUTIMES, 'futime', undefined, `${checkFd(fd)} ${secondsOf(atime)} ${secondsOf(mtime)}`]; },
  *fchmod(fd, mode) { yield [FCHMOD, 'fchmod', undefined, `${checkFd(fd)} ${modeOf(mode)}`]; },
  *fchown(fd, uid, gid) { yield [FCHOWN, 'fchown', undefined, `${checkFd(fd)} ${owners(uid, gid)}`]; },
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
    for (const { name } of yield* list(from)) yield* copyEntry(join(from, name), join(to, name), o);
    if (!there) yield* functions.chmod(to, mode);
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
      } else if (!o.force) {
        if (o.errorOnExist) throw cannot('ERR_FS_CP_EEXIST', `${to} already exists`, to);
        return;
      }
      yield* functions.unlink(to);
    }
    yield* functions.symlink(target, to);
  } else if (source.isFile() || source.isCharacterDevice() || source.isBlockDevice()) {
    if (there) {
      if (o.force) yield* functions.unlink(to);
      else if (o.errorOnExist) throw cannot('ERR_FS_CP_EEXIST', `${to} already exists`, to);
      else return;
    }
    yield [COPY_OVER, 'cp', from, (o.mode & 1) + to];
    if (o.preserveTimestamps) { const { atimeMs, mtimeMs } = yield* statOf(from); yield* functions.utimes(to, atimeMs / 1000, mtimeMs / 1000); }
  } else if (source.isSocket()) throw cannot('ERR_FS_CP_SOCKET', `cannot copy a socket file: ${to}`, to);
  else if (source.isFIFO()) throw cannot('ERR_FS_CP_FIFO_PIPE', `cannot copy a FIFO pipe: ${to}`, to);
  else throw cannot('ERR_FS_CP_UNKNOWN', `cannot copy an unknown file type: ${to}`, to);
}

const checkFd = (fd) => check.integer(fd, 'fd', 0, 2147483647);
const owners = (uid, gid) => `${check.integer(uid, 'uid', -1, 4294967295)} ${check.integer(gid, 'gid', -1, 4294967295)}`;
const modeOf = (mode, otherwise, name = 'mode') => {
  if ((mode === undefined || mode === null) && otherwise !== undefined) return otherwise;
  if (typeof mode === 'string') {
    if (!/^[0-7]+$/.test(mode)) throw check.invalidValue(name, mode, 'must be a 32-bit unsigned integer or an octal string');
    mode = parseInt(mode, 8);
  }
  return check.uint32(mode, name);
};
const secondsOf = (time) => (time instanceof Date ? time.getTime() / 1000 : Number(time));
const FLAGS = { __proto__: null, r: 0, rs: 1052672, 'r+': 2, 'rs+': 1052674, w: 577, wx: 705, 'w+': 578, 'wx+': 706, a: 1089, ax: 1217, as: 1053761, 'a+': 1090, 'ax+': 1218, 'as+': 1053762 };
const flagsOf = (flags) => {
  if (typeof flags === 'number') return flags;
  if (!(flags in FLAGS)) throw Object.assign(new TypeError(`The argument 'flags' is invalid. Received '${flags}'`), { code: 'ERR_INVALID_ARG_VALUE' });
  return FLAGS[flags];
};

const destOf = (op, data) => (op === RENAME || op === LINK ? data : op === COPY_OVER ? data.slice(1) : undefined);
const now = (run) => (...args) => {
  const steps = run(...args);
  let step = steps.next();
  while (!step.done) {
    if (!Array.isArray(step.value)) throw check.make(TypeError, 'ERR_INVALID_RETURN_VALUE', 'Expected boolean to be returned from the "filter" function but got an instance of Promise.');
    const [op, syscall, path, data] = step.value;
    let result, failed;
    try { result = __bao_file(op, path ?? '', data); } catch (error) { failed = translate(error, syscall, path, destOf(op, data)); }
    step = failed ? steps.throw(failed) : steps.next(result);
  }
  return step.value;
};
const later = (run) => async (...args) => {
  const steps = run(...args);
  let step = steps.next();
  while (!step.done) {
    if (!Array.isArray(step.value)) { step = steps.next(await step.value); continue; }
    const [op, syscall, path, data] = step.value;
    let result, failed;
    try { result = await operation(FILE, op, path ?? '', data); } catch (error) { failed = translate(error, syscall, path, destOf(op, data)); }
    step = failed ? steps.throw(failed) : steps.next(result);
  }
  return step.value;
};
// Those whose callback gets more than one value.
const SPREAD = { __proto__: null, read: ['bytesRead', 'buffer'], write: ['bytesWritten', 'buffer'], readv: ['bytesRead', 'buffers'], writev: ['bytesWritten', 'buffers'] };
const withCallback = (run, name) => (...args) => {
  let callback = args.pop();
  if (typeof callback !== 'function' && name === 'close') { args.push(callback); callback = (error) => { if (error) throw error; }; }
  check.function(callback, 'cb');
  // Wrong arguments are thrown at once.
  const steps = run(...args);
  let first;
  first = steps.next();
  const rest = function* () {
    let step = first;
    while (!step.done) {
      let result, failed;
      try { result = yield step.value; } catch (error) { failed = { error }; }
      step = failed ? steps.throw(failed.error) : steps.next(result);
    }
    return step.value;
  };
  later(rest)().then((value) => process.nextTick(() => (SPREAD[name] ? callback(null, value[SPREAD[name][0]], value[SPREAD[name][1]]) : value === undefined ? callback(null) : callback(null, value))),
    (error) => process.nextTick(() => callback(error)));
};
const named = (wrap, suffix = '') => Object.fromEntries(Object.entries(functions).map(([name, run]) => {
  const f = wrap(run, name);
  Object.defineProperty(f, 'name', { value: name + suffix });
  return [name + suffix, f];
}));

const constants = {
  F_OK: 0, X_OK: 1, W_OK: 2, R_OK: 4, COPYFILE_EXCL: 1, COPYFILE_FICLONE: 2, COPYFILE_FICLONE_FORCE: 4, O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_EXCL: 128, O_NOCTTY: 256,
  O_TRUNC: 512, O_APPEND: 1024, O_DIRECTORY: 65536, O_NOFOLLOW: 131072, O_SYNC: 1052672, O_DSYNC: 4096, O_NONBLOCK: 2048, S_IFMT: 61440, S_IFREG: 32768, S_IFDIR: 16384, S_IFCHR: 8192,
  S_IFBLK: 24576, S_IFIFO: 4096, S_IFLNK: 40960, S_IFSOCK: 49152, S_IRWXU: 448, S_IRUSR: 256, S_IWUSR: 128, S_IXUSR: 64, S_IRWXG: 56, S_IRGRP: 32, S_IWGRP: 16, S_IXGRP: 8, S_IRWXO: 7,
  S_IROTH: 4, S_IWOTH: 2, S_IXOTH: 1,
};
const all = named(later), sync = named(now, 'Sync'), callbacks = named(withCallback);
sync.readSync = ((read) => (...args) => read(...args).bytesRead)(sync.readSync);
sync.writeSync = ((write) => (...args) => write(...args).bytesWritten)(sync.writeSync);
sync.readvSync = ((read) => (...args) => read(...args).bytesRead)(sync.readvSync);
sync.writevSync = ((write) => (...args) => write(...args).bytesWritten)(sync.writevSync);
callbacks.exists = (path, callback) => { all.access(path).then(() => callback(true), () => callback(false)); };
callbacks.realpath.native = callbacks.realpath;
sync.realpathSync.native = sync.realpathSync;

class FileHandle extends require('events') {
  #fd;
  constructor(fd) { super(); this.#fd = fd; }
  get fd() { return this.#fd; }
  read(...args) { return all.read(this.#fd, ...args); }
  write(...args) { return all.write(this.#fd, ...args); }
  readv(...args) { return all.readv(this.#fd, ...args); }
  writev(...args) { return all.writev(this.#fd, ...args); }
  readFile(options) { return all.readFile(this.#fd, options); }
  writeFile(data, options) { return all.writeFile(this.#fd, data, options); }
  appendFile(data, options) { return all.writeFile(this.#fd, data, options); }
  stat(options) { return all.fstat(this.#fd, options); }
  truncate(length) { return all.ftruncate(this.#fd, length); }
  sync() { return all.fsync(this.#fd); }
  datasync() { return all.fdatasync(this.#fd); }
  utimes(atime, mtime) { return all.futimes(this.#fd, atime, mtime); }
  chmod(mode) { return all.fchmod(this.#fd, mode); }
  chown(uid, gid) { return all.fchown(this.#fd, uid, gid); }
  createReadStream(options) { return new ReadStream(null, { ...options, fd: this }); }
  createWriteStream(options) { return new WriteStream(null, { ...options, fd: this }); }
  readLines(options) { return require('readline').createInterface({ input: this.createReadStream(options) }); }
  async close() {
    const fd = this.#fd;
    if (fd < 0) return;
    this.#fd = -1;
    await all.close(fd);
    this.emit('close');
  }
  [Symbol.asyncDispose]() { return this.close(); }
}

class Dir {
  #entries; #closed = false;
  constructor(path, entries) { this.path = path; this.#entries = entries; }
  #check() { if (this.#closed) throw Object.assign(new Error('Directory handle was closed'), { code: 'ERR_DIR_CLOSED' }); }
  readSync() { this.#check(); return this.#entries.shift() ?? null; }
  read(callback) { const value = this.readSync(); if (callback) process.nextTick(callback, null, value); else return Promise.resolve(value); }
  closeSync() { this.#check(); this.#closed = true; }
  close(callback) { this.closeSync(); if (callback) process.nextTick(callback, null); else return Promise.resolve(); }
  async *[Symbol.asyncIterator]() { try { for (let one = this.readSync(); one; one = this.readSync()) yield one; } finally { if (!this.#closed) this.closeSync(); } }
  async [Symbol.asyncDispose]() { if (!this.#closed) this.closeSync(); }
}
callbacks.opendir = (path, options, callback) => { callback ??= options; all.readdir(path, { withFileTypes: true }).then((list) => callback(null, new Dir(path, list)), callback); };
sync.opendirSync = (path) => new Dir(path, sync.readdirSync(path, { withFileTypes: true }));

const promises = {
  ...all, constants,
  async open(path, flags, mode) { return new FileHandle(await all.open(path, flags, mode)); },
  async readFile(path, options) { return path instanceof FileHandle ? path.readFile(options) : all.readFile(typeof path === 'number' ? pathOf(path) : path, options); },
  async writeFile(path, data, options) {
    if (data !== null && typeof data === 'object' && !ArrayBuffer.isView(data) && (data[Symbol.asyncIterator] || data[Symbol.iterator])) {
      const parts = [];
      for await (const part of data) parts.push(typeof part === 'string' ? Buffer.from(part, encodingOf(options)) : part);
      data = Buffer.concat(parts);
    }
    return path instanceof FileHandle ? path.writeFile(data, options) : all.writeFile(path, data, options);
  },
  async appendFile(path, data, options) { return path instanceof FileHandle ? path.appendFile(data, options) : all.appendFile(path, data, options); },
  async opendir(path) { return new Dir(path, await all.readdir(path, { withFileTypes: true })); },
  async *watch(path, options) {
    const events = [];
    let wake = () => {};
    const watcher = watch(path, options, (eventType, filename) => { events.push({ eventType, filename }); wake(); });
    options?.signal?.addEventListener('abort', () => wake(), { once: true });
    try {
      for (;;) {
        while (events.length) yield events.shift();
        if (options?.signal?.aborted) throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError', code: 'ABORT_ERR' });
        await new Promise((resolve) => { wake = resolve; });
      }
    } finally { watcher.close(); }
  },
};
for (const name of ['read', 'write', 'readv', 'writev', 'close', 'fstat', 'ftruncate', 'fsync', 'fdatasync', 'futimes', 'fchmod', 'fchown']) Reflect.deleteProperty(promises, name);

// ---- Streams. node:stream needs node:events only, so there is no circle.
const { Readable, Writable } = require('stream');
const descriptor = (stream, path, options, flags) => {
  options = typeof options === 'string' ? { encoding: options } : options ?? {};
  stream.path = path === null ? undefined : pathOf(path);
  stream.fd = null;
  stream.pending = true;
  stream._handle = options.fd !== null && typeof options.fd === 'object' ? options.fd : undefined;
  stream._given = stream._handle ? stream._handle.fd : options.fd;
  stream._open = { flags: options.flags ?? flags, mode: options.mode };
  stream._closes = options.autoClose !== false;
  stream.flags = stream._open.flags;
  return options;
};
const construct = function (callback) {
  const ready = (fd) => {
    this.fd = fd;
    this.pending = false;
    callback();
    this.emit('open', fd);
    this.emit('ready');
  };
  if (this._given !== undefined && this._given !== null) return process.nextTick(ready, this._given);
  all.open(this.path, this._open.flags, this._open.mode).then(ready, callback);
};
const release = function (error, callback) {
  const { fd } = this;
  this.fd = null;
  if (fd === null || !this._closes) return callback(error);
  const closed = this._handle ? this._handle.close() : all.close(fd);
  closed.then(() => callback(error), (failed) => callback(error ?? failed));
};
class FileReadStream extends Readable {
  constructor(path, options) {
    options = typeof options === 'string' ? { encoding: options } : options ?? {};
    super({ highWaterMark: 65536, ...options, construct: undefined, read: undefined, destroy: undefined });
    this.start = options.start;
    this.end = options.end ?? Infinity;
    if (this.start !== undefined && this.start > this.end) throw Object.assign(new RangeError(`The value of "start" is out of range. It must be <= "end" (here: ${this.end}). Received ${this.start}`), { code: 'ERR_OUT_OF_RANGE' });
    this.bytesRead = 0;
    this._at = this.start;
  }
  _read(size) {
    size = Math.min(size, this.end - (this.start ?? 0) + 1 - this.bytesRead);
    if (size <= 0) return void this.push(null);
    all.read(this.fd, Buffer.alloc(size), 0, size, this._at ?? (this.end === Infinity ? null : (this._at = 0))).then(({ bytesRead, buffer }) => {
      this.bytesRead += bytesRead;
      if (this._at !== undefined) this._at += bytesRead;
      this.push(bytesRead ? buffer.subarray(0, bytesRead) : null);
    }, (error) => this.destroy(error));
  }
  close(callback) { if (callback) this.closed ? process.nextTick(callback) : this.once('close', callback); this.destroy(); }
}
class FileWriteStream extends Writable {
  constructor(path, options) {
    options = typeof options === 'string' ? { encoding: options } : options ?? {};
    super({ ...options, decodeStrings: true, defaultEncoding: options.encoding, construct: undefined, write: undefined, destroy: undefined });
    this.bytesWritten = 0;
    this._at = options.start;
  }
  _write(chunk, encoding, callback) { this._writev([{ chunk }], callback); }
  _writev(chunks, callback) {
    const data = chunks.length === 1 ? chunks[0].chunk : Buffer.concat(chunks.map(({ chunk }) => chunk));
    all.write(this.fd, data, 0, data.length, this._at ?? null).then(() => {
      this.bytesWritten += data.length;
      if (this._at !== undefined) this._at += data.length;
      callback();
    }, callback);
  }
  close(callback) { if (callback) this.closed ? process.nextTick(callback) : this.once('close', callback); if (this.writableEnded) return; this.end(); }
  destroySoon() { this.end(); }
}
for (const Type of [FileReadStream, FileWriteStream]) Object.assign(Type.prototype, { _destroy: release });
// Older packages call these without `new`; the file is opened once the options are known.
const streamType = (Type, flags, name) => {
  const Made = function (path, options) {
    const given = {};
    const settings = descriptor(given, path, options, flags);
    const stream = Reflect.construct(Type, [path, settings], new.target ?? Made);
    Object.assign(stream, given);
    const states = [stream._readableState, stream._writableState].filter(Boolean);
    for (const state of states) state.constructed = false;
    process.nextTick(() => construct.call(stream, (error) => {
      for (const state of states) state.constructed = true;
      if (error) return void stream.destroy(error);
      if (stream.destroyed) return;
      if (stream._readableState) stream.read(0);
      else stream._advance();
    }));
    return stream;
  };
  Object.defineProperty(Made, 'name', { value: name });
  Made.prototype = Type.prototype;
  Object.defineProperty(Made.prototype, 'constructor', { value: Made, writable: true, configurable: true });
  return Made;
};
const ReadStream = streamType(FileReadStream, 'r', 'ReadStream'), WriteStream = streamType(FileWriteStream, 'w', 'WriteStream');

// ---- Watching, by looking again and again: it works on every file system.
const EventEmitter = require('events');
const watchers = new Map();
const watchFile = (path, options, listener) => {
  if (typeof options === 'function') [options, listener] = [{}, options];
  const name = resolve(pathOf(path)), none = new Stats(Array(13).fill('0'));
  const look = () => sync.statSync(name, { throwIfNoEntry: false }) ?? none;
  let watcher = watchers.get(name);
  if (!watcher) {
    watcher = Object.assign(new EventEmitter(), { last: look() });
    watcher.timer = setInterval(() => {
      const next = look(), before = watcher.last;
      if (next.mtimeMs === before.mtimeMs && next.size === before.size && next.ino === before.ino) return;
      watcher.last = next;
      watcher.emit('change', next, before);
    }, options.interval ?? 5007);
    if (options.persistent === false) watcher.timer.unref();
    watchers.set(name, watcher);
  }
  watcher.on('change', listener);
  return watcher;
};
const unwatchFile = (path, listener) => {
  const name = resolve(pathOf(path)), watcher = watchers.get(name);
  if (!watcher) return;
  if (listener) watcher.off('change', listener); else watcher.removeAllListeners('change');
  if (!watcher.listenerCount('change')) { clearInterval(watcher.timer); watchers.delete(name); }
};
const watch = (path, options, listener) => {
  if (typeof options === 'function') [options, listener] = [{}, options];
  const root = pathOf(path), watcher = new EventEmitter();
  const single = !sync.statSync(root).isDirectory();
  // Globs (one without a slash is for the last part), patterns and functions
  const rules = [options?.ignore ?? []].flat().map((rule) => {
    if (typeof rule === 'function') return rule;
    if (rule instanceof RegExp) return (name) => rule.test(name);
    if (typeof rule !== 'string' || !rule) throw Object.assign(new TypeError('The "options.ignore" property must be a string, a RegExp, a function or an array of these'), { code: 'ERR_INVALID_ARG_TYPE' });
    const { matchesGlob, basename } = require('path');
    return (name) => matchesGlob(name, rule) || (!rule.includes('/') && matchesGlob(basename(name), rule));
  });
  const ignored = (name) => rules.some((rule) => rule(name));
  const scan = () => {
    const found = new Map(), add = (name, full) => {
      const s = sync.lstatSync(full, { throwIfNoEntry: false });
      if (s) found.set(name, `${s.mtimeMs} ${s.size} ${s.ino}`);
      return s;
    };
    if (single) { add(require('path').basename(root), root); return found; }
    const walk = (directory, prefix) => {
      let names = [];
      try { names = sync.readdirSync(directory); } catch {}
      for (const name of names) if (!ignored(prefix + name) && add(prefix + name, join(directory, name))?.isDirectory() && options?.recursive && name !== 'node_modules' && name !== '.git') walk(join(directory, name), `${prefix}${name}/`);
    };
    walk(root, '');
    return found;
  };
  let before = scan();
  const timer = setInterval(() => {
    const next = scan(), changes = [];
    for (const [name, state] of next) if (before.get(name) !== state) changes.push([before.has(name) ? 'change' : 'rename', name]);
    for (const name of before.keys()) if (!next.has(name)) changes.push(['rename', name]);
    before = next;
    for (const change of changes) watcher.emit('change', ...change);
  }, 100);
  if (options?.persistent === false) timer.unref();
  const close = () => { if (watcher.over) return; watcher.over = true; clearInterval(timer); process.nextTick(() => watcher.emit('close')); };
  options?.signal?.addEventListener('abort', close, { once: true });
  if (listener) watcher.on('change', listener);
  return Object.assign(watcher, { close, ref() { timer.ref(); return watcher; }, unref() { timer.unref(); return watcher; } });
};

const existsSync = (path) => { try { return !!sync.statSync(path); } catch { return false; } };
module.exports = {
  ...callbacks, ...sync, existsSync, promises, constants, ...Object.fromEntries(['F_OK', 'R_OK', 'W_OK', 'X_OK'].map((name) => [name, constants[name]])), Stats, Dirent, Dir,
  ReadStream, WriteStream, FileReadStream: ReadStream, FileWriteStream: WriteStream, createReadStream: (path, options) => new ReadStream(path, options), createWriteStream: (path, options) => new WriteStream(path, options),
  watch, watchFile, unwatchFile, openAsBlob: async (path) => new Blob([await all.readFile(path)]),
};
for (const name of Object.keys(SPREAD)) {
  Object.defineProperty(callbacks[name], Symbol.for('nodejs.util.promisify.custom'), { value: all[name] });
}
Object.defineProperty(callbacks.exists, Symbol.for('nodejs.util.promisify.custom'), { value: async (path) => existsSync(path) });
