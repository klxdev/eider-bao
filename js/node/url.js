// node:url
const { check } = globalThis.__bao_internal;
const path = require('path'), querystring = require('querystring');
const URL = globalThis.URL, URLSearchParams = globalThis.URLSearchParams;
const wrong = (code, message, input) => Object.assign(check.make(TypeError, code, message), input !== undefined && { input });
const invalid = (input) => wrong('ERR_INVALID_URL', 'Invalid URL', input);
const domainToASCII = (domain) => { try { return new URL(`ws://${domain}`).hostname; } catch { return ''; } };
const domainToUnicode = (domain) => domainToASCII(domain).split('.').map((label) => { try { return label.startsWith('xn--') ? require('punycode').decode(label.slice(4)) : label; } catch { return label; } }).join('.');

// ---- Files
const pathnameOf = (url, windows) => {
  if (typeof url !== 'string' && !(url instanceof URL) && !(typeof url?.href === 'string' && url.protocol)) throw check.invalidType('path', ['string', 'URL'], url);
  url = new URL(url);
  if (url.protocol !== 'file:') throw wrong('ERR_INVALID_URL_SCHEME', 'The URL must be of scheme file');
  if (url.hostname && !windows) throw wrong('ERR_INVALID_FILE_URL_HOST', 'File URL host must be "localhost" or empty on linux');
  if ((windows ? /%2f|%5c/i : /%2f/i).test(url.pathname)) throw wrong('ERR_INVALID_FILE_URL_PATH', `File URL path must not include encoded ${windows ? '\\ or ' : ''}/ characters`, url);
  return url;
};
const bytesOf = (text) => Buffer.from(text).toString('latin1').replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
const pathOf = (url, windows, decode) => {
  const { hostname, pathname } = url = pathnameOf(url, windows);
  if (!windows) return decode(pathname);
  const name = decode(pathname.replaceAll('/', '\\'));
  if (hostname) return `\\\\${domainToUnicode(hostname)}${name}`;
  if (!/^\\[a-z]:/i.test(name)) throw wrong('ERR_INVALID_FILE_URL_PATH', 'File URL path must be absolute', url);
  return name.slice(1);
};
const fileURLToPath = (url, options) => pathOf(url, options?.windows, decodeURIComponent);
// For names that are not UTF-8.
const fileURLToPathBuffer = (url, options) => Buffer.from(pathOf(url, options?.windows, bytesOf), 'latin1');
const pathToFileURL = (name, options) => {
  check.string(name, 'path');
  const windows = !!options?.windows, { resolve, sep } = windows ? path.win32 : path, server = windows && name.startsWith('\\\\') && !/^\\\\\?\\[a-z]:/i.test(name);
  if (windows && !server && name.startsWith('\\\\')) name = name.slice(4); // \\?\C:\path
  let full = server ? name : resolve(name), host = '';
  if (server || (windows && full.startsWith('\\\\'))) {
    const start = full.startsWith('\\\\?\\UNC\\') ? 8 : 2, end = full.indexOf('\\', start);
    if (end < 0) throw check.invalidValue('path', full, 'Missing UNC resource path');
    if (end === 2) throw check.invalidValue('path', full, 'Empty UNC servername');
    host = full.slice(start, end);
    full = full.slice(end);
    host = host.replace(/[/?#].*/s, '').replace(/[\t\n\r]/g, '');
    const known = /[:@]/.test(host) ? '' : domainToASCII(host);
    if (!known) throw invalid(`file://${host}`);
    host = known;
  } else if ((name.endsWith('/') || (windows && name.endsWith('\\'))) && !full.endsWith(sep)) full += sep;
  full = full.replace(windows ? /[%\n\r\t?#[\]^|~]/g : /[%\\\n\r\t?#[\]^|~]/g, (one) => `%${one.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
  if (windows) full = full.replaceAll('\\', '/');
  return new URL(`file://${host}${full.startsWith('/') ? '' : '/'}${full}`);
};
const urlToHttpOptions = (url) => {
  check.object(url, 'url', { array: true, functions: true });
  const { hostname, pathname, port, username, password, search } = url;
  const options = {
    __proto__: null, ...url, protocol: url.protocol, hostname: hostname && hostname.replace(/^\[|\]$/g, ''), hash: url.hash, search, pathname, path: `${pathname || ''}${search || ''}`, href: url.href,
  };
  if (port !== '') options.port = Number(port);
  if (username || password) options.auth = `${decodeURIComponent(username)}:${decodeURIComponent(password)}`;
  return options;
};

// ---- The interface from before URL, which many packages still use
const SLASHED = new Set(['http', 'https', 'ftp', 'gopher', 'file', 'ws', 'wss'].flatMap((one) => [one, `${one}:`])); // always have a //
const HOSTLESS = new Set(['javascript', 'javascript:']);
const FORBIDDEN = /[\0\t\n\r #%/:<>?@[\\\]^|]/, FORBIDDEN_6 = /[\0\t\n\r #%/<>?@\\^|]/;
const FIELDS = ['protocol', 'slashes', 'auth', 'host', 'port', 'hostname', 'hash', 'search', 'query', 'pathname', 'path', 'href'];
function Url() { for (const name of FIELDS) this[name] = null; }
const inBrackets = (name) => name.startsWith('[') && name.endsWith(']');
const pathWith = (url) => (url.pathname || '') + (url.search || '');

Url.prototype.parse = function (text, query, slashesHost) {
  check.string(text, 'url');
  let rest = text.replace(/^[\0- \xa0\ufeff]+|[\0- \xa0\ufeff]+$/g, '');
  // Backslashes before the query are slashes.
  const cut = /[?#]/.exec(rest)?.index ?? rest.length;
  rest = rest.slice(0, cut).replaceAll('\\', '/') + rest.slice(cut);
  if (!slashesHost && !rest.includes('#') && !rest.slice(0, cut).includes('@')) {
    const simple = /^(\/\/?(?!\/)[^?\s]*)(\?[^\s]*)?$/.exec(rest);
    if (simple) {
      this.path = this.href = rest;
      [, this.pathname, this.search = null] = simple;
      if (this.search) this.query = query ? querystring.parse(this.search.slice(1)) : this.search.slice(1);
      else if (query) this.query = { __proto__: null };
      return this;
    }
  }
  const [given] = /^[a-z0-9.+-]+:/i.exec(rest) ?? [], protocol = given?.toLowerCase();
  if (given) { this.protocol = protocol; rest = rest.slice(given.length); }
  let slashes = false;
  if (slashesHost || given || /^\/\/[^@/]+@[^@/]+/.test(rest)) {
    slashes = rest.startsWith('//');
    if (slashes && !HOSTLESS.has(protocol)) { rest = rest.slice(2); this.slashes = true; }
  }
  if (!HOSTLESS.has(protocol) && (slashes || (given && !SLASHED.has(given)))) rest = authority(this, rest, text);
  if (!HOSTLESS.has(protocol)) rest = rest.replace(/[\t\n\r "'<>\\^`{|}]/g, (one) => `%${one.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
  const hash = rest.indexOf('#');
  if (hash >= 0) { this.hash = rest.slice(hash); rest = rest.slice(0, hash); }
  const mark = rest.indexOf('?');
  if (mark >= 0) {
    this.search = rest.slice(mark);
    this.query = query ? querystring.parse(this.search.slice(1)) : this.search.slice(1);
    rest = rest.slice(0, mark);
  } else if (query) { this.search = null; this.query = { __proto__: null }; }
  if (rest) this.pathname = rest;
  if (SLASHED.has(protocol) && this.hostname && !this.pathname) this.pathname = '/';
  if (this.pathname || this.search) this.path = pathWith(this);
  this.href = this.format();
  return this;
};
// Takes user, host and port from the front of `rest`, and gives back what follows.
const authority = (url, rest, text) => {
  // Up to the first character that no host has, but what is before the last @ is the user.
  const all = /^[^#/?]*/.exec(rest)[0], after = rest.slice(all.length), clean = all.replace(/[\t\n\r]/g, ''), at = clean.lastIndexOf('@') + 1;
  if (at) url.auth = decodeURIComponent(clean.slice(0, at - 1));
  const [host] = /^[^ "%';<>\\^`{|}]*/.exec(clean.slice(at));
  rest = clean.slice(at + host.length) + after;
  url.host = host;
  url.parseHost();
  if (typeof url.hostname !== 'string') url.hostname = '';
  const six = inBrackets(url.hostname);
  if (!six) {
    const bad = /[/\\#?:]/.exec(url.hostname);
    if (bad?.[0] === ':') throw check.make(TypeError, 'ERR_INVALID_ARG_VALUE', `The argument 'url' Invalid port in url. Received '${text}'`);
    if (bad) { rest = `/${url.hostname.slice(bad.index)}${rest}`; url.hostname = url.hostname.slice(0, bad.index); }
  }
  url.hostname = url.hostname.length > 255 ? '' : url.hostname.toLowerCase();
  if (url.hostname !== '') {
    if (!six && /[^\0-\x7f]/.test(url.hostname)) url.hostname = domainToASCII(url.hostname);
    if (url.hostname === '' || (six ? FORBIDDEN_6 : FORBIDDEN).test(url.hostname)) throw invalid(text);
  }
  url.host = url.hostname + (url.port ? `:${url.port}` : '');
  if (six) { url.hostname = url.hostname.slice(1, -1); if (rest[0] !== '/') rest = `/${rest}`; }
  return rest;
};
Url.prototype.parseHost = function () {
  let { host } = this;
  const [port] = /:[0-9]*$/.exec(host) ?? [];
  if (port !== undefined) { if (port !== ':') this.port = port.slice(1); host = host.slice(0, -port.length); }
  if (host) this.hostname = host;
};
Url.prototype.format = function () {
  const auth = this.auth ? `${encodeURIComponent(this.auth).replaceAll('%3A', ':')}@` : '';
  let protocol = this.protocol || '', pathname = this.pathname || '', hash = this.hash || '', host = '';
  if (protocol && !protocol.endsWith(':')) protocol += ':';
  if (this.host) host = auth + this.host;
  else if (this.hostname) host = auth + (this.hostname.includes(':') && !inBrackets(this.hostname) ? `[${this.hostname}]` : this.hostname) + (this.port ? `:${this.port}` : '');
  const query = this.query !== null && typeof this.query === 'object' ? querystring.stringify(this.query) : '';
  let search = this.search || (query && `?${query}`) || '';
  pathname = pathname.replaceAll('#', '%23').replaceAll('?', '%3F');
  if (this.slashes || SLASHED.has(protocol)) {
    if (this.slashes || host) {
      if (pathname && !pathname.startsWith('/')) pathname = `/${pathname}`;
      host = `//${host}`;
    } else if (protocol.startsWith('file')) host = '//';
  }
  search = search.replaceAll('#', '%23');
  if (hash && !hash.startsWith('#')) hash = `#${hash}`;
  if (search && !search.startsWith('?')) search = `?${search}`;
  return protocol + host + pathname + search + hash;
};
Url.prototype.resolve = function (to) { return this.resolveObject(parse(to, false, true)).format(); };
Url.prototype.resolveObject = function (to) {
  if (typeof to === 'string') to = new Url().parse(to, false, true);
  const out = Object.assign(new Url(), this), finish = () => { out.href = out.format(); return out; };
  out.hash = to.hash;
  if (to.href === '') return finish();
  if (to.slashes && !to.protocol) { // only the protocol stays
    const { protocol } = out;
    Object.assign(out, to, { protocol });
    if (SLASHED.has(protocol) && out.hostname && !out.pathname) out.path = out.pathname = '/';
    return finish();
  }
  if (to.protocol && to.protocol !== out.protocol) {
    if (!SLASHED.has(to.protocol)) { Object.assign(out, to); return finish(); }
    let { host, hostname, pathname } = to;
    if (!host && !/^file:?$/.test(to.protocol)) { // the first part of the path is the host
      const parts = (pathname || '').split('/');
      while (parts.length && !(host = parts.shift()));
      host ||= '';
      hostname ||= '';
      if (parts[0] !== '') parts.unshift('');
      if (parts.length < 2) parts.unshift('');
      pathname = parts.join('/');
    }
    Object.assign(out, { protocol: to.protocol, pathname, search: to.search, query: to.query, host: host || '', auth: to.auth, hostname: hostname || host, port: to.port });
    if (out.pathname || out.search) out.path = pathWith(out);
    out.slashes ||= to.slashes;
    return finish();
  }
  const fromRoot = out.pathname?.startsWith('/'), toRoot = to.host || to.pathname?.startsWith('/');
  let absolute = toRoot || fromRoot || (out.host && to.pathname), parts = out.pathname ? out.pathname.split('/') : [];
  const contained = absolute, more = to.pathname ? to.pathname.split('/') : [], bare = out.protocol && !SLASHED.has(out.protocol);
  // Without //, as in mailto:, `..` goes up to the host too, which is then the first part of the path.
  if (bare) {
    out.hostname = '';
    out.port = null;
    if (out.host) { if (parts[0] === '') parts[0] = out.host; else parts.unshift(out.host); }
    out.host = '';
    if (to.protocol) {
      out.auth = null;
      if (to.host) { if (more[0] === '') more[0] = to.host; else more.unshift(to.host); }
      to = Object.assign(new Url(), to, { hostname: null, port: null, host: null });
    }
    absolute &&= more[0] === '' || parts[0] === '';
  }
  const hostFrom = (first) => {
    out.hostname = out.host = first;
    if (first?.indexOf('@') > 0) [out.auth, out.host] = first.split('@'), out.hostname = out.host;
  };
  if (toRoot) {
    if (to.host || to.host === '') { if (out.host !== to.host) out.auth = null; out.host = to.host; out.port = to.port; }
    if (to.hostname || to.hostname === '') { if (out.hostname !== to.hostname) out.auth = null; out.hostname = to.hostname; }
    parts = more;
  } else if (more.length) parts = [...parts.slice(0, -1), ...more];
  else if (to.search !== null && to.search !== undefined) {
    if (bare) hostFrom(parts.shift());
    out.search = to.search;
    out.query = to.query;
    if (out.pathname !== null || out.search !== null) out.path = pathWith(out);
    return finish();
  }
  if (toRoot || more.length) { out.search = to.search; out.query = to.query; }
  if (!parts.length) {
    out.pathname = null;
    out.path = out.search ? `/${out.search}` : null;
    return finish();
  }
  const last = parts.at(-1), open = ((out.host || to.host || parts.length > 1) && (last === '.' || last === '..')) || last === '';
  let up = 0;
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i] === '.') parts.splice(i, 1);
    else if (parts[i] === '..') { parts.splice(i, 1); up++; } else if (up) { parts.splice(i, 1); up--; }
  }
  if (!absolute && !contained) while (up--) parts.unshift('..');
  if (absolute && parts[0] !== '' && !parts[0]?.startsWith('/')) parts.unshift('');
  if (open && !parts.join('/').endsWith('/')) parts.push('');
  const rooted = parts[0] === '' || parts[0]?.startsWith('/');
  if (bare) hostFrom(rooted ? '' : parts.length ? parts.shift() : '');
  absolute ||= out.host && parts.length;
  if (absolute && !rooted) parts.unshift('');
  if (parts.length) out.pathname = parts.join('/'); else out.pathname = out.path = null;
  if (out.pathname !== null || out.search !== null) out.path = pathWith(out);
  out.auth = to.auth || out.auth;
  out.slashes ||= to.slashes;
  return finish();
};

const parse = (text, query, slashesHost) => (text instanceof Url ? text : new Url().parse(text, query, slashesHost));
const format = (url, options) => {
  if (typeof url === 'string') return parse(url).format();
  if (typeof url !== 'object' || url === null) throw check.invalidType('urlObject', ['Object', 'string'], url);
  if (!(url instanceof URL)) return Url.prototype.format.call(url);
  if (options) check.object(options, 'options');
  const off = (name) => options?.[name] != null && !options[name], copy = new URL(url);
  if (off('fragment')) copy.hash = '';
  if (off('search')) copy.search = '';
  if (off('auth')) copy.username = copy.password = '';
  return options?.unicode ? copy.href.replace(copy.hostname, () => domainToUnicode(copy.hostname)) : copy.href;
};
module.exports = {
  Url, parse, resolve: (from, to) => parse(from, false, true).resolve(to), resolveObject: (from, to) => (from ? parse(from, false, true).resolveObject(to) : to), format,
  URL, URLPattern: globalThis.URLPattern, URLSearchParams, domainToASCII, domainToUnicode, pathToFileURL, fileURLToPath, fileURLToPathBuffer, urlToHttpOptions,
};
