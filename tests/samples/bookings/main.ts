// Seats for a theatre: Fastify, and Drizzle on PostgreSQL (PGlite, which is PostgreSQL in
// WebAssembly). The request's id, its user and its transaction are in an AsyncLocalStorage.
import { api } from './src/api.ts';
import { lines } from './src/context.ts';
import { close, prepare } from './src/database.ts';

await prepare();
const app = api();
const serve = process.argv.includes('--serve');
const url = await app.listen({ port: serve ? 3000 : 0, host: '127.0.0.1' });

if (serve) {
  console.log(`${url}/shows`);
} else {
  const call = async (id: string, path: string, user?: string, seats?: unknown) => {
    const r = await fetch(url + path, {
      method: seats ? 'POST' : 'GET',
      headers: { 'x-request-id': id, ...(user && { 'x-user': user }), ...(seats ? { 'content-type': 'application/json' } : {}) },
      body: seats ? JSON.stringify({ seats }) : undefined,
    });
    return { id: r.headers.get('x-request-id'), status: r.status, body: await r.json() };
  };
  const show = (r: Awaited<ReturnType<typeof call>>) => console.log(r.id, r.status, JSON.stringify(r.body));
  const story = (id: string) => lines.filter((l) => l.request === id).map((l) => `${l.user ?? '?'}: ${l.msg}${l.seat ? ` ${l.seat}` : ''}`).join(', ');

  show(await call('r1', '/shows/1/bookings', 'Ada', [1, 2, 3]));
  show(await call('r2', '/shows/1/bookings', 'Bo', [4, 3]));
  console.log('  r2 =', story('r2'));
  show(await call('r3', '/shows/1/bookings', 'Ada', [5, 6, 7, 8]));
  show(await call('r4', '/shows/1/bookings', undefined, [9]));
  show(await call('r5', '/shows/1/bookings', 'Bo', [41]));
  show(await call('r6', '/shows/1/bookings', 'Bo', ['front']));
  show(await call('r7', '/shows/9/bookings', 'Bo', [1]));
  show(await call('r8', '/shows/1'));

  // Thirty people want the same twelve seats at once.
  const rush = await Promise.all(Array.from({ length: 30 }, (_, i) => call(`q${i}`, '/shows/2/bookings', `user${i}`, [1 + (i % 12)])));
  console.log('sold:', rush.filter((r) => r.status === 201).length, 'refused:', rush.filter((r) => r.status === 409).length);
  const mixed = lines.filter((l) => String(l.request).startsWith('q') && l.user !== `user${String(l.request).slice(1)}`);
  console.log('lines with the wrong user:', mixed.length);
  const whole = rush.filter((r, i) => story(`q${i}`) === (r.status === 201
    ? `user${i}: begin, user${i}: reserved ${1 + (i % 12)}, user${i}: commit, user${i}: POST /shows/2/bookings`
    : `user${i}: begin, user${i}: rollback, user${i}: seat ${1 + (i % 12)} is taken, user${i}: POST /shows/2/bookings`));
  console.log('stories that are whole:', whole.length);
  show(await call('r9', '/shows'));
  await app.close();
  await close();
}
