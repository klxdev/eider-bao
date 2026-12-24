// node tsc.mjs <file> [old]: compiles with TypeScript and its checker, and runs the result. Run it where
// `typescript` is installed; decorators.out and old/old.out were made this way.
import ts from 'typescript'; import { rmSync } from 'node:fs'; import { basename, dirname } from 'node:path';
const [file, old] = process.argv.slice(2);
rmSync('out', { recursive: true, force: true });
const p = ts.createProgram([file], { target: old ? ts.ScriptTarget.ES2021 : ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, allowImportingTsExtensions: true, rewriteRelativeImportExtensions: true, outDir: 'out', rootDir: dirname(file), experimentalDecorators: !!old, emitDecoratorMetadata: !!old, strict: true, skipLibCheck: true, types: [], lib: ['lib.esnext.d.ts', 'lib.dom.d.ts'] });
p.emit();
for (const d of ts.getPreEmitDiagnostics(p)) console.error(ts.flattenDiagnosticMessageText(d.messageText, ' ').slice(0, 160), d.file?.getLineAndCharacterOfPosition(d.start).line + 1);
await import(`./out/${basename(file, '.ts')}.js`);
