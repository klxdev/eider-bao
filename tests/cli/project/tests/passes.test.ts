import { test, expect, describe, beforeEach, mock, spyOn, jest, onTestFinished } from 'bao:test';
import { add, pick } from '../math';
describe('math', () => {
  let n = 0;
  beforeEach(() => { n++; });
  test('add', () => { expect(add(1, 2)).toBe(3); expect(n).toBe(1); });
  test.each([[1, 1, 2], [2, 3, 5]])('%d + %d = %d', (a, b, c) => { expect(add(a, b)).toBe(c); });
  test.each`a | b | sum
    ${1} | ${2} | ${3}`('table $a and $b', ({ a, b, sum }) => { expect(add(a, b)).toBe(sum); });
  test('pick', async () => { expect(pick(9)).toBe('big'); await expect(Promise.reject(new Error('x y'))).rejects.toThrow('x y'); });
  test.skip('skipped', () => {});
  test.todo('later');
  let tries = 0;
  test('retried', () => { expect(++tries).toBe(3); }, { retry: 2 });
});
test('mock functions', () => {
  const f = mock((x: number) => x * 2);
  f(2); f(4);
  expect(f).toHaveBeenCalledTimes(2);
  expect(f).toHaveBeenLastCalledWith(4);
  expect(f.mock.results[0].value).toBe(4);
  const o = { m() { return 1; } }, spy = spyOn(o, 'm').mockReturnValue(7);
  expect(o.m()).toBe(7);
  spy.mockRestore();
  expect(o.m()).toBe(1);
});
test('fake timers', () => {
  jest.useFakeTimers({ now: 1000 });
  onTestFinished(() => { jest.useRealTimers(); });
  const f = jest.fn();
  setInterval(f, 1000);
  jest.advanceTimersByTime(3500);
  expect(f).toHaveBeenCalledTimes(3);
  expect(Date.now()).toBe(4500);
});
test('equality', () => {
  expect(new Map([[{ a: 1 }, 2]])).toEqual(new Map([[{ a: 1 }, 2]]));
  expect({ a: undefined }).toEqual({});
  expect({ a: undefined }).not.toStrictEqual({});
  expect([NaN, new Date(5), /x/g]).toEqual([NaN, new Date(5), /x/g]);
  expect([NaN, new Date(5)]).not.toEqual([NaN, new Date(6)]);
  expect(new Set([1, 2])).not.toEqual(new Set([1, 3]));
  expect({ id: 5, tags: ['a', 'b'], at: 'now' }).toEqual({ id: expect.any(Number), tags: expect.arrayContaining(['b']), at: expect.anything() });
  expect(() => JSON.parse('{')).toThrow(SyntaxError);
  expect(0.1 + 0.2).toBeCloseTo(0.3);
});
test('own matchers', () => {
  expect.extend({ toBeAnswer(received: unknown) { return { pass: received === 42, message: () => `${received} is not the answer` }; } });
  (expect(42) as any).toBeAnswer();
  expect(() => (expect(41) as any).toBeAnswer()).toThrow('41 is not the answer');
});
test('done callback', (done) => { setTimeout(done, 5); });
