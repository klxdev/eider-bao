// node:_http_common. What both sides of node:http share.
const { HTTPParser, METHODS } = require('bao:http1');
const { check } = globalThis.__bao_internal;

const CRLF = '\r\n';
// Header values: a tab, and what can be seen, up to the end of Latin-1.
// `lenient` forbids only what would break the message.
const checkInvalidHeaderChar = (value, lenient) => (lenient ? /[\0\r\n]|[^\0-\xff]/ : /[^\t\x20-\x7e\x80-\xff]/).test(value);
const checkIsHttpToken = (value) => /^[!#$%&'*+\-.^_`|~\dA-Za-z]+$/.test(value);

const kIncomingMessage = Symbol('IncomingMessage');
const { REQUEST, kOnHeaders, kOnHeadersComplete, kOnBody, kOnMessageComplete } = HTTPParser;

const onHeaders = function (headers, url) { this._headers.push(...headers); this._url += url; };
const onHead = function (major, minor, headers, method, url, status, message, upgrade, keeps) {
  const { socket } = this;
  if (headers === undefined) { headers = this._headers; this._headers = []; }
  if (url === undefined) { url = this._url; this._url = ''; }
  const Type = socket?.server?.[kIncomingMessage] ?? require('_http_incoming').IncomingMessage;
  const incoming = this.incoming = new Type(socket);
  incoming.httpVersionMajor = major;
  incoming.httpVersionMinor = minor;
  incoming.httpVersion = major === 1 && minor === 1 ? '1.1' : `${major}.${minor}`;
  incoming.joinDuplicateHeaders = socket?.server?.joinDuplicateHeaders || this.joinDuplicateHeaders;
  incoming.url = url ?? '';
  incoming.upgrade = upgrade;
  let count = headers.length;
  if (this.maxHeaderPairs > 0) count = Math.min(count, this.maxHeaderPairs);
  incoming._addHeaderLines(headers, count);
  if (typeof method === 'number') incoming.method = METHODS[method];
  else { incoming.statusCode = status; incoming.statusMessage = message; }
  return this.onIncoming(incoming, keeps);
};
const onBody = function (bytes) {
  const { incoming } = this;
  if (incoming && !incoming._dumped && !incoming.push(bytes)) this.socket?.pause?.();
};
const onComplete = function () {
  const { incoming } = this;
  if (incoming) {
    incoming.complete = true;
    if (this._headers.length) { incoming._addHeaderLines(this._headers, this._headers.length); this._headers = []; this._url = ''; }
    incoming.push(null);
  }
};

const reset = (parser) => {
  parser._headers = [];
  parser._url = '';
  parser.socket = parser.incoming = parser.outgoing = parser.onIncoming = parser.joinDuplicateHeaders = null;
  parser.maxHeaderPairs = 2000;
  parser[kOnHeaders] = onHeaders;
  parser[kOnHeadersComplete] = onHead;
  parser[kOnBody] = onBody;
  parser[kOnMessageComplete] = onComplete;
  return parser;
};
// Parsers that wait for their next connection.
const parsers = {
  name: 'parsers', max: 1000, list: [],
  ctor: () => reset(new HTTPParser()),
  alloc() { return this.list.pop() ?? this.ctor(); },
  free(parser) { if (this.list.length >= this.max) return false; this.list.push(parser); return true; },
};
const freeParser = (parser, request, socket) => {
  if (parser) {
    parser.free();
    const own = parser.incoming;
    if (own && own.socket?.parser === parser) own.socket.parser = null;
    reset(parser);
    parsers.free(parser);
  }
  if (request) request.parser = null;
  if (socket) socket.parser = null;
};

// What `insecureHTTPParser` is when it isn't given: an option of the program.
const isLenient = () => !!globalThis.__bao_internal.insecureHttp;
const prepareError = (error, parser, bytes) => {
  error.rawPacket = bytes ?? parser.getCurrentBuffer();
  if (typeof error.reason === 'string') error.message = `Parse Error: ${error.reason}`;
};

// `httpValidation` says it in one word, for both directions; `insecureHTTPParser` is the older option.
const validationOf = (options) => {
  const { httpValidation: how, insecureHTTPParser: insecure } = options;
  if (insecure !== undefined) check.boolean(insecure, 'options.insecureHTTPParser');
  if (how === undefined) return { insecure, loose: insecure ?? isLenient() };
  check.oneOf(how, 'options.httpValidation', ['strict', 'relaxed', 'insecure']);
  if (insecure !== undefined) throw check.invalidValue('options.httpValidation', how, 'must not be used together with insecureHTTPParser');
  return { insecure: how === 'insecure', loose: how !== 'strict' };
};

module.exports = {
  validationOf,
  _checkInvalidHeaderChar: checkInvalidHeaderChar, _checkIsHttpToken: checkIsHttpToken,
  chunkExpression: /(?:^|\W)chunked(?:$|\W)/i, continueExpression: /(?:^|\W)100-continue(?:$|\W)/i, CRLF,
  freeParser, methods: METHODS, parsers, kIncomingMessage, HTTPParser, isLenient, prepareError, REQUEST,
};
