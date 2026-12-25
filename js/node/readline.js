// node:readline: lines from a stream, and questions. A terminal does its own line editing.
const EventEmitter = require('events');
const { StringDecoder } = require('string_decoder');

class Interface extends EventEmitter {
  #text = ''; #decoder = new StringDecoder('utf8'); #question = null; #prompt; #last = ''; #listeners;
  constructor(input, output, completer, terminal) {
    super();
    const options = input?.input ? input : { input, output, completer, terminal };
    this.input = options.input;
    this.output = options.output;
    this.terminal = options.terminal ?? !!this.output?.isTTY;
    this.closed = false;
    this.line = '';
    this.history = [];
    this.#prompt = options.prompt ?? '> ';
    this.#listeners = {
      data: (chunk) => this.#feed(typeof chunk === 'string' ? chunk : this.#decoder.write(chunk)),
      end: () => {
        const rest = this.#text + this.#decoder.end();
        this.#text = '';
        if (rest) this.#give(rest);
        this.close();
      },
      error: (error) => this.emit('error', error),
    };
    for (const [name, listener] of Object.entries(this.#listeners)) this.input.on(name, listener);
    this.input.resume?.();
    options.signal?.addEventListener('abort', () => this.close(), { once: true });
  }
  #feed(text) {
    // A \r\n can come in two pieces.
    if (this.#last === '\r' && text[0] === '\n') text = text.slice(1);
    if (text) this.#last = text.at(-1);
    const lines = (this.#text + text).split(/\r\n|[\n\r\u2028\u2029]/);
    this.#text = lines.pop();
    for (const line of lines) { if (this.closed) return; this.#give(line); }
  }
  #give(line) {
    const question = this.#question;
    this.#question = null;
    if (question) question(line);
    else this.emit('line', line);
  }
  get [Symbol.toStringTag]() { return 'Interface'; }
  setPrompt(prompt) { this.#prompt = String(prompt); }
  getPrompt() { return this.#prompt; }
  prompt() { this.resume(); this.output?.write(this.#prompt); }
  question(query, options, callback) {
    if (typeof options === 'function') [options, callback] = [{}, options];
    if (this.closed) throw Object.assign(new Error('readline was closed'), { code: 'ERR_USE_AFTER_CLOSE' });
    this.output?.write(query);
    this.#question = callback;
    options?.signal?.addEventListener('abort', () => { if (this.#question === callback) this.#question = null; }, { once: true });
  }
  write(text) { if (typeof text === 'string') this.#feed(text); }
  pause() { this.input.pause?.(); this.emit('pause'); return this; }
  resume() { this.input.resume?.(); this.emit('resume'); return this; }
  close() {
    if (this.closed) return;
    this.closed = true;
    for (const [name, listener] of Object.entries(this.#listeners)) this.input.removeListener(name, listener);
    this.input.pause?.();
    this.emit('close');
  }
  getCursorPos() { return { rows: 0, cols: 0 }; }
  [Symbol.dispose]() { this.close(); }
  [Symbol.asyncIterator]() {
    const lines = [], waiting = [];
    let done = this.closed;
    this.on('line', (line) => { if (waiting.length) waiting.shift()({ value: line, done: false }); else lines.push(line); });
    this.on('close', () => { done = true; for (const give of waiting.splice(0)) give({ value: undefined, done: true }); });
    return {
      next: () => new Promise((resolve) => { if (lines.length) resolve({ value: lines.shift(), done: false }); else if (done) resolve({ value: undefined, done: true }); else waiting.push(resolve); }),
      return: async () => { this.close(); return { value: undefined, done: true }; },
      [Symbol.asyncIterator]() { return this; },
    };
  }
}
Object.defineProperty(Interface.prototype.question, require('util').promisify.custom, { value: { question(query, options) { return new Promise((resolve) => this.question(query, options ?? {}, resolve)); } }.question });
const write = (stream, text, callback) => { const more = stream?.write(text); if (callback) process.nextTick(callback); return more ?? true; };
module.exports = {
  Interface, createInterface: (...args) => new Interface(...args),
  clearLine: (stream, way, callback) => write(stream, way < 0 ? '\x1b[1K' : way > 0 ? '\x1b[0K' : '\x1b[2K', callback), clearScreenDown: (stream, callback) => write(stream, '\x1b[0J', callback),
  cursorTo(stream, x, y, callback) { if (typeof y === 'function') [y, callback] = [undefined, y]; return write(stream, y === undefined ? `\x1b[${x + 1}G` : `\x1b[${y + 1};${x + 1}H`, callback); },
  moveCursor: (stream, x, y, callback) => write(stream, `${x > 0 ? `\x1b[${x}C` : x < 0 ? `\x1b[${-x}D` : ''}${y > 0 ? `\x1b[${y}B` : y < 0 ? `\x1b[${-y}A` : ''}`, callback),
  emitKeypressEvents(stream) {
    if (stream.bao_keys) return;
    stream.bao_keys = true;
    const NAMES = { __proto__: null, '\r': 'return', '\n': 'enter', '\t': 'tab', '\x7f': 'backspace', '\b': 'backspace', '\x1b': 'escape', ' ': 'space', '\x1b[A': 'up', '\x1b[B': 'down', '\x1b[C': 'right', '\x1b[D': 'left', '\x1b[H': 'home', '\x1b[F': 'end', '\x1b[3~': 'delete' };
    stream.on('data', (chunk) => {
      for (const sequence of String(chunk).match(/\x1b\[[\d;]*[A-Za-z~]|[\s\S]/gu) ?? []) {
        const control = sequence.length === 1 && sequence < ' ' && !NAMES[sequence];
        stream.emit('keypress', sequence, { sequence, name: NAMES[sequence] ?? (control ? String.fromCharCode(sequence.charCodeAt(0) + 96) : sequence.toLowerCase()), ctrl: control, meta: false, shift: /^[A-Z]$/.test(sequence) });
      }
    });
  },
  get promises() { return require('readline/promises'); },
};
