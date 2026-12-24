// node:vm. Each context is a global object of its own over the object that the program gives, with
// its own Array, Object and so on. It keeps names apart, but is no way to run code that is not trusted.
const internal = globalThis.__bao_internal, { check } = internal;
const { __bao_vm_context: create, __bao_vm_check: checkSyntax, __bao_vm_run: run } = globalThis;
const contexts = new WeakMap(); // of an object that is a context: its global object
const make = (sandbox) => { internal.contexts = true; return create(sandbox); };
const ANY = { functions: true, array: true };
const DONT_CONTEXTIFY = Symbol('vm_dont_contextify');

const globalOf = (context) => {
  check.object(context, 'contextifiedObject', ANY);
  const found = contexts.get(context);
  if (!found) throw check.invalidType('contextifiedObject', 'vm.Context', context);
  return found;
};
const optionsOf = (options, file = 'evalmachine.<anonymous>') => {
  if (typeof options === 'string') options = { filename: options };
  else check.object(options, 'options');
  const { filename = file, lineOffset = 0, columnOffset = 0 } = options;
  check.string(filename, 'options.filename');
  check.integer(lineOffset, 'options.lineOffset', -(2 ** 31), 2 ** 31 - 1);
  check.integer(columnOffset, 'options.columnOffset', -(2 ** 31), 2 ** 31 - 1);
  return [filename, lineOffset, columnOffset];
};

class Script {
  #code; #place;
  constructor(code, options = {}) {
    this.#code = `${code}`;
    this.#place = optionsOf(options);
    checkSyntax(this.#code, ...this.#place);
  }
  runInThisContext(options) { if (options !== undefined) check.object(options, 'options'); return run(undefined, this.#code, ...this.#place); }
  runInContext(context, options) {
    const global = globalOf(context);
    if (options !== undefined) check.object(options, 'options');
    return run(global, this.#code, ...this.#place);
  }
  runInNewContext(context, options) { return this.runInContext(createContext(context), options); }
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
  contexts.set(context, make(context));
  return context;
}
function isContext(context) { check.object(context, 'object', ANY); return contexts.has(context); }

module.exports = {
  Script, createContext, isContext,
  createScript: (code, options) => new Script(code, options),
  runInThisContext: (code, options) => { check.string(code, 'code'); return new Script(code, options).runInThisContext(); },
  runInContext: (code, context, options) => { check.string(code, 'code'); globalOf(context); return new Script(code, options).runInContext(context); },
  runInNewContext: (code, context, options) => { check.string(code, 'code'); return new Script(code, options).runInContext(createContext(context)); },
  compileFunction: (code, names = []) => new Function(...names, code),
  constants: Object.freeze({ __proto__: null, USE_MAIN_CONTEXT_DEFAULT_LOADER: Symbol('vm_dynamic_import_main_context_default'), DONT_CONTEXTIFY }),
};
