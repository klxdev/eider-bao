// node:tty. The standard streams are these too when they are files or pipes, without isTTY.
const { Readable, Writable } = require('stream');
const { operation } = globalThis.__bao_internal;
const READ = 12; // host/host.h
const isatty = (fd) => Number.isInteger(fd) && fd >= 0 && __bao_system(`tty${fd}`) === true;

// Reads when somebody wants to know, and keeps the program alive only while somebody listens.
// How many bits a terminal has for colours, by what it says of itself.
const NAMED = { eterm: 4, cons25: 4, console: 4, cygwin: 4, dtterm: 4, gnome: 4, hurd: 4, jfbterm: 4, konsole: 4, kterm: 4, mlterm: 4, mosh: 24, putty: 4, st: 4, 'rxvt-unicode-24bit': 24, terminator: 24, 'xterm-kitty': 24 };
let warned = false;
const colorDepth = (env = process.env) => {
  if (env.FORCE_COLOR !== undefined) {
    const depth = { '': 4, 1: 4, true: 4, 2: 8, 3: 24 }[env.FORCE_COLOR];
    if (depth && !warned && (env.NODE_DISABLE_COLORS || env.NO_COLOR)) { warned = true; process.emitWarning(`The '${env.NO_COLOR ? 'NO_COLOR' : 'NODE_DISABLE_COLORS'}' env is ignored due to the 'FORCE_COLOR' env being set.`); }
    return depth ?? 1;
  }
  if (env.NODE_DISABLE_COLORS || env.NO_COLOR || env.TERM === 'dumb') return 1;
  if (env.TMUX) return 24;
  if ('TF_BUILD' in env && 'AGENT_NAME' in env) return 4;
  if ('CI' in env) return ['CIRCLECI', 'GITEA_ACTIONS', 'GITHUB_ACTIONS'].some((name) => name in env) ? 24 : ['APPVEYOR', 'BUILDKITE', 'DRONE', 'GITLAB_CI', 'TRAVIS'].some((name) => name in env) || env.CI_NAME === 'codeship' ? 8 : 1;
  if ('TEAMCITY_VERSION' in env) return /^(9\.(0*[1-9]\d*)\.|\d{2,}\.)/.test(env.TEAMCITY_VERSION) ? 4 : 1;
  switch (env.TERM_PROGRAM) {
    case 'iTerm.app': return !env.TERM_PROGRAM_VERSION || /^[0-2]\./.test(env.TERM_PROGRAM_VERSION) ? 8 : 24;
    case 'HyperTerm': case 'MacTerm': return 24;
    case 'Apple_Terminal': return 8;
  }
  if (env.COLORTERM === 'truecolor' || env.COLORTERM === '24bit') return 24;
  const term = env.TERM?.toLowerCase() ?? '';
  if (/truecolor/.test(term)) return 24;
  if (/^xterm-256/.test(term) || /256/.test(term)) return 8;
  return NAMED[term] ?? (/ansi|color|linux|direct|^con\d*x\d|^rxvt|^screen|^xterm|^vt100|^vt220/.test(term) || env.COLORTERM ? 4 : 1);
};
class ReadStream extends Readable {
  #id = 0; #held = true;
  constructor(fd) {
    super({ highWaterMark: 65536 });
    this.fd = fd;
    if (isatty(fd)) { this.isTTY = true; this.isRaw = false; } else this.setRawMode = undefined;
    this.on('pause', () => this.unref());
    this.on('resume', () => { if (!this.isPaused()) this.ref(); }); // it can come after a pause()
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
  // Keys come one by one and nothing shows them: for programs that do it themselves.
  setRawMode(on) {
    const error = __bao_raw(this.fd, !!on);
    if (error) this.emit('error', Object.assign(new Error(`setRawMode ${error === 5 ? 'EIO' : 'ENOTTY'}`), { errno: -error, code: error === 5 ? 'EIO' : 'ENOTTY', syscall: 'setRawMode' }));
    else this.isRaw = !!on;
    return this;
  }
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
    if (!isatty(fd)) return;
    this.isTTY = true;
    // The system tells of a new size with a signal.
    const changed = () => this.emit('resize');
    this.on('newListener', (name) => { if (name === 'resize' && !this.listenerCount('resize')) process.on('SIGWINCH', changed); });
    this.on('removeListener', (name) => { if (name === 'resize' && !this.listenerCount('resize')) process.removeListener('SIGWINCH', changed); });
  }
  get columns() { return __bao_system(`columns${this.fd}`) ?? (this.isTTY ? 80 : undefined); }
  get rows() { return __bao_system(`rows${this.fd}`) ?? (this.isTTY ? 24 : undefined); }
  getWindowSize() { return [this.columns, this.rows]; }
  getColorDepth(env = process.env) {
    return colorDepth(env);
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
Object.defineProperty(module.exports, 'colorDepth', { value: colorDepth });
