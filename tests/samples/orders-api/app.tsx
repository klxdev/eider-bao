/** @jsxImportSource hono/jsx */
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { NewOrder, Store, type Order } from './store.ts';

type Env = { Variables: { user: string } };

const Row = ({ order }: { order: Order }) => (
  <tr class={order.state}><td>{order.id}</td><td>{order.customer}</td><td>{order.total.toFixed(2)}</td></tr>
);

export function createApp(store = new Store()): Hono<Env> {
  const app = new Hono<Env>();

  app.use('/api/*', async (c, next) => {
    const user = c.req.header('authorization')?.match(/^Bearer (\w+)$/)?.[1];
    if (!user) throw new HTTPException(401, { message: 'sign in first' });
    c.set('user', user);
    await next();
    c.header('x-user', user);
  });

  app.post('/api/orders', async (c) => {
    const parsed = NewOrder.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ errors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.code}`) }, 422);
    }
    const order = store.create(parsed.data);
    return c.json(order, 201, { location: `/api/orders/${order.id}` });
  });

  app.get('/api/orders', (c) => {
    const state = z.enum(['open', 'shipped']).optional().parse(c.req.query('state'));
    return c.json(store.list(state).map(({ id, total, state }) => ({ id, total, state })));
  });

  app.post('/api/orders/:id{[0-9]+}/ship', (c) => {
    const order = store.get(Number(c.req.param('id')));
    if (!order) throw new HTTPException(404, { message: 'no such order' });
    order.state = 'shipped';
    return c.json({ id: order.id, state: order.state, by: c.get('user') });
  });

  app.get('/', (c) => c.html(
    <html>
      <body>
        <h1>Orders</h1>
        <table>{store.list().map((order) => <Row order={order} />)}</table>
      </body>
    </html>,
  ));

  app.onError((error, c) =>
    error instanceof HTTPException ? c.json({ error: error.message }, error.status) : c.json({ error: 'internal' }, 500));
  return app;
}
