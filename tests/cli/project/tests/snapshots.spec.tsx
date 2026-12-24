it('saved', () => { expect({ b: 1, a: ['x', { q: null }] }).toMatchSnapshot(); });
it('inline', () => {
  expect('hi').toMatchInlineSnapshot();
  expect({ z: [1] }).toMatchInlineSnapshot();
});
