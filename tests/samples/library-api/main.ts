// A library's API on Express 5: signed cookies, validation, file uploads, compression, live
// updates, and a compressed file to keep the books in.
//   bao main.ts            runs the requests below against it
//   bao main.ts --serve    serves on port 3000
import { mkdtemp, rm, stat } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './app.ts';
import { Library } from './store.ts';

const library = new Library();
library.add({ title: 'The Left Hand of Darkness', author: 'Ursula K. Le Guin', year: 1969 });
library.add({ title: 'Kindred', author: 'Octavia E. Butler', year: 1979 });
const app = createApp(library);

if (process.argv.includes('--serve')) {
  app.listen(3000, () => console.log('http://localhost:3000/books'));
} else {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let cookie = '';
  const ask = async (method: string, path: string, body?: unknown) => {
    const form = body instanceof FormData;
    const response = await fetch(base + path, {
      method, headers: { cookie, ...(body && !form ? { 'content-type': 'application/json' } : {}) }, body: form ? body : body === undefined ? undefined : JSON.stringify(body),
    });
    cookie = response.headers.getSetCookie()[0]?.split(';')[0] ?? cookie;
    const text = await response.text();
    console.log(`${method} ${path} → ${response.status}${text ? ` ${text.length > 160 ? `${text.length} characters` : text}` : ''}`);
    return response;
  };

  // Follow the changes from the start.
  const stop = new AbortController(), events: string[] = [];
  const stream = await fetch(`${base}/events`, { signal: stop.signal });
  const follow = (async () => {
    const decoder = new TextDecoder();
    try { for await (const chunk of stream.body!) events.push(...decoder.decode(chunk).matchAll(/event: (\w+)\ndata: .*?"title":"([^"]+)/g).map(([, type, title]) => `${type} ${title}`)); } catch (error) {
      if (!stop.signal.aborted) throw error;
    }
  })();

  await ask('POST', '/books', { title: 'Too early', author: 'Nobody', year: 2000 });
  await ask('POST', '/sign-in', { name: 'mira' });
  await ask('POST', '/books', { title: 'Solaris', author: 'Stanisław Lem', year: '1961' });
  await ask('POST', '/books', { title: '', author: 'Nobody', year: 12 });
  const form = new FormData();
  form.append('file', new Blob([`title,author,year\n${Array.from({ length: 40 }, (_, i) => `Volume ${i + 1},Encyclopaedia,${1900 + i}`).join('\n')}\n`], { type: 'text/csv' }), 'volumes.csv');
  await ask('POST', '/books/import', form);
  await ask('PUT', '/books/3/loan');
  await ask('PUT', '/books/3/loan');
  await ask('DELETE', '/books/3/loan');
  await ask('GET', '/books/3');
  await ask('GET', '/books?q=dark');
  const all = await ask('GET', '/books?author=Encyclopaedia');
  await ask('GET', '/books/99');
  await ask('GET', '/nowhere');
  console.log('compressed:', all.headers.get('content-encoding'), '· protected:', all.headers.get('x-content-type-options'));
  while (events.length < 43) await new Promise((resolve) => setTimeout(resolve, 5));
  stop.abort();
  await follow;
  console.log('events:', events.filter((event) => !event.includes('Volume')).join(', '), `and ${events.filter((event) => event.includes('Volume')).length} volumes`);

  const directory = await mkdtemp(join(tmpdir(), 'library-'));
  try {
    const file = join(directory, 'books.jsonl.gz');
    await library.save(file);
    const again = await Library.load(file), { size } = await stat(file);
    console.log(`saved in ${size < 1000 ? 'less' : 'more'} than 1000 bytes and read back:`, [...again.search({})].length, 'books, next id', again.add({ title: 'New', author: 'New', year: 2000 }).id);
  } finally { await rm(directory, { recursive: true }); }
  server.close();
}
