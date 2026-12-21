/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createLifecycle from '../scripts/controllers/commerce-lifecycle.js';
import { CommerceServiceError } from '../scripts/services/commerce-service.js';
import { commerceRecoveryKey } from '../scripts/config/commerce.js';
import { session } from './auth-fixtures.mjs';
import {
  fixture, operationId, otherId, input, receipt, now, deferred, tick,
} from './commerce-controller-fixtures.mjs';

const guest = () => ({
  cart: [{ productId: 'synthetic', quantity: 1, referenceUnitPriceMinor: null }],
  wishlistIds: ['other'],
  savedForLater: [],
});
function lifecycle(t, f, enabled = true) {
  const flow = createLifecycle({
    state: f.state,
    identity: f.identity,
    controller: f.controller,
    enabled,
    now: () => now,
    operationId: () => operationId,
  });
  t.after(() => flow.dispose());
  return flow;
}
const mergeReceipt = () => ({
  ...receipt(operationId, 'merge'),
  status: 200,
  body: { ...receipt(operationId, 'merge').body, entry: null },
});
test('catalogue establishment after authentication admits one default-source automatic merge', async (t) => {
  const f = fixture(t, {}, {}, { sourceSelection: { source: 'local', explicit: false } });
  f.setStorage({ status: 'success', data: { version: 3, source: 'local', ...guest() } });
  const flow = lifecycle(t, f);
  await flow.start();
  assert.equal(f.calls.length, 0);
  assert.equal(f.state.getState().commerce.blockReason, 'source-unresolved');
  f.setStatus('ready');
  await flow.reconcile();
  assert.equal(f.calls.filter((call) => call.method === 'mergeGuestCart').length, 1);
  assert.equal(f.guestStorage.value.data.cart.length, 0);
});
test('busy anonymous tabs do not retry on notifications and explicitly reacquire safely', async (t) => {
  const f = fixture(t, {}, guest(), { status: 'ready' });
  f.identity.setIdentity('anonymous', 'restored');
  f.coordination.held.add('local');
  const acquire = f.coordination.acquireGuest;
  let acquisitions = 0;
  f.coordination.acquireGuest = (source) => { acquisitions += 1; return acquire(source); };
  const flow = lifecycle(t, f);
  await flow.start();
  assert.equal(f.state.getState().commerce.blockReason, 'COMMERCE_COORDINATION_BUSY');
  f.setStatus('ready');
  await tick();
  assert.equal(acquisitions, 1);
  f.coordination.held.delete('local');
  await flow.reconcile();
  assert.equal(acquisitions, 2);
  assert.equal(f.state.getState().commerce.mode, 'guest');
  assert.equal(f.state.canWriteGuest('local'), true);
});
test('generic rejected merge retains its original fence across reload without automatic retry', async (t) => {
  const f = fixture(t, {
    mergeGuestCart: () => {
      throw new CommerceServiceError('FORBIDDEN', 403);
    },
  }, guest());
  await f.activate();
  assert.equal((await f.controller.mergeGuestCart(operationId)).outcome, 'rejected');
  assert.equal(f.recovery.fenced('local'), true);
  f.controller.dispose();
  const loaded = fixture(t, {
    getOperation: () => {
      throw new CommerceServiceError('NOT_FOUND', 404);
    },
  }, {}, { registryStorage: f.registryStorage, guestStorage: f.guestStorage });
  await lifecycle(t, loaded).start();
  assert.equal(loaded.state.getState().commerce.operation.outcome, 'uncertain');
  assert.equal(loaded.calls.some((call) => call.method === 'mergeGuestCart'), false);
  assert.equal(loaded.guestStorage.value.data.cart.length, 1);
});
test('default-disabled lifecycle performs no subscription, activation, recovery write or request', async (t) => {
  const f = fixture(t, {}, guest());
  const dormant = createLifecycle({
    state: f.state, identity: f.identity, controller: f.controller,
  });
  await dormant.start();
  f.identity.setIdentity('unknown', 'expired');
  await dormant.reconcile();
  dormant.dispose();
  assert.equal(f.calls.length, 0);
  assert.equal(f.registryStorage.getItem(commerceRecoveryKey), null);
  assert.equal(f.state.getState().commerce.mode, 'guest');
});
test('verified login automatically merges once despite repeated and reentrant notifications', async (t) => {
  const f = fixture(t, {}, guest());
  const flow = lifecycle(t, f);
  const off = f.subscribe(() => { flow.reconcile(); });
  await flow.start();
  f.identity.setIdentity('authenticated', 'restored', session(now));
  await flow.reconcile();
  off();
  assert.equal(f.calls.filter((call) => call.method === 'mergeGuestCart').length, 1);
  assert.equal(f.guestStorage.value.data.cart.length, 0);
  assert.deepEqual(f.guestStorage.value.data.wishlistIds, ['other']);
  assert.equal(f.recovery.read(f.state.getState().commerce.owner), null);
  assert.equal(f.state.getState().commerce.recoveryStatus, 'clear');
});
['unknown', 'unavailable'].forEach((status) => {
  test(`${status} authentication blocks instead of selecting guest commerce`, async (t) => {
    const f = fixture(t, {}, guest());
    f.identity.setIdentity(status, status === 'unknown' ? 'expired' : 'unavailable');
    const flow = lifecycle(t, f);
    await flow.start();
    assert.equal(f.state.getState().commerce.mode, 'blocked');
    assert.equal(f.calls.length, 0);
    f.identity.setIdentity('anonymous', 'restored');
    await flow.reconcile();
    assert.equal(f.state.getState().commerce.mode, 'guest');
    assert.equal(f.state.canWriteGuest('local'), true);
  });
});
test('logout immediately retires account data and a late merge response cannot publish', async (t) => {
  const gate = deferred();
  const dispatched = deferred();
  const f = fixture(t, {
    mergeGuestCart: (...args) => {
      args.at(-1).onDispatch();
      dispatched.resolve();
      return gate.promise;
    },
  }, guest());
  const flow = lifecycle(t, f);
  const pending = flow.start();
  await dispatched.promise;
  f.identity.setIdentity('unknown', 'logout');
  assert.equal(f.state.getState().commerce.mode, 'blocked');
  assert.deepEqual(f.state.getState().cart, []);
  gate.resolve(mergeReceipt());
  await pending;
  assert.equal(f.guestStorage.value.data.cart.length, 1);
  assert.equal(f.calls.filter((call) => call.method === 'mergeGuestCart').length, 1);
  assert.equal(JSON.parse(f.registryStorage.getItem(commerceRecoveryKey)).tickets.length, 1);
});
test('rejected merges retain a durable fence and cannot automatically retry across reload', async (t) => {
  const rejected = {
    source: 'local',
    operationId,
    status: 409,
    revision: 0,
    outcome: 'rejected',
    body: {
      code: 'COMMERCE_CONFLICT',
      operationId,
      revision: 0,
      conflicts: [],
      warnings: [],
    },
  };
  const f = fixture(t, { mergeGuestCart: () => rejected }, guest());
  await lifecycle(t, f).start();
  assert.equal(f.state.getState().commerce.operation.outcome, 'rejected');
  assert.equal(f.guestStorage.value.data.cart.length, 1);
  f.controller.dispose();
  const reloaded = fixture(t, { getOperation: () => rejected }, {}, {
    registryStorage: f.registryStorage, guestStorage: f.guestStorage,
  });
  const flow = lifecycle(t, reloaded);
  await flow.start();
  reloaded.identity.setIdentity('authenticated', 'restored', session(now));
  await flow.reconcile();
  assert.equal(reloaded.calls.filter((call) => call.method === 'mergeGuestCart').length, 0);
  assert.equal(reloaded.calls.filter((call) => call.method === 'recover').length, 1);
  assert.equal(reloaded.recovery.fenced('local'), true);
});
test('uncertain merge survives reload and resolves through GET only', async (t) => {
  const f = fixture(t, {
    mergeGuestCart: (...args) => {
      args.at(-1).onDispatch();
      throw new CommerceServiceError('COMMERCE_UNAVAILABLE', 0, true);
    },
  }, guest());
  await lifecycle(t, f).start();
  assert.equal(f.state.getState().commerce.operation.outcome, 'uncertain');
  f.controller.dispose();
  const loaded = fixture(t, { getOperation: () => mergeReceipt() }, {}, {
    registryStorage: f.registryStorage, guestStorage: f.guestStorage,
  });
  await lifecycle(t, loaded).start();
  assert.equal(loaded.calls.filter((call) => call.method === 'recover').length, 1);
  assert.equal(loaded.calls.filter((call) => call.method === 'mergeGuestCart').length, 0);
  assert.equal(loaded.guestStorage.value.data.cart.length, 0);
});
test('ordinary uncertain operation survives reload without replay or replacing its ID', async (t) => {
  const f = fixture(t, {
    addCartEntry: (...args) => {
      args.at(-1).onDispatch();
      throw new CommerceServiceError('COMMERCE_UNAVAILABLE', 0, true);
    },
  });
  await f.activate();
  await f.controller.addCartEntry(input, operationId);
  f.controller.dispose();
  const loaded = fixture(t, {}, {}, { registryStorage: f.registryStorage });
  await loaded.activate();
  const result = await loaded.controller.recoverPendingOperation();
  assert.equal(result.operationId, operationId);
  assert.equal(result.outcome, 'committed');
  assert.equal(loaded.calls.some((call) => call.method === 'addCartEntry'), false);
});
test('prepared-before-dispatch crash and lookup 404 remain fenced indefinitely', async (t) => {
  const f = fixture(t);
  await f.activate();
  const original = {
    ...f.state.getState().commerce.owner,
    operationId,
    command: { kind: 'cart-add', input },
    originalRevision: 0,
    createdAt: now,
    phase: 'prepared',
    confirmedOutcome: null,
    guest: null,
  };
  delete original.authEpoch; delete original.generation;
  await f.recovery.prepare(original, () => true);
  f.controller.dispose();
  const loaded = fixture(
    t,
    { getOperation: () => { throw new CommerceServiceError('NOT_FOUND', 404); } },
    {},
    { registryStorage: f.registryStorage },
  );
  await loaded.activate();
  const result = await loaded.controller.recoverPendingOperation();
  await loaded.controller.refresh();
  assert.equal(result.outcome, 'uncertain');
  const pendingTicket = loaded.recovery.read(loaded.state.getState().commerce.owner);
  assert.equal(pendingTicket.operationId, operationId);
  await assert.rejects(loaded.controller.addCartEntry(input, otherId), { code: 'COMMERCE_NOT_READY' });
});
test('storage failure before dispatch refuses mutation without losing guest intent', async (t) => {
  const f = fixture(t, {}, guest());
  await f.activate();
  f.registryStorage.setItem = () => { throw new Error('Synthetic storage failure'); };
  const result = await f.controller.mergeGuestCart(operationId);
  assert.equal(result.outcome, 'rejected');
  assert.equal(f.calls.some((call) => call.method === 'mergeGuestCart'), false);
  assert.equal(f.guestStorage.value.data.cart.length, 1);
  assert.equal(f.state.getState().commerce.recoveryStatus, 'unavailable');
});
test('whole-Cart divergence preserves every current item plus Wishlist and saved entries', async (t) => {
  const gate = deferred();
  const f = fixture(t, {
    mergeGuestCart: (...args) => {
      args.at(-1).onDispatch();
      return gate.promise;
    },
  }, guest());
  await f.activate();
  const pending = f.controller.mergeGuestCart(operationId);
  await tick();
  const newer = {
    ...f.guestStorage.value.data,
    cart: [...f.guestStorage.value.data.cart, { productId: 'other', quantity: 1 }],
    wishlistIds: ['newer'],
    savedForLater: [{ productId: 'saved', quantity: 1 }],
  };
  f.setStorage({ status: 'success', data: newer });
  gate.resolve(mergeReceipt());
  const result = await pending;
  assert.equal(result.outcome, 'committed');
  assert.equal(result.cleanup, 'reconciliation-required');
  assert.deepEqual(f.guestStorage.value.data, newer);
  assert.equal(f.recovery.fenced('local'), true);
});
test('a foreign customer cannot adopt an unresolved merge or admit automatic merging', async (t) => {
  const f = fixture(t, { mergeGuestCart: () => { throw new CommerceServiceError('COMMERCE_UNAVAILABLE', 0, true); } }, guest());
  await lifecycle(t, f).start();
  f.controller.dispose();
  const other = fixture(t, {}, {}, {
    customerId: otherId, registryStorage: f.registryStorage, guestStorage: f.guestStorage,
  });
  await lifecycle(t, other).start();
  assert.equal(other.calls.some((call) => ['recover', 'mergeGuestCart'].includes(call.method)), false);
  assert.equal(other.recovery.read(other.state.getState().commerce.owner), null);
  assert.equal(other.state.getState().commerce.recoveryStatus, 'pending');
});
