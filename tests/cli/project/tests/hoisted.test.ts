import { readFileSync } from 'node:fs';
import { use } from '../user';
import * as math from '../math';
import settings from '../package.json' with { type: 'json' };
import type { Nothing } from '../nothing';
import { slow, untouched } from '../slow';

// Everything below comes before the imports above, and sees the names of this file.
const seen = jest.fn(() => 'from a mock');
jest.mock('../dep', () => ({
  __esModule: true,
  default: class { hi() { return seen(); } },
  v: 3,
}));
jest.mock('../math');
const { answer } = vi.hoisted(() => ({
  answer: 42,
}));
vi.mock('../slow', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../slow')>();
  return { ...actual, slow: () => answer };
});

test('a factory that uses a name of the file', () => {
  expect(use()).toEqual(['from a mock', 3]);
  expect(seen).toHaveBeenCalledTimes(1);
});
test('no factory: every function is a mock', () => {
  jest.mocked(math.add).mockReturnValue(100);
  expect(math.add(1, 2)).toBe(100);
  expect(jest.requireActual<typeof math>('../math').add(1, 2)).toBe(3);
});
test('part of a module', () => { expect([slow(), untouched()]).toEqual([42, 'real']); });
test('other imports', async () => {
  expect(settings.name).toBe('cli-test');
  expect(readFileSync('package.json', 'utf8')).toContain('cli-test');
  const actual = await vi.importActual<typeof import('../dep')>('../dep');
  expect([new actual.default().hi(), actual.v]).toEqual(['real', 1]);
});
test('places stay', () => {
  expect(new Error().stack).toContain('hoisted.test.ts:41:');
});
