import { describe, expect, test } from 'bao:test';
import { compile, type Facts } from './compile.ts';
import { lex, RuleError } from './lexer.ts';

const facts: Facts = { order: { total: 180, country: 'DE' }, name: 'Ada' };

describe('values', () => {
  test.each([
    ['1 + 2 * 3', 7],
    ['(1 + 2) * -3', -9],
    ['order.total / 2', 90],
    ['lower(name) == "ada"', true],
    ['order.country == "US" || order.total > 100', true],
  ])('%s is %p', (rule, value) => {
    expect(compile(rule)(facts)).toBe(value);
  });
});

describe('errors', () => {
  test.each(['order.total >', 'order.total # 2', 'price(3)'])('%s', (rule) => {
    expect(() => compile(rule)(facts)).toThrow(RuleError);
  });
  test('point at the place', () => {
    try {
      compile('order.total # 2');
      expect.assertions(1);
    } catch (error) {
      expect((error as RuleError).pretty()).toMatchSnapshot();
    }
  });
});

test('tokens', () => {
  expect([...lex('a.b >= 1.5')]).toMatchSnapshot();
});
