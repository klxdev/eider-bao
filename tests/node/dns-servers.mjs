// node:dns against a DNS server of its own, over UDP and TCP.
import dgram from 'node:dgram';
import dns from 'node:dns';
import net from 'node:net';
import { once } from 'node:events';
import { promisify } from 'node:util';
const TYPES = { A: 1, NS: 2, CNAME: 5, SOA: 6, PTR: 12, MX: 15, TXT: 16, AAAA: 28, SRV: 33, NAPTR: 35, TLSA: 52, CAA: 257 };
const name = (text) => Buffer.concat([...text.split('.').filter(Boolean).map((label) => Buffer.concat([Buffer.of(Buffer.byteLength(label)), Buffer.from(label)])), Buffer.of(0)]);
const short = (...all) => Buffer.concat(all.map((n) => Buffer.of(n >> 8, n & 255))), long = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; }, text = (t) => Buffer.concat([Buffer.of(Buffer.byteLength(t)), Buffer.from(t)]);
const DATA = {
  A: (a) => Buffer.from(a.split('.').map(Number)), AAAA: (hex) => Buffer.from(hex, 'hex'), NS: name, CNAME: name, PTR: name, MX: ([p, to]) => Buffer.concat([short(p), name(to)]),
  TXT: (all) => Buffer.concat(all.map(text)), SRV: ([p, w, port, to]) => Buffer.concat([short(p, w, port), name(to)]), CAA: ([flag, key, value]) => Buffer.concat([Buffer.of(flag), text(key), Buffer.from(value)]),
  NAPTR: ([order, preference, flags, service, regexp, to]) => Buffer.concat([short(order, preference), text(flags), text(service), text(regexp), name(to)]),
  SOA: ([a, b, ...n]) => Buffer.concat([name(a), name(b), ...n.map(long)]), TLSA: ([a, b, c, hex]) => Buffer.concat([Buffer.of(a, b, c), Buffer.from(hex, 'hex')]),
};
const ZONE = {
  'a.test': [['A', '10.0.0.1', 60], ['A', '10.0.0.2', 70]],
  'six.test': [['AAAA', '20010db8000000000000000000000001', 5], ['AAAA', '00000000000000000000ffff0a000001', 6], ['AAAA', '00000000000000000000000000000001', 7], ['AAAA', '20010db8000100000000000100000001', 8]],
  'alias.test': [['CNAME', 'other.test', 30], ['CNAME', 'a.test', 20], ['A', '10.0.0.1', 60]],
  'ns.test': [['NS', 'one.test', 1], ['NS', 'two.test', 1]], 'mx.test': [['MX', [10, 'mail.test'], 1]], 'ptr.test': [['PTR', 'x.test', 1], ['PTR', 'y.test', 1]],
  'txt.test': [['TXT', ['one', 'two'], 1], ['TXT', [''], 1], ['TXT', ['é'], 1]], 'srv.test': [['SRV', [1, 2, 80, 'web.test'], 1]],
  'naptr.test': [['NAPTR', [30, 100, 's', 'SIP+D2U', '', '_sip._udp.test'], 1]], 'soa.test': [['SOA', ['ns.test', 'root.test', 4000000000, 1, 2, 3, 4], 1]],
  'caa.test': [['CAA', [0, 'issue', 'ca.test'], 1], ['CAA', [128, 'iodef', 'mailto:a@b'], 1]], 'tlsa.test': [['TLSA', [3, 1, 1, 'abcdef'], 1]],
  'all.test': [['TXT', ['t'], 9], ['A', '1.2.3.4', 8], ['MX', [1, 'm.test'], 7], ['NS', 'n.test', 6], ['CAA', [0, 'issue', 'c'], 5], ['SRV', [1, 1, 1, 's.test'], 4], ['AAAA', '00000000000000000000000000000042', 3]],
  'big.test': Array.from({ length: 100 }, (_, i) => ['A', `10.1.0.${i}`, 1]), '4.3.2.10.in-addr.arpa': [['PTR', 'back.test', 1]], [`${'8.'}${'0.'.repeat(23)}8.b.d.0.1.0.0.2.ip6.arpa`]: [['PTR', 'back6.test', 1]],
  'xn--bcher-kva.test': [['A', '10.0.0.9', 1]], 'odd.test': [['NS', 'we ird$.test', 1]],
};
const CODES = { 'format.test': 1, 'fails.test': 2, 'none.test': 3, 'cannot.test': 4, 'refused.test': 5 };
const seen = [];
const answer = (question, tcp) => {
  let at = 12;
  const labels = [];
  while (question[at]) { labels.push(question.toString('latin1', at + 1, at + 1 + question[at])); at += question[at] + 1; }
  const asked = labels.join('.').toLowerCase(), type = question.readUInt16BE(at + 1), end = at + 5;
  seen.push(asked);
  if (asked === 'silent.test') return;
  const all = (ZONE[asked] ?? []).filter(([kind]) => type === 255 || TYPES[kind] === type || kind === 'CNAME'), cut = all.length > 30 && !tcp;
  const head = Buffer.concat([question.subarray(0, 2), short(0x8180 | (cut ? 0x200 : 0) | (CODES[asked] ?? 0), 1, cut ? 0 : all.length, 0, 0)]);
  // The names point to the question.
  return Buffer.concat([head, question.subarray(12, end), ...(cut ? [] : all.flatMap(([kind, value, ttl]) => { const data = DATA[kind](value); return [short(0xc00c, TYPES[kind], 1), long(ttl), short(data.length), data]; }))]);
};
const tcp = net.createServer((socket) => socket.once('data', (data) => { const back = answer(data.subarray(2), true); socket.write(Buffer.concat([short(back.length), back])); }).on('error', () => {}));
// One port for both; the first one free for UDP can be taken for TCP.
let udp, port;
for (let tries = 0; ; tries++) {
  udp = dgram.createSocket('udp4').bind(0, '127.0.0.1');
  await once(udp, 'listening');
  ({ port } = udp.address());
  try { await once(tcp.listen(port, '127.0.0.1'), 'listening'); break; } catch (error) { if (tries === 9) throw error; udp.close(); }
}
udp.on('message', (question, { address, port }) => { const back = answer(question, false); if (back) udp.send(back, port, address); });

const { Resolver } = dns.promises, resolver = new Resolver({ timeout: 100, tries: 2 });
resolver.setServers([`127.0.0.1:${port}`]);
const show = async (label, work) => { try { console.log(label, await work); } catch ({ message, code, errno, syscall, hostname }) { console.log(label, message, { code, errno, syscall, hostname }); } };
for (const [method, host, options] of [['resolve4', 'a.test'], ['resolve4', 'A.Test', { ttl: true }], ['resolve6', 'six.test', { ttl: true }], ['resolve4', 'alias.test', { ttl: true }], ['resolveCname', 'alias.test'], ['resolveNs', 'ns.test'], ['resolveMx', 'mx.test'],
  ['resolvePtr', 'ptr.test'], ['resolveTxt', 'txt.test'], ['resolveSrv', 'srv.test'], ['resolveCaa', 'caa.test'], ['resolveAny', 'all.test'], ['resolveAny', 'alias.test'],
  ['resolve4', 'b\u00fccher.test'], ['resolve4', 'a.test.'], ['reverse', '10.2.3.4'], ['reverse', '2001:db8::8'], ['resolve4', 'ns.test'], ['resolveMx', 'nothing.test'], ['resolveAny', 'nothing.test'], ['resolveSoa', 'nothing.test'],
  ['resolve4', 'format.test'], ['resolve4', 'fails.test'], ['resolve4', 'none.test'], ['resolve4', 'cannot.test'], ['resolve4', 'refused.test'], ['resolve4', 'silent.test'], ['resolve4', 'x.onion'], ['resolve4', `${'x'.repeat(64)}.test`], ['resolve4', 'a..test'], ['reverse', 'nonsense']]) await show(`${method} ${host}`, resolver[method](host, options));
// Node also gives these two a `type` of undefined.
console.log(JSON.stringify([await resolver.resolveNaptr('naptr.test'), await resolver.resolveSoa('soa.test')]));
const [{ data, ...rest }] = await resolver.resolveTlsa('tlsa.test');
console.log(rest, Buffer.from(data));
console.log('big', (await resolver.resolve4('big.test')).length);
console.log('asked again', seen.filter((one) => one === 'silent.test').length);
// The second server is asked when nobody is at the first.
const free = dgram.createSocket('udp4').bind(0, '127.0.0.1');
await once(free, 'listening');
const nobody = `127.0.0.1:${free.address().port}`;
free.close();
await once(free, 'close');
const two = new Resolver({ timeout: 200, tries: 1 });
two.setServers([nobody, `127.0.0.1:${port}`]);
await show('second', two.resolve4('a.test'));
two.setServers([nobody]);
await show('nobody', two.resolve4('a.test'));
two.setServers([]);
await show('no server', two.resolve4('a.test'));
two.setServers([`127.0.0.1:${port}`, '[::1]:5353', '::1', '1.1.1.1:53']);
console.log(two.getServers().map((one) => one.replace(port, 'port')));
two.setLocalAddress('127.0.0.1');
await show('from', two.resolve('mx.test', 'MX'));
// The module's own functions share a resolver, those with callbacks and those with promises.
dns.setServers([`127.0.0.1:${port}`]);
console.log(await dns.promises.resolve('a.test'), await new Promise((resolve) => dns.resolve('a.test', 'A', (error, all) => resolve(all))), dns.promises.getServers().length);
console.log(await promisify(dns.lookup)('127.0.0.1'), await promisify(dns.lookup)('::1', { all: true }), await promisify(dns.resolveMx)('mx.test'));
await show('unknown', dns.promises.lookup('name.invalid'));
console.log((await dns.promises.lookup('localhost', 4)).address, typeof (await dns.promises.lookupService('127.0.0.1', 80)).hostname);
udp.close();
tcp.close();
