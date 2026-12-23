// Every way a handler can answer, for tests/test.sh.
Bao.serve({ port: 8931, fetch: (req) => {
  if (req.url === '/throw') throw new Error('handler threw');
  if (req.url === '/async') return (async () => { await null; return new Response('async ok', { status: 201 }); })();
  if (req.url === '/reject') return Promise.reject(new Error('rejected'));
  if (req.url === '/never') return new Promise(() => {});
  if (req.url === '/wrong') return 'a string';
  if (req.url === '/big') return new Response('é'.repeat(1_000_000));
  if (req.url === '/html') return new Response('<p>', { headers: { 'content-type': 'text/html' } });
  return new Response(`${req.method} ${req.url}`);
} });
