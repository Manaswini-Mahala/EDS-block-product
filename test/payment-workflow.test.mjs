/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import createWorkflow from '../scripts/checkout/payment-workflow.js';
import createRecovery from '../scripts/services/payment-recovery-service.js';

const id = '11111111-1111-4111-8111-111111111111';
const nextId = '22222222-2222-4222-8222-222222222222';
const key = 'product-discovery.payment-submission.v1.local';
const payment = { method: 'card', outcome: 'success' };
const order = { orderId: 'completed-order', source: 'local', lines: [{ productId: 'P001', quantity: 1 }] };
const result = (submissionId = id, status = 'successful') => ({
  submissionId, status, orderId: status === 'successful' ? order.orderId : null,
  ...(status === 'successful' ? { order } : {}),
});
const owner = (overrides = {}) => ({ isCurrent: () => true, authorizeSubmission: () => true, ...overrides });
const error = (code, uncertain = false) => Object.assign(new Error(code), { code, uncertain });

function fixture({
  check, submit, reconcile = () => true, changed = () => {},
  storageDenied = false, createSubmissionId = () => nextId,
} = {}) {
  const values = new Map();
  let removeDenied = false;
  const recovery = createRecovery({ source: 'local', getStorage: () => {
    if (storageDenied) throw new Error('Storage denied');
    return {
      getItem: (name) => values.get(name) ?? null,
      setItem: (name, value) => values.set(name, value),
      removeItem: (name) => {
        if (removeDenied) throw new Error('Denied');
        values.delete(name);
      },
    };
  } });
  const calls = { submissions: [], checks: [], reconciliations: [] };
  const workflow = createWorkflow({
    source: 'local', recovery, createSubmissionId,
    checkPaymentSubmission: async (value) => {
      calls.checks.push(value);
      return check ? check(value) : result(value);
    },
    submitPayment: async (choice, value, options) => {
      calls.submissions.push({ choice, value });
      return submit ? submit(choice, value, options) : result(value);
    },
    clearPurchasedCartOnce: (...args) => { calls.reconciliations.push(args); return reconcile(...args); },
    onRecoveryChange: changed,
  });
  return { workflow, recovery, calls, values, denyRemove: (value) => { removeDenied = value; } };
}

test('whole workflow registers ownership before reentrant publication and coalesces compatible callers', async () => {
  let nested;
  let setup;
  setup = fixture({ changed: () => {
    nested ??= setup.workflow.recoverOrSubmitPayment(payment, owner());
  } });
  const request = setup.workflow.recoverOrSubmitPayment(payment, owner());
  assert.equal((await request).kind, 'successful');
  assert.equal(nested, request);
  assert.equal(setup.calls.submissions.length, 1);
});

test('conflicting payment choices cannot inherit authorization or queue another POST', async () => {
  const gate = Promise.withResolvers();
  const setup = fixture({ submit: () => gate.promise });
  const request = setup.workflow.recoverOrSubmitPayment(payment, owner());
  const rejected = await setup.workflow.recoverOrSubmitPayment({ method: 'cod', outcome: 'success' }, owner({
    authorizeSubmission: () => assert.fail('Conflicting owner was authorized'),
  }));
  assert.deepEqual(rejected, { kind: 'blocked', code: 'PAYMENT_BUSY' });
  gate.resolve(result(nextId));
  await request;
  assert.equal(setup.calls.submissions.length, 1);
});

test('successful recovery needs neither new-payment authorization nor a second POST', async () => {
  const setup = fixture();
  setup.values.set(key, id);
  const completed = await setup.workflow.recoverOrSubmitPayment(payment, owner({
    authorizeSubmission: () => assert.fail('Recovery must bypass new-payment input validation'),
  }));
  assert.equal(completed.kind, 'successful');
  assert.equal(completed.origin, 'recovered');
  assert.equal(completed.cart, 'reconciled');
  assert.equal(setup.calls.submissions.length, 0);
  assert.equal(setup.values.has(key), false);
});

for (const failure of ['cart', 'throw', 'acknowledgement']) {
  test(`successful payment remains recoverable after ${failure} cleanup failure`, async () => {
    let failed = true;
    const setup = fixture({ reconcile: () => {
      if (failed && failure === 'throw') throw new Error('Storage unavailable');
      return !failed || failure === 'acknowledgement';
    } });
    setup.values.set(key, id);
    setup.denyRemove(failure === 'acknowledgement');
    const first = await setup.workflow.recoverOrSubmitPayment(payment, owner());
    assert.equal(first.kind, 'successful');
    assert.equal(first.recovery, 'retained');
    assert.equal(first.cart, failure === 'acknowledgement' ? 'reconciled' : 'pending');
    assert.equal(setup.values.get(key), id);
    failed = false;
    setup.denyRemove(false);
    const retry = await setup.workflow.recoverOrSubmitPayment(payment, owner());
    assert.equal(retry.kind, 'successful');
    assert.equal(retry.recovery, 'cleared');
    assert.equal(setup.calls.submissions.length, 0);
  });
}

for (const status of ['processing', 'unknown', 'failed', 'timed_out']) {
  test(`recovery preserves ${status} retry decisions`, async () => {
    const setup = fixture({ check: () => result(id, status) });
    setup.values.set(key, id);
    const outcome = await setup.workflow.recoverOrSubmitPayment(payment, owner());
    assert.equal(outcome.kind, status === 'processing' ? 'processing'
      : status === 'unknown' ? 'review_required' : 'successful');
    assert.equal(setup.calls.submissions.length, ['failed', 'timed_out'].includes(status) ? 1 : 0);
    if (status === 'unknown') {
      assert.equal(outcome.code, 'RECOVERED_UNKNOWN');
      assert.equal(setup.values.has(key), false);
    }
    if (status === 'processing') assert.equal(setup.values.get(key), id);
  });
}

for (const status of ['failed', 'timed_out']) {
  for (const origin of ['submitted', 'recovered']) {
    test(`storage-denied ${origin} ${status} permits only a newly authorized attempt`, async () => {
      let generated = 0;
      let submitted = 0;
      const setup = fixture({
        storageDenied: true,
        createSubmissionId: () => [id, nextId][generated++],
        submit: (choice, value) => {
          submitted += 1;
          return result(value, submitted === 1 ? (origin === 'recovered' ? 'unknown' : status) : 'successful');
        },
        check: (value) => result(value, value === id ? status : 'successful'),
      });
      const first = await setup.workflow.recoverOrSubmitPayment(payment, owner());
      assert.equal(first.kind, origin === 'recovered' ? 'unknown' : status);
      assert.equal(setup.recovery.peek().durable, false);
      const blocked = await setup.workflow.recoverOrSubmitPayment(payment, owner({
        authorizeSubmission: () => false,
      }));
      assert.equal(blocked.kind, 'blocked');
      assert.equal(setup.calls.submissions.length, 1);
      assert.deepEqual(setup.calls.checks, origin === 'recovered' ? [id] : []);
      assert.equal(setup.recovery.peek().ticket, null);
      const retry = await setup.workflow.recoverOrSubmitPayment(payment, owner());
      assert.equal(retry.kind, 'successful');
      assert.deepEqual(setup.calls.submissions.map(({ value }) => value), [id, nextId]);
      assert.equal(retry.recovery, 'retained');
      assert.equal(setup.recovery.peek().ticket.submissionId, nextId);
      const recovered = await setup.workflow.recoverOrSubmitPayment(payment, owner({
        authorizeSubmission: () => assert.fail('Successful recovery must not authorize another payment'),
      }));
      assert.equal(recovered.kind, 'successful');
      assert.equal(recovered.origin, 'recovered');
      assert.equal(setup.calls.submissions.length, 2);
    });
  }
}

test('NOT_FOUND reuses the saved submission ID only with current authorization', async () => {
  const setup = fixture({ check: () => { throw error('NOT_FOUND'); } });
  setup.values.set(key, id);
  const blocked = await setup.workflow.recoverOrSubmitPayment(payment, owner({ authorizeSubmission: () => false }));
  assert.equal(blocked.kind, 'blocked');
  assert.equal(setup.calls.submissions.length, 0);
  await setup.workflow.recoverOrSubmitPayment(payment, owner());
  assert.equal(setup.calls.submissions[0].value, id);
});

for (const code of ['REQUEST_TIMEOUT', 'INVALID_DATA', 'SOURCE_MISMATCH']) {
  test(`lookup ${code} retains evidence and cannot become another payment`, async () => {
    const setup = fixture({ check: () => { throw error(code); } });
    setup.values.set(key, id);
    assert.equal((await setup.workflow.recoverOrSubmitPayment(payment, owner())).kind, 'recovery_failed');
    assert.equal(setup.values.get(key), id);
    assert.equal(setup.calls.submissions.length, 0);
  });
}

for (const mismatch of ['submission', 'order', 'source']) {
  test(`inconsistent recovered ${mismatch} cannot reconcile or acknowledge`, async () => {
    const invalid = { ...result(), ...(mismatch === 'submission' ? { submissionId: nextId } : {}),
      order: { ...order, ...(mismatch === 'order' ? { orderId: 'other' } : {}),
        ...(mismatch === 'source' ? { source: 'dummyjson' } : {}) } };
    const setup = fixture({ check: () => invalid });
    setup.values.set(key, id);
    assert.equal((await setup.workflow.recoverOrSubmitPayment(payment, owner())).kind, 'recovery_failed');
    assert.equal(setup.calls.reconciliations.length, 0);
    assert.equal(setup.values.get(key), id);
  });
}

test('detached owner cannot dispatch after asynchronous preparation; replacement must authorize itself', async () => {
  const gate = Promise.withResolvers();
  let current = true;
  const setup = fixture({ submit: async (choice, value, options) => {
    await gate.promise;
    if (!options.canSubmit()) throw error('PAYMENT_DISABLED');
    return result(value);
  } });
  const retired = setup.workflow.recoverOrSubmitPayment(payment, owner({ isCurrent: () => current }));
  await new Promise(setImmediate);
  current = false;
  let authorizations = 0;
  const replacement = setup.workflow.recoverOrSubmitPayment(payment, owner({
    authorizeSubmission: () => { authorizations += 1; return true; },
  }));
  gate.resolve();
  await retired;
  assert.equal((await replacement).kind, 'successful');
  assert.equal(authorizations, 0, 'replacement recovers the saved attempt instead of authorizing a new POST');
  assert.equal(setup.calls.submissions.length, 1);
});

test('a compatible replacement authorizes its own intent immediately before dispatch', async () => {
  const gate = Promise.withResolvers();
  let originalCurrent = true;
  let replacementCurrent = true;
  let replacementAuthorizations = 0;
  let dispatched = 0;
  const setup = fixture({ submit: async (choice, value, options) => {
    await gate.promise;
    if (!options.canSubmit()) throw error('PAYMENT_DISABLED');
    dispatched += 1;
    return result(value);
  } });
  const first = setup.workflow.recoverOrSubmitPayment(payment, owner({ isCurrent: () => originalCurrent }));
  await new Promise(setImmediate);
  const replacement = setup.workflow.recoverOrSubmitPayment({ outcome: 'success', method: 'card' }, owner({
    isCurrent: () => replacementCurrent,
    authorizeSubmission: () => { replacementAuthorizations += 1; return false; },
  }));
  assert.equal(first, replacement);
  originalCurrent = false;
  gate.resolve();
  assert.equal((await replacement).kind, 'blocked');
  assert.equal(dispatched, 0);
  assert.equal(replacementAuthorizations, 1);
  assert.equal(setup.values.get(key), nextId);
  replacementCurrent = false;
});

test('retirement during preparation prevents dispatch without replacement authorization', async () => {
  const gate = Promise.withResolvers();
  let current = true;
  let dispatched = 0;
  const setup = fixture({ submit: async (choice, value, options) => {
    await gate.promise;
    if (!options.canSubmit()) throw error('PAYMENT_DISABLED');
    dispatched += 1;
    return result(value);
  } });
  const request = setup.workflow.recoverOrSubmitPayment(payment, owner({ isCurrent: () => current }));
  await new Promise(setImmediate);
  current = false;
  gate.resolve();
  assert.equal((await request).kind, 'retired');
  assert.equal(dispatched, 0);
  assert.equal(setup.values.get(key), nextId);
});

test('retired successful operation retains evidence for a subsequent recovery', async () => {
  const gate = Promise.withResolvers();
  let current = true;
  const setup = fixture({ submit: () => gate.promise });
  const retired = setup.workflow.recoverOrSubmitPayment(payment, owner({ isCurrent: () => current }));
  await new Promise(setImmediate);
  current = false;
  setup.workflow.retire();
  gate.resolve(result(nextId));
  assert.equal((await retired).kind, 'successful');
  assert.equal(setup.calls.reconciliations.length, 0);
  assert.equal(setup.values.get(key), nextId);
  assert.equal((await setup.workflow.recoverOrSubmitPayment(payment, owner())).kind, 'successful');
  assert.equal(setup.calls.submissions.length, 1);
});

test('newer persisted evidence cannot be removed by an older successful operation', async () => {
  const gate = Promise.withResolvers();
  const setup = fixture({ submit: () => gate.promise });
  const request = setup.workflow.recoverOrSubmitPayment(payment, owner());
  await new Promise(setImmediate);
  setup.values.set(key, id);
  gate.resolve(result(nextId));
  assert.equal((await request).recovery, 'superseded');
  assert.equal(setup.calls.reconciliations.length, 0);
  assert.equal(setup.values.get(key), id);
});

test('Confirmation remains usable when optional marker lookup fails', async () => {
  const setup = fixture({ check: () => { throw new Error('Offline'); } });
  setup.values.set(key, id);
  const completed = await setup.workflow.reconcileCompletedOrder(order, () => true);
  assert.equal(completed.cart, 'reconciled');
  assert.equal(completed.recovery, 'retained');
  assert.equal(completed.cleanupCode, 'RECOVERY_UNAVAILABLE');
  assert.equal(setup.values.get(key), id);
  assert.equal(setup.calls.submissions.length, 0);
});

test('Confirmation retains recovery evidence when its cart reconciliation fails', async () => {
  const setup = fixture({ reconcile: () => false });
  setup.values.set(key, id);
  const completed = await setup.workflow.reconcileCompletedOrder(order, () => true);
  assert.equal(completed.cart, 'pending');
  assert.equal(completed.recovery, 'retained');
  assert.equal(setup.calls.checks.length, 0);
  assert.equal(setup.values.get(key), id);
});
test('Confirmation acknowledges only a verified submission mapping to the same order', async () => {
  const setup = fixture();
  setup.values.set(key, id);
  const completed = await setup.workflow.reconcileCompletedOrder(order, () => true);
  assert.equal(completed.recovery, 'cleared');
  assert.deepEqual(setup.calls.checks, [id]);
  assert.equal(setup.calls.submissions.length, 0);
});

for (const mismatch of ['order', 'source', 'submission', 'new-marker', 'retired']) {
  test(`Confirmation retains evidence on optional lookup ${mismatch}`, async () => {
    let current = true;
    let setup;
    setup = fixture({ check: () => {
      if (mismatch === 'new-marker') setup.values.set(key, nextId);
      if (mismatch === 'retired') current = false;
      return { ...result(),
        ...(mismatch === 'submission' ? { submissionId: nextId } : {}),
        ...(mismatch === 'order' ? { orderId: 'other-order', order: { ...order, orderId: 'other-order' } } : {}),
        ...(mismatch === 'source' ? { order: { ...order, source: 'dummyjson' } } : {}) };
    } });
    setup.values.set(key, id);
    const completed = await setup.workflow.reconcileCompletedOrder(order, () => current);
    assert.equal(completed.cart, 'reconciled');
    assert.equal(completed.recovery, 'retained');
    assert.equal(setup.values.get(key), mismatch === 'new-marker' ? nextId : id);
    assert.equal(setup.calls.submissions.length, 0);
  });
}
for (const changed of [false, true]) {
  test(`changed payable review (${changed ? 'exception' : 'result'}) never retries automatically`, async () => {
    const setup = fixture({ submit: () => {
      if (changed) throw error('ORDER_CHANGED');
      return { status: 'order_changed' };
    } });
    assert.equal((await setup.workflow.recoverOrSubmitPayment(payment, owner())).kind, 'review_required');
    assert.equal(setup.values.has(key), false);
    assert.equal(setup.calls.submissions.length, 1);
  });
}

test('uncertain submission retains evidence and recovers before another POST', async () => {
  const setup = fixture({ submit: () => { throw error('REQUEST_TIMEOUT', true); } });
  assert.equal((await setup.workflow.recoverOrSubmitPayment(payment, owner())).kind, 'unknown');
  assert.equal(setup.values.get(key), nextId);
  assert.equal((await setup.workflow.recoverOrSubmitPayment(payment, owner())).kind, 'successful');
  assert.equal(setup.calls.submissions.length, 1);
});
