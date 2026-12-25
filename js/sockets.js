// Connections (core/sockets.ei): what the event loop tells of them, and WebSocket on top.
const WRITE = 16, CONNECT = 17, UNLISTEN = 19, MORE = 20, RESECURE = 24;
const PIECE = { binary: '0', text: '1', close: '2', ping: '3', end: '4', kill: '5', tune: '6' };
const TOLD = { text: 1, binary: 2, closed: 3, opened: 4, failed: 5, accepted: 6, ended: 7, left: 8 };

const connections = new Map(); // by id: what is told of it, as (kind, bytes)
// Requests without an answer whose client may leave, by id: what to do then. It answers true if it
// needs no reminder; the others are in `departed` until the program answers.
const leaving = new Map(), departed = new Set();
__bao_on_event((id, kind, bytes) => {
  if (kind === TOLD.left) {
    const left = leaving.get(id);
    leaving.delete(id);
    if (!left?.()) departed.add(id);
    return;
  }
  const told = connections.get(id);
  if (kind === TOLD.closed || kind === TOLD.failed) connections.delete(id);
  told?.(kind, bytes);
});
// Sends a piece; the promise settles when it is written.
const writePiece = (id, kind, data) => operation(WRITE, id, kind, data);
const dropConnection = (id, how) => __bao_queue(0, WRITE, id, PIECE.kill, how);
// Changes how its socket works (bao_tune in host/bridge.cpp).
const tuneConnection = (id, how) => __bao_queue(0, WRITE, id, PIECE.tune, how);

const closePayload = (code, reason) => {
  const text = __bao_encode(reason);
  return concat([Uint8Array.of(code >> 8, code & 255), text]);
};
const readClose = (bytes) => [bytes.length < 2 ? 1005 : bytes[0] * 256 + bytes[1], __bao_decode(bytes.subarray(2), false)];
const checkClose = (code, reason) => {
  if (code !== undefined && code !== 1000 && !(code >= 3000 && code <= 4999)) throw new DOMException(`WebSocket: ${code} is not a code that a program may close with`, 'InvalidAccessError');
  if (__bao_encode(reason).length > 123) throw new DOMException('WebSocket: the reason is longer than 123 bytes', 'SyntaxError');
};

class CloseEvent extends Event {
  #init;
  constructor(type, init = {}) { super(type, init); this.#init = init; }
  get wasClean() { return !!this.#init.wasClean; }
  get code() { return this.#init.code ?? 0; }
  get reason() { return this.#init.reason ?? ''; }
}

class WebSocket extends EventTarget {
  #id; #url; #protocol = ''; #state = 0; #buffered = 0; #type = 'blob'; #closing = false; #queue = Promise.resolve();
  constructor(url, protocols = []) {
    super();
    let parsed;
    try { parsed = new URL(url); } catch { throw new DOMException(`WebSocket: ${url} is not a URL`, 'SyntaxError'); }
    if (parsed.protocol === 'http:') parsed.protocol = 'ws:';
    if (parsed.protocol === 'https:') parsed.protocol = 'wss:';
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') throw new DOMException(`WebSocket: the scheme ${parsed.protocol} is not supported`, 'SyntaxError');
    if (parsed.hash || String(url).endsWith('#')) throw new DOMException('WebSocket: the URL has a fragment', 'SyntaxError');
    // Bun and Node take options here; only the subprotocols are used.
    if (isObject(protocols) && !Array.isArray(protocols)) protocols = protocols.protocols ?? protocols.protocol ?? [];
    protocols = (Array.isArray(protocols) ? protocols : [protocols]).map(String);
    if (new Set(protocols).size !== protocols.length || !protocols.every((p) => TOKEN.test(p))) throw new DOMException('WebSocket: a subprotocol is not valid, or is there twice', 'SyntaxError');
    this.#url = parsed.href;
    this.#id = ++lastOperation;
    connections.set(this.#id, (kind, bytes) => this.#told(kind, bytes));
    __bao_queue(this.#id, CONNECT, -1, [parsed.href, ...protocols, ''].join('\0'));
  }
  #told(kind, bytes) {
    if (kind === TOLD.opened) {
      if (this.#closing) return dropConnection(this.#id);
      this.#protocol = latin1(bytes);
      this.#state = 1;
      this.dispatchEvent(new Event('open'));
    } else if (kind === TOLD.text || kind === TOLD.binary) {
      if (this.#state !== 1) return;
      const data = kind === TOLD.text ? __bao_decode(bytes, false) : this.#type === 'arraybuffer' ? bytes.buffer : this.#type === 'nodebuffer' ? Buffer.from(bytes.buffer) : new Blob([bytes]);
      this.dispatchEvent(new MessageEvent('message', { data, origin: new URL(this.#url).origin }));
    } else {
      this.#state = 3;
      const failed = kind === TOLD.failed, [code, reason] = failed ? [1006, ''] : readClose(bytes);
      if (failed || (code === 1006 && !this.#closing)) {
        const message = failed ? __bao_decode(bytes, false) : reason || 'the connection broke';
        this.dispatchEvent(new ErrorEvent('error', { message, error: Object.assign(new Error(message), { code: codeOf(message) }) }));
      }
      const text = code === 1006 ? '' : reason;
      this.dispatchEvent(new CloseEvent('close', { code, reason: text, wasClean: code !== 1006 }));
    }
  }
  get url() { return this.#url; }
  get protocol() { return this.#protocol; }
  get extensions() { return ''; }
  get readyState() { return this.#state; }
  get bufferedAmount() { return this.#buffered; }
  get binaryType() { return this.#type; }
  set binaryType(type) { if (['blob', 'arraybuffer', 'nodebuffer'].includes(type)) this.#type = type; }
  send(data) {
    if (this.#state === 0) throw new DOMException('WebSocket: the connection is not open yet', 'InvalidStateError');
    const put = (kind, bytes, size) => {
      this.#buffered += size;
      if (this.#state !== 1) return;
      const done = () => { this.#buffered -= size; };
      writePiece(this.#id, kind, bytes).then(done, done);
    };
    if (data instanceof Blob) data = blobBytes(data);
    if (isObject(data) && (ArrayBuffer.isView(data) || data instanceof ArrayBuffer)) put(PIECE.binary, viewOf(data), data.byteLength);
    else {
      const bytes = __bao_encode(String(data));
      put(PIECE.text, bytes, bytes.length);
    }
  }
  close(code, reason = '') {
    reason = String(reason);
    checkClose(code, reason);
    if (this.#state >= 2) return;
    this.#closing = true;
    const open = this.#state === 1;
    this.#state = 2;
    if (open) writePiece(this.#id, PIECE.close, code === undefined ? undefined : closePayload(code, reason)).catch(() => {});
  }
  ping(data = '') { if (this.#state === 1) writePiece(this.#id, PIECE.ping, typeof data === 'string' ? data : viewOf(data)).catch(() => {}); }
  terminate() { this.#closing = true; if (this.#state < 3) { this.#state = 2; dropConnection(this.#id); } }
  get [Symbol.toStringTag]() { return 'WebSocket'; }
}
['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach((name, value) => {
  for (const at of [WebSocket, WebSocket.prototype]) Object.defineProperty(at, name, { value, enumerable: true });
});
for (const type of ['open', 'message', 'error', 'close']) eventAttribute(WebSocket, type);

// The server's end, as in Bun: one set of handlers for all connections.
class ServerWebSocket {
  #id; #handlers; #topics; #state = 1; #buffered = 0; #mine = new Set();
  constructor(id, handlers, topics, data, remoteAddress) {
    this.#id = id;
    this.#handlers = handlers;
    this.#topics = topics;
    this.data = data;
    this.remoteAddress = remoteAddress;
    this.binaryType = 'nodebuffer';
    connections.set(id, (kind, bytes) => this.#told(kind, bytes));
  }
  #run(name, ...args) {
    try {
      const result = this.#handlers[name]?.(this, ...args);
      if (typeof result?.then === 'function') result.then(undefined, uncaught);
    } catch (error) { uncaught(error); }
  }
  #told(kind, bytes) {
    if (kind === TOLD.opened) this.#run('open');
    else if (kind === TOLD.text) this.#run('message', __bao_decode(bytes, false));
    else if (kind === TOLD.binary) this.#run('message', this.binaryType === 'arraybuffer' ? bytes.buffer : this.binaryType === 'uint8array' ? bytes : Buffer.from(bytes.buffer));
    else {
      this.#state = 3;
      for (const topic of this.#mine) this.#leave(topic);
      this.#run('close', ...readClose(bytes));
    }
  }
  #leave(topic) {
    const all = this.#topics.get(topic);
    all?.delete(this);
    if (all && !all.size) this.#topics.delete(topic);
    return this.#mine.delete(topic);
  }
  // -1: queued behind others, 0: not sent, otherwise how many bytes.
  #put(kind, bytes) {
    if (this.#state !== 1) return 0;
    const size = bytes.length, behind = this.#buffered > 0;
    if (this.#buffered + size > (this.#handlers.backpressureLimit ?? 16777216)) {
      if (this.#handlers.closeOnBackpressureLimit) this.terminate();
      return 0;
    }
    this.#buffered += size;
    const done = () => {
      this.#buffered -= size;
      if (behind && !this.#buffered && this.#state === 1) this.#run('drain');
    };
    writePiece(this.#id, kind, bytes).then(done, done);
    return behind ? -1 : size;
  }
  send(data) { return typeof data === 'string' ? this.sendText(data) : this.sendBinary(data); }
  sendText(data) { return this.#put(PIECE.text, __bao_encode(String(data))); }
  sendBinary(data) { return this.#put(PIECE.binary, viewOf(data)); }
  ping(data = '') { return this.#put(PIECE.ping, typeof data === 'string' ? __bao_encode(data) : viewOf(data)); }
  close(code = 1000, reason = '') {
    if (this.#state !== 1) return;
    if (__bao_encode(String(reason)).length > 123) throw new RangeError('close: the reason is longer than 123 bytes');
    this.#state = 2;
    writePiece(this.#id, PIECE.close, closePayload(code, String(reason))).catch(() => {});
  }
  terminate() { if (this.#state < 3) { this.#state = 2; dropConnection(this.#id); } }
  get readyState() { return this.#state; }
  getBufferedAmount() { return this.#buffered; }
  cork(run) { return run(this); }
  subscribe(topic) {
    if (this.#state !== 1) return;
    topic = String(topic);
    if (!this.#topics.has(topic)) this.#topics.set(topic, new Set());
    this.#topics.get(topic).add(this);
    this.#mine.add(topic);
  }
  unsubscribe(topic) { return this.#leave(String(topic)); }
  isSubscribed(topic) { return this.#mine.has(String(topic)); }
  get subscriptions() { return [...this.#mine]; }
  // To everyone else who listens to the topic.
  publish(topic, data) { return publishTo(this.#topics, topic, data, this); }
  get [Symbol.toStringTag]() { return 'ServerWebSocket'; }
}
const publishTo = (topics, topic, data, except) => {
  let sent = 0;
  const text = typeof data === 'string', bytes = text ? __bao_encode(data) : viewOf(data);
  for (const socket of topics.get(String(topic)) ?? []) {
    if (socket !== except && (text ? socket.sendText(data) : socket.sendBinary(bytes)) !== 0) sent++;
  }
  return sent ? bytes.length : 0;
};
expose({ CloseEvent, WebSocket });
Object.assign(internal, { connections, leaving, writePiece, dropConnection, tuneConnection, PIECE, TOLD, CONNECT, UNLISTEN, MORE, RESECURE, readClose, nextId: () => ++lastOperation });
