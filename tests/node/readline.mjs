// node:readline as with a terminal: the keys that are typed, and everything that is sent to the screen.
import { PassThrough } from 'node:stream';
import readline from 'node:readline';
import * as promises from 'node:readline/promises';
import { on } from 'node:events';
process.env.TERM = 'xterm';
const terminal = (options = {}) => {
  const input = new PassThrough(), output = new PassThrough(), sent = [];
  output.columns = options.columns ?? 30;
  output.on('data', (text) => sent.push(String(text)));
  return { input, output, show: (what) => console.log(what, JSON.stringify(sent.splice(0).join(''))), options: { input, output, terminal: true, ...options } };
};
const KEYS = { up: '\x1b[A', down: '\x1b[B', right: '\x1b[C', left: '\x1b[D', home: '\x1b[H', end: '\x1b[F', wordLeft: '\x1b[1;5D', altY: '\x1by' };
{
  const { input, show, options } = terminal({ history: ['three four', 'one'], removeHistoryDuplicates: true, completer: (line) => [['.help', '.hello', '.exit'].filter((one) => one.startsWith(line)), line] });
  const rl = readline.createInterface(options);
  rl.on('line', (line) => console.log('line', JSON.stringify(line)));
  rl.on('history', (lines) => console.log('history', lines));
  rl.prompt();
  const type = (what, ...keys) => { for (const key of keys) input.write(KEYS[key] ?? key); show(what); console.log(JSON.stringify(rl.line), rl.cursor, rl.getCursorPos()); };
  type('words', 'ab cd', 'left', 'X', 'home', 'end', 'wordLeft');
  type('cut and yank', '\x0b', '\x15', '\x19', 'altY');
  type('undo and redo', '\x1f', '\x1f', '\x1e');
  type('enter', '\r');
  type('history', 'th', 'up', 'up', 'down');
  type('delete', '\x17', '\x7f', '\x08');
  type('again', '\r', '\r');
  type('complete', '.h', '\t');
  type('all of them', '\t', '\t');
  type('wide', '\x15', '古池 😀 a very long line that wraps');
  type('several lines at once', '\x15', 'a\nb\nc');
  rl.on('close', () => console.log('closed'));
  type('end', '\x15', '\x04');
}
{
  const { input, show, options } = terminal();
  const rl = promises.createInterface(options);
  const asked = rl.question('Name? ');
  input.write('Bo\r');
  console.log(await asked);
  const stop = new AbortController(), other = rl.question('And? ', { signal: stop.signal });
  stop.abort();
  console.log(await other.catch(({ name, code }) => [name, code]));
  const last = rl.question('Sure? ');
  input.write('\x03');
  console.log(await last.catch(({ message }) => message), rl.closed);
  show('all');
}
{
  const input = new PassThrough(), keys = [];
  readline.emitKeypressEvents(input);
  input.on('keypress', (text, key) => keys.push([text, key.name, `${key.ctrl ? 'c' : ''}${key.meta ? 'm' : ''}${key.shift ? 's' : ''}`]));
  input.write('aA.\x01\x1bb\x1b[1;2A\x1bOP\x1b[24;5~\x1b[Z\x1b[3^é\x1b[200~');
  console.log(JSON.stringify(keys));
}
{
  const input = new PassThrough(), rl = readline.createInterface({ input });
  input.end('one\r\ntwo\rthree\u2028four');
  const lines = [];
  for await (const line of rl) lines.push(line);
  console.log(lines);
  const it = on(input, 'x', { highWaterMark: 2 });
  for (let i = 0; i < 4; i++) input.emit('x', i);
  console.log(input.isPaused(), (await it.next()).value);
}
readline.cursorTo(process.stdout, 0, () => console.log('sent'));
try { readline.cursorTo(process.stdout, 'x', 1); } catch ({ code }) { console.log(code); }
