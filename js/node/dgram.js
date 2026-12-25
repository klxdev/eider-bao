// node:dgram: UDP sockets. host/udp.cpp does the calls, which never wait, and the event loop says when
// there is something to read.
const EventEmitter = require('events');
const dns = require('dns');
const made = require('diagnostics_channel').channel('udp.socket');
const { BlockList, isIP } = require('net');
const { nextId, check, callable } = globalThis.__bao_internal;

const [OPEN, BIND, CONNECT, DISCONNECT, SEND, RECEIVE, NAME, OPTION, MEMBER, SOURCE, INTERFACE, SHUTDOWN, CLOSE, ADOPT, , ERROR] = Array.from({ length: 16 }, (_, i) => i + 1);
const REUSE_ADDRESS = 1, ONLY_IPV6 = 2, REUSE_PORT = 4;
const BROADCAST = 1, TTL = 2, MULTICAST_TTL = 3, MULTICAST_LOOP = 4, RECEIVE_BUFFER = 5, SEND_BUFFER = 6;
const EAGAIN = -11, EBADF = -9;
const WAIT = 12; // Read in host/host.h
const MANY = 64; // how many messages are taken before others get their turn

const codeOf = (number) => { const name = __bao_udp(ERROR, 0, undefined, undefined, -number); return typeof name === 'number' ? 'UNKNOWN' : __bao_decode(name, false); };
const failure = (number, syscall, address, port) => {
  const code = codeOf(number), where = address ? ` ${address}${port ? `:${port}` : ''}` : '';
  return Object.assign(new Error(`${syscall} ${code}${where}`), { errno: number, code, syscall, ...(address && { address }), ...(port && { port }) });
};
const wrong = (code, message, Kind = Error) => check.make(Kind, code, message);
const blocked = (address) => wrong('ERR_IP_BLOCKED', `IP(${address}) is blocked by net.BlockList`);
const connectedAlready = () => wrong('ERR_SOCKET_DGRAM_IS_CONNECTED', 'Already connected');
const notConnected = () => wrong('ERR_SOCKET_DGRAM_NOT_CONNECTED', 'Not connected');
const MESSAGE = ['Buffer', 'TypedArray', 'DataView', 'string'];

const slice = (buffer, offset, length) => {
  if (typeof buffer === 'string') buffer = Buffer.from(buffer);
  else if (!ArrayBuffer.isView(buffer)) throw check.invalidType('buffer', MESSAGE, buffer);
  offset >>>= 0;
  length >>>= 0;
  if (offset > buffer.byteLength) throw wrong('ERR_BUFFER_OUT_OF_BOUNDS', '"offset" is outside of buffer bounds', RangeError);
  if (offset + length > buffer.byteLength) throw wrong('ERR_BUFFER_OUT_OF_BOUNDS', '"length" is outside of buffer bounds', RangeError);
  return Buffer.from(buffer.buffer, buffer.byteOffset + offset, length);
};
const bytesOf = (part) => (typeof part === 'string' ? Buffer.from(part) : ArrayBuffer.isView(part) ? Buffer.from(part.buffer, part.byteOffset, part.byteLength) : null);

const UNBOUND = 0, BINDING = 1, BOUND = 2;
class Socket extends EventEmitter {
  #fd = -1; #bound = UNBOUND; #connected = UNBOUND; #closed = false; #queue; #waiting = 0; #ref = true; #lookup; #options; #sending = { size: 0, count: 0 }; #six;
  constructor(type, listener) {
    super();
    const options = type !== null && typeof type === 'object' ? type : {};
    if (options === type) type = options.type;
    if (type !== 'udp4' && type !== 'udp6') throw wrong('ERR_SOCKET_BAD_TYPE', 'Bad socket type specified. Valid types are: udp4, udp6', TypeError);
    const { lookup, signal, receiveBlockList, sendBlockList } = options;
    if (lookup !== undefined) check.function(lookup, 'lookup');
    for (const size of ['recvBufferSize', 'sendBufferSize']) if (options[size] !== undefined) check.uint32(options[size], `options.${size}`);
    for (const [name, list] of [['options.receiveBlockList', receiveBlockList], ['options.sendBlockList', sendBlockList]]) if (list && !BlockList.isBlockList(list)) throw check.invalidType(name, 'net.BlockList', list);
    this.type = type;
    this.#six = type === 'udp6';
    this.#lookup = lookup;
    this.#options = options;
    if (typeof listener === 'function') this.on('message', listener);
    if (signal !== undefined) {
      check.signal(signal, 'options.signal');
      const stop = () => { if (!this.#closed) this.close(); };
      if (signal.aborted) process.nextTick(stop);
      else {
        signal.addEventListener('abort', stop, { once: true });
        this.once('close', () => signal.removeEventListener('abort', stop));
      }
    }
    if (made.hasSubscribers) made.publish({ socket: this });
  }
  static descriptorOf(socket) { return socket.#fd; }
  get #any() { return this.#six ? '::' : '0.0.0.0'; }
  get #local() { return this.#six ? '::1' : '127.0.0.1'; }
  #running() { if (this.#closed) throw wrong('ERR_SOCKET_DGRAM_NOT_RUNNING', 'Not running'); }
  #find(address, callback) {
    const family = this.#six ? 6 : 4;
    if (this.#lookup) this.#lookup(address, family, callback);
    else if (isIP(address) === family) process.nextTick(callback, null, address, family);
    else dns.lookup(address, family, callback);
  }
  #open() {
    if (this.#fd < 0) this.#fd = __bao_udp(OPEN, 0, undefined, undefined, this.#six ? 6 : 4);
    return this.#fd;
  }
  // Runs `next` when the socket is bound, or not at all if that fails.
  #later(next) {
    if (this.#queue) return void this.#queue.push(next);
    this.#queue = [next];
    const failed = () => { this.removeListener('listening', ready); this.#queue = undefined; };
    const ready = () => {
      this.removeListener(EventEmitter.errorMonitor, failed);
      const queue = this.#queue;
      this.#queue = undefined;
      for (const one of queue) one();
    };
    this.once(EventEmitter.errorMonitor, failed);
    this.once('listening', ready);
  }
  #bindTo(address, port) {
    const { reuseAddr, reusePort, ipv6Only, recvBufferSize, sendBufferSize } = this.#options;
    let error = Math.min(this.#open(), 0);
    if (!error) error = __bao_udp(BIND, this.#fd, address, undefined, port, (reuseAddr ? REUSE_ADDRESS : 0) | (ipv6Only ? ONLY_IPV6 : 0) | (reusePort ? REUSE_PORT : 0));
    if (error) return error;
    this.#bound = BOUND;
    if (recvBufferSize) this.setRecvBufferSize(recvBufferSize);
    if (sendBufferSize) this.setSendBufferSize(sendBufferSize);
    this.#listen();
    return 0;
  }
  #listen() {
    const id = nextId(), fd = this.#fd;
    this.#waiting = id;
    __bao_op(id, WAIT, fd, 'wait').then(async () => {
      this.#waiting = 0;
      for (let i = 0; i < MANY && !this.#closed; i++) {
        if (i) await undefined; // what a message led to comes before the next one
        if (!this.#receive()) break;
      }
      if (this.#closed) __bao_udp(CLOSE, fd); else this.#listen();
    });
    if (!this.#ref) __bao_hold(id, false);
  }
  #receive() {
    if (this.#closed) return false;
    const got = __bao_udp(RECEIVE, this.#fd);
    try {
      if (typeof got === 'number') {
        if (got === EAGAIN) return false;
        this.emit('error', failure(got, 'recvmsg'));
        return true;
      }
      const end = got.indexOf(0), [address, port] = __bao_decode(got.subarray(0, end), false).split(' ');
      const from = { address, family: this.#six ? 'IPv6' : 'IPv4', port: Number(port), size: got.length - end - 1 };
      if (this.#options.receiveBlockList?.check(address, this.#six ? 'ipv6' : 'ipv4')) return true;
      this.emit('message', Buffer.from(got.buffer, got.byteOffset + end + 1, from.size), from);
    } catch (error) { process.nextTick(() => { throw error; }); }
    return true;
  }
  bind(port, address, callback) {
    this.#running();
    if (this.#bound !== UNBOUND) throw wrong('ERR_SOCKET_ALREADY_BOUND', 'Socket is already bound');
    let exclusive, fd;
    callback = [port, address, callback].find((one) => typeof one === 'function');
    if (port !== null && typeof port === 'object') ({ port, address, exclusive, fd } = port);
    if (typeof port === 'function') port = 0;
    if (typeof address === 'function') address = '';
    if (fd !== undefined && !(Number.isInteger(fd) && fd >= 0)) fd = undefined;
    this.#bound = BINDING;
    if (callback) {
      const failed = () => { this.removeListener('listening', ready); };
      const ready = () => { this.removeListener(EventEmitter.errorMonitor, failed); callback.call(this); };
      this.once(EventEmitter.errorMonitor, failed);
      this.once('listening', ready);
    }
    const lost = (error) => { this.#bound = UNBOUND; this.emit('error', error); };
    if (fd !== undefined) {
      const family = __bao_udp(ADOPT, fd);
      if (family < 0) {
        this.#bound = UNBOUND;
        if (family === -22 || family === -88) throw wrong('ERR_INVALID_FD_TYPE', 'Unsupported fd type: UNKNOWN', TypeError);
        throw failure(family, 'open');
      }
      this.#fd = fd;
      this.#bound = BOUND;
      this.#listen();
      process.nextTick(() => { if (!this.#closed) this.emit('listening'); });
      return this;
    }
    this.#find(address || this.#any, (error, ip) => {
      if (this.#closed) return;
      if (error) return lost(error);
      const { clusterServer } = globalThis.__bao_internal; // in a worker of node:cluster
      if (clusterServer && !exclusive && !this.#options.reusePort) {
        const { reuseAddr, ipv6Only } = this.#options;
        return void clusterServer(this, { address: ip, port: port | 0, addressType: this.type, fd: -1, flags: (reuseAddr ? REUSE_ADDRESS : 0) | (ipv6Only ? ONLY_IPV6 : 0) }, (number, given, { leave }) => {
          if (this.#closed) { given?.close(); return void leave?.(); }
          if (number) return lost(failure(number, 'bind', ip, port | 0));
          if (this.#fd >= 0) __bao_udp(CLOSE, this.#fd);
          this.#fd = given.fd;
          this.#bound = BOUND;
          this.once('close', leave);
          this.#listen();
          this.emit('listening');
        });
      }
      const number = this.#bindTo(ip, port | 0);
      if (number) return lost(failure(number, 'bind', ip, port | 0));
      this.emit('listening');
    });
    return this;
  }
  #numeric(address, name) {
    check.string(address, name);
    if (isIP(address) !== (this.#six ? 6 : 4)) throw check.invalidValue(name, address, `must be a numeric ${this.#six ? 'IPv6' : 'IPv4'} address`);
    return address;
  }
  bindSync(options = {}) {
    this.#running();
    if (this.#bound !== UNBOUND) throw wrong('ERR_SOCKET_ALREADY_BOUND', 'Socket is already bound');
    check.object(options, 'options');
    const port = check.port(options.port ?? 0, 'options.port'), address = this.#numeric(options.address ?? this.#any, 'options.address');
    const number = this.#bindTo(address, port);
    if (number) throw failure(number, 'bind', address, port);
    process.nextTick(() => { if (!this.#closed) this.emit('listening'); });
    return this.address();
  }
  connect(port, address, callback) {
    port = check.port(port, 'Port', false);
    if (typeof address === 'function') [address, callback] = ['', address];
    else if (address === undefined || address === null) address = '';
    check.string(address, 'address');
    this.#running();
    if (this.#connected !== UNBOUND) throw connectedAlready();
    this.#connected = BINDING;
    if (this.#bound === UNBOUND) this.bind({ port: 0, exclusive: true });
    const go = () => {
      if (this.#closed) return;
      if (callback) this.once('connect', callback);
      this.#find(address || this.#local, (error, ip) => {
        if (this.#closed) return;
        if (!error && this.#options.sendBlockList?.check(ip, this.#six ? 'ipv6' : 'ipv4')) error = blocked(ip);
        const number = error ? 0 : __bao_udp(CONNECT, this.#fd, ip, undefined, port);
        if (number) error = failure(number, 'connect', address || ip, port);
        if (error) {
          this.#connected = UNBOUND;
          return process.nextTick(() => {
            if (!callback) return this.emit('error', error);
            this.removeListener('connect', callback);
            callback.call(this, error);
          });
        }
        this.#connected = BOUND;
        process.nextTick(() => { if (!this.#closed) this.emit('connect'); });
      });
    };
    if (this.#bound === BOUND) go(); else this.#later(go);
  }
  connectSync(port, address = this.#local) {
    port = check.port(port, 'Port', false);
    this.#numeric(address, 'address');
    this.#running();
    if (this.#connected !== UNBOUND) throw connectedAlready();
    if (this.#bound === BINDING) throw wrong('ERR_SOCKET_ALREADY_BOUND', 'Socket is already bound');
    if (this.#options.sendBlockList?.check(address, this.#six ? 'ipv6' : 'ipv4')) throw blocked(address);
    let number = this.#bound === BOUND ? 0 : this.#bindTo(this.#any, 0);
    if (number) throw failure(number, 'bind', this.#any);
    number = __bao_udp(CONNECT, this.#fd, address, undefined, port);
    if (number) throw failure(number, 'connect', address, port);
    this.#connected = BOUND;
    process.nextTick(() => { if (!this.#closed) this.emit('connect'); });
  }
  disconnect() {
    this.#running();
    if (this.#connected !== BOUND) throw notConnected();
    const number = __bao_udp(DISCONNECT, this.#fd);
    if (number) throw failure(number, 'connect');
    this.#connected = UNBOUND;
  }
  send(buffer, offset, length, port, address, callback) {
    const connected = this.#connected === BOUND;
    if (!connected) {
      if (address || (port && typeof port !== 'function')) buffer = slice(buffer, offset, length);
      else [callback, port, address] = [port, offset, length];
    } else {
      if (typeof length === 'number') {
        buffer = slice(buffer, offset, length);
        if (typeof port === 'function') [callback, port] = [port, null];
      } else callback = offset;
      if (port || address) throw connectedAlready();
    }
    const parts = Array.isArray(buffer) ? buffer.map(bytesOf) : [bytesOf(buffer)];
    if (parts.includes(null)) throw check.invalidType(Array.isArray(buffer) ? 'buffer list arguments' : 'buffer', MESSAGE, buffer);
    if (!connected) port = check.port(port, 'Port', false);
    if (typeof callback !== 'function') callback = undefined;
    if (typeof address === 'function') [callback, address] = [address, undefined];
    else if (address !== undefined && address !== null) check.string(address, 'address');
    this.#running();
    if (this.#bound === UNBOUND) this.bind({ port: 0, exclusive: true });
    const size = parts.reduce((n, part) => n + part.length, 0);
    const queued = () => { this.#sending.size += size; this.#sending.count++; };
    const done = (error, sent) => {
      this.#sending.size -= size;
      this.#sending.count--;
      if (callback) callback.call(this, error, sent);
    };
    const go = () => {
      if (this.#closed) return;
      queued();
      const write = (error, ip) => process.nextTick(() => {
        if (error) {
          done(error);
          if (!callback) this.emit('error', error);
          return;
        }
        if (this.#closed) return;
        if (ip && this.#options.sendBlockList?.check(ip, this.#six ? 'ipv6' : 'ipv4')) return done(blocked(ip));
        const sent = __bao_udp(SEND, this.#fd, parts.length === 1 ? parts[0] : Buffer.concat(parts), ip, port);
        process.nextTick(done, sent < 0 ? failure(sent, 'send', ip, port) : null, sent < 0 ? undefined : sent);
      });
      if (connected) write(null, ''); else this.#find(address || this.#local, write);
    };
    if (this.#bound === BOUND) go(); else this.#later(go);
  }
  sendto(buffer, offset, length, port, address, callback) {
    check.number(offset, 'offset');
    check.number(length, 'length');
    check.number(port, 'port');
    check.string(address, 'address');
    this.send(buffer, offset, length, port, address, callback);
  }
  close(callback) {
    if (typeof callback === 'function') this.on('close', callback);
    if (this.#queue) { this.#queue.push(() => this.close()); return this; }
    this.#running();
    this.#closed = true;
    if (this.#waiting) __bao_udp(SHUTDOWN, this.#fd); // the wait ends, and closes it
    else if (this.#fd >= 0 && this.#bound !== BOUND) __bao_udp(CLOSE, this.#fd);
    process.nextTick(() => this.emit('close'));
    return this;
  }
  [Symbol.asyncDispose]() { return new Promise((resolve) => { if (this.#closed) resolve(); else this.close(() => resolve()); }); }
  #name(other, syscall) {
    const text = this.#bound === BOUND ? __bao_udp(NAME, this.#fd, undefined, undefined, other) : EBADF;
    if (typeof text === 'number') throw failure(text, syscall);
    const [address, port] = __bao_decode(text, false).split(' ');
    return { address, family: address.includes(':') ? 'IPv6' : 'IPv4', port: Number(port) };
  }
  address() { this.#running(); return this.#name(0, 'getsockname'); }
  remoteAddress() {
    this.#running();
    if (this.#connected !== BOUND) throw notConnected();
    return this.#name(1, 'getpeername');
  }
  #set(which, value, syscall) {
    this.#running();
    const number = this.#bound === BOUND ? __bao_udp(OPTION, this.#fd, undefined, undefined, which, value) : EBADF;
    if (number < 0) throw failure(number, syscall);
    return value;
  }
  setBroadcast(on) { this.#set(BROADCAST, on ? 1 : 0, 'setBroadcast'); }
  setTTL(ttl) { check.number(ttl, 'ttl'); return this.#set(TTL, ttl, 'setTTL'); }
  setMulticastTTL(ttl) { check.number(ttl, 'ttl'); return this.#set(MULTICAST_TTL, ttl, 'setMulticastTTL'); }
  setMulticastLoopback(on) { this.#set(MULTICAST_LOOP, on ? 1 : 0, 'setMulticastLoopback'); return on; }
  setMulticastInterface(address) {
    this.#running();
    check.string(address, 'interfaceAddress');
    const number = this.#bound === BOUND ? __bao_udp(INTERFACE, this.#fd, address) : EBADF;
    if (number) throw failure(number, 'setMulticastInterface');
  }
  #member(call, group, from, join, syscall) {
    const number = this.#open() < 0 ? this.#fd : __bao_udp(call, this.#fd, group, from, join);
    if (number) throw failure(number, syscall);
  }
  addMembership(group, from) { this.#running(); if (!group) throw check.missing('multicastAddress'); this.#member(MEMBER, group, from, 1, 'addMembership'); }
  dropMembership(group, from) { this.#running(); if (!group) throw check.missing('multicastAddress'); this.#member(MEMBER, group, from, 0, 'dropMembership'); }
  addSourceSpecificMembership(source, group, from) {
    this.#running();
    check.string(source, 'sourceAddress');
    check.string(group, 'groupAddress');
    this.#member(SOURCE, `${group}\0${source}`, from, 1, 'addSourceSpecificMembership');
  }
  dropSourceSpecificMembership(source, group, from) {
    this.#running();
    check.string(source, 'sourceAddress');
    check.string(group, 'groupAddress');
    this.#member(SOURCE, `${group}\0${source}`, from, 0, 'dropSourceSpecificMembership');
  }
  #buffer(which, size, name) {
    if (size !== 0 && size >>> 0 !== size) throw wrong('ERR_SOCKET_BAD_BUFFER_SIZE', 'Buffer size must be a positive integer', TypeError);
    const number = this.#bound === BOUND ? __bao_udp(OPTION, this.#fd, undefined, undefined, which, size) : EBADF;
    if (number >= 0) return number;
    const code = codeOf(number), syscall = `uv_${name}_buffer_size`, message = number === EBADF ? 'bad file descriptor' : number === -22 ? 'invalid argument' : code;
    const error = wrong('ERR_SOCKET_BUFFER_SIZE', `Could not get or set buffer size: ${syscall} returned ${code} (${message})`);
    error.name = 'SystemError';
    throw Object.assign(error, { info: { errno: number, code, message, syscall }, errno: number, syscall });
  }
  setRecvBufferSize(size) { this.#buffer(RECEIVE_BUFFER, size, 'recv'); }
  setSendBufferSize(size) { this.#buffer(SEND_BUFFER, size, 'send'); }
  getRecvBufferSize() { return this.#buffer(RECEIVE_BUFFER, 0, 'recv'); }
  getSendBufferSize() { return this.#buffer(SEND_BUFFER, 0, 'send'); }
  getSendQueueSize() { return this.#sending.size; }
  getSendQueueCount() { return this.#sending.count; }
  ref() { this.#ref = true; if (this.#waiting) __bao_hold(this.#waiting, true); return this; }
  unref() { this.#ref = false; if (this.#waiting) __bao_hold(this.#waiting, false); return this; }
}
const CallableSocket = callable(Socket);
globalThis.__bao_internal.descriptorOf = Socket.descriptorOf;
delete Socket.descriptorOf;
// A bound socket that the workers of node:cluster share, or the error's number.
globalThis.__bao_internal.sharedDatagrams = ({ address, port, addressType, flags }) => {
  const fd = __bao_udp(OPEN, 0, undefined, undefined, addressType === 'udp6' ? 6 : 4);
  const error = fd < 0 ? fd : __bao_udp(BIND, fd, address, undefined, port, flags);
  if (error && fd >= 0) __bao_udp(CLOSE, fd);
  return error || fd;
};
module.exports = { Socket: CallableSocket, createSocket: (type, listener) => new Socket(type, listener) };
