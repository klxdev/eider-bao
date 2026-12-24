import type { Point, Route, Stop } from '@deliveries/schema';

export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

export function length(depot: Point, stops: readonly Point[]): number {
  let total = 0;
  let at = depot;
  for (const stop of stops) {
    total += distance(at, stop);
    at = stop;
  }
  return total + distance(at, depot);
}

/** The nearest stop next, and then 2-opt: turn parts of the route around while that is shorter. */
export function route(depot: Point, stops: readonly Stop[]): Route {
  const left = [...stops];
  const path: Stop[] = [];
  let at: Point = depot;
  while (left.length) {
    let best = 0;
    for (let i = 1; i < left.length; i++) if (distance(at, left[i]!) < distance(at, left[best]!)) best = i;
    const [next] = left.splice(best, 1) as [Stop];
    path.push(next);
    at = next;
  }
  for (let better = true; better;) {
    better = false;
    for (let i = 0; i < path.length - 1; i++) {
      for (let j = i + 1; j < path.length; j++) {
        const before = path[i - 1] ?? depot, after = path[j + 1] ?? depot;
        const gain = distance(before, path[i]!) + distance(path[j]!, after) - distance(before, path[j]!) - distance(path[i]!, after);
        if (gain > 1e-9) {
          path.splice(i, j - i + 1, ...path.slice(i, j + 1).reverse());
          better = true;
        }
      }
    }
  }
  return { stops: path.map((s) => s.id), parcels: path.reduce((n, s) => n + s.parcels, 0), length: length(depot, path) };
}
