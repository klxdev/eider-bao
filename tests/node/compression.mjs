// node:zlib: each format both ways, whole and in pieces, its options and its errors.
import zlib from 'node:zlib';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';

const text = Buffer.from('One line of a text that repeats itself, with a number. '.repeat(3000));
const pairs = [['gzip', 'gunzip'], ['deflate', 'inflate'], ['deflateRaw', 'inflateRaw'], ['gzip', 'unzip'], ['brotliCompress', 'brotliDecompress'], ['zstdCompress', 'zstdDecompress']];
const maker = (name) => zlib[`create${name[0].toUpperCase()}${name.slice(1)}`];
for (const [pack, unpack] of pairs) {
  const packed = zlib[`${pack}Sync`](text);
  const later = await promisify(zlib[unpack])(await promisify(zlib[pack])(text));
  const parts = [];
  await pipeline(Readable.from([text.subarray(0, 7), text.subarray(7)]), maker(pack)(), maker(unpack)({ chunkSize: 100 }), async (from) => { for await (const part of from) parts.push(part); });
  console.log(pack, unpack, packed.length < 2000, zlib[`${unpack}Sync`](packed).equals(text), later.equals(text), Buffer.concat(parts).equals(text));
}

const dictionary = Buffer.from('a number that repeats itself in a text of one line');
for (const [pack, unpack] of pairs.filter(([name]) => name !== 'gzip')) {
  const few = Buffer.from('one line of a text that repeats itself'), packed = zlib[`${pack}Sync`](few, { dictionary });
  console.log(pack, 'dictionary', packed.length < zlib[`${pack}Sync`](few).length, zlib[`${unpack}Sync`](packed, { dictionary }).equals(few));
}

const said = (run) => { try { return run().length; } catch (error) { return `${error.name} ${error.code} ${error.errno ?? ''} ${error.message}`; } };
const packed = zlib.gzipSync('a');
console.log(said(() => zlib.gunzipSync(Buffer.from('not gzip'))));
console.log(said(() => zlib.gunzipSync(packed.subarray(0, 12))));
console.log(said(() => zlib.gunzipSync(packed.subarray(0, 12), { finishFlush: zlib.constants.Z_SYNC_FLUSH })));
console.log(said(() => zlib.gunzipSync(Buffer.concat([packed, packed]))));
console.log(said(() => zlib.gunzipSync(Buffer.concat([packed, packed]), { rejectGarbageAfterEnd: true })));
console.log(said(() => zlib.inflateSync(zlib.deflateSync('a', { dictionary }))));
console.log(said(() => zlib.gunzipSync(zlib.gzipSync(text), { maxOutputLength: 1000 })));
console.log(said(() => zlib.brotliDecompressSync(Buffer.from([1, 2, 3, 4]))));
console.log(said(() => zlib.zstdDecompressSync(Buffer.from('not zstd'))));
console.log(said(() => zlib.gzipSync('a', { level: 10 })));

// What is written before a flush can be read before the end.
const stream = zlib.createBrotliCompress(), other = zlib.createBrotliDecompress();
stream.pipe(other);
stream.write('first');
stream.flush();
console.log(String((await once(other, 'data'))[0]));
stream.end('second');
console.log(String((await once(other, 'data'))[0]));

console.log(zlib.crc32('hello').toString(16), zlib.crc32(' world', zlib.crc32('hello')) === zlib.crc32('hello world'), zlib.crc32c('123456789').toString(16));
const web = new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('brotli')).pipeThrough(new DecompressionStream('brotli')));
console.log(Buffer.from(await web.arrayBuffer()).equals(text));
