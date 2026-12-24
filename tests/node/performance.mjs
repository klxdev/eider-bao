// PerformanceObserver, timerify and histograms.
import { performance, PerformanceObserver, createHistogram, monitorEventLoopDelay, timerify, eventLoopUtilization } from 'node:perf_hooks';

const seen = [];
const observer = new PerformanceObserver((list, self) => { seen.push(list.getEntries().map(({ name, entryType }) => `${entryType} ${name}`), self === observer); });
observer.observe({ entryTypes: ['mark', 'measure', 'function'] });
performance.mark('start');
performance.mark('end');
performance.measure('between', 'start', 'end');
const add = timerify(function add(a, b) { return a + b; });
console.log(add(1, 2), add.name, add.length, seen);
await new Promise((resolve) => setTimeout(resolve, 20));
console.log(seen);
observer.disconnect();
performance.mark('unseen');
await new Promise((resolve) => setTimeout(resolve, 20));
console.log(seen.length);

const late = new PerformanceObserver((list) => console.log('buffered', list.getEntriesByName('start').length, list.getEntriesByType('mark').length));
late.observe({ type: 'mark', buffered: true });
await new Promise((resolve) => setTimeout(resolve, 20));
late.disconnect();
for (const wrong of [() => new PerformanceObserver(), () => late.observe({}), () => late.observe({ entryTypes: ['mark'], type: 'mark' })]) {
  try { wrong(); } catch (error) { console.log(error.name, error.code); }
}

const histogram = createHistogram();
console.log(histogram.count, histogram.min, histogram.max, histogram.mean, histogram.percentiles);
for (const value of [0, 1, 5, 100, 700n, 700]) histogram.record(value);
console.log(histogram.count, histogram.min, histogram.max, histogram.mean, histogram.stddev, histogram.exceeds);
console.log(histogram.percentile(50), histogram.percentile(99), histogram.percentileBigInt(50), histogram.percentiles);
for (const wrong of [-1, 1.5, 'a']) try { histogram.record(wrong); } catch (error) { console.log(error.code, error.message); }
const timed = createHistogram();
await timerify(async () => {}, { histogram: timed })();
console.log(timed.count);
const more = createHistogram();
more.record(9);
more.add(histogram);
console.log(more.count, more.max);
more.reset();
console.log(more.count);

const delay = monitorEventLoopDelay({ resolution: 5 });
console.log(delay.enable(), delay.enable(), eventLoopUtilization === performance.eventLoopUtilization);
await new Promise((resolve) => setTimeout(resolve, 150));
console.log(delay.disable(), delay.disable(), delay.count > 3, delay.min > 0 && delay.min <= delay.mean && delay.mean <= delay.max);
