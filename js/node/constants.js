// node:constants
const { dlopen, errno, priority, signals } = require('os').constants;
module.exports = { ...dlopen, ...errno, ...priority, ...signals, ...require('fs').constants, ...require('crypto').constants };
