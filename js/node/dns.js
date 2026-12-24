// node:dns: names to addresses, by the system's resolver.
const { isIP } = require('net');
const { operation, FILE, splitAddress } = globalThis.__bao_internal;
const LOOKUP = 101;
const failure = (code, name, syscall) => Object.assign(new Error(`${syscall} ${code} ${name}`), { errno: code === 'ENOTFOUND' ? -3008 : undefined, code, syscall, hostname: name });
const addresses = async (name, syscall) => {
  let text;
  try { text = await operation(FILE, LOOKUP, name); } catch { throw failure('ENOTFOUND', name, syscall); }
  const found = new TextDecoder().decode(text).split('\n').slice(0, -1).map((line) => { const { address } = splitAddress(line); return { address, family: address.includes(':') ? 6 : 4 }; });
  return [...new Map(found.map((one) => [one.address, one])).values()];
};
const lookup = async (name, options = {}) => {
  if (typeof options === 'number') options = { family: options };
  const family = { IPv4: 4, IPv6: 6 }[options.family] ?? options.family ?? 0;
  let all = !name ? [{ address: family === 6 ? '::1' : '127.0.0.1', family: family || 4 }] : isIP(name) ? [{ address: name, family: isIP(name) }] : await addresses(name, 'getaddrinfo');
  if (family) all = all.filter((one) => one.family === family);
  if (!all.length) throw failure('ENOTFOUND', name, 'getaddrinfo');
  return options.all ? all : all[0];
};
const resolver = (family, syscall) => async (name) => {
  const all = (await addresses(name, syscall)).filter((one) => one.family === family).map(({ address }) => address);
  if (!all.length) throw failure('ENODATA', name, syscall);
  return all;
};
const lacking = (name) => async () => { throw Object.assign(new Error(`bao has no dns.${name} yet`), { code: 'ERR_METHOD_NOT_IMPLEMENTED' }); };
const promises = { lookup, resolve4: resolver(4, 'queryA'), resolve6: resolver(6, 'queryAaaa') };
promises.resolve = (name, type = 'A') => (type === 'A' ? promises.resolve4(name) : type === 'AAAA' ? promises.resolve6(name) : lacking(`resolve for ${type}`)());
for (const name of ['resolveMx', 'resolveTxt', 'resolveSrv', 'resolveNs', 'resolveCname', 'resolveCaa', 'resolveNaptr', 'resolvePtr', 'resolveSoa', 'resolveAny', 'reverse', 'lookupService']) promises[name] = lacking(name);
const callbacks = Object.fromEntries(Object.entries(promises).map(([name, run]) => [name, (...args) => {
  const callback = args.pop();
  run(...args).then((value) => process.nextTick(() => (name === 'lookup' && !args[1]?.all ? callback(null, value.address, value.family) : callback(null, value))), (error) => process.nextTick(callback, error));
}]));
const shared = {
  getServers: () => [], setServers() {}, setDefaultResultOrder() {}, getDefaultResultOrder: () => 'verbatim',
  NODATA: 'ENODATA', NOTFOUND: 'ENOTFOUND', SERVFAIL: 'ESERVFAIL', TIMEOUT: 'ETIMEOUT', REFUSED: 'EREFUSED', ADDRCONFIG: 1024, ALL: 256, V4MAPPED: 2048,
};
Object.assign(promises, shared, { Resolver: class { constructor() { Object.assign(this, promises); } cancel() {} } });
module.exports = { ...callbacks, ...shared, promises, Resolver: class { constructor() { Object.assign(this, callbacks); } cancel() {} } };
Object.defineProperty(callbacks.lookup, require('util').promisify.custom, { value: async (name, options) => { const one = await lookup(name, options); return one; } });
