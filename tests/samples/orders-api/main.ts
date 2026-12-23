// A JSON API with an HTML page: Hono for the routes, Zod for validation, JSX on the server.
// The program starts the server, then uses it as a client would.
import { createApp } from './app.tsx';

const app = createApp();
const server = Bao.serve({ port: 0, fetch: app.fetch });
const base = `http://127.0.0.1:${server.port}`;

async function call(method: string, path: string, body?: unknown, headers: HeadersInit = { authorization: 'Bearer ada' }) {
  const response = await fetch(base + path, {
    method, headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  console.log(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response;
}

const line = { sku: 'TEA-1', quantity: 3, price: 4.35 };
const created = await call('POST', '/api/orders', { customer: ' Ada <Lovelace> ', email: 'ada@example.org', lines: [line] });
console.log(`location ${created.headers.get('location')}, user ${created.headers.get('x-user')}`);
await call('POST', '/api/orders', { customer: 'Grace', email: 'grace@example.org', lines: [line, { ...line, sku: 'CUP-22', quantity: 1 }] });
await call('POST', '/api/orders', { customer: '', email: 'nobody', lines: [{ sku: 'tea', quantity: 0.5, price: 1 }] });
await call('POST', '/api/orders/1/ship');
await call('POST', '/api/orders/99/ship');
await call('GET', '/api/orders?state=open');
await call('GET', '/api/orders', undefined, {});
await call('GET', '/');
await call('GET', '/nowhere');

const many = await Promise.all(Array.from({ length: 200 }, (_, i) =>
  fetch(`${base}/api/orders?state=${i % 2 ? 'open' : 'shipped'}`, { headers: { authorization: 'Bearer load' } }).then((r) => r.json())));
console.log(`200 requests at once: ${many.flat().length} orders listed`);
await server.stop();
