// The server: the API, the page, and the browser's modules, compiled as they are asked for.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { renderToString } from '@solidjs/web';
import { ApiError } from '../api.ts';
import { Todos, type Filter } from '../todos.tsx';
import type { Store } from './store.ts';

const root = join(import.meta.dirname, '..');
const sources = new Set(['/client.tsx', '/todos.tsx', '/api.ts']);
/** Where the browser finds packages: their own ES modules, with no bundler between. */
export const imports = {
  '#jsx/jsx-runtime': '/npm/@solidjs/h/jsx-runtime/dist/jsx.js',
  '@solidjs/h': '/npm/@solidjs/h/dist/h.js',
  '@solidjs/signals': '/npm/@solidjs/signals/dist/prod/index.js',
  '@solidjs/web': '/npm/@solidjs/web/dist/web.js',
  'solid-js': '/npm/solid-js/dist/solid.js',
  'solid-js/internal': '/npm/solid-js/dist/internal.js',
};
const compiler = new Bao.Transpiler({ loader: 'tsx', jsxImportSource: '#jsx' });

const style = `
  body { font: 1rem/1.5 system-ui, sans-serif; max-width: 32rem; margin: 3rem auto; padding: 0 1rem; color: #1d2733; background: #f7f5f0 }
  form, li, footer { display: flex; gap: .75rem; align-items: center } form input, li span { flex: 1 }
  input, button { font: inherit; padding: .35rem .6rem } ul { list-style: none; padding: 0 } li { padding: .4rem 0; border-bottom: 1px solid #ddd6c8 }
  .done span { text-decoration: line-through; opacity: .55 } nav { display: flex; gap: .75rem; margin-left: auto }
  a { color: #35618e } a[aria-current] { font-weight: 600; text-decoration: none } [role=alert] { color: #a3341f }`;

const script = (data: unknown) => JSON.stringify(data).replaceAll('<', '\\u003c');

async function page(store: Store, filter: Filter): Promise<Response> {
  const todos = await store.list();
  const app = renderToString(() => <Todos todos={todos} filter={filter} api={store} />, { noScripts: true });
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Todos</title><style>${style}</style>
<script type="importmap">${script({ imports })}</script></head>
<body><div id="app">${app}</div>
<script type="application/json" id="data">${script({ todos, filter })}</script>
<script type="module" src="/client.tsx"></script></body></html>
`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}

async function module(path: string): Promise<Response> {
  const headers = { 'content-type': 'text/javascript; charset=utf-8' };
  if (sources.has(path)) return new Response(compiler.transformSync(await readFile(join(root, path), 'utf8')), { headers });
  // The URL has no `..` left in it, and only JavaScript is given out.
  if (!/^\/npm\/(?:solid-js|@solidjs\/\w+)\/[\w./-]+\.js$/.test(path)) return new Response('not found', { status: 404 });
  return new Response(await readFile(join(root, 'node_modules', path.slice('/npm/'.length)), 'utf8'), { headers });
}

async function api(store: Store, request: Request, id: number | undefined): Promise<Response> {
  const body = async () => {
    try { return await request.json(); } catch { throw new ApiError(400, 'the body is not JSON'); }
  };
  switch (`${request.method} ${id === undefined ? 'all' : 'one'}`) {
    case 'GET all': return Response.json(await store.list());
    case 'POST all': return Response.json(await store.add((await body()).title), { status: 201 });
    case 'PATCH one': return Response.json(await store.change(id!, await body()));
    case 'DELETE one': await store.remove(id!); return new Response(null, { status: 204 });
    default: throw new ApiError(405, `${request.method} is not possible here`);
  }
}

export const createApp = (store: Store) => async (request: Request): Promise<Response> => {
  const { pathname, searchParams } = new URL(request.url);
  try {
    const match = /^\/api\/todos(?:\/(\d+))?$/.exec(pathname);
    if (match) return await api(store, request, match[1] === undefined ? undefined : Number(match[1]));
    if (pathname === '/') {
      const show = searchParams.get('show');
      return await page(store, show === 'open' || show === 'done' ? show : 'all');
    }
    return await module(pathname);
  } catch (error) {
    if (error instanceof ApiError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
};
