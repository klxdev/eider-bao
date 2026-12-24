// transpile.mjs <directory> <list>: compiles the files of a list for compare.mjs
import fs from 'node:fs';
const [out, list] = process.argv.slice(2);
fs.readFileSync(list, 'utf8').split('\n').forEach((f, n) => {
  const src = fs.readFileSync(f, 'utf8');
  try { fs.writeFileSync(`${out}/${n}.js`, new Bao.Transpiler({ loader: f.endsWith('x') ? 'tsx' : 'ts' }).transformSync(src)); }
  catch (e) { const m = String(e.message ?? e); const p = /:(\d+):(\d+)/.exec(m + (e.stack ?? '')); const lines = src.split('\n'); let at = 0; for (let i = 0; i < (p?.[1] ?? 1) - 1; i++) at += lines[i].length + 1; console.log(n, at, m.split('\n')[0]); }
});
