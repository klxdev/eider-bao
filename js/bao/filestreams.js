// ReadStream and WriteStream of node:fs. They are functions, and call the functions of the module
// (or of `options.fs`) when they need them, because older packages put their own in the place of
// `open`, `_read` and others.
const { Readable, Writable, finished } = require('stream');
const { check } = globalThis.__bao_internal;

const FS = Symbol('fs'), BUSY = Symbol('busy'), DONE = Symbol('done');
module.exports = (fs, { optionsOf, plainPath, checkFd, FileHandle, hold, letGo }) => {
  const construct = function (callback) {
    if (typeof this.fd === 'number') return callback();
    if (typeof this.open === 'function') { // an old package has its own: it says when by an event
      const { emit } = this;
      this.emit = function (...args) {
        if (args[0] !== 'open' && args[0] !== 'error') return Reflect.apply(emit, this, args);
        this.emit = emit;
        if (args[0] === 'error') return callback(args[1]);
        callback();
        return Reflect.apply(emit, this, args);
      };
      this.open();
      return;
    }
    this[FS].open(this.path, this.flags, this.mode, (error, fd) => {
      if (error) return callback(error);
      this.fd = fd;
      callback();
      this.emit('open', fd);
      this.emit('ready');
    });
  };
  const notHere = (name) => check.make(Error, 'ERR_METHOD_NOT_IMPLEMENTED', `The ${name} method is not implemented`);
  // What a stream over a FileHandle calls.
  const through = (handle) => ({
    open() { throw notHere('open()'); },
    close(fd, callback) { letGo(handle); handle.close().then(() => callback(), callback); },
    fsync(fd, callback) { handle.sync().then(() => callback(), callback); },
    read(fd, buffer, offset, length, position, callback) { handle.read(buffer, offset, length, position).then((r) => callback(null, r.bytesRead, r.buffer), (error) => callback(error, 0, buffer)); },
    write(fd, buffer, offset, length, position, callback) { handle.write(buffer, offset, length, position).then((r) => callback(null, r.bytesWritten, r.buffer), (error) => callback(error, 0, buffer)); },
    writev(fd, buffers, position, callback) { handle.writev(buffers, position).then((r) => callback(null, r.bytesWritten, r.buffers), (error) => callback(error, 0, buffers)); },
  });
  const settings = (options) => { const out = {}; for (const key in optionsOf(options, {})) out[key] = options[key]; return typeof options === 'string' ? { encoding: options } : out; };
  // Where the bytes come from or go to: `fd`, or `path` with `flags`.
  const begin = (stream, path, options, flags) => {
    const given = options.fd !== undefined && options.fd !== null;
    if (options.windowsHandle !== undefined && options.windowsHandle !== null) {
      if (given) throw check.make(TypeError, 'ERR_INCOMPATIBLE_OPTION_PAIR', 'Option "windowsHandle" cannot be used in combination with option "fd"');
      throw check.make(TypeError, 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM', `The feature windowsHandle is unavailable on the current platform, which is being used to run Node.js`);
    }
    stream[FS] = options.fs || fs;
    if (!given) {
      stream.fd = null;
      check.function(stream[FS].open, 'options.fs.open');
      stream.path = plainPath(path);
      stream.flags = options.flags === undefined ? flags : options.flags;
      stream.mode = options.mode === undefined ? 0o666 : options.mode;
    } else if (typeof options.fd === 'number') stream.fd = checkFd(options.fd);
    else if (options.fd instanceof FileHandle) {
      if (options.fs) throw notHere('FileHandle with fs');
      stream[FS] = through(options.fd);
      stream.fd = checkFd(options.fd.fd);
      hold(options.fd);
      options.fd.on('close', () => stream.close());
    } else throw check.invalidType('options.fd', ['number', 'FileHandle'], options.fd);
    options.autoDestroy = options.autoClose === undefined ? true : options.autoClose;
    stream.start = options.start;
    stream.pos = undefined;
    stream[BUSY] = false;
  };
  const startAt = (stream) => { if (stream.start !== undefined) stream.pos = check.integer(stream.start, 'start', 0); };
  const close = (stream, error, callback) => {
    if (stream.fd === null || stream.fd === undefined) return callback(error);
    const shut = (failed) => {
      stream[FS].close(stream.fd, (again) => callback(again || failed));
      stream.fd = null;
    };
    if (stream.flush) stream[FS].fsync(stream.fd, (failed) => shut(error || failed)); else shut(error);
  };
  const destroy = function (error, callback) {
    if (this[BUSY]) this.once(DONE, (failed) => close(this, error || failed, callback)); else close(this, error, callback);
  };

  function ReadStream(path, options) {
    if (!(this instanceof ReadStream)) return new ReadStream(path, options);
    options = settings(options);
    options.highWaterMark ??= 65536;
    begin(this, path, options, 'r');
    check.function(this[FS].read, 'options.fs.read');
    if (options.autoDestroy) check.function(this[FS].close, 'options.fs.close');
    this.end = options.end;
    this.bytesRead = 0;
    startAt(this);
    if (this.end === undefined) this.end = Infinity;
    else if (this.end !== Infinity) {
      check.integer(this.end, 'end', 0);
      if (this.start > this.end) throw check.outOfRange('start', `<= "end" (here: ${this.end})`, this.start);
    }
    Reflect.apply(Readable, this, [options]);
  }
  function WriteStream(path, options) {
    if (!(this instanceof WriteStream)) return new WriteStream(path, options);
    options = settings(options);
    options.decodeStrings = true;
    begin(this, path, options, 'w');
    const { write, writev } = this[FS];
    if (!write && !writev) throw check.invalidType('options.fs.write', 'function', write);
    if (write) check.function(write, 'options.fs.write'); else this._write = null;
    if (writev) check.function(writev, 'options.fs.writev'); else this._writev = null;
    if (options.autoDestroy) check.function(this[FS].close, 'options.fs.close');
    this.flush = options.flush ?? false;
    if (check.boolean(this.flush, 'options.flush')) check.function(this[FS].fsync, 'options.fs.fsync');
    this.bytesWritten = 0;
    startAt(this);
    Reflect.apply(Writable, this, [options]);
    if (options.encoding) this.setDefaultEncoding(options.encoding);
  }
  for (const [Type, Base, state] of [[ReadStream, Readable, '_readableState'], [WriteStream, Writable, '_writableState']]) {
    Object.setPrototypeOf(Type.prototype, Base.prototype);
    Object.setPrototypeOf(Type, Base);
    const own = (stream) => { if (!stream?.[FS]) throw check.make(TypeError, 'ERR_INVALID_THIS', `Value of "this" must be of type ${Type.name}`); return stream[state]; };
    Object.defineProperties(Type.prototype, {
      autoClose: { get() { return own(this).autoDestroy; }, set(value) { own(this).autoDestroy = value; } },
      pending: { get() { return this.fd === null; }, configurable: true },
    });
    Type.prototype._construct = construct;
    Type.prototype._destroy = destroy;
  }

  ReadStream.prototype._read = function (size) {
    size = Math.min(this.end - (this.pos ?? this.bytesRead) + 1, size);
    if (size <= 0) return void this.push(null);
    this[BUSY] = true;
    this[FS].read(this.fd, Buffer.allocUnsafeSlow(size), 0, size, this.pos, (error, bytesRead, buffer) => {
      this[BUSY] = false;
      if (this.destroyed) return void this.emit(DONE, error);
      if (error) {
        if (this._readableState.autoDestroy) this.destroy(error); else { this._readableState.errored = error; this.emit('error', error); }
        return;
      }
      if (!bytesRead) return void this.push(null);
      if (this.pos !== undefined) this.pos += bytesRead;
      this.bytesRead += bytesRead;
      // A small piece does not keep the whole buffer.
      this.push(bytesRead === buffer.length ? buffer : Buffer.from(Uint8Array.prototype.slice.call(buffer, 0, bytesRead).buffer));
    });
  };
  ReadStream.prototype.close = function (callback) {
    if (typeof callback === 'function') finished(this, callback);
    this.destroy();
  };

  // Everything goes out, in as many steps as it takes.
  const send = (stream, what, size, position, callback, tries = 0) => {
    const many = Array.isArray(what), name = many ? 'writev' : 'write';
    const after = (error, written) => {
      if (error?.code === 'EAGAIN') { error = null; written = 0; }
      if (error || stream.destroyed) return callback(error || check.make(Error, 'ERR_STREAM_DESTROYED', `Cannot call ${name} after a stream was destroyed`));
      stream.bytesWritten += written;
      if (written === size) return callback();
      tries = written ? 0 : tries + 1;
      if (tries > 5) return callback(check.make(Error, 'ERR_SYSTEM_ERROR', `A system error occurred: ${name} failed`));
      const rest = (many ? Buffer.concat(what) : what).subarray(written);
      send(stream, many ? [rest] : rest, size - written, position === undefined ? position : position + written, callback, tries);
    };
    if (many) stream[FS].writev(stream.fd, what, position, after); else stream[FS].write(stream.fd, what, 0, size, position, after);
  };
  const write = (stream, what, size, callback) => {
    stream[BUSY] = true;
    send(stream, what, size, stream.pos, (error) => {
      stream[BUSY] = false;
      callback(error);
      if (stream.destroyed) stream.emit(DONE, error);
    });
    if (stream.pos !== undefined) stream.pos += size;
  };
  WriteStream.prototype._write = function (data, encoding, callback) { write(this, data, data.length, callback); };
  WriteStream.prototype._writev = function (chunks, callback) {
    const all = chunks.map(({ chunk }) => chunk);
    write(this, all, all.reduce((size, chunk) => size + chunk.length, 0), callback);
  };
  WriteStream.prototype.close = function (callback) {
    if (callback) {
      if (this.closed) return void process.nextTick(callback);
      this.on('close', callback);
    }
    if (!this.autoClose) this.on('finish', this.destroy);
    this.end();
  };
  WriteStream.prototype.destroySoon = WriteStream.prototype.end;
  return { ReadStream, WriteStream };
};
