// Bao.build: `bao build` for programs. It runs in a process of its own, so it does not hold up this one.
const { mkdtemp, rm } = require('fs/promises');
const { join, resolve } = require('path');
const list = (value) => (Array.isArray(value) ? value : value === undefined ? [] : [value]).map(String);

module.exports = async (options) => {
  const { entrypoints, outdir, target = 'browser', format, minify, sourcemap = 'none', external, define = {}, splitting, throw: throws = true, root, ...unknown } = options ?? {};
  if (!list(entrypoints).length) throw new TypeError('Bao.build: entrypoints must have at least one file');
  for (const name in unknown) throw new TypeError(`Bao.build: there is no option ${name}`);
  // Without a directory the files are only in memory.
  const to = outdir === undefined ? await mkdtemp(join(require('os').tmpdir(), 'bao-build-')) : resolve(String(outdir));
  try {
    const args = ['build', '--json', ...list(entrypoints).map((file) => resolve(root ?? '', file)), '--outdir', to, '--target', String(target)];
    if (format) args.push('--format', String(format));
    if (minify === true) args.push('--minify');
    else if (minify) for (const part of ['whitespace', 'syntax', 'identifiers']) if (minify[part]) args.push(`--minify-${part}`);
    if (sourcemap && sourcemap !== 'none') args.push(`--sourcemap=${sourcemap === true ? 'linked' : sourcemap}`);
    if (splitting) args.push('--splitting');
    for (const name of list(external)) args.push('--external', name);
    for (const name in define) args.push('--define', `${name}=${define[name]}`);
    const child = Bao.spawn([process.execPath, ...args], { cwd: root, stderr: 'pipe', env: { ...process.env, BAO_AS_BAO: '1' } });
    const [out, error] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    let answer;
    try { answer = JSON.parse(out); } catch { throw new Error(error.replace(/^error: /, '').trim() || 'Bao.build: the build stopped'); }
    const logs = answer.logs.map((message) => ({ level: answer.success ? 'warning' : 'error', message }));
    if (!answer.success && throws) throw Object.assign(new AggregateError(logs.map((l) => new Error(l.message)), `Bundle failed: ${logs[0].message}`), { logs });
    const outputs = [];
    for (let i = 0; i < answer.outputs.length; i += 3) {
      for (const [path, kind] of [[answer.outputs[i], answer.outputs[i + 2]], [answer.outputs[i + 1], 'sourcemap']]) {
        if (!path) continue;
        const type = kind === 'sourcemap' ? 'application/json;charset=utf-8' : 'text/javascript;charset=utf-8', file = Bao.file(path, { type });
        outputs.push(Object.assign(outdir === undefined ? new Blob([await file.bytes()], { type }) : file, { path, kind }));
      }
    }
    return { success: answer.success, outputs, logs };
  } finally {
    if (outdir === undefined) await rm(to, { recursive: true, force: true });
  }
};
