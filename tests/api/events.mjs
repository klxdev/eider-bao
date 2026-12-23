const t = new EventTarget(), log = [];
const f = (e) => log.push(`f ${e.type} ${e.target === t}`);
t.addEventListener('a', f); t.addEventListener('a', f); t.addEventListener('a', { handleEvent(e) { log.push(`object ${e instanceof CustomEvent ? e.detail : ''}`); e.preventDefault(); } }, { once: true });
console.log(t.dispatchEvent(new CustomEvent('a', { cancelable: true, detail: 7 })), t.dispatchEvent(new Event('a', { cancelable: true })), log.splice(0));
t.removeEventListener('a', f); t.dispatchEvent(new Event('a')); console.log(log);
t.addEventListener('b', (e) => { log.push(1); e.stopImmediatePropagation(); }); t.addEventListener('b', () => log.push(2)); t.dispatchEvent(new Event('b')); console.log(log.splice(0));
const c = new AbortController(); c.signal.onabort = () => log.push('on'); c.signal.addEventListener('abort', () => log.push('listener')); t.addEventListener('c', () => log.push('gone'), { signal: c.signal });
c.abort(); c.abort('again'); t.dispatchEvent(new Event('c')); console.log(log.splice(0), c.signal.aborted, c.signal.reason.name, c.signal.reason instanceof DOMException, c.signal.reason instanceof Error, c.signal.reason.code);
try { c.signal.throwIfAborted(); } catch (e) { console.log(e.name, String(e)); }
console.log(AbortSignal.abort('why').reason, AbortSignal.any([AbortSignal.abort(1), new AbortController().signal]).reason);
const d = new AbortController(), any = AbortSignal.any([d.signal]); d.abort(new Error('x')); console.log(any.aborted, any.reason.message);
const s = AbortSignal.timeout(5); await new Promise((r) => { s.addEventListener('abort', r); setTimeout(() => {}, 100); }); console.log(s.reason.name, s.reason.code);
try { new AbortSignal(); } catch (e) { console.log(e.name); }
const x = new DOMException('m', 'DataCloneError'); console.log(x.name, x.message, x.code, new DOMException().name, Object.prototype.toString.call(x));
await fetch('http://127.0.0.1:1/', { signal: AbortSignal.abort() }).catch((e) => console.log(e.name)); await fetch('foo:bar').catch((e) => console.log(e.name, e.message)); await fetch('nope').catch((e) => console.log(e.name));
