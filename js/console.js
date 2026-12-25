// console, with values written the way Node writes them.
const IDENTIFIER = /^[A-Za-z_]\w*$/;
const quoteText = (text) => {
  const mark = !text.includes("'") ? "'" : !text.includes('"') ? '"' : !text.includes('`') && !text.includes('${') ? '`' : "'";
  const escapes = { '\n': '\\n', '\t': '\\t', '\r': '\\r', '\b': '\\b', '\f': '\\f', '\v': '\\v', '\\': '\\\\', [mark]: `\\${mark}` };
  return mark + text.replace(/[\0-\x1f\x7f\\'"`]/g, (c) => escapes[c] ?? (c < ' ' || c === '\x7f' ? `\\x${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}` : c)) + mark;
};
const quote = (text) => { const quoted = quoteText(text); return quoted.isWellFormed() ? quoted : quoted.replace(/\p{Surrogate}/gu, (c) => `\\u${c.charCodeAt().toString(16)}`); };
const className = (value) => {
  for (let proto = value; proto !== null; proto = Object.getPrototypeOf(proto)) {
    const constructor = Object.getOwnPropertyDescriptor(proto, 'constructor')?.value;
    if (typeof constructor === 'function' && constructor.name !== '') return constructor.name;
  }
  return null;
};
const inspectError = (error, inner) => {
  const name = `${error}`, stack = typeof error.stack === 'string' && error.stack ? `\n${error.stack.replace(/^/gm, '    at ')}` : '';
  const own = Object.keys(error).filter((key) => !['line', 'column', 'sourceURL'].includes(key));
  const extra = own.map((key) => `${key}: ${inner(error[key])}`);
  if (Object.hasOwn(error, 'cause')) extra.push(`[cause]: ${inner(error.cause)}`);
  if (Object.hasOwn(error, 'errors')) extra.push(`[errors]: ${inner(error.errors)}`);
  return `${name}${stack}${extra.length ? ` {\n  ${extra.join(',\n').replaceAll('\n', '\n  ')}\n}` : ''}`;
};

const inspect = (value, { depth = 2, breakLength = 80 } = {}) => {
  depth ??= Infinity;
  const parents = [], circular = new Set();
  let deepest = 0; // the level of the object shown last
  const show = (v, level) => {
    switch (typeof v) {
      case 'string': return quote(v);
      case 'bigint': return `${v}n`;
      case 'number': return Object.is(v, -0) ? '-0' : String(v);
      case 'symbol': case 'boolean': case 'undefined': return String(v);
    }
    if (v === null) return 'null';
    if (parents.includes(v)) { circular.add(v); return '[Circular *1]'; }
    const custom = v[Symbol.for('nodejs.util.inspect.custom')];
    if (typeof custom === 'function') {
      const answer = custom.call(v, depth - level, { depth, breakLength }, inspect);
      if (answer !== v) return typeof answer === 'string' ? answer : show(answer, level);
    }
    parents.push(v);
    try { return showObject(v, level); } finally { parents.pop(); }
  };
  const showObject = (v, level) => {
    const name = className(v), inner = (x) => show(x, level + 1);
    let prefix = '', open = '{', close = '}', skip = () => false, items = [], grouped = false;
    const named = (usual, size) => { prefix = name === usual && size === undefined ? '' : `${name ?? `[${usual}: null prototype]`}${size === undefined ? '' : `(${size})`} `; };

    if (typeof v === 'function') {
      const isClass = /^class\b/.test(Function.prototype.toString.call(v));
      const parent = isClass && Object.getPrototypeOf(v)?.name;
      prefix = isClass ? `[class ${v.name || '(anonymous)'}${parent ? ` extends ${parent}` : ''}]` : `[${name ?? 'Function'}${v.name ? `: ${v.name}` : ' (anonymous)'}]`;
    } else if (v instanceof Error || Error.isError(v)) {
      return inspectError(v, inner);
    } else if (isA(v, RegExp)) prefix = String(v);
    else if (isA(v, Date)) prefix = Number.isNaN(+v) ? 'Invalid Date' : v.toISOString();
    else if (isA(v, Number) || isA(v, String) || isA(v, Boolean) || isA(v, BigInt) || isA(v, Symbol)) {
      prefix = `[${name}: ${show(v.valueOf(), level)}]`;
      if (isA(v, String)) skip = (key) => /^\d+$/.test(key);
    } else if (v instanceof URL) prefix = `URL { href: ${quote(v.href)} }`;
    else if (isA(v, Promise)) {
      open = 'Promise {';
    } else if (isA(v, WeakMap) || isA(v, WeakSet) || v instanceof WeakRef) return `${name} { <items unknown> }`;
    const empty = !(isA(v, Map) || isA(v, Set) ? v.size : v.length) && !Object.keys(v).length;
    if (level <= depth && !empty) deepest = level;
    if (prefix) {
      const own = Object.keys(v).filter((key) => !skip(key));
      if (!own.length) return prefix;
      prefix += ' ';
      if (level > depth) return prefix.trim();
    } else if (level > depth && !empty) {
      return Array.isArray(v) ? '[Array]' : `[${name ?? 'Object: null prototype'}]`;
    } else if (Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView))) {
      [open, close, grouped] = ['[', ']', true];
      if (Array.isArray(v)) named('Array', name === 'Array' ? undefined : v.length);
      else named('', v.length);
      let holes = 0;
      const flush = () => { if (holes) items.push(`<${holes} empty item${holes > 1 ? 's' : ''}>`); holes = 0; };
      for (let i = 0; i < v.length; i++) {
        if (items.length >= 100) { items.push(`... ${v.length - i} more item${v.length - i > 1 ? 's' : ''}`); break; }
        if (!(i in v)) { holes++; continue; }
        flush();
        items.push(inner(v[i]));
      }
      flush();
      skip = (key) => /^\d+$/.test(key);
    } else if (isA(v, Map)) {
      prefix = `${name}(${v.size}) ${name === 'Map' ? '' : '[Map] '}`;
      items = Array.from(v, ([key, x]) => `${inner(key)} => ${inner(x)}`);
    } else if (isA(v, Set)) {
      prefix = `${name}(${v.size}) ${name === 'Set' ? '' : '[Set] '}`;
      items = Array.from(v, inner);
    } else if (isA(v, ArrayBuffer)) {
      prefix = 'ArrayBuffer ';
      items = [`byteLength: ${v.byteLength}`];
    } else if (v instanceof URLSearchParams) {
      prefix = `${name} `;
      items = Array.from(v, ([key, x]) => `${quote(key)} => ${quote(x)}`);
    } else if (v instanceof Headers || v instanceof FormData) {
      prefix = `${name} `;
      items = Array.from(v, ([key, x]) => `${IDENTIFIER.test(key) ? key : quote(key)}: ${inner(x)}`);
    } else if (v instanceof Request || v instanceof Response) {
      prefix = `${name} `;
      items = [...(v instanceof Response ? ['status', 'statusText', 'ok'] : ['method']), 'url', 'headers', 'bodyUsed'].map((key) => `${key}: ${inner(v[key])}`);
    } else if (open === '{') {
      named('Object');
      const tag = v[Symbol.toStringTag];
      if (typeof tag === 'string' && tag && tag !== name) prefix = `${name ?? '[Object: null prototype]'} [${tag}] `;
    }
    // The indexes of a long array would take most of the time, and are not needed.
    for (const key of (open === '[' && __bao_names(v)) || Reflect.ownKeys(v)) {
      const property = Object.getOwnPropertyDescriptor(v, key);
      if (!property?.enumerable || (typeof key === 'string' && skip(key))) continue;
      const label = typeof key === 'symbol' ? String(key) : IDENTIFIER.test(key) ? key : quote(key);
      const { get, set } = property;
      items.push(`${label}: ${get ? (set ? '[Getter/Setter]' : '[Getter]') : set ? '[Setter]' : inner(property.value)}`);
    }
    if (circular.delete(v)) prefix = `<ref *1> ${prefix}`;
    if (!items.length) return `${prefix}${open}${close}`;
    const pad = '  '.repeat(level + 1), all = items.length;
    if (grouped && all > 6) items = columns(items, v, level);
    // On one line if it fits, and at most three levels are inside it.
    if (deepest - level < 3 && items.length === all) {
      const length = items.reduce((n, item) => n + item.length, 0) + 2 * all + 2 * level + prefix.length + open.length + 10;
      const line = `${prefix}${open} ${items.join(', ')} ${close}`;
      if (length <= breakLength && !line.includes('\n')) return line;
    }
    return `${prefix}${open}\n${items.map((item) => pad + item).join(',\n')}\n${pad.slice(2)}${close}`;
  };
  // Many short items of an array go in columns.
  const columns = (items, value, level) => {
    const count = items.at(-1).startsWith('... ') ? items.length - 1 : items.length, lengths = items.slice(0, count).map((item) => item.length);
    const total = lengths.reduce((n, length) => n + length + 2, 0), longest = Math.max(...lengths) + 2;
    if (longest * 3 + 2 * level >= breakLength || (total / longest <= 5 && longest > 8)) return items;
    const typical = Math.max(longest - 3 - Math.sqrt(longest - total / items.length), 1);
    const wide = Math.min(Math.round(Math.sqrt(2.5 * typical * count) / typical), Math.floor((breakLength - 2 * level) / longest), 12, 15);
    if (wide <= 1) return items;
    const widths = Array.from({ length: wide }, (_, c) => Math.max(...lengths.filter((_, i) => i % wide === c)) + 2);
    const numbers = items.every((_, i) => typeof value[i] === 'number' || typeof value[i] === 'bigint');
    const rows = [];
    for (let i = 0; i < count; i += wide) {
      const row = items.slice(i, Math.min(i + wide, count)), last = row.length - 1;
      rows.push(row.map((item, c) => (numbers
        ? (c === last ? item.padStart(widths[c] - 2) : `${item}, `.padStart(widths[c]))
        : (c === last ? item : `${item}, `.padEnd(widths[c])))).join(''));
    }
    return count < items.length ? [...rows, items.at(-1)] : rows;
  };
  return show(value, 0);
};

const format = function (...args) { // `this`: the options for inspect, if any
  const options = this;
  let out = '';
  if (typeof args[0] === 'string' && args.length > 1 && args[0].includes('%')) {
    const [text, ...rest] = args;
    out = text.replace(/%[sdifjoOc%]/g, (mark) => {
      if (mark === '%%') return '%';
      if (!rest.length) return mark;
      const value = rest.shift();
      switch (mark) {
        case '%s': return typeof value === 'string' ? value : isObject(value) && !Error.isError(value) && !(value instanceof Error) ? inspect(value, { depth: 0 }) : typeof value === 'bigint' ? `${value}n` : String(value);
        case '%d': return typeof value === 'bigint' ? `${value}n` : isObject(value) || typeof value === 'symbol' ? 'NaN' : Object.is(Number(value), -0) ? '-0' : String(Number(value));
        case '%i': return typeof value === 'bigint' ? `${value}n` : String(parseInt(value));
        case '%f': return String(parseFloat(value));
        case '%j': return JSON.stringify(value);
        case '%c': return '';
        default: return inspect(value, { depth: 4 });
      }
    });
    args = rest;
    if (!args.length) return out;
    out += ' ';
  }
  return out + args.map((value) => (typeof value === 'string' ? value : inspect(value, options))).join(' ');
};

// The methods of a console that writes with `write(fd, text)`.
const consoleMethods = (write, options, step = 2) => {
  let indent = '';
  const formatted = options ? (...args) => format.call(options, ...args) : format;
  const print = (fd, text) => write(fd, `${indent ? text.replace(/^/gm, indent) : text}\n`);
  const log = (fd) => (...args) => print(fd, formatted(...args));
  const counts = new Map(), clocks = new Map();
  const duration = (label) => {
    const started = clocks.get(label);
    if (started === undefined) return null;
    const ms = __bao_now() - started;
    return `${label}: ${ms >= 1000 ? `${(ms / 1000).toFixed(3)}s` : `${ms.toFixed(3)}ms`}`;
  };
  const table = (data, columns) => {
    if (columns !== undefined) checks.array(columns, 'properties');
    if (!isObject(data)) return print(1, format(data));
    const rows = data instanceof Map ? [...data].map(([key, value], i) => [String(i), { Key: key, Values: value }]) : data instanceof Set ? [...data].map((value, i) => [String(i), value]) : Object.keys(data).map((key) => [key, data[key]]), names = columns ?? [];
    if (!columns) for (const [, row] of rows) if (isObject(row)) for (const key of Object.keys(row)) if (!names.includes(key)) names.push(key);
    const plain = !columns && rows.some(([, row]) => !isObject(row)), first = data instanceof Map || data instanceof Set ? '(iteration index)' : '(index)';
    const cells = [[first, ...names, ...(plain ? ['Values'] : [])], ...rows.map(([key, row]) => [
      key, ...names.map((name) => (isObject(row) && Object.hasOwn(row, name) ? inspect(row[name], { depth: 0 }) : '')), ...(plain ? [isObject(row) ? '' : inspect(row)] : []),
    ])];
    const widths = cells[0].map((_, i) => Math.max(...cells.map((row) => row[i].length)) + 2);
    const rule = (left, middle, right) => left + widths.map((n) => '─'.repeat(n)).join(middle) + right;
    const [head, ...body] = cells.map((row) => `│${row.map((cell, i) => ` ${cell}`.padEnd(widths[i])).join('│')}│`);
    print(1, [rule('┌', '┬', '┐'), head, rule('├', '┼', '┤'), ...body, rule('└', '┴', '┘')].join('\n'));
  };
  const group = (...args) => { if (args.length) print(1, formatted(...args)); indent += ' '.repeat(step); };
  return {
    log: log(1), info: log(1), debug: log(1), warn: log(2), error: log(2), dirxml: log(1),
    trace(...args) { print(2, `Trace${args.length ? `: ${formatted(...args)}` : ''}\n${new Error().stack.split('\n').slice(1).map((l) => `    at ${l}`).join('\n')}`); },
    assert(condition, ...args) { if (!condition) print(2, typeof args[0] === 'string' ? formatted(`Assertion failed: ${args[0]}`, ...args.slice(1)) : formatted('Assertion failed', ...args)); },
    dir(value, more) { print(1, inspect(value, { ...options, ...more, depth: more?.depth === null ? Infinity : more?.depth ?? 2 })); },
    table, group, groupCollapsed: group,
    clear() { if (process.stdout.isTTY) process.stdout.write('\x1b[1;1H\x1b[0J'); },
    groupEnd() { indent = indent.slice(step); },
    count(label = 'default') { label = `${label}`; counts.set(label, (counts.get(label) ?? 0) + 1); print(1, `${label}: ${counts.get(label)}`); },
    countReset(label = 'default') { label = `${label}`; if (!counts.delete(label)) print(2, `Count for '${label}' does not exist`); },
    time(label = 'default') { label = `${label}`; clocks.set(label, __bao_now()); },
    timeLog(label = 'default', ...args) { const text = duration(`${label}`); if (text) print(1, formatted(text, ...args)); },
    timeEnd(label = 'default') { label = `${label}`; const text = duration(label); if (text) print(1, text); clocks.delete(label); },
    timeStamp() {}, profile() {}, profileEnd() {},
  };
};
// Straight to the descriptor, unless the program has put its own `write` on process.stdout.
internal.write = (fd, text) => {
  const stream = standardMade[fd];
  if (stream && Object.hasOwn(stream, 'write')) stream.write(text); else __bao_write(fd, text);
};
const consoleObject = Object.assign(Object.create({}), consoleMethods((fd, text) => internal.write(fd, text)));
Object.defineProperty(consoleObject, 'Console', { get: () => requireBuiltin('console').Console, set(value) { Object.defineProperty(this, 'Console', { value, writable: true }); }, configurable: true });
Object.defineProperty(consoleObject, Symbol.toStringTag, { value: 'console', configurable: true });
expose({ console: consoleObject });
Object.assign(internal, { inspect, format, consoleMethods });
internal.inspect = inspect;
