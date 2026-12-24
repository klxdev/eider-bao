// Names that every object has are not signals, flags, styles or algorithms.
import fs from 'node:fs'; import crypto from 'node:crypto'; import { styleText } from 'node:util';
const tries = {
  on: (n) => { process.on(n, (x) => console.log('told', x)); process.emit(n, 1); process.removeAllListeners(n); }, kill: (n) => process.kill(process.pid, n), flags: (n) => fs.openSync('/etc/hostname', n),
  encoding: (n) => Buffer.from('a', n), hash: (n) => crypto.createHash(n), curve: (n) => crypto.createECDH(n), style: (n) => styleText(n, 'x'), subtle: (n) => crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: n }, true, ['sign']),
};
for (const [what, run] of Object.entries(tries)) for (const n of ['__proto__', 'constructor', 'toString']) try { await run(n); console.log(what, n, 'taken'); } catch (e) { console.log(what, n, e.constructor.name); }
