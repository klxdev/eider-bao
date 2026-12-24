// Compares core/typescript.ei with the TypeScript compiler over a directory of real code.
//   node compare.mjs <transpile program> <directory>...
// The program is `bao transpile.mjs`, as a script: it gets a directory for its output and a list.
// Run it where `typescript` (5.x) and `esbuild` are installed. Both results go through
// esbuild, so that only differences in the program count, not in its layout. Not part of
// CI: the corpora are large (TypeScript's own test cases, Hono, Zod, Vue, tldraw).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(join(process.cwd(), 'x.js'));
const ts = require('typescript'), esbuild = require('esbuild');

const [tool, ...roots] = process.argv.slice(2);
const files = [];
const walk = (p) => {
  if (statSync(p).isDirectory()) { for (const n of readdirSync(p)) if (n !== 'node_modules' && n !== '.git') walk(join(p, n)); }
  else if (/\.tsx?$/.test(p) && !/\.d\.ts$/.test(p)) files.push(p);
};
roots.forEach(walk);
const out = mkdtempSync(join(tmpdir(), 'compare-'));
writeFileSync(join(out, 'list'), files.join('\n'));
const started = performance.now();
const refused = new Map(execFileSync(tool, [out, join(out, 'list')], { maxBuffer: 1 << 28 }).toString().trim().split('\n').filter(Boolean)
  .map((l) => { const [, n, at, msg] = /^(\d+) (\d+) (.*)$/.exec(l); return [+n, { at: +at, msg }]; }));
const ms = performance.now() - started;

const normal = async (code) => (await esbuild.transform(code, { minifyWhitespace: true, minifySyntax: true, legalComments: 'none', loader: 'js', logLevel: 'silent' })).code
  .replace(/import\{[^}]*\bas _jsx[^}]*\}from"[^"]*";?/g, '').replace(/export\{\};?\n?$/, '').trim();
const count = { same: 0, different: 0, refused: 0, invalid: 0, unsupported: 0, rewritten: 0 };
const show = [];
let bytes = 0;
for (let n = 0; n < files.length; n++) {
  const src = readFileSync(files[n], 'utf8');
  bytes += src.length;
  const tsx = files[n].endsWith('x');
  let want;
  try {
    const r = ts.transpileModule(src, { fileName: tsx ? 'a.tsx' : 'a.ts', reportDiagnostics: true, compilerOptions: {
      target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX, useDefineForClassFields: true, removeComments: true } });
    if (r.diagnostics.length) { count.invalid++; continue; }
    want = await normal(r.outputText);
  } catch { count.invalid++; continue; }
  if (refused.has(n)) {
    const { at, msg } = refused.get(n);
    if (/not supported/.test(msg)) { count.unsupported++; continue; }
    count.refused++;
    show.push(`REFUSED ${files[n]}:${src.slice(0, at).split('\n').length}: ${msg}`);
    continue;
  }
  const js = readFileSync(join(out, `${n}.js`), 'utf8');
  if (js.split('\n').length < src.split('\n').length) { count.different++; show.push(`LINES ${files[n]}`); continue; }
  let got;
  try { got = await normal(js.replace(/\$(jsxs?|Fragment)\b/g, '_$1')); } catch (e) { count.different++; show.push(`BROKEN ${files[n]}: ${e.errors?.[0]?.text} line ${e.errors?.[0]?.location?.line}`); continue; }
  if (got === want) { count.same++; continue; }
  // These come out in another form on purpose; run.sh tests what they do.
  if (/\b(enum|namespace|module|using|accessor)\b|@\w|@\(|export =|= require\(/.test(src) || /\bimport\s+\w+\s*=/.test(src) || /constructor\s*\([^)]*\b(public|private|protected|readonly|override)\b/.test(src)) { count.rewritten++; continue; }
  count.different++;
  let i = 0; while (got[i] === want[i]) i++;
  show.push(`DIFF ${files[n]}\n   got  ${got.slice(Math.max(0, i - 40), i + 60).replace(/\n/g, '⏎')}\n   want ${want.slice(Math.max(0, i - 40), i + 60).replace(/\n/g, '⏎')}`);
}
rmSync(out, { recursive: true });
writeFileSync(join(process.cwd(), 'compare.log'), show.join('\n'));
console.log(`${files.length} files, ${(bytes / 1e6).toFixed(1)} MB in ${ms.toFixed(0)} ms`, JSON.stringify(count));
