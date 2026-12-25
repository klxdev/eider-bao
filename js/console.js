// console: the methods for the global one, and for those that programs make (node:console).
// Whether to use colours for a stream: { isTTY, getColorDepth() } or undefined.
const colorful = (stream) => {
  if (process.env.FORCE_COLOR !== undefined) return requireBuiltin('tty').colorDepth() > 2;
  return !!stream?.isTTY && (typeof stream.getColorDepth !== 'function' || stream.getColorDepth() > 2);
};
const durationText = (ms) => {
  if (ms < 1000) return `${Number(ms.toFixed(3))}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(3)}s`;
  const hours = Math.floor(ms / 3600000), minutes = Math.floor(ms / 60000) % 60, two = (n, size = 2) => String(n).padStart(size, '0'), seconds = two((ms % 60000 / 1000).toFixed(3), 6);
  return hours ? `${hours}:${two(minutes)}:${seconds} (h:mm:ss.mmm)` : `${minutes}:${seconds} (m:ss.mmm)`;
};
const tableText = (head, columns) => {
  const count = Math.max(...columns.map((column) => column.length)), widths = head.map((title, i) => { let most = widthOf(title); for (const cell of columns[i]) if (cell !== undefined) most = Math.max(most, widthOf(cell)); return most; });
  const row = (cells) => `│ ${cells.map((cell = '', i) => cell + ' '.repeat(widths[i] - widthOf(cell))).join(' │ ')} │`;
  const rule = (left, middle, right) => left + widths.map((n) => '─'.repeat(n + 2)).join(middle) + right;
  return [rule('┌', '┬', '┐'), row(head), rule('├', '┼', '┤'), ...Array.from({ length: count }, (_, i) => row(columns.map((column) => column[i]))), rule('└', '┴', '┘')].join('\n');
};
// `write(fd, text)` writes, and `options(fd)` are those for inspect. The methods call each other on
// `self()`, where the program may have put its own.
const consoleMethods = (self, write, options, step = 2) => {
  let indent = '';
  const counts = new Map(), clocks = new Map(), warn = (text) => process.emitWarning(text);
  if (self) Object.defineProperty(self(), '_times', { value: clocks, writable: true, configurable: true });
  const print = (fd, text) => write(fd, `${indent ? indent + text.replaceAll('\n', `\n${indent}`) : text}\n`);
  const text = (fd, args) => (args.length === 1 && typeof args[0] === 'string' ? args[0] : formatWith(options(fd), args));
  const told = (name, args) => { const channel = internal.consoleChannels?.[name]; if (channel?.hasSubscribers) channel.publish(args); };
  const clock = (label, method, args, stop) => {
    label = `${label}`;
    const started = clocks.get(label);
    if (started === undefined) return warn(`No such label '${label}' for console.${method}()`);
    self().log('%s: %s', label, durationText(__bao_now() - started), ...args);
    if (stop) clocks.delete(label);
  };
  return {
    log(...args) { told('log', args); print(1, text(1, args)); },
    warn(...args) { told('warn', args); print(2, text(2, args)); },
    error(...args) { told('error', args); print(2, text(2, args)); },
    info(...args) { told('info', args); print(1, text(1, args)); },
    debug(...args) { told('debug', args); print(1, text(1, args)); },
    dirxml(...args) { print(1, text(1, args)); },
    dir(value, more) { print(1, inspect(value, { customInspect: false, ...options(1), ...more })); },
    time(label = 'default') { label = `${label}`; if (clocks.has(label)) warn(`Label '${label}' already exists for console.time()`); else clocks.set(label, __bao_now()); },
    timeEnd(label = 'default') { clock(label, 'timeEnd', [], true); },
    timeLog(label = 'default', ...args) { clock(label, 'timeLog', args); },
    trace(...args) {
      const error = {}, message = text(2, args);
      Error.captureStackTrace(error, self().trace);
      self().error(`Trace${message && `: ${message}`}\n${error.stack.split('\n').map(frameLine).join('\n')}`);
    },
    assert(condition, ...args) {
      if (condition) return;
      if (typeof args[0] === 'string') args[0] = `Assertion failed: ${args[0]}`; else args.unshift('Assertion failed');
      self().warn(...args);
    },
    clear() { const stream = self()._stdout; if (stream?.isTTY && process.env.TERM !== 'dumb') stream.write('\x1b[1;1H\x1b[0J'); },
    count(label = 'default') { label = `${label}`; counts.set(label, (counts.get(label) ?? 0) + 1); self().log(`${label}: ${counts.get(label)}`); },
    countReset(label = 'default') { if (!counts.delete(`${label}`)) warn(`Count for '${label}' does not exist`); },
    group(...args) { if (args.length) self().log(...args); indent += ' '.repeat(step); },
    groupCollapsed(...args) { self().group(...args); },
    groupEnd() { indent = indent.slice(step); },
    table(data, properties) {
      if (properties !== undefined) checks.array(properties, 'properties');
      if (data === null || typeof data !== 'object') return self().log(data);
      const cell = (value) => inspect(value, { depth: isObject(value) && typeof value !== 'function' && !Array.isArray(value) && !ArrayBuffer.isView(value) && Object.keys(value).length > 2 ? -1 : 0, maxArrayLength: 3, breakLength: Infinity, ...options(1) });
      const show = (head, columns) => self().log(tableText(head, columns)), kind = kindOf(data);
      if (/^(Map|Set)( Iterator)?$/.test(kind)) {
        const inside = / Iterator$/.test(kind) ? __bao_inside(data) : undefined, rest = inside?.slice(2) ?? [...data], numbers = (count) => Array.from({ length: count }, (_, i) => cell(i));
        const pairs = kind === 'Map' ? rest : inside?.[1] ? Array.from({ length: rest.length / 2 }, (_, i) => [rest[2 * i], rest[2 * i + 1]]) : undefined;
        if (!pairs) return show(['(iteration index)', 'Values'], [numbers(rest.length), rest.map(cell)]);
        return show(['(iteration index)', 'Key', 'Values'], [numbers(pairs.length), pairs.map(([key]) => cell(key)), pairs.map(([, value]) => cell(value))]);
      }
      const rows = Object.keys(data), columns = new Map(), plain = [];
      let some = false;
      for (const [i, key] of rows.entries()) {
        const row = data[key], primitive = !isObject(row);
        if (primitive && !properties) { some = true; plain[i] = cell(row); continue; }
        for (const name of properties ?? Object.keys(row)) {
          if (!columns.has(name)) columns.set(name, []);
          if (!primitive && Object.hasOwn(row, name)) columns.get(name)[i] = cell(row[name]);
        }
      }
      // Those with a number as their name come first, as in an object.
      const names = Object.keys(Object.fromEntries(Array.from(columns.keys(), (name) => [name, 0])));
      show(['(index)', ...names, ...(some ? ['Values'] : [])], [rows, ...names.map((name) => columns.get(name)), ...(some ? [plain] : [])]);
    },
    timeStamp() {}, profile() {}, profileEnd() {},
  };
};
// Straight to the descriptor, unless the program has put its own `write` on process.stdout.
internal.write = (fd, text) => {
  const stream = standardMade[fd];
  if (stream && Object.hasOwn(stream, 'write')) stream.write(text); else __bao_write(fd, text);
};
const consoleObject = Object.create({}), consoleStreams = [], consoleOptions = [{}, { colors: true }];
const outputOf = (fd) => consoleStreams[fd] ?? (fd === 1 ? process.stdout : process.stderr);
Object.assign(consoleObject, consoleMethods(
  () => consoleObject,
  (fd, text) => { const own = consoleStreams[fd]; if (own) own.write(text); else internal.write(fd, text); },
  // To ask the stream itself would first have to make it.
  (fd) => consoleOptions[+(process.env.FORCE_COLOR !== undefined || consoleStreams[fd] || __bao_system(`tty${fd}`) === true ? colorful(outputOf(fd)) : false)],
));
for (const [name, fd] of [['_stdout', 1], ['_stderr', 2]]) Object.defineProperty(consoleObject, name, { get: () => outputOf(fd), set(value) { consoleStreams[fd] = value; }, configurable: true });
Object.defineProperty(consoleObject, 'Console', { get: () => requireBuiltin('console').Console, set(value) { Object.defineProperty(this, 'Console', { value, writable: true }); }, configurable: true });
Object.defineProperty(consoleObject, Symbol.toStringTag, { value: 'console', configurable: true });
expose({ console: consoleObject });
Object.assign(internal, { consoleMethods, colorful });
