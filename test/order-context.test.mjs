/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createOrderContext } from '../scripts/controllers/order-context.js';
import {
  readCommerceRoute, buildCommerceUrl, buildOrderConfirmationUrl,
} from '../scripts/utils/product-navigation.js';
import { getState } from '../scripts/state/app-state.js';
import { selectProgressSteps } from '../blocks/checkout-progress/checkout-progress.js';
import createCurrencyService from '../scripts/services/currency-service.js';
import createPaymentRecoveryService from '../scripts/services/payment-recovery-service.js';

test('Confirmation context keeps valid order completion independent of optional recovery lookup', async () => {
  const submissionId = '11111111-1111-4111-8111-111111111111';
  const orderId = 'completed-order';
  const markers = new Map([['product-discovery.payment-submission.v1.local', submissionId]]);
  const order = { orderId, source: 'local', lines: [{ productId: 'P001', quantity: 1 }] };
  const lookups = [];
  let reconciliations = 0;
  const context = createOrderContext({
    route: readCommerceRoute(buildOrderConfirmationUrl('local', orderId), { count: 1, value: 'local' }),
    paymentRecovery: createPaymentRecoveryService({ source: 'local', getStorage: () => ({
      getItem: (key) => markers.get(key) ?? null,
      setItem: (key, value) => markers.set(key, value),
      removeItem: (key) => markers.delete(key),
    }) }),
    state: {
      initializeCheckoutDraft() {},
      loadCompletedOrder: async () => order,
      checkPaymentSubmission: async (id) => { lookups.push(id); throw new Error('Offline'); },
      clearPurchasedCartOnce: () => { reconciliations += 1; return true; },
    },
  });
  assert.equal(await context.getCompletedOrder(orderId), order);
  const completed = await context.reconcileCompletedOrder(order, () => true);
  assert.equal(completed.cart, 'reconciled');
  assert.equal(completed.recovery, 'retained');
  assert.deepEqual(lookups, [submissionId]);
  assert.equal(reconciliations, 1);
  await assert.rejects(context.reconcileCompletedOrder({ ...order, orderId: 'other-order' }, () => true),
    { code: 'INVALID_DATA' });
  assert.equal(reconciliations, 1);
});

async function cartContext(source = 'local') {
  const currencyService = createCurrencyService();
  const quote = await currencyService.getRate('USD', 'USD');
  const app = { ...getState(), status: 'ready',
    products: [{ id: 'item', name: 'Item', price: 100, sourceCurrency: 'USD', stock: 10 }],
    cart: [{ productId: 'item', quantity: 1 }],
    catalogueRefresh: { status: 'ready' },
    commercePersistence: { readStatus: 'empty', writeStatus: 'idle' },
    checkout: { ...getState().checkout, persistence: { readStatus: 'empty', writeStatus: 'idle' } } };
  let price = { status: 'ready', quote, amounts: { item: currencyService.convertAmount(100, quote) } };
  let refresh = async () => {};
  const pricingListeners = new Set();
  const destinations = [];
  const state = { getState: () => app, refreshProducts: () => refresh(),
    subscribe(callback) { callback(); return () => {}; } };
  const context = createOrderContext({ state, currencyService,
    pricing: { getSnapshot: () => price,
      subscribe(callback) { pricingListeners.add(callback); callback(); return () => pricingListeners.delete(callback); } },
    route: readCommerceRoute(buildCommerceUrl('cart', source), { count: 1, value: source }),
    lifecycle: { defaultView: { location: { assign: (url) => destinations.push(url) } } } });
  return { context, app, destinations,
    setRefresh(callback) { refresh = callback; },
    setPricingStatus(status) { price = { ...price, status }; },
    setPrice(amount, target = 'USD', rate = 1) {
      const currentQuote = { ...quote, target, rate };
      app.products = app.products.map((item) => ({ ...item, price: amount }));
      price = { status: 'ready', quote: currentQuote,
        amounts: { item: currencyService.convertAmount(amount, currentQuote) } };
      pricingListeners.forEach((listener) => listener());
    } };
}

test('final Cart check coalesces duplicate activation and requires changed-price review then a fresh retry', async () => {
  const fixture = await cartContext();
  let release;
  let refreshes = 0;
  const gate = new Promise((resolve) => { release = resolve; });
  fixture.setRefresh(async () => { refreshes += 1; await gate; fixture.setPrice(120); });
  const first = fixture.context.proceedToCheckout();
  assert.equal(fixture.context.getSnapshot().checking, true);
  assert.equal(fixture.context.proceedToCheckout(), first);
  assert.equal(refreshes, 1);
  release();
  assert.equal(await first, false);
  assert.match(fixture.context.getSnapshot().navigationMessage, /Prices updated/);
  assert.equal(fixture.context.getSnapshot().order.canProceed, true);
  assert.equal(fixture.destinations.length, 0);
  assert.equal(await fixture.context.proceedToCheckout(), true);
  assert.equal(refreshes, 2);
  assert.deepEqual(fixture.destinations, ['/local/checkout']);
});

test('changed payable currency requires review and final verification errors never navigate', async () => {
  const fixture = await cartContext('dummyjson');
  fixture.setRefresh(async () => fixture.setPrice(100, 'EUR', 0.9));
  assert.equal(await fixture.context.proceedToCheckout(), false);
  assert.match(fixture.context.getSnapshot().navigationMessage, /Prices updated/);
  fixture.setRefresh(async () => { throw new Error('Unavailable'); });
  assert.equal(await fixture.context.proceedToCheckout(), false);
  assert.match(fixture.context.getSnapshot().navigationMessage, /could not be verified/);
  assert.equal(fixture.context.getSnapshot().checking, false);
  assert.equal(fixture.destinations.length, 0);
});

test('final Cart verification waits for existing dependent pricing work to settle before review', async () => {
  const fixture = await cartContext();
  fixture.setRefresh(async () => fixture.setPricingStatus('loading'));
  const request = fixture.context.proceedToCheckout();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(fixture.context.getSnapshot().checking, true);
  fixture.setPrice(120);
  assert.equal(await request, false);
  assert.match(fixture.context.getSnapshot().navigationMessage, /Prices updated/);
  assert.equal(fixture.destinations.length, 0);
});

test('Progress preserves explicit completed/current/upcoming states without inferring completion from URL', () => {
  const route = readCommerceRoute('/payment', { count: 1, value: 'dummyjson' });
  const unvalidated = selectProgressSteps(route);
  assert.equal(unvalidated.filter((step) => step.current).length, 1);
  assert.equal(unvalidated[2].current, true);
  assert.equal(unvalidated.some((step) => step.completed), false);
  const validated = selectProgressSteps(route, ['cart', 'checkout']);
  assert.deepEqual(validated.map((step) => step.completed), [true, true, false, false]);
  const checkout = readCommerceRoute('/checkout', { count: 1, value: 'dummyjson' });
  assert.deepEqual(selectProgressSteps(checkout, ['cart']).map((step) => step.completed),
    [true, false, false, false]);
  const confirmation = readCommerceRoute(buildOrderConfirmationUrl('dummyjson', 'confirmed-checkout'),
    { count: 1, value: 'dummyjson' });
  assert.deepEqual(selectProgressSteps(confirmation).map((step) => step.completed),
    [false, false, false, false]);
  assert.deepEqual(selectProgressSteps(confirmation,
    ['cart', 'checkout', 'payment', 'order-confirmation'], true).map((step) => step.completed),
  [true, true, true, true]);
});

test('commerce routes require exact explicit source metadata and never claim completed validation', () => {
  ['local', 'dummyjson'].forEach((source) => {
    ['cart', 'checkout', 'payment'].forEach((step) => {
      const url = buildCommerceUrl(step, source);
      const route = readCommerceRoute(url, { count: 1, value: source }, { source, explicit: true });
      assert.equal(route.step, step);
      assert.equal(route.implemented, true);
      assert.equal(readCommerceRoute(`${url}?source=${source}`, { count: 1, value: source }).status, 'invalid');
      assert.equal(readCommerceRoute(url, { count: 0, value: '' }).status, 'invalid');
      assert.equal(readCommerceRoute(url, { count: 1, value: source }, { source, explicit: false }).status, 'invalid');
    });
    const confirmation = buildOrderConfirmationUrl(source, 'confirmed-checkout');
    const route = readCommerceRoute(confirmation, { count: 1, value: source }, { source, explicit: true });
    assert.equal(route.step, 'order-confirmation');
    assert.equal(route.orderId, 'confirmed-checkout');
    assert.equal(route.implemented, true);
  });
});

test('unimplemented and invalid order contexts are passive', () => {
  const state = { getState: () => ({}), subscribe: () => assert.fail('Unexpected subscription') };
  const pricing = { getSnapshot: () => assert.fail('Unexpected pricing access') };
  [{ status: 'invalid' }, { status: 'selected', implemented: false }].forEach((route) => {
    const context = createOrderContext({ state, pricing, route });
    const off = context.subscribe((snapshot) => assert.equal(snapshot.order, null));
    off();
  });
});

test('active order contexts share subscriptions, isolate listeners and clean up exactly once', () => {
  let stateListeners = 0;
  let priceListeners = 0;
  let refreshes = 0;
  let stateUpdate;
  const state = {
    getState,
    subscribe(callback) {
      stateListeners += 1;
      stateUpdate = callback;
      callback();
      return () => { stateListeners -= 1; };
    },
    refreshProducts() { refreshes += 1; return Promise.resolve(); },
  };
  const pricing = {
    getSnapshot: () => ({ status: 'loading', amounts: {} }),
    subscribe(callback) {
      priceListeners += 1;
      callback();
      return () => { priceListeners -= 1; };
    },
  };
  const context = createOrderContext({
    state, pricing, route: readCommerceRoute('/cart', { count: 1, value: 'dummyjson' }),
  });
  const broken = context.subscribe(() => { throw new Error('Consumer'); });
  let calls = 0;
  const off = context.subscribe(() => { calls += 1; });
  assert.equal(stateListeners, 1);
  assert.equal(priceListeners, 1);
  assert.equal(refreshes, 1);
  stateUpdate();
  assert(calls > 1);
  broken();
  broken();
  assert.equal(stateListeners, 1);
  off();
  off();
  assert.equal(stateListeners, 0);
  assert.equal(priceListeners, 0);
  const before = calls;
  stateUpdate();
  assert.equal(calls, before);
});

test('Checkout registration stays passive and stale handles cannot change a new instance', () => {
  const element = { closest: () => true };
  const state = { getState: () => assert.fail('Registration read State') };
  const pricing = { getSnapshot: () => assert.fail('Registration accessed pricing') };
  const context = createOrderContext({
    state, pricing, route: { status: 'selected', step: 'checkout', implemented: false },
  });
  const first = context.registerSection(element, 'shipping');
  const second = context.registerSection(element, 'shipping');
  first.dispose(); first.update('ready'); second.update('ready'); second.dispose();
  assert.equal(context.attemptValidation instanceof Function, true);
});

test('independent and future-route registrations do not enforce Checkout composition', () => {
  const context = createOrderContext({
    state: { getState: () => ({}) },
    pricing: {},
    route: { status: 'selected', step: 'payment', implemented: false },
  });
  const handle = context.registerSection({ closest: () => true }, 'contact');
  handle.update('ready'); handle.dispose();
  assert.equal(context.attemptValidation(), null);
  assert.throws(() => context.submitPayment({}, '11111111-1111-4111-8111-111111111111'),
    { code: 'PAYMENT_DISABLED' });
});

test('payment foundation cannot activate from Cart or bypass mounted Checkout validation', async () => {
  const { context } = await cartContext();
  await assert.rejects(context.preparePaymentReview(), { code: 'PAYMENT_DISABLED' });
  assert.equal(context.replacePaymentCheckout, undefined);
});

test('Pay preparation coalesces before rejection and preserves customer state on an invalid route', async () => {
  const { context } = await cartContext();
  const before = context.getSnapshot().appState;
  const first = context.preparePaymentReview();
  assert.equal(context.preparePaymentReview(), first);
  await assert.rejects(first, { code: 'PAYMENT_DISABLED' });
  const after = context.getSnapshot().appState;
  assert.equal(after.cart, before.cart);
  assert.equal(after.checkout, before.checkout);
  assert.equal(after.checkoutDetails, before.checkoutDetails);
});
