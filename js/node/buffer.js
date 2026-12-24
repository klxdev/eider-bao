// node:buffer
const { Buffer, Blob, File, atob, btoa } = globalThis;
const { viewOf, check, resolveObjectURL } = globalThis.__bao_internal;
const constants = { MAX_LENGTH: 2 ** 32, MAX_STRING_LENGTH: 2 ** 31 - 1 };
const input = (value) => {
  if (!ArrayBuffer.isView(value) && !/^\[object (Shared)?ArrayBuffer\]$/.test(Object.prototype.toString.call(value))) throw check.invalidType('input', ['ArrayBuffer', 'Buffer', 'TypedArray'], value);
  return (value.buffer ?? value).detached ? new Uint8Array(0) : viewOf(value);
};
const TRANSCODED = new Set(['utf8', 'utf-8', 'ucs2', 'ucs-2', 'utf16le', 'utf-16le', 'latin1', 'binary', 'ascii']);
module.exports = {
  resolveObjectURL,
  Buffer, Blob, File, atob, btoa, constants, kMaxLength: constants.MAX_LENGTH, kStringMaxLength: constants.MAX_STRING_LENGTH,
  isAscii: (bytes) => input(bytes).every((byte) => byte < 128),
  isUtf8: (bytes) => { try { new TextDecoder('utf-8', { fatal: true }).decode(input(bytes)); return true; } catch (error) { if (error.code === 'ERR_INVALID_ARG_TYPE') throw error; return false; } },
  isLatin1: (text) => { check.string(text, 'input'); return !/[^\0-\xff]/.test(text); },
  transcode(bytes, from, to) {
    if (!(bytes instanceof Uint8Array)) throw check.invalidType('source', ['Buffer', 'Uint8Array'], bytes);
    for (const name of [from, to]) if (!TRANSCODED.has(`${name}`.toLowerCase())) throw Object.assign(new Error('Unable to transcode Buffer [U_ILLEGAL_ARGUMENT_ERROR]'), { code: 'U_ILLEGAL_ARGUMENT_ERROR', errno: 1 });
    const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(from);
    return Buffer.from(/^(latin1|binary|ascii)$/i.test(to) ? text.replace(/[\ud800-\udbff][\udc00-\udfff]|[^\0-\xff]/g, '?').replace(/^ascii$/i.test(to) ? /[^\0-\x7f]/g : /(?!)/g, '?') : text, to);
  },
};
let shown = 50;
globalThis.__bao_internal.shownBytes = () => shown;
Object.defineProperty(module.exports, 'INSPECT_MAX_BYTES', { enumerable: true, configurable: true, get: () => shown, set(value) { shown = check.number(value, 'INSPECT_MAX_BYTES', 0); } });
