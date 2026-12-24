const again = require('./common-inner.cjs');
exports.named = 'named ' + again.value; exports.where = require('path').basename(__filename).length > 0;
exports.esm = require('./values.mjs').one;
