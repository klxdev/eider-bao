// node:_http_incoming. A message that comes in: the request at a server, the answer at a client.
const { Readable, finished } = require('stream');

// Of these only the first counts.
const SINGLE = new Set(['age', 'authorization', 'content-length', 'content-type', 'etag', 'expires', 'from', 'host', 'if-modified-since', 'if-unmodified-since', 'last-modified', 'location', 'max-forwards', 'proxy-authorization', 'referer', 'retry-after', 'server', 'user-agent']);

// What the server gives and the client reads is bound to the context of the request.
function IncomingMessage(socket) {
  if (!(this instanceof IncomingMessage)) return new IncomingMessage(socket);
  Readable.call(this, socket ? { autoDestroy: true, highWaterMark: socket.readableHighWaterMark } : { autoDestroy: true });
  this.socket = socket;
  this.httpVersionMajor = this.httpVersionMinor = this.httpVersion = null;
  this.complete = false;
  this._raw = null;
  this._headers = this._distinct = this._trailers = this._trailersDistinct = null;
  this._count = 0;
  this.rawHeaders = [];
  this.rawTrailers = [];
  this.joinDuplicateHeaders = false;
  this.aborted = false;
  this.upgrade = null;
  this.url = '';
  this.method = this.statusCode = this.statusMessage = null;
  this.client = socket;
  this._dumped = false;
}
Object.setPrototypeOf(IncomingMessage.prototype, Readable.prototype);
Object.setPrototypeOf(IncomingMessage, Readable);

const members = {
  _addHeaderLines(headers, count) {
    if (!headers?.length) return;
    if (this.complete) { this.rawTrailers = headers; this._trailers = this._trailersDistinct = null; } else {
      this.rawHeaders = headers;
      this._headers = this._distinct = null;
    }
    this._count = count;
  },
  _addHeaderLine(field, value, dest) {
    const name = field.toLowerCase();
    if (name === 'set-cookie') { if (dest[name] !== undefined) dest[name].push(value); else dest[name] = [value]; return; }
    if (!Object.hasOwn(dest, name)) dest[name] = value;
    else if (this.joinDuplicateHeaders || !SINGLE.has(name)) dest[name] += (name === 'cookie' ? '; ' : ', ') + value;
  },
  _addHeaderLineDistinct(field, value, dest) {
    const name = field.toLowerCase();
    if (dest[name]) dest[name].push(value); else dest[name] = [value];
  },
  _collect(raw, count, add, dest) {
    for (let i = 0; i + 1 < count; i += 2) this[add](raw[i], raw[i + 1], dest);
    return dest;
  },
  get headers() { return (this._headers ??= this._collect(this.rawHeaders, Math.min(this._count || Infinity, this.rawHeaders.length), '_addHeaderLine', {})); },
  set headers(value) { this._headers = value; },
  get headersDistinct() { return (this._distinct ??= this._collect(this.rawHeaders, this.rawHeaders.length, '_addHeaderLineDistinct', Object.create(null))); },
  set headersDistinct(value) { this._distinct = value; },
  get trailers() { return (this._trailers ??= this._collect(this.rawTrailers, this.rawTrailers.length, '_addHeaderLine', {})); },
  set trailers(value) { this._trailers = value; },
  get trailersDistinct() { return (this._trailersDistinct ??= this._collect(this.rawTrailers, this.rawTrailers.length, '_addHeaderLineDistinct', Object.create(null))); },
  set trailersDistinct(value) { this._trailersDistinct = value; },
  get connection() { return this.socket; },
  set connection(value) { this.socket = value; },
  // Aborted when the other side is gone before all is done.
  get signal() {
    if (!this._controller) {
      const controller = this._controller = new AbortController(), stop = () => controller.abort();
      if (this._gone || (this.destroyed && this.aborted)) stop();
      else { this._onGone = stop; this.once('close', () => { if (this.aborted) stop(); }); }
    }
    return this._controller.signal;
  },
  setTimeout(ms, callback) {
    if (callback) this.on('timeout', callback);
    this.socket.setTimeout(ms);
    return this;
  },
  // Whether anybody has begun to read it.
  get _consumed() { const { dataEmitted, flowing, resumeScheduled } = this._readableState; return dataEmitted || flowing === true || resumeScheduled || this.listenerCount('readable') > 0; },
  _read() {
    // It may have come whole, and the connection may be with somebody else by now.
    if (!this.complete && this.socket?.readable) this.socket.resume?.();
  },
  _destroy(error, callback) {
    if (this._parser?.incoming === this) this._parser.incoming = null;
    if (!this.readableEnded || !this.complete) {
      this.aborted = true;
      this.emit('aborted');
    }
    const { socket } = this;
    // Programs that do not listen do not hear of it.
    const tell = (final) => process.nextTick(() => callback(this.listenerCount('error') ? final : null));
    if (!socket || socket.destroyed || !this.aborted) return tell(error);
    socket.destroy(error);
    const stop = finished(socket, (failure) => {
      if (failure?.code === 'ERR_STREAM_PREMATURE_CLOSE') failure = null;
      stop();
      tell(failure ?? error);
    });
  },
  // Whether nobody can tell when it is over: there was no body, and nobody listens.
  get _unheard() {
    if (!this.complete || this._readableState.length || this.destroyed) return false;
    for (const name in this._events) if (this.listenerCount(name)) return false;
    return true;
  },
  // Lets go of whatever nobody has read.
  _dump() {
    if (this._dumped) return;
    this._dumped = true;
    this.removeAllListeners('data'); // what is there already is for nobody either
    this.resume();
  },
  _dumpAndCloseReadable() {
    this._dumped = true;
    this._readableState.ended = this._readableState.endEmitted = true;
    this._readableState.destroyed = this._readableState.closed = true;
  },
};
for (const [name, property] of Object.entries(Object.getOwnPropertyDescriptors(members))) Object.defineProperty(IncomingMessage.prototype, name, { ...property, enumerable: false });
Object.defineProperty(IncomingMessage.prototype, 'constructor', { value: IncomingMessage, writable: true, configurable: true });

module.exports = { IncomingMessage };
