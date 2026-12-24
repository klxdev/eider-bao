// The service of the long load test: routing, JSON bodies that are checked, a file that is read and
// one that is written, an upstream, a timer, and a store for each request. Runs on bao, Bun and Node.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { z } from 'zod';

const port = Number(process.env.PORT ?? 3000);
const folder = await mkdtemp(join(tmpdir(), 'soak-'));
await writeFile(join(folder, 'catalogue.json'), JSON.stringify(Array.from({ length: 400 }, (_, id) => ({ id, name: `Thing ${id}`, price: 100 + id }))));
const store = new AsyncLocalStorage<{ id: string }>();

const Order = z.object({ customer: z.string().min(1), items: z.array(z.object({ id: z.number().int().min(0).max(399), count: z.number().int().positive() })).min(1) });
const orders = new Map<number, unknown>();
let next = 1;

const app = new Hono();
app.use(async (c, go) => {
  const id = c.req.header('x-request-id') ?? '-';
  await store.run({ id }, go);
  c.header('x-request-id', store.getStore()?.id ?? id);
});
app.get('/hello', (c) => c.text('hello'));
app.get('/things/:id', async (c) => {
  const things = JSON.parse(await readFile(join(folder, 'catalogue.json'), 'utf8'));
  const thing = things[Number(c.req.param('id'))];
  return thing ? c.json({ ...thing, request: store.getStore()!.id }) : c.json({ error: 'no such thing' }, 404);
});
app.post('/orders', async (c) => {
  const order = Order.safeParse(await c.req.json());
  if (!order.success) return c.json({ error: order.error.issues[0].path.join('.') }, 422);
  const id = next++;
  const total = order.data.items.reduce((sum, { id, count }) => sum + (100 + id) * count, 0);
  orders.set(id, { id, total, ...order.data });
  orders.delete(id - 1000); // a real one has a database
  if (id % 50 === 0) {
    await writeFile(join(folder, `last-${id % 500}.new`), JSON.stringify([...orders.values()].slice(-50)));
    await rename(join(folder, `last-${id % 500}.new`), join(folder, 'last.json'));
  }
  return c.json({ id, total, request: store.getStore()!.id }, 201);
});
app.get('/upstream/:id', async (c) => {
  const r = await fetch(`http://127.0.0.1:${port}/things/${c.req.param('id')}`, { headers: { 'x-request-id': store.getStore()!.id } });
  return c.json({ status: r.status, thing: await r.json(), request: store.getStore()!.id });
});
app.post('/digest', async (c) => c.text(createHash('sha256').update(new Uint8Array(await c.req.arrayBuffer())).digest('hex')));
app.get('/slow', async (c) => { await new Promise((done) => setTimeout(done, 20)); return c.text(store.getStore()!.id); });
app.get('/stream', (c) => c.body(new ReadableStream({
  async start(out) { for (let i = 0; i < 8; i++) { out.enqueue(new Uint8Array(4096).fill(i)); await null; } out.close(); },
})));
app.get('/memory', (c) => c.json(process.memoryUsage()));

const { Bao, Bun } = globalThis as any;
if (Bao ?? Bun) (Bao ?? Bun).serve({ port, hostname: '127.0.0.1', fetch: (request: Request) => app.fetch(request) });
else (await import('@hono/node-server')).serve({ port, hostname: '127.0.0.1', fetch: app.fetch });
console.log('ready');
