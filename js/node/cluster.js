// node:cluster: several processes behind one port. Each worker listens on the port itself, and the
// system spreads the connections among them.
const EventEmitter = require('events');
const internal = globalThis.__bao_internal;
const cluster = module.exports = new EventEmitter();
const isWorker = process.env.NODE_UNIQUE_ID !== undefined;
Object.assign(cluster, { isWorker, isPrimary: !isWorker, isMaster: !isWorker, SCHED_NONE: 1, SCHED_RR: 2, schedulingPolicy: 1, settings: {} });

class Worker extends EventEmitter {
  constructor(id, child) {
    super();
    Object.assign(this, { id, process: child, state: 'none', exitedAfterDisconnect: undefined });
    child.on('message', (message, handle) => this.emit('message', message, handle));
    child.on('error', (error) => this.emit('error', error));
  }
  send(...args) { return this.process.send(...args); }
  isConnected() { return !!this.process.connected; }
  isDead() { return this.process.exitCode !== null || this.process.signalCode !== null; }
  disconnect() {
    this.exitedAfterDisconnect = true;
    if (isWorker) leave(); else if (this.isConnected()) this.send({ cmd: 'NODE_CLUSTER_DISCONNECT' });
    return this;
  }
  kill(signal = 'SIGTERM') {
    this.exitedAfterDisconnect = true;
    if (isWorker) return void process.exit(0);
    if (this.isConnected()) this.process.disconnect();
    this.process.kill(signal);
  }
  destroy(signal) { this.kill(signal); }
}
cluster.Worker = Worker;

const servers = new Set();
let leaving = false;
// A worker stops listening, answers what it has, and then lets go of the primary process.
const leave = async () => {
  if (leaving) return;
  leaving = true;
  await Promise.all([...servers].map((server) => new Promise((resolve) => (server.close ? server.close(resolve) : resolve(server.stop())))));
  if (process.connected) process.disconnect();
};

if (isWorker) {
  const worker = cluster.worker = new Worker(Number(process.env.NODE_UNIQUE_ID), process);
  let port = Number(process.env.BAO_CLUSTER_PORT);
  delete process.env.NODE_UNIQUE_ID;
  delete process.env.BAO_CLUSTER_PORT;
  internal.sharing = {
    // The first "any port" is the same one in every worker.
    port() { const first = port; port = 0; return first; },
    opened(server, address) {
      servers.add(server);
      if (process.connected) process.send({ cmd: 'NODE_CLUSTER_LISTENING', address });
    },
  };
  process.on('internalMessage', ({ cmd }) => { if (cmd === 'NODE_CLUSTER_DISCONNECT') { worker.exitedAfterDisconnect = true; leave(); } });
  process.once('disconnect', () => {
    worker.emit('disconnect');
    if (!worker.exitedAfterDisconnect) process.exit(0); // the primary process is gone
  });
  worker.state = 'online';
  process.send({ cmd: 'NODE_CLUSTER_ONLINE' });
} else {
  const workers = cluster.workers = {};
  let last = 0, port;
  cluster.setupPrimary = cluster.setupMaster = (settings) => {
    cluster.settings = { exec: process.argv[1], args: process.argv.slice(2), execArgv: process.execArgv, silent: false, ...cluster.settings, ...settings };
    process.nextTick(() => cluster.emit('setup', cluster.settings));
  };
  cluster.fork = (variables) => {
    if (!cluster.settings.exec) cluster.setupPrimary();
    port ??= new TextDecoder().decode(__bao_file(49, ''));
    const { exec, args, ...settings } = cluster.settings, id = ++last;
    const child = require('child_process').fork(exec, args, { ...settings, env: { ...process.env, ...variables, NODE_UNIQUE_ID: String(id), BAO_CLUSTER_PORT: port } });
    const worker = workers[id] = new Worker(id, child);
    worker.on('message', (message, handle) => cluster.emit('message', worker, message, handle));
    child.on('internalMessage', ({ cmd, address }) => {
      if (cmd === 'NODE_CLUSTER_ONLINE') { worker.state = 'online'; worker.emit('online'); cluster.emit('online', worker); }
      if (cmd === 'NODE_CLUSTER_LISTENING') { worker.state = 'listening'; worker.emit('listening', address); cluster.emit('listening', worker, address); }
    });
    const over = () => { if (worker.isDead() && !worker.isConnected()) delete workers[id]; };
    child.once('disconnect', () => {
      worker.exitedAfterDisconnect ??= false;
      worker.state = 'disconnected';
      over();
      worker.emit('disconnect');
      cluster.emit('disconnect', worker);
    });
    child.once('exit', (code, signal) => {
      worker.exitedAfterDisconnect ??= false;
      worker.state = 'dead';
      over();
      worker.emit('exit', code, signal);
      cluster.emit('exit', worker, code, signal);
    });
    process.nextTick(() => cluster.emit('fork', worker));
    return worker;
  };
  cluster.disconnect = (callback) => {
    const all = Object.values(workers).filter((worker) => worker.isConnected());
    let left = all.length;
    if (!left) return void (callback && process.nextTick(callback));
    for (const worker of all) {
      worker.once('disconnect', () => { if (--left === 0) callback?.(); });
      worker.disconnect();
    }
  };
}
