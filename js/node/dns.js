// node:dns: `lookup` and `lookupService` by the system (host/names.cpp), the rest by asking DNS
// servers (js/bao/resolver.js).
const { isIP } = require('net');
const { operation, FILE, check, timed } = globalThis.__bao_internal;
const { nameOf, numberIn } = require('bao:errno');
const { Channel, PENDING } = require('bao:resolver');
const LOOK_UP = 60, NAME_ADDRESS = 61; // host/files.cpp
const V4MAPPED = 8, ALL = 16, ADDRCONFIG = 32;
const PORT = 53, ORDERS = ['verbatim', 'ipv4first', 'ipv6first'], FAMILIES = [0, 4, 6];
const CODES = Object.fromEntries(['NODATA', 'FORMERR', 'SERVFAIL', 'NOTFOUND', 'NOTIMP', 'REFUSED', 'BADQUERY', 'BADNAME', 'BADFAMILY', 'BADRESP', 'CONNREFUSED', 'TIMEOUT', 'EOF', 'FILE', 'NOMEM', 'DESTRUCTION', 'BADSTR', 'BADFLAGS', 'NONAME', 'BADHINTS', 'NOTINITIALIZED', 'LOADIPHLPAPI', 'ADDRGETNETWORKPARAMS', 'CANCELLED'].map((name) => [name, name === 'EOF' ? name : `E${name}`]));

const failure = (error, syscall, hostname) => {
  const code = typeof error !== 'number' ? error : error === -3007 || error === -3008 ? 'ENOTFOUND' : nameOf(error);
  return Object.assign(new Error(`${syscall} ${code}${hostname ? ` ${hostname}` : ''}`), { errno: typeof error === 'number' ? error : undefined, code, syscall, ...(hostname && { hostname }) });
};
const whole = (value, name) => { check.string(value, name); if (value.includes('\0')) throw check.invalidValue(name, value, 'must be a string without null bytes'); };
const linesOf = (bytes) => __bao_decode(bytes, false).split('\n');

// ---- lookup. Both kinds check their arguments first, and then differ in where the answer goes.
let order = 'verbatim';
const setDefaultResultOrder = (value) => { check.oneOf(value, 'dnsOrder', ORDERS); order = value; };
const getDefaultResultOrder = () => order;
for (const [i, option] of process.execArgv.entries()) {
  const value = option.startsWith('--dns-result-order=') ? option.slice(19) : option === '--dns-result-order' ? process.execArgv[i + 1] : undefined;
  if (value !== undefined) order = check.oneOf(value, '--dns-result-order', ORDERS);
}
const settings = (options, words) => {
  let hints = 0, family = 0, all = false, sorted = order;
  if (typeof options === 'number') return { hints, family: check.oneOf(options, 'family', FAMILIES) + 0, all, sorted };
  if (options?.hints != null) {
    check.number(options.hints, 'options.hints');
    hints = options.hints >>> 0;
    if (hints & ~(ADDRCONFIG | ALL | V4MAPPED)) throw check.invalidValue('hints', hints);
  }
  if (options?.family != null) family = (words && { IPv4: 4, IPv6: 6 }[options.family]) || check.oneOf(options.family, 'options.family', FAMILIES) + 0;
  if (options?.all != null) all = check.boolean(options.all, 'options.all');
  if (options?.verbatim != null) sorted = check.boolean(options.verbatim, 'options.verbatim') ? 'verbatim' : 'ipv4first';
  if (options?.order != null) sorted = check.oneOf(options.order, 'options.order', ORDERS);
  return { hints, family, all, sorted };
};
const noName = (hostname) => check.invalidValue('hostname', hostname, 'must be a non-empty string');
const find = async (hostname, { hints, family, sorted }) => {
  const finish = timed('dns', 'lookup', { hostname, family, hints, verbatim: sorted === 'verbatim', order: sorted });
  const name = /[^\0-\x7f]/.test(hostname) ? require('url').domainToASCII(hostname) : hostname;
  let addresses;
  try { addresses = linesOf(await operation(FILE, LOOK_UP, name, `${family} ${hints} ${{ ipv4first: 4, ipv6first: 6 }[sorted] ?? 0}`)).slice(0, -1); } catch (error) { throw failure(numberIn(error), 'getaddrinfo', hostname); }
  finish?.({ addresses });
  return addresses.map((address) => ({ address, family: family || isIP(address) }));
};
function lookup(hostname, options, callback) {
  if (hostname) whole(hostname, 'hostname');
  if (typeof options === 'function') { callback = options; options = undefined; }
  else if (options !== undefined && typeof options !== 'object' && typeof options !== 'number') {
    check.function(arguments.length === 2 ? options : callback, 'callback');
    throw check.invalidType('options', ['integer', 'object'], options);
  } else check.function(callback, 'callback');
  const wanted = settings(options, true), { all } = wanted;
  if (!hostname) throw noName(hostname);
  const known = isIP(hostname), tell = (found) => (all ? callback(null, found) : callback(null, found[0].address, found[0].family));
  if (known) { process.nextTick(tell, [{ address: hostname, family: known }]); return {}; }
  // What the callback throws is not for a promise to hold.
  find(hostname, wanted).then((found) => process.nextTick(tell, found), (error) => process.nextTick(callback, error));
  return { callback, family: wanted.family, hostname };
}

// ---- lookupService
const describe = async (address, port) => {
  const finish = timed('dns', 'lookupService', { host: address, port });
  let hostname, service;
  try { [hostname, service] = linesOf(await operation(FILE, NAME_ADDRESS, address, String(port))); } catch (error) { throw failure(numberIn(error), 'getnameinfo', address); }
  finish?.({ hostname, service });
  return { hostname, service };
};
const checkService = (address, port) => {
  check.string(address, 'address');
  if (!isIP(address)) throw check.invalidValue('address', address);
  check.port(port);
};
function lookupService(address, port, callback) {
  if (arguments.length !== 3) throw check.missing('address', 'port', 'callback');
  checkService(address, port);
  check.function(callback, 'callback');
  describe(address, +port).then(({ hostname, service }) => process.nextTick(callback, null, hostname, service), (error) => process.nextTick(callback, error));
  return { callback, hostname: address, port: +port };
}

// ---- Resolver
const optional = (options, name, fallback, test) => { const { [name]: value = fallback } = { ...options }; test(value, `options.${name}`); return value + 0; };
class ResolverBase {
  constructor(options = undefined) {
    const timeout = optional(options, 'timeout', -1, (value, name) => check.int32(value, name, -1)), tries = optional(options, 'tries', 4, (value, name) => check.int32(value, name, 1));
    this._handle = new Channel(timeout, tries, optional(options, 'maxTimeout', 0, (value, name) => check.uint32(value, name)));
  }
  cancel() { this._handle.cancel(); }
  getServers() { return (this._handle.getServers() || []).map(([host, port]) => (!port || port === PORT ? host : `${isIP(host) === 6 ? `[${host}]` : host}:${port}`)); }
  setServers(servers) {
    check.array(servers, 'servers');
    const all = [];
    servers.forEach((server, i) => {
      check.string(server, `servers[${i}]`);
      if (isIP(server)) return void all.push([isIP(server), server, PORT]);
      const [, host, port] = /^\[([^[\]]*)\](?::(\d+))?/.exec(server) ?? /^([^:]+)(?::(\d+))?$/.exec(server) ?? [], family = isIP(host ?? '');
      if (!family) throw check.make(TypeError, 'ERR_INVALID_IP_ADDRESS', `Invalid IP address: ${server}`);
      all.push([family, host, check.port(Number(port) || PORT)]);
    });
    if (this._handle.setServers(all) === PENDING) throw check.make(Error, 'ERR_DNS_SET_SERVERS_FAILED', `c-ares failed to set servers: "There are pending queries." [${servers}]`);
  }
  setLocalAddress(ipv4, ipv6) {
    whole(ipv4, 'ipv4');
    if (ipv6 !== undefined) whole(ipv6, 'ipv6');
    this._handle.setLocalAddress(ipv4, ipv6);
  }
}
const METHODS = { resolveAny: 'queryAny', resolve4: 'queryA', resolve6: 'queryAaaa', resolveCaa: 'queryCaa', resolveCname: 'queryCname', resolveMx: 'queryMx', resolveNs: 'queryNs', resolveTlsa: 'queryTlsa', resolveTxt: 'queryTxt', resolveSrv: 'querySrv', resolvePtr: 'queryPtr', resolveNaptr: 'queryNaptr', resolveSoa: 'querySoa', reverse: 'getHostByAddr' };
const KINDS = { __proto__: null, ANY: 'resolveAny', A: 'resolve4', AAAA: 'resolve6', CAA: 'resolveCaa', CNAME: 'resolveCname', MX: 'resolveMx', NS: 'resolveNs', TLSA: 'resolveTlsa', TXT: 'resolveTxt', SRV: 'resolveSrv', PTR: 'resolvePtr', NAPTR: 'resolveNaptr', SOA: 'resolveSoa' };
// Asks, and calls `done(error, result)`.
const ask = (handle, query, name, ttl, done) => {
  const finish = timed('dns', query, { host: name, ttl });
  const request = {
    hostname: name, ttl,
    oncomplete(error, result, ttls) {
      if (error) return done(failure(error, query, name));
      if (ttls && ttl) result = result.map((address, i) => ({ address, ttl: ttls[i] }));
      finish?.({ result });
      done(null, result);
    },
  };
  const error = handle[query](request, name);
  if (error) throw failure(error, query, name);
  return request;
};
const makeResolver = (method, resolve) => {
  class Resolver extends ResolverBase {}
  const by = { __proto__: null };
  for (const [name, query] of Object.entries(METHODS)) by[name] = Resolver.prototype[name] = Object.defineProperty(method(query), 'name', { value: query });
  Resolver.prototype.resolve = resolve(by);
  return Resolver;
};
const Resolver = makeResolver(
  (query) => function (name, options, callback) {
    if (arguments.length <= 2) { callback = options; options = undefined; }
    whole(name, 'name');
    check.function(callback, 'callback');
    return ask(this._handle, query, name, !!options?.ttl, callback);
  },
  (by) => function resolve(hostname, rrtype, callback) {
    if (typeof rrtype === 'function') { callback = rrtype; rrtype = 'A'; } else if (typeof rrtype !== 'string') throw check.invalidType('rrtype', 'string', rrtype);
    if (!KINDS[rrtype]) throw check.invalidValue('rrtype', rrtype);
    return by[KINDS[rrtype]].call(this, hostname, callback);
  },
);
const PromiseResolver = makeResolver(
  (query) => function (name, options) {
    whole(name, 'name');
    return new Promise((resolve, reject) => { ask(this._handle, query, name, !!options?.ttl, (error, result) => { if (error) reject(error); else resolve(result); }); });
  },
  (by) => function resolve(hostname, rrtype = 'A') {
    check.string(rrtype, 'rrtype');
    if (!KINDS[rrtype]) throw check.invalidValue('rrtype', rrtype);
    return by[KINDS[rrtype]].call(this, hostname);
  },
);

// The functions of the module are those of a resolver that both kinds share.
const bindTo = (resolver) => {
  for (const [target, { prototype }] of [[callbacks, Resolver], [promises, PromiseResolver]]) {
    for (const key of ['getServers', 'resolve', ...Object.keys(METHODS)]) target[key] = prototype[key].bind(resolver);
  }
};
const setServers = (servers) => { const resolver = new Resolver(); resolver.setServers(servers); bindTo(resolver); };
const promises = {
  lookup(hostname, options) {
    if (hostname) whole(hostname, 'hostname');
    if (options !== undefined && typeof options !== 'object' && typeof options !== 'number') throw check.invalidType('options', ['integer', 'object'], options);
    const wanted = settings(options, false), known = hostname ? isIP(hostname) : 0;
    if (!hostname) return Promise.reject(noName(hostname));
    return (known ? Promise.resolve([{ address: hostname, family: known }]) : find(hostname, wanted)).then((found) => (wanted.all ? found : found[0]));
  },
  lookupService(address, port) {
    if (arguments.length !== 2) throw check.missing('address', 'port');
    checkService(address, port);
    return describe(address, +port);
  },
  Resolver: PromiseResolver, getDefaultResultOrder, setDefaultResultOrder, setServers, ...CODES,
};
const callbacks = module.exports = { lookup, lookupService, Resolver, getDefaultResultOrder, setDefaultResultOrder, setServers, ADDRCONFIG, ALL, V4MAPPED, ...CODES };
bindTo(new Resolver());
Object.defineProperty(callbacks, 'promises', { configurable: true, enumerable: true, get: () => promises });
// util.promisify gives an object for what the callback gets as two values.
const { custom } = require('util').promisify;
for (const [run, names] of [[lookup, ['address', 'family']], [lookupService, ['hostname', 'service']]]) {
  Object.defineProperty(run, custom, { value: (...args) => new Promise((resolve, reject) => {
    run(...args, (error, ...got) => { if (error) reject(error); else resolve(got.length > 1 ? Object.fromEntries(names.map((name, i) => [name, got[i]])) : got[0]); });
  }) });
}
