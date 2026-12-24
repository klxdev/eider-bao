// node:tty. The standard streams are these too when they are files or pipes, without isTTY.
const { Readable, Writable } = require('stream');
const { operation } = globalThis.__bao_internal;
const READ = 12; // host/host.h
const isatty = (fd) => Number.isInteger(fd) && fd >= 0 && __bao_system(`tty${fd}`) === true;

// Reads when somebody wants to know, and keeps the program alive only while somebody listens.
class ReadStream extends Readable {
  #id = 0; #held = true;
  constructor(fd) {
    super({ highWaterMark: 65536 });
    this.fd = fd;
    if (isatty(fd)) this.isTTY = true;
    this.on('pause', () => this.unref());
    this.on('resume', () => this.ref());
  }
  _read() {
    const promise = operation(READ, this.fd);
    this.#id = operation.last();
    if (!this.#held) __bao_hold(this.#id, false);
    promise.then((bytes) => {
      this.#id = 0;
      this.push(bytes.length ? bytes : null);
    }, (error) => { this.#id = 0; this.destroy(error); });
  }
  _destroy(error, callback) { this.unref(); callback(error); }
  #hold(on) {
    this.#held = on;
    if (this.#id) __bao_hold(this.#id, on);
    return this;
  }
  ref() { return this.#hold(true); }
  unref() { return this.#hold(false); }
  setRawMode() { return this; }
}

// Writes at once, so that nothing is lost when the program ends.
class WriteStream extends Writable {
  constructor(fd) {
    super({ decodeStrings: false, write: (chunk, encoding, callback) => {
      const error = __bao_write(fd, typeof chunk === 'string' && !/^utf-?8$/i.test(encoding) ? Buffer.from(chunk, encoding) : chunk);
      if (!error) return callback();
      const code = { 5: 'EIO', 9: 'EBADF', 11: 'EAGAIN', 28: 'ENOSPC', 32: 'EPIPE' }[error] ?? `E${error}`;
      callback(Object.assign(new Error(`write ${code}`), { errno: -error, code, syscall: 'write' }));
    } });
    this.fd = fd;
    if (isatty(fd)) this.isTTY = true;
  }
  get columns() { return __bao_system('columns'); }
  get rows() { return this.isTTY ? 24 : undefined; }
  getWindowSize() { return [this.columns, this.rows]; }
  getColorDepth(env = process.env) {
    if (env.NO_COLOR || env.TERM === 'dumb') return 1;
    return /^(truecolor|24bit)$/.test(env.COLORTERM) ? 24 : /256/.test(env.TERM) ? 8 : 4;
  }
  hasColors(count = 16, env) { return count <= 2 ** this.getColorDepth(isNaN(count) ? count : env); }
  #control(text, callback) { return this.write(text, callback); }
  cursorTo(x, y, callback) { return this.#control(typeof y === 'number' ? `\x1b[${y + 1};${x + 1}H` : `\x1b[${x + 1}G`, typeof y === 'function' ? y : callback); }
  moveCursor(x, y, callback) { return this.#control((x ? `\x1b[${Math.abs(x)}${x > 0 ? 'C' : 'D'}` : '') + (y ? `\x1b[${Math.abs(y)}${y > 0 ? 'B' : 'A'}` : ''), callback); }
  clearLine(direction, callback) { return this.#control(`\x1b[${direction < 0 ? 1 : direction > 0 ? 0 : 2}K`, callback); }
  clearScreenDown(callback) { return this.#control('\x1b[0J', callback); }
  // Programs do not close these.
  end(chunk, encoding, callback) {
    if (typeof chunk === 'function') [chunk, callback] = [undefined, chunk];
    if (chunk !== undefined && chunk !== null) this.write(chunk, encoding);
    if (typeof callback === 'function') process.nextTick(callback);
    return this;
  }
}
module.exports = { isatty, ReadStream, WriteStream };
