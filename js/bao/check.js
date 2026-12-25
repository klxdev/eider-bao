// bao --check: whether a file can be read, without running it.
const fs = require('fs');
const { extname } = require('path');
const [, , file] = process.argv;
const text = fs.readFileSync(file, 'utf8').replace(/^#!.*/, ''), kind = { '.ts': 'ts', '.mts': 'ts', '.cts': 'ts', '.tsx': 'tsx', '.jsx': 'jsx' }[extname(file)];
const code = kind ? new Bao.Transpiler({ loader: kind }).transformSync(text) : text;
try { __bao_syntax(code, file); } catch (error) {
  // What is no module may be CommonJS, which can say `return` and is not strict.
  if (extname(file) === '.mjs' || /^\s*(?:import|export)\b/m.test(code)) throw error;
  require('vm').compileFunction(code, ['exports', 'require', 'module', '__filename', '__dirname'], { filename: file });
}
