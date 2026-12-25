// Asks DNS servers, as c-ares does it for Node: over UDP, and over TCP when an answer does not fit.
// node:dns has the functions that programs call.
const { isIP } = require('net');
const TYPES = { A: 1, NS: 2, CNAME: 5, SOA: 6, PTR: 12, MX: 15, TXT: 16, AAAA: 28, SRV: 33, NAPTR: 35, TLSA: 52, ANY: 255, CAA: 257 };
const NAMES = new Map(Object.entries(TYPES).map(([name, number]) => [number, name]));
const REFUSALS = { 1: 'EFORMERR', 2: 'ESERVFAIL', 3: 'ENOTFOUND', 4: 'ENOTIMP', 5: 'EREFUSED' };
const PENDING = -1000; // servers cannot change while there are questions
const HEAD = 12, TRUNCATED = 0x0200, ANSWER = 0x8000, WANT_RECURSION = 0x0100;
const PORT = 53, TIMEOUT = 2000, MOST = 65535;

const bad = (code) => Object.assign(new Error(code), { code });

// ---- Messages
const writeName = (name) => {
  const parts = [];
  let all = 1;
  if (name.endsWith('.')) name = name.slice(0, -1);
  for (const label of name === '' ? [] : name.split('.')) {
    const bytes = Buffer.from(label);
    if (!bytes.length || bytes.length > 63) throw bad('EBADNAME');
    all += bytes.length + 1;
    parts.push(Buffer.of(bytes.length), bytes);
  }
  if (all > 255) throw bad('EBADNAME');
  return Buffer.concat([...parts, Buffer.of(0)]);
};
const question = (id, name, type) => {
  const head = Buffer.alloc(HEAD), tail = Buffer.alloc(4);
  head.writeUInt16BE(id, 0);
  head.writeUInt16BE(WANT_RECURSION, 2);
  head.writeUInt16BE(1, 4);
  tail.writeUInt16BE(type, 0);
  tail.writeUInt16BE(1, 2);
  return Buffer.concat([head, writeName(name), tail]);
};

// Reads a message. What is not one throws, and is then as if it had not come.
class Reader {
  constructor(bytes, at = 0, end = bytes.length) { this.bytes = bytes; this.at = at; this.end = end; }
  take(count) {
    if (this.at + count > this.end) throw bad('EBADRESP');
    this.at += count;
    return this.bytes.subarray(this.at - count, this.at);
  }
  byte() { return this.take(1)[0]; }
  short() { return this.take(2).readUInt16BE(); }
  long() { return this.take(4).readUInt32BE(); }
  text() { return this.take(this.byte()).toString('latin1'); }
  rest() { return this.take(this.end - this.at); }
  name() {
    const labels = [];
    let from = this, before = this.at;
    for (;;) {
      const size = from.byte();
      if (!size) break;
      if (size < 64) { labels.push(from.take(size).toString('latin1').replace(/["$().;@\\]/g, '\\$&').replace(/[^\x20-\x7e]/g, (one) => `\\${String(one.charCodeAt(0)).padStart(3, '0')}`)); continue; }
      if (size < 192) throw bad('EBADRESP');
      const to = (size & 63) << 8 | from.byte();
      if (to >= before) throw bad('EBADRESP'); // only back, so that it ends
      before = to;
      from = new Reader(this.bytes, to);
    }
    return labels.join('.');
  }
}
const six = (bytes) => new URL(`http://[${bytes.toString('hex').match(/.{4}/g).join(':')}]`).hostname.slice(1, -1).replace(/^::(ffff:)?([\da-f]+):([\da-f]+)$/, (all, mapped, high, low) => {
  // The system writes these with an IPv4 address at the end.
  const [a, b] = [parseInt(high, 16), parseInt(low, 16)];
  return `::${mapped ?? ''}${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
});
const READ = {
  __proto__: null,
  A(from) { return { address: from.take(4).join('.') }; },
  AAAA(from) { return { address: six(from.take(16)) }; },
  NS(from) { return { value: from.name() }; },
  CNAME(from) { return { value: from.name() }; },
  PTR(from) { return { value: from.name() }; },
  MX(from) { const priority = from.short(); return { exchange: from.name(), priority, type: 'MX' }; },
  TXT(from) { const entries = []; do entries.push(from.text()); while (from.at < from.end); return { entries }; },
  SRV(from) { const priority = from.short(), weight = from.short(), port = from.short(); return { name: from.name(), port, priority, weight, type: 'SRV' }; },
  NAPTR(from) { const order = from.short(), preference = from.short(), flags = from.text(), service = from.text(), regexp = from.text(); return { flags, service, regexp, replacement: from.name(), order, preference }; },
  SOA(from) { const nsname = from.name(), hostmaster = from.name(); return { nsname, hostmaster, serial: from.long(), refresh: from.long(), retry: from.long(), expire: from.long(), minttl: from.long() }; },
  CAA(from) { const critical = from.byte(), key = from.text(); return { critical, type: 'CAA', [key]: from.rest().toString() }; },
  TLSA(from) { const certUsage = from.byte(), selector = from.byte(), match = from.byte(); return { certUsage, selector, match, data: new Uint8Array(from.rest()).buffer }; },
};
// { flags, records: [{ type, ttl, value }] } of the answers, or nothing if it answers another question.
const readAnswer = (bytes, asked) => {
  const from = new Reader(bytes), id = from.short(), flags = from.short(), counts = [from.short(), from.short(), from.short(), from.short()];
  if (id !== asked.readUInt16BE(0) || !(flags & ANSWER) || counts[0] !== 1) return;
  const wanted = new Reader(asked, HEAD);
  if (from.name().toLowerCase() !== wanted.name().toLowerCase() || from.short() !== wanted.short() || from.short() !== wanted.short()) return;
  const records = [];
  if (flags & TRUNCATED) return { flags, records };
  for (const section of [1, 2, 3]) {
    for (let i = 0; i < counts[section]; i++) {
      from.name();
      const type = NAMES.get(from.short()), kind = from.short(), ttl = from.long(), size = from.short(), start = from.at;
      from.take(size);
      if (section !== 1 || kind !== 1 || !READ[type]) continue;
      const inside = new Reader(bytes, start, start + size), value = READ[type](inside);
      if (inside.at !== inside.end) throw bad('EBADRESP');
      records.push({ type, ttl, value });
    }
  }
  return { flags, records };
};

// ---- What the functions answer
const of = (records, type) => records.filter((one) => one.type === type);
const values = (type, pick) => (records) => of(records, type).map(({ value }) => (pick ? value[pick] : value));
const addresses = (type) => (records) => {
  const found = of(records, type), shortest = Math.min(...of(records, 'CNAME').map(({ ttl }) => ttl));
  return [found.map(({ value }) => value.address), found.map(({ ttl }) => Math.min(ttl, shortest))];
};
const everything = (records) => {
  const alias = of(records, 'CNAME').slice(0, 1), all = [];
  for (const one of alias.length ? alias : of(records, 'A')) all.push(one);
  for (const type of ['AAAA', 'MX', 'NS', 'TXT', 'PTR', 'SRV', 'NAPTR', 'SOA', 'CAA', 'TLSA']) all.push(...of(records, type));
  return all.map(({ type, ttl, value }) => ({ ...value, ...((type === 'A' || type === 'AAAA') && { ttl }), ...(!value.type && { type }) }));
};
const QUERIES = {
  queryAny: ['ANY', everything], queryA: ['A', addresses('A')], queryAaaa: ['AAAA', addresses('AAAA')], queryCaa: ['CAA', values('CAA')],
  queryCname: ['CNAME', (records) => values('CNAME', 'value')(records).slice(0, 1)], queryMx: ['MX', values('MX')], queryNs: ['NS', values('NS', 'value')],
  queryTlsa: ['TLSA', values('TLSA')], queryTxt: ['TXT', values('TXT', 'entries')], querySrv: ['SRV', values('SRV')], queryPtr: ['PTR', values('PTR', 'value')],
  queryNaptr: ['NAPTR', values('NAPTR')], querySoa: ['SOA', (records) => values('SOA')(records).slice(0, 1)],
};

// ---- The system's settings
const linesOf = (path) => { try { return require('fs').readFileSync(path, 'utf8').split('\n').map((line) => line.replace(/[#;].*/, '').trim().split(/\s+/)); } catch { return []; } };
const systemServers = () => {
  const found = linesOf('/etc/resolv.conf').filter(([word, address]) => word === 'nameserver' && isIP(address)).map(([, address]) => [address, PORT]);
  return found.length ? found : [['127.0.0.1', PORT]];
};
const plain = (address) => (isIP(address) === 6 ? new URL(`http://[${address.replace(/%.*/, '')}]`).hostname : address);
const namesInHosts = (address) => { const wanted = plain(address); return linesOf('/etc/hosts').filter(([one]) => isIP(one) && plain(one) === wanted).flatMap(([, ...names]) => names); };
const reversed = (address) => {
  if (isIP(address) === 4) return `${address.split('.').reverse().join('.')}.in-addr.arpa`;
  const [head, tail = ''] = plain(address).slice(1, -1).split('::'), groups = (text) => (text ? text.split(':') : []);
  const [first, last] = [groups(head), groups(tail)], all = [...first, ...Array(8 - first.length - last.length).fill('0'), ...last];
  return `${[...all.map((group) => group.padStart(4, '0')).join('')].reverse().join('.')}.ip6.arpa`;
};

const straight = (host, options, callback) => { const family = isIP(host); if (options?.all) callback(null, [{ address: host, family }]); else callback(null, host, family); };
class Channel {
  #servers; #timeout; #tries; #most; #open = new Set(); #local = {};
  constructor(timeout, tries, most) {
    this.#timeout = timeout > 0 ? timeout : TIMEOUT;
    this.#tries = tries;
    this.#most = most || Infinity;
  }
  getServers() { return (this.#servers ??= systemServers()).map((one) => [...one]); }
  setServers(servers) {
    if (this.#open.size) return PENDING;
    this.#servers = servers.map(([, address, port]) => [address, port]);
    return 0;
  }
  setLocalAddress(first, second) {
    const local = {};
    for (const address of second === undefined ? [first] : [first, second]) {
      const family = isIP(address);
      if (!family) throw new Error('Invalid IP address.');
      if (local[family]) throw new Error(`Cannot specify two IPv${family} addresses.`);
      local[family] = address;
    }
    this.#local = local;
  }
  cancel() { for (const query of [...this.#open]) query.finish('ECANCELLED'); }
  getHostByAddr(request, address) {
    if (!isIP(address)) return -22;
    const known = namesInHosts(address);
    if (known.length) setImmediate(() => request.oncomplete(0, known)); else this.#ask(request, reversed(address), 'PTR', values('PTR', 'value'));
    return 0;
  }
  // Tries each server in turn, all of them as often as asked, and waits longer each time around.
  #ask(request, name, type, pick) {
    let round = 0, stop, last = 'ETIMEOUT', done = false;
    const query = {
      finish: (error, result, ttls) => {
        if (done) return;
        done = true;
        this.#open.delete(query);
        stop?.();
        setImmediate(() => request.oncomplete(error, result, ttls));
      },
    };
    this.#open.add(query);
    if (/[^\0-\x7f]/.test(name)) name = require('url').domainToASCII(name);
    if (/\.onion\.?$/i.test(name)) return query.finish('ENOTFOUND'); // RFC 7686
    let asked;
    try { asked = question(0, name, TYPES[type]); } catch ({ code }) { return query.finish(code); }
    const servers = this.getServers();
    if (!servers.length) return query.finish('UNKNOWN_ARES_ERROR');
    const answered = (bytes) => {
      const { flags, records } = bytes, refusal = REFUSALS[flags & 15];
      if (refusal || flags & 15) return query.finish(refusal ?? 'EBADRESP');
      const [result, ttls] = type === 'A' || type === 'AAAA' ? pick(records) : [pick(records)];
      if (!result.length) return query.finish('ENODATA');
      query.finish(0, type === 'SOA' ? result[0] : result, ttls);
    };
    const next = () => {
      if (done) return;
      if (round >= this.#tries * servers.length) return query.finish(last);
      const [address, port] = servers[round % servers.length], wait = Math.min(this.#timeout * 2 ** Math.floor(round / servers.length), this.#most, 2 ** 31 - 1);
      round++;
      asked.writeUInt16BE(require('crypto').randomInt(MOST + 1), 0);
      const timer = setTimeout(() => failed('ETIMEOUT'), wait);
      let close = this.#overUdp(address, port, asked, (answer) => {
        if (!(answer.flags & TRUNCATED)) return answered(answer);
        close();
        close = this.#overTcp(address, port, asked, answered, failed);
      }, failed);
      stop = () => { clearTimeout(timer); close(); };
      function failed(code) { stop(); last = code; next(); }
    };
    next();
  }
  #overUdp(address, port, asked, heard, failed) {
    const family = isIP(address), socket = require('dgram').createSocket({ type: `udp${family}`, lookup: straight });
    let open = true;
    const close = () => { if (open) { open = false; socket.close(); } };
    const fail = (error) => { if (open) failed(error.code === 'ECONNREFUSED' ? 'ECONNREFUSED' : 'ETIMEOUT'); };
    socket.on('error', fail);
    socket.on('message', (bytes) => { let answer; try { answer = readAnswer(bytes, asked); } catch { return; } if (answer && open) heard(answer); });
    socket.bind({ port: 0, address: this.#local[family], exclusive: true }, () => {
      if (!open) return;
      socket.connect(port, address, (error) => { if (error) return fail(error); if (open) socket.send(asked, (wrong) => { if (wrong) fail(wrong); }); });
    });
    return close;
  }
  #overTcp(address, port, asked, heard, failed) {
    const socket = require('net').connect({ port, host: address, localAddress: this.#local[isIP(address)], lookup: straight }), size = Buffer.alloc(2);
    let got = Buffer.alloc(0);
    size.writeUInt16BE(asked.length);
    const fail = (code) => { if (!socket.destroyed || code === 'ECONNREFUSED') failed(code); };
    socket.on('error', ({ code }) => fail(code === 'ECONNREFUSED' ? code : 'ETIMEOUT'));
    socket.on('end', () => fail('ECONNREFUSED'));
    socket.on('data', (bytes) => {
      got = Buffer.concat([got, bytes]);
      if (got.length < 2 || got.length < 2 + got.readUInt16BE()) return;
      let answer;
      try { answer = readAnswer(got.subarray(2, 2 + got.readUInt16BE()), asked); } catch { /* as below */ }
      if (answer && !(answer.flags & TRUNCATED)) heard(answer); else fail('EBADRESP');
    });
    socket.end(Buffer.concat([size, asked]));
    return () => socket.destroy();
  }
  static {
    for (const [name, [type, pick]] of Object.entries(QUERIES)) this.prototype[name] = function (request, host) { this.#ask(request, host, type, pick); return 0; };
  }
}
module.exports = { Channel, PENDING };
