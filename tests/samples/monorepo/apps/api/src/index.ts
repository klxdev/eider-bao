import { Hono } from 'hono';
import type { Planner } from '@deliveries/planner';
import { Order, type Route } from '@deliveries/schema';

export function api(planner: Planner) {
  const plans = new Map<number, Route[]>();
  const app = new Hono();
  app.post('/plans', async (c) => {
    const order = Order.safeParse(await c.req.json().catch(() => null));
    if (!order.success) return c.json({ errors: order.error.issues.map((i) => `${i.path.join('.') || 'order'}: ${i.message}`) }, 422);
    const id = plans.size + 1;
    plans.set(id, await planner.plan(order.data));
    return c.json({ id, routes: plans.get(id) }, 201, { location: `/plans/${id}` });
  });
  app.get('/plans/:id', (c) => {
    const routes = plans.get(Number(c.req.param('id')));
    return routes ? c.json({ routes }) : c.json({ errors: ['there is no such plan'] }, 404);
  });
  return app;
}
