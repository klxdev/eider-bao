// ES modules that import CommonJS ones: which names they get.
import names, { a, b, viaDefine, reexported } from 'names';
import * as babel from 'babel';
import value from './lib/value.js';
import { createRequire } from 'node:module';
import { join, default as path } from 'path';
console.log(a, b, viaDefine, reexported, names.a, Object.keys(babel).sort().join(), babel.default.default, babel.default.__esModule, value.n, join === path.join);
console.log(createRequire(import.meta.url)('./lib/value') === value, (await import('./lib/data.cjs')).default());
const m = await import('./lib/throws.js').catch((error) => error.message); console.log(m);
