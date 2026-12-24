// node:path/win32: paths with drives and backslashes, for programs that handle those of Windows.
const posix = require('path');
const check = (path, name = 'path') => {
  if (typeof path !== 'string') throw Object.assign(new TypeError(`The "${name}" argument must be of type string. Received ${path === null ? 'null' : typeof path}`), { code: 'ERR_INVALID_ARG_TYPE' });
  return path;
};
const slash = (c) => c === '/' || c === '\\';
// { device: 'C:' or '\\\\server\\share', absolute, end: where the rest starts, unc }
const rootOf = (path, devices = false) => {
  if (slash(path[0])) {
    const unc = /^[\\/]{2}([^\\/]+)[\\/]+([^\\/]+)/.exec(path);
    if (unc) {
      if (devices && (unc[1] === '.' || unc[1] === '?')) return { device: `\\\\${unc[1]}`, absolute: true, end: 4, unc: true, length: 4 };
      const end = unc[0].length;
      return { device: `\\\\${unc[1]}\\${unc[2]}`, absolute: true, end, unc: true, length: end + (slash(path[end]) ? 1 : 0) };
    }
    return { device: '', absolute: true, end: 1, length: 1 };
  }
  if (/^[a-z]:/i.test(path)) {
    const absolute = slash(path[2]);
    return { device: path.slice(0, 2), absolute, end: absolute ? 3 : 2, length: absolute ? 3 : 2 };
  }
  return { device: '', absolute: false, end: 0, length: 0 };
};
const squash = (path, absolute) => {
  const out = [];
  for (const part of path.split(/[\\/]/)) {
    if (part === '' || part === '.') continue;
    if (part !== '..') out.push(part);
    else if (out.length && out.at(-1) !== '..') out.pop();
    else if (!absolute) out.push('..');
  }
  return out.join('\\');
};
const isAbsolute = (path) => { check(path); return slash(path[0]) || (/^[a-z]:/i.test(path) && slash(path[2])); };
const normalize = (path) => {
  if (check(path) === '') return '.';
  if (path.length === 1) return slash(path) ? '\\' : path;
  const { device, absolute, end, unc } = rootOf(path, true);
  if (unc && end >= path.length) return `${device}\\`;
  let tail = squash(path.slice(end), absolute);
  if (!tail && !absolute) tail = '.';
  if (tail && slash(path.at(-1))) tail += '\\';
  // "x:" after the dots are gone must not become a drive
  if (!absolute && !device && path.includes(':')) {
    if (/^[a-z]:/i.test(tail)) return `.\\${tail}`;
    if (/:([\\/]|$)/.test(path)) return `.\\${tail}`;
  }
  return absolute ? `${device}\\${tail}` : `${device}${tail}`;
};
const join = (...parts) => {
  const all = parts.filter((part) => check(part) !== '');
  if (!all.length) return '.';
  let joined = all.join('\\');
  // Only a first part that starts with exactly two may name a server.
  const [first] = all, lead = /^[\\/]*/.exec(first)[0].length;
  if (!(lead === 2 && first.length > 2) && slash(joined[0])) joined = `\\${joined.replace(/^[\\/]+/, '')}`;
  return normalize(joined);
};
const resolve = (...parts) => {
  let device = '', tail = '', absolute = false;
  for (let i = parts.length - 1; i >= -1; i--) {
    const path = i >= 0 ? check(parts[i], `paths[${i}]`) : process.cwd();
    if (!path) continue;
    const root = rootOf(path, true);
    if (root.device) {
      if (device) { if (root.device.toLowerCase() !== device.toLowerCase()) continue; } else ({ device } = root);
    }
    if (absolute) { if (device) break; } else {
      tail = `${path.slice(root.end)}\\${tail}`;
      ({ absolute } = root);
      if (absolute && device) break;
    }
  }
  return `${device}${absolute ? '\\' : ''}${squash(tail, absolute)}` || '.';
};
const dirname = (path) => {
  if (!check(path)) return '.';
  const { length, unc } = rootOf(path);
  if (path.length === 1) return slash(path) ? path : '.';
  if (unc && length >= path.length) return path;
  const trimmed = path.slice(length).replace(/[\\/]+$/, ''), at = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (at < 0) return length ? path.slice(0, length) : '.';
  return path.slice(0, length + at) || '.';
};
const basename = (path, suffix) => {
  if (suffix !== undefined && check(path) === suffix) return '';
  const name = check(path).replace(/^[a-z]:/i, '').replace(/[\\/]+$/, '').split(/[\\/]/).at(-1);
  return suffix && name !== suffix && name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
};
const extname = (path) => /(?!^)\.[^.]*$/.exec(basename(path).replace(/^\.\.$/, ''))?.[0] ?? '';
const relative = (from, to) => {
  if (check(from, 'from') === check(to, 'to')) return '';
  const a = resolve(from), b = resolve(to);
  if (a.toLowerCase() === b.toLowerCase()) return '';
  const x = a.split('\\').filter(Boolean), y = b.split('\\').filter(Boolean);
  let same = 0;
  while (same < x.length && same < y.length && x[same].toLowerCase() === y[same].toLowerCase()) same++;
  if (!same) return b;
  return [...x.slice(same).map(() => '..'), ...y.slice(same)].join('\\');
};
const parse = (path) => {
  const { length } = rootOf(check(path)), root = path.slice(0, length), body = path.slice(length).replace(/[\\/]+$/, '');
  const at = Math.max(body.lastIndexOf('/'), body.lastIndexOf('\\')), base = body.slice(at + 1);
  const ext = /(?!^)\.[^.]*$/.exec(base === '..' ? '' : base)?.[0] ?? '';
  return { root, dir: at > 0 ? path.slice(0, length + at) : root, base, ext, name: ext ? base.slice(0, -ext.length) : base };
};
const format = ({ dir, root = '', base, name = '', ext = '' }) => {
  const file = base || `${name}${ext && !ext.startsWith('.') ? '.' : ''}${ext}`;
  return !dir ? root + file : dir === root ? dir + file : `${dir}\\${file}`;
};
const toNamespacedPath = (path) => {
  if (typeof path !== 'string' || !path) return path;
  const full = resolve(path);
  if (/^\\\\[^.?]/.test(full)) return `\\\\?\\UNC\\${full.slice(2)}`;
  return /^[a-z]:\\/i.test(full) ? `\\\\?\\${full}` : full;
};
const win32 = { sep: '\\', delimiter: ';', isAbsolute, normalize, join, resolve, dirname, basename, extname, relative, parse, format, toNamespacedPath, posix,
  matchesGlob: (path, pattern) => posix.matchesGlob(path.replaceAll('\\', '/'), pattern.replaceAll('\\', '/')) };
win32.win32 = win32;
module.exports = win32;
