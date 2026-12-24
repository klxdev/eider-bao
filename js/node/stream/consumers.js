// node:stream/consumers: everything that a stream, or another async iterable, gives.
const buffer = async (stream) => {
  const parts = [];
  for await (const part of stream) parts.push(typeof part === 'string' ? Buffer.from(part) : ArrayBuffer.isView(part) ? Buffer.from(part.buffer, part.byteOffset, part.byteLength) : Buffer.from(part));
  return Buffer.concat(parts);
};
const text = async (stream) => {
  const decoder = new TextDecoder();
  let all = '';
  for await (const part of stream) all += typeof part === 'string' ? part : decoder.decode(part, { stream: true });
  return all + decoder.decode();
};
const bytes = async (stream) => new Uint8Array(await buffer(stream));
module.exports = {
  buffer, text, bytes,
  arrayBuffer: async (stream) => (await bytes(stream)).buffer,
  blob: async (stream) => new Blob([await buffer(stream)]),
  json: async (stream) => JSON.parse(await text(stream)),
};
