// node:vm. Each context is a global object of its own over the object that the program gives, with
// its own Array, Object and so on. It keeps names apart, but is no way to run code that is not trusted.
const internal = globalThis.__bao_internal, { check } = internal;
const { __bao_vm_context: create, __bao_vm_check: checkSyntax, __bao_vm_run: run } = globalThis;
const contexts = new WeakMap(); // of an object that is a context: its global object
const make = (sandbox) => { internal.contexts = true; return create(sandbox); };
const ANY = { functions: true, array: true };
const DONT_CONTEXTIFY = Symbol('vm_dont_contextify'), DEFAULT_LOADER = Symbol('vm_dynamic_import_main_context_default');

const globalOf = (context) => {
  check.object(context, 'contextifiedObject', ANY);
  const found = contexts.get(context);
  if (!found) throw check.invalidType('contextifiedObject', 'vm.Context', context);
  return found;
};
const checkData = (data) => { if (data !== undefined && !ArrayBuffer.isView(data)) throw check.invalidType('options.cachedData', ['Buffer', 'TypedArray', 'DataView'], data); };
// The file from which `import()` in a script starts: with the program's own loader, the script's if it has
// a path, or one in the current directory. Without that a script cannot import.
const importsFrom = (how, filename) => {
  if (how === undefined) return undefined;
  if (how !== DEFAULT_LOADER) { if (typeof how !== 'symbol') check.function(how, 'options.importModuleDynamically'); return undefined; }
  if (filename.startsWith('file:')) return require('url').fileURLToPath(filename);
  return filename.startsWith('/') ? filename : require('path').resolve('vm.js');
};
const optionsOf = (options, file = 'evalmachine.<anonymous>') => {
  if (typeof options === 'string') options = { filename: options };
  else check.object(options, 'options');
  const { filename = file, lineOffset = 0, columnOffset = 0, cachedData, produceCachedData = false } = options;
  check.string(filename, 'options.filename');
  check.integer(lineOffset, 'options.lineOffset', -(2 ** 31), 2 ** 31 - 1);
  check.integer(columnOffset, 'options.columnOffset', -(2 ** 31), 2 ** 31 - 1);
  checkData(cachedData);
  check.boolean(produceCachedData, 'options.produceCachedData');
  return [filename, lineOffset, columnOffset, importsFrom(options.importModuleDynamically, filename)];
};
const checkRun = (options = {}) => {
  check.object(options, 'options');
  const { timeout, displayErrors = true, breakOnSigint = false } = options;
  if (timeout !== undefined) check.integer(timeout, 'options.timeout', 1, 2 ** 32 - 1);
  check.boolean(displayErrors, 'options.displayErrors');
  check.boolean(breakOnSigint, 'options.breakOnSigint');
  return [timeout, breakOnSigint];
};
// What runInNewContext is told of the context that it makes.
const contextOptions = (options) => {
  if (!options || typeof options === 'string') return {};
  const { contextName, contextOrigin, contextCodeGeneration, microtaskMode } = options;
  if (contextName !== undefined) check.string(contextName, 'options.contextName');
  if (contextOrigin !== undefined) check.string(contextOrigin, 'options.contextOrigin');
  if (contextCodeGeneration !== undefined) {
    check.object(contextCodeGeneration, 'options.contextCodeGeneration');
    for (const kind of ['strings', 'wasm']) if (contextCodeGeneration[kind] !== undefined) check.boolean(contextCodeGeneration[kind], `options.contextCodeGeneration.${kind}`);
  }
  if (microtaskMode !== undefined) check.string(microtaskMode, 'options.microtaskMode');
  return { microtaskMode };
};

class Script {
  #code; #place;
  constructor(code, options = {}) {
    this.#code = `${code}`;
    this.#place = optionsOf(options);
    checkSyntax(this.#code, ...this.#place);
  }
  runInThisContext(options) { const limits = checkRun(options); return run(undefined, this.#code, ...this.#place, ...limits); }
  runInContext(context, options) {
    const global = globalOf(context);
    const limits = checkRun(options);
    return run(global, this.#code, ...this.#place, ...limits);
  }
  runInNewContext(context, options) { return this.runInContext(createContext(context, contextOptions(options)), options); }
  createCachedData() { return Buffer.alloc(0); }
}

function createContext(context = {}, options = {}) {
  if (context === DONT_CONTEXTIFY) {
    const global = make();
    contexts.set(global, global);
    return global;
  }
  if (isContext(context)) return context;
  check.object(options, 'options');
  const { name, origin, codeGeneration, microtaskMode } = options;
  if (name !== undefined) check.string(name, 'options.name');
  if (origin !== undefined) check.string(origin, 'options.origin');
  if (codeGeneration !== undefined) {
    check.object(codeGeneration, 'options.codeGeneration');
    for (const kind of ['strings', 'wasm']) if (codeGeneration[kind] !== undefined) check.boolean(codeGeneration[kind], `options.codeGeneration.${kind}`);
  }
  check.oneOf(microtaskMode, 'options.microtaskMode', ['afterEvaluate', undefined]);
  contexts.set(context, make(context));
  return context;
}
function isContext(context) { check.object(context, 'object', ANY); return contexts.has(context); }

internal.globalOf = (context) => contexts.get(context); // for node:repl
const runOptions = (options) => (typeof options === 'string' ? undefined : options);

function compileFunction(code, params, options = {}) {
  check.string(code, 'code');
  check.object(options, 'options');
  if (params !== undefined) {
    check.array(params, 'params');
    params.forEach((name, i) => check.string(name, `params[${i}]`));
  }
  const [filename, lineOffset, columnOffset, from] = optionsOf(options, ''), { parsingContext, contextExtensions = [] } = options;
  if (parsingContext !== undefined && (typeof parsingContext !== 'object' || parsingContext === null || !isContext(parsingContext))) throw check.invalidType('options.parsingContext', 'Context', parsingContext);
  check.array(contextExtensions, 'options.contextExtensions');
  contextExtensions.forEach((extension, i) => { if (extension !== null) check.object(extension, `options.contextExtensions[${i}]`); });
  const names = (params ?? []).join(',');
  new Function(names, code); // so that the code cannot end the function that is put around it
  const scopes = contextExtensions.filter(Boolean), before = `(function (${scopes.map((_, i) => `$${i}`)}) { ${scopes.map((_, i) => `with ($${i}) `).join('')}return function (${names}) {`;
  const make = run(parsingContext && globalOf(parsingContext), `${before}${code}\n}})`, filename, lineOffset, columnOffset - before.length, from);
  return Object.defineProperty(make(...scopes), 'name', { value: '', configurable: true });
}

module.exports = {
  Script, createContext, isContext,
  createScript: (code, options) => new Script(code, options),
  runInThisContext: (code, options) => { check.string(code, 'code'); return new Script(code, options).runInThisContext(runOptions(options)); },
  runInContext: (code, context, options) => { check.string(code, 'code'); globalOf(context); return new Script(code, options).runInContext(context, runOptions(options)); },
  runInNewContext: (code, context, options) => { check.string(code, 'code'); context = createContext(context, contextOptions(options)); return new Script(code, options).runInContext(context, runOptions(options)); },
  compileFunction,
  constants: Object.freeze({ __proto__: null, USE_MAIN_CONTEXT_DEFAULT_LOADER: DEFAULT_LOADER, DONT_CONTEXTIFY }),
};
