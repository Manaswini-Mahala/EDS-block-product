/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createPaymentService from '../scripts/services/payment-service.js';
import configuration from '../scripts/config/payment.js';
import createRecovery from '../scripts/services/payment-recovery-service.js';
import createWorkflow from '../scripts/checkout/payment-workflow.js';
import createCommands from '../scripts/state/internal/payment-commands.js';
import { selectAccountCartCheckout, selectCommerceReadiness } from '../scripts/selectors/commerce-selectors.js';
import { initialCommerceLifecycle } from '../scripts/config/commerce.js';
import { createOrderContext } from '../scripts/controllers/order-context.js';
import {
  customerId, submissionId, paymentInput, customerResult, purchasedLines, recoveryKey,
  recoveryRaw, verifiedAuthState,
} from './customer-payment-fixtures.mjs';

const entryId = '33333333-3333-4333-8333-333333333333';
function accountInput() {
  const { items, ...financial } = paymentInput();
  return {
    ...financial,
    version: 2,
    cart: {
      revision: 4,
      entries: [{
        entryId, productId: 'P001', variantId: null, quantity: 2,
      }],
    },
  };
}
function accountResult(status = 'successful') {
  let cartStatus = 'released';
  if (status === 'successful') cartStatus = 'reconciled';
  else if (['processing', 'unknown'].includes(status)) cartStatus = 'reserved';
  return {
    ...customerResult(status),
    cart: {
      mode: 'account-cart',
      status: cartStatus,
      admittedRevision: 4,
      reservationRevision: 5,
      resolvedRevision: ['processing', 'unknown'].includes(status) ? null : 6,
    },
  };
}
function serviceFixture(response = accountResult(), enabled = true) {
  const calls = [];
  const service = createPaymentService({
    configuration: { ...configuration, accountCartEnabled: enabled },
    origin: () => 'http://localhost:4191',
    fetchImpl: async (url, options) => {
      calls.push({ url, ...options });
      const value = url.endsWith('/csrf')
        ? { csrfToken: 'a'.repeat(43), expiresAt: Date.now() + 300000 } : response;
      let body = value;
      if (!url.endsWith('/csrf')) {
        const { cart, ...payment } = value;
        body = { payment, cart };
      }
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: {
          'Content-Type': 'application/json', 'X-EDS-Customer-Id': customerId,
        },
      });
    },
  });
  return { service, calls, options: { customerId, canDispatch: () => true } };
}
function workflowFixture({
  status = 'successful', refresh = async () => {}, submit, discover,
} = {}) {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  let current = true;
  const recovery = createRecovery({
    source: 'local',
    customerId,
    isCurrent: () => current,
    getStorage: () => storage,
  });
  const calls = { submits: 0, checks: [], refreshes: 0 };
  const workflow = createWorkflow({
    source: 'local',
    mode: 'account-cart',
    recovery,
    createSubmissionId: () => submissionId,
    submitPayment: async (payment, id, options) => {
      options.onPrepared(purchasedLines, 4);
      assert.equal(options.onDispatch(), true);
      assert.equal(JSON.parse(values.get(recoveryKey())).purchasedLines, null);
      calls.submits += 1;
      return submit ? submit() : accountResult(status);
    },
    checkPaymentSubmission: async (id, options) => {
      calls.checks.push({ id, mode: options.mode });
      return accountResult(status);
    },
    discoverPaymentSubmission: async () => (discover ? discover() : null),
    clearPurchasedCartOnce: () => assert.fail('Account payment must never subtract browser quantities'),
    refreshAccountCart: async (isCurrent) => {
      assert.equal(isCurrent(), true);
      calls.refreshes += 1;
      await refresh();
    },
  });
  return {
    workflow,
    recovery,
    values,
    storage,
    calls,
    retire: () => { current = false; workflow.retire(); },
  };
}
const owner = { isCurrent: () => true, authorizeSubmission: () => true };

test('account payment uses exact full-Cart IDs/revision, fresh CSRF and credentialed existing endpoint', async () => {
  const f = serviceFixture();
  const result = await f.service.submitCartOrder(accountInput(), submissionId, f.options);
  assert.deepEqual(result, accountResult());
  assert(Object.isFrozen(result.cart));
  assert.deepEqual(
    f.calls.map((call) => new URL(call.url).pathname),
    ['/v1/customer/auth/csrf', '/v1/customer/cart-orders'],
  );
  assert.deepEqual(JSON.parse(f.calls[1].body), accountInput());
  assert.equal(f.calls[1].headers['Idempotency-Key'], submissionId);
  assert.equal(f.calls[1].credentials, 'include');
});
test('disabled account admission and malformed/reassigned entries never dispatch', async () => {
  const disabled = serviceFixture(accountResult(), false);
  await assert.rejects(
    disabled.service.submitCartOrder(accountInput(), submissionId, disabled.options),
    { code: 'PAYMENT_DISABLED' },
  );
  assert.equal(disabled.calls.length, 0);
  const f = serviceFixture();
  for (const cart of [
    { revision: -1, entries: accountInput().cart.entries },
    { revision: 4, entries: [] },
    { revision: 4, entries: [accountInput().cart.entries[0], accountInput().cart.entries[0]] },
    { revision: 4, entries: [{ ...accountInput().cart.entries[0], reservedQuantity: 1 }] },
  ]) {
    await assert.rejects(
      f.service.submitCartOrder({ ...accountInput(), cart }, submissionId, f.options),
      { code: 'INVALID_DATA' },
    );
  }
  assert.equal(f.calls.length, 0);
});
test('account results reject mismatched revision and incompatible reservation/settlement provenance', async () => {
  for (const cart of [
    { ...accountResult().cart, admittedRevision: 3, reservationRevision: 4 },
    { ...accountResult().cart, status: 'reserved' },
    { ...accountResult().cart, resolvedRevision: null },
    { mode: 'legacy', status: 'not-applicable' },
  ]) {
    const f = serviceFixture({ ...accountResult(), cart });
    await assert.rejects(
      f.service.submitCartOrder(accountInput(), submissionId, f.options),
      { code: 'INVALID_DATA', uncertain: true },
    );
  }
});
test('mode-bound tickets preserve v2 legacy records and recover v3 without private Cart snapshots', () => {
  const f = workflowFixture();
  f.values.set(recoveryKey(), recoveryRaw());
  assert.equal(f.recovery.read().ticket.version, 2);
  assert.equal(
    f.recovery.remember(entryId, null, { mode: 'account-cart', cartRevision: 4 }).ticket.submissionId,
    submissionId,
  );
  f.recovery.acknowledge(f.recovery.read().ticket);
  const saved = f.recovery.remember(submissionId, purchasedLines, { mode: 'account-cart', cartRevision: 4 });
  assert.deepEqual(JSON.parse(f.values.get(recoveryKey())), {
    version: 3,
    source: 'local',
    customerId,
    submissionId,
    purchasedLines: null,
    mode: 'account-cart',
    cartRevision: 4,
  });
  const restored = createRecovery({
    source: 'local',
    customerId,
    isCurrent: () => true,
    getStorage: () => f.storage,
  });
  assert.deepEqual(restored.read().ticket, saved.ticket);
  f.retire();
  assert.equal(f.recovery.read().status, 'unauthorized');
  assert(f.values.has(recoveryKey()));
});
test('successful account payment stays successful after failed refresh and retains original evidence', async () => {
  const f = workflowFixture({ refresh: async () => { throw new Error('Synthetic offline'); } });
  const result = await f.workflow.recoverOrSubmitPayment(paymentInput().payment, owner);
  assert.equal(result.kind, 'successful');
  assert.equal(result.cart, 'pending');
  assert.equal(result.recovery, 'retained');
  assert.equal(f.calls.submits, 1);
  await f.workflow.recoverOrSubmitPayment(paymentInput().payment, owner);
  assert.equal(f.calls.submits, 1);
  assert.deepEqual(f.calls.checks, [{ id: submissionId, mode: 'account-cart' }]);
});
test('confirmed account payment refreshes and Confirmation retires the ticket without browser cleanup', async () => {
  const f = workflowFixture();
  const result = await f.workflow.recoverOrSubmitPayment(paymentInput().payment, owner);
  assert.equal(result.cart, 'reconciled');
  assert(f.values.has(recoveryKey()));
  const confirmed = await f.workflow.reconcileCompletedOrder(result.order, () => true);
  assert.equal(confirmed.recovery, 'cleared');
  assert.equal(f.calls.refreshes, 2);
});
test('uncertain reload recovery uses the original account ID and never replays a mutation', async () => {
  const f = workflowFixture({
    status: 'unknown',
    submit: () => {
      throw Object.assign(new Error('Synthetic lost response'), { code: 'PAYMENT_UNAVAILABLE', uncertain: true });
    },
  });
  assert.equal((await f.workflow.recoverOrSubmitPayment(paymentInput().payment, owner)).kind, 'unknown');
  assert.equal((await f.workflow.checkPendingPayment(owner)).kind, 'unknown');
  assert.equal(f.calls.submits, 1);
  assert.equal(f.calls.refreshes, 0);
  assert.deepEqual(f.calls.checks, [{ id: submissionId, mode: 'account-cart' }]);
});
test('released reservations refresh before clearing a rejected payment ticket without automatic retry', async () => {
  for (const status of ['failed', 'timed_out']) {
    const f = workflowFixture({ status });
    const result = await f.workflow.recoverOrSubmitPayment(paymentInput().payment, owner);
    assert.equal(result.kind, status);
    assert.equal(f.calls.submits, 1);
    assert.equal(f.calls.refreshes, 1);
    assert.equal(f.recovery.read().ticket, null);
  }
});
test('failed reservation refresh retains recovery and a repeat action is GET-only', async () => {
  const f = workflowFixture({
    status: 'failed',
    refresh: async () => { throw new Error('Synthetic unavailable Cart'); },
  });
  const result = await f.workflow.recoverOrSubmitPayment(paymentInput().payment, owner);
  assert.equal(result.kind, 'recovery_failed');
  assert.equal(result.code, 'ACCOUNT_CART_REFRESH_REQUIRED');
  assert(f.values.has(recoveryKey()));
  await f.workflow.recoverOrSubmitPayment(paymentInput().payment, owner);
  assert.equal(f.calls.submits, 1);
  assert.deepEqual(f.calls.checks, [{ id: submissionId, mode: 'account-cart' }]);
});
test('malformed account recovery, foreign ownership and coercible versions fail closed without replacement', () => {
  for (const change of [
    { version: '3' }, { version: '2' }, { customerId: entryId }, { source: 'dummyjson' },
    { cartRevision: -1 }, { purchasedLines }, { mode: 'legacy' }, { profile: {} },
  ]) {
    const f = workflowFixture();
    f.recovery.remember(submissionId, null, { mode: 'account-cart', cartRevision: 4 });
    const bad = JSON.stringify({ ...JSON.parse(f.values.get(recoveryKey())), ...change });
    f.values.set(recoveryKey(), bad);
    assert.equal(f.recovery.read().status, 'invalid-data');
    assert.equal(
      f.recovery.remember(entryId, null, { mode: 'account-cart', cartRevision: 4 }).ticket,
      null,
    );
    assert.equal(f.values.get(recoveryKey()), bad);
  }
});
test('account ticket cannot recover through a legacy result or trigger guest cleanup after mode changes', async () => {
  const f = workflowFixture();
  f.recovery.remember(submissionId, null, { mode: 'account-cart', cartRevision: 4 });
  const workflow = createWorkflow({
    source: 'local',
    mode: 'legacy',
    recovery: f.recovery,
    checkPaymentSubmission: async () => customerResult(),
    clearPurchasedCartOnce: () => assert.fail('Mismatched provenance must not clean guest Cart'),
  });
  const result = await workflow.checkPendingPayment(owner);
  assert.equal(result.kind, 'recovery_failed');
  assert.equal(result.code, 'INVALID_DATA');
  assert(f.values.has(recoveryKey()));
});
test('retired account owner discards a late successful result without refreshing or removing evidence', async () => {
  const pending = Promise.withResolvers();
  const f = workflowFixture({ submit: () => pending.promise });
  const payment = f.workflow.recoverOrSubmitPayment(paymentInput().payment, owner);
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(f.calls.submits, 1);
  f.retire();
  pending.resolve(accountResult());
  assert.equal((await payment).kind, 'retired');
  assert.equal(f.calls.refreshes, 0);
  assert(f.values.has(recoveryKey()));
});
test('account GET recovery remains available with admission disabled and never requests CSRF', async () => {
  const f = serviceFixture(accountResult(), false);
  assert.deepEqual(await f.service.getCartSubmission(submissionId, f.options), accountResult());
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].method, 'GET');
  assert.equal(new URL(f.calls[0].url).pathname, `/v1/customer/cart-submissions/${submissionId}`);
});
test('denied durable account ticket persistence prevents dispatch and retains no private snapshot', async () => {
  const recovery = createRecovery({
    source: 'local',
    customerId,
    isCurrent: () => true,
    getStorage: () => ({
      getItem: () => null,
      setItem: () => { throw new Error('Synthetic denied storage'); },
      removeItem() {},
    }),
  });
  let submits = 0;
  const workflow = createWorkflow({
    source: 'local',
    mode: 'account-cart',
    recovery,
    createSubmissionId: () => submissionId,
    discoverPaymentSubmission: async () => null,
    submitPayment: async (payment, id, options) => {
      options.onPrepared(purchasedLines, 4);
      if (!options.onDispatch()) {
        throw Object.assign(new Error('Synthetic prevented admission'), { code: 'PAYMENT_DISABLED' });
      }
      submits += 1;
      return accountResult();
    },
  });
  const result = await workflow.recoverOrSubmitPayment(paymentInput().payment, owner);
  assert.equal(result.kind, 'blocked');
  assert.equal(result.code, 'RECOVERY_STORAGE_REQUIRED');
  assert.equal(submits, 0);
});
test('lost account tickets use GET-discovered provenance without generating a new submission', async () => {
  const f = workflowFixture({ status: 'unknown', discover: async () => accountResult('unknown') });
  assert.equal((await f.workflow.recoverOrSubmitPayment(paymentInput().payment, owner)).kind, 'unknown');
  assert.equal(f.calls.submits, 0);
  assert.equal(f.recovery.read().ticket.mode, 'account-cart');
  assert.equal(f.recovery.read().ticket.cartRevision, null);
});
test('account checkout and mutation selectors reject reservations, recovery and unknown payments', () => {
  const state = {
    commerce: {
      ...initialCommerceLifecycle(),
      mode: 'account',
      status: 'ready',
      owner: {
        customerId, authEpoch: 1, generation: 1, source: 'local',
      },
      backendRevision: 4,
    },
    cart: [{
      entryId, productId: 'P001', quantity: 2, reservedQuantity: 0,
    }],
  };
  assert.equal(selectAccountCartCheckout(state), false);
  assert.equal(selectAccountCartCheckout(state, true), true);
  const reserved = { ...state, cart: [{ ...state.cart[0], reservedQuantity: 1 }] };
  assert.equal(selectAccountCartCheckout(reserved, true), false);
  assert.equal(selectAccountCartCheckout({ ...state, commerce: { ...state.commerce, recoveryStatus: 'unresolved' } }, true), false);
  assert.equal(selectCommerceReadiness({ ...state, payment: { status: 'unknown' } }).canMutate, false);
  const stale = { ...state, commerce: { ...state.commerce, stale: true } };
  assert.equal(selectCommerceReadiness(stale).canMutate, false);
});
test('account commands coalesce one ID and reject another admission while payment is unresolved', async () => {
  let state = { payment: { status: 'idle' } };
  const pending = Promise.withResolvers();
  let calls = 0;
  const commands = createCommands({
    getState: () => state,
    canSubmitCart: () => true,
    getCustomerAccess: () => ({ customerId, epoch: 1, isCurrent: () => true }),
    resolveSourceSelection: () => ({ source: 'local', explicit: true }),
    publishPayment: (payment) => { state = { payment }; return state; },
  });
  const service = { submitCartOrder: () => { calls += 1; return pending.promise; } };
  const first = commands.submitPayment(accountInput(), submissionId, { service });
  assert.equal(commands.submitPayment(accountInput(), submissionId, { service }), first);
  await assert.rejects(
    commands.submitPayment(accountInput(), entryId, { service }),
    { code: 'PAYMENT_UNRESOLVED' },
  );
  pending.resolve(accountResult('unknown'));
  await first;
  await assert.rejects(
    commands.submitPayment(accountInput(), submissionId, { service }),
    { code: 'PAYMENT_UNRESOLVED' },
  );
  assert.equal(calls, 1);
});
test('Confirmation failed refresh preserves successful status and marks account Cart stale/non-mutable', async () => {
  const f = workflowFixture();
  f.recovery.remember(submissionId, null, { mode: 'account-cart', cartRevision: 4 });
  const identity = verifiedAuthState();
  const commerce = {
    ...initialCommerceLifecycle(),
    mode: 'account',
    status: 'ready',
    source: 'local',
    owner: {
      customerId, authEpoch: identity.getSnapshot().epoch, generation: 1, source: 'local',
    },
  };
  let state = { commerce, payment: { status: 'successful' } };
  const context = createOrderContext({
    authentication: identity,
    route: {
      status: 'selected',
      implemented: true,
      step: 'order-confirmation',
      source: 'local',
      orderId: accountResult().orderId,
    },
    paymentRecovery: f.recovery,
    commerceController: { refresh: async () => { throw new Error('Synthetic unavailable'); } },
    state: {
      getState: () => state,
      checkPaymentSubmission: async () => accountResult(),
      setCommerceLoading: () => { state = { ...state, commerce: { ...commerce, stale: true, status: 'loading' } }; },
      setCommerceFailure: () => { state = { ...state, commerce: { ...state.commerce, stale: true, status: 'unavailable' } }; },
      clearPurchasedCartOnce: () => assert.fail('Browser subtraction is forbidden'),
    },
  });
  const result = await context.reconcileCompletedOrder(accountResult().order, () => true);
  assert.equal(result.cart, 'pending');
  assert.equal(state.payment.status, 'successful');
  assert.equal(state.commerce.stale, true);
  assert.equal(selectCommerceReadiness(state).canMutate, false);
  assert(f.values.has(recoveryKey()));
});
