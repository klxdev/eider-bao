import path = require('node:path');
import type fs = require('node:fs');
import unused = require('no-such-module');
interface Options { name: string }
function tool(o: Options): string { return path.join('tools', o.name); }
namespace tool { export const version = 3; }
export = tool;
