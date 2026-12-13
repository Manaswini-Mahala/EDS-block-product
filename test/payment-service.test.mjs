/* eslint-env node */
/* eslint-disable no-await-in-loop, no-restricted-syntax, no-confusing-arrow */
import assert from 'node:assert/strict';
import test from 'node:test';
import createPaymentService, { PaymentServiceError } from '../scripts/services/payment-service.js';
import config from '../scripts/config/payment.js';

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
