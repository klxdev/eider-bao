// Every way a handler can answer, for tests/test.sh.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
Bao.serve({ port: 8931, fetch: (req) => {
  if (req.url === '/throw') throw new Error('handler threw');
  if (req.url === '/async') return (async () => { await null; return new Response('async ok', { status: 201 }); })();
  if (req.url === '/reject') return Promise.reject(new Error('rejected'));
  if (req.url === '/never') return new Promise(() => {});
  if (req.url === '/late-reject') return sleep(5).then(() => { throw new Error('rejected late'); });
  if (req.url === '/sleep') return sleep(20).then(() => new Response('slept'));
  if (req.url === '/slow') return sleep(500).then(() => new Response('slow'));
  if (req.url === '/read') return __bao_read(import.meta.filename).then((b) => new Response(b.length));
  if (req.url === '/wrong') return 'a string';
  if (req.url === '/big') return new Response('é'.repeat(1_000_000));
  if (req.url === '/html') return new Response('<p>', { headers: { 'content-type': 'text/html' } });
  return new Response(`${req.method} ${req.url}`);
} });
