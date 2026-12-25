const { ok } = require('node:assert');
module.exports = () => new Error('x').stack;
module.exports.falsy = () => {
  ok(1 > 2);
};
