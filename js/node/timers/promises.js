// node:timers/promises
const wait = (start, stop, value, { signal, ref = true } = {}) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason);
  const aborted = () => { stop(timer); reject(signal.reason); };
  const timer = start(() => { signal?.removeEventListener('abort', aborted); resolve(value); });
  if (!ref) timer.unref?.();
  signal?.addEventListener('abort', aborted, { once: true });
});
export const setTimeout = (delay, value, options) => wait((done) => globalThis.setTimeout(done, delay), clearTimeout, value, options);
export const setImmediate = (value, options) => wait((done) => globalThis.setImmediate(done), clearImmediate, value, options);
export async function* setInterval(delay, value, options) { while (true) yield await setTimeout(delay, value, options); }
export const scheduler = { wait: (delay, options) => setTimeout(delay, undefined, options), yield: () => setImmediate() };
export default { setTimeout, setImmediate, setInterval, scheduler };
