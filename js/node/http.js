// node:http. Both sides speak HTTP/1.1 over node:net: the server in _http_server.js, the client in
// _http_client.js and _http_agent.js. (Bao.serve has a server of its own, in core/serve.ei.)
const { METHODS } = require('bao:http1');
const common = require('_http_common');
const { Agent, globalAgent } = require('_http_agent');
const { ClientRequest } = require('_http_client');
const { IncomingMessage } = require('_http_incoming');
const { OutgoingMessage, validateHeaderName, validateHeaderValue } = require('_http_outgoing');
const { Server, ServerResponse, STATUS_CODES, _connectionListener } = require('_http_server');
const { callable, check } = globalThis.__bao_internal;

let usual = globalAgent;
const request = (input, options, callback) => new ClientRequest(input, options, callback);
module.exports = {
  _connectionListener, METHODS: [...METHODS].sort(), STATUS_CODES, Agent, ClientRequest, IncomingMessage, OutgoingMessage, Server: callable(Server), ServerResponse,
  createServer: (options, listener) => new Server(options, listener), validateHeaderName, validateHeaderValue, request,
  get(input, options, callback) { const sent = request(input, options, callback); sent.end(); return sent; },
  isValidHeaderName: (name) => typeof name === 'string' && common._checkIsHttpToken(name),
  isValidHeaderValue(value, options = {}) {
    check.object(options, 'options');
    const { httpValidation = 'strict' } = options;
    check.oneOf(httpValidation, 'options.httpValidation', ['strict', 'relaxed']);
    return value !== undefined && typeof value !== 'symbol' && !common._checkInvalidHeaderChar(value, httpValidation === 'relaxed');
  },
  get maxHeaderSize() { return globalThis.__bao_internal.http1Limit || 16384; },
  setMaxIdleHTTPParsers(max) { check.integer(max, 'max', 1); common.parsers.max = max; },
  get globalAgent() { return usual; },
  set globalAgent(agent) { usual = agent; },
  WebSocket: globalThis.WebSocket, CloseEvent: globalThis.CloseEvent, MessageEvent: globalThis.MessageEvent,
};
