import { z } from 'zod';

export const NewOrder = z.object({
  customer: z.string().trim().min(1),
  email: z.email(),
  lines: z.array(z.object({
    sku: z.string().regex(/^[A-Z]{3}-\d+$/),
    quantity: z.int().positive().max(100),
    price: z.number().positive(),
  })).min(1),
  note: z.string().optional(),
});
export type NewOrder = z.infer<typeof NewOrder>;
export type Order = NewOrder & { id: number; total: number; state: 'open' | 'shipped' };

export class Store {
  #orders = new Map<number, Order>();
  #nextId = 1;

  create(input: NewOrder): Order {
    const total = input.lines.reduce((sum, l) => sum + Math.round(l.price * 100) * l.quantity, 0) / 100;
    const order: Order = { ...input, id: this.#nextId++, total, state: 'open' };
    this.#orders.set(order.id, order);
    return order;
  }
  get = (id: number): Order | undefined => this.#orders.get(id);
  list(state?: Order['state']): Order[] {
    return [...this.#orders.values()].filter((o) => !state || o.state === state);
  }
}
