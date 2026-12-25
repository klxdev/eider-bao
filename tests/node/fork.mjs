// child_process.fork, its messages, and more than three streams. Node prints the same.
// Whether `exit` or `disconnect` comes first is chance: here `exit` is last.
import { fork, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
const file = new URL('./fork/child.cjs', import.meta.url);
const ends = async (child, ...names) => { const list = []; for (const name of ['message', 'disconnect', 'exit', 'error']) child.on(name, (...args) => list.push(name === 'message' ? args[0] : [name, ...args])); await once(child, 'close'); return list.sort((a, b) => (a[0] === 'exit') - (b[0] === 'exit')); };

const echo = fork(file, ['echo', 'a', 'b c']);
console.log((await once(echo, 'message'))[0], echo.connected);
for (const message of [{ a: [1, null, { b: 'é' }] }, 'text', 0, true, null, { date: new Date(0), gone: undefined, map: new Map([[1, 2]]) }]) {
  echo.send(message);
  console.log((await once(echo, 'message'))[0]);
}
for (const bad of [undefined, () => {}, Symbol('s')]) try { echo.send(bad); } catch (error) { console.log(error.name, error.code); }
console.log('sent', await new Promise((resolve) => echo.send('stop', resolve)));
console.log('exit', await once(echo, 'exit'));
console.log('after', echo.connected, echo.send('x', (error) => console.log('closed', error.code)));
echo.on('error', (error) => console.log('error', error.code));
echo.disconnect();
await new Promise((resolve) => setTimeout(resolve, 20));

console.log('exit', await ends(fork(file, ['exit'])));
console.log('quiet', await ends(fork(file, ['quiet'])));
const big = fork(file, ['big']);
console.log('big', (await once(big, 'message'))[0].length);
await once(big, 'close');
const late = fork(file, ['late']);
late.send('early');
console.log(await ends(late));
const rich = fork(file, ['echo'], { serialization: 'advanced' });
await once(rich, 'message');
rich.send({ date: new Date(0), map: new Map([[1, new Set(['x'])]]), bytes: new Uint8Array([1, 2, 3]), big: 5n, none: undefined });
console.log((await once(rich, 'message'))[0]);
rich.send('stop');
await once(rich, 'close');

const crash = fork(file, ['crash'], { silent: true });
let text = '';
crash.stderr.on('data', (chunk) => { text += chunk; });
crash.send(1);
const [code] = await once(crash, 'close');
console.log('crash', code, text.includes('crashed'));
const extra = spawn(process.execPath, [file.pathname, 'extra'], { stdio: ['ignore', 'inherit', 'inherit', 'pipe', 'pipe'] });
extra.stdio[4].end('through 4');
extra.stdio[3].on('data', (data) => console.log(String(data)));
console.log(extra.stdio.map((one) => !!one), await once(extra, 'close'));
for (const options of [{ stdio: 'inherit' }, { stdio: ['ipc', 'ipc', 'ipc'] }]) try { (options.stdio === 'inherit' ? spawnSync : fork)(file.pathname, { stdio: ['ipc', 'ipc', 'ipc'] }); } catch (error) { console.log(error.code); }
try { fork(file, { stdio: ['pipe', 'pipe', 'pipe'] }); } catch (error) { console.log(error.code); }
const missing = fork('nothing.js', { cwd: '/no/such/directory' });
console.log((await once(missing, 'error'))[0].code);
