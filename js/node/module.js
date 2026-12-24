// node:module
const { requireFrom, requireCache, requireBuiltin, Module } = globalThis.__bao_internal;
const { fileURLToPath } = require('url');
const names = ['assert', 'assert/strict', 'async_hooks', 'buffer', 'crypto', 'events', 'fs', 'fs/promises', 'module', 'os', 'path', 'path/posix', 'perf_hooks', 'process', 'querystring', 'stream',
  'stream/promises', 'string_decoder', 'timers', 'timers/promises', 'tty', 'url', 'util', 'util/types'];
module.exports = Object.assign(Module, {
  Module, builtinModules: names, isBuiltin: (name) => names.includes(name.replace(/^node:/, '')),
  createRequire(from) {
    const file = from instanceof URL || String(from).startsWith('file:') ? fileURLToPath(from) : String(from);
    if (!file.startsWith('/')) throw Object.assign(new TypeError(`The argument 'filename' must be a file URL object, file URL string, or absolute path string. Received '${file}'`), { code: 'ERR_INVALID_ARG_VALUE' });
    return requireFrom(file.endsWith('/') ? `${file}_` : file);
  },
  _cache: requireCache, _load: (name, parent) => requireFrom(parent?.filename ?? '/_', parent)(name),
  _resolveFilename: (name, parent) => requireFrom(parent?.filename ?? '/_').resolve(name),
  _nodeModulePaths: (path) => new Module(`${path}/_`).paths, _extensions: {},
});
