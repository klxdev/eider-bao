// node:cluster: this program is always the primary process. One `bao` server uses all CPUs.
const EventEmitter = require('events');
module.exports = Object.assign(new EventEmitter(), {
  isPrimary: true, isMaster: true, isWorker: false, workers: {}, settings: {}, SCHED_NONE: 1, SCHED_RR: 2, schedulingPolicy: 2, setupPrimary() {}, setupMaster() {}, disconnect(callback) { callback?.(); },
  fork() { throw Object.assign(new Error('bao has no cluster.fork; one server uses all CPUs already'), { code: 'ERR_METHOD_NOT_IMPLEMENTED' }); },
});
