import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { SourceTextModule, SyntheticModule } from 'node:vm';
import checkoutConfig, { shippingMethods } from '../scripts/config/checkout.js';
import { isCouponCode } from '../scripts/config/coupons.js';
import createCheckoutPersistenceService from '../scripts/services/checkout-persistence-service.js';
import createCouponService, {
  cartFingerprint, validateCouponEligibility,
} from '../scripts/services/coupon-service.js';
import { calculateOrderTotals } from '../scripts/selectors/order-selectors.js';

const moduleUrl = new URL('../scripts/state/internal/checkout-preferences-commands.js', import.meta.url);
const source = await readFile(moduleUrl, 'utf8');
const configuration = JSON.parse(await readFile(new URL('../data/coupons.json', import.meta.url)));
const key = 'product-discovery.checkout-preferences.v1.local';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

async function fixture({ saved, request = async () => true, coupons = configuration.coupons } = {}) {
  const values = new Map(saved ? [[key, JSON.stringify(saved)]] : []);
  const events = [];
  const calls = { state: 0, selection: 0, storage: 0, configuration: 0, requests: 0 };
  let failure = '';
  let selection = { source: 'local', explicit: true };
  let onPublish = () => {};
  let snapshot = Object.freeze({
    status: 'ready',
    products: Object.freeze([Object.freeze({
      id: 'P001', name: 'Example', price: 200, sourceCurrency: 'USD', stock: 10, availability: true,
    })]),
    cart: Object.freeze([Object.freeze({ productId: 'P001', quantity: 1, referenceUnitPriceMinor: 20000 })]),
    payment: Object.freeze({ status: 'idle' }),
    checkoutDetails: Object.freeze({ contact: Object.freeze({}) }),
    checkout: Object.freeze({
      shippingMethodId: 'standard',
      appliedCoupon: null,
      coupon: Object.freeze({ code: null, status: 'none', fingerprint: null, message: '' }),
      persistence: Object.freeze({ readStatus: 'idle', writeStatus: 'idle' }),
    }),
  });
  const dependencies = {
    getState() { calls.state += 1; return snapshot; },
    publishCheckout(checkout) {
      assert(Object.isFrozen(checkout));
      events.push('publish');
      snapshot = Object.freeze({ ...snapshot, checkout });
      onPublish(snapshot);
      return snapshot;
    },
    getSourceSelection() { calls.selection += 1; return selection; },
  };
  const exportsByPath = {
    '../../config/checkout.js': { default: checkoutConfig, shippingMethods },
    '../../config/coupons.js': { isCouponCode },
    '../../selectors/order-selectors.js': { calculateOrderTotals },
    '../../services/checkout-persistence-service.js': {
      default: () => createCheckoutPersistenceService({
        getStorage() {
          calls.storage += 1;
          if (failure === 'access') throw new Error('Denied');
          return {
            getItem(id) { events.push('read'); return values.get(id) ?? null; },
            setItem(id, value) {
              events.push('write');
              if (failure === 'write') throw new Error('Denied');
              values.set(id, value);
            },
          };
        },
      }),
    },
    '../../services/coupon-service.js': {
      cartFingerprint,
      validateCouponEligibility,
      default: () => createCouponService({
        loadConfiguration() { calls.configuration += 1; return { coupons }; },
        request(code, context) { calls.requests += 1; return request(code, context); },
        now: () => Date.now(),
      }),
    },
  };
  const modules = new Map(Object.entries(exportsByPath).map(([specifier, exports]) => [
    specifier, new SyntheticModule(Object.keys(exports), function populate() {
      Object.entries(exports).forEach(([name, value]) => this.setExport(name, value));
    }),
  ]));
  const module = new SourceTextModule(source, { identifier: moduleUrl.href });
  await module.link((specifier) => {
    assert(modules.has(specifier), `Unexpected factory dependency: ${specifier}`);
    return modules.get(specifier);
  });
  await module.evaluate();
  return {
    commands: module.namespace.default(dependencies),
    calls,
    values,
    events,
    getState: () => snapshot,
    replaceState: (next) => { snapshot = next; },
    setSelection: (next) => { selection = next; },
    setFailure: (next) => { failure = next; },
    onPublish: (callback) => { onPublish = callback; },
  };
}

test('construction is inert and hydration never resolves an absent or implicit source', async () => {
  const setup = await fixture();
  assert.deepEqual(setup.calls, { state: 0, selection: 0, storage: 0, configuration: 0, requests: 0 });
  assert.deepEqual(setup.events, []);
  setup.commands.reconcileCoupon(setup.getState());
  assert.equal(setup.calls.selection, 0);
  setup.replaceState(Object.freeze({ ...setup.getState(), status: 'idle' }));
  assert.throws(() => setup.commands.initializeCheckoutPreferences(), /catalogue first/);
  assert.equal(setup.calls.selection, 0);
  setup.replaceState(Object.freeze({ ...setup.getState(), status: 'ready' }));
  for (const selection of [null, { source: 'local', explicit: false }]) {
    setup.setSelection(selection);
    assert.throws(() => setup.commands.initializeCheckoutPreferences(), /Explicit catalogue/);
  }
  assert.equal(setup.calls.storage, 0);
  assert.equal(setup.calls.configuration, 0);
});

test('hydration is read-only and live checkout changes persist before scoped publication', async () => {
  const setup = await fixture({
    saved: { version: 1, source: 'local', shippingMethodId: 'express', couponCode: null },
  });
  setup.commands.initializeCheckoutPreferences();
  assert.equal(setup.getState().checkout.shippingMethodId, 'express');
  assert.deepEqual(setup.events, ['read', 'publish']);
  const current = setup.getState();
  const attempted = Object.freeze({
    ...current.checkout.coupon, code: 'UNVERIFIED', status: 'invalid',
  });
  setup.replaceState(Object.freeze({
    ...current, checkout: Object.freeze({ ...current.checkout, coupon: attempted }),
  }));
  setup.events.length = 0;
  setup.onPublish((snapshot) => {
    assert.equal(JSON.parse(setup.values.get(key)).shippingMethodId, snapshot.checkout.shippingMethodId);
  });
  const next = setup.commands.setShippingMethod('same-day');
  assert.equal(next.checkout.coupon, attempted);
  assert.equal(JSON.parse(setup.values.get(key)).couponCode, null);
  for (const branch of ['products', 'cart', 'payment', 'checkoutDetails']) {
    assert.equal(next[branch], current[branch]);
  }
  assert.deepEqual(setup.events, ['write', 'publish']);
  setup.events.length = 0;
  assert.equal(setup.commands.setShippingMethod('same-day'), next);
  assert.equal(setup.commands.initializeCheckoutPreferences(), next);
  assert.deepEqual(setup.events, []);
});

test('factories independently own hydration, blocked writes, saved intent and pending revisions', async () => {
  const pending = deferred();
  const first = await fixture({ request: () => pending.promise });
  const second = await fixture();
  first.setFailure('access');
  first.commands.initializeCheckoutPreferences();
  assert.throws(() => second.commands.setShippingMethod('express'), /Initialize/);
  second.commands.initializeCheckoutPreferences();
  second.commands.setShippingMethod('express');
  assert.throws(() => first.commands.retryCheckoutPersistence(), /Confirm replacement/);
  first.setFailure('');
  first.commands.retryCheckoutPersistence(true);
  const firstRequest = first.commands.applyCoupon('COUPON');
  const secondRequest = second.commands.applyCoupon('COUPON');
  assert.notEqual(firstRequest, secondRequest);
  first.commands.removeCoupon();
  await secondRequest;
  assert.equal(second.getState().checkout.appliedCoupon.definition.code, 'COUPON');
  pending.resolve(true);
  await firstRequest;
  assert.equal(first.getState().checkout.coupon.status, 'none');
  assert.equal(JSON.parse(first.values.get(key)).couponCode, null);
  assert.equal(JSON.parse(second.values.get(key)).couponCode, 'COUPON');
});

test('pending requests register before publication, coalesce reentrantly and dispatch asynchronously', async () => {
  const pending = deferred();
  const started = deferred();
  const setup = await fixture({ request: () => { started.resolve(); return pending.promise; } });
  setup.commands.initializeCheckoutPreferences();
  let nested;
  setup.onPublish((snapshot) => {
    if (snapshot.checkout.coupon.status === 'pending') nested = setup.commands.applyCoupon('COUPON');
  });
  const request = setup.commands.applyCoupon(' coupon ');
  assert.equal(setup.getState().checkout.coupon.status, 'pending');
  assert.equal(setup.calls.requests, 0);
  assert.equal(nested, request);
  assert.equal(setup.commands.applyCoupon('COUPON'), request);
  assert.equal(setup.commands.revalidateCoupon(), request);
  await started.promise;
  assert.equal(setup.calls.requests, 1);
  pending.resolve(true);
  assert.equal(await request, setup.getState());
  assert.equal(setup.getState().checkout.appliedCoupon.definition.code, 'COUPON');
  assert.deepEqual(setup.events.slice(-2), ['write', 'publish']);
});

for (const outcome of ['success', 'invalid', 'error']) {
  test(`stale ${outcome} validation cannot replace a newer applied coupon or persist it`, async () => {
    const pending = deferred();
    const setup = await fixture({ request: (code) => (code === 'COUPON' ? pending.promise : true) });
    const first = setup.commands.applyCoupon('COUPON');
    await setup.commands.applyCoupon('TECH10');
    const current = setup.getState();
    setup.events.length = 0;
    if (outcome === 'error') pending.reject(new Error('Unavailable'));
    else pending.resolve(outcome === 'success');
    assert.equal(await first, current);
    assert.equal(setup.getState(), current);
    assert.equal(current.checkout.appliedCoupon.definition.code, 'TECH10');
    assert.equal(JSON.parse(setup.values.get(key)).couponCode, 'TECH10');
    assert.deepEqual(setup.events, []);
  });
}

test('removing a pending coupon retires validation and durably clears saved intent', async () => {
  const pending = deferred();
  const setup = await fixture({ request: () => pending.promise });
  const request = setup.commands.applyCoupon('COUPON');
  const removed = setup.commands.removeCoupon();
  assert.equal(removed.checkout.coupon.status, 'none');
  assert.equal(JSON.parse(setup.values.get(key)).couponCode, null);
  setup.events.length = 0;
  pending.resolve(true);
  assert.equal(await request, removed);
  assert.equal(setup.getState(), removed);
  assert.deepEqual(setup.events, []);
});

test('shipping retains applied entitlement and saved intent during pending and invalid replacement', async () => {
  const pending = deferred();
  const setup = await fixture({ request: (code) => (code === 'TECH10' ? pending.promise : true) });
  await setup.commands.applyCoupon('COUPON');
  const applied = setup.getState().checkout.appliedCoupon;
  const replacement = setup.commands.applyCoupon('TECH10');
  const attempted = setup.getState().checkout.coupon;
  setup.commands.setShippingMethod('express');
  assert.equal(setup.getState().checkout.appliedCoupon, applied);
  assert.equal(setup.getState().checkout.coupon, attempted);
  assert.equal(JSON.parse(setup.values.get(key)).couponCode, 'COUPON');
  pending.resolve(false);
  await replacement;
  assert.equal(setup.getState().checkout.coupon.status, 'invalid');
  setup.commands.setShippingMethod('same-day');
  assert.equal(setup.getState().checkout.appliedCoupon, applied);
  assert.equal(setup.getState().checkout.coupon.code, 'TECH10');
  assert.equal(JSON.parse(setup.values.get(key)).couponCode, 'COUPON');
});

test('blocked storage and failed writes require explicit recovery without rolling back memory', async () => {
  const setup = await fixture();
  setup.setFailure('access');
  setup.commands.initializeCheckoutPreferences();
  assert.equal(setup.getState().checkout.persistence.readStatus, 'storage-unavailable');
  setup.commands.setShippingMethod('express');
  assert.equal(setup.getState().checkout.persistence.writeStatus, 'invalid-data');
  assert.throws(() => setup.commands.retryCheckoutPersistence(), /Confirm replacement/);
  setup.setFailure('');
  setup.commands.retryCheckoutPersistence(true);
  assert.equal(JSON.parse(setup.values.get(key)).shippingMethodId, 'express');
  setup.setFailure('write');
  const unsaved = setup.commands.setShippingMethod('same-day');
  assert.equal(unsaved.checkout.shippingMethodId, 'same-day');
  assert.equal(unsaved.checkout.persistence.writeStatus, 'storage-error');
  assert.equal(JSON.parse(setup.values.get(key)).shippingMethodId, 'express');
  const reads = setup.events.filter((event) => event === 'read').length;
  assert.equal(setup.commands.initializeCheckoutPreferences(true), unsaved);
  assert.equal(setup.events.filter((event) => event === 'read').length, reads);
  setup.setFailure('');
  setup.commands.retryCheckoutPersistence();
  assert.equal(JSON.parse(setup.values.get(key)).shippingMethodId, 'same-day');
  assert.equal(setup.getState().checkout.persistence.writeStatus, 'success');
});

for (const reason of ['minimum', 'expired']) {
  test(`external reconciliation rechecks ${reason} eligibility and clears saved entitlement`, async (context) => {
    context.mock.timers.enable({ apis: ['Date'], now: 1700000000000 });
    const definition = {
      code: 'GUARDED', type: 'fixed', amountMinor: 100, active: true,
      ...(reason === 'minimum' ? { minimumSubtotalMinor: 10000 }
        : { expiresAt: new Date(Date.now() + 1000).toISOString() }),
    };
    const setup = await fixture({ coupons: [definition] });
    await setup.commands.applyCoupon('GUARDED');
    assert.equal(setup.getState().checkout.appliedCoupon.definition.code, 'GUARDED');
    if (reason === 'minimum') {
      setup.replaceState(Object.freeze({
        ...setup.getState(),
        products: Object.freeze([Object.freeze({ ...setup.getState().products[0], price: 50 })]),
      }));
    } else context.mock.timers.tick(1000);
    assert.equal(setup.getState().checkout.coupon.status, 'valid');
    setup.commands.reconcileCoupon(setup.getState());
    await setup.commands.revalidateCoupon();
    const checkout = setup.getState().checkout;
    assert.equal(checkout.appliedCoupon, null);
    assert.equal(checkout.coupon.reason, reason);
    assert.match(checkout.coupon.message, /GUARDED is no longer eligible\./);
    assert.equal(JSON.parse(setup.values.get(key)).couponCode, null);
  });
}
