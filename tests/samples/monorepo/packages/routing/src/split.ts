import type { Point, Stop } from '@deliveries/schema';

/** Slices around the depot, one for each van, with about as many parcels in each. */
export function split(depot: Point, stops: readonly Stop[], vans: number): Stop[][] {
  const angle = (s: Point) => Math.atan2(s.y - depot.y, s.x - depot.x);
  const around = [...stops].sort((a, b) => angle(a) - angle(b) || a.id.localeCompare(b.id));
  const total = around.reduce((n, s) => n + s.parcels, 0);
  const slices: Stop[][] = Array.from({ length: vans }, () => []);
  let done = 0;
  for (const stop of around) {
    slices[Math.min(vans - 1, Math.floor((done / total) * vans))]!.push(stop);
    done += stop.parcels;
  }
  return slices.filter((s) => s.length > 0);
}
