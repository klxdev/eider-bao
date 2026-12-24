// node:stream, events and string_decoder: the order of events, back pressure, errors.
import { Readable, Writable, Transform, PassThrough, Duplex, pipeline, finished } from 'node:stream';
import * as promises from 'node:stream/promises';
import EventEmitter, { once, on } from 'node:events';
import { StringDecoder } from 'node:string_decoder';
const log = [];
const watch = (name, stream, events = ['data', 'end', 'finish', 'close', 'error']) => { for (const e of events) stream.on(e, (v) => log.push(`${name}:${e}${v === undefined ? '' : `=${v instanceof Error ? v.message : v}`}`)); return stream; };
const show = (title) => { console.log(title, log.splice(0).join(' ')); };

const a = watch('r', Readable.from(['a', 'b', 'c']));
await once(a, 'close'); show('from');

const chunks = [];
const slow = new Writable({ highWaterMark: 3, write(chunk, encoding, done) { chunks.push(`${chunk}/${encoding}`); setTimeout(done, 1); } });
watch('w', slow, ['drain', 'finish', 'close']);
log.push(slow.write('ab'), slow.write('cd'), slow.writableLength, slow.writableNeedDrain);
await once(slow, 'drain');
slow.end('ef'); await once(slow, 'close');
show('writable'); console.log(chunks.join(' '), slow.writableFinished, slow.destroyed);

const upper = new Transform({ transform(c, e, done) { done(null, String(c).toUpperCase()); }, flush(done) { this.push('!'); done(); } });
const sink = []; 
await promises.pipeline(Readable.from(['x', 'y']), upper, async function* (source) { for await (const c of source) yield `<${c}>`; }, new Writable({ objectMode: true, write(c, e, done) { sink.push(String(c)); done(); } }));
console.log('pipeline', sink.join(''));

await new Promise((resolve) => pipeline(new Readable({ read() { this.destroy(new Error('broken')); } }), new PassThrough(), (error) => { console.log('pipeline error', error.message); resolve(); }));
await promises.pipeline(Readable.from([1, 2]), new Transform({ objectMode: true, transform(c, e, done) { done(c === 2 ? new Error('two') : null, c); } }), new PassThrough({ objectMode: true })).catch((error) => console.log('rejected', error.message));

const p = new PassThrough(); p.write('hello '); p.write('world'); p.end();
await once(p, 'readable');
console.log('read', String(p.read(3)), String(p.read()), p.read());

const lines = new Readable({ encoding: 'utf8', read() {} });
lines.push(Buffer.from([0xe2, 0x82])); lines.push(Buffer.from([0xac, 0x21])); lines.push(null);
let text = ''; for await (const c of lines) text += c; console.log('decoded', text);

const early = Readable.from([1, 2, 3]); for await (const n of early) { console.log('first', n); break; } console.log('destroyed', early.destroyed);
const d = watch('d', new Duplex({ read() { this.push('in'); this.push(null); }, write(c, e, done) { log.push(`got=${c}`); done(); } })); d.end('out'); await once(d, 'close'); show('duplex');
const bad = watch('b', new Writable({ write(c, e, done) { done(new Error('full')); } }), ['error', 'close', 'finish']); bad.write('x', (error) => log.push(`callback=${error.message}`)); await new Promise((r) => bad.on('close', r)); show('write error');
const after = watch('w', new Writable({ write(c, e, done) { done(); } }), ['error']); after.end(); after.write('late'); await new Promise((r) => setTimeout(r, 5)); show('after end');
finished(Readable.from([]).resume(), (error) => console.log('finished', error)); await new Promise((r) => setTimeout(r, 5));
const piped = new PassThrough(); const got = []; piped.on('data', (c) => got.push(String(c))); Readable.from(['1', '2', '3']).pipe(piped); await once(piped, 'end'); console.log('pipe', got.join());
console.log((await Readable.from([1, 2, 3, 4]).filter((n) => n % 2).map((n) => n * 10).toArray()).join());

const e = new EventEmitter(); const order = [];
e.on('x', () => order.push(1)); e.prependListener('x', () => order.push(0)); e.once('x', () => order.push(2)); e.emit('x'); e.emit('x'); console.log(order.join(), e.listenerCount('x'), e.eventNames(), e.emit('nothing'));
try { e.emit('error', new Error('unheard')); } catch (error) { console.log(error.message); }
setTimeout(() => { e.emit('n', 1); e.emit('n', 2); }, 1); for await (const [n] of on(e, 'n')) { console.log('on', n); if (n === 2) break; }
function Old() { EventEmitter.call(this); } Object.setPrototypeOf(Old.prototype, EventEmitter.prototype); const old = new Old(); old.on('y', function (v) { console.log('old', v, this === old); }); old.emit('y', 5);
const decoder = new StringDecoder('base64'); console.log(decoder.write(Buffer.from('ab')) + decoder.write(Buffer.from('cde')) + decoder.end(), new StringDecoder('utf16le').write(Buffer.from([0x61, 0, 0x62])) === 'a');

// Pipelines that end in a generator, which nothing reads.
const seenLast = [];
await promises.pipeline(Readable.from(['a', 'b']), async function* (source) { for await (const x of source) seenLast.push(x); });
console.log('generator last', seenLast);
const doubled = pipeline(Readable.from([1, 2]), async function* (source) { for await (const x of source) yield x * 2; }, (error) => console.log('done', error?.message));
for await (const x of doubled) console.log('yielded', x);
try { await promises.pipeline(Readable.from(['a']), async function* (source) { for await (const x of source) throw new Error('in the generator'); }); } catch (error) { console.log(error.message); }
try { await promises.pipeline(Readable.from((async function* () { yield 1; throw new Error('at the source'); })()), async function* (source) { for await (const x of source) yield x; }); } catch (error) { console.log(error.message); }
