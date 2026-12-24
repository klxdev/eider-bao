// What the API, the planner and their tests agree on.
import { z } from 'zod';

export const Stop = z.object({
  id: z.string().min(1),
  x: z.number().finite(),
  y: z.number().finite(),
  parcels: z.number().int().positive().default(1),
});
export const Order = z.object({
  depot: Stop.pick({ x: true, y: true }),
  vans: z.number().int().min(1).max(20),
  stops: z.array(Stop).min(1),
}).refine((o) => new Set(o.stops.map((s) => s.id)).size === o.stops.length, 'two stops have the same id');

export type Stop = z.infer<typeof Stop>;
export type Order = z.infer<typeof Order>;
export type Point = Pick<Stop, 'x' | 'y'>;
export interface Route { stops: string[]; parcels: number; length: number }
