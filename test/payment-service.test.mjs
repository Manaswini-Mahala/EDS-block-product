/* eslint-env node, es2021 */
/* eslint-disable no-await-in-loop, no-restricted-syntax, no-confusing-arrow */
import assert from 'node:assert/strict';
import test from 'node:test';
import createPaymentService, { PaymentServiceError } from '../scripts/services/payment-service.js';
import config, { resolvePaymentConfig } from '../scripts/config/payment.js';

const orderId = '11111111-1111-4111-8111-111111111111';
const submissionId = '22222222-2222-4222-8222-222222222222';
const money = { currency: 'USD', fractionDigits: 2, minorUnits: 200 };
const inr = { currency: 'INR', fractionDigits: 2, minorUnits: 200 };
const totals = (total) => {
  const zero = { ...total, minorUnits: 0 };
  return {
    subtotal: total, discount: zero, tax: zero, shipping: zero, total,
  };
};
function order(paymentMethod = 'card') {
  return {
    orderId,
    orderReference: `ORD-${orderId.replaceAll('-', '').slice(0, 12).toUpperCase()}`,
    source: 'local',
    completedAt: new Date(1000).toISOString(),
    lines: [{
      productId: 'P001',
      name: 'Fictional product',
      image: null,
      quantity: 2,
      unitPrice: money,
      lineTotal: money,
    }],
    canonicalTotals: totals(money),
    displayedTotals: totals(money),
    shippingMethodId: 'standard',
    couponCode: null,
    paymentMethod,
    outcome: paymentMethod === 'cod' ? 'accepted' : 'simulated',
  };
}
function result(status = 'successful', paymentMethod = 'card') {
  return {
    submissionId,
    status,
    orderId: status === 'successful' ? orderId : null,
    updatedAt: 1000,
    ...(status === 'successful' ? { order: order(paymentMethod) } : {}),
  };
}
function response(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
function fixture(handler = () => response(result()), settings = {}) {
  const calls = [];
  const service = createPaymentService({
    configuration: { ...config, timeoutMs: 1000 },
    origin: () => 'http://localhost:4191',
    fetchImpl: async (url, init) => { calls.push({ url, ...init }); return handler(url, init); },
    ...settings,
  });
  return { service, calls };
}
function input(payment = { method: 'card', outcome: 'success' }, expectedMoney = money) {
  return {
    source: 'local',
    items: [{ productId: 'P001', quantity: 2 }],
    shippingMethodId: 'standard',
    couponCode: null,
    expectedMoney,
    payment,
  };
}

test('Card and UPI submissions send only simulation inputs with the idempotency key', async () => {
  for (const payment of [
    { method: 'card', outcome: 'success' },
    { method: 'upi', option: 'id', outcome: 'success' },
    { method: 'upi', option: 'qr', outcome: 'timeout' },
  ]) {
    const serviceFixture = fixture();
    const amount = payment.method === 'upi' ? inr : money;
    await serviceFixture.service.submitOrder(input(payment, amount), submissionId);
    const call = serviceFixture.calls[0];
    assert.equal(new URL(call.url).pathname, '/v1/orders');
    assert.equal(call.method, 'POST');
    assert.equal(call.headers['Idempotency-Key'], submissionId);
    assert.equal(call.headers.Authorization, undefined);
    const sent = JSON.parse(call.body);
    assert.deepEqual(sent.payment, payment);
    assert.equal(JSON.stringify(sent).includes('4242'), false);
    assert.equal(Object.hasOwn(sent.payment, 'id'), false);
  }
});

test('COD uses the same order contract and validates its unpaid acceptance response', async () => {
  const serviceFixture = fixture(() => response(result('successful', 'cod')));
  const accepted = await serviceFixture.service.submitOrder(input({ method: 'cod', outcome: 'success' }), submissionId);
  assert.equal(accepted.order.outcome, 'accepted');
  assert.equal(JSON.parse(serviceFixture.calls[0].body).payment.method, 'cod');
});

test('coupon boundaries are preserved in submissions, recovery and order retrieval', async () => {
  for (const couponCode of [null, 'A', 'SAVE_10-OFF', ...[40, 41, 64].map((length) => 'A'.repeat(length))]) {
    const snapshot = { ...order(), couponCode };
    const serviceFixture = fixture((url) => new URL(url).pathname === `/v1/orders/${orderId}`
      ? response(snapshot) : response({ ...result(), order: snapshot }));
    const accepted = await serviceFixture.service.submitOrder({ ...input(), couponCode }, submissionId);
    assert.equal(JSON.parse(serviceFixture.calls[0].body).couponCode, couponCode);
    assert.equal(accepted.order.couponCode, couponCode);
    assert.equal((await serviceFixture.service.getSubmission(submissionId)).order.couponCode, couponCode);
    assert.equal((await serviceFixture.service.getOrder(orderId)).couponCode, couponCode);
  }
});

test('malformed coupon inputs are rejected before sending a payment request', async () => {
  const serviceFixture = fixture();
  for (const couponCode of [
    'A'.repeat(65), '', 'tech10', ' TECH10 ', 'TECH 10', 'TECH10!', 10, {}, [], undefined,
  ]) {
    await assert.rejects(
      serviceFixture.service.submitOrder({ ...input(), couponCode }, submissionId),
      { code: 'INVALID_DATA', uncertain: false },
    );
  }
  assert.equal(serviceFixture.calls.length, 0);
});

test('malformed completed-order coupons retain submission and lookup error semantics', async () => {
  for (const couponCode of ['A'.repeat(65), '', 'tech10', ' TECH10 ', 10, {}, [], undefined]) {
    const snapshot = { ...order(), couponCode };
    const serviceFixture = fixture((url) => new URL(url).pathname === `/v1/orders/${orderId}`
      ? response(snapshot) : response({ ...result(), order: snapshot }));
    await assert.rejects(serviceFixture.service.submitOrder(input(), submissionId), {
      code: 'INVALID_DATA', uncertain: true,
    });
    await assert.rejects(serviceFixture.service.getSubmission(submissionId), {
      code: 'INVALID_DATA', uncertain: false,
    });
    await assert.rejects(serviceFixture.service.getOrder(orderId), {
      code: 'INVALID_DATA', uncertain: false,
    });
  }
});

test('variant submissions and immutable order metadata retain distinct configurations', async () => {
  const variantId = 'p001-ram-16gb';
  const snapshot = order();
  snapshot.lines = [
    { ...snapshot.lines[0], variantLabel: '8 GB', sku: 'P001-RAM8' },
    {
      ...snapshot.lines[0], variantId, variantLabel: '16 GB', sku: 'P001-RAM16',
    },
  ];
  const serviceFixture = fixture(() => response({ ...result(), order: snapshot }));
  const request = {
    ...input(),
    items: [
      { productId: 'P001', quantity: 1 },
      { productId: 'P001', variantId, quantity: 1 },
    ],
  };
  const accepted = await serviceFixture.service.submitOrder(request, submissionId);
  assert.deepEqual(JSON.parse(serviceFixture.calls[0].body).items, request.items);
  assert.equal(accepted.order.lines[1].variantLabel, '16 GB');
  assert.equal(Object.isFrozen(accepted.order.lines[1]), true);
  for (const items of [[request.items[1], request.items[1]], [null],
    [{ ...request.items[1], variantId: '../invalid' }]]) {
    await assert.rejects(serviceFixture.service.submitOrder({ ...request, items }, submissionId), { code: 'INVALID_DATA' });
  }
  assert.equal(serviceFixture.calls.length, 1);
  const invalid = fixture(() => response({
    ...result(),
    order: {
      ...snapshot, lines: [{ ...snapshot.lines[1], sku: undefined }],
    },
  }));
  await assert.rejects(invalid.service.submitOrder(request, submissionId), { code: 'INVALID_DATA' });
});

test('failure, timeout and processing submission responses are validated', async () => {
  for (const status of ['failed', 'timed_out', 'processing', 'unknown']) {
    const serviceFixture = fixture(() => response(result(status)));
    assert.equal((await serviceFixture.service.submitOrder(input(), submissionId)).status, status);
  }
  const invalid = fixture(() => response({
    ...result(),
    order: { ...order(), paymentVerified: true },
  }));
  await assert.rejects(invalid.service.submitOrder(input(), submissionId), { code: 'INVALID_DATA' });
});

test('submission and order lookups validate identifiers and complete order snapshots', async () => {
  const serviceFixture = fixture((url) => new URL(url).pathname === `/v1/submissions/${submissionId}`
    ? response(result()) : response(order()));
  assert.equal((await serviceFixture.service.getSubmission(submissionId)).order.orderId, orderId);
  assert.equal((await serviceFixture.service.getOrder(orderId)).orderId, orderId);
  await assert.rejects(serviceFixture.service.getOrder('not-an-id'), { code: 'INVALID_DATA' });
});

test('UPI IDs and card credentials are rejected from the transport contract', async () => {
  const serviceFixture = fixture();
  await assert.rejects(serviceFixture.service.submitOrder(input({
    method: 'upi', option: 'id', id: 'demo@poc', outcome: 'success',
  }, inr), submissionId), { code: 'INVALID_DATA' });
  await assert.rejects(serviceFixture.service.submitOrder({ ...input(), cardNumber: '4242424242424242' }, submissionId), { code: 'INVALID_DATA' });
  await assert.rejects(serviceFixture.service.submitOrder(input({
    method: 'upi', option: 'qr', outcome: 'success',
  }), submissionId), { code: 'UPI_INR_REQUIRED' });
  assert.equal(serviceFixture.calls.length, 0);
});

test('the client is origin-restricted and marks transport loss as uncertain', async () => {
  const blocked = fixture(undefined, { origin: () => 'https://published.example' });
  await assert.rejects(blocked.service.submitOrder(input(), submissionId), { code: 'PAYMENT_DISABLED' });
  assert.equal(blocked.calls.length, 0);
  const unavailable = fixture(() => { throw new Error('offline'); });
  await assert.rejects(
    unavailable.service.submitOrder(input(), submissionId),
    (error) => error instanceof PaymentServiceError && error.uncertain,
  );
});

test('QR response is validated through the unauthenticated local route', async () => {
  const imageDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAAA';
  const serviceFixture = fixture(() => response({ imageDataUrl }));
  assert.equal(await serviceFixture.service.getUpiQr(), imageDataUrl);
  assert.equal(new URL(serviceFixture.calls[0].url).pathname, '/v1/upi/qr');
  assert.equal(serviceFixture.calls[0].headers.Authorization, undefined);
});

test('QR data URL size accepts 44000 characters and rejects 44001 without relaxing PNG validation', async () => {
  const prefix = 'data:image/png;base64,iVBORw0KGgo';
  const accepted = fixture(() => response({ imageDataUrl: prefix.padEnd(44000, 'A') }));
  assert.equal((await accepted.service.getUpiQr()).length, 44000);
  const oversized = fixture(() => response({ imageDataUrl: prefix.padEnd(44001, 'A') }));
  await assert.rejects(oversized.service.getUpiQr(), { code: 'INVALID_DATA' });
  const invalid = fixture(() => response({ imageDataUrl: 'data:image/png;base64,invalid' }));
  await assert.rejects(invalid.service.getUpiQr(), { code: 'INVALID_DATA' });
});

test('default profiles route every payment endpoint by exact origin and cannot be mutated', async () => {
  const imageDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAAA';
  for (const origin of [
    'http://localhost:3000',
    'http://localhost:4191',
    'https://main--eds-block-product--manaswini-mahala.aem.page',
    'https://main--eds-block-product--manaswini-mahala.aem.live',
  ]) {
    const profile = resolvePaymentConfig(origin);
    assert.ok(Object.isFrozen(profile));
    assert.ok(Object.isFrozen(profile.allowedOrigins));
    assert.throws(() => { profile.backendOrigin = 'https://unapproved.example.test'; }, TypeError);
    assert.throws(() => { profile.allowedOrigins.push('https://unapproved.example.test'); }, TypeError);
    const setup = fixture((url) => {
      const { pathname } = new URL(url);
      if (pathname === '/v1/upi/qr') return response({ imageDataUrl });
      if (pathname === `/v1/orders/${orderId}`) return response(order());
      return response(result());
    }, { configuration: undefined, origin: () => origin });
    await setup.service.submitOrder(input(), submissionId);
    await setup.service.getSubmission(submissionId);
    await setup.service.getOrder(orderId);
    await setup.service.getUpiQr();
    const backend = origin.startsWith('http:')
      ? 'http://localhost:3002'
      : 'https://skillful-dedication-production-d1764fa4.up.railway.app';
    assert.deepEqual(setup.calls.map((call) => call.url), [
      `${backend}/v1/orders`, `${backend}/v1/submissions/${submissionId}`,
      `${backend}/v1/orders/${orderId}`, `${backend}/v1/upi/qr`,
    ]);
    assert.deepEqual(setup.calls[0].headers, {
      'X-EDS-Payment': '1', 'Content-Type': 'application/json', 'Idempotency-Key': submissionId,
    });
    for (const call of setup.calls) {
      assert.equal(call.credentials, 'omit');
      assert.equal(call.redirect, 'error');
    }
    for (const call of setup.calls.slice(1)) {
      assert.deepEqual(call.headers, { 'X-EDS-Payment': '1' });
    }
  }
});

test('default routing rejects unapproved and lookalike origins without any backend request', async () => {
  for (const origin of [
    'https://published.example', 'http://localhost:3001', 'http://127.0.0.1:3000',
    'https://main--eds-block-product--manaswini-mahala.aem.live/',
    'https://main--eds-block-product--manaswini-mahala.aem.live.evil.test',
    'https://feature--eds-block-product--manaswini-mahala.aem.page',
  ]) {
    const setup = fixture(undefined, { configuration: undefined, origin: () => origin });
    await assert.rejects(setup.service.submitOrder(input(), submissionId), { code: 'PAYMENT_DISABLED' });
    await assert.rejects(setup.service.getSubmission(submissionId), { code: 'PAYMENT_DISABLED' });
    await assert.rejects(setup.service.getOrder(orderId), { code: 'PAYMENT_DISABLED' });
    await assert.rejects(setup.service.getUpiQr(), { code: 'PAYMENT_DISABLED' });
    assert.equal(setup.calls.length, 0);
  }
});

test('an injected configuration takes precedence without bypassing its origin restriction', async () => {
  const origin = 'https://main--eds-block-product--manaswini-mahala.aem.live';
  const setup = fixture(undefined, {
    origin: () => origin,
    configuration: { ...config, backendOrigin: 'https://injected.example.test', allowedOrigins: [origin] },
  });
  await setup.service.submitOrder(input(), submissionId);
  assert.equal(setup.calls[0].url, 'https://injected.example.test/v1/orders');
  const blocked = fixture(undefined, { origin: () => origin });
  await assert.rejects(blocked.service.submitOrder(input(), submissionId), { code: 'PAYMENT_DISABLED' });
  assert.equal(blocked.calls.length, 0);
});

test('a disposed client rejects requests without resolving an origin or backend', async () => {
  const setup = fixture(undefined, { origin: () => assert.fail('Disposed client must not resolve its origin.') });
  setup.service.dispose();
  await assert.rejects(setup.service.getSubmission(submissionId), { code: 'PAYMENT_DISABLED' });
  assert.equal(setup.calls.length, 0);
});

test('hosted admission errors stay errors without retries or local-backend failover', async () => {
  for (const [status, code, uncertain] of [
    [429, 'RATE_LIMITED', false], [503, 'SERVICE_UNAVAILABLE', true],
  ]) {
    const setup = fixture(() => response({ code }, status), {
      configuration: undefined,
      origin: () => 'https://main--eds-block-product--manaswini-mahala.aem.live',
    });
    await assert.rejects(setup.service.submitOrder(input(), submissionId), {
      code, uncertain, httpStatus: status,
    });
    assert.equal(setup.calls.length, 1);
    assert.equal(new URL(setup.calls[0].url).protocol, 'https:');
    assert.equal(setup.calls[0].headers['Idempotency-Key'], submissionId);
  }
});

test('hosted recovery throttling preserves uncertain state, cart and the coalesced submission', async (context) => {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      head: {
        querySelectorAll: (selector) => [
          { content: selector === 'meta[name="custom-meta-key"]' ? 'product-source' : 'local' },
        ],
      },
    },
  });
  context.after(() => {
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete globalThis.document;
  });
  context.mock.method(globalThis, 'fetch', async () => response([
    {
      id: 'P001', name: 'Fictional product', price: 2, stock: 5,
    },
  ]));
  const store = await import('../scripts/state/app-state.js');
  await store.initialize();
  store.addToCart('P001', 2);
  const { cart } = store.getState();
  let status = 503;
  const setup = fixture(() => response({
    code: status === 429 ? 'RATE_LIMITED' : 'SERVICE_UNAVAILABLE',
  }, status), {
    configuration: undefined,
    origin: () => 'https://main--eds-block-product--manaswini-mahala.aem.live',
  });
  const first = store.submitPayment(input(), submissionId, { service: setup.service });
  assert.equal(store.submitPayment(input(), submissionId, { service: setup.service }), first);
  await assert.rejects(first, { httpStatus: 503, uncertain: true });
  for (status of [429, 503]) {
    const recovery = store.checkPaymentSubmission(submissionId);
    assert.equal(store.checkPaymentSubmission(submissionId), recovery);
    await assert.rejects(recovery, { httpStatus: status });
    assert.equal(store.getState().payment.status, 'unknown');
    assert.equal(store.getState().payment.submissionId, submissionId);
    assert.equal(store.getState().payment.order, null);
    assert.equal(store.getState().cart, cart);
  }
  assert.deepEqual(setup.calls.map((call) => call.method), ['POST', 'GET', 'GET']);
  assert.equal(setup.calls[0].headers['Idempotency-Key'], submissionId);
  assert.ok(setup.calls.slice(1).every((call) => new URL(call.url).pathname === `/v1/submissions/${submissionId}`));
});
