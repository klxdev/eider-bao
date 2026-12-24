// v8.serialize: the same bytes as Node's, and what comes back from them.
import * as v8 from 'node:v8';
const cycle = { name: 'me' }; cycle.self = cycle; cycle.list = [cycle, , 3]; const shared = { x: 1 };
const extra = [1, 2]; extra.more = 'yes';
const values = {
  numbers: [0, 1, -1, 127, 128, 2147483647, -2147483648, 2147483648, 1.5, -0, NaN, Infinity], big: [0n, 1n, -1n, 2n ** 64n, -(2n ** 100n)],
  text: ['', 'abc', 'é', '€', 'a€', '😀', 'x'.repeat(200), '€'.repeat(100)], simple: [undefined, null, true, false],
  object: { a: 1, 2: 'two', 'b c': { d: [] }, 4294967295: 1 }, cycle, twice: [shared, shared], sparse: [, 1, , 2], extra,
  boxed: [Object(1), Object('s'), Object(true), Object(5n)], date: new Date(1e12), regexp: /a\/b/giu, map: new Map([[1, { a: 1 }], ['k', new Set([1, 'b'])]]),
  views: [Buffer.from('hi'), new Uint8Array([1, 2]), new Float64Array([1.5]), new Uint16Array([1, 2, 3]).subarray(1), new BigInt64Array([-1n])], buffer: new Uint8Array([1, 2, 3]).buffer,
};
for (const [name, value] of Object.entries(values)) { const bytes = v8.serialize(value); console.log(name, bytes.toString('hex')); if (name !== 'buffer') console.log(v8.deserialize(bytes)); }
console.log(new Uint8Array(v8.deserialize(v8.serialize(values.buffer))), v8.serialize(new DataView(new ArrayBuffer(3))).toString('hex'), v8.deserialize(v8.serialize(new DataView(new Uint8Array([1, 2, 3]).buffer, 1))).getUint8(1));
const error = v8.deserialize(v8.serialize(Object.assign(new TypeError('bad', { cause: 4 }), { extra: 1 }))); console.log(error instanceof TypeError, error.message, error.cause, error.extra);
for (const value of [() => 1, Symbol('s'), { deep: [() => 1] }]) try { v8.serialize(value); } catch (e) { console.log(e.name, e.message); }
for (const bytes of ['ff0f', 'ff0f41ff', 'ff0f5e05', 'ff634900', 'ff0f22056162', 'ff0f6f22016149']) try { console.log(v8.deserialize(Buffer.from(bytes, 'hex'))); } catch (e) { console.log(e.name, e.message); }
const s = new v8.Serializer(); s.writeHeader(); s.writeValue({ v: new Uint16Array([7, 8, 9]).subarray(1) }); s.writeUint32(300); s.writeUint64(1, 2); s.writeDouble(0.5); s.writeRawBytes(Buffer.from('raw'));
const made = s.releaseBuffer(), d = new v8.Deserializer(made); console.log(made.toString('hex')); d.readHeader(); console.log(d.getWireFormatVersion(), d.readValue(), d.readUint32(), d.readUint64(), d.readDouble(), String(d.readRawBytes(3)));
