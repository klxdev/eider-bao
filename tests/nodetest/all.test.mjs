import test, { describe, it, before, after, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert';
const log = [];
test('sync passing', () => { assert.strictEqual(1, 1); });
test('subtests', async (t) => { await t.test('one', () => {}); t.test('two', async (t) => { t.plan(1); t.assert.ok(true); }); });
test('fails', () => { assert.strictEqual(1, 2); });
test('callback', (t, done) => { setImmediate(done); });
test('skipped', { skip: 'why' }, () => { throw 1; });
test.todo('later');
describe('suite', () => {
  before(() => log.push('before')); after(() => log.push('after')); beforeEach(() => log.push('each')); afterEach(() => log.push('aeach'));
  it('a', () => { log.push('a'); }); it('b', async () => { log.push('b'); });
  describe('inner', () => { it('c', () => log.push('c')); });
});
test('order', () => { assert.deepStrictEqual(log, ['before', 'each', 'a', 'aeach', 'each', 'b', 'aeach', 'each', 'c', 'aeach', 'after']); });
test('timeout', { timeout: 20 }, () => new Promise((r) => setTimeout(r, 200)));
test('stray', async () => { setTimeout(() => { throw new Error('stray'); }, 1); await new Promise((r) => setTimeout(r, 20)); });
test('timers', (t) => { const f = t.mock.fn(); t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 }); setTimeout(f, 5000); t.mock.timers.tick(5000); assert.strictEqual(f.mock.callCount(), 1); assert.strictEqual(Date.now(), 6000); });
after(() => console.log(log.length));
