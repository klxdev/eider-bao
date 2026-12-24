// What the server and the browser agree on. Both check with it.
import { z } from 'zod';

export const categories = ['travel', 'food', 'tools'] as const;
export const NewExpense = z.object({
  title: z.string().trim().min(1, 'What was it for?').max(60),
  cents: z.number().int().positive('The amount must be more than 0'),
  category: z.enum(categories),
});
export type NewExpense = z.infer<typeof NewExpense>;
export type Expense = NewExpense & { id: number; approved: boolean };

export const money = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'EUR' });
