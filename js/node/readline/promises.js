// node:readline/promises
const readline = require('readline');
class Interface extends readline.Interface {
  question(query, options) {
    return new Promise((resolve, reject) => {
      const signal = options?.signal, stop = () => reject(Object.assign(new Error('The operation was aborted', { cause: signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' }));
      if (signal?.aborted) return stop();
      signal?.addEventListener('abort', stop, { once: true });
      super.question(query, options ?? {}, (answer) => { signal?.removeEventListener('abort', stop); resolve(answer); });
    });
  }
}
module.exports = { Interface, createInterface: (...args) => new Interface(...args) };
