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
import { applicationEvents, APPLICATION_EVENTS } from '../scripts/events/application-events.js';
import {
  customerId, verifiedAuthState, recoveryKey, recoveryRaw,
} from './customer-payment-fixtures.mjs';

test('Confirmation context keeps valid order completion independent of optional recovery lookup', async () => {
  const submissionId = '11111111-1111-4111-8111-111111111111';
  const orderId = 'completed-order';
  const markers = new Map([[recoveryKey(), recoveryRaw(submissionId, [{ productId: 'P001', quantity: 1 }])]]);
  const order = { orderId, source: 'local', lines: [{ productId: 'P001', quantity: 1 }] };
  const lookups = [];
  let reconciliations = 0;
  const context = createOrderContext({
    authentication: verifiedAuthState(),
    route: readCommerceRoute(buildOrderConfirmationUrl('local', orderId), { count: 1, value: 'local' }),
    paymentRecovery: createPaymentRecoveryService({
      source: 'local',
      customerId,
      isCurrent: () => true,
      getStorage: () => ({
        getItem: (key) => markers.get(key) ?? null,
        setItem: (key, value) => markers.set(key, value),
        removeItem: (key) => markers.delete(key),
      }),
    }),
    state: {
      getState,
      initializeCheckoutDraft() {},
      loadCompletedOrder: async () => order,
      checkPaymentSubmission: async (id) => { lookups.push(id); throw Object.assign(new Error('Offline'), { code: 'PAYMENT_UNAVAILABLE' }); },
      clearPurchasedCartOnce: () => { reconciliations += 1; return true; },
    },
  });
  assert.equal(await context.getCompletedOrder(orderId), order);
  const completed = await context.reconcileCompletedOrder(order, () => true);
  assert.equal(completed.cart, 'pending');
  assert.equal(completed.recovery, 'retained');
  assert.deepEqual(lookups, [submissionId]);
  assert.equal(reconciliations, 0);
  await assert.rejects(
    context.reconcileCompletedOrder({ ...order, orderId: 'other-order' }, () => true),
    { code: 'INVALID_DATA' },
  );
  assert.equal(reconciliations, 0);
});

async function cartContext(source = 'local') {
  const currencyService = createCurrencyService();
  const quote = await currencyService.getRate('USD', 'USD');
  const app = {
    ...getState(),
    status: 'ready',
    commerce: { ...getState().commerce, status: 'ready', source },
    products: [{
      id: 'item', name: 'Item', price: 100, sourceCurrency: 'USD', stock: 10,
    }],
    cart: [{ productId: 'item', quantity: 1 }],
    catalogueRefresh: { status: 'ready' },
    commercePersistence: { readStatus: 'empty', writeStatus: 'idle' },
    checkout: { ...getState().checkout, persistence: { readStatus: 'empty', writeStatus: 'idle' } },
  };
  let price = { status: 'ready', quote, amounts: { item: currencyService.convertAmount(100, quote) } };
  let refresh = async () => {};
  const pricingListeners = new Set();
  const stateListeners = new Set();
  const destinations = [];
  const state = {
    getState: () => app,
    initializeCheckoutPreferences: () => app,
    refreshProducts: () => refresh(),
    subscribe(callback) {
      stateListeners.add(callback);
      callback();
      return () => stateListeners.delete(callback);
    },
  };
  const context = createOrderContext({
    state,
    currencyService,
    pricing: {
      getSnapshot: () => price,
      subscribe(callback) {
        pricingListeners.add(callback);
        callback();
        return () => pricingListeners.delete(callback);
      },
    },
    route: readCommerceRoute(buildCommerceUrl('cart', source), { count: 1, value: source }),
    lifecycle: Object.assign(new EventTarget(), {
      defaultView: Object.assign(new EventTarget(), {
        location: { assign: (url) => destinations.push(url) },
      }),
    }),
  });
  return {
    context,
    app,
    destinations,
    setRefresh(callback) { refresh = callback; },
    setCart(cart) {
      app.cart = cart;
      stateListeners.forEach((listener) => listener());
    },
    setPricingStatus(status) { price = { ...price, status }; },
    setPrice(amount, target = 'USD', rate = 1) {
      const currentQuote = { ...quote, target, rate };
      app.products = app.products.map((item) => ({ ...item, price: amount }));
      price = {
        status: 'ready',
        quote: currentQuote,
        amounts: { item: currencyService.convertAmount(amount, currentQuote) },
      };
      pricingListeners.forEach((listener) => listener());
    },
  };
}

test('Commerce events: immediate Checkout uses live quantities without waiting for named delivery', async () => {
  const fixture = await cartContext();
  const seen = [];
  const off = fixture.context.subscribeView((value) => {
    seen.push(value.order.calculation.itemCount);
  });
  fixture.setCart([{ productId: 'item', quantity: 2 }]);
  assert.deepEqual(seen, [1]);
  assert.equal(fixture.context.getSnapshot().order.calculation.itemCount, 2);
  assert.equal(await fixture.context.proceedToCheckout(), true);
  assert.deepEqual(fixture.destinations, ['/local/checkout']);
  applicationEvents.publish(APPLICATION_EVENTS.CART_CHANGED, { source: 'local' });
  fixture.setCart([]);
  assert.equal(await fixture.context.proceedToCheckout(), false);
  assert.equal(fixture.destinations.length, 1);
  off();
});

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
  assert.deepEqual(
    selectProgressSteps(checkout, ['cart']).map((step) => step.completed),
    [true, false, false, false],
  );
  const confirmation = readCommerceRoute(
    buildOrderConfirmationUrl('dummyjson', 'confirmed-checkout'),
    { count: 1, value: 'dummyjson' },
  );
  assert.deepEqual(
    selectProgressSteps(confirmation).map((step) => step.completed),
    [false, false, false, false],
  );
  assert.deepEqual(
    selectProgressSteps(
      confirmation,
      ['cart', 'checkout', 'payment', 'order-confirmation'],
      true,
    ).map((step) => step.completed),
    [true, true, true, true],
  );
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
    const route = readCommerceRoute(
      confirmation,
      { count: 1, value: source },
      { source, explicit: true },
    );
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

function observerContext() {
  let app = { ...getState() };
  let onPricingRead;
  const watchers = new Set();
  const price = { status: 'loading', amounts: {} };
  const context = createOrderContext({
    route: readCommerceRoute('/cart', { count: 1, value: 'dummyjson' }),
    state: {
      getState: () => app,
      refreshProducts: async () => {},
      subscribe(listener) {
        watchers.add(listener);
        listener();
        return () => watchers.delete(listener);
      },
    },
    pricing: {
      getSnapshot() {
        const callback = onPricingRead;
        onPricingRead = null;
        callback?.();
        return price;
      },
      subscribe(listener) { listener(); return () => {}; },
    },
  });
  return {
    context,
    watchers,
    update() { app = { ...app }; [...watchers].forEach((listener) => listener()); },
    change(changes) {
      app = { ...app, ...changes };
      [...watchers].forEach((listener) => listener());
    },
    unchanged() { [...watchers].forEach((listener) => listener()); },
    duringPricingRead(callback) { onPricingRead = callback; },
  };
}

test('Commerce events: independent Summary projections retain immediate decisions and deduplicate rendering', () => {
  const setup = observerContext();
  const seen = [[], []];
  const cleanups = seen.map((values) => setup.context.subscribeView((value) => values.push(value)));
  assert.deepEqual(seen.map((values) => values.length), [1, 1]);
  const cart = [{ productId: 'item', quantity: 2 }];
  setup.change({ cart });
  assert.equal(setup.context.getSnapshot().appState.cart, cart);
  assert.deepEqual(seen.map((values) => values.length), [1, 1]);
  applicationEvents.publish(APPLICATION_EVENTS.CART_CHANGED, { source: 'local' });
  assert.deepEqual(seen.map((values) => values.length), [1, 1]);
  applicationEvents.publish(APPLICATION_EVENTS.CART_CHANGED, { source: 'dummyjson' });
  assert.deepEqual(seen.map((values) => values.length), [2, 2]);
  applicationEvents.publish(APPLICATION_EVENTS.CART_CHANGED, { source: 'dummyjson' });
  assert.deepEqual(seen.map((values) => values.length), [2, 2]);
  setup.change({ searchQuery: 'unrelated snapshot dependency' });
  assert.deepEqual(seen.map((values) => values.length), [3, 3]);
  applicationEvents.publish(APPLICATION_EVENTS.CART_CHANGED, { source: 'dummyjson' });
  assert.deepEqual(seen.map((values) => values.length), [3, 3]);
  cleanups.forEach((off) => { off(); off(); });
  assert.equal(setup.watchers.size, 0);
  setup.change({ cart: [] });
  applicationEvents.publish(APPLICATION_EVENTS.CART_CHANGED, { source: 'dummyjson' });
  assert.deepEqual(seen.map((values) => values.length), [3, 3]);
});

test('Commerce events: Summary subscriber failures and reentrant notifications stay isolated', (testContext) => {
  const setup = observerContext();
  const diagnostics = testContext.mock.method(console, 'error', () => {});
  const seen = [];
  let armed = false;
  let offBroken;
  let offGood;
  try {
    offBroken = setup.context.subscribeView(() => { throw new Error('PRIVATE'); });
    offGood = setup.context.subscribeView((value) => {
      seen.push(value.appState.cart.length);
      if (armed && value.appState.cart.length === 1) {
        setup.change({ cart: [] });
        applicationEvents.publish(APPLICATION_EVENTS.SHIPPING_CHANGED, {
          source: 'dummyjson', methodId: 'express',
        });
      }
    });
    armed = true;
    setup.change({ cart: [{ productId: 'item', quantity: 1 }] });
    applicationEvents.publish(APPLICATION_EVENTS.CART_CHANGED, { source: 'dummyjson' });
    assert.deepEqual(seen, [0, 1, 0]);
    assert(diagnostics.mock.calls.length > 0);
    assert(diagnostics.mock.calls.every(({ arguments: args }) => (
      args.every((value) => !String(value).includes('PRIVATE'))
    )));
  } finally {
    offBroken?.();
    offGood?.();
  }
});

test('observer regression: Order derivation retires an outer read overtaken by a newer projection', () => {
  const setup = observerContext();
  const seen = [];
  const off = setup.context.subscribe((snapshot) => seen.push(snapshot));
  seen.length = 0;
  setup.duringPricingRead(() => setup.update());
  setup.unchanged();
  assert.equal(seen.length, 1);
  setup.unchanged();
  assert.equal(seen.length, 1);
  off();
});

test('observer regression: Order reentrant changes drain latest snapshots without recursion or duplicates', () => {
  const setup = observerContext();
  let armed = false;
  let depth = 0;
  let maximumDepth = 0;
  let lateOff;
  const late = [];
  const later = [];
  const offFirst = setup.context.subscribe(() => {
    depth += 1;
    maximumDepth = Math.max(maximumDepth, depth);
    if (armed) {
      armed = false;
      setup.update();
      lateOff = setup.context.subscribe((snapshot) => late.push(snapshot));
    }
    depth -= 1;
  });
  const offSecond = setup.context.subscribe((snapshot) => later.push(snapshot));
  later.length = 0;
  armed = true;
  setup.update();
  assert.equal(maximumDepth, 1);
  assert.equal(later.length, 1);
  assert.equal(late.length, 1);
  assert.equal(late[0], later[0]);
  setup.unchanged();
  assert.equal(later.length, 1);
  offFirst(); offSecond(); lateOff();
  assert.equal(setup.watchers.size, 0);
});

test('observer regression: Order subscribers removed before their turn are not called', () => {
  const setup = observerContext();
  let armed = false;
  let secondOff;
  let calls = 0;
  const firstOff = setup.context.subscribe(() => { if (armed) secondOff(); });
  secondOff = setup.context.subscribe(() => { calls += 1; });
  armed = true;
  setup.update();
  assert.equal(calls, 1);
  firstOff();
  assert.equal(setup.watchers.size, 0);
});

test('Order sync and async errors, passive routes and independently registered callbacks are isolated', async (t) => {
  const diagnostics = t.mock.method(console, 'error', () => { throw new Error('Broken sink'); });
  const setup = observerContext();
  const bad = setup.context.subscribe(() => { throw new Error('PRIVATE checkout'); });
  const rejected = setup.context.subscribe(async () => { throw new Error('PRIVATE async'); });
  let calls = 0;
  const listener = () => { calls += 1; };
  const first = setup.context.subscribe(listener);
  const second = setup.context.subscribe(listener);
  first();
  setup.update();
  assert.equal(calls, 3);
  bad(); rejected(); second();
  const passive = createOrderContext({ route: { status: 'invalid' }, state: { getState: () => ({}) } });
  assert.doesNotThrow(() => passive.subscribe(() => { throw new Error('PRIVATE passive'); })());
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(setup.watchers.size, 0);
  assert(diagnostics.mock.callCount() > 0);
  assert(diagnostics.mock.calls.flatMap(({ arguments: args }) => args)
    .every((value) => typeof value === 'string' && !value.includes('PRIVATE')));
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
  assert.throws(
    () => context.submitPayment({}, '11111111-1111-4111-8111-111111111111'),
    { code: 'PAYMENT_DISABLED' },
  );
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
