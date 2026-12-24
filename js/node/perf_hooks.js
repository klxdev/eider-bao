// node:perf_hooks
const { check: checks } = globalThis.__bao_internal;
const NONE = 2n ** 63n - 1n;
const secret = Symbol('histogram');

// How often each value came. Values keep three significant digits, as Node's do by default.
class Histogram {
  #data;
  constructor(token, data) {
    if (token !== secret) throw checks.make(TypeError, 'ERR_ILLEGAL_CONSTRUCTOR', 'Illegal constructor');
    this.#data = data ?? { counts: new Map(), count: 0, min: 0, max: 0, sum: 0, exceeds: 0 };
  }
  static data(histogram) { return histogram.#data; }
  get count() { return this.#data.count; }
  get min() { return this.#data.count ? this.#data.min : Number(NONE); }
  get max() { return this.#data.max; }
  get exceeds() { return this.#data.exceeds; }
  get mean() { return this.#data.count ? this.#data.sum / this.#data.count : NaN; }
  get stddev() {
    const { counts, count } = this.#data, mean = this.mean;
    if (!count) return NaN;
    let sum = 0;
    for (const [value, n] of counts) sum += n * (value - mean) ** 2;
    return Math.sqrt(sum / count);
  }
  percentile(part) {
    if (typeof part !== 'number') throw checks.invalidType('percentile', 'number', part);
    if (!(part > 0 && part <= 100)) throw checks.outOfRange('percentile', '> 0 && <= 100', part);
    const { counts, count, max } = this.#data, wanted = Math.max(1, Math.ceil((part / 100) * count));
    let seen = 0;
    for (const value of [...counts.keys()].sort((a, b) => a - b)) if ((seen += counts.get(value)) >= wanted) return Math.min(value, max);
    return 0;
  }
  // Halves what is left each time: 0, 50, 75, 87.5, ... until the largest value.
  get percentiles() {
    const all = new Map(), { count } = this.#data;
    if (!count) return new Map([[100, 0]]);
    all.set(0, this.min);
    for (let part = 50, value = this.min; value < this.percentile(100); part += (100 - part) / 2) all.set(part, value = this.percentile(part));
    return all.set(100, this.max);
  }
  get countBigInt() { return BigInt(this.count); }
  get minBigInt() { return this.#data.count ? BigInt(this.#data.min) : NONE; }
  get maxBigInt() { return BigInt(this.max); }
  get exceedsBigInt() { return BigInt(this.exceeds); }
  percentileBigInt(part) { return BigInt(this.percentile(part)); }
  get percentilesBigInt() { return new Map([...this.percentiles].map(([part, value]) => [part, BigInt(value)])); }
  reset() { const data = this.#data; data.counts.clear(); data.count = data.min = data.max = data.sum = data.exceeds = 0; }
  toJSON() { const { count, min, max, mean, exceeds, stddev } = this; return { count, min, max, mean, exceeds, stddev, percentiles: Object.fromEntries(this.percentiles) }; }
  [Symbol.for('nodejs.util.inspect.custom')](depth, options, inspect) {
    if (depth < 0) return `[${this.constructor.name}]`;
    const { min, max, mean, exceeds, stddev, count, percentiles } = this;
    return `Histogram ${inspect({ min, max, mean, exceeds, stddev, count, percentiles }, { ...options, depth: options.depth == null ? null : options.depth - 1 })}`;
  }
}
const dataOf = Histogram.data;
delete Histogram.data;

const put = (data, value) => {
  const step = 10 ** Math.max(0, Math.floor(Math.log10(value || 1)) - 3), key = Math.floor(value / step) * step;
  data.counts.set(key, (data.counts.get(key) ?? 0) + 1);
  data.min = data.count ? Math.min(data.min, value) : value;
  data.max = Math.max(data.max, value);
  data.count++;
  data.sum += value;
};

class RecordableHistogram extends Histogram {
  #last;
  record(value) {
    if (typeof value === 'bigint') value = Number(value);
    else if (typeof value !== 'number') throw checks.invalidType('val', 'number', value);
    if (!Number.isInteger(value)) throw checks.outOfRange('val', 'an integer', value);
    if (value < 0 || value > Number.MAX_SAFE_INTEGER) throw checks.outOfRange('val', `>= 0 && <= ${Number.MAX_SAFE_INTEGER}`, value);
    put(dataOf(this), value);
  }
  recordDelta() {
    const now = performance.now(), last = this.#last;
    this.#last = now;
    if (last !== undefined) put(dataOf(this), Math.max(1, Math.round((now - last) * 1e6)));
  }
  add(other) {
    if (!(other instanceof RecordableHistogram)) throw checks.invalidType('other', 'RecordableHistogram', other);
    const to = dataOf(this), from = dataOf(other);
    if (!from.count) return;
    for (const [value, n] of from.counts) to.counts.set(value, (to.counts.get(value) ?? 0) + n);
    to.min = to.count ? Math.min(to.min, from.min) : from.min;
    to.max = Math.max(to.max, from.max);
    to.count += from.count; to.sum += from.sum; to.exceeds += from.exceeds;
  }
}

class ELDHistogram extends Histogram {
  #resolution; #timer; #last;
  constructor(token, resolution) { super(token); this.#resolution = resolution; }
  enable() {
    if (this.#timer) return false;
    this.#last = performance.now();
    // As in Node a sample is the time from one tick to the next, the wait itself included.
    this.#timer = setInterval(() => {
      const now = performance.now();
      put(dataOf(this), Math.max(1, Math.round((now - this.#last) * 1e6)));
      this.#last = now;
    }, Math.min(this.#resolution, 2 ** 31 - 1)).unref();
    return true;
  }
  disable() {
    if (!this.#timer) return false;
    clearInterval(this.#timer);
    this.#timer = undefined;
    return true;
  }
  [Symbol.dispose]() { this.disable(); }
}

const whole = (value, name, most = Number.MAX_SAFE_INTEGER) => {
  if (typeof value !== 'number') throw checks.invalidType(name, 'number', value);
  if (!Number.isInteger(value)) throw checks.outOfRange(name, 'an integer', value);
  if (value < 1 || value > most) throw checks.outOfRange(name, `>= 1 && <= ${most}`, value);
};
const plain = (value) => { if (value === null || typeof value !== 'object') throw checks.invalidType('options', 'Object', value); return value; };

module.exports = {
  performance, Performance, PerformanceEntry, PerformanceMark, PerformanceMeasure, PerformanceObserver, PerformanceObserverEntryList, PerformanceResourceTiming,
  timerify: performance.timerify,
  eventLoopUtilization: performance.eventLoopUtilization,
  createHistogram(options = {}) {
    const { lowest = 1, highest = Number.MAX_SAFE_INTEGER, figures = 3 } = plain(options);
    if (typeof lowest !== 'bigint') whole(lowest, 'options.lowest');
    if (typeof highest !== 'bigint') { whole(highest, 'options.highest'); if (highest < 2 * Number(lowest)) throw checks.outOfRange('options.highest', `>= ${2 * Number(lowest)} && <= ${Number.MAX_SAFE_INTEGER}`, highest); }
    whole(figures, 'options.figures', 5);
    return new RecordableHistogram(secret);
  },
  monitorEventLoopDelay(options = {}) {
    const { resolution = 10 } = plain(options);
    whole(resolution, 'options.resolution');
    return new ELDHistogram(secret, resolution);
  },
  constants: {
    NODE_PERFORMANCE_GC_MAJOR: 4, NODE_PERFORMANCE_GC_MINOR: 1, NODE_PERFORMANCE_GC_INCREMENTAL: 8, NODE_PERFORMANCE_GC_WEAKCB: 16,
    NODE_PERFORMANCE_GC_FLAGS_NO: 0, NODE_PERFORMANCE_GC_FLAGS_CONSTRUCT_RETAINED: 2, NODE_PERFORMANCE_GC_FLAGS_FORCED: 4,
    NODE_PERFORMANCE_GC_FLAGS_SYNCHRONOUS_PHANTOM_PROCESSING: 8, NODE_PERFORMANCE_GC_FLAGS_ALL_AVAILABLE_GARBAGE: 16,
    NODE_PERFORMANCE_GC_FLAGS_ALL_EXTERNAL_MEMORY: 32, NODE_PERFORMANCE_GC_FLAGS_SCHEDULE_IDLE: 64,
  },
};
