// Every way a handler can answer, for tests/test.sh.
import { readFile } from 'node:fs/promises';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
Bao.serve({ port: 8931, fetch: (req) => {
  const { pathname, search } = new URL(req.url), url = pathname + search;
  if (url === '/throw') throw new Error('handler threw');
  if (url === '/async') return (async () => { await null; return new Response('async ok', { status: 201 }); })();
  if (url === '/reject') return Promise.reject(new Error('rejected'));
  if (url === '/never') return new Promise(() => {});
  if (url === '/late-reject') return sleep(5).then(() => { throw new Error('rejected late'); });
  if (url === '/sleep') return sleep(20).then(() => new Response('slept'));
  if (url === '/slow') return sleep(500).then(() => new Response('slow'));
  if (url === '/read') return readFile(import.meta.filename).then((b) => new Response(b.length));
  if (url === '/wrong') return 'a string';
  if (url === '/big') return new Response('é'.repeat(1_000_000));
  if (url === '/html') return new Response('<p>', { headers: { 'content-type': 'text/html' } });
  return new Response(`${req.method} ${url}`);
} });
