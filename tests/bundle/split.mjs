// One program for each package of tests/npm/programs.mjs: `split.mjs <programs.mjs> <directory>`.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const [, , from, to] = process.argv;
const lines = readFileSync(from, 'utf8').split('\n');
const start = lines.findIndex((l) => l.startsWith('const programs = {')) + 1, end = lines.indexOf('};', start);
const parts = new Map();
let part;
for (const line of lines.slice(start, end)) {
  const name = /^  async (?:'([^']+)'|([\w$]+))\(/.exec(line);
  if (name) parts.set(name[1] ?? name[2], part = []);
  if (!line.startsWith('  //')) part?.push(line);
}
mkdirSync(to, { recursive: true });
for (const [name, code] of parts) {
  writeFileSync(`${to}/${name.replaceAll('/', '_')}.mjs`, [...lines.slice(0, start), ...code, '};', `console.log(${JSON.stringify(name)}, '=', await programs[${JSON.stringify(name)}]());`, ''].join('\n'));
}
console.log([...parts.keys()].join('\n'));
