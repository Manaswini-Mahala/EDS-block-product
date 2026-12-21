/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createCoordination from '../scripts/services/commerce-coordination-service.js';
import { tick, deferred } from './commerce-controller-fixtures.mjs';

function locks() {
  const held = new Set();
  return {
    held,
    async request(name, options, callback) {
      assert.deepEqual(options, { mode: 'exclusive', ifAvailable: true });
      if (held.has(name)) return callback(null);
      held.add(name);
      try { return await callback({ name, mode: 'exclusive' }); } finally { held.delete(name); }
    },
  };
}
test('exclusive source leases expose busy, release safely and can be reacquired', async () => {
  const native = locks();
  const service = createCoordination({ getLocks: () => native });
  const first = await service.acquireGuest('local');
  await assert.rejects(service.acquireGuest('local'), { code: 'COMMERCE_COORDINATION_BUSY' });
  const other = await service.acquireGuest('dummyjson');
  first.release();
  assert.equal(first.isCurrent(), false);
  await tick();
  const again = await service.acquireGuest('local');
  again.release(); other.release();
  await tick();
  assert.equal(native.held.size, 0);
});
test('registry locks are short, exclusive and acquired after the source lease', async () => {
  const native = locks();
  const service = createCoordination({ getLocks: () => native });
  const lease = await service.acquireGuest('local');
  const gate = deferred();
  const pending = service.updateRegistry(() => gate.promise);
  await assert.rejects(service.updateRegistry(() => true), { code: 'COMMERCE_COORDINATION_BUSY' });
  assert.equal(native.held.has('product-discovery.commerce-writer.v1.local'), true);
  gate.resolve(7);
  assert.equal(await pending, 7);
  assert.equal(await service.updateRegistry(() => 8), 8);
  lease.release();
});
test('missing Web Locks fails closed without a localStorage locking fallback', async () => {
  const service = createCoordination({ getLocks: () => undefined });
  await assert.rejects(service.acquireGuest('local'), { code: 'COMMERCE_COORDINATION_UNAVAILABLE' });
  assert.throws(() => service.updateRegistry(() => true), { code: 'COMMERCE_COORDINATION_UNAVAILABLE' });
});
