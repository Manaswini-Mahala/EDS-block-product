/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { CommerceServiceError } from '../scripts/services/commerce-service.js';
import { validateCommandReceipt } from '../scripts/services/commerce-validation.js';
import { fingerprintGuest } from '../scripts/services/commerce-recovery-validation.js';
import { commerceRecoveryKey } from '../scripts/config/commerce.js';
import createLifecycle from '../scripts/controllers/commerce-lifecycle.js';
import {
  fixture, operationId, otherId, input, receipt, now, tick, deferred, fakeCoordination,
  entryId, empty,
} from './commerce-controller-fixtures.mjs';

const cart = [{ productId: 'synthetic', quantity: 1, referenceUnitPriceMinor: null }];
const guest = { cart, wishlistIds: ['other'], savedForLater: [] };
const committed = () => ({
  ...receipt(operationId, 'merge'),
  status: 200,
  body: { ...receipt(operationId, 'merge').body, entry: null },
});
test('tampered guest fingerprints cannot clear merchandise absent from the confirmed command', async (t) => {
  const f = fixture(t, {
    mergeGuestCart: (...args) => {
      args.at(-1).onDispatch();
      throw new CommerceServiceError('COMMERCE_UNAVAILABLE', 0, true);
    },
  }, guest);
  await f.activate();
  await f.controller.mergeGuestCart(operationId);
  const newer = {
    ...f.guestStorage.value.data,
    cart: [...cart, {
      productId: 'other', quantity: 1, referenceUnitPriceMinor: null,
    }],
  };
  f.setStorage({ status: 'success', data: newer });
  const registry = JSON.parse(f.registryStorage.getItem(commerceRecoveryKey));
  registry.tickets[0].guest.cartFingerprint = await fingerprintGuest('local', newer.cart);
  f.registryStorage.setItem(commerceRecoveryKey, JSON.stringify(registry));
  f.controller.dispose();
  const loaded = fixture(t, { getOperation: () => committed() }, {}, {
    registryStorage: f.registryStorage, guestStorage: f.guestStorage,
  });
  await loaded.activate();
  const result = await loaded.controller.recoverPendingOperation();
  assert.equal(result.outcome, 'committed');
  assert.equal(result.cleanup, 'reconciliation-required');
  assert.deepEqual(loaded.guestStorage.value.data, newer);
  assert.equal(loaded.recovery.fenced('local'), true);
});
[0, 1].forEach((revision) => {
  test(`delete recovery applies original endpoint revision rules (${revision})`, async (t) => {
    const f = fixture(t, {
      removeCartEntry: (...args) => {
        args.at(-1).onDispatch();
        throw new CommerceServiceError('COMMERCE_UNAVAILABLE', 0, true);
      },
      getOperation: () => ({
        source: 'local',
        operationId,
        status: 204,
        revision,
        outcome: 'committed',
        body: null,
      }),
    });
    await f.activate();
    await f.controller.removeCartEntry(entryId, operationId);
    f.setSnapshot(empty(4));
    await f.controller.refresh();
    const result = await f.controller.recoverPendingOperation();
    assert.equal(result.outcome, revision === 1 ? 'committed' : 'uncertain');
    assert.equal(f.state.getState().commerce.backendRevision, 4);
    assert.equal(f.recovery.read(f.state.getState().commerce.owner) === null, revision === 1);
  });
});

['receipt-confirmed', 'cleanup-prepared', 'cleanup-confirmed', 'retirement'].forEach((phase) => {
  test(`crash/storage failure at ${phase} preserves evidence and permits GET-only recovery`, async (t) => {
    const f = fixture(t, {}, guest);
    await f.activate();
    const save = f.registryStorage.setItem;
    f.registryStorage.setItem = (key, raw) => {
      const records = JSON.parse(raw).tickets;
      if (phase === 'retirement' ? records.length === 0 : records[0]?.phase === phase) {
        throw new Error('Synthetic crash window');
      }
      save(key, raw);
    };
    const result = await f.controller.mergeGuestCart(operationId);
    assert.equal(result.outcome, 'committed');
    assert.equal(f.recovery.fenced('local'), true);
    assert.equal(f.guestStorage.value.data.cart.length, ['cleanup-confirmed', 'retirement'].includes(phase) ? 0 : 1);
    f.registryStorage.setItem = save;
    f.controller.dispose();
    const loaded = fixture(t, { getOperation: () => committed() }, {}, {
      registryStorage: f.registryStorage, guestStorage: f.guestStorage,
    });
    let writes = 0;
    const write = loaded.state.writeGuestCommerce;
    loaded.state.writeGuestCommerce = (...args) => { writes += 1; return write(...args); };
    await loaded.activate();
    const recovered = await loaded.controller.recoverPendingOperation();
    assert.equal(recovered.outcome, 'committed');
    assert.equal(recovered.cleanup, 'succeeded');
    assert.equal(writes, ['cleanup-confirmed', 'retirement'].includes(phase) ? 0 : 1);
    assert.equal(loaded.calls.some((call) => call.method === 'mergeGuestCart'), false);
    assert.equal(loaded.recovery.fenced('local'), false);
    assert.equal(loaded.guestStorage.value.data.cart.length, 0);
    assert.deepEqual(loaded.guestStorage.value.data.wishlistIds, ['other']);
  });
});
test('cleanup write failure retains Cart and the prepared journal for recovery', async (t) => {
  const f = fixture(t, {}, guest);
  await f.activate();
  f.state.writeGuestCommerce = () => ({ status: 'storage-error' });
  const result = await f.controller.mergeGuestCart(operationId);
  assert.equal(result.outcome, 'committed');
  assert.equal(result.cleanup, 'failed');
  assert.equal(f.guestStorage.value.data.cart.length, 1);
  assert.equal(f.recovery.read(f.state.getState().commerce.owner).phase, 'cleanup-prepared');
});
test('failed account refresh after cleanup cannot retire the committed recovery evidence', async (t) => {
  let reads = 0;
  const f = fixture(t, {
    readSnapshot: () => {
      reads += 1;
      if (reads > 1) throw new CommerceServiceError('COMMERCE_UNAVAILABLE');
      return {
        source: 'local', revision: 0, cart: [], wishlist: [], savedForLater: [],
      };
    },
  }, guest);
  await f.activate();
  const result = await f.controller.mergeGuestCart(operationId);
  assert.equal(result.outcome, 'committed');
  assert.equal(result.cleanup, 'succeeded');
  assert.equal(result.refresh, 'failed');
  assert.equal(f.guestStorage.value.data.cart.length, 0);
  assert.equal(f.recovery.read(f.state.getState().commerce.owner).phase, 'cleanup-confirmed');
});
test('failed fresh lookup does not erase an already owner-attested committed result in memory', async (t) => {
  let reads = 0;
  const f = fixture(t, {
    readSnapshot: () => {
      reads += 1;
      if (reads > 1) throw new CommerceServiceError('COMMERCE_UNAVAILABLE');
      return {
        source: 'local', revision: 0, cart: [], wishlist: [], savedForLater: [],
      };
    },
    getOperation: () => { throw new CommerceServiceError('NOT_FOUND', 404); },
  }, guest);
  await f.activate();
  await f.controller.mergeGuestCart(operationId);
  const result = await f.controller.recoverPendingOperation();
  assert.equal(result.outcome, 'committed');
  assert.equal(result.cleanup, 'succeeded');
  assert.equal(result.refresh, 'failed');
  assert.equal(f.recovery.fenced('local'), true);
});
test('ambiguous cleanup write that actually committed is not repeated after reload', async (t) => {
  const f = fixture(t, {}, guest);
  await f.activate();
  const write = f.state.writeGuestCommerce;
  f.state.writeGuestCommerce = (...args) => { write(...args); return { status: 'storage-error' }; };
  await f.controller.mergeGuestCart(operationId);
  assert.equal(f.guestStorage.value.data.cart.length, 0);
  f.controller.dispose();
  const loaded = fixture(t, { getOperation: () => committed() }, {}, {
    registryStorage: f.registryStorage, guestStorage: f.guestStorage,
  });
  loaded.state.writeGuestCommerce = () => { throw new Error('Cleanup must not repeat'); };
  await loaded.activate();
  const result = await loaded.controller.recoverPendingOperation();
  assert.equal(result.cleanup, 'succeeded');
  assert.equal(loaded.recovery.fenced('local'), false);
});
test('forged cleanup phase never clears a nonempty Cart without the expected transformation', async (t) => {
  const f = fixture(t, {}, guest);
  await f.activate();
  const data = { version: 3, source: 'local', ...guest };
  f.setStorage({ status: 'success', data });
  const fingerprint = await fingerprintGuest('local', data);
  await f.recovery.prepare({
    customerId: f.state.getState().commerce.owner.customerId,
    source: 'local',
    operationId,
    originalRevision: null,
    command: { kind: 'merge', input: { items: [input] } },
    createdAt: now,
    phase: 'cleanup-confirmed',
    confirmedOutcome: 'committed',
    guest: {
      cartFingerprint: await fingerprintGuest('local', cart),
      cleanup: { before: fingerprint, after: fingerprint },
    },
  }, () => true);
  f.controller.dispose();
  const loaded = fixture(t, { getOperation: () => committed() }, {}, {
    registryStorage: f.registryStorage, guestStorage: f.guestStorage,
  });
  await loaded.activate();
  const result = await loaded.controller.recoverPendingOperation();
  assert.equal(result.cleanup, 'reconciliation-required');
  assert.equal(loaded.guestStorage.value.data.cart.length, 1);
});
test('Wishlist-only changes during merge are preserved while the admitted Cart is cleared', async (t) => {
  const gate = deferred();
  const f = fixture(t, {
    mergeGuestCart: (...args) => {
      args.at(-1).onDispatch();
      return gate.promise;
    },
  }, guest);
  await f.activate();
  const pending = f.controller.mergeGuestCart(operationId);
  await tick();
  f.setStorage({
    status: 'success',
    data: {
      ...f.guestStorage.value.data,
      wishlistIds: ['newer'],
      savedForLater: [{ productId: 'other', quantity: 1 }],
    },
  });
  gate.resolve(committed());
  assert.equal((await pending).cleanup, 'succeeded');
  assert.deepEqual(f.guestStorage.value.data.wishlistIds, ['newer']);
  assert.deepEqual(f.guestStorage.value.data.savedForLater, [{ productId: 'other', quantity: 1 }]);
});
test('competing same-origin participants cannot both admit automatic guest merging', async (t) => {
  const first = fixture(t, {}, guest);
  const second = fixture(t, {}, {}, {
    registryStorage: first.registryStorage,
    guestStorage: first.guestStorage,
    coordination: first.coordination,
  });
  const flows = [first, second].map((f) => createLifecycle({
    state: f.state,
    identity: f.identity,
    controller: f.controller,
    enabled: true,
    now: () => now,
    operationId: () => operationId,
  }));
  t.after(() => flows.forEach((flow) => flow.dispose()));
  await Promise.all(flows.map((flow) => flow.start()));
  await Promise.all(flows.map((flow) => flow.reconcile()));
  assert.equal([...first.calls, ...second.calls].filter((call) => call.method === 'mergeGuestCart').length, 1);
  assert.equal(first.guestStorage.value.data.cart.length, 0);
});
test('retirement settles a stalled guest lease acquisition without dispatching later', { timeout: 1000 }, async (t) => {
  const gate = deferred();
  const coordination = fakeCoordination();
  coordination.acquireGuest = () => gate.promise;
  const f = fixture(t, {}, guest, { coordination });
  await f.activate();
  const pending = f.controller.mergeGuestCart(operationId);
  await tick();
  f.controller.retire();
  await assert.rejects(pending, { code: 'COMMERCE_SUPERSEDED' });
  let released = false;
  gate.resolve({ source: 'local', isCurrent: () => true, release() { released = true; } });
  await tick();
  assert.equal(released, true);
  assert.equal(f.calls.some((call) => call.method === 'mergeGuestCart'), false);
});
test('merge recovery validates per-merchandise allocation, not just matching aggregate totals', () => {
  const command = {
    kind: 'merge',
    input: {
      items: [
        { ...input, quantity: 1 }, { ...input, productId: 'other', quantity: 2 },
      ],
    },
  };
  const result = committed();
  result.body.items = [
    { productId: 'synthetic', variantId: null, addedQuantity: 2 },
    { productId: 'other', variantId: null, addedQuantity: 1 },
  ];
  assert.throws(
    () => validateCommandReceipt(command, result, operationId, 'local', null),
    { code: 'COMMERCE_RECOVERY_MISMATCH' },
  );
});
test('explicit rejected retry verifies old evidence and replaces only the confirmed rejected ticket', async (t) => {
  const rejected = {
    ...committed(),
    status: 409,
    revision: 0,
    outcome: 'rejected',
    body: {
      code: 'COMMERCE_CONFLICT', operationId, revision: 0, conflicts: [], warnings: [],
    },
  };
  let attempts = 0;
  const f = fixture(t, {
    mergeGuestCart: (...args) => {
      attempts += 1;
      if (attempts === 1) return rejected;
      const next = committed();
      next.operationId = args.at(-1).operationId;
      next.body.operation.operationId = next.operationId;
      return next;
    },
    getOperation: () => rejected,
  }, guest);
  await f.activate();
  assert.equal((await f.controller.mergeGuestCart(operationId)).outcome, 'rejected');
  assert.equal((await f.controller.mergeGuestCart(otherId)).outcome, 'committed');
  assert.equal(f.calls.filter((call) => call.method === 'recover').length, 1);
  assert.equal(f.recovery.fenced('local'), false);
});
