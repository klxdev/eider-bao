import { mock, test, expect } from 'bao:test';
mock.module('../dep', () => ({ default: class { hi() { return 'mock'; } }, v: 2 }));
mock.module('node:os', () => ({ hostname: () => 'h' }));
const { use } = await import('../user');
test('default and names', async () => { expect(use()).toEqual(['mock', 2]); expect((await import('node:os')).hostname()).toBe('h'); });
