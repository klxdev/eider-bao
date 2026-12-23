Bun.serve({ port: 8080, fetch: (req) => new Response('hello ' + new URL(req.url).pathname) });
