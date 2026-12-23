// node:path, for POSIX.
const check = (path, name = 'path') => {
  if (typeof path !== 'string') throw Object.assign(new TypeError(`The "${name}" argument must be of type string. Received ${path === null ? 'null' : typeof path}`), { code: 'ERR_INVALID_ARG_TYPE' });
  return path;
};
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
export const sep = '/', delimiter = ':';
export const isAbsolute = (path) => check(path).startsWith('/');
export const normalize = (path) => {
  if (check(path) === '') return '.';
  const absolute = path.startsWith('/'), middle = squash(path, absolute);
  if (!middle) return absolute ? '/' : path.endsWith('/') ? './' : '.';
  return `${absolute ? '/' : ''}${middle}${path.endsWith('/') ? '/' : ''}`;
};
export const join = (...parts) => {
  const all = parts.filter((part) => check(part) !== '').join('/');
  return all === '' ? '.' : normalize(all);
};
export const resolve = (...parts) => {
  let path = '';
  for (let i = parts.length - 1; i >= 0 && !path.startsWith('/'); i--) {
    if (check(parts[i], `paths[${i}]`) !== '') path = path ? `${parts[i]}/${path}` : parts[i];
  }
  if (!path.startsWith('/')) path = `${process.cwd()}/${path}`;
  return `/${squash(path, true)}`;
};
export const dirname = (path) => {
  const trimmed = check(path).replace(/(?!^)\/+$/, ''), at = trimmed.lastIndexOf('/');
  if (at === 1 && trimmed[0] === '/') return '//';
  return at < 0 ? '.' : trimmed.slice(0, at) || '/';
};
export const basename = (path, suffix) => {
  if (suffix !== undefined && check(path) === suffix) return '';
  const name = check(path).replace(/\/+$/, '').split('/').at(-1);
  return suffix && name !== suffix && name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
};
export const extname = (path) => /(?!^)\.[^.]*$/.exec(basename(path).replace(/^\.\.$/, ''))?.[0] ?? '';
export const relative = (from, to) => {
  const a = resolve(from).split('/').filter(Boolean), b = resolve(to).split('/').filter(Boolean);
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  return [...a.slice(same).map(() => '..'), ...b.slice(same)].join('/');
};
export const parse = (path) => {
  const base = basename(path), ext = extname(path), root = path.startsWith('/') ? '/' : '';
  const dir = path.replace(/\/+$/, '').includes('/') ? dirname(path) : root;
  return { root, dir, base, ext, name: ext ? base.slice(0, -ext.length) : base };
};
export const format = ({ dir, root = '', base, name = '', ext = '' }) => {
  const file = base || `${name}${ext && !ext.startsWith('.') ? '.' : ''}${ext}`;
  return !dir ? root + file : dir === root ? dir + file : `${dir}/${file}`;
};
export const toNamespacedPath = (path) => path;
export const posix = { sep, delimiter, isAbsolute, normalize, join, resolve, dirname, basename, extname, relative, parse, format, toNamespacedPath };
posix.posix = posix;
export default posix;
