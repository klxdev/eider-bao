// Which lines and functions ran, for `bao test --coverage`. TypeScript keeps its lines when its
// types are taken out, so the engine's places in the JavaScript are places in the source.
const fs = require('fs');
const path = require('path');

const TEST = /[._](?:test|spec)\.[cm]?[jt]sx?$/;
// Lines with nothing to run: blank, comments, and only closing brackets.
const linesOf = (text) => {
  const out = [];
  let comment = false, at = 0;
  for (const line of text.split('\n')) {
    let code = line.trim();
    if (comment) { const end = code.indexOf('*/'); comment = end < 0; code = comment ? '' : code.slice(end + 2).trim(); }
    if (code.startsWith('/*')) { const end = code.indexOf('*/', 2); comment = end < 0; code = comment ? '' : code.slice(end + 2).trim(); }
    if (code.startsWith('//') || /^(?:[\s{}()[\];,]|\b(?:else|try|finally)\b)*$/.test(code)) code = '';
    out.push({ at: at + (line.length - line.trimStart().length), code });
    at += line.length + 1;
  }
  return out;
};
exports.measure = (raw, cwd) => {
  const out = [];
  for (let i = 0; i < raw.length; i += 3) {
    const [file, whole, numbers] = raw.slice(i, i + 3), start = /^\(function \(exports, require, module.*?\{/.exec(whole)?.[0].length ?? 0, text = ' '.repeat(start) + whole.slice(start);
    if (!file.startsWith(`${cwd}/`) || file.includes('/node_modules/') || TEST.test(file)) continue;
    const blocks = [], functions = [];
    let n = 1;
    for (let k = 0; k < numbers[0]; k++, n += 3) blocks.push([numbers[n], numbers[n + 1], numbers[n + 2]]);
    for (; n < numbers.length; n += 3) functions.push([numbers[n], numbers[n + 1], numbers[n + 2]]);
    // The smallest range around a place says how often it ran.
    const ranges = [...blocks, ...functions.filter(([, , ran]) => !ran)].filter(([start, end]) => end >= start).sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]));
    const counts = new Float64Array(text.length + 1);
    counts.fill(1);
    for (const [start, end, count] of ranges) counts.fill(count, Math.max(0, start), Math.min(text.length, end + 1));
    const starts = [], lines = {};
    linesOf(text).forEach(({ at, code }, index) => { starts.push(at); if (code) lines[index + 1] = counts[at]; });
    if (start) Reflect.deleteProperty(lines, text.split('\n').length); // the end of the function around it
    const lineAt = (place) => { let low = 0, high = starts.length - 1; while (low < high) { const middle = (low + high + 1) >> 1; if (starts[middle] <= place) low = middle; else high = middle - 1; } return low + 1; };
    out.push({ file, lines, functions: functions.filter(([from]) => !start || from > 1).map(([start, end, ran]) => [lineAt(start), start, ran]) });
  }
  return out;
};
exports.report = (parts, cwd, reporters, print) => {
  const files = new Map();
  for (const { file, lines, functions } of parts) {
    const all = files.get(file) ?? { lines: new Map(), functions: new Map() };
    files.set(file, all);
    for (const [line, count] of Object.entries(lines)) all.lines.set(Number(line), (all.lines.get(Number(line)) ?? 0) + count);
    for (const [line, start, ran] of functions) all.functions.set(start, { line, ran: (all.functions.get(start)?.ran ?? 0) + ran });
  }
  const rows = [...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([file, { lines, functions }]) => {
    const missed = [...lines].filter(([, count]) => !count).map(([line]) => line).sort((a, b) => a - b), spans = [];
    for (const line of missed) { const last = spans.at(-1); if (last && [...lines.keys()].every((other) => other <= last[1] || other >= line)) last[1] = line; else spans.push([line, line]); }
    return { name: path.relative(cwd, file), lines, functions, lineCount: [lines.size - missed.length, lines.size], functionCount: [[...functions.values()].filter(({ ran }) => ran).length, functions.size], missed: spans.map(([a, b]) => (a === b ? a : `${a}-${b}`)).join(',') };
  });
  const percent = ([some, all]) => (all ? (some / all) * 100 : 100).toFixed(2), total = (key) => rows.reduce(([a, b], row) => [a + row[key][0], b + row[key][1]], [0, 0]);
  for (const kind of reporters) {
    if (kind === 'text') {
      const width = Math.max(9, ...rows.map(({ name }) => name.length)), row = (name, a, b, c) => print(`${name.padEnd(width)} | ${a.padStart(7)} | ${b.padStart(7)} | ${c}`), rule = `${'-'.repeat(width)}-|---------|---------|----------------`;
      print(`\n${rule}`);
      row('File', '% Funcs', '% Lines', 'Lines not run');
      print(rule);
      row('All files', percent(total('functionCount')), percent(total('lineCount')), '');
      for (const one of rows) row(one.name, percent(one.functionCount), percent(one.lineCount), one.missed);
      print(rule);
    } else if (kind === 'lcov') {
      let out = '';
      for (const one of rows) {
        out += `TN:\nSF:${one.name}\n`;
        for (const [start, { line, ran }] of one.functions) out += `FN:${line},f${start}\nFNDA:${ran},f${start}\n`;
        out += `FNF:${one.functionCount[1]}\nFNH:${one.functionCount[0]}\n`;
        for (const [line, count] of [...one.lines].sort(([a], [b]) => a - b)) out += `DA:${line},${count}\n`;
        out += `LF:${one.lineCount[1]}\nLH:${one.lineCount[0]}\nend_of_record\n`;
      }
      fs.mkdirSync('coverage', { recursive: true });
      fs.writeFileSync('coverage/lcov.info', out);
    } else print(`error: there is no coverage reporter ${kind}`);
  }
};
