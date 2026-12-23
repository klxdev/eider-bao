Bao.serve({ port: 8080, fetch: (req) => new Response('hello ' + req.url) });
