// What node:repl has to know of the code that is typed: its tree, from the bundler's parser
// (core/syntax.ei, whose numbers for the kinds of node these are).
const IDENT = 1, WORD = 2, NUM = 3, STR = 4, LITERAL = 5, REGEX = 6, THIS = 7, TEMPLATE = 9, PIECE = 10, ARRAY = 11, OBJECT = 13, PROPERTY = 14, SPREAD = 15, FUNCTION = 16, ARROW = 17, CLASS = 18,
  UNARY = 23, UPDATE = 24, BINARY = 25, ASSIGN = 26, CONDITIONAL = 27, SEQUENCE = 28, CALL = 29, NEW = 30, MEMBER = 31, INDEX = 32, TAGGED = 33, AWAIT = 35, BLOCK = 39,
  EXPRESSION = 41, DECLARE = 43, DECLARATOR = 44, FUNCTION_STATEMENT = 45, CLASS_STATEMENT = 46, RETURN = 47, FOR = 50, FOR_IN = 51, FOR_OF = 52, IMPORT = 63;
const ASYNC = 1, PAREN = 1024, DEFAULT = 1, VAR = 1;
// Which of a node's four numbers are other nodes, and which are lists of them
const NODES = { 14: 'ab', 15: 'a', 16: 'c', 17: 'c', 18: 'b', 19: 'ab', 20: 'ab', 21: 'a', 23: 'a', 24: 'a', 25: 'ab', 26: 'ab', 27: 'abc', 29: 'a', 30: 'a', 31: 'a', 32: 'ab', 33: 'ab', 34: 'a', 35: 'a', 41: 'a',
  44: 'ab', 45: 'a', 46: 'a', 47: 'a', 48: 'a', 49: 'abc', 50: 'abcd', 51: 'abc', 52: 'abc', 53: 'ab', 54: 'ab', 57: 'b', 58: 'a', 59: 'a', 60: 'abcd', 62: 'ab', 67: 'a', 68: 'a' };
const LISTS = { 9: 'a', 11: 'a', 13: 'a', 16: 'b', 17: 'b', 18: 'c', 28: 'a', 29: 'b', 30: 'b', 36: 'a', 39: 'a', 43: 'a', 58: 'b', 59: 'b' };

const ENCODER = new TextEncoder(), DECODER = new TextDecoder();
// The tree of a script in which `await` may stand anywhere, or null if it cannot be read.
const parse = (code) => {
  let text;
  try { text = __bao_transpile('tree\0\0\0', code); } catch { return null; }
  const all = text.split(' ').map(Number), [root, count] = all, first = 2 + count;
  const bytes = /^[\0-\x7f]*$/.test(code) ? null : ENCODER.encode(code);
  const node = (i) => {
    if (i < 0) return null;
    const at = first + i * 8, [k, f, s, e, a, b, c, d] = all.slice(at, at + 8);
    return { k, f, s, e, a, b, c, d };
  };
  const list = (at) => (at < 0 ? [] : all.slice(3 + at, 3 + at + all[2 + at]).map(node));
  return {
    root: node(root), node, list,
    children: (n) => [...(NODES[n.k] ?? '')].map((key) => node(n[key])).concat([...(LISTS[n.k] ?? '')].flatMap((key) => list(n[key]))).filter(Boolean),
    text: (s, e) => (bytes ? DECODER.decode(bytes.subarray(s, e)) : code.slice(s, e)),
    get size() { return bytes?.length ?? code.length; },
  };
};

const isFunction = ({ k }) => k === FUNCTION || k === ARROW;
// The names in what stands left of a declaration's `=`
const namesIn = (tree, pattern) => {
  switch (pattern?.k) {
    case IDENT: return [tree.text(pattern.s, pattern.e)];
    case ARRAY: case OBJECT: return tree.list(pattern.a).flatMap((one) => namesIn(tree, one));
    case PROPERTY: return namesIn(tree, tree.node(pattern.b >= 0 ? pattern.b : pattern.a));
    case SPREAD: case ASSIGN: return namesIn(tree, tree.node(pattern.a));
    default: return [];
  }
};

// Code with `await` outside of functions becomes one that a script can have: an async function that is
// called, with its declarations before it, so that the lines after this one know them. The last
// expression is its value. Null if there is no need.
const withAwait = (code) => {
  const tree = parse(code);
  if (!tree) return null;
  let awaits = false, returns = false;
  const before = [], changes = []; // [from, to, text]
  const declare = (word, names) => { if (names.length) before.push(`${word} ${names.join(', ')}; `); };
  const statements = tree.list(tree.root.a);
  const assignments = (n) => {
    const parts = tree.list(n.a).map((one) => {
      const pattern = tree.node(one.a), value = tree.node(one.b);
      return `(${tree.text(pattern.s, pattern.e)} = ${value ? edited(value.s, value.e) : 'undefined'})`;
    });
    return `void ${parts.length === 1 ? parts[0] : `(${parts.join(', ')})`}`;
  };
  const visit = (n, top, parent) => {
    if (n.k === AWAIT || (n.k === FOR_OF && n.f & ASYNC)) awaits = true;
    if (n.k === RETURN) returns = true;
    if (isFunction(n)) return;
    if (n.k === CLASS && !top) { for (const one of tree.children(n)) visit(one, false, n); return; }
    if (n.k === FUNCTION_STATEMENT) {
      if (top) {
        const inner = tree.node(n.a), name = tree.node(inner.a), text = tree.text(name.s, name.e);
        declare('var', [text]);
        changes.push([n.s, n.s, `this.${text} = ${text}; `]);
      }
      return;
    }
    if (n.k === CLASS_STATEMENT && top) {
      const name = tree.node(tree.node(n.a).a), text = tree.text(name.s, name.e);
      declare('let', [text]);
      changes.push([n.s, n.s, `${text}=`], [n.e, n.e, ';']);
    }
    for (const one of tree.children(n)) visit(one, false, n);
    if (n.k === DECLARE && (top || n.f === VAR)) {
      const parts = tree.list(n.a);
      declare(n.f === VAR ? 'var' : 'let', parts.flatMap((one) => namesIn(tree, tree.node(one.a))));
      const inHead = parent && (parent.k === FOR_IN || parent.k === FOR_OF) && tree.node(parent.a).s === n.s;
      const pattern = tree.node(parts[0].a), ends = tree.text(n.e - 1, n.e) === ';';
      changes.push([n.s, n.e, () => (inHead ? tree.text(pattern.s, pattern.e) : `${assignments(n)}${ends ? ';' : ''}`)]);
    }
  };
  // The text from one place to another with the changes in it
  const edited = (from, to) => {
    let text = '', at = from;
    for (const [s, e, now] of changes.filter(([s, e]) => s >= from && e <= to && !(s === from && e === to && typeof now === 'function' && inside.has(now))).sort((a, b) => a[0] - b[0] || b[1] - a[1])) {
      if (s < at) continue; // in one that is done already
      text += tree.text(at, s) + (typeof now === 'function' ? now() : now);
      at = e;
    }
    return text + tree.text(at, to);
  };
  const inside = new Set();
  for (const one of statements) visit(one, true, null);
  if (!awaits || returns) return null;
  const last = statements.at(-1);
  if (last?.k === EXPRESSION) {
    const value = tree.node(last.a);
    changes.push([last.s, last.s, 'return { __proto__: null, value: ('], [value.e, value.e, ') }']);
  }
  return `${before.join('')}(async () => { ${edited(0, tree.size)}\n})()`;
};

// ---- Completion
const EFFECTS = new Set([FOR_IN, FOR_OF, CALL, ASSIGN, UPDATE, TAGGED]);
// The last part of the code that names something whose members one may want: `a.b.` of `if (x) a.b.`.
// Null if there is none, or if finding out could change something.
const target = (code) => {
  if (!code) return null;
  if (code.endsWith('?.')) { const found = target(code.slice(0, -2)); return found && `${found}?.`; }
  if (code.endsWith('.')) { const found = target(code.slice(0, -1)); return found && `${found}.`; }
  const tree = parse(code);
  if (!tree) {
    const words = code.split(' ');
    return words.length > 1 ? target(words.at(-1)) : null;
  }
  const last = tree.list(tree.root.a).at(-1), again = (n) => (n ? target(tree.text(n.s, n.e)) : null);
  if (!last || last.k === BLOCK) return null;
  if (last.k === DECLARE) return again(tree.node(tree.list(last.a).at(-1).b));
  const value = last.k === EXPRESSION ? tree.node(last.a) : null;
  if (value && !(value.f & PAREN)) {
    if (value.k === ASSIGN || value.k === BINARY) return again(tree.node(value.b));
    if (value.k === UNARY || value.k === NEW) return again(tree.node(value.a));
  }
  const harmless = (n) => !EFFECTS.has(n.k) && !(isFunction(n) ? false : tree.children(n).some((one) => !harmless(one)));
  return harmless(last) ? tree.text(last.s, last.e) : null;
};
// `a.b[c].d` as its steps: the first is a piece of code, each other `{ name }` or `{ code }`. Null for others.
const steps = (code) => {
  const tree = parse(`(${code})`), only = tree?.list(tree.root.a); // in brackets, as a string alone would be a directive
  if (only?.length !== 1 || only[0].k !== EXPRESSION) return null;
  const found = [];
  let n = tree.node(only[0].a);
  for (; n.k === MEMBER || n.k === INDEX; n = tree.node(n.a)) {
    const by = tree.node(n.b);
    found.unshift(n.k === MEMBER ? { name: tree.text(by.s, by.e) } : { code: tree.text(by.s, by.e) });
  }
  return { first: tree.text(n.s, n.e), isName: n.k === IDENT || n.k === THIS, rest: found };
};

// `import a, { b as c } from 'd'` as `await import()`
const asDynamicImport = (code) => {
  const tree = parse(code);
  if (!tree) return '';
  return tree.list(tree.root.a).filter(({ k }) => k === IMPORT).map((one) => {
    const from = tree.node(one.b), call = `await import(${JSON.stringify(tree.text(from.s, from.e).slice(1, -1))});`;
    const parts = tree.list(one.a).map((part) => { const [name, mine] = [tree.node(part.a), tree.node(part.b)].map((n) => n && tree.text(n.s, n.e)); return { name, mine, isDefault: !!(part.f & DEFAULT) }; });
    if (!parts.length) return call;
    if (parts.length === 1 && !parts[0].isDefault && (parts[0].name === '*' || parts[0].name === null)) return `const ${parts[0].mine} = ${call}`;
    return `const { ${parts.map(({ name, mine, isDefault }) => (isDefault ? `default: ${mine}` : name === mine || !name ? mine : `${name}: ${mine}`)).join(', ')} } = ${call}`;
  }).join('');
};

// ---- Colours for the line that is typed
const KEYWORDS = new Set('await async break case catch class const continue debugger default delete do else extends finally for function if in instanceof let new of return static super switch this throw try typeof var void while with yield'.split(' '));
const COLOUR = { special: 36, number: 33, boolean: 33, undefined: 90, null: 1, string: 32, symbol: 32, date: 35, regexp: 31, module: 4 }, OFF = { 1: 22, 4: 24 };
const TOKEN = /(\/\/.*|\/\*[\s\S]*?(?:\*\/|$))|("(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'|`(?:[^`\\]|\\[\s\S])*`)|(\.?[\p{ID_Start}$_#][\p{ID_Continue}$\u200c\u200d]*)|((?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.[\d_]*)?(?:[eE][+-]?\d+)?|\.\d[\d_]*(?:[eE][+-]?\d+)?)n?)|(\/(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[a-z]*)|([\])}])|(\s+)|([\s\S])/gu;
const coloured = (code) => {
  let result = '', value = false; // whether a value ended just now: a slash divides then
  TOKEN.lastIndex = 0;
  for (let found; TOKEN.lastIndex < code.length && (found = TOKEN.exec(code));) {
    let [text, comment, string, name, number, regex, close, space] = found, style;
    if (regex && value) { text = '/'; TOKEN.lastIndex = found.index + 1; regex = undefined; }
    if (comment) style = 'undefined';
    else if (string) style = 'string';
    else if (number) style = 'number';
    else if (regex) style = 'regexp';
    else if (name) style = KEYWORDS.has(name) ? 'special' : { true: 'boolean', false: 'boolean', null: 'null', undefined: 'undefined', NaN: 'number', Infinity: 'number', Symbol: 'symbol', Date: 'date', import: 'module', export: 'module' }[name];
    if (!space && !comment) value = !!(string || number || regex || close || (name && (!KEYWORDS.has(name) || name === 'this' || name === 'super')));
    const by = style && COLOUR[style];
    result += by ? `\x1b[${by}m${text}\x1b[${OFF[by] ?? 39}m` : text;
  }
  return result;
};
module.exports = { parse, withAwait, target, steps, asDynamicImport, coloured };
