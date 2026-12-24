// Copies keep the mode of a file: a private one stays private, a program stays one that can be run.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'modes-')), p = (n) => path.join(d, n), mode = (n) => (fs.statSync(p(n)).mode & 0o7777).toString(8);
fs.writeFileSync(p('a'), 'x', { mode: 0o600 }); fs.writeFileSync(p('run'), 'x'); fs.chmodSync(p('run'), 0o755); fs.mkdirSync(p('dir')); fs.chmodSync(p('dir'), 0o700); fs.copyFileSync(p('a'), p('dir/in'));
fs.writeFileSync(p('old'), 'y'); fs.chmodSync(p('old'), 0o644);
fs.copyFileSync(p('a'), p('b')); fs.cpSync(p('a'), p('c')); fs.copyFileSync(p('run'), p('run2')); fs.cpSync(p('dir'), p('dir2'), { recursive: true }); fs.copyFileSync(p('a'), p('old'));
await fs.promises.copyFile(p('a'), p('e')); await fs.promises.cp(p('a'), p('f'));
console.log(['b', 'c', 'run2', 'dir2', 'dir2/in', 'old', 'e', 'f'].map((n) => `${n}=${mode(n)}`).join(' '));
fs.cpSync(p("dir"), p("some"), { recursive: true, filter: (from) => !from.endsWith("in") }); console.log(fs.readdirSync(p("some")));
for (const run of [() => fs.cpSync(p("dir"), p("x")), () => fs.cpSync(p("dir"), p("dir/deep"), { recursive: true }), () => fs.cpSync(p("a"), p("b"), { force: false, errorOnExist: true }), () => fs.copyFileSync(p("a"), p("b"), 1), () => fs.chmodSync(p("a"), "9"), () => fs.accessSync(1)]) try { run(); console.log("no error"); } catch (e) { console.log(e.code); }
fs.rmSync(d, { recursive: true });
