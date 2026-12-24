import tool = require('./common/tool.ts');
import again from './common/tool.ts';
import mixed = require('./common/mixed.ts');
import fromMixed from './common/mixed.ts';
export import path = require('node:path');
console.log(tool({ name: 'x' }), tool === again, tool.version, mixed, fromMixed === mixed, path.basename('/a/b'));
