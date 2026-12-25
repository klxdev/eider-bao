// Constructors in the way of before `class`, on top of Node's classes.
const { inherits } = require('util'), net = require('net'), http = require('http'), https = require('https'), { ChildProcess } = require('child_process'), crypto = require('crypto');
for (const [name, Base, ...args] of [['Socket', net.Socket], ['Server', net.Server], ['http.Server', http.Server], ['http.Agent', http.Agent, { keepAlive: true }], ['https.Agent', https.Agent], ['ChildProcess', ChildProcess], ['Hash', crypto.Hash, 'sha1']]) {
  function Own(...given) { Base.apply(this, given); this.own = true; }
  inherits(Own, Base);
  const it = new Own(...args), plain = name === 'ChildProcess' ? it : Base(...args);
  console.log(name, it instanceof Own, it instanceof Base, it.own, plain instanceof Base, plain.own);
}
// One that works, and not only is there.
function Answers() { http.Server.call(this, (request, answer) => answer.end(`hello from ${this.title}`)); this.title = 'an old class'; }
inherits(Answers, http.Server);
const server = new Answers();
server.listen(0, () => http.get({ port: server.address().port }, (answer) => { answer.setEncoding('utf8').on('data', (text) => console.log(text)).on('end', () => server.close()); }));
// Endless calls end, also those in the last place.
const again = function () { 'use strict'; return again(); };
try { again(); } catch (error) { console.log(error.name); }
console.log(Object.keys(globalThis).includes('fetch'), typeof navigator.userAgent);
