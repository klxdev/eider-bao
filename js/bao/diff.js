// The differences of two lists, for node:assert and util.diff.
const { check } = globalThis.__bao_internal;
// The least that has to be put in and taken out (Myers): [1 | 0 | -1, line], from the first to the last.
const difference = (actual, expected, commas) => {
  const same = (a, b) => a === b || (commas && (`${a},` === b || a === `${b},`)), max = actual.length + expected.length, reach = new Int32Array(2 * max + 2), steps = [], out = [];
  let x, y;
  const search = () => {
    for (let level = 0; level <= max; level++) {
      steps.push(reach.slice(max - level, max + level + 2)); // only what this level looks at
      for (let k = -level; k <= level; k += 2) {
        x = k === -level || (k !== level && reach[max + k - 1] < reach[max + k + 1]) ? reach[max + k + 1] : reach[max + k - 1] + 1;
        y = x - k;
        while (x < actual.length && y < expected.length && same(actual[x], expected[y])) { x++; y++; }
        reach[max + k] = x;
        if (x >= actual.length && y >= expected.length) return level;
      }
    }
  };
  for (let level = search(); level >= 0; level--) {
    const old = (k) => steps[level][k + level] ?? 0, k = x - y, before = k === -level || (k !== level && old(k - 1) < old(k + 1)) ? k + 1 : k - 1, toX = level ? old(before) : 0, toY = level ? toX - before : 0;
    while (x > toX && y > toY) { x--; y--; out.push([0, commas && !actual[x].endsWith(',') ? expected[y] : actual[x]]); }
    if (level) out.push(x > toX ? [1, actual[--x]] : [-1, expected[--y]]);
  }
  return out.reverse();
};
const texts = (value, name) => {
  if (!Array.isArray(value)) return check.string(value, name);
  value.forEach((one, i) => check.string(one, `${name}[${i}]`));
  return value;
};
const diff = (actual, expected) => (actual === expected ? [] : difference(texts(actual, 'actual'), texts(expected, 'expected')));
module.exports = { difference, diff };
