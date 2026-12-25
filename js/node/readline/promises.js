// node:readline/promises
const readline = require('readline'), { addAbortListener } = require('events');
const { Readline } = require('bao:keys');
const { check, inspect } = globalThis.__bao_internal;
const { own, promised, ask, cancel, complete, aborted } = readline.inner;
class Interface extends readline.Interface {
  get [promised]() { return true; }
  question(query, options = {}) {
    return new Promise((resolve, reject) => {
      const signal = options?.signal;
      let forget;
      if (signal) {
        check.signal(signal, 'options.signal');
        if (signal.aborted) return reject(aborted(undefined, signal.reason));
        const onAbort = () => { this[cancel](); reject(aborted(undefined, signal.reason)); };
        forget = addAbortListener(signal, onAbort);
      }
      this[own].reject = reject;
      this[ask](query, (answer) => { forget?.[Symbol.dispose](); resolve(answer); });
    });
  }
  async _tabComplete(again) {
    this.pause();
    let found;
    try { found = await this.completer(this.line.slice(0, this.cursor)); } catch (error) {
      this._writeToOutput(`Tab completion error: ${inspect(error)}`);
      return;
    } finally { this.resume(); }
    this[complete](again, found);
  }
}
function createInterface(input, output, completer, terminal) { return new Interface(input, output, completer, terminal); }
module.exports = { Interface, Readline, createInterface };
