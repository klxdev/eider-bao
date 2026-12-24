// Whether a source map is right: `map.mjs <file.js>`. A name in the output must come from the same
// name in the source; those that the bundler makes or renames are few.
import { readFileSync } from 'node:fs';
const file = process.argv[2], map = JSON.parse(readFileSync(`${file}.map`, 'utf8')), out = readFileSync(file, 'utf8').split('\n');
const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', sources = map.sourcesContent.map((s) => s.split('\n'));
let source = 0, line = 0, column = 0, same = 0, other = 0, outside = 0;
const word = (text, at) => /^[\w$]+/.exec(text.slice(at))?.[0];
map.mappings.split(';').forEach((segments, row) => {
  let at = 0;
  for (const segment of segments ? segments.split(',') : []) {
    const numbers = [];
    let value = 0, shift = 0;
    for (const c of segment) {
      const d = digits.indexOf(c);
      value += (d & 31) << shift;
      if (d & 32) shift += 5; else { numbers.push(value & 1 ? -(value >> 1) : value >> 1); value = shift = 0; }
    }
    at += numbers[0]; source += numbers[1]; line += numbers[2]; column += numbers[3];
    const from = sources[source]?.[line], here = word(out[row] ?? '', at);
    if (from === undefined || column > from.length) outside++;
    else if (here) if (here === word(from, column)) same++; else other++;
  }
});
console.log(outside === 0 && same > 100 && other / same < 0.1 ? 'ok' : 'wrong', { files: map.sources.length, same, other, outside });
