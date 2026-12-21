/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { SourceTextModule, SyntheticModule } from 'node:vm';
import { PAYMENT_ADMISSION_REJECTION_CODES } from '../scripts/constants/payment-constants.js';
import createPaymentCommands from '../scripts/state/internal/payment-commands.js';
import { PaymentServiceError } from '../scripts/services/payment-service.js';

const id = '11111111-1111-4111-8111-111111111111';
const orderId = '22222222-2222-4222-8222-222222222222';
const money = Object.freeze({ currency: 'USD', fractionDigits: 2, minorUnits: 100 });
const input = {
  source: 'local',
  items: [{ productId: 'P001', quantity: 1 }],
  shippingMethodId: 'standard',
  couponCode: null,
  expectedMoney: money,
  payment: { method: 'card', outcome: 'success' },
};
const emptyPayment = () => Object.freeze({
  upiQr: null,
  status: 'idle',
  method: null,
  submissionId: null,
  orderId: null,
  order: null,
  errorCode: null,
});
const totals = {
  subtotal: money,
  total: money,
  discount: { ...money, minorUnits: 0 },
  tax: { ...money, minorUnits: 0 },
  shipping: { ...money, minorUnits: 0 },
};
const completedOrder = (reference = orderId) => ({
  orderId: reference,
  source: 'local',
  orderReference: 'ORD-222222222222',
  completedAt: new Date(1000).toISOString(),
  lines: [{
    productId: 'P001', name: 'Product', quantity: 1, unitPrice: money, lineTotal: money,
  }],
  canonicalTotals: totals,
  displayedTotals: totals,
  shippingMethodId: 'standard',
  couponCode: null,
  paymentMethod: 'card',
  outcome: 'simulated',
});
const result = (reference = orderId) => ({
  status: 'successful',
  submissionId: id,
  orderId: reference,
  order: completedOrder(reference),
  updatedAt: 1000,
});
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((fulfilled, rejected) => { resolve = fulfilled; reject = rejected; });
  return { promise, resolve, reject };
}
function fixture({
  factory = createPaymentCommands, onPublish = () => {}, canSubmitItems = () => true,
} = {}) {
  let state = Object.freeze({
    payment: emptyPayment(),
    cart: Object.freeze([{ productId: 'P001', quantity: 1 }]),
    checkout: Object.freeze({ shippingMethodId: 'standard' }),
  });
  const publications = [];
  let reads = 0;
  let sourceReads = 0;
  const commands = factory({
    getCustomerAccess: () => ({ customerId: id, epoch: 1, isCurrent: () => true }),
    canSubmitItems,
    getState: () => { reads += 1; return state; },
    publishPayment: (payment) => {
      assert(Object.isFrozen(payment));
      assert.deepEqual(Object.keys(payment).sort(), Object.keys({
        ...emptyPayment(),
        ...(Object.hasOwn(payment, 'codVerification') ? { codVerification: null } : {}),
      }).sort());
      if (payment.codVerification) assert(Object.isFrozen(payment.codVerification));
      state = Object.freeze({ ...state, payment });
      publications.push(payment);
      onPublish(payment);
      return state;
    },
    resolveSourceSelection: () => {
      sourceReads += 1;
      return { source: 'local', explicit: true };
    },
  });
  return {
    commands,
    publications,
    snapshot: () => state,
    reads: () => ({ state: reads, source: sourceReads }),
    replace: (changes) => { state = Object.freeze({ ...state, ...changes }); },
  };
}

test('SKU admission preserves dispatched idempotent promises while rejecting a new submission', async () => {
  let admitted = true;
  let calls = 0;
  const { commands } = fixture({ canSubmitItems: () => admitted });
  const pending = deferred();
  const service = { submitOrder: () => { calls += 1; return pending.promise; } };
  const first = commands.submitPayment(input, id, { service });
  admitted = false;
  assert.equal(commands.submitPayment(input, id, { service }), first);
  await assert.rejects(commands.submitPayment(input, orderId, { service }), {
    code: 'PAYMENT_DISABLED',
  });

  assert.equal(calls, 1);
  pending.resolve(result());
  assert.equal((await first).orderId, orderId);
});

test('COD evidence is immutable and in-memory; newer intents and authentication reset retire stale responses', async () => {
  const f = fixture();
  const pending = [deferred(), deferred()];
  let calls = 0;
  const service = { codVerification: () => { const next = pending[calls]; calls += 1; return next.promise; } };
  const response = {
    challengeId: id,
    maskedMobile: '********0100',
    expiresAt: Date.now() + 300000,
    resendAt: Date.now() + 30000,
    verified: false,
  };
  const first = f.commands.requestCodVerification('send', {}, { service, intent: 'old-intent' });
  const second = f.commands.requestCodVerification('send', {}, { service, intent: 'new-intent' });
  pending[1].resolve(response);
  await second;
  pending[0].resolve(response);
  await assert.rejects(first, { code: 'PAYMENT_SUPERSEDED' });
  assert.equal(f.snapshot().payment.codVerification.intent, 'new-intent');
  assert.equal(f.snapshot().payment.codVerification.status, 'pending');
  const verification = deferred();
  service.codVerification = () => verification.promise;
  const lostOwner = f.commands.requestCodVerification('verify', {
    challengeId: id, code: '012345',
  }, { service, intent: 'new-intent' });
  assert.equal(JSON.stringify(f.snapshot()).includes('012345'), false);
  f.commands.resetPayment();
  verification.resolve({ ...response, verified: true });
  await assert.rejects(lostOwner, { code: 'PAYMENT_SUPERSEDED' });
  assert.equal(f.snapshot().payment.codVerification, undefined);
  assert.equal(f.publications.some((state) => JSON.stringify(state).includes('012345')), false);
});

test('authoritative admission retires COD evidence without requiring OTP for payment recovery', async () => {
  const f = fixture();
  const service = {
    codVerification: async () => ({ challengeId: id, maskedMobile: '********0100',
      expiresAt: Date.now() + 300000, resendAt: Date.now() + 30000, verified: true }),
    submitOrder: async () => ({ status: 'processing', submissionId: id, orderId: null, updatedAt: 1000 }),
  };
  await f.commands.requestCodVerification('verify', { challengeId: id, code: '012345' },
    { service, intent: 'checkout-intent' });
  assert.equal(f.snapshot().payment.codVerification.status, 'verified');
  await f.commands.submitPayment({ ...input, payment: { method: 'cod', outcome: 'success' } }, id, { service });
  assert.equal(f.snapshot().payment.status, 'processing');
  assert.equal(f.snapshot().payment.codVerification.status, 'idle');
  assert.equal(f.snapshot().payment.codVerification.challengeId, undefined);
  assert.equal(f.snapshot().payment.codVerification.maskedMobile, '********0100');
});

test('SKU admission rechecks after processing publication before dispatch', async () => {
  let admitted = true;
  let calls = 0;
  const { commands } = fixture({
    canSubmitItems: () => admitted,
    onPublish: (payment) => { if (payment.status === 'processing') admitted = false; },
  });
  await assert.rejects(commands.submitPayment(input, id, {
    service: { submitOrder: () => { calls += 1; return Promise.resolve(result()); } },
  }), { code: 'PAYMENT_DISABLED' });
  assert.equal(calls, 0);
});

test('factory construction is inert and default client initialization stays lazy across reset', async () => {
  const url = new URL('../scripts/state/internal/payment-commands.js', import.meta.url);
  const source = await readFile(url, 'utf8');
  let clients = 0;
  let requests = 0;
  const module = new SourceTextModule(source, { identifier: url.href });
  await module.link((specifier) => {
    if (specifier === '../../services/account-service.js') {
      return new SyntheticModule(['default'], function evaluate() {
        this.setExport('default', () => { throw new Error('Unexpected profile request'); });
      });
    }
    if (specifier === '../../constants/payment-constants.js') {
      return new SyntheticModule(['PAYMENT_ADMISSION_REJECTION_CODES'], function evaluate() {
        this.setExport('PAYMENT_ADMISSION_REJECTION_CODES', PAYMENT_ADMISSION_REJECTION_CODES);
      });
    }
    assert.equal(specifier, '../../services/payment-service.js');
    return new SyntheticModule(['default', 'PaymentServiceError'], function evaluate() {
      this.setExport('PaymentServiceError', PaymentServiceError);
      this.setExport('default', () => {
        clients += 1;
        return { getUpiQr: () => { requests += 1; return Promise.resolve('cached-qr'); } };
      });
    });
  });
  await module.evaluate();
  const setup = fixture({ factory: module.namespace.default });
  assert.deepEqual(setup.reads(), { state: 0, source: 0 });
  assert.equal(clients, 0);
  assert.equal(setup.publications.length, 0);
  setup.commands.resetPayment();
  assert.equal(clients, 0);
  await setup.commands.loadUpiQr();
  assert.equal(clients, 1);
  assert.equal(setup.commands.resetPayment(), setup.snapshot());
  assert.equal(setup.snapshot().payment.upiQr, 'cached-qr');
  await setup.commands.loadUpiQr();
  assert.equal(clients, 1);
  assert.equal(requests, 2);
  assert.equal(setup.reads().source, 2);
});

test('completion reads the live payment branch and publishes no unrelated application branches', async () => {
  const pending = deferred();
  const setup = fixture();
  const service = {
    submitOrder: () => pending.promise,
    getUpiQr: async () => 'new-qr',
  };
  const request = setup.commands.submitPayment(input, id, { service });
  await setup.commands.loadUpiQr({ service });
  const checkout = Object.freeze({ shippingMethodId: 'express' });
  setup.replace({ checkout });
  const { cart } = setup.snapshot();
  const submitted = result();
  pending.resolve(submitted);
  assert.equal(await request, submitted);
  assert.equal(setup.snapshot().payment.upiQr, 'new-qr');
  assert.equal(setup.snapshot().payment.order, submitted.order);
  assert.equal(setup.snapshot().checkout, checkout);
  assert.equal(setup.snapshot().cart, cart);
  assert.equal(setup.publications.length, 3);
});

test('factory instances do not share client, request, generation or projection ownership', async () => {
  const first = fixture();
  const second = fixture();
  const one = deferred();
  const two = deferred();
  const firstService = { submitOrder: () => one.promise };
  const secondService = { submitOrder: () => two.promise };
  const firstRequest = first.commands.submitPayment(input, id, { service: firstService });
  const secondRequest = second.commands.submitPayment(input, id, { service: secondService });
  assert.notEqual(firstRequest, secondRequest);
  const reset = first.commands.resetPayment();
  const submitted = result();
  one.resolve(submitted);
  assert.equal(await firstRequest, submitted);
  assert.equal(first.snapshot(), reset);
  assert.equal(second.snapshot().payment.status, 'processing');
  two.resolve(submitted);
  assert.equal(await secondRequest, submitted);
  assert.equal(second.snapshot().payment.status, 'successful');
  assert.throws(() => first.commands.submitPayment(input, id, { service: secondService }), {
    code: 'PAYMENT_BUSY',
  });
});

for (const operation of ['submit', 'submission', 'order', 'qr']) {
  test(`${operation} dispatch stays synchronous and duplicate calls retain promise identity`, async () => {
    const pending = deferred();
    const events = [];
    const controller = new AbortController();
    let setup;
    let nested;
    const dispatch = (options) => {
      assert.equal(options.signal, controller.signal);
      events.push('transport');
      return pending.promise;
    };
    const service = {
      submitOrder: (_input, _id, options) => dispatch(options),
      getSubmission: (_id, options) => dispatch(options),
      getOrder: (_id, options) => dispatch(options),
      getUpiQr: dispatch,
    };
    const call = () => {
      const options = { service, signal: controller.signal };
      if (operation === 'submit') return setup.commands.submitPayment(input, id, options);
      if (operation === 'submission') return setup.commands.checkPaymentSubmission(id, options);
      if (operation === 'order') return setup.commands.loadCompletedOrder(orderId, options);
      return setup.commands.loadUpiQr(options);
    };
    setup = fixture({
      onPublish: (payment) => {
        if (payment.status !== 'processing') return;
        events.push('processing');
        nested = call();
      },
    });
    const request = call();
    assert.deepEqual(events, operation === 'submit' ? ['processing', 'transport'] : ['transport']);
    if (operation === 'submit') assert.equal(nested, request);
    assert.equal(call(), request);
    const response = operation === 'qr' ? 'qr-data'
      : operation === 'order' ? completedOrder() : result();
    pending.resolve(response);
    assert.equal(await request, response);
    const next = call();
    assert.notEqual(next, request);
    await next;
    assert.equal(events.filter((event) => event === 'transport').length, 2);
  });
}

for (const outcome of ['successful', 'failed', 'rejected']) {
  test(`reentrant reset retains replacement ownership after a stale ${outcome} request settles`, async () => {
    const old = deferred();
    const current = deferred();
    let setup;
    let replacement;
    let replacing = false;
    const replacementInput = { ...input, payment: { method: 'cod', outcome: 'success' } };
    const calls = [];
    const service = {
      submitOrder: (value) => {
        calls.push(value.payment.method);
        return value.payment.method === 'card' ? old.promise : current.promise;
      },
    };
    setup = fixture({
      onPublish: (payment) => {
        if (payment.status !== 'processing' || replacing) return;
        replacing = true;
        setup.commands.resetPayment();
        replacement = setup.commands.submitPayment(replacementInput, id, { service });
      },
    });
    const request = setup.commands.submitPayment(input, id, { service });
    const observed = request.then((value) => ({ value }), (error) => ({ error }));
    const processing = setup.snapshot();
    const response = outcome === 'successful' ? result('old-order')
      : {
        submissionId: id, status: 'failed', orderId: null, updatedAt: 1000,
      };
    const error = new PaymentServiceError('REQUEST_TIMEOUT', true);
    if (outcome === 'rejected') old.reject(error);
    else old.resolve(response);
    assert.deepEqual(await observed, outcome === 'rejected' ? { error } : { value: response });
    assert.equal(setup.snapshot(), processing);
    assert.equal(setup.commands.submitPayment(replacementInput, id, { service }), replacement);
    const completed = result('replacement-order');
    current.resolve(completed);
    assert.equal(await replacement, completed);
    assert.equal(setup.snapshot().payment.orderId, 'replacement-order');
    assert.deepEqual(calls, ['cod', 'card']);
  });
}
