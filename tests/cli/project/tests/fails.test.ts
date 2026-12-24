import { test, expect, describe, beforeAll, afterEach } from 'bao:test';
import { pick } from '../math';
describe('failures', () => {
  afterEach(() => { console.log('after'); });
  test('equal', () => {
    expect({ a: 1, b: [1, 2], c: pick(9) }).toEqual({ a: 1, b: [1, 3], c: 'big' });
  });
  test('wrong promise', async () => { await expect(Promise.resolve(1)).rejects.toThrow(); });
  test('too slow', async () => { await new Promise(() => {}); }, 20);
  test('assertion count', () => { expect.assertions(2); expect(1).toBe(1); });
  test.failing('known', () => { expect(1).toBe(2); });
  test('later', async () => { setTimeout(() => { throw new Error('from a timer'); }, 1); await new Promise((r) => setTimeout(r, 10)); });
});
describe('broken setup', () => {
  beforeAll(() => { throw new Error('no setup'); });
  test('never runs', () => { console.log('must not print'); });
});
