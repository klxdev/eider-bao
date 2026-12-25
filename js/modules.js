// CommonJS: `require` and `module`, and how ES modules import such modules. The files are found
// and read by core/resolve.ei; the `node:` modules in js/node are CommonJS modules too.
const requireCache = Object.create(null), builtinCache = new Map();
let mainModule, mainPath;

// What the `node:` modules use stays theirs when a program, or somebody at the prompt, gives such a name
// to something else. The names are in host/global.cpp too, in this order.
const OWN = [process, Buffer, URL, URLSearchParams, setTimeout, clearTimeout, setInterval, clearInterval, setImmediate, clearImmediate, queueMicrotask, performance, AbortController, AbortSignal, Event, EventTarget, TextEncoder, TextDecoder];
const requireBuiltin = (key) => {
  const name = key.startsWith('node:') ? key.slice(5) : key;
  let module = builtinCache.get(name);
  if (!module) {
    module = { exports: {} };
    builtinCache.set(name, module);
    const run = __bao_builtin(name);
    if (run) run(...OWN)(module.exports, requireBuiltin, module, name, '');
    else module.exports = missingModule(name);
  }
  return module.exports;
};
// Stands for a module of Node's that bao does not have. Many packages load one that they seldom
// use, so the error comes when it is used, and says what is missing.
const missing = new WeakSet();
const missingModule = (name) => {
  const stand = new Proxy({}, {
    get(target, key) {
      if (typeof key === 'symbol' || key === '__esModule' || key === 'then' || key === 'default') return target[key];
      return (target[key] ??= function () {
        throw Object.assign(new Error(`bao does not have node:${name} yet (${key} was called)`), { code: 'ERR_METHOD_NOT_IMPLEMENTED' });
      });
    },
  });
  missing.add(stand);
  return stand;
};

const directoryOf = (path) => path.slice(0, path.lastIndexOf('/')) || '/';
class Module {
  constructor(id = '', parent) {
    this.id = id;
    this.path = directoryOf(id);
    this.exports = {};
    this.filename = id;
    this.loaded = false;
    this.children = [];
    this.paths = [];
    for (let at = this.path; ; at = directoryOf(at)) {
      if (!at.endsWith('/node_modules')) this.paths.push(`${at === '/' ? '' : at}/node_modules`);
      if (at === '/') break;
    }
    Object.defineProperty(this, 'parent', { value: parent, writable: true, configurable: true });
    parent?.children.push(this);
  }
  require(name) { return requireFrom(this.filename, this)(name); }
  get isPreloading() { return !!internal.preloading; }
}

const loadCommonJS = (path, parent, actual = false) => {
  if (path.startsWith('node:')) return requireBuiltin(path);
  const known = requireCache[path];
  if (known) return known.exports;
  const module = requireCache[path] = new Module(path, parent);
  const isMain = path === mainPath && !mainModule;
  if (isMain) {
    mainModule = module;
    module.id = '.';
  }
  let done = false;
  try {
    if (path.endsWith('.json')) {
      const text = __bao_decode(__bao_file(1, path), false);
      try { module.exports = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); } catch (error) {
        error.message = `${path}: ${error.message}`;
        throw error;
      }
    } else if (path.endsWith('.node')) {
      throw Object.assign(new Error(`bao cannot load native addons: ${path}`), { code: 'ERR_DLOPEN_FAILED' });
    } else {
      const run = __bao_commonjs(path);
      if (run) run.call(module.exports, module.exports, requireFrom(path, module), module, path, module.path);
      else module.exports = fromESModule(__bao_require_module(path, actual));
    }
    module.loaded = done = true;
    if (isMain) runTicks(); // before promises, as in Node, where the program is no promise's work
  } finally {
    // A module that failed runs again when it is asked for again.
    if (!done) Reflect.deleteProperty(requireCache, path);
  }
  return module.exports;
};
// A module that a test has mocked, as it is without that.
const actuals = new Map();
const loadActual = (path) => {
  if (path.startsWith('node:')) return actuals.get(path) ?? requireBuiltin(path);
  if (!actuals.has(path)) {
    const now = requireCache[path];
    Reflect.deleteProperty(requireCache, path);
    try { actuals.set(path, loadCommonJS(path, undefined, true)); } finally { if (now) requireCache[path] = now; else Reflect.deleteProperty(requireCache, path); }
  }
  return actuals.get(path);
};
// What `require` of an ES module gives, as in Node: its namespace, marked so that compiled code
// finds the default export; or what it exports under the name "module.exports".
const fromESModule = (names) => {
  if ('module.exports' in names) return names['module.exports'];
  if (!('default' in names) || '__esModule' in names) return names;
  const out = Object.create(null, { [Symbol.toStringTag]: { value: 'Module' } });
  for (const name of [...Object.keys(names), '__esModule']) Object.defineProperty(out, name, { get: () => (name === '__esModule' ? true : names[name]), enumerable: true });
  return out;
};
const requireFrom = (file, parent) => {
  const find = (name, from = file) => {
    if (typeof name !== 'string' || !name) throw Object.assign(new TypeError('The "id" argument must be a string that is not empty.'), { code: 'ERR_INVALID_ARG_TYPE' });
    return __bao_resolve(name, from);
  };
  const read = (name) => loadCommonJS(find(name), parent);
  const require = (name) => {
    const traced = internal.modulesTraced?.require;
    return traced?.hasSubscribers ? traced.traceSync(read, { __proto__: null, parentFilename: file, id: name }, undefined, name) : read(name);
  };
  require.resolve = (name, options) => {
    let path;
    if (!options?.paths) path = find(name);
    else {
      let failed;
      for (const directory of options.paths) {
        try { path = find(name, `${directory}/_`); break; } catch (error) { failed = error; }
      }
      if (path === undefined) throw failed ?? new Error(`Cannot find module '${name}'`);
    }
    return path.startsWith('node:') && !name.startsWith('node:') ? name : path;
  };
  require.resolve.paths = (name) => (/^\.\.?(\/|$)/.test(name) ? [directoryOf(file)] : new Module(file).paths);
  require.cache = requireCache;
  require.main = mainModule;
  return require;
};

// The source of the ES module that stands for a CommonJS one or a `node:` module: its default
// export is `module.exports`, and the names found in it are exports too. `names` has each one
// ended by a NUL; one that starts with \x01 is a `node:` module whose names count as well.
// `entry` is true for the program itself.
__bao_on_module((key, names, entry) => {
  let list;
  const mocked = requireCache[key]?.mocked;
  if (mocked) list = Object.keys(requireCache[key].exports);
  else if (names === undefined) list = Object.keys(requireBuiltin(key));
  else {
    if (entry) mainPath = key;
    list = names.split('\0').slice(0, -1).flatMap((name) => {
      if (name[0] !== '\x01') return [name];
      try { return Object.keys(requireBuiltin(__bao_resolve(name.slice(1), key))); } catch { return []; }
    });
  }
  list = [...new Set(list)].filter((name) => name !== 'default' && name !== 'module.exports' && name.isWellFormed());
  let source = `const m = __bao_import(${JSON.stringify(key)}), o = Object(m ?? {}); ${mocked && list.length !== Object.keys(requireCache[key].exports).length ? 'const d = o.default; export { d as default };' : 'export { m as default, m as "module.exports" };'}\n`;
  if (list.length) {
    source += `const ${list.map((name, i) => `$${i} = o[${JSON.stringify(name)}]`).join(', ')};\n`;
    source += `export { ${list.map((name, i) => `$${i} as ${JSON.stringify(name)}`).join(', ')} };\n`;
  }
  return source;
});
Object.defineProperty(globalThis, '__bao_import', { value: (key) => loadCommonJS(key) });
Object.assign(internal, { requireFrom, requireBuiltin, requireCache, Module, actuals, loadActual });

// Code that is not in a file is a module, and has `require` too, as in Node.
const evaluated = __bao_system('eval');
if (evaluated && !process.argv[1]?.startsWith('data:')) {
  Object.defineProperty(globalThis, 'require', { value: requireFrom(evaluated), writable: true, configurable: true });
  // And the modules of Node by their names.
  for (const name of requireBuiltin('module').builtinModules) {
    if (name.includes('/') || name in globalThis) continue;
    Object.defineProperty(globalThis, name, { get: () => requireBuiltin(name), set(value) { Object.defineProperty(globalThis, name, { value, writable: true, configurable: true }); }, configurable: true });
  }
}

// This program was forked by another (js/bao/channel.js), and maybe as a worker of node:cluster.
if (env.NODE_CHANNEL_FD && !internal.worker) {
  const fd = Number(env.NODE_CHANNEL_FD), advanced = env.NODE_CHANNEL_SERIALIZATION_MODE === 'advanced';
  delete env.NODE_CHANNEL_FD;
  delete env.NODE_CHANNEL_SERIALIZATION_MODE;
  try { requireBuiltin('bao:channel').join(fd, advanced); } catch { /* the number is left over: there is no channel */ }
  if (env.NODE_UNIQUE_ID && process.connected) requireBuiltin('cluster');
}

// What Node's options ask for before the program runs.
applyOptions(process.execArgv);
if (process.execArgv.length) preload(process.execArgv);
internal.readyAt = __bao_now();
