/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { CommerceServiceError } from '../scripts/services/commerce-service.js';
import {
  fixture, snapshot, receipt, operationId, otherId, entryId, input, deferred, tick,
} from './commerce-controller-fixtures.mjs';

test('retirement settles a stalled read without awaiting a private service result', { timeout: 1000 }, async (t) => {
  const gate = deferred();
  const f = fixture(t, { readSnapshot: () => gate.promise });
  const pending = f.activate();
  await tick();
  f.controller.retire();
  await assert.rejects(pending, { code: 'COMMERCE_SUPERSEDED' });
  assert.equal(f.state.getState().commerce.mode, 'blocked');
  gate.resolve(snapshot());
  await tick();
  assert.equal(f.state.getState().cart.length, 0);
});

test('retirement settles a stalled dispatched mutation and rejects disposed activation', { timeout: 1000 }, async (t) => {
  const gate = deferred();
  const f = fixture(t, {
    addCartEntry: (...args) => {
      args.at(-1).onDispatch();
      return gate.promise;
    },
  });
  await f.activate();
  const pending = f.controller.addCartEntry(input, operationId);
  await tick();
  f.controller.dispose();
  await assert.rejects(pending, { code: 'COMMERCE_SUPERSEDED' });
  f.identity.setIdentity('anonymous', 'logout');
  assert.throws(() => f.controller.activateGuest('local'), { code: 'COMMERCE_SUPERSEDED' });
  gate.resolve(receipt());
  await tick();
  assert.equal(f.state.getState().commerce.owner, null);
  assert.equal(f.state.getState().cart.length, 0);
});

[
  ['addCartEntry', [input]],
  ['updateCartEntry', [entryId, { quantity: 2 }]],
  ['removeCartEntry', [entryId]],
  ['addWishlistEntry', [{ productId: 'P001' }]],
  ['removeWishlistEntry', [entryId]],
  ['saveCartEntry', [entryId]],
  ['restoreSavedEntry', [entryId]],
  ['removeSavedEntry', [entryId]],
].forEach(([method, args]) => {
  test(`${method} dispatches once with caller identity and authoritative revision`, async (t) => {
    const f = fixture(t);
    f.setSnapshot(snapshot(7));
    await f.activate();
    const result = await f.controller[method](...args, operationId);
    assert.equal(result.outcome, 'committed');
    assert.equal(result.refresh, 'succeeded');
    const calls = f.calls.filter((call) => call.method === method);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].args.slice(1, -1), args);
    assert.equal(calls[0].options.operationId, operationId);
    assert.equal(calls[0].options.revision, 7);
    assert.equal(f.state.getState().commerce.backendRevision, 8);
  });
});

test('construction does not activate commerce or fetch; compatible reads coalesce', async (t) => {
  const gate = deferred();
  const f = fixture(t, { readSnapshot: () => gate.promise });
  assert.equal(f.calls.length, 0);
  assert.equal(f.state.getState().commerce.mode, 'guest');
  const first = f.activate();
  const second = f.controller.refresh();
  await tick();
  assert.equal(f.calls.length, 1);
  gate.resolve(snapshot());
  assert.deepEqual(await first, await second);
});
test('a mismatched dispatched receipt cannot become a definitive rejected operation', async (t) => {
  const f = fixture(t, {
    addCartEntry: (...args) => {
      args.at(-1).onDispatch();
      return receipt(otherId);
    },
  });
  await f.activate();
  const result = await f.controller.addCartEntry(input, operationId);
  assert.equal(result.outcome, 'uncertain');
  assert.equal(result.failure.code, 'COMMERCE_RECOVERY_MISMATCH');
  assert.equal(result.operationId, operationId);
  await assert.rejects(f.controller.addCartEntry(input, otherId), { code: 'COMMERCE_NOT_READY' });
});
test('server-confirmed addition refreshes before publishing current Cart and uses latest revision', async (t) => {
  const f = fixture(t);
  await f.activate();
  const result = await f.controller.addCartEntry(input, operationId);
  assert.equal(result.outcome, 'committed');
  assert.equal(result.refresh, 'succeeded');
  assert.equal(f.state.getState().cart[0].quantity, 1);
  assert.equal(f.state.getState().commerce.backendRevision, 1);
  assert.equal(f.calls[1].options.revision, 0);
  await f.controller.addCartEntry(input, otherId);
  assert.equal(f.calls.findLast((call) => call.method === 'addCartEntry').options.revision, 1);
});
test('reentrant notification sees an installed operation slot and cannot dispatch twice', async (t) => {
  const f = fixture(t);
  await f.activate();
  const reentrant = [];
  const off = f.subscribe((state) => {
    if (state.commerce.operation?.outcome === 'pending') {
      reentrant.push(f.controller.addCartEntry(input, otherId).catch((error) => error.code));
    }
  });
  await f.controller.addCartEntry(input, operationId);
  off();
  assert.deepEqual(await Promise.all(reentrant), ['COMMERCE_OPERATION_IN_PROGRESS']);
  assert.equal(f.calls.filter((call) => call.method === 'addCartEntry').length, 1);
});
test('reads started before mutation cannot overwrite newer authoritative data', async (t) => {
  const old = deferred();
  let reads = 0;
  const f = fixture(t, {
    readSnapshot() {
      reads += 1;
      if (reads === 2) return old.promise;
      return reads === 1 ? snapshot(0) : snapshot(1, 2);
    },
    updateCartEntry(source, id, body, options) {
      options.onDispatch();
      const result = receipt(options.operationId, 'cart-update', 1);
      result.status = 200;
      result.body.entry.quantity = 2;
      result.body.items[0].previousQuantity = 1;
      result.body.items[0].resultingQuantity = 2;
      return result;
    },
  });
  await f.activate();
  const staleRead = f.controller.refresh();
  const caught = assert.rejects(staleRead);
  await tick();
  // The old read has made the state stale, so a mutation must be explicitly blocked.
  await assert.rejects(f.controller.updateCartEntry(entryId, { quantity: 2 }, operationId), {
    code: 'COMMERCE_NOT_READY',
  });
  f.controller.retire();
  old.resolve(snapshot(0));
  await caught;
  assert.equal(f.state.getState().commerce.mode, 'blocked');
});
test('mutation admission invalidates a scheduled read before it can publish loading or data', async (t) => {
  const f = fixture(t);
  await f.activate();
  const earlier = f.controller.refresh();
  const superseded = assert.rejects(earlier, { code: 'COMMERCE_SUPERSEDED' });
  const outcome = await f.controller.addCartEntry(input, operationId);
  await superseded;
  assert.equal(outcome.outcome, 'committed');
  assert.equal(f.state.getState().commerce.status, 'ready');
  assert.equal(f.state.getState().commerce.backendRevision, 1);
  assert.equal(f.calls.filter((call) => call.method === 'read').length, 2);
});
test('revision replacement after admission cannot dispatch a stale mutation or silently rebase', async (t) => {
  const f = fixture(t);
  await f.activate();
  const off = f.subscribe((state) => {
    if (state.commerce.operation?.outcome === 'pending' && state.commerce.backendRevision === 0) {
      f.commands.replaceAccountCommerce(state.commerce.owner, snapshot(1));
    }
  });
  const result = await f.controller.addCartEntry(input, operationId);
  off();
  assert.equal(result.outcome, 'rejected');
  assert.equal(result.failure.code, 'COMMERCE_REVISION_INVALID');
  assert.equal(result.originalRevision, 0);
  assert.equal(f.calls.filter((call) => call.method === 'addCartEntry').length, 0);
  assert.equal(f.state.getState().commerce.backendRevision, 1);
});
test('refresh during mutation shares post-operation refresh without duplicate reads', async (t) => {
  const gate = deferred();
  const f = fixture(t, {
    addCartEntry(source, body, options) {
      options.onDispatch();
      return gate.promise;
    },
  });
  await f.activate();
  const write = f.controller.addCartEntry(input, operationId);
  const read = f.controller.refresh();
  await tick();
  f.setSnapshot(snapshot());
  gate.resolve(receipt());
  assert.equal((await write).refresh, 'succeeded');
  assert.equal((await read).revision, 1);
  assert.equal(f.calls.filter((call) => call.method === 'read').length, 2);
});
test('committed outcome survives failed refresh and explicit refresh restores readiness', async (t) => {
  let fail = false;
  const f = fixture(t, {
    readSnapshot() {
      if (fail) throw new CommerceServiceError('COMMERCE_UNAVAILABLE');
      return snapshot();
    },
    addCartEntry(source, body, options) {
      options.onDispatch();
      fail = true;
      return receipt(operationId, 'cart-add', 2);
    },
  });
  await f.activate();
  const result = await f.controller.addCartEntry(input, operationId);
  assert.equal(result.outcome, 'committed');
  assert.equal(result.refresh, 'failed');
  assert.equal(f.state.getState().commerce.backendRevision, 1);
  assert.equal(f.state.getState().commerce.stale, true);
  await assert.rejects(f.controller.addCartEntry(input, otherId), { code: 'COMMERCE_NOT_READY' });
  fail = false;
  await f.controller.refresh();
  assert.equal(f.state.getState().commerce.operation.outcome, 'committed');
  assert.equal(f.state.getState().commerce.operation.refresh, 'succeeded');
});
test('durable business and revision rejections retain original receipts and refresh without replay', async (t) => {
  for (const code of ['COMMERCE_CONFLICT', 'COMMERCE_REVISION_CONFLICT']) {
    const f = fixture(t, {
      addCartEntry(source, body, options) {
        options.onDispatch();
        return {
          source,
          operationId,
          status: 409,
          revision: 0,
          outcome: 'rejected',
          body: {
            code, operationId, revision: 0, conflicts: [], warnings: [],
          },
        };
      },
    });
    await f.activate();
    const outcome = await f.controller.addCartEntry(input, operationId);
    assert.equal(outcome.outcome, 'rejected');
    assert.equal(outcome.receipt.body.code, code);
    assert.equal(outcome.refresh, 'succeeded');
    assert.equal(f.calls.filter((call) => call.method === 'addCartEntry').length, 1);
  }
});
test('non-dispatch rejection differs from uncertain capacity and storage failures', async (t) => {
  for (const uncertain of [false, true]) {
    const f = fixture(t, {
      addCartEntry() {
        throw new CommerceServiceError('COMMERCE_CAPACITY_UNAVAILABLE', 503, uncertain, 5);
      },
    });
    await f.activate();
    const result = await f.controller.addCartEntry(input, operationId);
    assert.equal(result.outcome, uncertain ? 'uncertain' : 'rejected');
    assert.equal(result.failure.retryAfter, 5);
    assert.equal(f.calls.filter((call) => call.method === 'read').length, 1);
  }
});
test('uncertain operation remains locked after lookup 404 and independent successful refresh', async (t) => {
  const f = fixture(t, {
    addCartEntry(source, body, options) {
      options.onDispatch();
      throw new CommerceServiceError('COMMERCE_UNAVAILABLE', 0, true);
    },
    getOperation() { throw new CommerceServiceError('NOT_FOUND', 404); },
  });
  await f.activate();
  const uncertain = await f.controller.addCartEntry(input, operationId);
  assert.equal(uncertain.outcome, 'uncertain');
  const recovered = await f.controller.recoverOperation(operationId, { kind: 'cart-add' });
  assert.equal(recovered.outcome, 'uncertain');
  await f.controller.refresh();
  assert.equal(f.state.getState().commerce.operation.outcome, 'uncertain');
  await f.controller.activateAccount('local');
  assert.equal(f.state.getState().commerce.operation.outcome, 'uncertain');
  assert.throws(() => f.commands.activateAccountCommerce('local'), {
    code: 'COMMERCE_ALREADY_ACTIVE',
  });
  await assert.rejects(f.controller.addCartEntry(input, otherId), { code: 'COMMERCE_NOT_READY' });
  assert.equal(f.calls.filter((call) => call.method === 'addCartEntry').length, 1);
});
test('unrelated ID, command, customer/source and historical receipt cannot clear uncertainty', async (t) => {
  let recovered = receipt(otherId);
  const f = fixture(t, {
    addCartEntry() {
      throw new CommerceServiceError('COMMERCE_UNAVAILABLE', 0, true);
    },
    getOperation() { return recovered; },
  });
  await f.activate();
  await f.controller.addCartEntry(input, operationId);
  await assert.rejects(f.controller.recoverOperation(otherId, { kind: 'cart-add' }), {
    code: 'COMMERCE_RECOVERY_MISMATCH',
  });
  await assert.rejects(f.controller.recoverOperation(operationId, { kind: 'restore' }), {
    code: 'COMMERCE_RECOVERY_MISMATCH',
  });
  for (const bad of [receipt(otherId), receipt(operationId, 'restore'),
    { ...receipt(), source: 'dummyjson' }, receipt(operationId, 'cart-add', 20)]) {
    recovered = bad;
    assert.equal((await f.controller.recoverOperation(operationId, { kind: 'cart-add' })).outcome, 'uncertain');
  }
  assert.equal(f.state.getState().commerce.operation.operationId, operationId);
});
test('matching GET-only recovery resolves uncertainty and refreshes authoritative commerce', async (t) => {
  const f = fixture(t, {
    addCartEntry() {
      throw new CommerceServiceError('COMMERCE_UNAVAILABLE', 0, true);
    },
  });
  await f.activate();
  await f.controller.addCartEntry(input, operationId);
  f.setSnapshot(snapshot());
  const result = await f.controller.recoverOperation(operationId, { kind: 'cart-add' });
  assert.equal(result.outcome, 'committed');
  assert.equal(result.refresh, 'succeeded');
  assert.equal(f.calls.filter((call) => call.method === 'addCartEntry').length, 1);
  assert.equal(f.calls.find((call) => call.method === 'recover').id, operationId);
});
test('identity retirement clears data immediately and rejects late private outcomes', async (t) => {
  const gate = deferred();
  const f = fixture(t, {
    addCartEntry(source, body, options) {
      options.onDispatch();
      return gate.promise;
    },
  });
  f.setSnapshot(snapshot());
  await f.activate();
  const pending = f.controller.addCartEntry(input, operationId);
  const rejected = assert.rejects(pending, { code: 'COMMERCE_SUPERSEDED' });
  await tick();
  f.identity.setIdentity('unknown', 'expired');
  assert.equal(f.state.getState().commerce.mode, 'blocked');
  assert.equal(f.state.getState().cart.length, 0);
  gate.resolve(receipt(operationId, 'cart-add', 2));
  await rejected;
});
test('401 or owner mismatch retires commerce without silently selecting guest mode', async (t) => {
  const f = fixture(t, { addCartEntry() { throw new CommerceServiceError('INVALID_SESSION', 401, true); } });
  await f.activate();
  await assert.rejects(f.controller.addCartEntry(input, operationId), { code: 'COMMERCE_SUPERSEDED' });
  assert.equal(f.state.getState().commerce.mode, 'blocked');
});
