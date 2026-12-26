// Sends requests as bytes and prints what comes back. With one CPU the event loop serves plain requests itself
// (host/direct.cpp), else eider-http does: both have to print the same.
import net from 'node:net';
const port = Number(process.argv[2]);
const sleep = ms => new Promise(done => setTimeout(done, ms));
const get = (path, more = '', method = 'GET') => `${method} ${path} HTTP/1.1\r\nHost: a.test\r\n${more}\r\n`;
const last = 'Connection: close\r\n';

// Sends the parts one after the other, and reads until the server ends or nothing comes for `quiet` ms.
function talk(parts, { quiet = 0, end = false, slow = false, gap = 15 } = {}) {
  return new Promise(done => {
    const socket = net.connect({ port, host: '127.0.0.1', allowHalfOpen: true });
    const got = [];
    let timer;
    const finish = how => { clearTimeout(timer); socket.destroy(); done({ how, text: Buffer.concat(got).toString('latin1') }); };
    const wait = () => { if (quiet) { clearTimeout(timer); timer = setTimeout(finish, quiet, 'open'); } };
    socket.on('data', data => { got.push(data); wait(); });
    socket.on('end', () => finish('ended'));
    socket.on('error', e => finish(e.code));
    socket.on('connect', async () => {
      if (slow) { socket.pause(); setTimeout(() => socket.resume(), 300); }
      for (const [i, part] of [parts].flat().entries()) { if (i) await sleep(gap); socket.write(part, 'latin1'); }
      if (end) socket.end();
      wait();
    });
  });
}
const plain = text => text.replace(/Date: (?!Thu, 01 Jan 1970)[^\r]*/g, 'Date: now').replace(/last-modified: [^\r]*/g, 'last-modified: then');
const show = (name, { how, text }) => {
  text = plain(text);
  if (text.length > 1500) text = `${text.slice(0, text.indexOf('\r\n\r\n'))} + ${text.length} ${[...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7)}`;
  console.log(`== ${name}: ${how}\n${JSON.stringify(text).replaceAll('\\r\\n', '\n')}`);
};
const close = get('/end', last);
const cases = {
  'one': get('/a') + close,
  'one, and it stays open': [get('/a'), { quiet: 150 }],
  'one after the other': [[get('/a'), get('/b'), get('/later'), close]],
  'several at once': get('/a') + get('/later') + get('/b') + get('/throw') + close,
  'in pieces': [['GET /pie', 'ces HTTP/1.1\r\nHo', 'st: a.test\r', '\n\r', '\n', close]],
  'one and a half': [[get('/a') + 'GET /b HT', 'TP/1.1\r\nHost: x\r\n\r\n' + close]],
  'headers': get('/see?q=1&r=%20', 'X-One:  two words \t\r\nX-one: again\r\nAccept: */*\r\nCookie: a=1\r\ncookie: b=2\r\nEmpty:\r\n') + close,
  'Host is not first': `GET /see HTTP/1.1\r\nX-A: 1\r\nhost: b.test:80\r\n\r\n` + close,
  'keep-alive by name': get('/a', 'Connection: Keep-Alive\r\n') + close,
  'two connection words': get('/a', 'Connection: keep-alive, x\r\n') + close,
  'POST': get('/see', 'Content-Length: 5\r\n', 'POST') + 'hello' + close,
  'POST in two parts': [[get('/see', 'Content-Length: 5\r\n', 'POST') + 'he', 'llo' + close]],
  'POST with nothing': get('/see', 'Content-Length: 0\r\n', 'POST') + close,
  'GET with a body': get('/see', 'Content-Length: 3\r\n') + 'abc' + close,
  'chunked': get('/see', 'Transfer-Encoding: chunked\r\n', 'POST') + '3\r\nabc\r\n2\r\nde\r\n0\r\n\r\n' + close,
  'a large body': get('/see', 'Content-Length: 90000\r\n', 'POST') + 'x'.repeat(90000) + close,
  'too large a body': get('/see', 'Content-Length: 100001\r\n', 'POST'),
  'DELETE': get('/see', '', 'DELETE') + close,
  'another method': get('/see', '', 'PURGE') + close,
  'HEAD': get('/a', '', 'HEAD') + get('/file', '', 'HEAD') + close,
  'OPTIONS *': `OPTIONS * HTTP/1.1\r\nHost: a\r\n\r\n` + close,
  'a whole URL': `GET http://c.test/see HTTP/1.1\r\nHost: a\r\n\r\n` + close,
  'HTTP/1.0': `GET /a HTTP/1.0\r\nHost: a\r\n\r\n`,
  'headers of an answer': get('/headers') + close,
  'a wrong length in an answer': get('/length') + close,
  'bytes': get('/bytes') + close,
  'a file': get('/file') + get('/a') + close,
  'a stream': get('/stream') + get('/a') + close,
  'a large answer': get('/large') + close,
  'a slow reader': [get('/large') + get('/a') + close, { slow: true }],
  'a half-closed client': [get('/later'), { end: true }],
  'an answer it leaves early for': [get('/leave?gone'), { quiet: 30 }],
  'idle': [get('/a')],
  'idle from the start': [''],
};
for (const status of [200, 201, 202, 203, 204, 205, 206, 299, 301, 304, 400, 404, 405, 406, 408, 409, 410, 411, 412, 413, 414, 415, 417, 418, 422, 429, 431, 500, 501, 502, 503, 504, 505, 599]) cases[`status ${status}`] = get('/status?' + status) + close;
const bad = {
  'no Host': 'GET / HTTP/1.1\r\n\r\n', 'two Hosts': get('/', 'Host: b\r\n'), 'an empty Host': 'GET / HTTP/1.1\r\nHost:\r\n\r\n' + close,
  'a strange Host': 'GET / HTTP/1.1\r\nHost: a b/c\r\n\r\n' + close, 'a space before the colon': get('/', 'X : 1\r\n'), 'a folded header': get('/', 'X: 1\r\n 2\r\n'),
  'no colon': get('/', 'nonsense\r\n'), 'no name': get('/', ': x\r\n'), 'a zero in a value': get('/', 'X: a\0b\r\n'), 'a high byte in a value': get('/see', 'X: \xe9\r\n') + close,
  'bare line feeds': 'GET / HTTP/1.1\nHost: a\n\n', 'a bare carriage return': get('/', 'X: a\rb\r\n'), 'two lengths': get('/', 'Content-Length: 1\r\nContent-Length: 1\r\n', 'POST') + 'a' + close,
  'a length with a sign': get('/', 'Content-Length: +1\r\n', 'POST') + 'a', 'a list of lengths': get('/', 'Content-Length: 1, 1\r\n', 'POST') + 'a', 'length and chunked': get('/', 'Content-Length: 1\r\nTransfer-Encoding: chunked\r\n', 'POST') + '0\r\n\r\n',
  'a length with zeros': get('/see', 'Content-Length: 0003\r\n', 'POST') + 'abc' + close, 'two spaces': 'GET  / HTTP/1.1\r\nHost: a\r\n\r\n', 'a space in the path': 'GET /a b HTTP/1.1\r\nHost: a\r\n\r\n', 'a high byte in the path': 'GET /\xe9 HTTP/1.1\r\nHost: a\r\n\r\n' + close,
  'a fragment': get('/a#b') + close, 'odd characters in the path': get('/see"<>\\^`{|}?"\'[]') + close, 'dots in the path': get('/a/../see//x/./y') + close, 'a wrong escape': get('/%zz%') + close, 'a small method': get('/see', '', 'get') + close, 'a method with a slash': get('/', '', 'G/T'),
  'another version': 'GET / HTTP/1.2\r\nHost: a\r\n\r\n', 'HTTP/2': 'PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n', 'an empty line first': '\r\n' + get('/a') + close, 'an empty line between': get('/a') + '\r\n' + close,
  'a long line': get('/' + 'a'.repeat(9000)), 'a long header': get('/', `X: ${'a'.repeat(9000)}\r\n`), 'many headers': get('/', 'X: 1\r\n'.repeat(120)), 'a hundred headers': get('/a', 'X: 1\r\n'.repeat(99)) + close, 'one more': get('/a', 'X: 1\r\n'.repeat(100)) + close,
  'a line just short enough': get('/' + 'a'.repeat(8192 - 14)) + close, 'and one more': get('/' + 'a'.repeat(8192 - 13)) + close,
  'an upgrade nobody asked for': get('/a', 'Upgrade: h2c\r\nConnection: upgrade\r\n') + close, 'only an upgrade': get('/a', 'Upgrade: x\r\n') + close, 'TLS': '\x16\x03\x01\x00\x05hello', 'CONNECT': 'CONNECT a:1 HTTP/1.1\r\nHost: a:1\r\n\r\n',
  'a header the server uses itself': get('/see', 'tls_client_cert: 1099511627777\r\ntls: 1\r\n') + close,
};
for (const [name, text] of Object.entries(bad)) cases[name] = [text, { quiet: 250 }];
// Alone, as whether it is asked for the body depends on whether that has come.
show('expect', await talk([get('/see', 'Content-Length: 2\r\nExpect: 100-continue\r\n', 'PUT'), 'ab' + close], { gap: 300 }));
// All at the same time, printed in order.
const results = await Promise.all(Object.entries(cases).map(async ([name, one]) => [name, await talk(...(typeof one === 'string' ? [one] : one))]));
for (const [name, result] of results) show(name, result);
await sleep(500);
show('who left', await talk(get('/left', last)));

const socket = new WebSocket(`ws://127.0.0.1:${port}/socket`);
console.log(await new Promise(done => { socket.onopen = () => socket.send('text'); socket.onmessage = e => done(e.data); socket.onerror = () => done('error'); }));
socket.close();
let wrong = 0;
await Promise.all(Array.from({ length: 40 }, async (_, i) => {
  for (let j = 0; j < 25; j++) {
    const path = ['/x', '/later', '/stream'][(i + j) % 7] ?? `/n${i}-${j}`;
    const text = await (await fetch(`http://127.0.0.1:${port}${path}`)).text();
    if (text !== ({ '/later': 'later', '/stream': 'one two three' }[path] ?? `hello ${path}`)) wrong++;
  }
}));
console.log('many at once, wrong:', wrong);
// Stopped: the request at hand is answered, and idle connections end.
const [idle, ending] = [talk(get('/a')), talk(get('/stop'))];
show('stopped, idle', await idle);
const { how, text } = await ending;
show('stopped, at work', { how, text: text.replace(last, '') }); // eider-http does not say this here
console.log((await talk(get('/a'))).how);
