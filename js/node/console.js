// node:console: the global console, and consoles that write to other streams.
const { check, consoleMethods, colorful, kindOf } = globalThis.__bao_internal;
const mark = Symbol('bao.console');
const nothing = () => {};
const writing = new WeakMap(); // streams and how many messages they have not written yet
function Console(...args) {
  if (!new.target) return Reflect.construct(Console, args);
  const options = typeof args[0]?.write === 'function' || !args[0] ? { stdout: args[0], stderr: args[1], ignoreErrors: args[2] } : args[0];
  const { stdout, stderr = stdout, ignoreErrors = true, colorMode = 'auto', inspectOptions, groupIndentation = 2 } = options;
  for (const [name, stream] of [['stdout', stdout], ['stderr', stderr]]) if (typeof stream?.write !== 'function') throw check.make(TypeError, 'ERR_CONSOLE_WRITABLE_STREAM', `Console expects a writable stream instance for ${name}`);
  check.oneOf(colorMode, 'colorMode', ['auto', true, false]);
  check.integer(groupIndentation, 'groupIndentation', 0, 1000);
  if (inspectOptions !== undefined) check.object(inspectOptions, 'options.inspectOptions');
  const own = inspectOptions === undefined || kindOf(inspectOptions) === 'Map' ? inspectOptions : new Map([[stdout, inspectOptions], [stderr, inspectOptions]]);
  for (const one of own?.values() ?? []) if (one.colors !== undefined && options.colorMode !== undefined) throw check.make(TypeError, 'ERR_INCOMPATIBLE_OPTION_PAIR', 'Option "options.inspectOptions.color" cannot be used in combination with option "colorMode"');
  const hidden = (name, value) => Object.defineProperty(this, name, { value, writable: true, configurable: true });
  hidden('_stdout', stdout);
  hidden('_stderr', stderr);
  hidden('_ignoreErrors', !!ignoreErrors);
  const streamOf = (fd) => (fd === 2 ? this._stderr : this._stdout);
  const methods = consoleMethods(() => this, (fd, text) => {
    const stream = streamOf(fd);
    if (!this._ignoreErrors) return void stream.write(text);
    // One listener for all that is being written, however much it is.
    const count = writing.get(stream) ?? 0;
    if (!count) stream.on?.('error', nothing);
    writing.set(stream, count + 1);
    const done = () => {
      const left = writing.get(stream) - 1;
      writing.set(stream, left);
      if (!left) stream.removeListener?.('error', nothing);
    };
    try { stream.write(text, () => setImmediate(done)); } catch (error) { done(); if (error instanceof RangeError && /call stack/i.test(error.message)) throw error; }
  }, (fd) => {
    const stream = streamOf(fd), given = own?.get(stream);
    return given?.colors !== undefined ? given : { ...given, colors: colorMode === 'auto' ? colorful(stream) : colorMode };
  }, groupIndentation);
  // The methods work without their object, but a class that extends Console can have its own.
  for (const [name, run] of Object.entries(methods)) {
    const mine = this[name];
    this[name] = typeof mine === 'function' && mine !== Console.prototype[name] ? Object.defineProperty(mine.bind(this), 'name', { value: name }) : run;
  }
  hidden(mark, true);
  Object.defineProperty(this, Symbol.toStringTag, { value: 'console', configurable: true });
}
for (const name of Object.keys(consoleMethods())) Console.prototype[name] = { [name](...args) { return this[name](...args); } }[name];
Object.defineProperty(Console, Symbol.hasInstance, { value(value) { return this === Console ? !!value?.[mark] : Function.prototype[Symbol.hasInstance].call(this, value); } });
Object.defineProperty(globalThis.console, mark, { value: true });
Object.defineProperty(globalThis.console, 'Console', { value: Console, enumerable: true, writable: true, configurable: true });
module.exports = globalThis.console;
