// node:util, assert, os, querystring, url and module.
import util from 'node:util';
import assert from 'node:assert';
import querystring from 'node:querystring';
import url from 'node:url';
import os from 'node:os';
import { createRequire, isBuiltin } from 'node:module';
console.log(util.format('%s %d %i %j %O %%', 'a', 1.5, 2.7, { a: 1 }, [1]), util.inspect({ a: { b: { c: { d: 1 } } } }), util.inspect('x'));
console.log(util.isDeepStrictEqual({ a: [1, new Map([[1, { b: 2 }]])] }, { a: [1, new Map([[1, { b: 2 }]])] }), util.isDeepStrictEqual([1], ['1']), util.isDeepStrictEqual(new Set([{ a: 1 }]), new Set([{ a: 1 }])));
console.log(await util.promisify((a, cb) => cb(null, a + 1))(1), await util.promisify(setTimeout)(1, 'late'), util.stripVTControlCharacters('\x1b[31mred\x1b[0m'), JSON.stringify(util.styleText(['bold', 'red'], 'x', { validateStream: false })));
util.callbackify(async (x) => x * 2)(4, (error, value) => console.log('callback', error, value)); await new Promise((r) => setTimeout(r, 2));
function A() {} function B() {} util.inherits(A, B); console.log(new A() instanceof B, A.super_ === B, util.types.isRegExp(/x/), util.types.isUint8Array(Buffer.alloc(1)), util.types.isPromise(Promise.resolve()));
for (const run of [() => assert(0), () => assert.strictEqual(1, 2, 'numbers'), () => assert.deepStrictEqual({ a: 1 }, { a: 1 }), () => assert.throws(() => { throw new TypeError('bad'); }, /bad/), () => assert.throws(() => {}), () => assert.throws(() => { throw new Error('x'); }, { message: 'y' }),
  () => assert.equal('1', 1), () => assert.strict.equal('1', 1), () => assert.match('abc', /b/), () => assert.notDeepEqual([1], [1])]) {
  try { run(); console.log('holds'); } catch (error) { console.log(error.name, error.code, error.operator, error.generatedMessage === false ? error.message.split('\n')[0] : ''); }
}
await assert.rejects(Promise.reject(new RangeError('no')), RangeError); await assert.rejects(Promise.resolve(1)).catch((error) => console.log(error.message));
console.log(querystring.stringify({ a: 1, b: ['x', 'y z'], c: 'é' }), JSON.stringify(querystring.parse('a=1&b=x&b=y+z&c=%C3%A9&d')));
for (const text of ['http://user:pa%20ss@Example.com:8080/p/a?q=1&r=2#h', '/just/path?x=y', 'mailto:a@b.c', '//host/path', 'https://example.com', 'a b?c d#e f', 'http://x.y/?a[]=1']) { const { protocol, auth, host, port, hostname, hash, search, query, pathname, path, href, slashes } = url.parse(text); console.log(JSON.stringify([protocol, slashes, auth, host, port, hostname, hash, search, query, pathname, path, href])); }
console.log(url.format({ protocol: 'https', hostname: 'a.b', pathname: 'x', query: { q: 1 } }), url.resolve('/one/two/three', 'four'), url.resolve('http://a.com/b/c', '../d'), url.domainToASCII('español.com'));
const require = createRequire(import.meta.url); console.log(require('node:path') === (await import('node:path')).default, isBuiltin('node:fs'), isBuiltin('left-pad'), require.resolve('fs'));
console.log(os.EOL === '\n', os.platform(), os.cpus().length > 0, os.totalmem() > os.freemem(), typeof os.hostname(), os.tmpdir(), os.constants.signals.SIGINT);
console.log(Buffer('ab').toString('hex'), Buffer(3).length, new Buffer([1, 2]).length, Buffer.from('abc').slice(1).constructor === Buffer, Object.keys(Buffer).includes('isBuffer'), Buffer.allocUnsafeSlow(2).length);
const b = Buffer.alloc(16); b.writeInt32LE(-5, 0); b.writeDoubleBE(1.5, 4); b.writeUIntBE(0x123456, 12, 3); console.log(b, b.readInt32LE(0), b.readDoubleBE(4), b.readUIntBE(12, 3), b.readUint8(12)); try { b.readUInt32LE(14); } catch (e) { console.log(e.code); }
const { AsyncLocalStorage, AsyncResource } = await import('node:async_hooks'); const store = new AsyncLocalStorage(), seen = [];
const note = (from) => seen.push(`${from}=${store.getStore()}`); await new Promise((resolve) => {
  store.run('a', () => { note('run'); setTimeout(() => { note('timer'); setImmediate(() => { note('immediate'); resolve(); }); }, 2); queueMicrotask(() => note('microtask')); process.nextTick(() => note('tick')); store.run('b', () => note('nested')); store.exit(() => note('exit')); note('back'); });
  note('outside'); store.run('c', () => { const bound = AsyncLocalStorage.bind(() => note('bound')), r = new AsyncResource('x'); store.run('d', () => { bound(); r.runInAsyncScope(() => note('resource')); }); });
}); console.log(seen.sort().join(' '), store.getStore());
