// node:repl: a prompt that runs the code one types. The lines and their keys are node:readline's, the
// analysis of code is js/bao/code.js, and what runs it is node:vm.
const { Interface, cursorTo, moveCursor, clearScreenDown, inner } = require('readline');
const { withAwait, target, steps, asDynamicImport, coloured } = require('bao:code');
const { AsyncLocalStorage } = require('async_hooks');
const { Console } = require('console');
const Module = require('module');
const vm = require('vm'), fs = require('fs'), path = require('path');
const { inspect, types } = require('util');
const internal = globalThis.__bao_internal, { check } = internal;
const { __bao_incomplete: endsEarly, __bao_lexical_names: lexicalNames } = globalThis;

const SLOPPY = Symbol('repl-sloppy'), STRICT = Symbol('repl-strict');
const STANDALONE = Symbol('standalone'); // the one that `bao` itself starts
const typed = Symbol('bufferedCommand'), loading = Symbol('loading');
const running = new AsyncLocalStorage(); // whose code it is that runs
const isError = (value) => types.isNativeError(value) || value instanceof Error;
let builtins = Module.builtinModules.filter((name) => !name.startsWith('_') && !name.startsWith('node:'));
const schemeOnly = Module.builtinModules.filter((name) => name.startsWith('node:'));

const writer = (value) => inspect(value, writer.options);
writer.options = { ...inspect.defaultOptions, showProxy: true };

class Recoverable extends SyntaxError {
  constructor(error) { super(); this.err = error; }
}

let scripts = 1;
const nextName = () => `REPL${scripts++}`;
const parses = (code) => { try { __bao_vm_check(code, 'repl', 0, 0); return true; } catch { return false; } };
const isValidSyntax = (code) => [code, `_=${code}`].some((one) => parses(one) || (/\bawait\b/.test(one) && parses(`async () => { ${one}\n}`)));
const isIncomplete = (code) => endsEarly(code) || (/^\s*\{/.test(code) && endsEarly(`(${code}`));
const isObject = (code) => /^\s*\{/.test(code) && !/;\s*$/.test(code);

// Errors that come later, from a timer say, go to the repl whose code it was.
let catches = false;
const catchLater = () => {
  if (catches) return;
  catches = true;
  process.addUncaughtExceptionCaptureCallback((error) => { const repl = running.getStore(); return repl ? repl._handleError(error) !== 'unhandled' : undefined; });
};
let guarded = 0;
const guard = (event) => {
  if (event === 'uncaughtException' && running.getStore()) throw check.make(TypeError, 'ERR_INVALID_REPL_INPUT', 'Listeners for `uncaughtException` cannot be used in the REPL');
};

let languageNames;
const namesOfLanguage = () => (languageNames ??= new Set(vm.runInNewContext('Object.getOwnPropertyNames(globalThis)')));

// `fs` and the others are there without `require`, until the program has a variable of that name.
const addBuiltins = (to) => {
  const load = Module.createRequire(path.join('/', 'repl'));
  for (const name of builtins) {
    if (name.includes('/') || Object.hasOwn(to, name)) continue;
    const set = (value) => { delete to[name]; to[name] = value; };
    Object.defineProperty(to, name, {
      get: () => {
        const value = load(name);
        delete to[name];
        Object.defineProperty(to, name, { get: () => value, set, configurable: true, enumerable: false });
        return value;
      },
      set, configurable: true, enumerable: false,
    });
  }
};

class REPLServer extends Interface {
  constructor(prompt, stream, evaluate, useGlobal, ignoreUndefined, replMode) {
    let options = {};
    if (prompt !== null && typeof prompt === 'object') {
      options = { ...prompt };
      ({ stream = options.socket, eval: evaluate, useGlobal, ignoreUndefined, prompt, replMode } = options);
    }
    if (!options.input && !options.output) {
      stream ||= process;
      options.input = stream.stdin || stream;
      options.output = stream.stdout || stream;
    }
    const terminal = !!(options.terminal === undefined ? options.output.isTTY : options.terminal);
    if (terminal && options.useColors === undefined) options.useColors = internal.colorful ? internal.colorful(options.output) : !!options.output.hasColors?.();
    super({
      input: options.input, output: options.output, terminal, prompt, historySize: options.historySize,
      completer: options.completer || ((text, done) => complete.call(this, text, this.editorMode ? this.completeOnEditorMode(done) : done)),
      colorize: options.useColors ? coloured : undefined,
    });
    for (const [name, now] of [['inputStream', 'input'], ['outputStream', 'output']]) {
      Object.defineProperty(this, name, { get: () => this[now], set: (value) => { this[now] = value; }, enumerable: false, configurable: true });
    }
    this.allowBlockingCompletions = !!options.allowBlockingCompletions;
    this.useColors = !!options.useColors;
    this._isStandalone = !!options[STANDALONE];
    if (options.domain !== undefined) throw check.invalidValue('options.domain', options.domain, 'is no longer supported');
    this.useGlobal = !!useGlobal;
    this.ignoreUndefined = !!ignoreUndefined;
    this.replMode = replMode || SLOPPY;
    this.underscoreAssigned = this.underscoreErrAssigned = false;
    this.last = this.lastError = undefined;
    this.breakEvalOnSigint = !!options.breakEvalOnSigint;
    this.editorMode = false;
    this._userErrorHandler = options.handleError;
    if (this.breakEvalOnSigint && evaluate) throw check.make(TypeError, 'ERR_INVALID_REPL_EVAL_CONFIG', 'Cannot specify both "breakEvalOnSigint" and "eval" for REPL');
    if (this._isStandalone) module.exports.repl = this;
    else {
      if (guarded++ === 0) process.prependListener('newListener', guard);
      this.once('exit', () => { if (--guarded === 0) process.removeListener('newListener', guard); });
    }
    catchLater();

    evaluate ||= (code, context, file, done) => this.#run(code, context, file, done);
    this.eval = (code, context, file, done) => { running.run(this, () => { evaluate(code, context, file, done); }); };
    this.clearBufferedCommand();
    this.resetContext();
    this.commands = { __proto__: null };
    defineCommands(this);
    this.writer = options.writer || module.exports.writer;
    if (this.writer === writer) {
      writer.options.colors = this.useColors;
      if (this._isStandalone) {
        Object.defineProperty(inspect, 'replDefaults', { get: () => writer.options, set(to) { check.object(to, 'options'); Object.assign(writer.options, to); }, enumerable: true, configurable: true });
      }
    }

    this.on('close', () => { if (this.#waits) this.#later.push(['close']); else this.emit('exit'); });
    this.on('SIGINT', () => this.#interrupted());
    this.on('line', (line) => this.#line(line || ''));
    this.on('SIGCONT', () => {
      if (!this.editorMode) return this.displayPrompt(true);
      this.output.write(`${this._initialPrompt}.editor\n// Entering editor mode (Ctrl+D to finish, Ctrl+C to cancel)\n${this[typed]}\n`);
      this.prompt(true);
    });
    const search = searching(this), write = this._ttyWrite.bind(this);
    this._ttyWrite = (text, key) => this.#key(text, key || {}, search, write);
    this.displayPrompt();
  }

  // ---- Running code
  #waits = false;      // for a promise: what is typed meanwhile comes after it
  #later = [];
  #stop = null;        // ends that wait
  #matches = new Array(9).fill(''); // RegExp.$1 and so on are the program's, not this file's
  #askedToExit = false;
  #endsNow = false;    // Ctrl+D ended the editor: the code is all there

  #goOn() {
    this.#waits = false;
    const { isCompletionEnabled } = this;
    while (this.#later.length && !this.#waits) {
      const [what, text, key, enabled] = this.#later.shift();
      if (what === 'close') this.emit('exit');
      else if (what === 'line') this.#line(text);
      else { this.isCompletionEnabled = enabled; this._ttyWrite(text, key); }
    }
    this.isCompletionEnabled = isCompletionEnabled;
  }

  #run(code, context, file, done) {
    if (code === '\n') return done(null);
    // What it may be, the likeliest first; the last is what was typed.
    const forms = [], literal = isObject(code) && isValidSyntax(code) ? `(${code.trim()})\n` : null;
    const awaiting = /\bawait\b/.test(code) ? withAwait(literal ?? code) ?? (literal && withAwait(code)) : null;
    if (awaiting) forms.push([awaiting, true]);
    if (literal) forms.push([literal, false]);
    forms.push([code, false]);
    let script, waits, error = null;
    const compile = (forms) => {
      for (const [text, isAwaiting] of forms) {
        try {
          script = new vm.Script(this.replMode === STRICT && /\S/.test(text) ? `'use strict'; void 0;\n${text}` : text, { filename: file, importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
          waits = isAwaiting;
          return true;
        } catch (e) { error = e; }
      }
      return false;
    };
    if (compile(forms)) error = null;
    else if (isIncomplete(code) || (/\bawait\b/.test(code) && isIncomplete(code.replace(/\bawait\b/g, '')))) return done(new Recoverable(error));
    else {
      const other = this._isStandalone ? asScript(code) : null, first = error;
      if (other && compile([[withAwait(other) ?? other, withAwait(other) !== null]])) error = null;
      else return done(first);
    }

    let result;
    const end = (e, value) => {
      for (let i = 1; i < 10; i++) this.#matches[i - 1] = RegExp[`$${i}`];
      if (e) done(e); else done(null, value);
    };
    new RegExp(this.#matches.map(() => '\0\0\0([^]*)').join('')).exec(this.#matches.map((one) => `\0\0\0${one}`).join(''));
    try {
      const limits = { displayErrors: false, breakOnSigint: this.breakEvalOnSigint }, before = this.breakEvalOnSigint ? this._setRawMode(false) : false;
      try { result = this.useGlobal ? script.runInThisContext(limits) : script.runInContext(context, limits); } finally { if (this.breakEvalOnSigint) this._setRawMode(before); }
    } catch (e) {
      if (process.domain?.listenerCount('error') > 0) process.domain.emit('error', e); else this._handleError(e);
      return;
    }
    if (!waits) return end(null, result);
    this.#waits = true;
    const stopped = this.breakEvalOnSigint ? new Promise((_, reject) => {
      this.#stop = () => { const e = new Error('Script execution was interrupted by `SIGINT`'); e.code = 'ERR_SCRIPT_EXECUTION_INTERRUPTED'; e.stack = `Error [${e.code}]: ${e.message}`; reject(e); };
    }) : null;
    (async () => {
      try { end(null, (await (stopped ? Promise.race([result, stopped]) : result))?.value); } catch (e) {
        if (process.domain?.listenerCount('error') > 0) process.domain.emit('error', e); else this._handleError(e);
      } finally { this.#stop = null; this.#goOn(); }
    })();
  }

  #line(line) {
    if (this.#waits && this._isStandalone && !this.terminal) { this.#later.push(['line', line]); return; }
    this.#askedToExit = false;
    if (this.editorMode) {
      this[typed] += `${line}\n`;
      const indent = this._sawKeyPress && !this[loading] ? /^\s+/.exec(line)?.[0] : null; // the next line starts as this one
      if (indent) { this.write(indent); this.line = indent; this.cursor = indent.length; }
      this.#remember(line);
      return;
    }
    const trimmed = line.trim();
    if (trimmed[0] === '.' && trimmed[1] !== '.' && Number.isNaN(Number.parseFloat(trimmed))) {
      const [, name, rest] = /^\.([^\s]+)\s*(.*)$/.exec(trimmed) ?? [], command = this.commands[name];
      if (command) { command.action.call(this, rest); return; }
      if (!this[typed]) { this.output.write('Invalid REPL keyword\n'); return this.#done(line, [null]); }
    }
    this.eval(`${this[typed]}${line}\n`, this.context, nextName(), (...answer) => this.#done(line, answer));
  }
  // `answer` is an error, or null and the value. Without a value nothing is written.
  #done(line, answer) {
    const [error, value] = answer, mine = this[inner.own];
    this.#remember(line);
    if (error && !this[typed] && line.trim().startsWith('npm ') && !(error instanceof Recoverable)) {
      this.output.write('npm should be run outside of the Node.js REPL, in your normal shell.\n(Press Ctrl+D to exit.)\n');
      return this.displayPrompt();
    }
    if (error instanceof Recoverable && !this.#endsNow) {
      if (this.terminal) this[inner.breakLine](); else { this[typed] += `${line}\n`; this.displayPrompt(); }
      return;
    }
    if (error) { this._handleError(error.err || error); mine.failed = true; }
    this.clearBufferedCommand();
    this.#endsNow = false;
    if (error) return;
    if (answer.length === 2 && (!this.ignoreUndefined || value !== undefined)) {
      if (!this.underscoreAssigned) this.last = value;
      this.output.write(`${this.writer(value)}\n`);
    }
    if (!this.closed) { mine.failed = false; this.displayPrompt(); }
  }
  #remember(line) { (this.lines ||= []).push(line); if (!line || !this.lines.level) this.lines.level = []; }

  #interrupted() {
    if (this.#stop) return this.#stop();
    const { line } = this;
    this.clearLine();
    if (this.editorMode) leaveEditor(this);
    if (!this[typed] && !line.length) {
      if (this.#askedToExit) { this.#askedToExit = false; this.close(); return; }
      this.output.write('(To exit, press Ctrl+C again or Ctrl+D or type .exit)\n');
      this.#askedToExit = true;
    } else this.#askedToExit = false;
    this.clearBufferedCommand();
    this.lines.level = [];
    this.displayPrompt();
  }

  #key(text, key, search, write) {
    if (this.#waits && !(this.breakEvalOnSigint && key.ctrl && key.name === 'c')) { this.#later.push(['key', text, key, this.isCompletionEnabled]); return; }
    if (!this.editorMode || !this.terminal) {
      if (key.ctrl && key.name === 'd' && this.cursor === 0 && !this.line.length) this.clearLine();
      if (!search(text, key)) write(text, key);
      return;
    }
    if (key.ctrl && !key.shift) {
      if (key.name === 'n' || key.name === 'p') return;
      if (key.name === 'd') { leaveEditor(this); this.#endsNow = true; return write(text, { name: 'return' }); }
    } else {
      if (key.name === 'up' || key.name === 'down') return;
      if (key.name === 'tab') this._previousKey = null;
    }
    write(text, key);
  }

  // ---- Errors
  _handleError(error) {
    const told = this._userErrorHandler?.(error);
    if (this._userErrorHandler && !['ignore', 'print', 'unhandled'].includes(told)) {
      throw check.make(Error, 'ERR_INVALID_STATE', `Invalid state: External REPL error handler must return either "ignore", "print", or "unhandled", but received: ${told}`);
    }
    if (told === 'ignore') return undefined;
    if (told === 'unhandled') return 'unhandled';
    let text = '';
    if (isError(error)) {
      const line = this.#shorten(error);
      text = this.writer(error);
      if (text[0] === '[' && text.at(-1) === ']') text = text.slice(1, -1);
      text = line + text;
    } else if (typeof error === 'object' && error !== null) text = this.writer(error);
    if (!this.underscoreErrAssigned) this.lastError = error;
    const goOn = () => { this.clearBufferedCommand(); this.lines.level = []; if (!this.closed) this.displayPrompt(); };
    if (this._isStandalone && process.listenerCount('uncaughtException') !== 0) {
      process.nextTick(() => { process.emit('uncaughtException', error); goOn(); });
      return undefined;
    }
    text ||= this.writer(error);
    const lines = text.split(/(?<=\n)/), first = lines.findIndex((line) => /^\[?([A-Z][a-z0-9_]*)*Error/.test(line));
    if (first < 0) text = `Uncaught${lines.length === 1 ? ' ' : ':\n'}${text}`;
    else { lines[first] = (writer.options.breakLength >= lines[first].length ? 'Uncaught ' : 'Uncaught:\n') + lines[first]; text = lines.join(''); }
    this.output.write(text.endsWith('\n') ? text : `${text}\n`);
    goOn();
    return undefined;
  }
  // The stack without what is below the code that was typed. Answers the line that cannot be read.
  #shorten(error) {
    let stack;
    try { ({ stack } = error); } catch { return ''; }
    if (typeof stack !== 'string' || !stack) return '';
    const isSyntax = error.name === 'SyntaxError', lines = stack.split('\n');
    const first = lines.findIndex((line) => /^\s+at |@|^global code/.test(line));
    const place = isSyntax && /^REPL\d+:\d+:\d+\n {4}(.*)\n {4}([ \t]*\^)/.exec(stack);
    if (isSyntax && /^\s*import\b/.test(this.lines.at(-1) ?? '')) {
      const instead = asDynamicImport(this.lines.at(-1));
      if (instead) error.message = `Cannot use import statement inside the Node.js REPL, alternatively use dynamic import: ${instead}`;
    }
    if (place) { try { error.stack = ''; } catch { /* it is frozen */ } return `${place[1]}\n${place[2]}\n\n`; }
    if (first < 0) return '';
    const last = isSyntax ? first : lines.findIndex((line, i) => i >= first && /(?:global code|module code|eval code)@|__bao_vm_run@|^\s+at (?:async )?REPL\d+:|bao:|node:repl/.test(line));
    let kept = last < 0 ? lines : lines.slice(0, last);
    if (this.replMode === STRICT) kept = kept.map((line) => line.replace(/(REPL\d+:)(\d+)/, (_, name, n) => name + (n - 1)));
    try { error.stack = kept.join('\n'); } catch { /* it is frozen */ }
    return '';
  }

  // ---- Its state
  clearBufferedCommand() { this[typed] = ''; }
  setupHistory(config = {}, done) {
    const options = typeof config === 'string' ? { filePath: config } : config;
    if (typeof done === 'function') options.onHistoryFileLoaded = done;
    this.setupHistoryManager(options);
  }
  close() {
    const history = this.historyManager;
    if (this.terminal && history?.isFlushing && !this._closingOnFlush) {
      this._closingOnFlush = true;
      this.once('flushHistory', () => this.close());
    } else if (this.terminal && history?.closeHandle && !this._historyHandleClosed) {
      this._historyHandleClosed = true;
      history.closeHandle().then(() => super.close());
    } else process.nextTick(() => super.close());
  }
  createContext() {
    let context = globalThis;
    if (!this.useGlobal) {
      context = vm.createContext(vm.constants.DONT_CONTEXTIFY);
      for (const name of Object.getOwnPropertyNames(globalThis)) {
        if (!namesOfLanguage().has(name) && !name.startsWith('__bao')) Object.defineProperty(context, name, Object.getOwnPropertyDescriptor(globalThis, name));
      }
      context.global = context;
      Object.defineProperty(context, 'console', { value: new Console(this.output), writable: true, configurable: true });
    }
    const own = new Module('<repl>'), file = path.resolve('repl');
    own.paths = ['repl', ...Module._nodeModulePaths(process.cwd())].slice(1);
    Object.defineProperty(context, 'module', { value: own, writable: true, configurable: true });
    Object.defineProperty(context, 'require', { value: Module.createRequire(file), writable: true, configurable: true });
    addBuiltins(context);
    return context;
  }
  resetContext() {
    this.context = this.createContext();
    this.underscoreAssigned = this.underscoreErrAssigned = false;
    this.lines = Object.assign([], { level: [] });
    for (const [name, value, assigned] of [['_', 'last', 'underscoreAssigned'], ['_error', 'lastError', 'underscoreErrAssigned']]) {
      Object.defineProperty(this.context, name, {
        get: () => this[value],
        set: (now) => {
          this[value] = now;
          if (this[assigned]) return;
          this[assigned] = true;
          this.output.write(`Expression assignment to ${name} now disabled.\n`);
        },
        configurable: true,
      });
    }
    this.emit('reset', this.context);
  }
  displayPrompt(keepCursor) {
    super.setPrompt(this[typed].length ? '| ' : this._initialPrompt);
    this.prompt(keepCursor);
  }
  setPrompt(prompt) { this._initialPrompt = prompt; super.setPrompt(prompt); }
  complete(...args) { Reflect.apply(this.completer, this, args); }
  completeOnEditorMode(done) {
    return (error, found) => {
      if (error) return done(error);
      const [words, on = ''] = found, result = words.filter(Boolean);
      done(null, [on && result.length ? [inner.commonStart(result)] : result, on]);
    };
  }
  defineCommand(name, command) {
    if (typeof command === 'function') command = { action: command }; else check.function(command.action, 'cmd.action');
    this.commands[name] = command;
  }
}

// At bao's own prompt an import statement and TypeScript work as well.
const asScript = (code) => {
  if (/^\s*import\b/.test(code)) { const found = asDynamicImport(code); if (found) return found; }
  try { return new Bao.Transpiler({ loader: 'ts' }).transformSync(code); } catch { return null; }
};

const enterEditor = (repl) => { repl.editorMode = true; Interface.prototype.setPrompt.call(repl, ''); };
const leaveEditor = (repl) => { repl.editorMode = false; repl.setPrompt(repl._initialPrompt); };
const defineCommands = (repl) => {
  const withFile = (file, verb, work) => {
    if (file === '') repl.output.write('The "file" argument must be specified\n');
    else try { work(); } catch { repl.output.write(`Failed to ${verb}: ${file}\n`); }
    repl.displayPrompt();
  };
  const add = (name, help, action) => repl.defineCommand(name, { help, action });
  add('break', 'Sometimes you get stuck, this gets you out', () => { repl.clearBufferedCommand(); repl.displayPrompt(); });
  add('clear', repl.useGlobal ? 'Alias for .break' : 'Break, and also clear the local context', () => {
    repl.clearBufferedCommand();
    if (!repl.useGlobal) { repl.output.write('Clearing context...\n'); repl.resetContext(); }
    repl.displayPrompt();
  });
  add('exit', 'Exit the REPL', () => repl.close());
  add('help', 'Print this help message', () => {
    const names = Object.keys(repl.commands).sort(), width = Math.max(...names.map((name) => name.length)) + 3;
    for (const name of names) { const { help } = repl.commands[name]; repl.output.write(`.${help ? name.padEnd(width) + help : name}\n`); }
    repl.output.write('\nPress Ctrl+C to abort current expression, Ctrl+D to exit the REPL\n');
    repl.displayPrompt();
  });
  add('save', 'Save all evaluated commands in this REPL session to a file', (file) => withFile(file, 'save', () => { fs.writeFileSync(file, repl.lines.join('\n')); repl.output.write(`Session saved to: ${file}\n`); }));
  add('load', 'Load JS from a file into the REPL session', (file) => withFile(file, 'load', () => {
    if (!fs.statSync(file).isFile()) { repl.output.write(`Failed to load: ${file} is not a valid file\n`); return; }
    enterEditor(repl);
    repl[loading] = true;
    repl.write(fs.readFileSync(file, 'utf8'));
    repl[loading] = false;
    leaveEditor(repl);
    repl.write('\n');
  }));
  if (repl.terminal) add('editor', 'Enter editor mode', () => { enterEditor(repl); repl.output.write('// Entering editor mode (Ctrl+D to finish, Ctrl+C to cancel)\n'); });
};

// ---- Ctrl+R and Ctrl+S: earlier lines that have what is typed. Answers whether the key was for it.
const searching = (repl) => {
  if (process.env.TERM === 'dumb') return () => false;
  const LABELS = { __proto__: null, r: 'bck-i-search: ', s: 'fwd-i-search: ' }, seen = new Set();
  let active = false, back = true, at = -1, column = -1, text = '', found = -1, foundColumn = -1, start;
  const label = () => LABELS[back ? 'r' : 's'];
  const turn = (key) => { if (!key.ctrl || !LABELS[key.name]) return false; if (back !== (key.name === 'r')) { seen.clear(); back = !back; } return true; };
  const next = () => { seen.add(repl.history[at]); at += back ? 1 : -1; column = -1; };
  const print = (line, below, cursor = repl.cursor) => {
    let rows = 0;
    if (found !== -1) {
      ({ rows } = repl._getDisplayPos(repl.getPrompt() + repl.history[found].slice(0, foundColumn)));
      cursorTo(repl.output, start.cols);
    } else if (active && repl.line !== '') { ({ rows } = repl.getCursorPos()); cursorTo(repl.output, start.cols); }
    if (rows) moveCursor(repl.output, 0, -rows);
    if (active) { clearScreenDown(repl.output); repl.output.write(`${line}\n${below}`); } else repl.output.write(`\n${below}`);
    found = -1;
    const prompt = repl.getPrompt(), to = repl._getDisplayPos(prompt + line.slice(0, cursor)), end = repl._getDisplayPos(prompt + line), last = repl._getDisplayPos(below);
    moveCursor(repl.output, 0, -1 - (last.rows - (last.cols === 0 ? 1 : 0)) - (end.rows - to.rows));
    cursorTo(repl.output, to.cols);
  };
  const look = () => {
    if (text === '') return print(repl.line, `${label()}_`);
    at = back ? Math.max(at, 0) : Math.min(at, repl.history.length - 1);
    while (at >= 0 && at < repl.history.length) {
      const line = repl.history[at];
      if (seen.has(line)) { at += back ? 1 : -1; continue; }
      column = back ? line.lastIndexOf(text, (column === -1 ? line.length : column) - 1) : line.indexOf(text, column + 1);
      if (column === -1) { next(); continue; }
      print(repl.useColors ? `${line.slice(0, column)}\x1b[4m${text}\x1b[24m${line.slice(column + text.length)}` : line, `${label()}${text}_`, column);
      found = at;
      foundColumn = column;
      if (back ? column === 0 : line.length === column + text.length) next();
      return;
    }
    print(repl.line, `failed-${label()}${text}_`);
  };
  const reset = (now) => {
    active = now !== undefined;
    if (!active) {
      if (found !== -1) { repl[inner.set](repl.history[found]); repl.cursor = foundColumn; repl.historyIndex = found; }
      found = -1;
      cursorTo(repl.output, start.cols);
      moveCursor(repl.output, 0, start.rows);
      clearScreenDown(repl.output);
      if (repl.line !== '') {
        repl.output.write(repl.line);
        if (repl.line.length !== repl.cursor) { const { cols, rows } = repl.getCursorPos(); cursorTo(repl.output, cols); moveCursor(repl.output, 0, rows); }
      }
    }
    text = now || '';
    column = -1;
    at = repl.historyIndex;
    seen.clear();
  };
  return (typedText, key) => {
    if (!active) {
      if (turn(key)) {
        at = repl.historyIndex;
        start = repl._getDisplayPos(repl.getPrompt());
        print(repl.line, `${label()}_`);
        active = true;
      }
    } else if (turn(key)) look();
    else if (key.name === 'backspace' || (key.ctrl && (key.name === 'h' || key.name === 'w'))) { reset(text.slice(0, -1)); look(); }
    else if ((key.ctrl && key.name === 'c') || key.name === 'escape') { found = -1; reset(); return true; }
    else if (key.ctrl || key.meta || key.name === 'return' || key.name === 'enter' || typeof typedText !== 'string' || typedText === '') { reset(); repl[inner.own].search = ''; }
    else { reset(text + typedText); look(); }
    return active;
  };
};

// ---- Tab
const REQUIRE = /\brequire\s*\(\s*['"`](([\w@./:-]+\/)?(?:[\w@./:-]*))(?![^'"`])$/;
const IMPORT = /\bimport\s*\(\s*['"`](([\w@./:-]+\/)?(?:[\w@./:-]*))(?![^'"`])$/;
const FILES = /fs(?:\.promises)?\.\s*[a-z][a-zA-Z]+\(\s*["'](.*)/;
const WORDS = 'async await break case catch const continue debugger default delete do else export false finally for function if import in instanceof let new null return switch this throw true try typeof var void while with yield'.split(' ');
const OLD = new Set(['__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__']);
const NAME = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*$/u;
const entries = (dir, options) => { try { return fs.readdirSync(dir, options); } catch { return null; } };
const namesOf = (object) => {
  if (!object) return [];
  const isRoot = Object.getPrototypeOf(object) === null && typeof Object.getOwnPropertyDescriptor(object, 'hasOwnProperty')?.value === 'function';
  return Object.getOwnPropertyNames(object).filter((name) => NAME.test(name) && !name.startsWith('__bao') && !(isRoot && OLD.has(name)));
};
const extensions = () => ['.js', '.json', '.node'];

// The files and packages that `require` or `import` could mean.
const modulesFor = (repl, [, wanted, sub = ''], isImport) => {
  const found = [], known = isImport ? ['.js', '.json', '.node', '.wasm', '.cjs', '.mjs', '.ts', '.mts', '.cts'] : extensions(), indexes = [...known.map((one) => `index${one}`), 'package.json', ...(isImport ? [] : ['index'])];
  if (wanted === '.') return ['./', '../'];
  if (wanted === '..') return ['../'];
  const paths = /^\.\.?\//.test(wanted) ? [process.cwd()] : isImport ? Module._nodeModulePaths(process.cwd()) : [...Module._nodeModulePaths(process.cwd()), ...Module.globalPaths];
  for (const each of paths) {
    const dir = path.resolve(each, sub), inPackages = path.basename(dir) === 'node_modules';
    for (const entry of entries(dir, { withFileTypes: true }) ?? []) {
      const { name } = entry, extension = path.extname(name);
      if (/-\d+\.\d+/.test(name) || name === '.npm') continue;
      if (!entry.isDirectory()) {
        const base = isImport ? name : name.slice(0, -extension.length);
        if (known.includes(extension) && (isImport || !sub || base !== 'index')) found.push(sub + base);
        continue;
      }
      found.push(`${sub}${name}/`);
      if ((!isImport || (!sub && inPackages)) && (entries(path.resolve(dir, name)) ?? []).some((file) => indexes.includes(file))) found.push(sub + name);
    }
  }
  return found;
};

function complete(line, done) {
  let groups = [], on, filter = '', match;
  const answer = () => {
    if (groups.length && filter) {
      const start = filter.toLocaleLowerCase();
      groups = groups.map((group) => group.filter((word) => word.toLocaleLowerCase().startsWith(start))).filter((group) => group.length);
    }
    const words = [], seen = new Set(['']);
    for (const group of groups) {
      const before = seen.size;
      for (const word of group.sort((a, b) => (b > a ? 1 : -1))) if (!seen.has(word)) { words.unshift(word); seen.add(word); }
      if (seen.size !== before) words.unshift(''); // an empty one between the groups
    }
    if (words[0] === '') words.shift();
    done(null, [words, on]);
  };
  const run = (code) => { let value; this.eval(`try { ${code} } catch {}`, this.context, nextName(), (_, now) => { value = now; }); return value; };
  line = line.trimStart();
  if ((match = /^\s*\.(\w*)$/.exec(line))) { groups.push(Object.keys(this.commands)); on = filter = match[1]; return answer(); }
  const isImport = !REQUIRE.test(line);
  if ((match = REQUIRE.exec(line) ?? IMPORT.exec(line))) {
    on = filter = match[1];
    if (this.allowBlockingCompletions) { const found = modulesFor(this, match, isImport); if (found.length) groups.push(found); }
    groups.push([...builtins], [...builtins.map((name) => `node:${name}`), ...schemeOnly]);
    return answer();
  }
  if (this.allowBlockingCompletions && (match = FILES.exec(line))) {
    let [, dir] = match, found = entries(dir);
    on = '';
    if (!found) { on = path.basename(dir); dir = path.dirname(dir); found = entries(dir) ?? []; }
    groups = [found.filter((name) => name.startsWith(on))];
    return answer();
  }
  if (line && !/[\w.$]/.test(line.at(-1))) return answer();
  const wanted = line ? target(line) : line;
  if (line && !wanted) return answer();
  on = wanted;
  const dot = line.endsWith('.') ? wanted.length - 1 : line ? wanted.lastIndexOf('.') : -1;
  filter = line ? wanted.slice(dot + 1) : '';
  let expression = dot < 0 ? '' : wanted.slice(0, dot);
  if (!expression) {
    groups.push(lexicalNames(this.useGlobal ? undefined : internal.globalOf(this.context)));
    for (let object = this.context; (object = Object.getPrototypeOf(object)) !== null;) groups.push(namesOf(object));
    groups.push(this.useGlobal ? namesOf(this.context) : [...namesOf(this.context), ...namesOfLanguage()]);
    if (filter) groups.push([...WORDS]);
    return answer();
  }
  let joint = '.';
  if (expression.endsWith('?')) { expression = expression.slice(0, -1); joint = '?.'; }
  // A getter or a proxy could do anything when it is asked: then there is no answer.
  const way = steps(expression) ?? (parses(expression) ? { isName: false, rest: [] } : null);
  if (!way) return answer();
  let value;
  if (way.isName && way.rest.length) {
    value = run(way.first);
    for (const { name, code } of way.rest) {
      if (types.isProxy(value)) return answer();
      const key = name ?? run(code);
      if (value === null || value === undefined || !['string', 'number'].includes(typeof key)) { value = undefined; break; }
      let own = Object(value);
      while (own && !types.isProxy(own) && !Object.hasOwn(own, key)) own = Object.getPrototypeOf(own);
      if (types.isProxy(own) || (own === Object(value) && Object.getOwnPropertyDescriptor(own, key)?.get)) return answer();
      try { value = value[key]; } catch { return answer(); }
    }
    if (types.isProxy(value)) return answer();
  } else value = run(expression);
  if (types.isProxy(value) && way.isName) return answer();
  const members = [];
  try {
    const isObjectLike = (typeof value === 'object' && value !== null) || typeof value === 'function';
    if (isObjectLike) members.push(namesOf(value));
    for (let object = isObjectLike ? Object.getPrototypeOf(value) : value.constructor?.prototype ?? null, most = 5; object !== null && most-- !== 0; object = Object.getPrototypeOf(object)) members.push(namesOf(object));
  } catch { /* undefined has none */ }
  if (members.length) {
    for (const group of members) groups.push(group.map((name) => expression + joint + name));
    if (filter) filter = expression + joint + filter;
  }
  answer();
}

// The prompt of `bao` itself. `first` is code to run before it.
const startOwn = (first) => {
  const { NODE_REPL_MODE: mode, NODE_REPL_HISTORY: file, NODE_REPL_HISTORY_SIZE: size, NODE_NO_READLINE: plain } = process.env;
  const options = { [STANDALONE]: true, useGlobal: true, breakEvalOnSigint: true, ignoreUndefined: false, replMode: mode?.toLowerCase().trim() === 'strict' ? STRICT : SLOPPY };
  if (Number.parseInt(plain, 10)) options.terminal = false;
  const terminal = options.terminal ?? process.stdout.isTTY;
  if (first !== undefined) vm.runInThisContext(first, { filename: '[eval]', importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
  process.stdout.write(`Welcome to bao v${process.versions.bao}.\nType ".help" for more information.\n`);
  const repl = new REPLServer(options);
  repl.on('exit', () => { process.exit(); });
  let filePath = terminal ? file : '';
  if (filePath === undefined) {
    filePath = path.join(require('os').homedir(), '.bao', 'history');
    try { fs.mkdirSync(path.dirname(filePath), { recursive: true }); } catch { /* it says so itself */ }
  }
  repl.setupHistory({ filePath, size: size > 0 ? Number(size) : 1000, onHistoryFileLoaded: () => {} });
  return repl;
};

module.exports = {
  start: (prompt, source, evaluate, useGlobal, ignoreUndefined, replMode) => new REPLServer(prompt, source, evaluate, useGlobal, ignoreUndefined, replMode),
  writer, REPLServer, REPL_MODE_SLOPPY: SLOPPY, REPL_MODE_STRICT: STRICT, Recoverable, isValidSyntax,
};
for (const name of ['builtinModules', '_builtinLibs']) Object.defineProperty(module.exports, name, { get: () => builtins, set: (names) => { builtins = names; }, enumerable: false, configurable: true });
Object.defineProperty(module.exports, 'startOwn', { value: startOwn });
