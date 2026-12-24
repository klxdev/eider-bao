// What `require`, `module` and `exports` do, as Node prints it.
const path = require('path');
console.log(require.main === module, module.id, path.basename(__filename), path.basename(__dirname), this === module.exports, typeof arguments[1], module.loaded);
console.log(require('./lib/value').n, require('./lib/value.js') === require('./lib/value'), require('./lib/data.json').list, require('./lib').index);
const a = require('./lib/a'); console.log(a.done, a.fromB, require('./lib/b').sawA);
console.log(require('dual').kind, require('dual/sub').sub, path.relative(__dirname, require.resolve('dual')), require.resolve('fs'), require('node:fs') === require('fs'));
try { require('./nothing'); } catch (error) { console.log(error.code, error.message.startsWith("Cannot find module './nothing'")); }
try { require('./lib/throws'); } catch (error) { console.log(error.message); } try { require('./lib/throws'); } catch (error) { console.log(error.message, globalThis.runs); }
console.log(require('esm').default, require('esm').named, require('esm').__esModule, Object.keys(require.cache).map((p) => path.relative(__dirname, p)).includes('lib/value.js'));
delete require.cache[require.resolve('./lib/value')]; console.log(require('./lib/value').n);
console.log(module.children.length > 3, module.paths[0].endsWith('commonjs/node_modules'), typeof require('module').createRequire, process.getBuiltinModule('node:nothing'), process.getBuiltinModule('fs') === require('fs'), require('./lib/shebang'));
import('dual').then((m) => { console.log('import', m.kind, m.default?.kind); return import('names'); }).then((m) => { console.log(Object.keys(m).sort().join(), m.default.a); });
