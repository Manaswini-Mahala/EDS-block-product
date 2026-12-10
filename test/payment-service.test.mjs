/* eslint-env node */
/* eslint-disable no-await-in-loop, no-restricted-syntax */
import assert from 'node:assert/strict';
import test from 'node:test';
import createPaymentService from '../scripts/services/payment-service.js';
import config from '../scripts/config/payment.js';

export const attemptId = '11111111-1111-4111-8111-111111111111';
export const money = { currency: 'USD', fractionDigits: 2, minorUnits: 11800 };
export function attempt(overrides = {}) {
  return {
    attemptId,
    kind: 'razorpay-test',
    checkoutId: 'fictional-checkout',
    source: 'local',
    quoteId: 'fictional-quote',
    money,
    status: 'Pending',
    version: 1,
    createdAt: 1,
    updatedAt: 1,
    quoteExpiresAt: 100000,
    quoteExpired: false,
    localTimeoutReason: null,
    providerOrderStatus: null,
    paymentVerified: false,
    reconciliationRequired: true,
    retryAllowed: false,
    nextReconciliationAt: 0,
    successfulAttemptId: null,
    paymentAuthorization: null,
    provider: { orderId: 'order_fictional', keyId: 'rzp_test_fictional' },
    ...overrides,
  };
}
export function checkout(overrides = {}) {
  return {
    checkoutId: 'fictional-checkout',
    lifecycle: 'open',
    version: 1,
    predecessorId: null,
    createdAt: 0,
    completedAt: null,
    canComplete: false,
    canClose: true,
    replacementAvailable: false,
    paymentBlocked: false,
    manualReviewRequired: false,
    attempts: [],
    ...overrides,
  };
}
export function session(overrides = {}) {
  return {
    token: 'a'.repeat(64),
    expiresAt: 1000000,
    checkoutId: 'fictional-checkout',
    checkout: checkout(),
    singleUserLocalTest: true,
    attempts: [],
    ...overrides,
  };
}
export const response = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json' },
});
export function fixture(handler = () => response(attempt()), settings = {}) {
  const calls = [];
  const service = createPaymentService({
    origin: () => 'http://localhost:4191',
    now: () => 10,
    fetchImpl: async (url, init) => {
      calls.push({ url, ...init });
      return url.endsWith('/session') ? response(session()) : handler(url, init);
    },
    ...settings,
  });
  return { service, calls };
}

test('COD transport validates unpaid acceptance, strict contact scenarios and lost-response uncertainty', async () => {
  const accepted = attempt({ kind: 'cod-simulated', status: 'Successful', provider: null,
    reconciliationRequired: false, successfulAttemptId: attemptId });
  const input = { kind: 'cod-simulated', quoteId: 'fictional-quote', expectedMoney: money,
    cod: { contactCheck: 'pass' } };
  const { service, calls } = fixture(() => response(accepted));
  const result = await service.execute('createAttempt', input, { operationId: 'fictional-cod-operation' });
  assert.equal(result.data.kind, 'cod-simulated');
  assert.equal(result.data.paymentVerified, false);
  assert.deepEqual(JSON.parse(calls[1].body), input);
  for (const patch of [{ cod: { contactCheck: 'invalid' } }, { contact: { mobile: 'private' } }]) {
    await assert.rejects(service.execute('createAttempt', { ...input, ...patch },
      { operationId: 'fictional-cod-invalid' }), { code: 'INVALID_DATA' });
  }
  for (const patch of [{ paymentVerified: true }, { provider: attempt().provider }, { providerOrderStatus: 'paid' }]) {
    const invalid = fixture(() => response({ ...accepted, ...patch }));
    await assert.rejects(invalid.service.execute('getAttempt', { attemptId }), { code: 'INVALID_DATA' });
  }
  const lost = fixture((url) => {
    if (url.endsWith('/attempts')) throw new Error('fictional lost response');
    return response(accepted);
  });
  await assert.rejects(lost.service.execute('createAttempt', input,
    { operationId: 'fictional-cod-uncertain' }), (error) => error.uncertain);
  assert.equal((await lost.service.execute('getAttempt', { attemptId })).recoveryRequired, true);
  await assert.rejects(lost.service.execute('createAttempt', input,
    { operationId: 'fictional-cod-duplicate' }), { code: 'RECOVERY_REQUIRED' });
});

test('UPI transport distinguishes simulation, rejects provider evidence and keeps QR read-only', async () => {
  const inr = { ...money, currency: 'INR' };
  const simulated = attempt({ kind: 'upi-simulated', money: inr, status: 'Successful',
    provider: null, reconciliationRequired: false, successfulAttemptId: attemptId });
  const input = { kind: 'upi-simulated', quoteId: 'fictional-quote', expectedMoney: inr,
    upi: { option: 'id', id: 'demo@poc', outcome: 'success' } };
  const { service, calls } = fixture(() => response(simulated));
  assert.equal((await service.execute('createAttempt', input, { operationId: 'fictional-upi-operation' })).data.paymentVerified, false);
  for (const patch of [{ paymentVerified: true }, { provider: attempt().provider }, { money }, { paymentAuthorization: {} }]) {
    const invalid = fixture(() => response({ ...simulated, ...patch }));
    await assert.rejects(invalid.service.execute('getAttempt', { attemptId }), { code: 'INVALID_DATA' });
  }
  await assert.rejects(service.execute('createAttempt', { ...input, expectedMoney: money }, { operationId: 'bad-upi-currency' }), { code: 'INVALID_DATA' });
  await assert.rejects(service.execute('createAttempt', { ...input, upi: { ...input.upi, id: 'bad id' } }, { operationId: 'bad-upi-format' }), { code: 'INVALID_DATA' });
  assert.equal(calls.length, 2);
  const imageDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAAA';
  const qr = fixture(() => response({ imageDataUrl }));
  assert.equal((await qr.service.execute('getUpiQr', {})).data.imageDataUrl, imageDataUrl);
  assert.equal(qr.calls[1].method, 'GET');
  assert.equal(qr.calls[1].body, undefined);
});

test('payment transport is lazy, local-only and strips session capabilities from recovery', async () => {
  const { service, calls } = fixture();
  assert.equal(calls.length, 0);
  const first = service.initialize();
  assert.equal(service.initialize(), first);
  const result = await first;
  assert.equal(calls.length, 1);
  assert.equal(JSON.stringify(result).includes('token'), false);
  assert.equal(Object.isFrozen(result.recovery.checkout), true);
  const disabled = fixture(undefined, { origin: () => 'https://published.example' });
  await assert.rejects(disabled.service.initialize(), { code: 'PAYMENT_DISABLED' });
  assert.equal(disabled.calls.length, 0);
});

test('session recovery accepts a version-zero successor with a historical unresolved timeout', async () => {
  const historical = attempt({
    checkoutId: 'local-test-checkout',
    status: 'Timed out',
    version: 10,
    quoteExpired: true,
    localTimeoutReason: 'RECONCILIATION_UNRESOLVED',
    providerOrderStatus: null,
    paymentAuthorization: null,
    reconciliationRequired: true,
    retryAllowed: false,
  });
  for (const version of [1, 0]) {
    const data = session({
      checkoutId: 'fictional-successor',
      checkout: checkout({
        checkoutId: 'fictional-successor', version, predecessorId: 'local-test-checkout',
      }),
      attempts: [historical],
    });
    const { service, calls } = fixture(undefined, {
      fetchImpl: async (url, init) => {
        calls.push({ url, ...init });
        assert.equal(new URL(url).pathname, '/v1/session');
        return response(data);
      },
    });
    const result = await service.initialize();
    assert.equal(result.recovery.checkout.version, version);
    assert.equal(result.recovery.checkout.predecessorId, 'local-test-checkout');
    assert.deepEqual(result.recovery.checkout.attempts, []);
    assert.deepEqual(result.recovery.attempts, [historical]);
    assert.equal(Object.isFrozen(result.recovery.attempts[0]), true);
    assert.equal(Object.hasOwn(result, 'token'), false);
    assert.equal(calls.length, 1);
  }
});

test('session recovery still rejects invalid checkout versions and version-zero attempts', async () => {
  for (const version of [-1, 0.5, '0', null, Number.MAX_SAFE_INTEGER + 1]) {
    const { service } = fixture(undefined, {
      fetchImpl: async () => response(session({ checkout: checkout({ version }) })),
    });
    await assert.rejects(service.initialize(), { code: 'INVALID_DATA' });
  }
  const { service } = fixture(undefined, {
    fetchImpl: async () => response(session({ attempts: [attempt({ version: 0 })] })),
  });
  await assert.rejects(service.initialize(), { code: 'INVALID_DATA' });
});

for (const status of ['Pending', 'Processing', 'Successful', 'Failed', 'Cancelled', 'Timed out']) {
  test(`payment response preserves ${status} and independent dimensions`, async () => {
    const successful = status === 'Successful';
    const { service } = fixture(() => response(attempt({
      status,
      paymentVerified: successful,
      providerOrderStatus: successful ? 'paid' : null,
      successfulAttemptId: successful ? attemptId : null,
    })));
    const result = await service.execute('getAttempt', { attemptId });
    assert.equal(result.data.status, status);
    assert.equal(result.data.providerOrderStatus, successful ? 'paid' : null);
  });
}

test('duplicate writes share one request and replay retains the same key and payload', async () => {
  const { service, calls } = fixture();
  const input = { quoteId: 'fictional-quote', expectedMoney: money };
  const first = service.execute('createAttempt', input, { operationId: 'fictional-operation' });
  assert.equal(service.execute('createAttempt', input, { operationId: 'fictional-operation' }), first);
  await first;
  await service.execute('createAttempt', input, { operationId: 'fictional-operation' });
  assert.equal(calls.length, 3);
  assert.equal(calls[1].headers['Idempotency-Key'], calls[2].headers['Idempotency-Key']);
  await assert.rejects(service.execute(
    'createAttempt',
    { ...input, quoteId: 'changed' },
    { operationId: 'fictional-operation' },
  ), { code: 'IDEMPOTENCY_CONFLICT' });
  assert.equal(calls[1].credentials, 'omit');
});

test('malformed, secret-bearing and unrelated responses fail closed', async () => {
  for (const data of [attempt({ token: 'secret' }), attempt({ status: 'Paid' }),
    attempt({ status: ['Pending'] }), attempt({ money: { ...money, currency: ['USD'] } }),
    attempt({ paymentVerified: true }), attempt({ attemptId: 'different' }),
    attempt({ money: { ...money, minorUnits: 0.1 } })]) {
    const { service } = fixture(() => response(data));
    await assert.rejects(service.execute('getAttempt', { attemptId }), { code: 'INVALID_DATA' });
  }
});

test('timeouts bound even an uncooperative transport and uncertain writes cannot get a new key', async () => {
  const { service } = fixture(() => new Promise(() => {}), {
    configuration: { ...config, timeoutMs: 10 },
  });
  const input = { quoteId: 'fictional-quote', expectedMoney: money };
  await assert.rejects(
    service.execute('createAttempt', input, { operationId: 'first' }),
    (error) => error.code === 'REQUEST_ABORTED' && error.uncertain,
  );
  await assert.rejects(service.execute('createAttempt', input, { operationId: 'second' }), { code: 'RECOVERY_REQUIRED' });
  service.dispose();
});

test('session renews once on explicit authentication rejection without changing the operation key', async () => {
  let sessions = 0;
  let attempts = 0;
  const keys = [];
  const service = createPaymentService({
    origin: () => 'http://localhost:3000',
    now: () => 1,
    fetchImpl: async (url, init) => {
      if (url.endsWith('/session')) { sessions += 1; return response(session()); }
      attempts += 1;
      keys.push(init.headers['Idempotency-Key']);
      return attempts === 1 ? response({ code: 'SESSION_EXPIRED' }, 401) : response(attempt());
    },
  });
  await service.execute('createAttempt', { quoteId: 'fictional-quote', expectedMoney: money }, { operationId: 'renewal' });
  assert.equal(sessions, 2);
  assert.equal(attempts, 2);
  assert.equal(keys[0], keys[1]);
});

test('repeated authentication failure is bounded and generic errors do not renew', async () => {
  for (const code of ['SESSION_REQUIRED', 'NOT_FOUND']) {
    const { service, calls } = fixture(() => response({ code }, 401));
    await assert.rejects(service.execute('getAttempt', { attemptId }), { code });
    assert.equal(calls.length, code === 'SESSION_REQUIRED' ? 4 : 2);
  }
});

test('caller cancellation, disposal and response-body stalls are bounded', async () => {
  const controller = new AbortController();
  controller.abort();
  const first = fixture();
  await assert.rejects(first.service.execute('getAttempt', { attemptId }, { signal: controller.signal }), { code: 'REQUEST_ABORTED' });
  assert.equal(first.calls.length, 0);
  const hanging = fixture(() => new Response(new ReadableStream({ start() {} }), {
    headers: { 'Content-Type': 'application/json' },
  }), { configuration: { ...config, timeoutMs: 10 } });
  await assert.rejects(hanging.service.execute('getAttempt', { attemptId }), { code: 'REQUEST_ABORTED' });
  const disposed = fixture(() => new Promise(() => {}));
  await disposed.service.initialize();
  const pending = disposed.service.execute('getAttempt', { attemptId });
  await Promise.resolve();
  disposed.service.dispose();
  await assert.rejects(pending, { code: 'REQUEST_ABORTED' });
});

test('oversized, invalid JSON, redirect and wrong-content responses are sanitized', async () => {
  const cases = [
    () => new Response('x'.repeat(1048577), { headers: { 'Content-Type': 'application/json' } }),
    () => new Response('{invalid', { headers: { 'Content-Type': 'application/json' } }),
    () => new Response('{}', { headers: { 'Content-Type': 'text/html' } }),
    () => ({ redirected: true, headers: new Headers({ 'Content-Type': 'application/json' }) }),
  ];
  for (const handler of cases) {
    const { service } = fixture(handler);
    await assert.rejects(service.execute('getAttempt', { attemptId }), (error) => {
      assert.equal(error.message, 'Payment request could not be completed.');
      return true;
    });
  }
});

test('concurrent different mutations reject while independent reads remain available', async () => {
  let release;
  const { service } = fixture((url) => (url.endsWith('/cancel')
    ? new Promise((resolve) => { release = () => resolve(response(attempt({ status: 'Cancelled' }))); })
    : response(attempt())));
  await service.initialize();
  const first = service.execute('cancelAttempt', { attemptId });
  await Promise.resolve();
  await assert.rejects(service.execute('reconcileAttempt', { attemptId }), { code: 'PAYMENT_BUSY' });
  await service.execute('getAttempt', { attemptId });
  release();
  assert.equal((await first).data.status, 'Cancelled');
});

test('checkout lifecycle and owner-wide paginated historical recovery preserve both sources', async () => {
  const historic = checkout({
    checkoutId: 'history',
    lifecycle: 'completed',
    canClose: false,
    attempts: [attempt({
      checkoutId: 'history',
      source: 'dummyjson',
      status: 'Cancelled',
      paymentVerified: true,
      successfulAttemptId: 'other-success',
      providerOrderStatus: 'paid',
    })],
  });
  const { service } = fixture((url) => {
    if (url.includes('?before=10')) return response({ checkouts: [historic], nextCursor: null });
    if (url.endsWith('/complete')) return response(checkout({ lifecycle: 'completed', canClose: false, completedAt: 10 }));
    if (url.endsWith('/close')) return response(checkout({ lifecycle: 'closed', canClose: false, completedAt: 10 }));
    return response(checkout({ predecessorId: 'history' }));
  });
  const history = await service.execute('history', { before: 10 });
  assert.equal(history.data.checkouts[0].attempts[0].source, 'dummyjson');
  assert.equal(history.data.checkouts[0].attempts[0].status, 'Cancelled');
  assert.equal((await service.execute('completeCheckout', { checkoutId: 'fictional-checkout' })).data.lifecycle, 'completed');
  assert.equal((await service.execute('closeCheckout', { checkoutId: 'fictional-checkout' })).data.lifecycle, 'closed');
  await service.execute('createCheckout', { previousCheckoutId: 'history' }, { operationId: 'next-checkout' });
});

test('completed-order snapshots preserve quote Money and distinguish verified, simulated and unpaid methods', async () => {
  const totals = (total) => {
    const zero = { currency: total.currency, fractionDigits: 2, minorUnits: 0 };
    return { subtotal: total, discount: zero, shipping: zero, tax: zero, total };
  };
  const cases = [
    {
      kind: 'razorpay-test',
      currency: 'USD',
      paymentVerified: true,
    },
    {
      kind: 'upi-simulated',
      currency: 'INR',
      paymentVerified: false,
    },
    {
      kind: 'cod-simulated',
      currency: 'USD',
      paymentVerified: false,
    },
  ];
  for (const { kind, currency, paymentVerified } of cases) {
    const lineMoney = {
      currency, fractionDigits: 2, minorUnits: 300,
    };
    const canonical = {
      currency: 'USD', fractionDigits: 2, minorUnits: 300,
    };
    const attemptValue = attempt({
      kind,
      status: 'Successful',
      successfulAttemptId: attemptId,
      paymentVerified,
      providerOrderStatus: paymentVerified ? 'paid' : null,
      provider: paymentVerified ? {
        orderId: 'order_fictional', keyId: 'rzp_test_fictional',
      } : null,
      paymentAuthorization: null,
      reconciliationRequired: false,
      retryAllowed: false,
      money: lineMoney,
    });
    const completedOrder = {
      checkoutId: 'fictional-checkout',
      orderReference: 'ORD-FICTIONAL-CHECKOUT',
      source: 'local',
      completedAt: new Date(10).toISOString(),
      lines: [{
        productId: 'item',
        name: 'Fictional Item',
        quantity: 1,
        unitPrice: lineMoney,
        lineTotal: lineMoney,
      }],
      canonicalTotals: totals(canonical),
      displayedTotals: totals(lineMoney),
      shippingMethodId: 'standard',
      couponCode: null,
      paymentMethod: kind,
      paymentVerified,
    };
    const completed = checkout({
      lifecycle: 'completed',
      completedAt: 10,
      canClose: false,
      attempts: [attemptValue],
      completedOrder,
    });
    const { service } = fixture(() => response(completed));
    const result = await service.execute('getCheckout', { checkoutId: completed.checkoutId });
    assert.deepEqual(result.data.completedOrder, completedOrder);
    assert(Object.isFrozen(result.data.completedOrder.lines[0].unitPrice));
    const invalidVerification = {
      ...completed,
      completedOrder: {
        ...completedOrder,
        paymentVerified: !paymentVerified,
      },
    };
    const checkoutInput = { checkoutId: completed.checkoutId };
    const invalidVerificationService = fixture(
      () => response(checkout(invalidVerification)),
    ).service;
    const invalidVerificationRequest = invalidVerificationService.execute('getCheckout', checkoutInput);
    await assert.rejects(invalidVerificationRequest, { code: 'INVALID_DATA' });
    const invalidLineTotal = {
      ...completed,
      completedOrder: {
        ...completedOrder,
        lines: [Object.freeze({
          ...completedOrder.lines[0],
          lineTotal: Object.freeze({
            ...lineMoney, minorUnits: 301,
          }),
        })],
      },
    };
    const invalidLineService = fixture(
      () => response(checkout(invalidLineTotal)),
    ).service;
    const invalidLineRequest = invalidLineService.execute('getCheckout', checkoutInput);
    await assert.rejects(invalidLineRequest, { code: 'INVALID_DATA' });
  }
});

test('replacement checkout accepts only the strict acknowledged envelope and preserves keyed replay', async () => {
  const { service, calls } = fixture(() => response(checkout({
    checkoutId: 'successor', predecessorId: 'fictional-checkout', canClose: true,
  })));
  const input = { previousCheckoutId: 'fictional-checkout', replacement: {
    quoteId: 'updated-quote', expectedMoney: money, expectedVersion: 2, acknowledged: true,
  } };
  const first = await service.execute('createCheckout', input, { operationId: 'replacement-intent' });
  const repeated = await service.execute('createCheckout', input, { operationId: 'replacement-intent' });
  assert.equal(first.data.checkoutId, repeated.data.checkoutId);
  assert.equal(calls[1].headers['Idempotency-Key'], calls[2].headers['Idempotency-Key']);
  assert.deepEqual(JSON.parse(calls[1].body), input);
  await assert.rejects(service.execute('createCheckout', {
    ...input, replacement: { ...input.replacement, acknowledged: false },
  }, { operationId: 'invalid-approval' }), { code: 'INVALID_DATA' });
  await assert.rejects(service.execute('createCheckout', {
    ...input, replacement: { ...input.replacement, price: 1 },
  }, { operationId: 'invalid-price' }), { code: 'INVALID_DATA' });
});

test('resume preserves original quote and distinct authorization dimensions', async () => {
  const { service } = fixture(() => response(attempt({
    paymentAuthorization: {
      authorizationId: 'auth', freshQuoteId: 'fresh-quote', expiresAt: 10000, status: 'ready',
    },
  })));
  const result = await service.execute('resumeAttempt', { attemptId, quoteId: 'fresh-quote', expectedMoney: money }, { operationId: 'resume' });
  assert.equal(result.data.quoteId, 'fictional-quote');
  assert.equal(result.data.paymentAuthorization.freshQuoteId, 'fresh-quote');
  assert.equal(result.data.status, 'Pending');
});

test('input validation, detachment and exact quote Money never submit customer details or caller mutations', async () => {
  const { service, calls } = fixture();
  const input = { quoteId: 'fictional-quote', expectedMoney: { ...money } };
  const result = service.execute('createAttempt', input, { operationId: 'immutable' });
  input.expectedMoney.minorUnits = 1;
  await result;
  assert.equal(JSON.parse(calls[1].body).expectedMoney.minorUnits, 11800);
  await assert.rejects(service.execute('quote', {
    checkoutId: 'fictional-checkout',
    source: 'local',
    items: [],
    shippingMethodId: 'standard',
    couponCode: null,
    email: 'private@example.test',
  }), { code: 'INVALID_DATA' });
  assert.equal(calls.length, 2);
});

test('uncertainty survives reads and session recovery until the original keyed write is replayed', async () => {
  let lost = true;
  const { service, calls } = fixture((url) => {
    if (url.endsWith('/attempts') && lost) { lost = false; throw new Error('Private upstream detail'); }
    return response(attempt());
  });
  const input = { quoteId: 'fictional-quote', expectedMoney: money };
  await assert.rejects(service.execute('createAttempt', input, { operationId: 'lost' }), { uncertain: true });
  assert.equal((await service.execute('getAttempt', { attemptId })).recoveryRequired, true);
  assert.equal((await service.initialize()).recoveryRequired, true);
  assert.equal((await service.execute('createAttempt', input, { operationId: 'lost' })).recoveryRequired, false);
  const writes = calls.filter((entry) => entry.url.endsWith('/attempts'));
  assert.equal(writes.length, 2);
  assert.equal(writes[0].headers['Idempotency-Key'], writes[1].headers['Idempotency-Key']);
});

test('strict recovery rejects duplicate attempts, foreign checkout members and unexpected authorization fields', async () => {
  const invalid = [
    session({ attempts: [attempt(), attempt()] }),
    session({ checkout: checkout({ attempts: [attempt({ checkoutId: 'foreign' })] }) }),
    session({
      attempts: [attempt({
        paymentAuthorization: {
          authorizationId: 'auth',
          freshQuoteId: 'fresh',
          expiresAt: 100,
          status: 'ready',
          signature: 'never-retain',
        },
      })],
    }),
    session({ attempts: [attempt({ attemptId: '__proto__' })] }),
  ];
  for (const data of invalid) {
    const { service } = fixture(undefined, { fetchImpl: async () => response(data) });
    await assert.rejects(service.initialize(), { code: 'INVALID_DATA' });
  }
});

test('elapsed session expiry renews before another explicit read', async () => {
  let clock = 1;
  let sessions = 0;
  const service = createPaymentService({
    origin: () => 'http://localhost:4191',
    now: () => clock,
    fetchImpl: async (url) => {
      if (url.endsWith('/session')) {
        sessions += 1;
        return response(session({ expiresAt: clock + 100 }));
      }
      return response(attempt());
    },
  });
  await service.execute('getAttempt', { attemptId });
  clock = 101;
  await service.execute('getAttempt', { attemptId });
  assert.equal(sessions, 2);
});

test('verification passes the signature transiently without exposing it in returned data', async () => {
  const signature = 'c'.repeat(64);
  const { service, calls } = fixture(() => response(attempt({
    status: 'Successful',
    paymentVerified: true,
    successfulAttemptId: attemptId,
    providerOrderStatus: 'paid',
  })));
  const result = await service.execute('verifyAttempt', {
    attemptId,
    orderId: 'order_fictional',
    paymentId: 'pay_fictional',
    signature,
  });
  assert.equal(JSON.parse(calls.at(-1).body).signature, signature);
  assert.equal(JSON.stringify(result).includes(signature), false);
  assert.equal(result.data.paymentVerified, true);
});
