// Messages between a program and one that it forked, as Node has them: a line of JSON for each,
// over a socket whose number the child finds in NODE_CHANNEL_FD.
const { connections, operation, nextId, dropConnection, FILE, TOLD, MORE, pack, unpack } = globalThis.__bao_internal;
const ADOPT = 22, CLOSE = 21, SEND = 47, DUPLICATE = 48;
const number = (bytes) => Number(new TextDecoder().decode(bytes));
const coded = (Type, code, message) => Object.assign(new Type(message), { code });
// `advanced` keeps what JSON lacks: maps, dates, buffers and so on. The text differs from V8's, so
// this works between two programs that bao runs.
const write = (message, advanced) => {
  if (!advanced) return JSON.stringify(message);
  const [text, buffers] = pack({ data: message, ports: [] });
  return JSON.stringify([text, ...buffers.map((buffer) => Buffer.from(buffer).toString('base64'))]);
};
const read = (line, advanced) => {
  if (!advanced) return JSON.parse(line);
  const [text, ...buffers] = JSON.parse(line);
  return unpack(text, buffers.map((one) => Uint8Array.fromBase64(one).buffer)).data;
};
const isInternal = (message) => typeof message?.cmd === 'string' && message.cmd.startsWith('NODE_');

// Gives `target` (a ChildProcess, or the process itself) `send`, `disconnect` and `channel`.
const open = (target, fd, advanced) => {
  const id = nextId(), out = number(__bao_file(DUPLICATE, '', String(fd))), waiting = [], early = [];
  let parts = [], open = true, writing = false, leaving = false, held = true;
  const gone = Promise.withResolvers();
  const shut = () => {
    if (!open) return;
    open = false;
    target.connected = false;
    target.channel = target._channel = null;
    dropConnection(id);
    __bao_file(CLOSE, '', String(out));
    process.nextTick(() => { target.emit('disconnect'); gone.resolve(); });
  };
  // Nothing is lost when a program sends and then exits: what fits is written at once.
  const flush = () => {
    while (open && !writing && waiting.length) {
      const { bytes, done } = waiting[0];
      let sent;
      try { sent = number(__bao_file(SEND, String(out), bytes)); } catch (error) { waiting.shift(); done(error); continue; }
      if (sent === bytes.length) { waiting.shift(); done(null); continue; }
      writing = true;
      const next = (error) => { writing = false; waiting.shift(); done(error ?? null); flush(); };
      operation(FILE, SEND, `${out} 1`, bytes.subarray(sent)).then(() => next(), next);
    }
    if (leaving && !waiting.length) shut();
  };
  const deliver = (message) => {
    if (isInternal(message)) target.emit('internalMessage', message, undefined);
    else if (target.listenerCount('message')) target.emit('message', message, undefined);
    else early.push(message); // until somebody listens
  };
  connections.set(id, (kind, bytes) => {
    if (kind === TOLD.binary) {
      __bao_queue(id, MORE);
      let from = 0;
      for (let at; (at = bytes.indexOf(10, from)) >= 0; from = at + 1) {
        parts.push(bytes.subarray(from, at));
        const line = Buffer.concat(parts).toString();
        parts = [];
        if (!open || !line) continue;
        const message = read(line, advanced);
        process.nextTick(deliver, message);
      }
      if (from < bytes.length) parts.push(bytes.subarray(from));
    } else if (kind === TOLD.opened) __bao_queue(id, MORE);
    else process.nextTick(shut);
  });
  __bao_queue(id, ADOPT, fd * 4);
  const hold = (on) => { if (open && held !== on) __bao_hold(id, held = on); };
  target.connected = true;
  target.channel = target._channel = { ref: () => hold(true), unref: () => hold(false), get fd() { return out; } };
  target.send = (message, handle, options, callback) => {
    if (typeof handle === 'function') [handle, callback] = [undefined, handle];
    else if (typeof options === 'function') callback = options;
    if (message === undefined) throw coded(TypeError, 'ERR_MISSING_ARGS', 'The "message" argument must be specified');
    if (!['string', 'object', 'number', 'boolean'].includes(typeof message)) throw coded(TypeError, 'ERR_INVALID_ARG_TYPE', `The "message" argument must be one of type string, object, number, or boolean. Received ${typeof message}`);
    if (handle) throw coded(Error, 'ERR_METHOD_NOT_IMPLEMENTED', 'bao cannot send sockets and servers to another program yet');
    const failed = (error) => process.nextTick(() => (callback ? callback(error) : target.emit('error', error)));
    if (!open || leaving) { failed(coded(Error, 'ERR_IPC_CHANNEL_CLOSED', 'Channel closed')); return false; }
    waiting.push({ bytes: Buffer.from(`${write(message, advanced)}\n`), done: (error) => { if (error) failed(coded(Error, 'EPIPE', 'write EPIPE')); else if (callback) process.nextTick(callback, null); } });
    flush();
    return waiting.length === 0;
  };
  target.disconnect = () => {
    if (!open || leaving) return void target.emit('error', coded(Error, 'ERR_IPC_DISCONNECTED', 'IPC channel is already disconnected'));
    target.connected = false;
    leaving = true;
    flush();
  };
  return {
    gone: gone.promise, hold,
    listening() { process.nextTick(() => { while (early.length && target.listenerCount('message')) deliver(early.shift()); }); },
  };
};

// In a program that was forked. The channel keeps it running only while it listens.
const join = (fd, advanced) => {
  const { hold, listening } = open(process, fd, advanced);
  hold(false);
  globalThis.__bao_internal.channelListeners = (name) => {
    hold(process.listenerCount('message') + process.listenerCount('disconnect') > 0);
    if (name === 'message') listening();
  };
};
module.exports = { open, join, coded };
