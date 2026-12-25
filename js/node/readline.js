// node:readline: lines from a stream, and questions. From a terminal the keys come one by one, and the
// line is edited here, with the keys that Emacs and shells have.
const EventEmitter = require('events');
const { StringDecoder } = require('string_decoder');
const { emitKeypressEvents, cursorTo, moveCursor, clearLine, clearScreenDown, sizeAt, sizeBefore } = require('bao:keys');
const { History } = require('bao:history');
const { check, inspect, widthOf, withoutColors } = globalThis.__bao_internal;
const own = Symbol('readline'); // what is nobody else's: what was undone and cut, what is searched
const ENDS = /\r\n|[\n\r\u2028\u2029]/, MORE = '| ', KEPT = 32, STEPS = 2048;
const aborted = (message, cause) => Object.assign(new Error(message ?? 'The operation was aborted', cause === undefined ? undefined : { cause }), { name: 'AbortError', code: 'ABORT_ERR' });
const usable = (reader) => { if (reader.closed) throw check.make(Error, 'ERR_USE_AFTER_CLOSE', 'readline was closed'); };
// Of words that all start alike: how.
const commonStart = (words) => {
  if (!words.length) return '';
  const sorted = words.toSorted(), first = sorted[0], last = sorted.at(-1);
  let i = 0;
  while (i < first.length && first[i] === last[i]) i++;
  return first.slice(0, i);
};
const wordBefore = (text) => /^\s*(?:[^\w\s]+|\w+)?/.exec([...text].reverse().join(''))[0].length;

function Interface(input, output, completer, terminal) {
  if (!(this instanceof Interface)) return new Interface(input, output, completer, terminal);
  EventEmitter.call(this);
  const given = input?.input ? input : { input, output, completer, terminal, prompt: undefined };
  const { signal, crlfDelay, tabSize, escapeCodeTimeout, prompt = '> ' } = given;
  ({ input, output, completer, terminal } = given);
  this._sawReturnAt = 0;
  this.isCompletionEnabled = true;
  this._sawKeyPress = false;
  this._previousKey = null;
  this.escapeCodeTimeout = 500;
  this.tabSize = 8;
  if (tabSize !== undefined) { check.integer(tabSize, 'tabSize', 1, 2 ** 32 - 1); this.tabSize = tabSize; }
  if (escapeCodeTimeout !== undefined) {
    if (!Number.isFinite(escapeCodeTimeout)) throw check.invalidValue('input.escapeCodeTimeout', this.escapeCodeTimeout);
    this.escapeCodeTimeout = escapeCodeTimeout;
  }
  if (signal) check.signal(signal, 'options.signal');
  Object.defineProperty(this, own, { value: { undone: [], redone: [], cut: [], cutAt: 0, yanking: false, search: null, several: false, column: -1, color: given.colorize, reject: undefined, failed: false, before: undefined, lines: undefined }, writable: true });
  this.setupHistoryManager(given === input ? {} : { history: given.history, size: given.historySize, removeHistoryDuplicates: given.removeHistoryDuplicates, filePath: given.filePath, onHistoryFileLoaded: given.onHistoryFileLoaded });
  if (completer !== undefined && typeof completer !== 'function') throw check.invalidValue('completer', completer);
  if (terminal === undefined && output !== null && output !== undefined) terminal = !!output.isTTY;
  this.line = '';
  this.output = output;
  this.input = input;
  this.crlfDelay = crlfDelay ? Math.max(100, crlfDelay) : 100;
  // One that takes a callback is called with it; the others answer.
  this.completer = typeof completer === 'function' && completer.length !== 2 && !this[promised] ? (line, callback) => callback(null, completer(line)) : completer;
  this.setPrompt(prompt);
  this.terminal = !!terminal;

  const listeners = { error: (error) => this.emit('error', error) };
  const resized = () => this._refreshLine();
  if (!this.terminal) {
    listeners.data = (data) => this._normalWrite(data);
    listeners.end = () => { if (this._line_buffer) this.emit('line', this._line_buffer); this.close(); };
    this._decoder = new StringDecoder('utf8');
  } else {
    listeners.keypress = (text, key) => {
      this._ttyWrite(text, key);
      const first = key?.sequence ? key.sequence.codePointAt(0) : 0;
      if (first >= 0xd800 && first <= 0xdfff) this._refreshLine(); // half a character: the other half is there now
    };
    listeners.end = () => { if (this.line) this.emit('line', this.line); this.close(); };
    emitKeypressEvents(input, this);
  }
  for (const [name, listener] of Object.entries(listeners)) input.on(name, listener);
  if (this.terminal) {
    this._setRawMode(true);
    this.cursor = 0;
    output?.on('resize', resized);
    if (process.env.TERM === 'dumb' && !this[promised]) this._ttyWrite = writeDumb;
  }
  this.once('close', () => {
    for (const [name, listener] of Object.entries(listeners)) input.removeListener(name, listener);
    if (this.terminal) output?.removeListener('resize', resized);
  });
  if (signal?.aborted) process.nextTick(() => this.close());
  else if (signal) { const { [Symbol.dispose]: forget } = EventEmitter.addAbortListener(signal, () => this.close()); this.once('close', forget); }
  input.resume();
}
const promised = Symbol('promises'); // that the completer may answer with a promise
Object.setPrototypeOf(Interface.prototype, EventEmitter.prototype);
Object.setPrototypeOf(Interface, EventEmitter);

const HISTORY = {
  history: { get() { return this.historyManager.history; }, set(lines) { this.historyManager.history = lines; }, enumerable: true, configurable: true },
  historyIndex: { get() { return this.historyManager.index; }, set(at) { this.historyManager.index = at; }, enumerable: true, configurable: true },
  historySize: { get() { return this.historyManager.size; }, enumerable: true, configurable: true },
  isFlushing: { get() { return this.historyManager.isFlushing; }, enumerable: true, configurable: true },
};

const methods = {
  setPrompt(prompt) { this._prompt = prompt; },
  getPrompt() { return this._prompt; },
  setupHistoryManager(options) {
    this.historyManager = new History(this, options);
    if (options.onHistoryFileLoaded) this.historyManager.initialize(options.onHistoryFileLoaded);
    Object.defineProperties(this, HISTORY);
  },
  prompt(preserveCursor) {
    if (this.paused) this.resume();
    if (this.terminal && process.env.TERM !== 'dumb') {
      if (!preserveCursor) this.cursor = 0;
      this._refreshLine();
    } else this._writeToOutput(this._prompt);
  },
  question(query, options, callback) {
    if (typeof options === 'function') callback = options;
    const signal = options !== null && typeof options === 'object' ? options.signal : undefined;
    if (signal) {
      check.signal(signal, 'options.signal');
      if (signal.aborted) return;
      const onAbort = () => this[cancel](), { [Symbol.dispose]: forget } = EventEmitter.addAbortListener(signal, onAbort), given = callback;
      callback = (answer) => { forget(); return given?.(answer); };
    }
    if (typeof callback === 'function') this[ask](query, callback);
  },
  close() {
    if (this.closed) return;
    this.pause();
    if (this.terminal) this._setRawMode(false);
    this.closed = true;
    this.emit('close');
  },
  pause() {
    usable(this);
    if (this.paused) return undefined;
    this.input.pause();
    this.paused = true;
    this.emit('pause');
    return this;
  },
  resume() {
    usable(this);
    if (!this.paused) return undefined;
    this.input.resume();
    this.paused = false;
    this.emit('resume');
    return this;
  },
  write(data, key) {
    usable(this);
    if (this.paused) this.resume();
    if (this.terminal) this._ttyWrite(data, key); else this._normalWrite(data);
  },
  clearLine() {
    this._moveCursor(Infinity);
    this._writeToOutput('\r\n');
    this[set]('');
    this.cursor = 0;
    this.prevRows = 0;
  },
  // Where the cursor is, counted from the start of the prompt.
  getCursorPos() { return this._getDisplayPos(this._prompt + this.line.slice(0, this.cursor)); },

  // ---- Programs and node:repl call these too, or replace them.
  _setRawMode(mode) {
    const before = this.input.isRaw;
    if (typeof this.input.setRawMode === 'function') this.input.setRawMode(mode);
    return before;
  },
  _writeToOutput(text) { check.string(text, 'stringToWrite'); this.output?.write(text); },
  _onLine(line) {
    const answer = this._questionCallback;
    if (!answer) return void this.emit('line', line);
    this._questionCallback = null;
    this.setPrompt(this._oldPrompt);
    answer(line);
  },
  _addHistory() { return this.historyManager.addHistory(this[own].several, this[own].failed); },
  _normalWrite(data) {
    if (data === undefined) return;
    let text = this._decoder.write(data);
    // \r\n can come in two pieces.
    if (this._sawReturnAt && Date.now() - this._sawReturnAt <= this.crlfDelay) {
      if (text[0] === '\n') text = text.slice(1);
      this._sawReturnAt = 0;
    }
    if (!text) return;
    const lines = text.includes('\r') || /[\u2028\u2029]/.test(text) ? text.split(ENDS) : text.split('\n');
    if (lines.length === 1) { this._line_buffer = (this._line_buffer ?? '') + text; return; }
    this._sawReturnAt = text.endsWith('\r') ? Date.now() : 0;
    lines[0] = (this._line_buffer ?? '') + lines[0];
    this._line_buffer = lines.pop();
    for (const line of lines) this._onLine(line);
  },
  _getDisplayPos(text) {
    const columns = this.columns;
    let offset = 0, rows = 0;
    text = withoutColors(text);
    if (/^[ -~]*$/.test(text)) offset = text.length;
    else for (const char of text) {
      if (char === '\n') {
        rows += Math.ceil(offset / columns) || 1;
        offset = this[own].several ? MORE.length : 0;
      } else if (char === '\t') offset += this.tabSize - (offset % this.tabSize);
      else {
        const width = widthOf(char, false);
        if (width === 2 && (offset + 1) % columns === 0) offset++;
        offset += width;
      }
    }
    const cols = offset % columns;
    return { cols, rows: rows + (offset - cols) / columns };
  },
  _refreshLine() {
    const end = this._getDisplayPos(this._prompt + this.line), at = this.getCursorPos(), { color, several } = this[own];
    if (this.prevRows > 0) moveCursor(this.output, 0, -this.prevRows);
    cursorTo(this.output, 0);
    clearScreenDown(this.output);
    (several ? this.line.split('\n') : [this.line]).forEach((line, i) => this._writeToOutput((i ? `\n${MORE}` : this._prompt) + (color?.(line) ?? line)));
    if (end.cols === 0) this._writeToOutput(' '); // so that the terminal has that line
    cursorTo(this.output, at.cols);
    if (end.rows > at.rows) moveCursor(this.output, 0, at.rows - end.rows);
    this.prevRows = at.rows;
  },
  _moveCursor(by) {
    if (by === 0) return;
    const before = this.getCursorPos();
    this.cursor = Math.min(Math.max(this.cursor + by, 0), this.line.length);
    const now = this.getCursorPos();
    if (before.rows === now.rows) moveCursor(this.output, now.cols - before.cols, 0); else this._refreshLine();
  },
  _insertString(text) {
    this[step]();
    const inside = this.cursor < this.line.length, { color } = this[own], pasted = !this.isCompletionEnabled;
    const before = inside || pasted ? undefined : this.getCursorPos();
    const line = this.line.slice(0, this.cursor) + text + this.line.slice(this.cursor);
    if (inside && !pasted) this[set](line); else this.line = line;
    this.cursor += text.length;
    if (color !== undefined || (!pasted && (inside || before.rows < this.getCursorPos().rows))) this._refreshLine();
    else this._writeToOutput(text);
  },
  // ---- Deleting. What control-U and control-K take away can be put in again.
  _deleteLeft() { if (this.cursor > 0 && this.line) this[remove](this.cursor - sizeBefore(this.line, this.cursor), this.cursor); },
  _deleteRight() { if (this.cursor < this.line.length) this[remove](this.cursor, this.cursor + sizeAt(this.line, this.cursor)); },
  _deleteWordLeft() { if (this.cursor > 0) this[remove](this.cursor - wordBefore(this.line.slice(0, this.cursor)), this.cursor); },
  _deleteWordRight() { if (this.cursor < this.line.length) this[remove](this.cursor, this.cursor + /^(?:\s+|\W+|\w+)\s*/.exec(this.line.slice(this.cursor))[0].length); },
  _deleteLineLeft() { this[cut](0, this.cursor); },
  _deleteLineRight() { this[cut](this.cursor, this.line.length); },
  _wordLeft() { if (this.cursor > 0) this._moveCursor(-wordBefore(this.line.slice(0, this.cursor))); },
  _wordRight() { if (this.cursor < this.line.length) this._moveCursor(/^(?:\s+|[^\w\s]+|\w+)\s*/.exec(this.line.slice(this.cursor))[0].length); },
  // The line is complete.
  _line() {
    const mine = this[own];
    mine.before = { line: this.line, cursor: this.cursor, rows: this.prevRows };
    const line = this._addHistory();
    mine.undone = [];
    mine.redone = [];
    this.clearLine();
    this._onLine(line);
  },
  _historyNext() { if (this.historyManager.canNavigateToNext()) this[replace](this.historyManager.navigateToNext(this[own].search)); },
  _historyPrev() { if (this.historyManager.canNavigateToPrevious()) this[replace](this.historyManager.navigateToPrevious(this[own].search)); },
  _tabComplete(again) {
    this.pause();
    this.completer(this.line.slice(0, this.cursor), (error, found) => {
      this.resume();
      if (error) this._writeToOutput(`Tab completion error: ${inspect(error)}`); else this[complete](again, found);
    });
  },
};
methods._getCursorPos = methods.getCursorPos;

// ---- What only this module and node:repl call
const [ask, cancel, set, step, remove, cut, replace, complete, breakLine] = ['ask', 'cancel', 'set', 'step', 'remove', 'cut', 'replace', 'complete', 'breakLine'].map(Symbol);
Object.assign(methods, {
  [ask](query, callback) {
    usable(this);
    if (!this._questionCallback) {
      this._oldPrompt = this._prompt;
      this.setPrompt(query);
      this._questionCallback = callback;
    }
    this.prompt();
  },
  [cancel]() {
    if (!this._questionCallback) return;
    this._questionCallback = null;
    this.setPrompt(this._oldPrompt);
    this.clearLine();
  },
  [set](line = '') { this.line = line; this[own].several = line.includes('\n'); },
  [step]() { const { undone } = this[own]; if (undone.push({ line: this.line, cursor: this.cursor }) > STEPS) undone.shift(); },
  [remove](from, to) {
    this[step]();
    this.line = this.line.slice(0, from) + this.line.slice(to);
    this.cursor = from;
    this._refreshLine();
  },
  [cut](from, to) {
    this[step]();
    const mine = this[own], text = this.line.slice(from, to);
    this[set](this.line.slice(0, from) + this.line.slice(to));
    this.cursor = from;
    if (text && text !== mine.cut[0]) { mine.cut.unshift(text); mine.cutAt = 0; mine.cut.splice(KEPT); }
    this._refreshLine();
  },
  [replace](line) {
    this[step]();
    this[set](line);
    this.cursor = this.line.length;
    this._refreshLine();
  },
  [complete](again, [found, word]) {
    if (!found?.length) return;
    const start = commonStart(found.filter((one) => one !== ''));
    if (start.startsWith(word) && start.length > word.length) return void this._insertString(start.slice(word.length));
    if (!word.startsWith(start)) {
      const from = this.cursor - word.length;
      this[set](this.line.slice(0, from) + start + this.line.slice(this.cursor));
      this.cursor = from + start.length;
      return void this._refreshLine();
    }
    if (!again) return;
    this[step]();
    // All of them in columns, with an empty line where there is an empty one.
    const widths = found.map((one) => widthOf(one)), width = Math.max(...widths) + 2, most = Math.floor(this.columns / width) || 1, columns = most === Infinity ? 1 : most;
    let text = '\r\n', at = 0, space = 0;
    found.forEach((one, i) => {
      if (one === '' || at === columns) { text += '\r\n'; at = space = 0; } else text += ' '.repeat(space);
      if (one === '') { text += '\r\n'; return; }
      text += one;
      space = width - widths[i];
      at++;
    });
    if (at) text += '\r\n\r\n';
    this._writeToOutput(text);
    this._refreshLine();
  },
  // The line that was given is not complete: it comes back with a new line where the cursor was. The
  // terminal's cursor is below all of it.
  [breakLine]() {
    const { line, cursor, rows } = this[own].before;
    const head = line.slice(0, cursor), tail = line.slice(cursor);
    this[set](`${head}\n${tail}`);
    this.cursor = cursor + 1;
    const above = head.split('\n');
    if (!tail) {
      this._writeToOutput(MORE);
      this.prevRows = this.line.split('\n').length - 1;
      return;
    }
    let rest = tail;
    if (rows > 0) {
      moveCursor(this.output, (above.at(-2) ?? '').length + MORE.length, -(tail.split('\n').length + 1));
      rest = `${above.at(-1)}\n${tail}`;
    } else moveCursor(this.output, 0, -line.split('\n').length);
    clearScreenDown(this.output);
    if (rows > 0) this._writeToOutput('\n');
    this._writeToOutput(above.length < 2 ? `${this._prompt}${head}\n${MORE}` : MORE);
    const at = this.getCursorPos();
    this._writeToOutput(rest.replaceAll('\n', `\n${MORE}`));
    const end = this._getDisplayPos(this.line);
    moveCursor(this.output, at.cols - end.cols, at.rows - end.rows);
    this.prevRows = at.rows;
  },
});

const undo = (reader, from, to) => {
  const last = reader[own][from].pop();
  if (!last) return;
  reader[own][to].push({ line: reader.line, cursor: reader.cursor });
  reader[set](last.line);
  reader.cursor = last.cursor;
  reader._refreshLine();
};
const paste = (reader) => { const { cut, cutAt } = reader[own]; if (cut.length) { reader[own].yanking = true; reader._insertString(cut[cutAt]); } };
// Instead of what was put in just now, what was cut before that.
const pasteOlder = (reader) => {
  const mine = reader[own];
  if (!mine.yanking || mine.cut.length < 2) return;
  const head = reader.line.slice(0, reader.cursor - mine.cut[mine.cutAt].length), tail = reader.line.slice(reader.cursor);
  mine.cutAt = (mine.cutAt + 1) % mine.cut.length;
  reader[set](head + mine.cut[mine.cutAt] + tail);
  reader.cursor = head.length + mine.cut[mine.cutAt].length;
  reader._refreshLine();
};
// Up and down go through the lines of one with several, and then through those typed before.
const upOrDown = (reader, way) => {
  const mine = reader[own], { rows, cols } = reader.getCursorPos(), lines = reader.line.split('\n');
  if (!mine.several || (way < 0 ? rows === 0 : rows >= lines.length - 1)) {
    mine.column = -1;
    return way < 0 ? reader._historyPrev() : reader._historyNext();
  }
  const here = lines[rows], there = lines[rows + way], toEnd = way > 0 ? here.length - cols + MORE.length + there.length + 1 : 1 - cols;
  let by = way > 0 ? here.length + 1 : -there.length - 1;
  if (cols > there.length + 1) {
    if (mine.column === -1) mine.column = cols;
    by = toEnd;
  } else if (mine.column !== -1) {
    // It was further right before it came to a short line.
    if (mine.column <= there.length) { by += mine.column - cols; mine.column = -1; } else by = toEnd;
  }
  return reader._moveCursor(by);
};
const stopped = (reader, how) => { reader.close(); reader[own].reject?.(aborted(`Aborted with ${how}`)); };
const suspend = (reader) => {
  if (reader.listenerCount('SIGTSTP') > 0) return void reader.emit('SIGTSTP');
  process.once('SIGCONT', () => {
    if (!reader.paused) { reader.pause(); reader.emit('SIGCONT'); }
    reader._setRawMode(true);
    reader._refreshLine();
  });
  reader._setRawMode(false);
  process.kill(process.pid, 'SIGTSTP');
};
const right = (reader) => reader._moveCursor(sizeAt(reader.line, reader.cursor)), left = (reader) => reader._moveCursor(-sizeBefore(reader.line, reader.cursor));
const wordLeft = (reader) => reader._wordLeft(), wordRight = (reader) => reader._wordRight(), deleteWordLeft = (reader) => reader._deleteWordLeft(), deleteWordRight = (reader) => reader._deleteWordRight();
const start = (reader) => reader._moveCursor(-Infinity), end = (reader) => reader._moveCursor(Infinity);
const deleteLeft = (reader) => reader._deleteLeft();
const KEYS = {
  __proto__: null, backspace: deleteLeft, delete: (reader) => reader._deleteRight(), left, right, home: start, end,
  up(reader) { upOrDown(reader, -1); return true; }, down(reader) { upOrDown(reader, 1); return true; },
};
const WITH_CONTROL = {
  __proto__: null, a: start, e: end, b: left, f: right, h: deleteLeft, w: deleteWordLeft, backspace: deleteWordLeft, delete: deleteWordRight, left: wordLeft, right: wordRight,
  c(reader) { if (reader.listenerCount('SIGINT') > 0) reader.emit('SIGINT'); else stopped(reader, 'Ctrl+C'); },
  d(reader) { if (reader.cursor === 0 && !reader.line) stopped(reader, 'Ctrl+D'); else reader._deleteRight(); },
  u: (reader) => reader._deleteLineLeft(), k: (reader) => reader._deleteLineRight(), n: (reader) => reader._historyNext(), p: (reader) => reader._historyPrev(), y: paste, z: suspend,
  l(reader) { cursorTo(reader.output, 0, 0); clearScreenDown(reader.output); reader._refreshLine(); },
};
const WITH_BOTH = { __proto__: null, backspace: (reader) => reader._deleteLineLeft(), delete: (reader) => reader._deleteLineRight() };
const WITH_ALT = { __proto__: null, b: wordLeft, f: wordRight, d: deleteWordRight, delete: deleteWordRight, backspace: deleteWordLeft, y: pasteOlder };

methods._ttyWrite = function (text, key) {
  const mine = this[own], before = this._previousKey;
  key ||= {};
  this._previousKey = key;
  const { name, ctrl, meta, shift } = key;
  if (!meta || name !== 'y') mine.yanking = false;
  // Up and down look for lines that start as this one does up to the cursor.
  if ((name === 'up' || name === 'down') && !ctrl && !meta && !shift) {
    if (mine.search === null && !mine.several) mine.search = this.line.slice(0, this.cursor);
  } else if (mine.search !== null) {
    mine.search = null;
    if (this.history.length === this.historyIndex) this.historyIndex = -1;
  }
  if (typeof key.sequence === 'string') {
    if (key.sequence[0] === '\x1f') return undo(this, 'undone', 'redone');
    if (key.sequence[0] === '\x1e') return undo(this, 'redone', 'undone');
  }
  if (name === 'escape') return;
  let keepsColumn = false;
  if (ctrl && shift) WITH_BOTH[name]?.(this);
  else if (ctrl) WITH_CONTROL[name]?.(this);
  else if (meta) WITH_ALT[name]?.(this);
  else if (!entered(this, name)) {
    if (name in KEYS) keepsColumn = KEYS[name](this) === true;
    else if (name === 'tab' && typeof this.completer === 'function' && this.isCompletionEnabled) this._tabComplete(before && before.name === 'tab');
    else if (typeof text === 'string' && text) {
      const lines = text.split(ENDS);
      lines.forEach((line, i) => { if (i) this._line(); this._insertString(line); });
    }
  }
  if (!keepsColumn) mine.column = -1;
};
// The enter key sends \r. A \n soon after it belongs to it.
const entered = (reader, name) => {
  if (name === 'return') { reader._sawReturnAt = Date.now(); reader._line(); return true; }
  if (name !== 'enter') { reader._sawReturnAt = 0; return false; }
  if (reader._sawReturnAt === 0 || Date.now() - reader._sawReturnAt > reader.crlfDelay) reader._line();
  reader._sawReturnAt = 0;
  return true;
};
// A terminal that can move no cursor
function writeDumb(text, key) {
  const { name, ctrl } = key ?? {};
  if (name === 'escape') return;
  if (ctrl && name === 'c') { if (this.listenerCount('SIGINT') > 0) this.emit('SIGINT'); else this.close(); return; }
  if (ctrl && name === 'd') { this.close(); return; }
  if (entered(this, name) || typeof text !== 'string' || !text) return;
  this.line += text;
  this.cursor += text.length;
  this._writeToOutput(text);
}

for (const key of Reflect.ownKeys(methods)) Object.defineProperty(Interface.prototype, key, { value: methods[key], writable: true, enumerable: false, configurable: true });
Object.defineProperties(Interface.prototype, {
  columns: { get() { return this.output?.columns || Infinity; }, configurable: true },
  [Symbol.dispose]: { value: { [Symbol.dispose]() { this.close(); } }[Symbol.dispose], writable: true, configurable: true },
  [Symbol.asyncIterator]: {
    value() {
      const mine = this[own];
      mine.lines ??= EventEmitter.on(this, 'line', { close: ['close'], highWaterMark: 1024, [Symbol.for('nodejs.kFirstEventParam')]: true });
      return mine.lines;
    }, writable: true, configurable: true,
  },
});
Object.defineProperty(Interface.prototype.question, require('util').promisify.custom, { value: { question(query, options) {
  const signal = options !== null && typeof options === 'object' ? options.signal : undefined;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(aborted(undefined, signal.reason));
    const forget = signal && EventEmitter.addAbortListener(signal, () => reject(aborted(undefined, signal.reason)));
    this.question(query, options, (answer) => { forget?.[Symbol.dispose](); resolve(answer); });
  });
} }.question });

function createInterface(input, output, completer, terminal) { return new Interface(input, output, completer, terminal); }
module.exports = {
  Interface, clearLine, clearScreenDown, createInterface,
  cursorTo, emitKeypressEvents: (stream, reader) => emitKeypressEvents(stream, reader), moveCursor,
  get promises() { return require('readline/promises'); },
};
// For readline/promises and repl
Object.defineProperty(module.exports, 'inner', { value: { own, promised, ask, cancel, set, complete, breakLine, aborted, commonStart } });
