/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createWorkflow from '../scripts/checkout/payment-workflow.js';
import createRecovery from '../scripts/services/payment-recovery-service.js';
import { customerId, submissionId, purchasedLines, recoveryKey, recoveryRaw, customerResult } from './customer-payment-fixtures.mjs';

const nextId = '33333333-3333-4333-8333-333333333333';
const payment = { method: 'card', outcome: 'success' };
const owner = (overrides = {}) => ({ isCurrent: () => true, authorizeSubmission: () => true, ...overrides });
const error = (code, uncertain = false) => Object.assign(new Error(code), { code, uncertain });
const result = (id = submissionId, status = 'successful') => ({ ...customerResult(status), submissionId: id });
function fixture({ check, discover = async () => null, submit, reconcile = () => true, changed = () => {},
  storageDenied = false } = {}) {
  const values = new Map();
  let current = true;
  const recovery = createRecovery({ source: 'local', customerId, isCurrent: () => current,
    getStorage: () => {
      if (storageDenied) throw new Error('Storage denied');
      return { getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
    } });
  const calls = { submissions: [], checks: [], discoveries: 0, reconciliations: [] };
  const workflow = createWorkflow({
    source: 'local', recovery, createSubmissionId: () => nextId,
    discoverPaymentSubmission: async () => { calls.discoveries += 1; return discover(); },
    checkPaymentSubmission: async (id) => { calls.checks.push(id); return check ? check(id) : result(id); },
    submitPayment: async (choice, id, options) => {
      options.onPrepared(purchasedLines);
      if (!options.canSubmit() || !options.onDispatch()) throw error('PAYMENT_SUPERSEDED');
      calls.submissions.push({ choice, id });
      return submit ? submit(choice, id, options) : result(id);
    },
    clearPurchasedCartOnce: (...args) => { calls.reconciliations.push(args); return reconcile(...args); },
    onRecoveryChange: changed,
  });
  return { workflow, recovery, calls, values, retire: () => { current = false; workflow.retire(); } };
}

test('explicit new payment discovers unresolved work first and persists original lines before one dispatch', async () => {
  const f = fixture();
  const outcome = await f.workflow.recoverOrSubmitPayment(payment, owner());
  assert.equal(outcome.kind, 'successful');
  assert.equal(outcome.cart, 'reconciled');
  assert.equal(outcome.recovery, 'retained');
  assert.equal(f.calls.discoveries, 1);
  assert.equal(f.calls.submissions.length, 1);
  assert.equal(f.values.get(recoveryKey()), recoveryRaw(nextId));
  assert.deepEqual(f.calls.reconciliations[0][1], purchasedLines);
  const confirmed = await f.workflow.reconcileCompletedOrder(outcome.order, () => true);
  assert.equal(confirmed.recovery, 'cleared');
  assert.equal(f.values.has(recoveryKey()), false);
});

test('compatible reentrant callers coalesce and conflicting payment methods cannot inherit authorization', async () => {
  const gate = Promise.withResolvers();
  const f = fixture({ submit: () => gate.promise });
  const first = f.workflow.recoverOrSubmitPayment(payment, owner());
  const second = f.workflow.recoverOrSubmitPayment(payment, owner());
  assert.equal(first, second);
  assert.equal((await f.workflow.recoverOrSubmitPayment({ method: 'cod', outcome: 'success' }, owner())).code, 'PAYMENT_BUSY');
  gate.resolve(result(nextId));
  await first;
  assert.equal(f.calls.submissions.length, 1);
});

for (const status of ['processing', 'unknown', 'failed', 'timed_out', 'successful']) {
  test(`saved ${status} recovery is GET-only and never resubmits in the same action`, async () => {
    const f = fixture({ check: (id) => result(id, status) });
    f.values.set(recoveryKey(), recoveryRaw());
    const outcome = await f.workflow.recoverOrSubmitPayment(payment, owner({
      authorizeSubmission: () => assert.fail('Recovery does not authorize another POST'),
    }));
    assert.equal(outcome.kind, status);
    assert.equal(f.calls.submissions.length, 0);
    assert.equal(f.calls.discoveries, 0);
    assert.equal(f.values.has(recoveryKey()), !['failed', 'timed_out'].includes(status));
  });
}

for (const code of ['NOT_FOUND', 'REQUEST_TIMEOUT', 'PAYMENT_UNAVAILABLE', 'INVALID_SESSION']) {
  test(`recovery ${code} is not evidence of failure and retains the reference`, async () => {
    const f = fixture({ check: () => { throw error(code); } });
    f.values.set(recoveryKey(), recoveryRaw());
    const outcome = await f.workflow.recoverOrSubmitPayment(payment, owner());
    assert.equal(outcome.kind, 'recovery_failed');
    assert.equal(outcome.code, code);
    assert.equal(f.calls.submissions.length, 0);
    assert.equal(f.values.get(recoveryKey()), recoveryRaw());
  });
}

test('lost local references discover only the current owner/source lock without cart-cleanup authority', async () => {
  const f = fixture({ discover: async () => result(submissionId, 'unknown') });
  assert.equal((await f.workflow.recoverOrSubmitPayment(payment, owner())).kind, 'unknown');
  assert.equal(f.calls.submissions.length, 0);
  assert.equal(f.values.get(recoveryKey()), recoveryRaw(submissionId, null));
  const confirmed = await f.workflow.reconcileCompletedOrder(result().order, () => true);
  assert.equal(confirmed.cart, 'pending');
  assert.equal(f.calls.reconciliations.length, 0);
});

test('backend unresolved lock races replace only the rejected new reference with GET-discovered work, never POST again', async () => {
  let discovery = 0;
  const f = fixture({
    discover: async () => (++discovery === 1 ? null : result(submissionId, 'unknown')),
    submit: () => { throw error('PAYMENT_UNRESOLVED'); },
  });
  const outcome = await f.workflow.recoverOrSubmitPayment(payment, owner());
  assert.equal(outcome.kind, 'unknown');
  assert.equal(f.calls.submissions.length, 1);
  assert.equal(f.calls.discoveries, 2);
  assert.equal(f.values.get(recoveryKey()), recoveryRaw(submissionId, null));
});

test('null discovery is not a failed payment and read-only checks cannot start a payment', async () => {
  const f = fixture();
  assert.deepEqual(await f.workflow.checkPendingPayment({ isCurrent: () => true }),
    { kind: 'blocked', code: 'NO_SAVED_SUBMISSION' });
  assert.equal(f.calls.submissions.length, 0);
  assert.equal(f.calls.reconciliations.length, 0);
});

test('unavailable discovery and denied recovery persistence fail closed before provider dispatch', async () => {
  const offline = fixture({ discover: () => { throw error('PAYMENT_UNAVAILABLE'); } });
  assert.equal((await offline.workflow.recoverOrSubmitPayment(payment, owner())).kind, 'recovery_failed');
  assert.equal(offline.calls.submissions.length, 0);
  const denied = fixture({ storageDenied: true });
  assert.equal((await denied.workflow.recoverOrSubmitPayment(payment, owner())).kind, 'blocked');
  assert.equal(denied.calls.submissions.length, 0);
});

test('logout/customer switching after dispatch retires late success without cleanup or loss of the admitted reference', async () => {
  const gate = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const f = fixture({ submit: () => { entered.resolve(); return gate.promise; } });
  const request = f.workflow.recoverOrSubmitPayment(payment, owner());
  await entered.promise;
  f.retire();
  gate.resolve(result(nextId));
  assert.equal((await request).kind, 'retired');
  assert.equal(f.calls.reconciliations.length, 0);
  assert.equal(f.values.get(recoveryKey()), recoveryRaw(nextId));
  assert.equal(f.recovery.peek().ticket, null);
});

test('unknown transport results remain GET-only across repeated explicit actions', async () => {
  const f = fixture({ submit: () => { throw error('REQUEST_TIMEOUT', true); }, check: (id) => result(id, 'unknown') });
  assert.equal((await f.workflow.recoverOrSubmitPayment(payment, owner())).kind, 'unknown');
  assert.equal((await f.workflow.recoverOrSubmitPayment(payment, owner())).kind, 'unknown');
  assert.equal(f.calls.submissions.length, 1);
  assert.equal(f.values.has(recoveryKey()), true);
});

for (const [code, httpStatus] of [['ORDER_CHANGED', 409], ['MERCHANDISE_UNAVAILABLE', 409],
  ['FORBIDDEN', 403], ['PAYMENT_PROVIDER_UNAVAILABLE', 503]]) {
  test(`confirmed ${code} rejects admission and retires only the new reference without automatically retrying`, async () => {
    const f = fixture({ submit: () => { throw Object.assign(error(code, httpStatus >= 500), { httpStatus }); } });
    const outcome = await f.workflow.recoverOrSubmitPayment(payment, owner());
    assert.equal(outcome.kind, code === 'ORDER_CHANGED' ? 'review_required' : 'blocked');
    assert.equal(f.calls.submissions.length, 1);
    assert.equal(f.values.has(recoveryKey()), false);
    assert.equal(f.calls.reconciliations.length, 0);
  });
}

test('historical and mismatched Confirmation orders cannot touch cart without original owner/submission/line provenance', async () => {
  const f = fixture();
  assert.equal((await f.workflow.reconcileCompletedOrder(result().order, () => true)).cart, 'pending');
  f.values.set(recoveryKey(), recoveryRaw());
  const order = { ...result().order, lines: [{ ...result().order.lines[0], quantity: 1 }] };
  assert.equal((await f.workflow.reconcileCompletedOrder(order, () => true)).cart, 'pending');
  assert.equal(f.calls.reconciliations.length, 0);
  assert.equal(f.values.has(recoveryKey()), true);
});

test('Confirmation verifies submission/order binding before journal cleanup and preserves confirmed status on failure', async () => {
  const f = fixture({ check: () => { throw error('NOT_FOUND'); } });
  f.values.set(recoveryKey(), recoveryRaw());
  const completed = await f.workflow.reconcileCompletedOrder(result().order, () => true);
  assert.equal(completed.cart, 'pending');
  assert.equal(completed.order.orderId, result().order.orderId);
  assert.equal(f.calls.reconciliations.length, 0);
});
