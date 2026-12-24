// Bao.build, and what `bao build` says when it cannot.
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = await mkdtemp(join(tmpdir(), 'bundle-'));
try {
  const at = (name) => join(dir, name);
  await writeFile(at('a.tsx'), `import { b } from './b';\ndeclare const VERSION: string;\nexport const text: string = b + VERSION + '\u00e9\u{1f600}';\nif (process.env.NODE_ENV !== 'production') console.log('development');\nconsole.log(text, typeof window);\n`);
  await writeFile(at('b.ts'), `import data from './data.json';\nexport const b: string = data.name;\nexport const unused = 'NOT-USED';\n`);
  await writeFile(at('data.json'), '{ "name": "json " }');
  await writeFile(at('bad.ts'), `import { nothing } from './b';\nconsole.log(nothing);\n`);
  await writeFile(at('gone.ts'), `import './not-there';\n`);
  await writeFile(at('syntax.ts'), `const = 1;\n`);
  const result = await Bao.build({ entrypoints: [at('a.tsx')], target: 'bao', minify: true, define: { VERSION: '"1.2"' } });
  const code = await result.outputs[0].text();
  console.log(result.success, result.outputs.map((o) => [o.kind, o.type]), code.includes('NOT-USED'), code.includes('development'));
  console.log(Bao.spawnSync([process.execPath, '-e', code]).stdout.toString().trim());
  const files = await Bao.build({ entrypoints: [at('a.tsx'), at('b.ts')], outdir: at('out'), target: 'browser', format: 'esm', sourcemap: 'linked', define: { VERSION: '3' } });
  console.log(files.outputs.map((o) => o.kind), (await readdir(at('out'))).sort());
  await writeFile(at('app.ts'), `import { b } from './b';\nconsole.log(b, (await import('./page')).page);\n`);
  await writeFile(at('page.ts'), `import { b } from './b';\nexport const page: string = 'page of ' + b;\n`);
  const parts = await Bao.build({ entrypoints: [at('app.ts')], outdir: at('parts'), target: 'bao', splitting: true, sourcemap: 'external' });
  console.log(parts.outputs.map((o) => [o.kind, o.path.replace(dir, '').replace(/-\w{8}\./, '-HASH.')].join(' ')));
  console.log(Bao.spawnSync([process.execPath, at('parts/app.js')]).stdout.toString().trim());
  await Bao.build({ entrypoints: [at('app.ts')], splitting: true, format: 'cjs' }).catch((error) => console.log(error.message));
  for (const format of ['cjs', 'iife']) {
    await Bao.build({ entrypoints: [at('a.tsx')], outdir: at(format), target: 'node', format, define: { VERSION: '4' } });
    console.log(format, Bao.spawnSync([process.execPath, '-e', `const m = require(${JSON.stringify(at(`${format}/a.js`))}); console.log(Object.keys(m))`]).stdout.toString().trim().split('\n'));
  }
  for (const name of ['bad', 'gone', 'syntax', 'none']) {
    const { success, logs } = await Bao.build({ entrypoints: [at(`${name}.ts`)], throw: false });
    console.log(name, success, logs[0].message.replaceAll(dir, ''));
  }
  await Bao.build({ entrypoints: [at('gone.ts')] }).catch((error) => console.log(error.name, error.logs.length));
  await Bao.build({ entrypoints: [] }).catch((error) => console.log(error.message));
  await Bao.build({ entrypoints: ['x'], plugins: [] }).catch((error) => console.log(error.message));
} finally { await rm(dir, { recursive: true }); }
