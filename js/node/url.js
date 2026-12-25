// node:url
const { resolve } = require('path');
const { check } = globalThis.__bao_internal;
const URL = globalThis.URL, URLSearchParams = globalThis.URLSearchParams;
const pathnameOf = (url) => {
  if (typeof url !== 'string' && !(url instanceof URL) && !(typeof url?.href === 'string' && url.protocol)) throw check.invalidType('path', ['string', 'URL'], url);
  url = new URL(url);
  if (url.protocol !== 'file:') throw Object.assign(new TypeError('The URL must be of scheme file'), { code: 'ERR_INVALID_URL_SCHEME' });
  if (url.hostname) throw Object.assign(new TypeError('File URL host must be "localhost" or empty on linux'), { code: 'ERR_INVALID_FILE_URL_HOST' });
  if (/%2f/i.test(url.pathname)) throw Object.assign(new TypeError('File URL path must not include encoded / characters'), { code: 'ERR_INVALID_FILE_URL_PATH' });
  return url.pathname;
};
const fileURLToPath = (url) => decodeURIComponent(pathnameOf(url));
// For names that are not UTF-8.
const fileURLToPathBuffer = (url) => Buffer.from(pathnameOf(url).replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))), 'latin1');
const pathToFileURL = (path) => {
  check.string(path, 'path');
  const full = resolve(path) + (path.endsWith('/') && path !== '/' ? '/' : '');
  return new URL(`file://${full.replace(/[%\\\n\r\t?#]/g, encodeURIComponent)}`);
};
const domainToASCII = (domain) => { try { return new URL(`http://${domain}`).hostname; } catch { return ''; } };
const urlToHttpOptions = (url) => ({
  protocol: url.protocol, hostname: url.hostname.replace(/^\[|\]$/g, ''), hash: url.hash, search: url.search, pathname: url.pathname, path: `${url.pathname}${url.search}`, href: url.href,
  ...(url.port && { port: Number(url.port) }), ...((url.username || url.password) && { auth: `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}` }),
});

// The interface from before URL, which many packages still use.
function Url() { for (const name of ['protocol', 'slashes', 'auth', 'host', 'port', 'hostname', 'hash', 'search', 'query', 'pathname', 'path', 'href']) this[name] = null; }
const SLASHED = /^(https?|ftp|file|wss?):$/;
const parse = (text, query = false, slashesHost = false) => {
  if (text instanceof Url) return text;
  check.string(text, 'url');
  const out = new Url(), querystring = require('querystring');
  let rest = text.trim();
  const at = rest.search(/[?#]/), head = (at < 0 ? rest : rest.slice(0, at)).replaceAll('\\', '/');
  rest = head + (at < 0 ? '' : rest.slice(at));
  const protocol = /^[a-z0-9.+-]+:/i.exec(rest)?.[0];
  if (protocol) { out.protocol = protocol.toLowerCase(); rest = rest.slice(protocol.length); }
  if (rest.startsWith('//') && (protocol || slashesHost || /^\/\/[^@/]+@[^@/]+/.test(rest)) && out.protocol !== 'javascript:') {
    out.slashes = true;
    rest = rest.slice(2);
    const end = rest.search(/[/?#]/), authority = end < 0 ? rest : rest.slice(0, end), sign = authority.lastIndexOf('@');
    rest = end < 0 ? '' : rest.slice(end);
    if (sign >= 0) out.auth = decodeURIComponent(authority.slice(0, sign));
    const [, name, port] = /^(.*?)(?::(\d*))?$/.exec(authority.slice(sign + 1));
    if (port) out.port = port;
    out.hostname = name.startsWith('[') ? name.slice(1, -1).toLowerCase() : /[^\0-\x7f]/.test(name) ? domainToASCII(name) : name.toLowerCase();
    out.host = (name.startsWith('[') ? `[${out.hostname}]` : out.hostname) + (port ? `:${port}` : '');
  }
  if (out.protocol === 'mailto:') {
    const [, auth, host] = /^(?:([^?#]*)@)?([^?#@]*)/.exec(rest);
    if (auth !== undefined) { out.auth = decodeURIComponent(auth); out.host = out.hostname = host.toLowerCase(); rest = rest.slice(auth.length + 1 + host.length); }
  }
  rest = rest.replace(/[\s"<>`{}|\\^']/g, (c) => (c === "'" ? '%27' : encodeURIComponent(c)));
  const hash = rest.indexOf('#');
  if (hash >= 0) { out.hash = rest.slice(hash); rest = rest.slice(0, hash); }
  const mark = rest.indexOf('?');
  if (mark >= 0) { out.search = rest.slice(mark); out.query = rest.slice(mark + 1); rest = rest.slice(0, mark); } else if (query) { out.search = ''; out.query = ''; }
  if (query) out.query = querystring.parse(out.query);
  if (rest) out.pathname = rest;
  else if (out.hostname && SLASHED.test(out.protocol)) out.pathname = '/';
  if (out.pathname || out.search) out.path = (out.pathname ?? '') + (out.search ?? '');
  out.href = format(out);
  return out;
};
const format = (url, options) => {
  if (typeof url === 'string') return parse(url).href;
  if (typeof url !== 'object' || url === null) throw check.invalidType('urlObject', ['Object', 'string'], url);
  if (url instanceof URL) {
    const copy = new URL(url);
    if (options?.fragment === false) copy.hash = '';
    if (options?.search === false) copy.search = '';
    if (options?.auth === false) copy.username = copy.password = '';
    return copy.href;
  }
  let protocol = url.protocol ?? '', host = '';
  if (protocol && !protocol.endsWith(':')) protocol += ':';
  const auth = url.auth ? `${encodeURIComponent(url.auth).replace(/%3A/i, ':')}@` : '';
  if (url.host) host = auth + url.host;
  else if (url.hostname) host = auth + (url.hostname.includes(':') ? `[${url.hostname}]` : url.hostname) + (url.port ? `:${url.port}` : '');
  const query = url.query && typeof url.query === 'object' ? require('querystring').stringify(url.query) : '';
  let path = (url.pathname ?? '').replace(/[?#]/g, encodeURIComponent), search = url.search || (query ? `?${query}` : ''), hash = url.hash ?? '';
  if (url.slashes || ((!protocol || SLASHED.test(protocol)) && host)) {
    host = `//${host}`;
    if (path && !path.startsWith('/')) path = `/${path}`;
  }
  if (hash && !hash.startsWith('#')) hash = `#${hash}`;
  if (search && !search.startsWith('?')) search = `?${search}`;
  return protocol + host + path + search.replaceAll('#', '%23') + hash;
};
Url.prototype.format = function () { return format(this); };
const resolveUrl = (from, to) => {
  const url = new URL(to, new URL(from, 'resolve://'));
  return url.protocol === 'resolve:' ? url.pathname + url.search + url.hash : url.href;
};
module.exports = { URL, URLSearchParams, URLPattern: globalThis.URLPattern, fileURLToPath, fileURLToPathBuffer, pathToFileURL, domainToASCII, domainToUnicode: domainToASCII, urlToHttpOptions, Url, parse, format, resolve: resolveUrl, resolveObject: (from, to) => parse(resolveUrl(typeof from === 'string' ? from : format(from), typeof to === 'string' ? to : format(to))) };
Url.prototype.resolve = function (to) { return resolveUrl(format(this), to); };
Url.prototype.resolveObject = function (to) { return parse(resolveUrl(format(this), typeof to === 'string' ? to : format(to))); };
