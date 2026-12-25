// node:timers/promises
const { check } = globalThis.__bao_internal;
const aborted = (signal) => Object.assign(new Error('The operation was aborted', { cause: signal?.reason }), { name: 'AbortError', code: 'ABORT_ERR' });
const checked = (delay, options) => {
  if (delay !== undefined) check.number(delay, 'delay');
  const { signal, ref = true } = check.object(options, 'options');
  check.signal(signal, 'options.signal');
  check.boolean(ref, 'options.ref');
  if (signal?.aborted) throw aborted(signal);
  return { signal, ref };
};
const wait = (start, stop, delay, value, options = {}) => new Promise((resolve, reject) => {
  const { signal, ref } = checked(delay, options);
  const give = () => { stop(timer); reject(aborted(signal)); };
  const timer = start(() => { signal?.removeEventListener('abort', give); resolve(value); }, delay);
  if (!ref) timer.unref();
  signal?.addEventListener('abort', give, { once: true });
});
const setTimeout = (delay, value, options) => wait(globalThis.setTimeout, clearTimeout, delay, value, options);
const setImmediate = (value, options) => wait(globalThis.setImmediate, clearImmediate, undefined, value, options);
// Counts what comes while the program is busy with the one before.
async function* setInterval(delay, value, options = {}) {
  const { signal, ref } = checked(delay, options);
  let due = 0, wake;
  const timer = globalThis.setInterval(() => { due++; wake?.(); }, delay), stop = () => { clearInterval(timer); wake?.(); };
  if (!ref) timer.unref();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    while (!signal?.aborted) {
      if (!due) await new Promise((resolve) => { wake = resolve; });
      for (; due > 0 && !signal?.aborted; due--) yield value;
    }
    throw aborted(signal);
  } finally {
    clearInterval(timer);
    signal?.removeEventListener('abort', stop);
  }
}
const token = {};
class Scheduler {
  #ours = false;
  constructor(given) { if (given !== token) throw check.make(TypeError, 'ERR_ILLEGAL_CONSTRUCTOR', 'Illegal constructor'); this.#ours = true; }
  static #check(one) { if (one === null || typeof one !== 'object' || !(#ours in one)) throw check.make(TypeError, 'ERR_INVALID_THIS', 'Value of "this" must be of type Scheduler'); }
  yield() { Scheduler.#check(this); return setImmediate(); }
  wait(delay, options) { Scheduler.#check(this); return setTimeout(delay, undefined, options); }
}
module.exports = { setTimeout, setImmediate, setInterval, scheduler: new Scheduler(token) };
