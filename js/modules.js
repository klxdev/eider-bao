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
const isRelative = (name) => /^\.\.?(?:\/|$)/.test(name);
const own = (object, key, value, enumerable = true) => Object.defineProperty(object, key, { value, writable: true, enumerable, configurable: true });

// `Module` and its functions are Node's, and used as there: tools put their own in the place of `_load`,
// `_resolveFilename`, `_extensions[…]` or `_compile` to compile, replace or watch what is required. So
// each step goes through the property and not to the function.
const parentKey = Symbol('parent');
function Module(id = '', parent) {
  this.id = id;
  this.path = directoryOf(id);
  own(this, 'exports', {});
  this.filename = null;
  this.loaded = false;
  this.children = [];
  own(this, parentKey, parent, false);
  addChild(parent, this);
}
const addChild = (parent, module) => { const list = parent?.children; if (Array.isArray(list) && !list.includes(module)) list.push(module); };
const usualPaths = new Map();
const pathsAbove = (directory) => {
  let list = usualPaths.get(directory);
  if (!list) {
    usualPaths.set(directory, list = []);
    for (let at = directory; ; at = directoryOf(at)) {
      if (!at.endsWith('/node_modules')) list.push(`${at === '/' ? '' : at}/node_modules`);
      if (at === '/') break;
    }
  }
  return list;
};
let modulePaths = []; // $NODE_PATH and the like, for what is in no node_modules
let started = false; // the program, after what is loaded before it
const relativeKnown = new Map(); // by directory: what the names in its files led to
const builtinNames = new Map(); // names that led to a module of bao's own, and this one's
const fileSystem = () => requireBuiltin('fs');

// In the words of Node, with bao's reason.
const notFound = (request, parent, why) => {
  const stack = [];
  for (let at = parent; at && !stack.includes(at.filename || at.id); at = at[parentKey]) stack.push(at.filename || at.id);
  const error = new Error(`Cannot find module '${request}'${why ? `: ${why}` : ''}${stack.length ? `\nRequire stack:\n- ${stack.join('\n- ')}` : ''}`);
  return Object.assign(error, { code: 'MODULE_NOT_FOUND', requireStack: stack });
};
const lookUp = (request, from) => {
  try { return { path: __bao_resolve(request, from) }; } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    return { why: error.message.slice(`Cannot find module '${request}' from ${from}: `.length) };
  }
};
const isBuiltinName = (request) => {
  if (builtinNames.has(request)) return true;
  if (request[0] === '/' || request[0] === '.' || request[0] === '#') return false;
  const { path } = lookUp(request, '/_');
  if (!path?.startsWith('node:')) return false;
  builtinNames.set(request, path);
  return true;
};
const extensionOf = (path) => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  for (let at = name.indexOf('.', 1); at > 0; at = name.indexOf('.', at + 1)) if (Module._extensions[name.slice(at)]) return name.slice(at);
  return '.js';
};
// The program can use what a module exports before that module has run to its end. That is seldom meant if
// the name is not there yet.
const warnOfMissing = (key) => process.emitWarning(`Accessing non-existent property '${String(key)}' of module exports inside circular dependency`);
const unfinishedExports = new Proxy({}, {
  get(target, key) { if (key in target || key === '__esModule') return target[key]; warnOfMissing(key); },
  getOwnPropertyDescriptor(target, key) { if (Object.hasOwn(target, key) || key === '__esModule') return Reflect.getOwnPropertyDescriptor(target, key); warnOfMissing(key); },
});
const isPlainExports = (value, prototype) => value !== null && typeof value === 'object' && __bao_kind(value) !== 'Proxy' && Object.getPrototypeOf(value) === prototype;
const exportsSoFar = (module) => {
  if (isPlainExports(module.exports, Object.prototype) && !module.exports.__esModule) Reflect.setPrototypeOf(module.exports, unfinishedExports);
  return module.exports;
};
const cachedExports = (module, parent) => {
  addChild(parent, module);
  return module.loaded === false ? exportsSoFar(module) : module.exports;
};
const loadPath = (path, parent, isMain) => {
  const module = new Module(path, parent);
  if (isMain) {
    mainModule = module;
    module.id = '.';
  }
  Module._cache[path] = module;
  let done = false;
  try {
    module.load(path);
    done = true;
    if (isMain) runTicks(); // before promises, as in Node, where the program is no promise's work
  } finally {
    // A module that failed runs again when it is asked for again.
    if (!done) {
      Reflect.deleteProperty(Module._cache, path);
      const at = parent?.children?.indexOf?.(module) ?? -1;
      if (at >= 0) parent.children.splice(at, 1);
    } else if (isPlainExports(module.exports, unfinishedExports)) Reflect.setPrototypeOf(module.exports, Object.prototype);
  }
  return module.exports;
};

const resolveName = (request, parent, isMain, options) => {
  if (builtinNames.has(request)) return request;
  const from = parent?.filename, paths = parent?.paths;
  const usual = from && paths ? pathsAbove(directoryOf(from)) : undefined;
  // Without changes by the program the core finds it at once.
  const plain = options?.paths === undefined && Module._findPath === findPath && Module._resolveLookupPaths === lookupPaths && (isRelative(request) || request[0] === '/' || request[0] === '#' || (usual && paths.length === usual.length && paths[0] === usual[0]));
  let why;
  if (plain) {
    const found = lookUp(request, from || `${process.cwd()}/_`);
    if (found.path?.startsWith('node:')) { builtinNames.set(request, found.path); return request; }
    if (found.path) return found.path;
    ({ why } = found);
  } else if (isBuiltinName(request)) return request;
  let list;
  if (options?.paths === undefined) list = Module._resolveLookupPaths(request, parent);
  else if (!Array.isArray(options.paths)) throw checks.invalidValue('options.paths', options.paths);
  else if (isRelative(request)) list = options.paths;
  else {
    const stand = new Module('', null);
    list = [...new Set(options.paths.flatMap((path) => { stand.paths = Module._nodeModulePaths(path); return Module._resolveLookupPaths(request, stand) ?? []; }))];
  }
  const found = Module._findPath(request, list, isMain);
  if (found) return found;
  // The package that the file is in goes by its own name too.
  const inside = from || (parent?.id === '<repl>' && `${process.cwd()}/_`);
  if (!plain && inside && options?.paths === undefined) {
    const last = lookUp(request, inside);
    if (last.path) return last.path;
    ({ why } = last);
  }
  throw notFound(request, parent, why);
};
const kindAt = (path) => { if (path.includes('\0')) return -2; const stat = fileSystem().statSync(path, { throwIfNoEntry: false }); return stat ? (stat.isDirectory() ? 1 : 0) : -2; };
const findPath = (request, paths) => {
  const absolute = request[0] === '/';
  if (absolute) paths = [''];
  else if (!paths?.length) return false;
  const key = `${request}\0${paths.join('\0')}`, known = Module._pathCache[key];
  if (known) return known;
  const directory = /(?:^|\/)\.{0,2}$/.test(request), more = Object.keys(Module._extensions).filter((name) => !usualExtensions.includes(name));
  const { resolve } = requireBuiltin('path');
  const search = (path) => {
    if (typeof path !== 'string') throw checks.invalidType('paths', 'array of strings', paths);
    // A package that is there is found with all its rules.
    if (!absolute && !isRelative(request) && path.endsWith('/node_modules')) {
      const name = /^(?:@[^/]+\/)?[^/]+/.exec(request)?.[0];
      if (kindAt(`${path}/${name}`) === 1) {
        const found = lookUp(request, `${path.slice(0, -13)}/_`).path;
        if (found) return found;
      }
    }
    const base = resolve(path, request);
    const found = lookUp(directory && base !== '/' ? `${base}/` : base, '/_').path;
    if (found) return found;
    for (const start of directory ? [`${base}/index`] : [base, `${base}/index`]) for (const extension of more) if (kindAt(start + extension) === 0) return fileSystem().realpathSync(start + extension);
  };
  for (const path of paths) {
    const found = search(path);
    if (found) return (Module._pathCache[key] = found);
  }
  return false;
};
const lookupPaths = (request, parent) => {
  if (isBuiltinName(request)) return null;
  if (!isRelative(request)) {
    const paths = [...(parent?.paths ?? []), ...modulePaths];
    return paths.length ? paths : null;
  }
  return parent?.id && parent.filename ? [directoryOf(parent.filename)] : ['.'];
};

// Runs a file. Where somebody has put a function in the place of `_compile`, or changed the wrapper, that
// gets the text; otherwise the host reads the file by itself.
let wrapper = ['(function (exports, require, module, __filename, __dirname) { ', '\n});'], wrapperChanged = false, actualOnly = false;
const runScript = (module, path, text) => {
  let run;
  if (wrapperChanged) {
    text ??= internal.toText(__bao_file(1, path));
    run = requireBuiltin('vm').runInThisContext(Module.wrap(text.replace(/^#!/, '//')), { filename: path });
  } else run = __bao_commonjs(path, text);
  if (run) return Reflect.apply(run, module.exports, [module.exports, requireOf(module), module, path, directoryOf(path)]);
  module.exports = fromESModule(__bao_require_module(path, actualOnly));
};
const compileScript = function _compile(content, filename) { return runScript(this, filename, `${content}`); };
const loadScript = (module, path) => {
  if (module._compile === compileScript) runScript(module, path);
  else module._compile(internal.toText(__bao_file(1, path)), path);
};
const usualExtensions = ['.js', '.json', '.node', '.ts', '.cts', '.mts'];
Object.assign(Module, {
  _cache: requireCache, _pathCache: Object.create(null), globalPaths: [],
  _extensions: Object.assign(Object.create(null), {
    '.js': loadScript,
    '.json'(module, path) {
      const text = internal.toText(__bao_file(1, path));
      try { own(module, 'exports', JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)); } catch (error) {
        error.message = `${path}: ${error.message}`;
        throw error;
      }
    },
    '.node'(module, path) { throw Object.assign(new Error(`bao cannot load native addons: ${path}`), { code: 'ERR_DLOPEN_FAILED' }); },
    '.ts': loadScript, '.cts': loadScript, '.mts': loadScript,
  }),
  _load(request, parent, isMain) {
    const directory = parent?.path;
    let names = parent ? relativeKnown.get(directory) : undefined, path = names?.[request];
    if (path !== undefined) {
      const known = Module._cache[path];
      if (known !== undefined) return cachedExports(known, parent);
      delete names[request];
    }
    path = Module._resolveFilename(request, parent, isMain);
    if (path.startsWith('node:')) return requireBuiltin(path);
    const known = Module._cache[path];
    if (known !== undefined) return cachedExports(known, parent);
    if (path[0] !== '/' && isBuiltinName(path)) return requireBuiltin(builtinNames.get(path));
    if (parent) {
      if (!names) relativeKnown.set(directory, names = Object.create(null));
      names[request] = path;
    }
    return loadPath(path, parent, isMain);
  },
  _resolveFilename: resolveName, _findPath: findPath, _resolveLookupPaths: lookupPaths, _stat: kindAt,
  _nodeModulePaths: (from) => [...pathsAbove(requireBuiltin('path').resolve(from))],
  _initPaths() {
    const { resolve } = requireBuiltin('path'), { HOME, NODE_PATH } = process.env;
    modulePaths = [...(NODE_PATH ?? '').split(':').filter(Boolean), ...(HOME ? [resolve(HOME, '.node_modules'), resolve(HOME, '.node_libraries')] : []), resolve(process.execPath, '../../lib/node')];
    Module.globalPaths = [...modulePaths];
  },
  _preloadModules(requests) {
    if (!Array.isArray(requests)) return;
    const parent = new Module('internal/preload', null);
    parent.paths = Module._nodeModulePaths(process.cwd());
    internal.preloading = true;
    for (const request of requests) parent.require(request);
    internal.preloading = false;
  },
  // The host runs the program; this is for one that has put another in its own place.
  runMain(main = process.argv[1]) { if (started) Module._load(main, null, true); },
  wrap: (script) => `${Module.wrapper[0]}${script}${Module.wrapper[1]}`,
});
const watchWrapper = (list) => new Proxy(list, { set(target, key, value) { wrapperChanged = true; return Reflect.set(target, key, value); }, defineProperty(target, key, value) { wrapperChanged = true; return Reflect.defineProperty(target, key, value); } });
wrapper = watchWrapper(wrapper);
Object.defineProperty(Module, 'wrapper', { get: () => wrapper, set(value) { wrapper = value; wrapperChanged = true; }, configurable: true });
Object.assign(Module.prototype, {
  load(path) {
    this.filename ??= path;
    this.paths ??= Module._nodeModulePaths(directoryOf(path));
    Module._extensions[extensionOf(path)](this, path);
    this.loaded = true;
  },
  require(id) {
    checks.string(id, 'id');
    if (!id) throw checks.invalidValue('id', id, 'must be a non-empty string');
    const traced = internal.modulesTraced?.require;
    return traced?.hasSubscribers ? traced.traceSync(Module._load, { __proto__: null, parentFilename: this.filename, id }, Module, id, this, false) : Module._load(id, this, false);
  },
  _compile: compileScript,
});
Object.defineProperties(Module.prototype, {
  parent: { get() { return this[parentKey]; }, set(value) { own(this, parentKey, value, false); }, configurable: true },
  isPreloading: { get: () => !!internal.preloading, configurable: true },
  constructor: { value: Module, writable: true, configurable: true },
});

// What `import` and the program itself come to: a file by its path.
const loadCommonJS = (path) => {
  if (path.startsWith('node:')) return requireBuiltin(path);
  const known = Module._cache[path];
  if (known) return known.exports;
  const isMain = path === mainPath && !mainModule;
  return loadPath(path, isMain ? null : undefined, isMain);
};
// A module that a test has mocked, as it is without that.
const actuals = new Map();
const loadActual = (path) => {
  if (path.startsWith('node:')) return actuals.get(path) ?? requireBuiltin(path);
  if (!actuals.has(path)) {
    const now = requireCache[path];
    Reflect.deleteProperty(requireCache, path);
    actualOnly = true;
    try { actuals.set(path, loadCommonJS(path)); } finally { actualOnly = false; if (now) requireCache[path] = now; else Reflect.deleteProperty(requireCache, path); }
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
// The `require` of a module.
const requireOf = (module) => {
  const require = function require(id) { return module.require(id); };
  require.resolve = function resolve(request, options) { return Module._resolveFilename(checks.string(request, 'request'), module, false, options); };
  require.resolve.paths = function paths(request) { return Module._resolveLookupPaths(checks.string(request, 'request'), module); };
  own(require, 'main', mainModule);
  require.extensions = Module._extensions;
  require.cache = Module._cache;
  return require;
};
const requireFrom = (file) => {
  const module = new Module(file);
  module.filename = file;
  module.paths = Module._nodeModulePaths(module.path);
  return requireOf(module);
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
  // The names of a `node:` module follow it with `module.syncBuiltinESMExports()`.
  const follows = names === undefined && !mocked;
  let source = `const m = __bao_import(${JSON.stringify(key)}), o = Object(m ?? {}); ${mocked && list.length !== Object.keys(requireCache[key].exports).length ? 'const d = o.default; export { d as default };' : 'export { m as default, m as "module.exports" };'}\n`;
  if (list.length) {
    source += `${follows ? 'let' : 'const'} ${list.map((name, i) => `$${i} = o[${JSON.stringify(name)}]`).join(', ')};\n`;
    if (follows) source += `__bao_import.follow(() => { ${list.map((name, i) => `$${i} = o[${JSON.stringify(name)}];`).join(' ')} });\n`;
    source += `export { ${list.map((name, i) => `$${i} as ${JSON.stringify(name)}`).join(', ')} };\n`;
  }
  return source;
});
const followers = [];
Object.defineProperty(globalThis, '__bao_import', { value: Object.assign((key) => loadCommonJS(key), { follow: (run) => followers.push(run) }) });
Object.assign(internal, { followers, requireFrom, requireOf, requireBuiltin, requireCache, Module, actuals, loadActual });

// Code that is not in a file is a module, and has `require` too, as in Node.
internal.webCrypto = crypto; // node:crypto takes its name below
const evaluated = __bao_system('eval');
if (evaluated && !process.argv[1]?.startsWith('data:')) {
  Object.defineProperty(globalThis, 'require', { value: requireFrom(evaluated), writable: true, configurable: true });
  // And the modules of Node by their names, but not in workers.
  for (const name of internal.worker ? [] : requireBuiltin('module').builtinModules) {
    if (name.includes('/') || (name in globalThis && name !== 'crypto')) continue; // that one has all of the global one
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
{
  let known;
  Object.defineProperty(process, 'mainModule', { get: () => known ?? mainModule, set(value) { known = value; }, enumerable: true, configurable: true });
  Module._initPaths();
}
if (process.execArgv.length) {
  if (process.execArgv.includes('--pending-deprecation')) {
    const { deprecate } = requireBuiltin('util'), { get, set } = Object.getOwnPropertyDescriptor(Module.prototype, 'parent');
    const old = (run) => deprecate(run, 'module.parent is deprecated due to accuracy issues. Please use require.main to find program entry point instead.', 'DEP0144');
    Object.defineProperty(Module.prototype, 'parent', { get: old(get), set: old(set), configurable: true });
  }
  const { runMain } = Module;
  preload(process.execArgv);
  if (Module.runMain !== runMain) Module.runMain(process.argv[1]);
}
started = true;
internal.readyAt = __bao_now();
