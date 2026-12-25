// Values as text, written the way Node writes them.
const kindOf = __bao_kind;
const inspectDefaults = Object.seal({
  showHidden: false, depth: 2, colors: false, customInspect: true, showProxy: false, maxArrayLength: 100, maxStringLength: 10000, breakLength: 80, compact: 3, sorted: false, getters: false, numericSeparator: false,
});

// ---- Text
const IDENTIFIER = /^[A-Za-z_]\w*$/;
const ESCAPED = /[\0-\x1f\\\x7f-\x9f]|\p{Surrogate}/gu, SHORT = { '\b': '\\b', '\t': '\\t', '\n': '\\n', '\f': '\\f', '\r': '\\r', '\\': '\\\\' };
const escapeOne = (c) => SHORT[c] ?? (c < '\u0100' ? `\\x${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}` : `\\u${c.charCodeAt(0).toString(16)}`);
const quote = (text) => {
  const mark = !text.includes("'") ? "'" : !text.includes('"') ? '"' : !text.includes('`') && !text.includes('${') ? '`' : "'";
  text = text.replace(ESCAPED, escapeOne);
  return mark + (mark === "'" ? text.replaceAll("'", "\\'") : text) + mark;
};
// Colours and other commands for a terminal.
const TERMINAL = /(?:\x1b\][\s\S]*?(?:\x07|\x1b\\|\x9c))|[\x1b\x9b][[\]()#;?]*(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]/g;
const withoutColors = (text) => (text.includes('\x1b') || text.includes('\x9b') ? text.replace(TERMINAL, '') : text);
// How many columns a terminal needs for it.
const WIDE = /[\u1100-\u115f\u2329\u232a\u2e80-\u303e\u3040-\u3247\u3250-\u4dbf\u4e00-\ua4c6\ua960-\ua97c\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6b\uff01-\uff60\uffe0-\uffe6\u{1b000}-\u{1b2ff}\u{1f200}-\u{1f251}\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}/u;
const EMPTY = /^[\0-\x1f\x7f-\x9f\p{Mn}\p{Me}\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]*$/u;
const widthOf = (text, colors = true) => {
  if (colors) text = withoutColors(text);
  if (/^[ -~]*$/.test(text)) return text.length;
  let width = 0;
  for (const { segment } of new Intl.Segmenter().segment(text.normalize('NFC'))) width += EMPTY.test(segment) ? 0 : WIDE.test(segment) || /\p{Emoji}\ufe0f/u.test(segment) ? 2 : 1;
  return width;
};

// ---- Colours
const inspectColors = { __proto__: null };
for (const [name, on, off] of [
  ['reset', 0, 0], ['bold', 1, 22], ['dim', 2, 22], ['italic', 3, 23], ['underline', 4, 24], ['blink', 5, 25], ['inverse', 7, 27], ['hidden', 8, 28], ['strikethrough', 9, 29], ['doubleunderline', 21, 24],
  ...['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'].map((name, i) => [name, 30 + i, 39]),
  ...['Black', 'Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan', 'White'].map((name, i) => [`bg${name}`, 40 + i, 49]),
  ['framed', 51, 54], ['overlined', 53, 55], ['gray', 90, 39],
  ...['red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'].map((name, i) => [`${name}Bright`, 91 + i, 39]), ['bgGray', 100, 49],
  ...['Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan', 'White'].map((name, i) => [`bg${name}Bright`, 101 + i, 49]),
]) inspectColors[name] = [on, off];
for (const [name, ...others] of [
  ['gray', 'grey', 'blackBright'], ['bgGray', 'bgGrey', 'bgBlackBright'], ['dim', 'faint'], ['strikethrough', 'crossedout', 'strikeThrough', 'crossedOut'], ['hidden', 'conceal'], ['inverse', 'swapColors', 'swapcolors'], ['doubleunderline', 'doubleUnderline'],
]) for (const other of others) Object.defineProperty(inspectColors, other, { get() { return this[name]; }, set(value) { this[name] = value; }, configurable: true });
const plainText = (text) => text;
const colored = (text, kind) => {
  const style = inspectStyles[kind], color = style === undefined ? undefined : inspectColors[style];
  return color ? `\x1b[${color[0]}m${text}\x1b[${color[1]}m` : typeof style === 'function' ? style(text) : text;
};
// A regular expression, whose groups get a colour for each level.
const GROUP_COLORS = ['green', 'red', 'yellow', 'cyan', 'magenta'];
const coloredRegExp = (text) => {
  const names = coloredRegExp.colors?.length > 0 ? coloredRegExp.colors : GROUP_COLORS, palette = names.map((name) => inspectColors[name]).filter(Boolean), end = text.lastIndexOf('/');
  let out = '', level = 0, inClass = false;
  const put = (part, up = 0) => { const [on, off] = palette[(level + up) % palette.length] ?? palette[0]; out += `\x1b[${on}m${part}\x1b[${off}m`; };
  if (!palette.length) return text;
  put('/');
  level = 1;
  const parts = /\\(?:u\{([^}]*)\}|[pP]\{([^}]*)\}|k<([^>]*)>|x.{0,2}|\d+|[\s\S])|\((?:\?(?:<([^=!>][^>]*)>|<?[=!]|:)?)?|\{(\d*)(,?)(\d*)\}?|[\s\S]/gy;
  parts.lastIndex = 1;
  for (let match; parts.lastIndex < end && (match = parts.exec(text));) {
    const [part, point, property, group, name, least, comma, most] = match, inner = point ?? property ?? group;
    if (inner !== undefined) {
      const at = part.indexOf(inner, 3), down = group === undefined || inClass ? 0 : 1;
      level -= down; put(part.slice(0, at)); put(inner, 1); put(part.slice(at + inner.length)); level += down;
    } else if (inClass) {
      if (part === ']') { level--; put(part); inClass = false; } else if (part[0] === '\\') put(part);
      else for (const [i, one] of [...part].entries()) put(one, one === '-' && !i && text[match.index - 1] !== '[' && text[match.index + 1] !== ']' ? 1 : 0);
    } else if (part === '[') { put(part); level++; inClass = true; } else if (part[0] === '(') {
      put('(');
      if (name !== undefined) { put('?<'); put(name, 1); put('>'); } else if (part.length > 2) put(part.slice(1)); else if (part.length === 2) put('?', 1);
      level++;
    } else if (part === ')') { level--; put(part); } else if (part[0] === '\\') put(part, 1);
    else if (part[0] === '{') {
      if (!least && !comma) { put('{', 1); parts.lastIndex = match.index + 1; continue; }
      put('{');
      level++;
      if (least) put(least, 1);
      if (comma) put(',');
      if (most) put(most, 1);
      level--;
      if (part.endsWith('}')) put('}'); else level++;
      if (text[parts.lastIndex] === '?') { put('?', 3); parts.lastIndex++; }
    } else put(part, /[|+*?,^$]/.test(part) ? 3 : part === '.' ? 2 : 1);
  }
  level = 0;
  put('/');
  level = 1;
  if (end + 1 < text.length) put(text.slice(end + 1));
  return out;
};
coloredRegExp.colors = [...GROUP_COLORS];
const inspectStyles = {
  __proto__: null, special: 'cyan', number: 'yellow', bigint: 'yellow', boolean: 'yellow', undefined: 'grey', null: 'bold', string: 'green', symbol: 'green', date: 'magenta', regexp: coloredRegExp, module: 'underline',
};

// ---- Primitive values
const grouped = (digits) => digits.replace(/\B(?=(?:\d{3})+(?!\d))/g, '_');
const numberText = (value, separated) => {
  const text = Object.is(value, -0) ? '-0' : String(value);
  if (!separated || !Number.isFinite(value) || text.includes('e')) return text;
  const [whole, part] = text.split('.');
  return grouped(whole) + (part === undefined ? '' : `.${part.replace(/\d{3}(?=\d)/g, '$&_')}`);
};
const bigintText = (value, separated) => `${separated ? grouped(String(value)) : value}n`;
const showPrimitive = (ctx, value, style = ctx.stylize) => {
  switch (typeof value) {
    case 'string': {
      let more = '';
      if (value.length > ctx.maxStringLength) {
        const left = value.length - ctx.maxStringLength;
        more = `... ${left} more character${left > 1 ? 's' : ''}`;
        value = value.slice(0, ctx.maxStringLength);
      }
      if (ctx.compact !== true && value.length > 16 && value.length > ctx.breakLength - ctx.indentation - 4) return value.split(/(?<=\n)/).map((line) => style(quote(line), 'string')).join(` +\n${' '.repeat(ctx.indentation + 2)}`) + more;
      return style(quote(value), 'string') + more;
    }
    case 'number': return style(numberText(value, ctx.numericSeparator), 'number');
    case 'bigint': return style(bigintText(value, ctx.numericSeparator), 'bigint');
    case 'symbol': return style(Symbol.prototype.toString.call(value), 'symbol');
    default: return style(String(value), typeof value);
  }
};

// ---- Names of classes
const BUILT_IN = new Set([...Object.getOwnPropertyNames(globalThis).filter((name) => /^[A-Z][a-zA-Z\d]+$/.test(name)), 'URLSearchParams', 'URL', 'Blob', 'File', 'FormData', 'Headers', 'Request', 'Response', 'WebSocket', 'Worker', 'Buffer']);
const PROTOTYPES = new Map([
  Array, ArrayBuffer, Function, Map, Set, Object, Object.getPrototypeOf(Uint8Array), RegExp, Date, DataView, Error, AggregateError, RangeError, TypeError, Boolean, Number, String, Promise, WeakMap, WeakSet,
].map((Class) => [Class.prototype, Class]));
const isOf = (value, Class) => { try { return value instanceof Class; } catch { return false; } };
const classNameOf = (value, ctx, level, inherited) => {
  let first;
  for (let proto = value; proto !== null; proto = Object.getPrototypeOf(proto), first === undefined && (first = proto)) {
    const known = PROTOTYPES.get(proto);
    if (known !== undefined && Function.prototype[Symbol.hasInstance].call(known, value)) {
      if (inherited && first !== proto) inheritedProperties(ctx, value, first ?? value, level, inherited);
      return known.name;
    }
    const Class = Object.getOwnPropertyDescriptor(proto, 'constructor')?.value;
    if (typeof Class === 'function' && Class.name !== '' && isOf(value, Class)) {
      if (inherited && (first !== proto || !BUILT_IN.has(Class.name))) inheritedProperties(ctx, value, first ?? value, level, inherited);
      return String(Class.name);
    }
  }
  if (first === null) return null;
  const own = kindOf(value) ?? 'Object';
  if (level > ctx.depth) return `${own} <Complex prototype>`;
  const above = classNameOf(first, ctx, level + 1, inherited);
  return `${own} <${above === null ? inspect(first, { ...ctx, customInspect: false, depth: -1 }) : above}>`;
};
// What a program's own classes put on their prototypes, up to three of them.
const inheritedProperties = (ctx, main, from, level, out) => {
  const seen = new Set();
  let keys = [];
  for (let depth = 0; depth < 3; depth++) {
    if (depth || main === from) {
      from = Object.getPrototypeOf(from);
      if (from === null) return;
      const Class = Object.getOwnPropertyDescriptor(from, 'constructor')?.value;
      if (typeof Class === 'function' && BUILT_IN.has(Class.name)) return;
    }
    for (const key of keys) seen.add(key);
    keys = Reflect.ownKeys(from);
    ctx.seen.push(main);
    for (const key of keys) {
      if (key === 'constructor' || Object.hasOwn(main, key) || seen.has(key)) continue;
      const property = Object.getOwnPropertyDescriptor(from, key);
      if (typeof property.value === 'function') continue;
      const text = showProperty(ctx, from, level, key, false, property, main);
      out.push(ctx.colors ? `\x1b[2m${text}\x1b[22m` : text);
    }
    ctx.seen.pop();
  }
};
const prefixOf = (name, tag, usual, size = '') => {
  if (name === null) return `[${usual}${size}: null prototype] ${tag !== '' && usual !== tag ? `[${tag}] ` : ''}`;
  return tag !== '' && name !== tag.slice(tag.lastIndexOf('.') + 1) ? `${name}${size} [${tag}] ` : `${tag !== '' ? tag : name}${size} `;
};

// ---- Functions
const functionBase = (ctx, value, name, tag) => {
  const source = Function.prototype.toString.call(value);
  if (/^class\b/.test(source) && source.endsWith('}')) {
    const above = name === null ? '[null prototype]' : Object.getPrototypeOf(value)?.name;
    return `[class ${(Object.hasOwn(value, 'name') && value.name) || '(anonymous)'}${name !== 'Function' && name !== null ? ` [${name}]` : ''}${tag !== '' && name !== tag ? ` [${tag}]` : ''}${above ? ` extends ${above}` : ''}]`;
  }
  const own = Object.prototype.toString.call(value).slice(8, -1), type = /^(?:Async)?(?:Generator)?Function$/.test(tag || own) ? tag || own : 'Function';
  let text = `[${type}${name === null ? ' (null prototype)' : ''}`;
  text += value.name === '' ? ' (anonymous)]' : `: ${typeof value.name === 'string' ? value.name : show(ctx, value.name, 0)}]`;
  if (name !== type && name !== null) text += ` ${name}`;
  return tag !== '' && name !== tag ? `${text} [${tag}]` : text;
};

// ---- Errors
// The engine gives only the callers, as `name@file:line:column`; Node's stacks begin with the error itself.
const FRAME = /^(?:(.*?)@)?((?:.*:\d+:\d+)|\[native code\]|)$/;
const frameLine = (line) => {
  const [, name = '', place] = FRAME.exec(line), called = / code$/.test(name) ? '' : name;
  return `    at ${!place ? name || '<anonymous>' : called ? `${called} (${place === '[native code]' ? 'native' : place})` : place}`;
};
const errorTitle = (error) => {
  const own = Object.getOwnPropertyDescriptor(error, 'toString');
  return typeof own?.value === 'function' && !own.enumerable ? `${error}` : Error.prototype.toString.call(error);
};
const stackOf = (ctx, error) => {
  let stack;
  try { ({ stack } = error); } catch { /* a getter of the program's */ }
  if (!stack) return errorTitle(error);
  if (typeof stack !== 'string') {
    ctx.seen.push(error);
    ctx.indentation += 4;
    const text = show(ctx, stack, 0);
    ctx.indentation -= 4;
    ctx.seen.pop();
    return `${errorTitle(error)}\n    ${text}`;
  }
  const lines = stack.split('\n');
  return kindOf(error) === 'Error' && lines.every((line) => FRAME.test(line) || / code$/.test(line)) ? `${errorTitle(error)}\n${lines.map(frameLine).join('\n')}` : stack;
};
// Where four lines or more of `lines` are also in `others`: [how many, from where].
const sameLines = (lines, others) => {
  for (let i = 0; i < lines.length - 3; i++) {
    const at = others.indexOf(lines[i]);
    if (at < 0) continue;
    let count = 1;
    while (i + count < lines.length && at + count < others.length && lines[i + count] === others[at + count]) count++;
    if (count > 3) return [count, i];
  }
  return [0, 0];
};
// The lines of a function that calls itself come again and again: only the first ones stay.
const collapse = (ctx, lines) => {
  const places = new Map(), out = [];
  for (const [i, line] of lines.entries()) places.has(line) ? places.get(line).push(i) : places.set(line, [i]);
  if (lines.length - places.size <= 3) return lines;
  for (let i = 0; i < lines.length; i++) {
    let best = 0, period = 0;
    const next = places.get(lines[i]);
    for (const at of next.slice(next.indexOf(i) + 1, next.indexOf(i) + 21)) {
      const size = at - i;
      let times = 0;
      for (let from = at; from + size <= lines.length; from += size, times++) { let same = 0; while (same < size && lines[i + same] === lines[from + same]) same++; if (same < size) break; }
      if (size * times > best) [best, period] = [size * times, size];
    }
    if (best < 3) { out.push(lines[i]); continue; }
    const times = best / period;
    out.push(...lines.slice(i, i + period), ctx.stylize(`    ... collapsed ${best} duplicate lines matching above ${times > 1 ? `${period} lines ${times} times...` : 'lines ...'}`, 'undefined'));
    i += period + best - 1;
  }
  return out;
};
const stackLines = (ctx, error, text) => {
  let lines = text.split('\n'), cause;
  try { ({ cause } = error); } catch { /* a getter of the program's */ }
  if (cause !== null && cause !== undefined && isError(cause)) {
    const [, ...others] = stackOf(ctx, cause).split(/\n(?= {4}at)/), [count, from] = sameLines(lines, others.join('\n').split('\n'));
    if (count) lines.splice(from + 1, count - 2, ctx.stylize(`    ... ${count - 2} lines matching cause stack trace ...`, 'undefined'));
  }
  return lines.length > 10 ? collapse(ctx, lines) : lines;
};
const isError = (value) => kindOf(value) === 'Error' || isOf(value, Error);
// The name of the error's class goes in front, where the text has only that of the class it extends.
const withClass = (stack, className, name, tag) => {
  const prefix = (usual) => prefixOf(className, tag, usual).slice(0, -1);
  if (typeof name !== 'string') return stack.replace(`${name}`, () => `${name} [${prefix('Error')}]`);
  let { length } = name;
  if (className !== null && !(name.endsWith('Error') && stack.startsWith(name) && (stack.length === length || stack[length] === ':' || stack[length] === '\n' || stack.startsWith(' [', length)))) return stack;
  let usual = 'Error';
  if (className === null) {
    const start = /^([A-Z][a-z_ A-Z0-9[\]()-]+)(?::|\n {4}at)/.exec(stack) ?? /^([a-z_A-Z0-9-]*Error)$/.exec(stack);
    ({ length } = usual = start?.[1] ?? '');
    usual ||= 'Error';
  }
  const full = prefix(usual);
  if (name === full) return stack;
  return full.includes(name) ? (length ? full + stack.slice(length) : `${full}: ${stack}`) : `${full} [${name}]${stack.slice(length)}`;
};
const coloredLine = (ctx, line, folders) => {
  if (/^ {4}at (?:[^/\\(]+ \(|)(?:node|bao):.+:\d+:\d+\)?$|\(native\)$/.test(line)) return ctx.stylize(line, 'undefined');
  line = line.replace(/([\\/]node_modules[\\/])(@[^\\/]+[\\/][^\\/]+|[^\\/]+)/g, (_, before, name) => before + ctx.stylize(name, 'module'));
  for (const folder of folders) {
    let at = line.indexOf(folder);
    if (at < 0) continue;
    let end = at + folder.length + 1, last = line.length;
    if (line[at - 1] === '(') { at--; if (line.endsWith(')')) last--; }
    return line.slice(0, at) + ctx.stylize(line.slice(at, end), 'undefined') + line.slice(end, last) + (last < line.length ? ctx.stylize(')', 'undefined') : '');
  }
  return line;
};
const showError = (ctx, error, className, tag, keys) => {
  let stack;
  try { stack = stackOf(ctx, error); } catch { return Object.prototype.toString.call(error); }
  const read = (key) => { try { return { value: error[key] }; } catch { return undefined; } }, message = read('message'), name = read('name');
  const drop = (key) => { const at = keys.indexOf(key); if (at >= 0) keys.splice(at, 1); };
  if (!ctx.showHidden) {
    drop('stack');
    for (const [key, given] of [['message', message], ['name', name]]) if (given && (typeof given.value !== 'string' || stack.includes(given.value))) drop(key);
  }
  if (kindOf(error) === 'Error') for (const key of ['line', 'column', 'sourceURL']) if (!Object.prototype.propertyIsEnumerable.call(error, key) || !ctx.showHidden) drop(key); // the engine's own
  for (const key of ['cause', 'errors', 'error', 'suppressed']) if (Object.hasOwn(error, key) && !keys.includes(key) && (key !== 'errors' || Array.isArray(read('errors')?.value))) keys.push(key);
  stack = withClass(stack, className, name?.value ?? 'Error', tag);
  const text = message?.value, at = text ? stack.indexOf(text) : -1, start = stack.indexOf('\n    at', at < 0 ? 0 : at + text.length);
  if (start < 0) stack = `[${stack}]`;
  else {
    let lines = stackLines(ctx, error, stack.slice(start + 1));
    if (ctx.colors) {
      const folders = [];
      try { const folder = process.cwd(); folders.push(`file://${folder}`, folder); } catch { /* it is gone */ }
      lines = lines.map((line) => coloredLine(ctx, line, folders));
    }
    stack = `${stack.slice(0, start)}\n${lines.join('\n')}`;
  }
  return ctx.indentation ? stack.replaceAll('\n', `\n${' '.repeat(ctx.indentation)}`) : stack;
};

// ---- What is in an object
const moreItems = (count) => `... ${count} more item${count > 1 ? 's' : ''}`;
const emptyItems = (ctx, count) => ctx.stylize(`<${count} empty item${count > 1 ? 's' : ''}>`, 'undefined');
const deeper = (ctx, run, by = 2) => { ctx.indentation += by; const out = run(); ctx.indentation -= by; return out; };
const limited = (ctx, size, list) => {
  const most = Math.min(Math.max(0, ctx.maxArrayLength), size), out = list(most);
  if (size > most) out.push(moreItems(size - most));
  return out;
};
const arrayItems = (ctx, value, level) => {
  const most = Math.min(Math.max(0, ctx.maxArrayLength), value.length), out = [];
  let i = 0;
  for (; i < most; i++) {
    const property = Object.getOwnPropertyDescriptor(value, i);
    if (property === undefined) break;
    out.push(showProperty(ctx, value, level, i, true, property));
  }
  if (i < most) { // with holes: go by the keys that there are
    const keys = Object.keys(value);
    for (let at = i; at < keys.length && out.length < most; at++) {
      const index = +keys[at];
      if (String(index) !== keys[at] || !(index >= 0 && index < 2 ** 32 - 1 && Number.isInteger(index))) break;
      if (index !== i) { out.push(emptyItems(ctx, index - i)); i = index; if (out.length >= most) break; }
      out.push(showProperty(ctx, value, level, keys[at], true));
      i++;
    }
    if (i < value.length && out.length < most) { out.push(emptyItems(ctx, value.length - i)); return out; }
  }
  if (i < value.length) out.push(moreItems(value.length - i));
  return out;
};
const listItems = (ctx, all, level, size = all.size) => limited(ctx, size, (most) => deeper(ctx, () => {
  const out = [];
  if (most) for (const one of all) { out.push(show(ctx, one, level)); if (out.length >= most) break; }
  return out;
}));
const mapItems = (ctx, all, level) => limited(ctx, all.size, (most) => deeper(ctx, () => {
  const out = [];
  if (most) for (const [key, one] of all) { out.push(`${show(ctx, key, level)} => ${show(ctx, one, level)}`); if (out.length >= most) break; }
  return out;
}));
const bufferItems = (ctx, value) => {
  let bytes;
  try { if (value.detached) throw value; bytes = new Uint8Array(value); } catch { return [ctx.stylize('(detached)', 'special')]; }
  const most = Math.min(Math.max(0, ctx.maxArrayLength), bytes.length), left = bytes.length - most;
  const text = Array.from(bytes.subarray(0, most), (byte) => byte.toString(16).padStart(2, '0')).join(' ');
  return [`${ctx.stylize('[Uint8Contents]', 'special')}: <${text}${left ? ` ... ${left} more byte${left > 1 ? 's' : ''}` : ''}>`];
};
const promiseItems = (ctx, value, level) => {
  const [, state, result] = __bao_inside(value);
  if (state === 0) return [ctx.stylize('<pending>', 'special')];
  const text = deeper(ctx, () => show(ctx, result, level));
  return [state === 2 ? `${ctx.stylize('<rejected>', 'special')} ${text}` : text];
};
const moduleItems = (ctx, value, level, keys) => keys.splice(0).map((key) => {
  try { return showProperty(ctx, value, level, key, false); } catch (error) {
    if (!(error instanceof ReferenceError)) throw error;
    const text = showProperty(ctx, { [key]: '' }, level, key, false);
    return text.slice(0, text.lastIndexOf(' ') + 1) + ctx.stylize('<uninitialized>', 'special');
  }
});
const keysOf = (value, hidden) => {
  if (hidden) return Reflect.ownKeys(value);
  let keys;
  try { keys = Object.keys(value); } catch { keys = Object.getOwnPropertyNames(value); } // a module that has not run yet
  for (const key of Object.getOwnPropertySymbols(value)) if (Object.prototype.propertyIsEnumerable.call(value, key)) keys.push(key);
  return keys;
};
// The indexes of a long array would take most of the time, and are not needed.
const otherKeys = (value, hidden) => {
  const keys = __bao_names(value) ?? [];
  return hidden ? keys : keys.filter((key) => Object.prototype.propertyIsEnumerable.call(value, key));
};
const showProperty = (ctx, value, level, key, item, property = Object.getOwnPropertyDescriptor(value, key), self = value) => {
  const { stylize } = ctx, special = (text) => stylize(text, 'special'), { get, set } = property;
  let text, space = ' ';
  if (property.value !== undefined) {
    const by = ctx.compact !== true || item ? 2 : 3;
    ctx.indentation += by;
    text = show(ctx, property.value, level);
    if (by === 3 && ctx.breakLength < widthOf(text, ctx.colors)) space = `\n${' '.repeat(ctx.indentation)}`;
    ctx.indentation -= by;
  } else if (get !== undefined) {
    const label = set !== undefined ? 'Getter/Setter' : 'Getter';
    if (ctx.getters === true || (ctx.getters && ctx.getters === (set === undefined ? 'get' : 'set'))) {
      ctx.indentation += 2;
      try {
        const got = Reflect.apply(get, self, []);
        text = got !== null && (typeof got === 'object' || typeof got === 'function') ? `${special(`[${label}]`)} ${show(ctx, got, level)}` : `${special(`[${label}:`)} ${got === null ? stylize('null', 'null') : showPrimitive(ctx, got)}${special(']')}`;
      } catch (error) { text = `${special(`[${label}:`)} <Inspection threw (${show(ctx, error, level)})>${special(']')}`; }
      ctx.indentation -= 2;
    } else text = special(`[${label}]`);
  } else text = set !== undefined ? special('[Setter]') : stylize('undefined', 'undefined');
  if (item) return text;
  let name;
  if (typeof key === 'symbol') name = stylize(Symbol.prototype.toString.call(key).replace(ESCAPED, escapeOne).replaceAll("'", "\\'"), 'symbol');
  else name = key === '__proto__' ? "['__proto__']" : IDENTIFIER.test(key) ? stylize(key, 'name') : stylize(quote(String(key)), 'string');
  return `${property.enumerable === false ? `[${name}]` : name}:${space}${text}`;
};

// ---- Lines
// Many short items of an array go in columns.
const columnsOf = (ctx, items, value) => {
  const count = ctx.maxArrayLength < items.length ? items.length - 1 : items.length, lengths = items.slice(0, count).map((item) => widthOf(item, ctx.colors));
  let total = 0, longest = 0;
  for (const length of lengths) { total += length + 2; if (length > longest) longest = length; }
  const wide = longest + 2;
  if (wide * 3 + ctx.indentation >= ctx.breakLength || !(total / wide > 5 || longest <= 6)) return items;
  const typical = Math.max(wide - 3 - Math.sqrt(wide - total / items.length), 1);
  const columns = Math.min(Math.round(Math.sqrt(2.5 * typical * count) / typical), Math.floor((ctx.breakLength - ctx.indentation) / wide), ctx.compact * 4, 15);
  if (columns <= 1) return items;
  const widths = Array.from({ length: columns }, (_, c) => { let most = 0; for (let i = c; i < count; i += columns) if (lengths[i] > most) most = lengths[i]; return most + 2; });
  const numbers = value === undefined || items.every((_, i) => typeof value[i] === 'number' || typeof value[i] === 'bigint'), out = [];
  for (let from = 0; from < count; from += columns) {
    let line = '';
    for (let i = from; i < Math.min(from + columns, count); i++) {
      const last = i === Math.min(from + columns, count) - 1, colors = items[i].length - lengths[i], width = widths[i - from] + colors;
      line += last ? (numbers ? items[i].padStart(width - 2) : items[i]) : numbers ? `${items[i]}, `.padStart(width) : `${items[i]}, `.padEnd(width);
    }
    out.push(line);
  }
  if (count < items.length) out.push(items[count]);
  return out;
};
const fits = (ctx, items, start, base) => {
  if (base.includes('\n')) return false;
  if (ctx.breakLength === Infinity) return !items.some((item) => item.includes('\n'));
  let total = items.length + start;
  if (total + items.length > ctx.breakLength) return false;
  for (const item of items) { total += (ctx.colors ? withoutColors(item) : item).length; if (total > ctx.breakLength) return false; }
  return true;
};
const joined = (ctx, items, base, [open, close], list, level, value) => {
  const line = `\n${' '.repeat(ctx.indentation)}`;
  if (ctx.compact === true) {
    if (fits(ctx, items, 0, base)) return `${open}${base ? ` ${base}` : ''} ${items.join(', ')} ${close}`;
    return `${open}${base === '' && open.length === 1 ? ' ' : `${base ? ` ${base}` : ''}${line}  `}${items.join(`,${line}  `)} ${close}`;
  }
  const before = base ? `${base} ` : '';
  if (typeof ctx.compact === 'number' && ctx.compact >= 1) {
    const { length } = items;
    if (list && length > 6) items = columnsOf(ctx, items, value);
    // On one line if it fits, and only so many levels are inside it.
    if (ctx.deepest - level < ctx.compact && items.length === length && fits(ctx, items, length + ctx.indentation + open.length + base.length + 10, base)) {
      const text = items.join(', ');
      if (!text.includes('\n')) return `${before}${open} ${text} ${close}`;
    }
  }
  return `${before}${open}${line}  ${items.join(`,${line}  `)}${line}${close}`;
};

// ---- Objects
const inspectOptionsOf = (ctx, foreign) => {
  const { seen, circular, indentation, deepest, budget, given, ...options } = ctx;
  Object.assign(options, given);
  if (!foreign) return options;
  // Another context's code gets none of this one's objects.
  Object.setPrototypeOf(options, null);
  for (const key of Object.keys(options)) if (isObject(options[key])) delete options[key];
  options.stylize = Object.setPrototypeOf((value, kind) => { try { const text = `${ctx.stylize(value, kind)}`; return text; } catch { return value; } }, null);
  return options;
};
const show = (ctx, value, level, inView) => {
  if (value === null) return ctx.stylize('null', 'null');
  if (typeof value !== 'object' && typeof value !== 'function') return showPrimitive(ctx, value);
  const given = value;
  let proxies = 0;
  while (kindOf(value) === 'Proxy') { // looked into, so that none of its code runs
    const [, target, handler] = __bao_inside(value);
    if (ctx.showProxy) {
      if (target === null) return ctx.stylize('<Revoked Proxy>', 'special');
      if (level > ctx.depth && ctx.depth !== null) return ctx.stylize('Proxy [Array]', 'special');
      return joined(ctx, deeper(ctx, () => [show(ctx, target, level + 1), show(ctx, handler, level + 1)]), '', ['Proxy [', ']'], true, level + 1);
    }
    if (target === null) return inProxies(ctx, ctx.stylize('<Revoked Proxy>', 'special'), proxies);
    value = target;
    proxies++;
  }
  if (ctx.customInspect) {
    const custom = value[CUSTOM];
    if (typeof custom === 'function' && custom !== inspect && Object.getOwnPropertyDescriptor(value, 'constructor')?.value?.prototype !== value) {
      const answer = custom.call(given, ctx.depth === null ? null : ctx.depth - level, inspectOptionsOf(ctx, proxies !== 0 || !(given instanceof Object)), inspect);
      if (answer !== given) return typeof answer === 'string' ? answer.replaceAll('\n', `\n${' '.repeat(ctx.indentation)}`) : show(ctx, answer, level);
    }
  }
  if (ctx.seen.includes(value)) {
    ctx.circular ??= new Map();
    if (!ctx.circular.has(value)) ctx.circular.set(value, ctx.circular.size + 1);
    return ctx.stylize(`[Circular *${ctx.circular.get(value)}]`, 'special');
  }
  return inProxies(ctx, showObject(ctx, value, level, inView), proxies);
};
const inProxies = (ctx, text, count) => { for (; count; count--) text = `${ctx.stylize('Proxy(', 'special')}${text}${ctx.stylize(')', 'special')}`; return text; };
const BOXED = { Number: Number.prototype.valueOf, String: String.prototype.valueOf, Boolean: Boolean.prototype.valueOf, BigInt: BigInt.prototype.valueOf, Symbol: Symbol.prototype.valueOf };
const sizeOf = { Map: Object.getOwnPropertyDescriptor(Map.prototype, 'size').get, Set: Object.getOwnPropertyDescriptor(Set.prototype, 'size').get };
const typedName = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag).get;
const showObject = (ctx, value, level, inView) => {
  const { stylize, showHidden } = ctx, tooDeep = ctx.depth !== null && level > ctx.depth;
  let inherited = showHidden && !tooDeep ? [] : undefined;
  const name = classNameOf(value, ctx, level, inherited), kind = kindOf(value);
  if (!inherited?.length) inherited = undefined;
  let tag = '';
  try { tag = value[Symbol.toStringTag]; } catch { /* a getter of the program's */ }
  // One of its own is listed with the properties.
  if (typeof tag !== 'string' || (tag !== '' && (showHidden ? Object.hasOwn(value, Symbol.toStringTag) : Object.prototype.propertyIsEnumerable.call(value, Symbol.toStringTag)))) tag = '';
  let keys, base = '', open = '{', close = '}', list = false, items = () => [], extra = [];
  const bare = () => !keys.length && inherited === undefined, prefix = (usual, size) => prefixOf(name, tag, usual, size), usual = () => (name !== null ? '' : kind === undefined || kind === tag ? 'Object' : kind);
  const iterable = name === null || Symbol.iterator in value;

  if (iterable && Array.isArray(value)) {
    keys = otherKeys(value, showHidden);
    open = `${name !== 'Array' || tag !== '' ? prefix('Array', `(${value.length})`) : ''}[`;
    close = ']';
    if (!value.length && bare()) return `${open}]`;
    list = true;
    items = arrayItems;
  } else if (iterable && (kind === 'Set' || kind === 'Map')) {
    const size = sizeOf[kind].call(value);
    keys = keysOf(value, showHidden);
    open = `${prefix(kind, `(${size})`)}{`;
    if (!size && bare()) return `${open}}`;
    items = kind === 'Set' ? (_, all, inner) => listItems(ctx, name === null ? new Set(Set.prototype.values.call(all)) : all, inner, size) : (_, all, inner) => mapItems(ctx, name === null ? new Map(Map.prototype.entries.call(all)) : all, inner);
  } else if (iterable && kind === 'TypedArray') {
    const type = typedName.call(value), numbers = name === null ? new globalThis[type](value) : value, { length } = numbers;
    keys = otherKeys(value, showHidden);
    open = `${prefix(name === null ? type : '', `(${length})`)}[`;
    close = ']';
    if (!length && !keys.length && !showHidden) return `${open}]`;
    list = true;
    items = () => limited(ctx, length, (most) => Array.from({ length: most }, (_, i) => showPrimitive(ctx, numbers[i])));
    if (showHidden) { extra = ['BYTES_PER_ELEMENT', 'length', 'byteLength', 'byteOffset', 'buffer']; inView = true; }
  } else if (iterable && (kind === 'Map Iterator' || kind === 'Set Iterator')) {
    const [, pairs, ...rest] = __bao_inside(value);
    keys = keysOf(value, showHidden);
    open = `[${tag === kind || tag === '' ? '' : `${tag}] [`}${kind}] {`;
    if (pairs) {
      open = open.replace(/ Iterator\] \{$/, ' Entries] {');
      items = (_, all, inner) => limited(ctx, rest.length / 2, (most) => deeper(ctx, () => Array.from({ length: most }, (one, i) => joined(ctx, [show(ctx, rest[2 * i], inner), show(ctx, rest[2 * i + 1], inner)], '', ['[', ']'], true, inner))));
    } else items = (_, all, inner) => listItems(ctx, rest, inner, rest.length);
  } else {
    keys = keysOf(value, showHidden);
    if (typeof value === 'function') {
      base = functionBase(ctx, value, name, tag);
      if (bare()) return stylize(base, 'special');
    } else if (kind === 'Arguments') { open = '[Arguments] {'; if (name === 'Object') { if (bare()) return `${open}}`; } }
    else if (name === 'Object' && kind !== 'Error') {
      if (tag !== '') open = `${prefix('Object')}{`;
      if (bare()) return `${open}}`;
    } else if (kind === 'RegExp') {
      base = RegExp.prototype.toString.call(name !== null ? value : new RegExp(value));
      const before = prefix('RegExp');
      base = stylize(before === 'RegExp ' ? base : before + base, 'regexp');
      if (bare() || tooDeep) return base;
    } else if (kind === 'Date') {
      const before = prefix('Date');
      base = Number.isNaN(Date.prototype.getTime.call(value)) ? Date.prototype.toString.call(value) : Date.prototype.toISOString.call(value);
      if (before !== 'Date ') base = before + base;
      if (bare()) return stylize(base, 'date');
    } else if (isError(value)) {
      base = showError(ctx, value, name, tag, keys);
      if (bare()) return base;
    } else if (kind === 'ArrayBuffer' || kind === 'SharedArrayBuffer') {
      const before = prefix(kind);
      if (!inView) items = bufferItems;
      else if (bare()) return `${before}{ [byteLength]: ${showPrimitive({ ...ctx, numericSeparator: false }, value.byteLength)} }`;
      open = `${before}{`;
      extra = ['byteLength'];
    } else if (kind === 'DataView') { open = `${prefix(kind)}{`; extra = ['byteLength', 'byteOffset', 'buffer']; } else if (kind === 'Promise') { open = `${prefix(kind)}{`; items = promiseItems; } else if (kind === 'WeakSet' || kind === 'WeakMap') {
      open = `${prefix(kind)}{`;
      items = () => [stylize('<items unknown>', 'special')];
    } else if (kind === 'Module') { open = `${prefix(kind)}{`; items = moduleItems; } else if (kind in BOXED) {
      if (kind === 'String') keys.splice(0, value.length);
      base = `[${kind}${kind === name ? '' : ` (${name ?? 'null prototype'})`}: ${showPrimitive(ctx, BOXED[kind].call(value), plainText)}]${tag !== '' && tag !== name ? ` [${tag}]` : ''}`;
      if (bare()) return stylize(base, kind.toLowerCase());
    } else if (value instanceof URL && Object.getPrototypeOf(value) !== null && !tooDeep && isURL(value) && typeof value.href === 'string') {
      base = value.href;
      if (bare()) return base;
    } else {
      if (bare()) return `${prefix(usual())}{}`;
      open = `${prefix(usual())}{`;
    }
  }
  const short = () => prefix(usual()).slice(0, -1);
  if (tooDeep) return stylize(name === null ? short() : `[${short()}]`, 'special');

  const inner = level + 1, { indentation } = ctx;
  ctx.seen.push(value);
  ctx.deepest = inner;
  let out;
  try {
    out = items(ctx, value, inner, keys);
    for (const key of extra) {
      let it;
      try { it = value[key]; } catch { it = value.buffer[key]; } // its buffer went to another thread
      out.push(`${stylize(`[${key}]`, 'string')}: ${deeper(ctx, () => show(ctx, it, inner, inView))}`);
    }
    for (const key of keys) out.push(showProperty(ctx, value, inner, key, false));
    if (inherited) out.push(...inherited);
  } catch (error) {
    if (!(error instanceof RangeError && /call stack/i.test(error.message))) throw error;
    ctx.seen.pop();
    ctx.indentation = indentation;
    return stylize(`[${short()}: Inspection interrupted prematurely. Maximum call stack size exceeded.]`, 'special');
  }
  const number = ctx.circular?.get(value);
  if (number !== undefined) {
    const mark = stylize(`<ref *${number}>`, 'special');
    if (ctx.compact === true) open = `${mark} ${open}`; else base = base === '' ? mark : `${mark} ${base}`;
  }
  ctx.seen.pop();
  if (ctx.sorted) {
    const by = ctx.sorted === true ? undefined : ctx.sorted;
    out = list ? [...out.slice(0, out.length - keys.length), ...out.slice(out.length - keys.length).sort(by)] : out.sort(by);
  }
  const text = joined(ctx, out, base, [open, close], list, inner, value);
  // A huge object would take all of the memory.
  ctx.budget[indentation] = (ctx.budget[indentation] ?? 0) + text.length;
  if (ctx.budget[indentation] > 2 ** 27) ctx.depth = -1;
  return text;
};

function inspect(value, options) {
  const ctx = { budget: {}, indentation: 0, seen: [], deepest: 0, circular: undefined, given: undefined, ...inspectDefaults, stylize: plainText };
  if (arguments.length > 2) { // as it was in old programs: showHidden, depth, colors
    if (arguments[2] !== undefined) ctx.depth = arguments[2];
    if (arguments[3] !== undefined) ctx.colors = arguments[3];
  }
  if (typeof options === 'boolean') ctx.showHidden = options;
  else if (options) for (const key of Object.keys(options)) if (Object.hasOwn(inspectDefaults, key) || key === 'stylize') ctx[key] = options[key]; else ctx.given ??= options;
  if (ctx.colors) ctx.stylize = colored;
  ctx.maxArrayLength ??= Infinity;
  ctx.maxStringLength ??= Infinity;
  return show(ctx, value, 0);
}
inspect.custom = CUSTOM;
Object.defineProperty(inspect, 'defaultOptions', { get: () => inspectDefaults, set(options) { checks.object(options, 'options'); Object.assign(inspectDefaults, options); } });
inspect.colors = inspectColors;
inspect.styles = inspectStyles;

// ---- Texts with %s and the like
// Whether its class, or it, says how it is as a string.
const usualString = (value) => {
  while (kindOf(value) === 'Proxy') if ((value = __bao_inside(value)[1]) === null) return true;
  const text = typeof value.toString === 'function', primitive = typeof value[Symbol.toPrimitive] === 'function';
  if (!text && !primitive) return true;
  const has = (object) => (text && Object.hasOwn(object, 'toString')) || (primitive && Object.hasOwn(object, Symbol.toPrimitive));
  if (has(value)) return false;
  let proto = value;
  do proto = Object.getPrototypeOf(proto); while (!has(proto));
  const Class = Object.getOwnPropertyDescriptor(proto, 'constructor')?.value;
  return typeof Class === 'function' && BUILT_IN.has(Class.name);
};
const formatWith = (options, args) => {
  const [first] = args, separated = options?.numericSeparator ?? inspectDefaults.numericSeparator;
  if (typeof first === 'string' && args.length === 1) return first;
  let out = '', used = 0;
  if (typeof first === 'string') {
    used = 1;
    out = !first.includes('%') ? first : first.replace(/%[sdifjoOc%]/g, (mark) => {
      if (mark === '%%') return '%';
      if (used >= args.length) return mark;
      const value = args[used++], number = (read) => (typeof value === 'bigint' ? bigintText(value, separated) : typeof value === 'symbol' ? 'NaN' : numberText(read(value), separated));
      switch (mark) {
        case '%s':
          if (typeof value === 'number' || typeof value === 'bigint') return number(Number);
          return !isObject(value) || typeof value === 'function' || !usualString(value) ? String(value) : inspect(value, { ...options, compact: 3, colors: false, depth: 0 });
        case '%d': return number(Number);
        case '%i': return number(parseInt);
        case '%f': return typeof value === 'symbol' ? 'NaN' : numberText(parseFloat(value), separated);
        case '%j': try { return JSON.stringify(value); } catch (error) { if (error instanceof TypeError && /cyclic|circular/i.test(error.message)) return '[Circular]'; throw error; }
        case '%o': return inspect(value, { ...options, showHidden: true, showProxy: true, depth: 4 });
        case '%c': return '';
        default: return inspect(value, options);
      }
    });
  }
  for (; used < args.length; used++) out += `${used ? ' ' : ''}${typeof args[used] === 'string' ? args[used] : inspect(args[used], options)}`;
  return out;
};
const format = (...args) => formatWith(undefined, args);
Object.assign(internal, { inspect, format, formatWith, widthOf, withoutColors, sameLines, kindOf, isURL, frameLine, errorTitle, colored, names: __bao_names });
