// node:http2: the names that packages import. There is no HTTP/2 behind them yet.
const lacking = (name) => () => { throw Object.assign(new Error(`bao has no http2.${name} yet`), { code: 'ERR_METHOD_NOT_IMPLEMENTED' }); };
class Http2ServerRequest {}
class Http2ServerResponse {}
module.exports = {
  Http2ServerRequest, Http2ServerResponse, connect: lacking('connect'), createServer: lacking('createServer'), createSecureServer: lacking('createSecureServer'),
  getDefaultSettings: () => ({}), sensitiveHeaders: Symbol('nodejs.http2.sensitiveHeaders'),
  constants: {
    HTTP2_HEADER_STATUS: ':status', HTTP2_HEADER_METHOD: ':method', HTTP2_HEADER_PATH: ':path', HTTP2_HEADER_AUTHORITY: ':authority', HTTP2_HEADER_SCHEME: ':scheme', HTTP2_HEADER_PROTOCOL: ':protocol',
    HTTP2_HEADER_CONTENT_TYPE: 'content-type', HTTP2_HEADER_CONTENT_LENGTH: 'content-length', HTTP2_HEADER_ACCEPT: 'accept', HTTP2_HEADER_TE: 'te', HTTP2_METHOD_GET: 'GET', HTTP2_METHOD_POST: 'POST',
    HTTP2_METHOD_HEAD: 'HEAD', HTTP2_METHOD_CONNECT: 'CONNECT', HTTP2_METHOD_DELETE: 'DELETE', HTTP_STATUS_OK: 200, NGHTTP2_NO_ERROR: 0, NGHTTP2_REFUSED_STREAM: 7, NGHTTP2_CANCEL: 8,
  },
};
