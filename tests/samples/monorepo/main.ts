// A delivery planner made of four packages in one repository. The packages are TypeScript, and
// use each other without a build.
import { api } from '@deliveries/api';
import { Planner } from '@deliveries/planner';
import type { Order, Route } from '@deliveries/schema';

await using planner = new Planner(4);
const serve = process.argv.includes('--serve');
const server = Bao.serve({ port: serve ? 3000 : 0, fetch: api(planner).fetch });

if (serve) {
  console.log(`POST an order to ${server.url}plans`);
  await new Promise(() => {});
}

const post = (body: unknown) => fetch(new URL('/plans', server.url), { method: 'POST', body: JSON.stringify(body) });
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const order: Order = {
  depot: { x: 50, y: 50 },
  vans: 6,
  stops: Array.from({ length: 900 }, (_, i) => ({ id: `s${i}`, x: Math.round(random() * 1000) / 10, y: Math.round(random() * 1000) / 10, parcels: 1 + Math.floor(random() * 4) })),
};

const made = await post(order);
const { id, routes } = (await made.json()) as { id: number; routes: Route[] };
console.log(made.status, made.headers.get('location'));
for (const [i, r] of routes.entries()) console.log(`van ${i + 1}: ${r.stops.length} stops, ${r.parcels} parcels, ${r.length.toFixed(1)} km`);
console.log('every stop once:', new Set(routes.flatMap((r) => r.stops)).size === order.stops.length);
console.log('on several threads:', planner.used.size > 1);

const again = await fetch(new URL(`/plans/${id}`, server.url));
console.log('kept:', JSON.stringify(((await again.json()) as { routes: Route[] }).routes) === JSON.stringify(routes));

const bad = await post({ depot: { x: 0, y: 0 }, vans: 0, stops: [{ id: 'a', x: 1, y: 'north' }] });
console.log(bad.status, ((await bad.json()) as { errors: string[] }).errors);
const twice = await post({ ...order, stops: [order.stops[0], order.stops[0]] });
console.log(twice.status, await twice.json());
await server.stop();
