// Messages between a program and one that it forked, as Node has them: over a socket whose number
// the child finds in NODE_CHANNEL_FD, a line of JSON for each, or what V8's serializer makes of it
// after its length. Sockets and servers can go along.
const EventEmitter = require('events');
const internal = globalThis.__bao_internal, { operation, nextId, FILE, check } = internal;
const errno = require('bao:errno');
const CLOSE = 21, SEND = 47, DUPLICATE = 48, RECEIVE = 59, SHUTDOWN = 12, WAIT = 12; // files.cpp, udp.cpp, core/loop.ei
const MANY = 16; // how many pieces are read before others get their turn
const native = (fd) => { require('net'); return new internal.Native(fd); };
const number = (bytes) => Number(new TextDecoder().decode(bytes));
const closed = () => check.make(Error, 'ERR_IPC_CHANNEL_CLOSED', 'Channel closed');

// ---- How messages look on the way
let advancedForm;
const makeAdvanced = () => {
  const { DefaultSerializer, DefaultDeserializer } = require('v8');
  // As Node: a view, or an object of the host as a plain one.
  class Out extends DefaultSerializer {
    _writeHostObject(value) {
      if (ArrayBuffer.isView(value)) { this.writeUint32(0); return super._writeHostObject(value); }
      this.writeUint32(1);
      this.writeValue({ ...value });
    }
  }
  class In extends DefaultDeserializer { _readHostObject() { return this.readUint32() === 0 ? super._readHostObject() : this.readValue(); } }
  return {
    write(message) {
      const out = new Out();
      out.writeHeader();
      out.writeValue(message);
      const body = out.releaseBuffer(), head = Buffer.alloc(4);
      head.writeUInt32BE(body.length);
      return Buffer.concat([head, body]);
    },
    // Takes the messages out of `parts`, which are bytes, and leaves the beginning of the next one.
    *read(parts) {
      let all = parts.length === 1 ? parts[0] : undefined, size = parts.reduce((n, part) => n + part.length, 0);
      while (size >= 4) {
        if (!all && parts[0].length < 4) parts.splice(0, parts.length, all = Buffer.concat(parts));
        const length = (all ?? parts[0]).readUInt32BE(0) + 4;
        if (size < length) return;
        all ??= Buffer.concat(parts);
        const one = new In(all.subarray(4, length));
        all = all.subarray(length);
        size -= length;
        parts.splice(0, parts.length, ...(size ? [all] : []));
        one.readHeader();
        yield one.readValue();
      }
    },
  };
};
const json = {
  write: (message) => Buffer.from(`${JSON.stringify(message)}\n`),
  *read(parts) {
    let last = parts.pop(), from = 0;
    for (let at; (at = last.indexOf(10, from)) >= 0; from = at + 1) {
      parts.push(last.subarray(from, at));
      const line = Buffer.concat(parts.splice(0)).toString();
      if (line) yield JSON.parse(line);
    }
    if (from < last.length) parts.push(last.subarray(from));
  },
};

// ---- The socket between the two
class Pipe {
  #fd; #form; #open = true; #waiting = []; #writing = false; #look = 0; #held = true; #parts = []; #gift; #told;
  writeQueueSize = 0;
  sockets = { got: { __proto__: null }, send: { __proto__: null } };
  // `told` gets each message, with the descriptor that came along, and nothing at the end.
  constructor(fd, advanced, told) {
    this.#fd = fd;
    this.#form = advanced ? advancedForm ??= makeAdvanced() : json;
    this.#told = told;
    this.#listen();
  }
  get fd() { return this.#open ? this.#fd : -1; }
  #listen() {
    const id = this.#look = nextId();
    __bao_op(id, WAIT, this.#fd, 'wait').then(() => {
      this.#look = 0;
      for (let i = 0; i < MANY && this.#open; i++) if (!this.#receive()) break;
      if (this.#open) this.#listen(); else __bao_file(CLOSE, '', String(this.#fd));
    });
    if (!this.#held) __bao_hold(id, false);
  }
  #receive() {
    let got;
    try { got = __bao_file(RECEIVE, '', String(this.#fd)); } catch { got = new Uint8Array(); }
    if (!got.length) { this.#told(); this.close(); return false; }
    const at = got.indexOf(0);
    if (at) this.#gift = __bao_decode(got.subarray(0, at), false).split(' ').map(Number)[0];
    if (at + 1 === got.length) return false;
    this.#parts.push(Buffer.from(got.buffer, got.byteOffset + at + 1, got.length - at - 1));
    for (const message of this.#form.read(this.#parts)) {
      let handle;
      if (message?.cmd === 'NODE_HANDLE' && this.#gift !== undefined) { handle = native(this.#gift); this.#gift = undefined; }
      this.#told(message, handle);
    }
    return true;
  }
  // Nothing is lost when a program sends and then exits: what fits is written at once. `done`
  // runs when all of it is; the answer is whether that was so at once, or an error.
  write(message, gift, done) {
    const bytes = this.#form.write(message);
    if (!this.#waiting.length) {
      let sent;
      try { sent = number(__bao_file(SEND, `${this.#fd} 0 ${gift ?? -1}`, bytes)); } catch (error) { return errno.failure(errno.numberIn(error), 'write'); }
      if (sent === bytes.length) return true;
      this.#waiting.push({ bytes: bytes.subarray(sent), gift: sent ? -1 : gift ?? -1, done });
      this.writeQueueSize += bytes.length - sent;
    } else {
      this.#waiting.push({ bytes, gift: gift ?? -1, done });
      this.writeQueueSize += bytes.length;
    }
    this.#flush();
    return false;
  }
  #flush() {
    if (this.#writing || !this.#waiting.length) return;
    const { bytes, gift, done } = this.#waiting[0];
    this.#writing = true;
    const next = (error) => {
      this.#writing = false;
      this.#waiting.shift();
      this.writeQueueSize -= bytes.length;
      done(error);
      this.#flush();
    };
    operation(FILE, SEND, `${this.#fd} 1 ${gift}`, bytes).then(() => next(null), (error) => next(errno.failure(errno.numberIn(error), 'write')));
  }
  #hold(on) { if (this.#held !== on) { this.#held = on; if (this.#look) __bao_hold(this.#look, on); } }
  ref() { this.#hold(true); }
  unref() { this.#hold(false); }
  // The descriptor is closed when nobody waits for it any more.
  close() {
    if (!this.#open) return;
    this.#open = false;
    this.#hold(false);
    if (this.#gift !== undefined) native(this.#gift).close();
    __bao_udp(SHUTDOWN, this.#fd);
  }
}

// ---- What can go along
class Sent extends EventEmitter { // sockets of the server `key` that this program gave to another
  constructor(child, key) { super(); this.key = key; this.child = child; child.once('exit', () => this.emit('exit', this)); }
  #ask(cmd, answer, swallowErrors, callback) {
    const { child, key } = this;
    const lost = () => { child.removeListener('internalMessage', reply); callback(check.make(Error, 'ERR_CHILD_CLOSED_BEFORE_REPLY', 'Child closed before reply received')); };
    const reply = (message) => {
      if (message.cmd !== answer || message.key !== key) return;
      child.removeListener('disconnect', lost);
      child.removeListener('internalMessage', reply);
      callback(null, message);
    };
    if (!child.connected) return lost();
    child._send({ cmd, key }, undefined, swallowErrors);
    child.once('disconnect', lost);
    child.on('internalMessage', reply);
  }
  close(callback) { this.#ask('NODE_SOCKET_NOTIFY_CLOSE', 'NODE_SOCKET_ALL_CLOSED', true, callback); }
  getConnections(callback) { this.#ask('NODE_SOCKET_GET_COUNT', 'NODE_SOCKET_COUNT', false, (error, message) => (error ? callback(error) : callback(null, message.count))); }
}
class Got extends EventEmitter { // those that it was given
  connections = 0;
  constructor(child, key) {
    super();
    const tell = (message, swallowErrors) => { if (child.connected) child._send({ ...message, key }, undefined, swallowErrors); };
    const empty = () => tell({ cmd: 'NODE_SOCKET_ALL_CLOSED' }, true);
    child.on('internalMessage', (message) => {
      if (message.key !== key) return;
      if (message.cmd === 'NODE_SOCKET_NOTIFY_CLOSE') { if (this.connections) this.once('empty', empty); else empty(); }
      if (message.cmd === 'NODE_SOCKET_GET_COUNT') tell({ cmd: 'NODE_SOCKET_COUNT', count: this.connections });
    });
  }
  add(socket) { this.connections++; socket.once('close', () => { if (--this.connections === 0) this.emit('empty', this); }); }
}
const KINDS = {
  __proto__: null,
  'net.Native': { is: (handle) => !!internal.Native && handle instanceof internal.Native, send: (channel, message, handle) => handle.fd, got: (channel, message, handle, give) => give(handle) },
  'net.Socket': {
    is: (handle) => handle instanceof require('net').Socket,
    send(channel, message, socket, { keepOpen }, target) {
      if (!socket._handle) return undefined;
      const fd = socket._fd, { server } = socket;
      if (fd < 0) throw check.make(Error, 'ERR_METHOD_NOT_IMPLEMENTED', socket.encrypted ? 'bao cannot send a TLS connection to another program' : 'The socket is not open yet');
      if (server?._setupWorker) {
        message.key = server._connectionKey;
        if (!channel.sockets.send[message.key]) server._setupWorker(channel.sockets.send[message.key] = new Sent(target, message.key));
      }
      return fd;
    },
    after(socket) { socket._httpMessage?.detachSocket?.(socket); socket._leave(); },
    got(channel, message, { fd }, give, target) {
      const { Socket } = require('net'), socket = new Socket({ fd, [Socket.WAY]: 3 });
      if (message.key) (channel.sockets.got[message.key] ??= new Got(target, message.key)).add(socket);
      socket.read(0);
      give(socket);
    },
  },
  'net.Server': {
    is: (handle) => handle instanceof require('net').Server,
    send: (channel, message, server) => server._handle?.fd,
    got(channel, message, handle, give) { const { Server } = require('net'), server = new Server(); server.listen(handle, () => give(server)); },
  },
  'dgram.Socket': {
    is: (handle) => handle instanceof require('dgram').Socket,
    send(channel, message, socket) { message.dgramType = socket.type; return internal.descriptorOf(socket); },
    got(channel, message, { fd }, give) { const { Socket } = require('dgram'), socket = new Socket(message.dgramType); socket.bind({ fd }, () => give(socket)); },
  },
};
KINDS['dgram.Native'] = { is: () => false, got: KINDS['net.Native'].got };

// ---- The two ends
const PENDING = Symbol('pending');
// What a program sees as `channel`. It is counted who needs it, until the program itself says.
class Control extends EventEmitter {
  #pipe; #users = 0; #said = false;
  constructor(pipe) { super(); this.#pipe = pipe; Object.defineProperty(this, PENDING, { value: [], writable: true }); }
  refCounted() { if (++this.#users === 1 && !this.#said) this.#pipe.ref(); }
  unrefCounted() { if (--this.#users === 0 && !this.#said) this.#pipe.unref(); }
  ref() { this.#said = true; this.#pipe.ref(); }
  unref() { this.#said = true; this.#pipe.unref(); }
  get fd() { return this.#pipe.fd; }
}
const isInternal = (message) => typeof message?.cmd === 'string' && message.cmd.length > 5 && message.cmd.startsWith('NODE_');
const SENDABLE = ['string', 'object', 'number', 'boolean'];

// Gives `target` (a ChildProcess, or the process itself) `send`, `disconnect` and `channel`.
// `over` runs when the channel is closed.
const open = (target, fd, advanced, over) => {
  const emit = (name, message, handle) => {
    if (name === 'internalMessage' || target.listenerCount('message')) target.emit(name, message, handle);
    else target.channel?.[PENDING].push([name, message, handle]); // until somebody listens
  };
  const deliver = (message, handle) => { if (target.channel) process.nextTick(emit, isInternal(message) ? 'internalMessage' : 'message', message, handle); };
  const pipe = new Pipe(fd, advanced, (...told) => {
    if (told.length) return deliver(...told);
    target.connected = false;
    target._disconnect(); // `over` has to come after the last messages and 'disconnect', which wait for the next tick
  });
  const control = target.channel = new Control(pipe);
  target._handleQueue = null; // what waits until the other side has the last handle
  target._pendingMessage = null; // that handle
  const settle = () => { target._pendingMessage.after?.(target._pendingMessage.handle); target._pendingMessage = null; };
  const onInternal = (message, handle) => {
    const { cmd } = message;
    if (cmd === 'NODE_HANDLE_ACK' || cmd === 'NODE_HANDLE_NACK') {
      const pending = target._pendingMessage, queue = target._handleQueue ?? [];
      if (pending) {
        if (cmd === 'NODE_HANDLE_ACK') settle();
        else if (pending.tries++ === 3) { settle(); process.emitWarning('Handle did not reach the receiving process correctly', 'SentHandleNotReceivedWarning'); }
      }
      target._handleQueue = null;
      if (target._pendingMessage) target._send(pending.message, pending.handle, pending.options, pending.callback);
      for (const one of queue) target._send(...one);
      if (!target.connected && target.channel && !target._handleQueue) target._disconnect();
      return;
    }
    if (cmd !== 'NODE_HANDLE') return;
    if (!handle) return void target._send({ cmd: 'NODE_HANDLE_NACK' }, null, true);
    target._send({ cmd: 'NODE_HANDLE_ACK' }, null, true);
    KINDS[message.type].got(pipe, message, handle, (one) => deliver(message.msg, one), target);
  };
  target.on('internalMessage', onInternal);
  target.send = function send(message, handle, options, callback) {
    if (typeof handle === 'function') [handle, options, callback] = [undefined, undefined, handle];
    else if (typeof options === 'function') [options, callback] = [undefined, options];
    else if (options !== undefined) check.object(options, 'options');
    if (this.connected) return this._send(message, handle, { swallowErrors: false, ...options }, callback);
    const error = closed();
    process.nextTick(() => { if (typeof callback === 'function') callback(error); else this.emit('error', error); });
    return false;
  };
  target._send = function (message, handle, options, callback) {
    if (message === undefined) throw check.missing('message');
    if (!SENDABLE.includes(typeof message)) throw check.invalidType('message', SENDABLE, message);
    if (typeof options === 'boolean') options = { swallowErrors: options };
    options ??= {};
    let kind, fd, whole = message;
    if (handle) {
      const type = Object.keys(KINDS).find((name) => KINDS[name].is(handle));
      if (!type) throw check.make(TypeError, 'ERR_INVALID_HANDLE_TYPE', 'This handle type cannot be sent');
      if (this._handleQueue) { this._handleQueue.push([message, handle, options, callback]); return this._handleQueue.length === 1; }
      kind = KINDS[type];
      whole = { cmd: 'NODE_HANDLE', type, msg: message };
      fd = kind.send(pipe, whole, handle, options, target);
      if (!(fd >= 0)) whole = message; // it was sent before: only the message goes
    } else if (this._handleQueue && message?.cmd !== 'NODE_HANDLE_ACK' && message?.cmd !== 'NODE_HANDLE_NACK') {
      this._handleQueue.push([message, null, options, callback]);
      return this._handleQueue.length === 1;
    }
    const failed = (error) => {
      if (options.swallowErrors) return;
      process.nextTick(() => { if (typeof callback === 'function') callback(error); else this.emit('error', error); });
    };
    const written = (error) => {
      control.unrefCounted();
      if (error) failed(error); else if (typeof callback === 'function') callback(null);
    };
    let result = pipe.write(whole, fd, written);
    // The other side of a connection has hung up, and it is closed already: only the message goes.
    if (result.code === 'EBADF' && fd >= 0 && pipe.fd >= 0) { fd = undefined; result = pipe.write(message, fd, written); }
    if (result instanceof Error) failed(result);
    else {
      if (fd >= 0) {
        this._handleQueue ??= [];
        const after = options.keepOpen ? undefined : kind.after;
        this._pendingMessage ??= { message, handle, options, callback, after, tries: 0 };
      }
      if (result === false) control.refCounted(); else if (typeof callback === 'function') process.nextTick(callback, null);
    }
    return pipe.writeQueueSize < 131072;
  };
  target.connected = true;
  target.disconnect = function disconnect() {
    if (!this.connected) return void this.emit('error', check.make(Error, 'ERR_IPC_DISCONNECTED', 'IPC channel is already disconnected'));
    this.connected = false;
    if (!this._handleQueue) this._disconnect();
  };
  let left = false;
  target._disconnect = function () {
    if (left) return;
    left = true;
    this.channel = null;
    if (this._pendingMessage) settle();
    process.nextTick(() => { pipe.close(); target.emit('disconnect'); over?.(); });
  };
  return {
    control,
    listening() {
      process.nextTick(() => {
        if (!target.channel || !target.listenerCount('message')) return;
        const early = target.channel[PENDING];
        target.channel[PENDING] = [];
        for (const one of early) target.emit(...one);
      });
    },
  };
};

// In a program that was forked. The channel keeps it running only while it listens.
const join = (given, advanced) => {
  // Another descriptor for it, which programs that this one starts do not get. It fails if there is none.
  const fd = number(__bao_file(DUPLICATE, '', String(given)));
  __bao_file(CLOSE, '', String(given));
  const { control, listening } = open(process, fd, advanced);
  control.refCounted();
  control.unrefCounted();
  let users = 0;
  internal.channelListeners = (name) => {
    const now = process.listenerCount('message') + process.listenerCount('disconnect');
    for (; users < now; users++) control.refCounted();
    for (; users > now; users--) control.unrefCounted();
    if (name === 'message') listening();
  };
};
module.exports = { open, join };
