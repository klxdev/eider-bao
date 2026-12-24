// structuredClone, message ports, local URLs, compression streams and performance marks.
const show = async (what) => { try { console.log(await what()); } catch (error) { console.log(error.name, error.code); } };
const { port1, port2 } = new MessageChannel(), inner = new MessageChannel(), got = Promise.withResolvers();
port2.onmessage = ({ data, ports }) => { console.log(data, ports.length, Object.isFrozen(ports)); ports[0].onmessage = (event) => got.resolve(event.data); };
const bytes = new Uint8Array([1, 2, 3]);
inner.port2.postMessage('sent before the move');
port1.postMessage({ bytes, when: new Date(0) }, [inner.port1, bytes.buffer]);
console.log(bytes.length, await got.promise);
await show(() => structuredClone(null, { transfer: [inner.port1] }));
await show(() => structuredClone(() => {}));
await show(() => structuredClone(Symbol('s')));
await show(() => structuredClone(new Headers()));
await show(async () => { const copy = structuredClone(new Blob(['text'], { type: 'a/b' })); return [copy.type, await copy.text()]; });
await show(() => { const e = structuredClone(new RangeError('bad', { cause: { deep: 1n } })); return [e.name, e.message, e.cause, e instanceof RangeError]; });
port1.close(); inner.port2.close();
await show(async () => { const r = await fetch('data:text/plain;charset=utf-8;base64,aMOpbGxv'); return [r.status, r.headers.get('content-type'), await r.text()]; });
const url = URL.createObjectURL(new Blob(['from a blob'], { type: 'text/x' }));
await show(async () => (await fetch(url)).text());
URL.revokeObjectURL(url);
await show(() => fetch(url));
for (const format of ['gzip', 'deflate', 'deflate-raw']) {
  const packed = new Blob(['again '.repeat(1000)]).stream().pipeThrough(new CompressionStream(format));
  console.log(format, (await new Response(packed.pipeThrough(new DecompressionStream(format))).text()).length);
}
await show(() => new Response('x').headers.set('a', 'é\n'));
await show(() => Response.error().headers.append('a', 'b'));
await show(() => new Response('', { statusText: '\n' }));
performance.mark('a', { startTime: 5 }); performance.mark('b', { startTime: 12 });
const m = performance.measure('from a to b', 'a', 'b');
console.log(m.name, m.duration, performance.getEntriesByType('mark').length, performance instanceof EventTarget);
const { subtle } = crypto, data = new TextEncoder().encode('a message');
for (const [name, more] of [['AES-CBC', { iv: new Uint8Array(16) }], ['AES-CTR', { counter: new Uint8Array(16).fill(255), length: 4 }], ['AES-GCM', { iv: new Uint8Array(20), tagLength: 96 }]]) {
  const key = await subtle.importKey('raw', new Uint8Array(24).fill(3), name, false, ['encrypt', 'decrypt']), sealed = await subtle.encrypt({ name, ...more }, key, data);
  console.log(name, Buffer.from(sealed).toString('hex'), new TextDecoder().decode(await subtle.decrypt({ name, ...more }, key, sealed)));
}
const pair = await subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['wrapKey', 'unwrapKey']);
const secret = await subtle.generateKey({ name: 'AES-KW', length: 256 }, true, ['wrapKey', 'unwrapKey']);
const wrapped = await subtle.wrapKey('raw', secret, pair.publicKey, 'RSA-OAEP'), opened = await subtle.unwrapKey('raw', wrapped, pair.privateKey, 'RSA-OAEP', 'AES-KW', true, ['wrapKey']);
console.log(wrapped.byteLength, Buffer.from(await subtle.exportKey('raw', opened)).equals(Buffer.from(await subtle.exportKey('raw', secret))));
const p521 = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-521' }, false, ['sign', 'verify']), signed = await subtle.sign({ name: 'ECDSA', hash: 'SHA-512' }, p521.privateKey, data);
console.log(signed.byteLength, await subtle.verify({ name: 'ECDSA', hash: 'SHA-512' }, p521.publicKey, signed, data));
