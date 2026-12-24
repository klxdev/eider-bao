// node:buffer
const { Buffer, Blob, File, atob, btoa } = globalThis;
const { viewOf } = globalThis.__bao_internal;
const constants = { MAX_LENGTH: 2 ** 32, MAX_STRING_LENGTH: 2 ** 31 - 1 };
module.exports = {
  resolveObjectURL: globalThis.__bao_internal.resolveObjectURL,
  Buffer, Blob, File, atob, btoa, constants, kMaxLength: constants.MAX_LENGTH, kStringMaxLength: constants.MAX_STRING_LENGTH, INSPECT_MAX_BYTES: 50,
  SlowBuffer: function SlowBuffer(size) { return Buffer.alloc(size); },
  isAscii: (bytes) => viewOf(bytes).every((byte) => byte < 128),
  isUtf8: (bytes) => { try { new TextDecoder('utf-8', { fatal: true }).decode(viewOf(bytes)); return true; } catch { return false; } },
  transcode: (bytes, from, to) => Buffer.from(Buffer.from(bytes).toString(from), to),
};
