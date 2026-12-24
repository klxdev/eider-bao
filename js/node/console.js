// node:console: the global console, and consoles that write to other streams.
const { check, consoleMethods } = globalThis.__bao_internal;
const mark = Symbol('bao.console');
const nothing = () => {};
function Console(...args) {
  if (!new.target) return Reflect.construct(Console, args);
  const options = typeof args[0]?.write === 'function' || !args[0] ? { stdout: args[0], stderr: args[1], ignoreErrors: args[2] } : args[0];
  const { stdout, stderr = stdout, ignoreErrors = true, colorMode = 'auto', inspectOptions, groupIndentation = 2 } = options;
  for (const [name, stream] of [['stdout', stdout], ['stderr', stderr]]) if (typeof stream?.write !== 'function') throw check.make(TypeError, 'ERR_CONSOLE_WRITABLE_STREAM', `Console expects a writable stream instance for ${name}`);
  if (typeof colorMode !== 'boolean' && colorMode !== 'auto') throw check.invalidValue('colorMode', colorMode);
  check.integer(groupIndentation, 'groupIndentation', 0, 1000);
  if (inspectOptions !== undefined && (inspectOptions === null || typeof inspectOptions !== 'object')) throw check.invalidType('options.inspectOptions', 'object', inspectOptions);
  const methods = consoleMethods((fd, text) => {
    const stream = fd === 2 ? stderr : stdout;
    if (!ignoreErrors) return void stream.write(text);
    stream.once?.('error', nothing);
    try { stream.write(text, () => setImmediate(() => stream.removeListener?.('error', nothing))); } catch (error) { if (error instanceof RangeError && /call stack/i.test(error.message)) throw error; stream.removeListener?.('error', nothing); }
  }, inspectOptions, groupIndentation);
  // The methods work without their object, but a class that extends Console can have its own.
  for (const [name, run] of Object.entries(methods)) {
    const own = this[name];
    this[name] = typeof own === 'function' && own !== Console.prototype[name] ? own.bind(this) : run;
  }
  Object.defineProperty(this, mark, { value: true });
}
for (const name of Object.keys(consoleMethods(nothing))) Console.prototype[name] = function (...args) { return this[name](...args); };
Object.defineProperty(Console, Symbol.hasInstance, { value(value) { return this === Console ? !!value?.[mark] : Function.prototype[Symbol.hasInstance].call(this, value); } });
Object.defineProperty(globalThis.console, mark, { value: true });
Object.defineProperty(globalThis.console, 'Console', { value: Console, enumerable: true, writable: true, configurable: true });
module.exports = globalThis.console;
