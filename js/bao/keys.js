// What the keys of a terminal send, and what makes it move its cursor. For node:readline and node:repl.
const { check } = globalThis.__bao_internal;
const { StringDecoder } = require('string_decoder');

const NAMES = { // by what follows the escape character, without the number for shift, alt and control
  __proto__: null, '[200~': 'paste-start', '[201~': 'paste-end', '[[5~': 'pageup', '[[6~': 'pagedown',
  '[1~': 'home', '[2~': 'insert', '[3~': 'delete', '[4~': 'end', '[5~': 'pageup', '[6~': 'pagedown', '[7~': 'home', '[8~': 'end',
};
[11, 12, 13, 14, 15, 17, 18, 19, 20, 21, 23, 24].forEach((number, i) => { NAMES[`[${number}~`] = `f${i + 1}`; });
['A', 'B', 'C', 'D', 'E'].forEach((letter, i) => { NAMES[`[[${letter}`] = `f${i + 1}`; });
['P', 'Q', 'R', 'S'].forEach((letter, i) => { NAMES[`[${letter}`] = NAMES[`O${letter}`] = `f${i + 1}`; });
Object.entries({ A: 'up', B: 'down', C: 'right', D: 'left', E: 'clear', F: 'end', H: 'home' }).forEach(([letter, name]) => { NAMES[`[${letter}`] = NAMES[`O${letter}`] = name; });
// rxvt says shift and control with other letters and signs.
const SHIFT = { __proto__: null, '[Z': 'tab' }, CONTROL = { __proto__: null };
Object.entries({ a: 'up', b: 'down', c: 'right', d: 'left', e: 'clear' }).forEach(([letter, name]) => { SHIFT[`[${letter}`] = CONTROL[`O${letter}`] = name; });
for (const number of [2, 3, 5, 6, 7, 8]) { SHIFT[`[${number}$`] = NAMES[`[${number}~`]; CONTROL[`[${number}^`] = NAMES[`[${number}~`]; }

const isDigit = (ch) => ch >= '0' && ch <= '9';
const PLAIN = { __proto__: null, '\r': 'return', '\n': 'enter', '\t': 'tab', '\b': 'backspace', '\x7f': 'backspace', '\x1b': 'escape', ' ': 'space' };

// Takes one character after the other, as they may come in pieces, and an empty one when nothing follows an escape.
function* keysOf(stream) {
  for (;;) {
    let ch = yield, sequence = ch, escaped = false;
    const next = function* () { sequence += (ch = yield); };
    const key = { sequence: null, name: undefined, ctrl: false, meta: false, shift: false };
    if (ch === '\x1b') {
      escaped = true;
      yield* next();
      if (ch === '\x1b') yield* next();
    }
    if (escaped && (ch === 'O' || ch === '[')) {
      let code = ch, held = 0;
      if (ch === 'O') {
        yield* next();
        if (isDigit(ch)) { held = ch - 1; yield* next(); }
        code += ch;
      } else {
        yield* next();
        if (ch === '[') { code += ch; yield* next(); }
        const start = sequence.length - 1;
        for (let i = 0; i < 3 && isDigit(ch); i++) yield* next();
        if (ch === ';') { yield* next(); if (isDigit(ch)) yield* next(); }
        const rest = sequence.slice(start), found = /^(?:(\d\d?)(?:;(\d))?([~^$])|(\d{3}~))$/.exec(rest), letter = found ? null : /^(?:(?:\d;)?(\d))?([A-Za-z])$/.exec(rest);
        if (found) { code += found[4] ?? found[1] + found[3]; held = (found[2] || 1) - 1; }
        else if (letter) { code += letter[2]; held = (letter[1] || 1) - 1; }
        else code += rest;
      }
      key.ctrl = !!(held & 4) || code in CONTROL;
      key.meta = !!(held & 10);
      key.shift = !!(held & 1) || code in SHIFT;
      key.code = code;
      key.name = NAMES[code] ?? SHIFT[code] ?? CONTROL[code] ?? 'undefined';
    } else if (ch in PLAIN) {
      key.name = PLAIN[ch];
      key.meta = escaped;
    } else if (!escaped && ch <= '\x1a') {
      key.name = String.fromCharCode(ch.charCodeAt(0) + 96);
      key.ctrl = true;
    } else if (/^[0-9A-Za-z]$/.test(ch)) {
      key.name = ch.toLowerCase();
      key.shift = /^[A-Z]$/.test(ch);
      key.meta = escaped;
    } else if (escaped) {
      key.name = ch.length ? undefined : 'escape';
      key.meta = true;
    }
    key.sequence = sequence;
    if (sequence.length && (key.name !== undefined || escaped)) stream.emit('keypress', escaped ? undefined : sequence, key);
    else if (sizeAt(sequence, 0) === sequence.length) stream.emit('keypress', sequence, key);
  }
}

// How long the character at a place is, and the one before it.
const sizeAt = (text, i) => (i < text.length && text.codePointAt(i) > 0xffff ? 2 : 1);
const sizeBefore = (text, i) => (i <= 0 ? 0 : (i > 1 && text.codePointAt(i - 2) > 0xffff) || text.codePointAt(i - 1) > 0xffff ? 2 : 1);

const known = new WeakSet();
function emitKeypressEvents(stream, reader = {}) {
  if (known.has(stream)) return;
  known.add(stream);
  const decoder = new StringDecoder('utf8'), { escapeCodeTimeout = 500 } = reader;
  const start = () => { const keys = keysOf(stream); keys.next(); return keys; };
  let keys = start(), timer;
  const read = (data) => {
    if (!stream.listenerCount('keypress')) { // nobody is there who wants to know
      stream.removeListener('data', read);
      stream.on('newListener', wanted);
      return;
    }
    const text = decoder.write(data);
    if (!text) return;
    clearTimeout(timer);
    reader._sawKeyPress = sizeAt(text, 0) === text.length;
    // What is pasted is not to be completed at each tab in it.
    reader.isCompletionEnabled = false;
    let length = 0;
    for (const character of text) {
      length += character.length;
      if (length === text.length) reader.isCompletionEnabled = true;
      try {
        keys.next(character);
        if (length === text.length && character === '\x1b') timer = setTimeout(() => keys.next(''), escapeCodeTimeout);
      } catch (error) {
        keys = start();
        throw error;
      }
    }
  };
  const wanted = (event) => { if (event === 'keypress') { stream.on('data', read); stream.removeListener('newListener', wanted); } };
  if (stream.listenerCount('keypress') > 0) stream.on('data', read); else stream.on('newListener', wanted);
}

// ---- The other way round
const to = (x, y) => (typeof y === 'number' ? `\x1b[${y + 1};${x + 1}H` : `\x1b[${x + 1}G`);
const by = (dx, dy) => `${dx < 0 ? `\x1b[${-dx}D` : dx > 0 ? `\x1b[${dx}C` : ''}${dy < 0 ? `\x1b[${-dy}A` : dy > 0 ? `\x1b[${dy}B` : ''}`;
const clear = (way) => (way < 0 ? '\x1b[1K' : way > 0 ? '\x1b[0K' : '\x1b[2K'), CLEAR_DOWN = '\x1b[0J';
const send = (stream, text, callback) => {
  if (stream !== null && stream !== undefined && text) return stream.write(text, callback);
  if (typeof callback === 'function') process.nextTick(callback, null);
  return true;
};
const callbackOf = (callback) => { if (callback !== undefined) check.function(callback, 'callback'); };

function cursorTo(stream, x, y, callback) {
  callbackOf(callback);
  if (typeof y === 'function') [y, callback] = [undefined, y];
  if (Number.isNaN(x)) throw check.invalidValue('x', x);
  if (Number.isNaN(y)) throw check.invalidValue('y', y);
  if (stream === null || stream === undefined || (typeof x !== 'number' && typeof y !== 'number')) return send(null, '', callback);
  if (typeof x !== 'number') throw check.make(TypeError, 'ERR_INVALID_CURSOR_POS', 'Cannot set cursor row without setting its column');
  return send(stream, to(x, y), callback);
}
function moveCursor(stream, dx, dy, callback) { callbackOf(callback); return send(stream, by(dx, dy), callback); }
function clearLine(stream, dir, callback) { callbackOf(callback); return send(stream, clear(dir), callback); }
function clearScreenDown(stream, callback) { callbackOf(callback); return send(stream, CLEAR_DOWN, callback); }

// For readline/promises: what is to be sent is collected until commit().
class Readline {
  #autoCommit = false; #stream; #todo = [];
  constructor(stream, options) {
    if (typeof stream?.write !== 'function' || stream.writable === false) throw check.invalidType('stream', 'Writable', stream);
    this.#stream = stream;
    if (options?.autoCommit !== undefined && options.autoCommit !== null) this.#autoCommit = check.boolean(options.autoCommit, 'options.autoCommit') ?? options.autoCommit;
  }
  #add(text) {
    if (this.#autoCommit) process.nextTick(() => this.#stream.write(text)); else this.#todo.push(text);
    return this;
  }
  cursorTo(x, y) {
    check.integer(x, 'x');
    if (y !== undefined && y !== null) check.integer(y, 'y');
    return this.#add(to(x, y));
  }
  moveCursor(dx, dy) {
    if (!dx && !dy) return this;
    check.integer(dx, 'dx');
    check.integer(dy, 'dy');
    return this.#add(by(dx, dy));
  }
  clearLine(dir) { check.integer(dir, 'dir', -1, 1); return this.#add(clear(dir)); }
  clearScreenDown() { return this.#add(CLEAR_DOWN); }
  commit() { return new Promise((resolve) => { this.#stream.write(this.#todo.join(''), resolve); this.#todo = []; }); }
  rollback() { this.#todo = []; return this; }
}

module.exports = { emitKeypressEvents, cursorTo, moveCursor, clearLine, clearScreenDown, Readline, sizeAt, sizeBefore };
