// What fork.mjs forks.
const what = process.argv[2];
if (what === 'echo') {
  process.on('message', (message) => {
    if (message === 'stop') process.disconnect();
    else process.send({ echo: message });
  });
  process.on('disconnect', () => { process.exitCode = process.connected ? 1 : 5; });
  process.send({ ready: process.argv.slice(3), connected: process.connected, here: typeof process.send, hidden: process.env.NODE_CHANNEL_FD });
} else if (what === 'exit') {
  for (let i = 0; i < 3; i++) process.send(i);
  process.exit(7);
} else if (what === 'quiet') {
  // Nothing listens, so the program ends by itself.
  process.send('only this');
} else if (what === 'big') {
  process.send('x'.repeat(3_000_000), () => process.disconnect());
} else if (what === 'late') {
  setTimeout(() => process.on('message', (message) => { process.send(['late', message]); setTimeout(() => process.disconnect(), 20); }), 50);
} else if (what === 'crash') {
  process.on('message', () => { throw new Error('crashed'); });
} else if (what === 'extra') {
  const fs = require('fs');
  fs.writeSync(3, `got ${fs.readFileSync(4)}`);
}
