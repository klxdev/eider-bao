// node:module
const { requireFrom, requireCache, requireBuiltin, Module } = globalThis.__bao_internal;
const { fileURLToPath } = require('url');
const names = ['assert', 'assert/strict', 'async_hooks', 'buffer', 'child_process', 'cluster', 'constants', 'crypto', 'diagnostics_channel', 'dns', 'dns/promises', 'events', 'fs', 'fs/promises', 'http',
  'http2', 'https', 'module', 'net', 'os', 'path', 'path/posix', 'path/win32', 'perf_hooks', 'process', 'querystring', 'readline', 'readline/promises', 'repl', 'stream', 'stream/consumers', 'stream/promises', 'stream/web', 'string_decoder', 'sys', 'timers',
  'timers/promises', 'tls', 'tty', 'url', 'util', 'util/types', 'v8', 'vm', 'worker_threads', 'zlib'];
module.exports = Object.assign(Module, {
  Module, globalPaths: [], builtinModules: names, isBuiltin: (name) => names.includes(name.replace(/^node:/, '')),
  createRequire(from) {
    const file = from instanceof URL || String(from).startsWith('file:') ? fileURLToPath(from) : String(from);
    if (!file.startsWith('/')) throw Object.assign(new TypeError(`The argument 'filename' must be a file URL object, file URL string, or absolute path string. Received '${file}'`), { code: 'ERR_INVALID_ARG_VALUE' });
    return requireFrom(file.endsWith('/') ? `${file}_` : file);
  },
  _cache: requireCache, _load: (name, parent) => requireFrom(parent?.filename ?? '/_', parent)(name),
  _resolveFilename: (name, parent) => requireFrom(parent?.filename ?? '/_').resolve(name),
  _nodeModulePaths: (path) => new Module(`${path}/_`).paths, _extensions: {},
});
