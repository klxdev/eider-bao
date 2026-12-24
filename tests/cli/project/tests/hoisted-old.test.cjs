const { hostname } = require('os');
const { add } = require('../math');
const fake = jest.fn(() => 'fake');
jest.mock('../math', () => ({ add: () => fake() }));
test('a CommonJS test file', () => { expect(add(1, 2)).toBe('fake'); expect(typeof hostname()).toBe('string'); });
