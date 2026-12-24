// The API, the page, and the client: bundled once when the server starts, and sent compressed.
import { NewExpense, type Expense } from './schema';

const page = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Expenses</title><link rel="stylesheet" href="/style.css"></head>
<body><div id="app"></div><script type="module" src="/client.js"></script></body></html>`;

const style = `body { font: 16px/1.5 system-ui; max-width: 44rem; margin: 3rem auto; padding: 0 1rem; color: #1c2430; }
form { display: flex; gap: .5rem; margin: 1rem 0; } input, select, button { font: inherit; padding: .4rem .6rem; border: 1px solid #b8c0cc; border-radius: 6px; }
input[name=title] { flex: 1; } button { background: #1f5eff; color: white; border: 0; cursor: pointer; }
table { width: 100%; border-collapse: collapse; } td, th { text-align: left; padding: .4rem; border-bottom: 1px solid #e3e7ec; } td.sum, th.sum { text-align: right; }
.bar { height: 10px; background: #1f5eff; border-radius: 5px; } .error { color: #b3261e; } .approved { color: #1b7f3b; }`;

export async function start(port: number) {
  const built = await Bao.build({
    entrypoints: [new URL('./client/main.tsx', import.meta.url).pathname],
    target: 'browser',
    minify: true,
    sourcemap: 'linked',
    define: { BUILD: JSON.stringify('release') },
  });
  const [client, map] = await Promise.all(built.outputs.map((file) => file.bytes()));
  const packed = Bao.gzipSync(client!);

  const expenses = new Map<number, Expense>();
  let last = 0;
  const add = (expense: NewExpense) => { const made = { ...expense, id: ++last, approved: false }; expenses.set(made.id, made); return made; };
  add({ title: 'Train to Ghent', cents: 4350, category: 'travel' });
  add({ title: 'Team lunch', cents: 8620, category: 'food' });

  const server = Bao.serve({
    port,
    routes: {
      '/': new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } }),
      '/style.css': new Response(style, { headers: { 'content-type': 'text/css' } }),
      '/client.js': new Response(packed, { headers: { 'content-type': 'text/javascript', 'content-encoding': 'gzip', 'cache-control': 'no-cache' } }),
      '/main.js.map': new Response(map, { headers: { 'content-type': 'application/json' } }),
      '/api/expenses': {
        GET: () => Response.json([...expenses.values()]),
        async POST(request) {
          const checked = NewExpense.safeParse(await request.json().catch(() => null));
          if (!checked.success) return Response.json({ error: checked.error.issues[0]!.message }, { status: 422 });
          return Response.json(add(checked.data), { status: 201 });
        },
      },
      '/api/expenses/:id/approve': {
        POST(request) {
          const expense = expenses.get(Number(request.params.id));
          if (!expense) return Response.json({ error: 'No such expense' }, { status: 404 });
          expense.approved = true;
          return Response.json(expense);
        },
      },
    },
    fetch: () => new Response('Not found', { status: 404 }),
  });
  return { server, size: { client: client!.length, packed: packed.length } };
}
