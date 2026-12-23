/** A small website with some broken parts, for the checker to visit. */
export function startSite() {
  const page = (...links: string[]) =>
    new Response(links.map((l) => `<a href="${l}">${l}</a>`).join('\n'), { headers: { 'content-type': 'text/html' } });
  let flaky = 0;
  return Bao.serve({
    port: 0,
    async fetch(req: Request): Promise<Response> {
      const { pathname, searchParams } = new URL(req.url);
      switch (pathname) {
        case '/': return page('/products', '/about', '/old', '/hangs', '#top', 'mailto:hello@example.com');
        case '/products': return page(...Array.from({ length: 30 }, (_, i) => `/item?id=${i + 1}`), '/');
        case '/item':
          await new Promise((resolve) => setTimeout(resolve, 20));
          return searchParams.get('id') === '13' ? new Response('gone', { status: 410 }) : page('../products');
        case '/about': return ++flaky < 3 ? new Response('busy', { status: 503 }) : page('/missing');
        case '/old': return new Response(null, { status: 302, headers: { location: '/' } });
        case '/hangs': return new Promise<never>(() => {});
        default: return new Response('not found', { status: 404 });
      }
    },
  });
}
