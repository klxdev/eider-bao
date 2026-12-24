import { PGlite } from '@electric-sql/pglite';
import { relations, sql } from 'drizzle-orm';
import { integer, pgTable, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/pglite';
import { context, log, within } from './context.ts';

export const shows = pgTable('shows', {
  id: serial().primaryKey(),
  title: text().notNull(),
  seats: integer().notNull(),
  price: integer().notNull(),
});
export const bookings = pgTable('bookings', {
  id: serial().primaryKey(),
  show: integer().notNull().references(() => shows.id),
  seat: integer().notNull(),
  user: text('user_name').notNull(),
  at: timestamp().notNull().defaultNow(),
}, (t) => [uniqueIndex('one_per_seat').on(t.show, t.seat)]);
export const showRelations = relations(shows, ({ many }) => ({ bookings: many(bookings) }));
export const bookingRelations = relations(bookings, ({ one }) => ({ of: one(shows, { fields: [bookings.show], references: [shows.id] }) }));

const client = new PGlite();
const database = drizzle(client, { schema: { shows, bookings, showRelations, bookingRelations } });
export type Tx = Parameters<Parameters<typeof database.transaction>[0]>[0];

/** The transaction of this request, or the database. */
export const db = () => context()?.tx ?? database;

/** Runs `work` in a transaction, which every `db()` in it uses, however deep. */
export const transaction = <T>(work: () => Promise<T>): Promise<T> =>
  db().transaction((tx) => within({ tx }, async () => {
    log.info('begin');
    try {
      const result = await work();
      log.info('commit');
      return result;
    } catch (error) {
      log.info('rollback');
      throw error;
    }
  }));

export async function prepare() {
  await database.execute(sql`create table shows (id serial primary key, title text not null, seats int not null check (seats > 0), price int not null)`);
  await database.execute(sql`create table bookings (id serial primary key, show int not null references shows, seat int not null, user_name text not null, at timestamp not null default now())`);
  await database.execute(sql`create unique index one_per_seat on bookings (show, seat)`);
  await database.insert(shows).values([{ title: 'Hamlet', seats: 40, price: 2500 }, { title: 'The Seagull', seats: 12, price: 1800 }]);
}
export const close = () => client.close();
