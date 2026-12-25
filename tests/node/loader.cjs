// What tools do to node:module: their own loaders, resolvers and compilers.
const Module = require('module'), fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'loader-')));
const write = (name, text) => { const file = path.join(dir, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
const plain = (text) => String(text).replaceAll(dir, '<dir>').split('\n')[0].replace(/': .*/, "'");
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

// Like pirates (Babel's register, ts-node): `_compile` of one module gets the text first.
const usual = Module._extensions['.js'];
Module._extensions['.js'] = (module, file) => {
  const compile = module._compile;
  module._compile = function (code, name) { module._compile = compile; module._compile(code.replace('COLOUR', '"green"'), name); };
  usual(module, file);
};
console.log(require(write('hooked.js', 'module.exports = COLOUR;')));
console.log(require(write('esm.js', 'export const colour = COLOUR; export default 1;')).colour === undefined ? 'no' : 'compiled as it is');
Module._extensions['.js'] = usual;

// A kind of file of its own.
require.extensions['.txt'] = (module, file) => { module.exports = fs.readFileSync(file, 'utf8').trim(); };
write('note.txt', 'a note\n');
console.log(require(path.join(dir, 'note')), require(path.join(dir, 'note.txt')));
delete require.extensions['.txt'];

// Like module-alias and require-in-the-middle.
const { _resolveFilename, _load } = Module;
Module._resolveFilename = function (request, ...rest) { return _resolveFilename.call(this, request.replace(/^@own\//, `${dir}/`), ...rest); };
Module._load = function (request, ...rest) { const out = _load.call(this, request, ...rest); return request === 'os' ? { ...out, watched: true } : out; };
console.log(require('@own/hooked'), require('os').watched);
Object.assign(Module, { _resolveFilename, _load });

// Paths of the program's own, first and last.
write('extra/thing/index.js', 'module.exports = "extra";');
write('extra/pack/package.json', '{"exports":{".":"./a.js"}}');
write('extra/pack/a.js', 'module.exports = "pack";');
module.paths.unshift(path.join(dir, 'extra'));
console.log(require('thing'));
module.paths.shift();
process.env.NODE_PATH = path.join(dir, 'extra');
Module._initPaths();
console.log(require('thing'), Module.globalPaths[0] === process.env.NODE_PATH);

// Errors.
for (const run of [() => require('./nowhere'), () => require(''), () => require(7), () => require.resolve('x', { paths: 'x' }), () => Module.createRequire('./x')]) {
  try { run(); } catch (error) { console.log(error.name, error.code, plain(error.message), error.requireStack?.map((file) => path.basename(file))); }
}
console.log(require.resolve.paths('fs'), require.resolve.paths('./x').length, require.resolve('fs'), module.parent, require.main === module);

// Changes to a module of Node's reach those who import its names.
const keep = os.EOL;
import('os').then(({ default: same }) => {
  const from = write('names.mjs', 'import { hostname } from "node:os"; export const name = () => hostname();');
  return import(from).then((names) => {
    const { hostname } = same;
    same.hostname = () => 'changed';
    console.log(names.name() === 'changed');
    Module.syncBuiltinESMExports();
    console.log(names.name());
    same.hostname = hostname;
    Module.syncBuiltinESMExports();
    console.log(names.name() === hostname(), keep === same.EOL);
  });
});
