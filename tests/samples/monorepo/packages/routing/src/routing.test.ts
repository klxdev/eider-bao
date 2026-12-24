import { describe, expect, test } from 'bao:test';
import { length, route } from '@deliveries/routing';
import { split } from '@deliveries/routing/split';

const depot = { x: 0, y: 0 };
const stop = (id: string, x: number, y: number, parcels = 1) => ({ id, x, y, parcels });

describe('route', () => {
  test('goes around a square', () => {
    const r = route(depot, [stop('c', 10, 10), stop('a', 10, 0), stop('b', 0, 10)]);
    expect(r.length).toBeCloseTo(40);
    expect(r.stops[1]).toBe('c');
  });
  test('has no crossing that can be taken out', () => {
    const stops = Array.from({ length: 40 }, (_, i) => stop(`s${i}`, (i * 37) % 101, (i * 53) % 97));
    expect(route(depot, stops).length).toBeLessThan(length(depot, stops) / 3);
  });
});

test.each([1, 2, 5])('split for %d vans loses nothing', (vans) => {
  const stops = Array.from({ length: 23 }, (_, i) => stop(`s${i}`, Math.cos(i) * i, Math.sin(i) * i, 1 + (i % 3)));
  const slices = split(depot, stops, vans);
  expect(slices).toHaveLength(vans);
  expect(slices.flat().map((s) => s.id).sort()).toEqual(stops.map((s) => s.id).sort());
});
