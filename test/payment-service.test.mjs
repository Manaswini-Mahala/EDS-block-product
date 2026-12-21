/* eslint-env node, es2021 */
/* eslint-disable no-await-in-loop, no-restricted-syntax */
import assert from 'node:assert/strict';
import test from 'node:test';
import createPaymentService, { validCustomerOrder } from '../scripts/services/payment-service.js';
import config, { resolvePaymentConfig } from '../scripts/config/payment.js';
import {
  customerOrder, customerResult, paymentInput, submissionId, orderId, customerId,
} from './customer-payment-fixtures.mjs';

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', 'X-EDS-Customer-Id': customerId, ...headers },
});
function fixture(handler = () => json(customerResult()), settings = {}) {
  const calls = [];
  let challenges = 0;
  const rawService = createPaymentService({
    configuration: { ...config, timeoutMs: 1000 },
    origin: () => 'http://localhost:4191',
    canDispatch: () => true,
    fetchImpl: async (url, options) => {
      calls.push({ url, ...options });
      if (url.endsWith('/csrf')) {
        challenges += 1;
        return json({ csrfToken: String(challenges).padStart(43, 'a'), expiresAt: Date.now() + 300000 });
      }
      return handler(url, options);
    },
    ...settings,
  });
  const scope = (options) => ({ customerId, ...options });
  const service = {
    submitOrder: (input, id, options) => rawService.submitOrder(input, id, scope(options)),
    getSubmission: (id, options) => rawService.getSubmission(id, scope(options)),
    getUnresolved: (source, options) => rawService.getUnresolved(source, scope(options)),
    getOrder: (id, options) => rawService.getOrder(id, scope(options)),
    getUpiQr: (options) => rawService.getUpiQr(scope(options)),
    dispose: rawService.dispose,
  };
  return {
    service, rawService, calls, payments: () => calls.filter((call) => call.method === 'POST'),
  };
}

test('customer Card, UPI and COD use credentialed transport, fresh single-use CSRF and fixed fulfilment', async () => {
  for (const method of ['card', 'upi', 'cod']) {
    const f = fixture(() => json(customerResult('successful', method, 'local', method === 'upi' ? 'INR' : 'USD')));
    const result = await f.service.submitOrder(paymentInput(method), submissionId);
    assert.equal(result.order.paymentStatus, method === 'cod' ? 'due_on_delivery' : 'simulated_paid');
    assert.ok(Object.isFrozen(result.order.fulfillment.deliveryAddress));
    await f.service.submitOrder(paymentInput(method), submissionId);
    assert.deepEqual(
      f.calls.map((call) => new URL(call.url).pathname),
      ['/v1/customer/auth/csrf', '/v1/customer/orders', '/v1/customer/auth/csrf', '/v1/customer/orders'],
    );
    assert.equal(new Set(f.payments().map((call) => call.headers['X-EDS-CSRF'])).size, 2);
    assert.equal(f.payments()[0].headers['Idempotency-Key'], submissionId);
    assert.deepEqual(JSON.parse(f.payments()[0].body), paymentInput(method));
    f.calls.forEach((call) => {
      assert.equal(call.credentials, 'include');
      assert.equal(call.redirect, 'error');
      assert.equal(call.cache, 'no-store');
      assert.equal(call.referrerPolicy, 'no-referrer');
      assert.equal(call.headers['X-EDS-Customer'], '1');
      assert.equal(call.headers['X-EDS-Payment'], undefined);
      assert.equal(call.headers.Authorization, undefined);
    });
  }
});

test('customer/source discovery, order/submission reads and QR are GET-only', async () => {
  const imageDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAAA';
  const f = fixture((url) => {
    if (url.includes('?source=')) return json({ submission: customerResult('unknown') });
    if (url.endsWith('/upi/qr')) return json({ imageDataUrl });
    if (url.includes('/submissions/')) return json(customerResult());
    return json(customerOrder());
  });

  assert.equal((await f.service.getUnresolved('local')).status, 'unknown');
  assert.equal((await f.service.getSubmission(submissionId)).orderId, orderId);
  assert.equal((await f.service.getOrder(orderId)).fulfillment.recipientName, 'Synthetic Customer');
  assert.equal(await f.service.getUpiQr(), imageDataUrl);
  assert.ok(f.calls.every((call) => call.method === 'GET' && call.body === undefined && !call.headers['X-EDS-CSRF']));
  const empty = fixture(() => json({ submission: null }));
  assert.equal(await empty.service.getUnresolved('dummyjson'), null);
  for (const invalid of [{ submission: customerResult() }, { submission: null, owner: 'not-public' }, {}]) {
    await assert.rejects(fixture(() => json(invalid)).service.getUnresolved('local'), { code: 'INVALID_DATA' });
  }
});

test('COD OTP operations use fresh CSRF, attest ownership and strictly validate responses', async () => {
  const response = {
    challengeId: submissionId,
    maskedMobile: '*******0100',
    expiresAt: Date.now() + 300000,
    resendAt: Date.now() + 30000,
    verified: false,
  };
  const f = fixture((url) => json({ ...response, verified: url.endsWith('/verify') }));
  const options = { customerId, canDispatch: () => true };
  const input = { mode: 'legacy', input: paymentInput('cod') };
  assert.equal((await f.rawService.codVerification('send', input, options)).verified, false);
  assert.equal((await f.rawService.codVerification('resend', input, options)).challengeId, submissionId);
  assert.equal((await f.rawService.codVerification('verify', {
    challengeId: submissionId, code: '012345',
  }, options)).verified, true);
  assert.equal(new Set(f.payments().map((call) => call.headers['X-EDS-CSRF'])).size, 3);
  assert.ok(f.payments().every((call) => !call.headers['Idempotency-Key']));
  for (const invalid of [
    { ...response, code: '012345' }, { ...response, verified: true },
    { ...response, challengeId: 'invalid' }, { ...response, expiresAt: 0 },
    { ...response, maskedMobile: '+15555550100' },
  ]) {
    const bad = fixture(() => json(invalid));
    await assert.rejects(bad.rawService.codVerification('send', input, options), { code: 'INVALID_DATA' });
  }
  await assert.rejects(
    f.rawService.codVerification('verify', { challengeId: submissionId, code: '123' }, options),
    { code: 'INVALID_DATA' },
  );
  const foreign = fixture(() => json(response, 200, {
    'X-EDS-Customer-Id': '33333333-3333-4333-8333-333333333333',
  }));
  await assert.rejects(foreign.rawService.codVerification('send', input, options), { code: 'PAYMENT_SUPERSEDED' });
});

test('domain request validation rejects ownership, authored fields, billing, credentials and invalid fulfilment before any request', async () => {
  const f = fixture();
  for (const input of [
    { ...paymentInput(), customerId: 'not-authority' }, { ...paymentInput(), cardNumber: 'synthetic' },
    {
      ...paymentInput(),
      payment: {
        method: 'upi', option: 'id', id: 'synthetic@poc', outcome: 'success',
      },
    },
    { ...paymentInput(), fulfillment: { ...paymentInput().fulfillment, billingAddress: {} } },
    { ...paymentInput(), fulfillment: { ...paymentInput().fulfillment, recipientName: 'x'.repeat(101) } },
    { ...paymentInput(), fulfillment: { ...paymentInput().fulfillment, email: 'INVALID' } },
    { ...paymentInput(), fulfillment: { ...paymentInput().fulfillment, sessionToken: 'not-public' } },
    { ...paymentInput(), items: [paymentInput().items[0], paymentInput().items[0]] },
    { ...paymentInput(), couponCode: 'invalid coupon!' },
  ]) await assert.rejects(f.service.submitOrder(input, submissionId), { code: 'INVALID_DATA', uncertain: false });
  assert.equal(f.calls.length, 0);
});

test('historical snapshot validation rejects legacy records, altered totals, payment status, evidence and sensitive additions', async () => {
  const original = customerOrder();
  assert.equal(validCustomerOrder(original), true);
  const {
    version, fulfillment, paymentStatus, pricingEvidence, ...legacy
  } = original;
  for (const order of [
    legacy, { ...original, version: 2 }, { ...original, paymentStatus: 'paid' },
    { ...original, cardNumber: 'not-public' },
    { ...original, displayedTotals: { ...original.displayedTotals, total: { ...original.displayedTotals.total, minorUnits: 201 } } },
    { ...original, lines: [{ ...original.lines[0], quantity: 3 }] },
    { ...original, pricingEvidence: { ...pricingEvidence, fx: { ...pricingEvidence.fx, target: 'INR' } } },
    { ...original, fulfillment: { ...fulfillment, password: 'not-public' } },
  ]) {
    assert.equal(validCustomerOrder(order), false);
    await assert.rejects(
      fixture(() => json({ ...customerResult(), order })).service.submitOrder(paymentInput(), submissionId),
      { code: 'INVALID_DATA', uncertain: true },
    );
  }
});

test('terminal simulated outcomes and unresolved outcomes remain distinct and bounded', async () => {
  for (const status of ['failed', 'timed_out', 'processing', 'unknown']) {
    assert.equal((await fixture(() => json(customerResult(status))).service.submitOrder(paymentInput(), submissionId)).status, status);
  }
  const bad = fixture(() => json({ ...customerResult('unknown'), order: customerOrder() }));
  await assert.rejects(bad.service.getSubmission(submissionId), { code: 'INVALID_DATA' });
});

test('final authorization and provenance hooks run after CSRF and can prevent payment dispatch', async () => {
  let current = true;
  let admitted = 0;
  const f = fixture(undefined, {
    fetchImpl: async (url) => {
      assert.ok(url.endsWith('/csrf'));
      current = false;
      return json({ csrfToken: 'a'.repeat(43), expiresAt: Date.now() + 1000 });
    },
  });
  await assert.rejects(
    f.service.submitOrder(
      paymentInput(),
      submissionId,
      { canDispatch: () => current, onDispatch: () => { admitted += 1; return true; } },
    ),
    { code: 'PAYMENT_SUPERSEDED', uncertain: false },
  );
  assert.equal(admitted, 0);
  const denied = fixture();
  await assert.rejects(
    denied.service.submitOrder(paymentInput(), submissionId, { onDispatch: () => false }),
    { code: 'PAYMENT_SUPERSEDED', uncertain: false },
  );
  assert.equal(denied.payments().length, 0);
});

test('payment 401 requests authentication reconciliation; availability, throttling and Origin errors do not', async () => {
  for (const [status, code] of [[401, 'INVALID_SESSION'], [403, 'FORBIDDEN'], [409, 'PAYMENT_UNRESOLVED'],
    [429, 'RATE_LIMITED'], [503, 'PAYMENT_PROVIDER_UNAVAILABLE']]) {
    let reconciled = 0;
    const f = fixture(() => json({ code }, status, { 'Retry-After': '5' }));
    await assert.rejects(
      f.service.submitOrder(
        paymentInput(),
        submissionId,
        { onUnauthorized: () => { reconciled += 1; } },
      ),
      {
        code, httpStatus: status, uncertain: status === 401 || status >= 500, retryAfter: 5,
      },
    );
    assert.equal(reconciled, status === 401 ? 1 : 0);
    assert.equal(f.payments().length, 1);
  }
});

test('late success and 401 responses from stale identities cannot disclose orders or reconcile a different customer', async () => {
  for (const status of [200, 401]) {
    let current = true;
    let reconciled = 0;
    const f = fixture(() => {
      current = false;
      return json(status === 200 ? customerResult() : { code: 'INVALID_SESSION' }, status);
    });

    test('verified owner attestation blocks cookie-switched CSRF before dispatch and foreign responses before disclosure', async () => {
      const foreign = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      let reconciled = 0;
      const before = fixture(undefined, {
        fetchImpl: async () => json({
          csrfToken: 'a'.repeat(43), expiresAt: Date.now() + 1000,
        }, 200, { 'X-EDS-Customer-Id': foreign }),
      });
      await assert.rejects(before.service.submitOrder(
        paymentInput(),
        submissionId,
        { onUnauthorized: () => { reconciled += 1; } },
      ), { code: 'PAYMENT_SUPERSEDED', uncertain: false });
      assert.equal(reconciled, 1);
      const after = fixture(() => json(customerResult(), 200, { 'X-EDS-Customer-Id': foreign }));
      await assert.rejects(
        after.service.submitOrder(paymentInput(), submissionId),
        { code: 'PAYMENT_SUPERSEDED', uncertain: true },
      );
      assert.equal(after.payments().length, 1);
      for (const read of ['getOrder', 'getSubmission', 'getUnresolved']) {
        await assert.rejects(
          after.service[read](read === 'getOrder' ? orderId : read === 'getSubmission' ? submissionId : 'local'),
          { code: 'PAYMENT_SUPERSEDED', uncertain: false },
        );
      }
      const absent = fixture();
      await assert.rejects(absent.rawService.submitOrder(paymentInput(), submissionId), { code: 'AUTHENTICATION_REQUIRED' });
      assert.equal(absent.calls.length, 0);
    });

    test('request byte bounds and error allowlist reject oversized input and private error codes', async () => {
      const input = paymentInput();
      input.items = Array.from({ length: 100 }, (_, index) => ({ productId: `${index}${'x'.repeat(190)}`, quantity: 1 }));
      const bounded = fixture();
      await assert.rejects(bounded.service.submitOrder(input, submissionId), { code: 'INVALID_DATA', uncertain: false });
      assert.equal(bounded.calls.length, 0);
      await assert.rejects(
        fixture(() => json({ code: 'PRIVATE_CUSTOMER_INFORMATION' }, 500)).service.getOrder(orderId),
        { code: 'INVALID_DATA', uncertain: false },
      );
    });
    await assert.rejects(
      f.service.submitOrder(
        paymentInput(),
        submissionId,
        { canDispatch: () => current, onUnauthorized: () => { reconciled += 1; } },
      ),
      { code: 'PAYMENT_SUPERSEDED', uncertain: true },
    );
    assert.equal(reconciled, 0);
  }
});

test('timeout, cancellation and transport loss never replay or manufacture a payment failure', async () => {
  const timeout = fixture(() => new Promise(() => {}), { configuration: { ...config, timeoutMs: 5 } });
  await assert.rejects(timeout.service.submitOrder(paymentInput(), submissionId), { code: 'REQUEST_TIMEOUT', uncertain: true });
  assert.equal(timeout.payments().length, 1);
  const aborted = new AbortController();
  aborted.abort();
  const cancelled = fixture();
  await assert.rejects(
    cancelled.service.submitOrder(paymentInput(), submissionId, { signal: aborted.signal }),
    { code: 'PAYMENT_CANCELLED', uncertain: false },
  );
  assert.equal(cancelled.calls.length, 0);
  const offline = fixture(() => { throw new Error('private network details'); });
  await assert.rejects(offline.service.submitOrder(paymentInput(), submissionId), { code: 'PAYMENT_UNAVAILABLE', uncertain: true });
});

test('unapproved origins and anonymous default transport are disabled without fallback', async () => {
  const unverified = createPaymentService();
  await assert.rejects(unverified.getOrder(orderId), { code: 'AUTHENTICATION_REQUIRED' });
  for (const origin of ['https://unapproved--eds-block-product--manaswini-mahala.aem.page',
    'https://main--eds-block-product--manaswini-mahala.aem.live.evil.test', 'http://localhost:3001',
    'http://localhost:4191.evil.test']) {
    assert.equal(resolvePaymentConfig(origin), null);
    const f = fixture(undefined, { configuration: undefined, origin: () => origin });
    await assert.rejects(f.service.submitOrder(paymentInput(), submissionId), { code: 'PAYMENT_DISABLED' });
    assert.equal(f.calls.length, 0);
  }
});
