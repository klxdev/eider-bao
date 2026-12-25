// Bao.spawn and Bao.spawnSync, over node:child_process.
const { spawn: start, spawnSync: run } = require('child_process');
const { Readable } = require('stream');
const optionsOf = (command, options) => {
  if (!Array.isArray(command)) { options = command; command = command?.cmd; }
  if (!Array.isArray(command) || !command.length) throw new TypeError('Bao.spawn: expected a list of the program and its arguments');
  const { stdio = [], ...rest } = options ?? {};
  return { command: command.map(String), options: { stdin: stdio[0], stdout: stdio[1], stderr: stdio[2], ...rest } };
};
const kindOf = (value, usual) => (value === undefined ? usual : value === null ? 'ignore' : value);
// What a program gets as input: bytes, or a stream of them.
const isInput = (value) => value !== null && typeof value === 'object';
const send = async (stdin, value) => {
  const body = value instanceof ReadableStream ? value : value instanceof Response || value instanceof Request ? value.body : value instanceof Blob ? value.stream() : new Blob([value]).stream();
  try { for await (const piece of body ?? []) if (!stdin.write(piece)) await new Promise((resolve) => { stdin.once('drain', resolve).once('close', resolve); }); } catch (error) { stdin.destroy(error); }
  stdin.end();
};
class Subprocess {
  #child; #stdin; #out = {}; #asked = new Set();
  constructor(command, { stdin, stdout, stderr, onExit, killSignal, ...options }) {
    const input = isInput(stdin), [file, ...args] = command;
    const child = this.#child = start(file, args, { ...options, killSignal, stdio: [input ? 'pipe' : kindOf(stdin, 'ignore'), kindOf(stdout, 'pipe'), kindOf(stderr, 'inherit')] });
    if (child.pid === undefined) { child.on('error', () => {}); throw Object.assign(new Error(`Executable not found: ${JSON.stringify(file)}`), { code: 'ENOENT', path: file }); }
    const ended = Promise.withResolvers();
    this.exited = ended.promise;
    child.on('exit', (code, signal) => {
      const status = code ?? 128 + (require('os').constants.signals[signal] ?? 0);
      ended.resolve(status);
      // Output that nobody has asked for does not keep the process going.
      for (const name in this.#out) if (!this.#asked.has(name)) child[name].unref();
      onExit?.(this, code, signal, undefined);
    });
    if (input) send(child.stdin, stdin);
    else if (child.stdin) {
      this.#stdin = {
        write(data) { const bytes = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data.buffer ?? data, data.byteOffset, data.byteLength); child.stdin.write(bytes); return bytes.length; },
        flush: () => 0, end() { child.stdin.end(); return 0; }, ref() {}, unref() {},
      };
    }
    // node:child_process drops what nobody has begun to read when the program ends. Here it may be
    // asked for later: as a web stream it is paused, which keeps it.
    for (const name of ['stdout', 'stderr']) if (child[name]) this.#out[name] = Readable.toWeb(child[name]);
  }
  #output(name) {
    if (!this.#out[name]) return null;
    if (!this.#asked.has(name)) { this.#asked.add(name); this.#child[name].ref(); }
    return this.#out[name];
  }
  get pid() { return this.#child.pid; }
  get stdin() { return this.#stdin ?? null; }
  get stdout() { return this.#output('stdout'); }
  get stderr() { return this.#output('stderr'); }
  get readable() { return this.stdout; }
  get exitCode() { return this.#child.exitCode; }
  get signalCode() { return this.#child.signalCode; }
  get killed() { return this.#child.exitCode !== null || this.#child.signalCode !== null; }
  kill(signal = 'SIGTERM') { this.#child.kill(signal); }
  ref() { this.#child.ref(); }
  unref() { this.#child.unref(); }
  async [Symbol.asyncDispose]() { this.kill(); await this.exited; }
}
module.exports = {
  spawn(...given) { const { command, options } = optionsOf(...given); return new Subprocess(command, options); },
  spawnSync(...given) {
    const { command: [file, ...args], options: { stdin, stdout, stderr, ...options } } = optionsOf(...given), input = isInput(stdin);
    const result = run(file, args, { maxBuffer: Infinity, ...options, input: input ? stdin : undefined, stdio: [input ? 'pipe' : kindOf(stdin, 'ignore'), kindOf(stdout, 'pipe'), kindOf(stderr, 'pipe')] });
    if (result.error && result.error.code !== 'ETIMEDOUT') throw result.error;
    return { exitCode: result.status, signalCode: result.signal ?? undefined, success: result.status === 0, stdout: result.stdout, stderr: result.stderr };
  },
};
