// node:repl: what is typed and what it answers. Its output is the same in Node.
import repl from 'node:repl';
import vm from 'node:vm';
import { PassThrough } from 'node:stream';
import { once } from 'node:events';
const session = async (lines, options = {}) => {
  const input = new PassThrough(), output = new PassThrough().setEncoding('utf8');
  let text = '';
  output.on('data', (some) => { text += some; });
  const server = repl.start({ prompt: '> ', input, output, terminal: false, ...options });
  const over = once(server, 'exit');
  for (const line of lines) {
    input.write(`${line}\n`);
    await new Promise((done) => setTimeout(done, line.includes('await') || line.includes('set') ? 20 : 1));
  }
  input.end();
  await over;
  return { text, server };
};
const show = async (...given) => console.log((await session(...given)).text, '\n----');
await show(['1 + 1', '_ * 2', '{ a: 1 }', 'if (true) {', "'in a block'", '}', '`two', 'lines`', 'var x = 5; x', 'let y = x', 'y', 'class A { b = 1 }', 'new A()']);
await show(['const a = await Promise.resolve(5)', 'a', 'const { b, c: [d] } = await { b: 1, c: [2] }', 'b + d', "await Promise.reject('no')", 'for await (const e of [1, 2]) a', 'function f() { return a }; await 1', 'f()']);
await show(["throw new Error('one')", '_error.message', "function g() { throw new TypeError('two') }", 'throw 5', 'throw { z: 1 }', "setTimeout(() => { throw 'late' }, 1).unref === 1", "'goes on'"]);
await show(['.nothing', '.clear', 'typeof global', "require('path').sep", 'os.EOL', '_ = 3', '4', '_', "(await import('node:path')).sep", 'module.id', '.exit', "'not run'"]);
await show(['undefined', 'void 0', '3'], { ignoreUndefined: true });
await show(['a line'], { eval: (code, context, file, done) => done(null, code.toUpperCase()), writer: (value) => `<${value.trim()}>` });
{
  const { server } = await session(['const lexical = { inner: { deep: 1 } }, other = { get no() { throw 1; } }']);
  const words = (line) => new Promise((done) => server.complete(line, (error, [found, on]) => done(JSON.stringify([found.slice(0, 3), on]))));
  for (const line of ['lexical.in', 'if (1) lexical.inner.de', 'lexical?.in', 'other.no.', 'f().', '.he', "require('node:repl", 'lexi', "''.at", 'let q = lexical.inn']) console.log(line, await words(line));
}
const timed = (run) => { try { return run(); } catch ({ code, message }) { return `${code}: ${message}`; } };
console.log(timed(() => vm.runInNewContext('for (;;);', {}, { timeout: 20 })), timed(() => vm.runInThisContext('1 + 1', { timeout: 1000 })));
console.log((await vm.runInThisContext("import('node:os')", { importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER })).EOL === '\n');
console.log(repl.isValidSyntax('a b'), repl.isValidSyntax('{ a: 1, b: 2 }'), repl.isValidSyntax('await x'));
