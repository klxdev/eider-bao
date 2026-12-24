import { and, asc, count, desc, eq, sql, sum } from 'drizzle-orm';
import { context, log } from './context.ts';
import { bookings, db, shows, transaction } from './database.ts';

export class Refused extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

// These know nothing of requests or transactions.
async function reserve(show: number, seat: number) {
  const [made] = await db().insert(bookings).values({ show, seat, user: context()!.user! })
    .onConflictDoNothing().returning({ id: bookings.id });
  if (!made) throw new Refused(`seat ${seat} is taken`, 409);
  log.info({ seat }, 'reserved');
}
async function limit(show: number, most: number) {
  const [{ held }] = await db().select({ held: count() }).from(bookings).where(and(eq(bookings.show, show), eq(bookings.user, context()!.user!)));
  if (held > most) throw new Refused(`no more than ${most} seats each`, 422);
}

export const book = (id: number, seats: number[]) => transaction(async () => {
  const show = await db().query.shows.findFirst({ where: eq(shows.id, id) });
  if (!show) throw new Refused('no such show', 404);
  for (const seat of seats) {
    if (seat > show.seats) throw new Refused(`there is no seat ${seat}`, 422);
    await reserve(id, seat);
  }
  await limit(id, 6);
  return { show: show.title, seats, total: show.price * seats.length };
});

export const plan = async (id: number) => {
  const show = await db().query.shows.findFirst({
    where: eq(shows.id, id),
    with: { bookings: { columns: { seat: true, user: true }, orderBy: asc(bookings.seat) } },
  });
  if (!show) throw new Refused('no such show', 404);
  return show;
};

export const report = () => db()
  .select({ title: shows.title, sold: count(bookings.id), free: sql<number>`${shows.seats} - ${count(bookings.id)}`.mapWith(Number), income: sum(sql`case when ${bookings.id} is null then 0 else ${shows.price} end`).mapWith(Number) })
  .from(shows).leftJoin(bookings, eq(bookings.show, shows.id)).groupBy(shows.id).orderBy(desc(count(bookings.id)));
