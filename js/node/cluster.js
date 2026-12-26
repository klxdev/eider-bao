// node:cluster: several processes behind one port. The primary process listens. It hands each
// connection to the next worker that is free, or with SCHED_NONE all of them take connections
// from the same socket. The workers of Bao.serve listen on the port themselves, and the system
// spreads the connections.
const EventEmitter = require('events');
const internal = globalThis.__bao_internal, { check } = internal;
const cluster = module.exports = new EventEmitter();
const { env } = process;
const isWorker = Object.hasOwn(env, 'NODE_UNIQUE_ID') && !!process.connected;
const SCHED_NONE = 1, SCHED_RR = 2;

// ---- Messages between the two, of which some ask for an answer
const waiting = new Map();
let last = 0;
const send = (to, message, handle, answer) => {
  if (!to.connected) return false;
  const seq = last++;
  if (answer) waiting.set(seq, answer);
  return to.send({ cmd: 'NODE_CLUSTER', ...message, seq }, handle);
};
const hear = (from, act) => from.on('internalMessage', (message, handle) => {
  if (message.cmd !== 'NODE_CLUSTER') return;
  const answer = waiting.get(message.ack);
  waiting.delete(message.ack);
  (answer ?? act)(message, handle);
});

const Worker = internal.callable(class Worker extends EventEmitter {
  constructor(options) {
    super();
    const { state, id, process: child } = options !== null && typeof options === 'object' ? options : {};
    this.exitedAfterDisconnect = undefined;
    this.state = state || 'none';
    this.id = id | 0;
    if (!child) return;
    this.process = child;
    child.on('error', (...args) => this.emit('error', ...args));
    child.on('message', (...args) => this.emit('message', ...args));
  }
  kill(...args) { this.destroy(...args); }
  send(...args) { return this.process.send(...args); }
  isDead() { return (this.process.exitCode ?? this.process.signalCode ?? undefined) !== undefined; }
  isConnected() { return this.process.connected; }
  disconnect() { return isWorker ? leave(this) : dismiss(this); }
  destroy(signal) { if (isWorker) end(this); else this.process.kill(signal || 'SIGTERM'); }
});
Object.assign(cluster, { isWorker, isMaster: !isWorker, isPrimary: !isWorker, Worker });

// ---- In a worker
const taken = new Map(); // by key: { object, take }, where `take` gets connections
const letGo = (worker, asked) => {
  worker.exitedAfterDisconnect = true;
  let left = 1;
  const done = () => {
    if (--left) return;
    // The primary process is to know that this was meant.
    if (asked) process.disconnect(); else send(process, { act: 'exitedAfterDisconnect' }, undefined, () => process.disconnect());
  };
  for (const { object } of [...taken.values()]) {
    left++;
    if (object.close) object.close(done); else object.stop().then(done, done);
  }
  taken.clear();
  done();
};
const leave = (worker) => {
  if (worker.state !== 'disconnecting' && worker.state !== 'destroying') { worker.state = 'disconnecting'; letGo(worker, false); }
  return worker;
};
const end = (worker) => {
  if (worker.state === 'destroying') return;
  worker.exitedAfterDisconnect = true;
  if (!worker.isConnected()) process.exit(0);
  worker.state = 'destroying';
  send(process, { act: 'exitedAfterDisconnect' }, undefined, () => process.disconnect());
  process.once('disconnect', () => process.exit(0));
};
const setupWorker = () => {
  const worker = cluster.worker = new Worker({ id: Number(env.NODE_UNIQUE_ID), process, state: 'online' });
  let port = Number(env.BAO_CLUSTER_PORT);
  delete env.NODE_UNIQUE_ID;
  delete env.BAO_CLUSTER_PORT;
  process.once('disconnect', () => {
    worker.emit('disconnect');
    if (!worker.exitedAfterDisconnect) process.exit(0); // the primary process is gone
  });
  hear(process, (message, handle) => {
    if (message.act === 'disconnect') letGo(worker, true);
    if (message.act !== 'newconn') return;
    // Without a server for it, or room, another worker gets the connection.
    const accepted = !!taken.get(message.key)?.object._take(handle);
    if (!accepted) handle?.close();
    send(process, { ack: message.seq, accepted });
  });
  const listening = (address) => { worker.state = 'listening'; send(process, { act: 'listening', ...address }); };
  const indexes = new Map(); // servers on any port: which of them this is, so that all workers have the same ones
  // `object` is a net.Server or a dgram.Socket. `done` gets the number of an error; the socket, or
  // nothing if connections come one by one; and { sockname, leave }.
  internal.clusterServer = (object, options, done) => {
    if (options.port < 0) options = { ...options, address: require('path').resolve(options.address) };
    const { address, addressType, fd } = options, name = [address, options.port, addressType, fd].join(':');
    const mine = indexes.get(name) ?? { next: 0, open: new Set() }, index = mine.next++;
    mine.open.add(index);
    indexes.set(name, mine);
    const forgetIndex = () => { mine.open.delete(index); if (!mine.open.size && indexes.get(name) === mine) indexes.delete(name); };
    send(process, { act: 'queryServer', index, data: object._getServerData?.() ?? null, ...options }, undefined, ({ errno, key, sockname, data }, handle) => {
      if (data && !errno) object._setServerData?.(data); // the keys of node:tls's sessions: those of the first worker
      if (errno) { forgetIndex(); return done(errno, undefined, {}); }
      const one = { object };
      const go = () => { if (taken.get(key) === one) taken.delete(key); forgetIndex(); send(process, { act: 'close', key }); };
      taken.set(key, one);
      object.once('listening', () => listening({ address, addressType, fd: fd >= 0 ? fd : undefined, port: object.address()?.port || options.port }));
      done(0, handle, { sockname, leave: go });
    });
  };
  // For Bao.serve. The first "any port" is the same one in every worker.
  internal.sharing = {
    port() { const first = port; port = 0; return first; },
    opened(object, { address, port }) { taken.set(object, { object }); listening({ address, port, addressType: 4 }); },
  };
  send(process, { act: 'online' });
};

// ---- In the primary process
const servers = new Map(); // by key: a Turns or a Shared
const intercom = new EventEmitter();
class Shared { // one socket for all workers
  workers = new Set(); #handle; #error = 0;
  constructor(key, options) {
    const { address, port, fd, addressType } = options;
    require('net');
    if (typeof addressType === 'string') {
      const got = (require('dgram'), internal.sharedDatagrams(options));
      if (got < 0) this.#error = got; else this.#handle = new internal.Native(got);
      return;
    }
    try {
      let got;
      internal.netBind(port < 0 ? { path: address } : { port, host: address, fd: fd >= 0 ? fd : undefined }, (name, number) => { const both = __bao_listen(0, name, number, ''); got = Math.floor(both / 65536); return both % 65536; });
      this.#handle = new internal.Native(got);
      if (port < 0) this.path = address;
    } catch (error) { this.#error = error.errno ?? -22; }
  }
  add(worker, reply) { this.workers.add(worker); reply(this.#error, undefined, this.#handle); }
  remove(worker) {
    if (!this.workers.delete(worker) || this.workers.size) return false;
    this.#handle?.close();
    if (this.path) internal.http.removeSocket(internal.socketPath(this.path));
    return true;
  }
}
class Turns { // each worker in turn
  workers = new Set(); #free = new Set(); #waiting = []; #server; #open = false;
  constructor(key, { address, port, fd, flags, backlog, readableAll, writableAll }) {
    this.key = key;
    this.#server = require('net').createServer();
    this.#server._raw = (handle) => this.#distribute(handle);
    if (fd >= 0) this.#server.listen({ fd, backlog });
    else if (port >= 0) this.#server.listen({ port, host: address ?? undefined, ipv6Only: !!(flags & 1), backlog });
    else this.#server.listen({ path: address, backlog, readableAll, writableAll });
    this.#server.once('listening', () => { this.#open = true; });
  }
  add(worker, reply) {
    this.workers.add(worker);
    const done = () => {
      const at = this.#server.address();
      reply(0, typeof at === 'string' ? undefined : at);
      this.#handOff(worker);
    };
    if (this.#open) return done();
    this.#server.once('listening', done);
    this.#server.once('error', ({ errno }) => reply(errno ?? -22));
  }
  remove(worker) {
    if (!this.workers.delete(worker)) return false;
    this.#free.delete(worker);
    if (this.workers.size) return false;
    for (const handle of this.#waiting.splice(0)) handle.close();
    this.#server.close();
    return true;
  }
  #distribute(handle) {
    if (!this.workers.size) return void handle.close();
    this.#waiting.push(handle);
    const [worker] = this.#free;
    if (!worker) return;
    this.#free.delete(worker);
    this.#handOff(worker);
  }
  #handOff(worker) {
    if (!this.workers.has(worker)) return;
    const handle = this.#waiting.shift();
    if (!handle) return void this.#free.add(worker);
    send(worker.process, { act: 'newconn', key: this.key }, handle, ({ accepted }) => {
      if (accepted) handle.close(); else this.#distribute(handle);
      this.#handOff(worker);
    });
  }
}
const forget = (worker) => {
  delete cluster.workers[worker.id];
  if (!Object.keys(cluster.workers).length) intercom.emit('disconnect');
};
const forgetServers = (worker) => { for (const [key, server] of servers) if (server.remove(worker)) servers.delete(key); };
const dismiss = (worker) => {
  worker.exitedAfterDisconnect = true;
  send(worker.process, { act: 'disconnect' });
  forgetServers(worker);
  forget(worker);
  return worker;
};
let policy, port, ids = 0;
const ACTS = {
  __proto__: null,
  online(worker) { worker.state = 'online'; worker.emit('online'); cluster.emit('online', worker); },
  exitedAfterDisconnect(worker, { seq }) { worker.exitedAfterDisconnect = true; send(worker.process, { ack: seq }); },
  listening(worker, { addressType, address, port, fd }) {
    const info = { addressType, address, port, fd };
    worker.state = 'listening';
    worker.emit('listening', info);
    cluster.emit('listening', worker, info);
  },
  close(worker, { key }) { if (servers.get(key)?.remove(worker)) servers.delete(key); },
  queryServer(worker, message) {
    if (worker.exitedAfterDisconnect) return;
    const { address, port, addressType, fd, index, seq } = message, key = `${address}:${port}:${addressType}:${fd}${port === 0 ? `:${index}` : ''}`;
    let server = servers.get(key);
    // One that has the server already asks again: that is a server of its own, which cannot be opened.
    if (!server || server.workers.has(worker)) {
      const known = server;
      // The name of a Unix socket has little room: the shorter way to write it.
      if (port < 0) { const near = require('path').relative(process.cwd(), address); if (near.length < address.length) message = { ...message, address: near }; }
      server = new (policy === SCHED_RR && typeof addressType !== 'string' ? Turns : Shared)(key, message);
      if (!known) servers.set(key, server);
    }
    server.add(worker, (errno, sockname, handle) => {
      if (!errno) servers.set(key, server); else if (servers.get(key) === server) servers.delete(key);
      server.data ??= message.data;
      send(worker.process, { errno, key, ack: seq, sockname, data: server.data }, handle);
    });
  },
};
const setupPrimary = () => {
  cluster.workers = {};
  cluster.settings = {};
  Object.assign(cluster, { SCHED_NONE, SCHED_RR, schedulingPolicy: env.NODE_CLUSTER_SCHED_POLICY === 'none' ? SCHED_NONE : SCHED_RR });
  cluster.setupPrimary = cluster.setupMaster = (options) => {
    const settings = cluster.settings = { args: process.argv.slice(2), exec: process.argv[1], execArgv: process.execArgv, silent: false, ...cluster.settings, ...options };
    if (!policy) {
      policy = cluster.schedulingPolicy;
      if (policy !== SCHED_NONE && policy !== SCHED_RR) throw check.make(Error, 'ERR_INTERNAL_ASSERTION', `Bad cluster.schedulingPolicy: ${policy}`);
    }
    process.nextTick(() => cluster.emit('setup', settings));
  };
  cluster.fork = (variables) => {
    cluster.setupPrimary();
    port ??= new TextDecoder().decode(__bao_file(49, ''));
    const id = ++ids, { exec, args, cwd, serialization, silent, windowsHide, execArgv, stdio, gid, uid } = cluster.settings;
    const child = require('child_process').fork(exec, args, { cwd, serialization, silent, windowsHide, execArgv, stdio, gid, uid, env: { ...env, ...variables, NODE_UNIQUE_ID: String(id), BAO_CLUSTER_PORT: port } });
    const worker = new Worker({ id, process: child });
    worker.on('message', (message, handle) => cluster.emit('message', worker, message, handle));
    child.once('exit', (code, signal) => {
      if (!worker.isConnected()) { forgetServers(worker); forget(worker); }
      worker.exitedAfterDisconnect = !!worker.exitedAfterDisconnect;
      worker.state = 'dead';
      worker.emit('exit', code, signal);
      cluster.emit('exit', worker, code, signal);
    });
    child.once('disconnect', () => {
      forgetServers(worker);
      if (worker.isDead()) forget(worker);
      worker.exitedAfterDisconnect = !!worker.exitedAfterDisconnect;
      worker.state = 'disconnected';
      worker.emit('disconnect');
      cluster.emit('disconnect', worker);
    });
    hear(child, (message) => ACTS[message.act]?.(worker, message));
    process.nextTick(() => cluster.emit('fork', worker));
    cluster.workers[id] = worker;
    return worker;
  };
  cluster.disconnect = (callback) => {
    const all = Object.values(cluster.workers);
    if (!all.length) process.nextTick(() => intercom.emit('disconnect'));
    for (const worker of all) if (worker.isConnected()) worker.disconnect();
    if (typeof callback === 'function') intercom.once('disconnect', callback);
  };
};
if (isWorker) setupWorker(); else setupPrimary();
