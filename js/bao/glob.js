// The walk behind glob of node:fs. A generator over the operations of js/node/fs.js, so that one
// walk serves the synchronous form and the others.
const { join, resolve, matchesGlob } = require('path');

const ALL = Symbol('**');
// a{b,c}d and {1..3} as a list of patterns.
const braces = (pattern) => {
  let depth = 0, open = -1;
  const commas = [];
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\') i++;
    else if (c === '{') { if (!depth++) { open = i; commas.length = 0; } } else if (c === ',' && depth === 1) commas.push(i);
    else if (c === '}' && depth && !--depth) {
      const head = pattern.slice(0, open), inner = pattern.slice(open + 1, i), tail = braces(pattern.slice(i + 1));
      let choices;
      if (commas.length) choices = [open, ...commas].map((from, k) => pattern.slice(from + 1, commas[k] ?? i)).flatMap(braces);
      else {
        const [, from, to, step] = /^(-?\d+)\.\.(-?\d+)(?:\.\.(-?\d+))?$/.exec(inner) ?? [];
        if (from === undefined) return tail.map((rest) => `${head}{${inner}}${rest}`);
        const by = Math.max(1, Math.abs(Number(step ?? 1))), a = Number(from), b = Number(to);
        choices = Array.from({ length: Math.floor(Math.abs(b - a) / by) + 1 }, (_, k) => String(a <= b ? a + k * by : a - k * by));
      }
      return choices.flatMap((one) => tail.map((rest) => head + one + rest));
    }
  }
  return [pattern];
};
const magic = (part) => /[*?[\\]|[!+@]\(/.test(part);
// The parts between slashes: ALL, a plain name, or a function that says whether a name fits.
const compile = (pattern) => {
  const parts = pattern.split(/\/+/), out = [];
  for (const [i, part] of parts.entries()) {
    if (part === '**') { if (out.at(-1) !== ALL) out.push(ALL); continue; }
    if (part === '.' && i > 0) continue;
    out.push(magic(part) ? (name) => (name[0] !== '.' || part[0] === '.' || part[1] === '(') && matchesGlob(name, part) : part);
  }
  return out;
};

module.exports = function* walk(patterns, { cwd, exclude, withFileTypes, followSymlinks, maxDepth }, { list, stat, lstat, Dirent, dirent }) {
  const root = cwd ?? '.', found = new Map(), seen = new Set(), entries = new Map();
  const all = patterns.flatMap(braces).filter((one) => !/^(?:\.\/*)?$/.test(one)).map(compile);
  const excludes = Array.isArray(exclude) ? exclude.map((one) => resolve(root, one)) : [];
  // `a/**` leaves out what is in `a`, and so the way into it, but not `a` where a pattern names it.
  const excluded = (path, inside) => excludes.some((one) => { const full = resolve(root, path); return matchesGlob(full, one) || (inside && matchesGlob(`${full}/`, one)); });
  const kindAt = function* (path) { // { name, kind, ... } or null
    const full = resolve(root, path);
    if (!entries.has(full)) {
      let entry = null;
      try { entry = dirent(full, yield* lstat(full)); } catch { /* it is not there */ }
      entries.set(full, entry);
    }
    return entries.get(full);
  };
  const leads = function* (path) { // does a symbolic link lead to a directory
    try { return (yield* stat(resolve(root, path))).isDirectory(); } catch { return false; }
  };
  const deep = (path) => (path === '.' ? 0 : path.split('/').filter((part) => part && part !== '.').length);
  const add = (path, entry) => { if ((maxDepth === undefined || deep(path) <= maxDepth) && !found.has(path) && !excluded(path)) found.set(path, entry); };
  const no = (path, entry) => typeof exclude === 'function' && exclude(withFileTypes ? entry : path);

  const idOf = function* (path) { const { dev, ino } = yield* stat(resolve(root, path), { bigint: true }); return `${dev} ${ino}`; };
  let above0 = [];
  if (followSymlinks) try { above0 = [yield* idOf('.')]; } catch { /* there is no such directory */ }
  const queue = all.map((parts) => ({ path: '.', parts, at: 0, link: false, above: above0 }));
  while (queue.length) {
    const { path, parts, at, link, above, any } = queue.shift(), last = parts.length - 1, part = parts[at];
    const key = `${path}\0${all.indexOf(parts)}\0${at}\0${link}${!!any}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const go = (to, next, viaLink = false, over = above, any = false) => { if (to === path || !excluded(to, true)) queue.push({ path: to, parts, at: next, link: viaLink, above: over, any }); };
    if (at === 0 && part === '') { go('/', 1); continue; }
    if (typeof part === 'string') {
      const to = part === '' ? path : join(path, part), entry = yield* kindAt(to);
      if (!entry || excluded(to)) continue;
      const directory = entry.isDirectory() || (entry.isSymbolicLink() && (yield* leads(to)));
      if (at === last) { if (part !== '' || directory) add(to, entry); } else if (directory && !(part !== '..' && part !== '.' && no(to, entry))) go(to, at + 1, entry.isSymbolicLink());
      continue;
    }
    const here = yield* kindAt(path);
    if (!here || !(here.isDirectory() || (here.isSymbolicLink() && (link || followSymlinks) && (yield* leads(path))))) continue;
    if (part === ALL) {
      if (at === last) { if (path !== '.' || at === 0) add(path, here); } else go(path, at + 1, link, above, true);
    }
    if (maxDepth !== undefined && deep(path) >= maxDepth) continue;
    let names;
    try { names = yield* list(resolve(root, path)); } catch { continue; }
    for (const { name, kind } of names) {
      const to = join(path, name), entry = new Dirent(name, resolve(root, path), kind);
      const full = resolve(root, to);
      if (!entries.has(full)) entries.set(full, entry);
      if (part === ALL ? name[0] === '.' : !part(name)) continue;
      if (excluded(to) || ((any || part === ALL || at < last) && no(to, entry))) continue;
      let directory = kind === 2, over = above;
      if (followSymlinks && (directory || (kind === 4 && (yield* leads(to))))) {
        const id = yield* idOf(to);
        directory = !above.includes(id); // not round in a circle
        over = [...above, id];
      }
      if (part === ALL) {
        if (directory) go(to, at, kind === 4, over); else if (at === last) add(to, entry);
      } else if (at === last) add(to, entry);
      else if (directory) go(to, at + 1, kind === 4, over);
    }
  }
  return withFileTypes ? [...found.values()] : [...found.keys()];
};
