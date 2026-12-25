// node:module
const { requireFrom, followers, Module, check } = globalThis.__bao_internal;
const { fileURLToPath, pathToFileURL } = require('url');
const path = require('path');
const names = ['assert', 'assert/strict', 'async_hooks', 'buffer', 'child_process', 'cluster', 'constants', 'crypto', 'diagnostics_channel', 'dns', 'dns/promises', 'events', 'fs', 'fs/promises', 'http',
  'http2', 'https', 'module', 'net', 'os', 'path', 'path/posix', 'path/win32', 'perf_hooks', 'process', 'querystring', 'readline', 'readline/promises', 'repl', 'stream', 'stream/consumers', 'stream/promises', 'stream/web', 'string_decoder', 'sys', 'timers',
  'timers/promises', 'tls', 'tty', 'url', 'util', 'util/types', 'v8', 'vm', 'worker_threads', 'zlib'];

// A source map (version 3), to look places up in.
const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const numbersOf = (text) => {
  const out = [];
  let value = 0, shift = 0;
  for (const digit of text) {
    const n = DIGITS.indexOf(digit);
    value += (n & 31) * 2 ** shift;
    shift += 5;
    if (n & 32) continue;
    out.push(value % 2 ? -((value - 1) / 2) : value / 2);
    value = shift = 0;
  }
  return out;
};
class SourceMap {
  #payload; #lineLengths; #entries = [];
  constructor(payload, { lineLengths } = {}) {
    check.object(payload, 'payload');
    this.#payload = structuredClone(payload);
    if (Array.isArray(lineLengths) && lineLengths.length) this.#lineLengths = [...lineLengths];
    for (const { map, offset } of this.#payload.sections ?? [{ map: this.#payload, offset: { line: 0, column: 0 } }]) this.#read(map, offset.line, offset.column);
    this.#entries.sort((a, b) => a.generatedLine - b.generatedLine || a.generatedColumn - b.generatedColumn);
  }
  #read(map, line, column) {
    let source = 0, originalLine = 0, originalColumn = 0, name = 0;
    map.mappings.split(';').forEach((text, i) => {
      let at = i ? 0 : column;
      for (const segment of text ? text.split(',') : []) {
        if (!segment) continue;
        const [move, ...rest] = numbersOf(segment);
        const entry = { generatedLine: line + i, generatedColumn: at += move, originalSource: undefined, originalLine: undefined, originalColumn: undefined, name: undefined };
        if (rest.length) {
          entry.originalSource = map.sources[source += rest[0]];
          entry.originalLine = originalLine += rest[1];
          entry.originalColumn = originalColumn += rest[2];
          if (rest.length > 3) entry.name = map.names?.[name += rest[3]];
        }
        this.#entries.push(entry);
      }
    });
  }
  get payload() { return structuredClone(this.#payload); }
  get lineLengths() { return this.#lineLengths && [...this.#lineLengths]; }
  findEntry(line, column) {
    let from = 0, to = this.#entries.length;
    while (from < to) {
      const middle = (from + to) >> 1, entry = this.#entries[middle];
      if (entry.generatedLine < line || (entry.generatedLine === line && entry.generatedColumn <= column)) from = middle + 1; else to = middle;
    }
    return from ? { ...this.#entries[from - 1] } : {};
  }
  findOrigin(lineNumber, columnNumber) {
    const { name, originalSource, originalLine, originalColumn, generatedLine, generatedColumn } = this.findEntry(lineNumber - 1, columnNumber - 1);
    if (originalSource === undefined) return {};
    return { name, fileName: originalSource, lineNumber: originalLine + lineNumber - generatedLine, columnNumber: originalColumn + columnNumber - generatedColumn };
  }
}
// The map of a file that was loaded, if it names one.
const maps = new Map();
const findSourceMap = (file) => {
  file = String(file);
  if (file.startsWith('file:')) file = fileURLToPath(file);
  if (!path.isAbsolute(file)) return undefined;
  if (!maps.has(file)) {
    let map;
    try {
      const { readFileSync } = require('fs'), text = readFileSync(file, 'utf8');
      const link = [...text.matchAll(/^[ \t]*\/\/[#@] sourceMappingURL=(\S+)[ \t]*$/gm)].at(-1)?.[1];
      if (link) {
        const data = /^data:[^,]*?(;base64)?,(.*)$/s.exec(link);
        const base = data ? pathToFileURL(file) : new URL(link, pathToFileURL(file));
        const payload = JSON.parse(data ? (data[1] ? Buffer.from(data[2], 'base64').toString() : decodeURIComponent(data[2])) : readFileSync(fileURLToPath(base), 'utf8'));
        payload.sources = payload.sources.map((source) => new URL((payload.sourceRoot ?? '') + source, base).href);
        delete payload.sourceRoot;
        map = new SourceMap(payload, { lineLengths: text.split('\n').map((line) => line.length) });
      }
    } catch { /* no map that can be read */ }
    maps.set(file, map);
  }
  return maps.get(file);
};
let mapsSupport = { enabled: true, nodeModules: false, generatedCode: false };

const FILENAME = 'must be a file URL object, file URL string, or absolute path string';
const inspected = (value) => check.invalidValue('filename', value, FILENAME);
module.exports = Object.assign(Module, {
  Module, builtinModules: names, isBuiltin: (name) => typeof name === 'string' && names.includes(name.replace(/^node:/, '')),
  createRequire(filename) {
    let file = filename;
    if (filename instanceof URL || (typeof filename === 'string' && !path.isAbsolute(filename))) {
      try { file = fileURLToPath(new URL(filename)); } catch { throw inspected(filename); }
    } else if (typeof filename !== 'string') throw inspected(filename);
    return requireFrom(file.endsWith('/') ? `${file}noop.js` : file);
  },
  // `import { … } from 'node:…'` gets what the module exports now.
  syncBuiltinESMExports() { for (const follow of followers) follow(); },
  findPackageJSON(specifier, base = 'data:') {
    if (specifier === undefined) throw check.missing('specifier');
    specifier = `${specifier}`;
    let from = base;
    if (!(base instanceof URL)) check.string(base, 'base');
    if (base instanceof URL || !path.isAbsolute(base)) { const url = new URL(base); from = url.protocol === 'file:' ? fileURLToPath(url) : '/_'; }
    const { existsSync, statSync } = require('fs');
    const above = (directory) => {
      for (let at = directory; ; at = path.dirname(at)) {
        const file = path.join(at, 'package.json');
        if (existsSync(file)) return file;
        if (at === '/' || at.endsWith('/node_modules')) return undefined;
      }
    };
    if (/^(?:\.\.?(?:\/|$)|\/|file:)/.test(specifier)) {
      const target = specifier.startsWith('file:') ? fileURLToPath(specifier) : path.resolve(path.dirname(from), specifier);
      const stat = statSync(target, { throwIfNoEntry: false });
      return above(stat?.isDirectory() ? target : path.dirname(stat ? target : requireFrom(from).resolve(target)));
    }
    const [name] = /^(?:@[^/]+\/)?[^/]+/.exec(specifier) ?? [''];
    for (const directory of Module._nodeModulePaths(path.dirname(from))) {
      const file = path.join(directory, name, 'package.json');
      if (existsSync(file)) return file;
    }
    throw check.make(Error, 'ERR_MODULE_NOT_FOUND', `Cannot find package '${name}' imported from ${from}`);
  },
  stripTypeScriptTypes(code, options = {}) {
    check.string(code, 'code');
    check.object(options, 'options');
    const { mode = 'strip', sourceUrl = '', sourceMap = false } = options;
    check.oneOf(mode, 'options.mode', ['strip', 'transform']);
    check.string(sourceUrl, 'options.sourceUrl');
    if (mode === 'strip') check.oneOf(sourceMap, 'options.sourceMap', [false, undefined]);
    else check.boolean(sourceMap, 'options.sourceMap');
    let js = __bao_transpile(`ts\0\0${sourceUrl || '[code]'}\0`, code);
    if (sourceMap) { // each place is where it was
      const map = { version: 3, sources: [sourceUrl], sourcesContent: [code], names: [], mappings: js.split('\n').map((_, i) => (i ? 'AACA' : 'AAAA')).join(';') };
      return `${js}\n\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString('base64')}`;
    }
    if (sourceUrl) js += `\n\n//# sourceURL=${sourceUrl}`;
    return js;
  },
  SourceMap, findSourceMap,
  getSourceMapsSupport: () => Object.freeze({ __proto__: null, ...mapsSupport }),
  setSourceMapsSupport(enabled, options = {}) {
    check.boolean(enabled, 'enabled');
    check.object(options, 'options');
    const { nodeModules = false, generatedCode = false } = options;
    check.boolean(nodeModules, 'options.nodeModules');
    check.boolean(generatedCode, 'options.generatedCode');
    mapsSupport = { enabled, nodeModules, generatedCode };
  },
  // bao starts files without a cache of compiled code; a program that asks for one hears so.
  constants: Object.freeze({ __proto__: null, compileCacheStatus: Object.freeze({ __proto__: null, FAILED: 0, ENABLED: 1, ALREADY_ENABLED: 2, DISABLED: 3 }) }),
  enableCompileCache: () => ({ status: 3 }), getCompileCacheDir: () => undefined, flushCompileCache() {},
});
