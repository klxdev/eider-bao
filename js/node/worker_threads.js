// node:worker_threads: what one thread can offer. There are no workers yet.
const uncloneable = new WeakSet();
module.exports = {
  isMainThread: true, isInternalThread: false, parentPort: null, workerData: null, threadId: 0, threadName: '', resourceLimits: {}, SHARE_ENV: Symbol('nodejs.worker_threads.SHARE_ENV'),
  MessageChannel, MessagePort, BroadcastChannel: globalThis.BroadcastChannel, markAsUntransferable() {}, isMarkedAsUntransferable: () => false, markAsUncloneable(value) { uncloneable.add(value); },
  getEnvironmentData: (key) => data.get(key), setEnvironmentData(key, value) { if (value === undefined) data.delete(key); else data.set(key, value); }, receiveMessageOnPort: () => undefined,
  Worker: class Worker { constructor() { throw Object.assign(new Error('bao has no worker threads yet'), { code: 'ERR_METHOD_NOT_IMPLEMENTED' }); } },
};
const data = new Map();
