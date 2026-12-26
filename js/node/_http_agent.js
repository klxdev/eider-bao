// node:_http_agent. Keeps the connections of a client, so that requests can share them.
const EventEmitter = require('events');
const net = require('net');
const { parseUniqueHeadersOption, kUniqueHeaders, validateHeaderName } = require('_http_outgoing');
const { check, callable } = globalThis.__bao_internal;

function onFreeError(error) { this.destroy(); this.emit('agentRemove'); }

class Agent extends EventEmitter {
  constructor(options) {
    super();
    this.options = { __proto__: null, ...options };
    this.defaultPort = this.options.defaultPort ?? 80;
    this.protocol = this.options.protocol ?? 'http:';
    if (this.options.noDelay === undefined) this.options.noDelay = true;
    this.options.path = null; // so that a request's path is not taken for a socket's
    this.requests = { __proto__: null };
    this.sockets = { __proto__: null };
    this.freeSockets = { __proto__: null };
    const { keepAliveMsecs, keepAlive, maxSockets, maxFreeSockets, scheduling, maxTotalSockets, agentKeepAliveTimeoutBuffer: buffer } = this.options;
    this.keepAliveMsecs = keepAliveMsecs || 1000;
    this.keepAlive = keepAlive || false;
    this.agentKeepAliveTimeoutBuffer = typeof buffer === 'number' && buffer >= 0 && Number.isFinite(buffer) ? buffer : 1000;
    this.maxSockets = maxSockets || Infinity;
    this.maxFreeSockets = maxFreeSockets || 256;
    this.scheduling = scheduling || 'lifo';
    this.maxTotalSockets = maxTotalSockets;
    this.totalSocketCount = 0;
    check.oneOf(this.scheduling, 'scheduling', ['fifo', 'lifo']);
    if (maxTotalSockets !== undefined) {
      check.number(maxTotalSockets, 'maxTotalSockets');
      if (!(maxTotalSockets >= 1)) throw check.outOfRange('maxTotalSockets', '>= 1', maxTotalSockets);
    } else this.maxTotalSockets = Infinity;
    this.on('free', (socket, own) => this.#free(socket, own));
    this.on('newListener', this.#hears);
  }
  // Once a program wants the keys of node:https's connections, each tells them.
  #tellKeys;
  #hears = (event) => {
    if (event !== 'keylog' || this.#tellKeys) return;
    const agent = this;
    this.#tellKeys = function (line) { agent.emit('keylog', line, this); };
    for (const lists of [this.sockets, this.freeSockets]) for (const list of Object.values(lists)) for (const socket of list) socket.on('keylog', this.#tellKeys);
  };
  #free(socket, options) {
    const name = this.getName(options);
    // An error listener stays with it until the next request has its own.
    if (!socket.writable) return void socket.destroy();
    const waiting = this.requests[name];
    if (waiting?.length) {
      const request = waiting.shift();
      if (!waiting.length) delete this.requests[name];
      return void this.#give(request, socket);
    }
    const request = socket._httpMessage;
    if (!request?.shouldKeepAlive || !this.keepAlive) return void socket.destroy();
    const free = this.freeSockets[name] ?? [], count = free.length + (this.sockets[name]?.length ?? 0);
    if (this.totalSocketCount > this.maxTotalSockets || count > this.maxSockets || free.length >= this.maxFreeSockets || !this.keepSocketAlive(socket)) return void socket.destroy();
    this.freeSockets[name] = free;
    socket._httpMessage = null;
    this.removeSocket(socket, options);
    socket.once('error', onFreeError);
    socket._idle = true; // whoever sends something now is not to be trusted with the next request
    free.push(socket);
  }
  #give(request, socket) {
    request.onSocket(socket);
    const own = this.options.timeout || 0;
    if (request.timeout === undefined || request.timeout === own) return;
    socket.setTimeout(request.timeout);
  }
  getName(options = {}) {
    let name = `${options.host || 'localhost'}:`;
    if (options.port) name += options.port;
    name += ':';
    if (options.localAddress) name += options.localAddress;
    // Without a family both count, so that is a name of its own.
    if (options.family === 4 || options.family === 6) name += `:${options.family}`;
    if (options.socketPath) name += `:${options.socketPath}`;
    return name;
  }
  createConnection(options, callback) { return net.createConnection(options, callback); }
  #settle(request, options) {
    options = { __proto__: null, ...options, ...this.options };
    if (options.socketPath) options.path = options.socketPath;
    if (!options.servername && options.servername !== '') options.servername = calculateServerName(options, request);
    options.encoding = null;
    return options;
  }
  addRequest(request, options, port, localAddress) {
    if (typeof options === 'string') options = { __proto__: null, host: options, port, localAddress }; // the old form
    const own = this.#settle(request, options), name = this.getName(own);
    if (this[kUniqueHeaders] === undefined) this[kUniqueHeaders] = null;
    this.sockets[name] ??= [];
    const free = this.freeSockets[name];
    let socket;
    if (free) {
      while (free.length && (free[0].destroyed || !free[0].writable)) free.shift();
      socket = this.scheduling === 'fifo' ? free.shift() : free.pop();
      while (socket && (socket.destroyed || !socket.writable)) socket = free.pop();
      if (!free.length) delete this.freeSockets[name];
    }
    const count = (this.freeSockets[name]?.length ?? 0) + this.sockets[name].length;
    if (socket) {
      this.reuseSocket(socket, request);
      if (own.highWaterMark !== undefined && socket._writableState) socket._writableState.highWaterMark = own.highWaterMark;
      this.sockets[name].push(socket);
      this.#give(request, socket);
    } else if (count < this.maxSockets && this.totalSocketCount < this.maxTotalSockets) {
      this.createSocket(request, own, (error, made) => { if (error) request.onSocket(made, error); else this.#give(request, made); });
    } else {
      if (!this.sockets[name].length) delete this.sockets[name];
      request[kOptions] = own;
      (this.requests[name] ??= []).push(request);
      this.#makeRoom();
    }
  }
  // A connection that nobody uses goes when others wait for the place it takes.
  #makeRoom() {
    if (this.totalSocketCount < this.maxTotalSockets) return;
    Object.values(this.freeSockets)[0]?.[0]?.destroy();
  }
  createSocket(request, options, callback) {
    options = this.#settle(request, options);
    const name = this.getName(options);
    options._agentKey = name;
    let over = false;
    const done = (error, socket) => {
      if (over) return;
      over = true;
      if (error) {
        if (!this.sockets[name]?.length) delete this.sockets[name];
        return callback(error);
      }
      (this.sockets[name] ??= []).push(socket);
      this.totalSocketCount++;
      this.#watch(socket, options);
      callback(null, socket);
    };
    // The agent looks after keep-alive itself, once the connection is free.
    if (this.keepAlive) { options.keepAlive = this.keepAlive; options.keepAliveInitialDelay = this.keepAliveMsecs; }
    const socket = this.createConnection(options, done);
    if (socket && !over) done(null, socket);
  }
  #watch(socket, options) {
    const onFree = () => this.emit('free', socket, options);
    const onClose = () => { this.totalSocketCount--; this.removeSocket(socket, options); };
    const onTimeout = () => {
      // Of the free ones only: a request decides by itself.
      if (Object.values(this.freeSockets).some((list) => list.includes(socket))) socket.destroy();
    };
    const onRemove = () => {
      this.totalSocketCount--;
      this.removeSocket(socket, options);
      for (const [event, listener] of [['close', onClose], ['free', onFree], ['timeout', onTimeout], ['agentRemove', onRemove]]) socket.removeListener(event, listener);
    };
    if (this.#tellKeys) socket.on('keylog', this.#tellKeys);
    socket.on('free', onFree);
    socket.on('close', onClose);
    socket.on('timeout', onTimeout);
    socket.on('agentRemove', onRemove);
  }
  removeSocket(socket, options) {
    const name = this.getName(options);
    // While it is open it is only in one of these lists.
    for (const lists of socket.writable ? [this.sockets] : [this.sockets, this.freeSockets]) {
      const at = lists[name]?.indexOf(socket) ?? -1;
      if (at < 0) continue;
      lists[name].splice(at, 1);
      if (!lists[name].length) delete lists[name];
    }
    // There is room for one that waits: for the same place, or else for any.
    let request = this.requests[name]?.[0];
    if (!request) for (const key of Object.keys(this.requests)) {
      if ((this.sockets[key]?.length ?? 0) < this.maxSockets) { request = this.requests[key][0]; break; }
    }
    if (!request) return;
    const own = request[kOptions] ?? options, key = this.getName(own);
    if (socket.writable && !socket.destroyed && key === name && this.freeSockets[name]?.includes(socket)) return;
    if ((this.sockets[key]?.length ?? 0) >= this.maxSockets || this.totalSocketCount >= this.maxTotalSockets) return void this.#makeRoom();
    this.createSocket(request, own, (error, made) => { if (error) request.onSocket(made, error); else made.emit('free'); });
  }
  keepSocketAlive(socket) {
    socket.setKeepAlive(true, this.keepAliveMsecs);
    socket.unref();
    let time = this.options.timeout || 0;
    // The server says how long it keeps it. Let go a little earlier.
    const hint = /(?:^|,)\s*timeout=(\d+)/i.exec(socket._httpMessage?.res?.headers['keep-alive'] ?? '')?.[1];
    if (hint !== undefined) {
      const until = Number(hint) * 1000 - this.agentKeepAliveTimeoutBuffer;
      if (until <= 0) return false;
      if (!time || until < time) time = until;
    }
    if (socket.timeout !== time) socket.setTimeout(time);
    return true;
  }
  reuseSocket(socket, request) {
    socket.removeListener('error', onFreeError);
    socket._idle = false;
    request.reusedSocket = true;
    socket.ref();
  }
  destroy() { for (const lists of [this.freeSockets, this.sockets]) for (const list of Object.values(lists)) for (const socket of [...list]) socket.destroy(); }
}
const kOptions = Symbol('options');
// The name in a certificate: the one in the Host header, unless that is an address.
const calculateServerName = (options, request) => {
  let name = options.host;
  const host = request.getHeader?.('host');
  if (host) {
    check.string(host, 'options.headers.host');
    name = host.startsWith('[') ? (host.includes(']') ? host.slice(1, host.indexOf(']')) : host) : host.split(':', 1)[0];
  }
  return net.isIP(name) ? '' : name;
};

const Made = callable(Agent);
Made.defaultMaxSockets = Infinity;
module.exports = { Agent: Made, globalAgent: new Agent({ keepAlive: true, scheduling: 'lifo', timeout: 5000 }) };
