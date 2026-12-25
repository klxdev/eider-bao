// util.debounce and util.throttle: a function that runs less often than it is called.
const { check } = globalThis.__bao_internal;
const { addAbortListener } = require('events');
const LONGEST = 2 ** 31 - 1;
const aborted = (message = 'The operation was aborted', cause) => Object.assign(new Error(message, cause === undefined ? undefined : { cause }), { name: 'AbortError', code: 'ABORT_ERR' });
const handled = (promise) => { promise.catch(() => {}); return promise; };

// What both have: `stop(error)` gives up what waits, `list()` is that, `timer()` the one that is set.
const members = (run, fn, { signal, stop, list, timer, refs, more }) => {
  let ended;
  const end = () => stop(ended ??= aborted(undefined, signal.reason));
  const methods = {
    cancel(reason) { stop(aborted(undefined, reason)); }, ...more,
    ref() { refs.on = true; timer()?.ref(); return run; }, unref() { refs.on = false; timer()?.unref(); return run; },
  };
  for (const [name, value] of Object.entries(methods)) Object.defineProperty(run, name, { value, writable: true, enumerable: true, configurable: true });
  Object.defineProperties(run, {
    pending: { get: () => list().at(-1)?.promise ?? null }, pendingCount: { get: () => list().length },
    length: { value: fn.length, configurable: true }, name: { value: fn.name, configurable: true },
  });
  if (signal !== undefined) addAbortListener(signal, end);
  return () => { if (signal?.aborted) end(); return ended; };
};
const start = (signal) => { check.signal(signal, 'options.signal'); if (signal?.aborted) throw aborted(undefined, signal.reason); };

// Runs `fn` when nobody has called for `wait` milliseconds, with the last arguments.
function debounce(fn, wait, options = {}) {
  check.function(fn, 'fn');
  check.integer(wait, 'wait', 0, LONGEST);
  check.object(options, 'options');
  const { leading = false, rejectOnCancel = false, signal } = options, refs = { on: true };
  check.boolean(leading, 'options.leading');
  check.boolean(rejectOnCancel, 'options.rejectOnCancel');
  start(signal);
  let calls = [], args, timer;
  const run = (args, calls) => {
    const error = over();
    if (error) { for (const call of calls) call.reject(error); return; }
    let result;
    try { result = Reflect.apply(fn, debounced, args); } catch (error) { for (const call of calls) call.reject(error); return; }
    for (const call of calls) call.resolve(result);
  };
  const give = () => { const now = calls, last = args; calls = []; args = undefined; if (now.length) run(last, now); };
  const refuse = (error) => { for (const call of calls.splice(0)) call.reject(error); };
  const stop = (error) => { if (timer === undefined) return; clearTimeout(timer); timer = args = undefined; refuse(error); };
  function debounced(...given) {
    let error = over();
    if (error) return Promise.reject(error);
    const now = leading && timer === undefined;
    if (timer === undefined) {
      timer = setTimeout(() => { timer = undefined; give(); }, wait);
      if (!refs.on) timer.unref();
    } else {
      if (calls.length) { handled(calls.at(-1).promise); if (rejectOnCancel) refuse(aborted('The debounced call was superseded')); }
      timer.refresh();
    }
    if ((error = over())) return Promise.reject(error);
    const call = Promise.withResolvers();
    if (now) run(given, [call]); else { calls.push(call); args = given; }
    return call.promise;
  }
  const over = members(debounced, fn, { signal, stop, list: () => calls, timer: () => timer, refs, more: { flush() { if (!calls.length) return; clearTimeout(timer); timer = undefined; give(); } } });
  return debounced;
}

// Runs `fn` at most `limit` times in `interval` milliseconds; the other calls wait, or are dropped.
function throttle(fn, limit, interval, options = {}) {
  check.function(fn, 'fn');
  check.integer(limit, 'limit', 1);
  check.integer(interval, 'interval', 0, LONGEST);
  check.object(options, 'options');
  const { concurrency = Infinity, maxPending = Infinity, overflow = 'queue', signal, strict = false } = options, refs = { on: true };
  if (concurrency !== Infinity) check.integer(concurrency, 'options.concurrency', 1);
  if (maxPending !== Infinity) check.integer(maxPending, 'options.maxPending', 0);
  check.oneOf(overflow, 'options.overflow', ['queue', 'drop']);
  check.signal(signal, 'options.signal');
  check.boolean(strict, 'options.strict');
  start(signal);
  // `times`: when the last ones ran. Without `strict` they count together, from the first of a window.
  let calls = [], times = [], running = 0, timer;
  const clock = () => Math.trunc(performance.now());
  const left = (now) => { const old = strict ? times.findIndex((at) => now - at < interval) : times.length && now - times[0] < interval ? 0 : -1; return old < 0 ? [] : times.slice(old); };
  const mayRun = (now) => (times = left(now)).length < limit;
  const stop = (error) => { clearTimeout(timer); timer = undefined; times = []; for (const call of calls.splice(0)) call.reject(error); };
  const run = (call, now) => {
    times.push(now);
    running++;
    let result;
    try { result = Promise.resolve(Reflect.apply(fn, throttled, call.args)); } catch (error) { result = Promise.reject(error); }
    call.resolve(result);
    const done = () => { running--; drain(); };
    result.then(done, done);
  };
  const drain = () => {
    if (over()) return;
    for (let now; calls.length && running < concurrency && mayRun(now = clock());) run(calls.shift(), now);
    if (timer !== undefined || !calls.length || running >= concurrency) return;
    timer = setTimeout(() => { timer = undefined; drain(); }, Math.max(0, times[0] + interval - clock()));
    if (!refs.on) timer.unref();
  };
  function throttled(...args) {
    const error = over();
    if (error) return Promise.reject(error);
    const now = clock(), can = !calls.length && running < concurrency && mayRun(now);
    if (!can && (overflow === 'drop' || calls.length >= maxPending)) return handled(Promise.reject(check.make(Error, 'ERR_THROTTLED', 'The call was dropped by the throttled function')));
    const call = { ...Promise.withResolvers(), args };
    if (can) run(call, now); else { calls.push(call); drain(); }
    return call.promise;
  }
  const over = members(throttled, fn, { signal, stop, list: () => calls, timer: () => timer, refs, more: { hasImmediateCapacity: () => !signal?.aborted && !calls.length && running < concurrency && left(clock()).length < limit } });
  Object.defineProperty(throttled, 'activeCount', { get: () => running });
  return throttled;
}
module.exports = { debounce, throttle };
