// node:vm. Code runs in this program's own global scope; a context's names are put in reach of
// it, but it is not kept apart, so this is no way to run code that is not trusted.
const contexts = new WeakSet();
const evaluate = eval;
const inContext = (code, context) => {
  const scope = new Proxy(context, {
    has: (target, name) => typeof name === 'string' && name !== 'baoScope' && name !== 'baoCode',
    get(target, name) {
      if (typeof name === 'symbol') return undefined;
      if (name in target) return target[name];
      if (name in globalThis && !HIDDEN.has(name)) return globalThis[name];
      if (name === 'globalThis') return target;
      throw new ReferenceError(`${name} is not defined`);
    },
  });
  // `var x = 1` assigns to the context by itself; functions have to be put there.
  const functions = [...code.matchAll(/^(?:async )?function\*?\s+([\w$]+)/gm)].map(([, name]) => `baoScope[${JSON.stringify(name)}] = ${name};`);
  return new Function('baoScope', 'baoCode', 'with (baoScope) { return eval(baoCode); }').call(context, scope, `${functions.join('')}${code}`);
};
// What a context does not get from this program.
const HIDDEN = new Set(['process', 'require', 'module', 'exports', 'Buffer', 'Bao', 'global', 'globalThis', 'console', 'fetch']);

class Script {
  #code;
  constructor(code, options) {
    this.#code = String(code);
    const name = typeof options === 'string' ? options : options?.filename;
    try { new Function(this.#code.replace(/^#!.*/, '')); } catch (error) { if (name) error.message += ` (${name})`; if (!/return|await/.test(error.message)) throw error; }
  }
  runInThisContext() { return evaluate(this.#code); }
  runInContext(context) { return inContext(this.#code, context); }
  runInNewContext(context = {}) { return inContext(this.#code, context); }
  createCachedData() { return Buffer.alloc(0); }
}
module.exports = {
  Script, createContext: (context = {}) => { contexts.add(context); return context; }, isContext: (context) => contexts.has(context), runInThisContext: (code) => evaluate(String(code)),
  runInContext: (code, context) => inContext(String(code), context), runInNewContext: (code, context = {}) => inContext(String(code), context),
  compileFunction: (code, names = []) => new Function(...names, code), constants: {},
};
