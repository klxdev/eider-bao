// node:path, for POSIX.
const { check: checks } = globalThis.__bao_internal;
const check = (path, name = 'path') => (typeof path === 'string' ? path : checks.string(path, name));
const squash = (path, absolute) => {
  const out = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') out.push(part);
    else if (out.length && out.at(-1) !== '..') out.pop();
    else if (!absolute) out.push('..');
  }
  return out.join('/');
};
const sep = '/', delimiter = ':';
const isAbsolute = (path) => check(path).startsWith('/');
const normalize = (path) => {
  if (check(path) === '') return '.';
  const absolute = path.startsWith('/'), middle = squash(path, absolute);
  if (!middle) return absolute ? '/' : path.endsWith('/') ? './' : '.';
  return `${absolute ? '/' : ''}${middle}${path.endsWith('/') ? '/' : ''}`;
};
const join = (...parts) => {
  const all = parts.filter((part) => check(part) !== '').join('/');
  return all === '' ? '.' : normalize(all);
};
const resolve = (...parts) => {
  let path = '';
  for (let i = parts.length - 1; i >= 0 && !path.startsWith('/'); i--) {
    if (check(parts[i], `paths[${i}]`) !== '') path = path ? `${parts[i]}/${path}` : parts[i];
  }
  if (!path.startsWith('/')) { const at = process.cwd(); if (at) path = `${at}/${path}`; }
  return path.startsWith('/') ? `/${squash(path, true)}` : squash(path, false) || '.';
};
const dirname = (path) => {
  const trimmed = check(path).replace(/(?!^)\/+$/, ''), at = trimmed.lastIndexOf('/');
  if (at === 1 && trimmed[0] === '/') return '//';
  return at < 0 ? '.' : trimmed.slice(0, at) || '/';
};
const basename = (path, suffix) => {
  if (suffix !== undefined && check(suffix, 'suffix') === check(path)) return '';
  const name = check(path).replace(/\/+$/, '').split('/').at(-1);
  return suffix && name !== suffix && name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
};
const extname = (path) => /(?!^)\.[^.]*$/.exec(basename(path).replace(/^\.\.$/, ''))?.[0] ?? '';
const relative = (from, to) => {
  const a = resolve(from).split('/').filter(Boolean), b = resolve(to).split('/').filter(Boolean);
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  return [...a.slice(same).map(() => '..'), ...b.slice(same)].join('/');
};
const parse = (path) => {
  const base = basename(path), ext = extname(path), root = path.startsWith('/') ? '/' : '';
  const dir = path.replace(/\/+$/, '').includes('/') ? dirname(path) : root;
  return { root, dir, base, ext, name: ext ? base.slice(0, -ext.length) : base };
};
const format = (path) => {
  const { dir, root = '', base, name = '', ext = '' } = checks.object(path, 'pathObject');
  const file = base || `${name}${ext && !ext.startsWith('.') ? '.' : ''}${ext}`;
  return !dir ? root + file : dir === root ? dir + file : `${dir}/${file}`;
};
const toNamespacedPath = (path) => path;
// * and ? stay inside a part, ** goes over parts, and there are [a-z], [!a], {a,b} and !(a|b), ?(a), *(a), +(a), @(a).
const patterns = new Map();
const MANY = { '?': '?', '*': '*', '+': '+', '@': '' };
const closing = (glob, at) => { // the bracket that ends the one at `at`, or -1
  for (let i = at, depth = 0; i < glob.length; i++) {
    if (glob[i] === '\\') i++;
    else if (glob[i] === '(') depth++;
    else if (glob[i] === ')' && !--depth) return i;
  }
  return -1;
};
const choicesOf = (inside) => {
  const out = [''];
  for (let i = 0, depth = 0; i < inside.length; i++) {
    if (inside[i] === '(') depth++; else if (inside[i] === ')') depth--;
    if (inside[i] === '|' && !depth) out.push(''); else out[out.length - 1] += inside[i];
  }
  return out;
};
const globPattern = (glob) => new RegExp(`^${globSource(glob)}$`, 's');
const globSource = (glob, begins = true) => {
  let out = '', depth = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i], start = i === 0 ? begins : glob[i - 1] === '/';
    const end = glob[i + 1] === '(' && (c === '!' || c in MANY) ? closing(glob, i + 1) : -1;
    if (end > 0) {
      const choices = choicesOf(glob.slice(i + 2, end)).map((one) => globSource(one, start)).join('|');
      if (c !== '!') out += `(?:${choices})${MANY[c]}`;
      else out += `${start ? '(?!\\.)(?=[^/])' : ''}(?!(?:${choices})${globSource(glob.slice(end + 1).split('/')[0], false)}(?:/|$))[^/]*`;
      i = end;
      continue;
    }
    if (c === '*' && glob[i + 1] === '*' && start && (glob[i + 2] === '/' || i + 2 === glob.length)) {
      if (glob[i + 2] === '/') { out += '(?:(?!\\.)[^/]+/)*'; i += 2; } else { out += '(?:(?!\\.)[^/]+(?:/(?!\\.)[^/]+)*)?'; i++; }
    } else if (c === '*') { while (glob[i + 1] === '*') i++; out += start ? '(?!\\.)(?=[^/])[^/]*' : '[^/]*'; } else if (c === '?') out += start ? '(?!\\.)[^/]' : '[^/]';
    else if (c === '[' && glob.indexOf(']', i + 2) > 0) {
      const end = glob.indexOf(']', i + 2), inside = glob.slice(i + 1, end).replace(/[\\\]^]/g, '\\$&');
      out += `(?!/)[${inside.replace(/^(?:!|\\\^)/, '^')}]`;
      i = end;
    } else if (c === '{' && glob.indexOf('}', i) > 0) { out += '(?:'; depth++; } else if (c === '}' && depth) { out += ')'; depth--; } else if (c === ',' && depth) out += '|';
    else { if (c === '\\' && i + 1 < glob.length) i++; out += glob[i].replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'); }
  }
  return out;
};
const matchesGlob = (path, pattern) => {
  check(path);
  check(pattern, 'pattern');
  if (!patterns.has(pattern)) { if (patterns.size > 500) patterns.clear(); patterns.set(pattern, globPattern(pattern)); }
  return patterns.get(pattern).test(path);
};
const posix = { sep, delimiter, isAbsolute, normalize, join, resolve, dirname, basename, extname, relative, parse, format, toNamespacedPath, matchesGlob };
posix.posix = posix;
posix._makeLong = toNamespacedPath;
Object.defineProperty(posix, 'win32', { get: () => require('path/win32'), enumerable: true, configurable: true });
module.exports = posix;
