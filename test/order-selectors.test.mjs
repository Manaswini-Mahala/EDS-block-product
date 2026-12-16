/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { validateCouponConfiguration } from '../scripts/config/coupons.js';
import { calculateDisplayTotals, calculateOrderTotals, selectOrder } from '../scripts/selectors/order-selectors.js';
import createCurrencyService from '../scripts/services/currency-service.js';

const rules = validateCouponConfiguration(JSON.parse(await readFile(new URL('../data/coupons.json', import.meta.url), 'utf8')));
const tech10 = rules.coupons.find((definition) => definition.code === 'TECH10');
const uncapped = rules.coupons.find((definition) => definition.code === 'COUPON');

const snapshot = (price = 100, quantity = 1) => ({
  products: [{
    id: 'item', price, sourceCurrency: 'USD', discountPercentage: 50,
  }],
  cart: [{ productId: 'item', quantity }],
  savedForLater: [{ productId: 'saved' }],
});

test('canonical subtotal, coupon, tax and shipping use integer Money', () => {
  const result = calculateOrderTotals(snapshot(), tech10);
  assert.equal(result.totals.subtotal.minorUnits, 10000);
  assert.equal(result.totals.discount.minorUnits, 1000);
  assert.equal(result.totals.tax.minorUnits, 1620);
  assert.equal(result.totals.total.minorUnits, 10620);
  assert.equal(calculateOrderTotals(snapshot(), null, 'express').totals.total.minorUnits, 12799);
  assert.equal(calculateOrderTotals(snapshot(), null, 'same-day').totals.total.minorUnits, 13299);
});

test('coupon cap, quantities, zero prices and half-up rounding', () => {
  assert.equal(calculateOrderTotals(snapshot(3000), tech10).totals.discount.minorUnits, 20000);
  assert.equal(calculateOrderTotals(snapshot(3000), uncapped).totals.discount.minorUnits, 30000);
  assert.equal(calculateOrderTotals(snapshot(100), uncapped).totals.total.minorUnits, 10620);
  assert.equal(calculateOrderTotals(snapshot(0, 3)).totals.total.minorUnits, 0);
  assert.equal(calculateOrderTotals(snapshot(0.05), tech10).totals.discount.minorUnits, 1);
  assert.equal(calculateOrderTotals(snapshot(1.005, 2)).totals.subtotal.minorUnits, 202);
  assert.equal(calculateOrderTotals(snapshot(1.005, 2)).itemCount, 2);
});

test('fixed discounts obey maximum and merchandise caps without changing tax or shipping', () => {
  const flat = rules.coupons.find((definition) => definition.code === 'FLAT10');
  const fixed = calculateOrderTotals(snapshot(100), flat, 'express');
  assert.equal(fixed.totals.discount.minorUnits, 1000);
  assert.equal(fixed.totals.tax.minorUnits, 1620);
  assert.equal(fixed.totals.total.minorUnits, 11619);
  assert.equal(calculateOrderTotals(snapshot(5), flat).totals.discount.minorUnits, 500);
  assert.equal(calculateOrderTotals(snapshot(5), flat).totals.total.minorUnits, 0);
  assert.equal(calculateOrderTotals(snapshot(100), {
    ...flat, maximumDiscountMinor: 500,
  }).totals.discount.minorUnits, 500);
  const save = rules.coupons.find((definition) => definition.code === 'SAVE15');
  assert.equal(calculateOrderTotals(snapshot(99.99), save).status, 'invalid');
  assert.equal(calculateOrderTotals(snapshot(100), save).totals.discount.minorUnits, 1500);
  assert.equal(calculateOrderTotals(snapshot(400), save).totals.discount.minorUnits, 5000);
});

test('missing prices, bad shipping, invalid coupons and unsafe totals fail closed', () => {
  const missing = snapshot();
  delete missing.products[0].price;
  [missing, snapshot(-1), snapshot(Infinity), snapshot(100, 0),
    snapshot(Number.MAX_SAFE_INTEGER), snapshot(1, Number.MAX_SAFE_INTEGER)]
    .forEach((value) => {
      assert.equal(calculateOrderTotals(value).status, 'invalid');
    });
  assert.equal(calculateOrderTotals(snapshot(), null, 'unknown').status, 'invalid');
  assert.equal(calculateOrderTotals(snapshot(), 'BAD').status, 'invalid');
});

test('display components reconcile using one quote without changing canonical totals', async () => {
  const service = createCurrencyService();
  const quote = { ...await service.getRate('USD', 'USD'), target: 'EUR', rate: 0.33333 };
  const state = {
    ...snapshot(1.005, 3),
    catalogueRefresh: { status: 'ready' },
    commercePersistence: { readStatus: 'success', writeStatus: 'success' },
  };
  state.products[0].stock = 10;
  const pricing = { status: 'ready', quote, amounts: { item: service.convertAmount(1.005, quote) } };
  const preferences = {
    shippingMethodId: 'express',
    appliedCoupon: { definition: tech10 },
    coupon: { status: 'valid' },
    persistence: { readStatus: 'empty', writeStatus: 'idle' },
  };
  const result = selectOrder(state, pricing, preferences, service);
  const units = Object.fromEntries(
    Object.entries(result.display).map(([key, amount]) => [key, amount.minorUnits]),
  );
  assert.equal(units.subtotal, pricing.amounts.item.minorUnits * 3);
  assert.equal(units.total, units.subtotal - units.discount + units.tax + units.shipping);
  assert.equal(result.calculation.totals.total.currency, 'USD');
  assert.equal(result.workflowAvailable, true);
  assert.equal(result.merchandiseEligible, true);
  assert.equal(result.display.total.currency, 'EUR');
  assert.equal(
    service.convertMoney({
      currency: 'USD',
      fractionDigits: 2,
      minorUnits: Number.MAX_SAFE_INTEGER,
    }, { ...quote, target: 'USD', rate: 1 }).minorUnits,
    Number.MAX_SAFE_INTEGER,
  );
});

async function orderFixture(target = 'USD', rate = 1) {
  const service = createCurrencyService();
  const quote = { ...await service.getRate('USD', 'USD'), target, rate };
  const state = {
    ...snapshot(1.005, 3),
    catalogueRefresh: { status: 'ready' },
    commercePersistence: { readStatus: 'empty', writeStatus: 'idle' },
  };
  state.products[0].stock = 10;
  const pricing = { status: 'ready', quote, amounts: { item: service.convertAmount(1.005, quote) } };
  const preferences = {
    shippingMethodId: 'standard',
    appliedCoupon: { definition: tech10 },
    coupon: { status: 'valid' },
    persistence: { readStatus: 'empty', writeStatus: 'idle' },
  };
  return {
    service, state, pricing, preferences,
  };
}

test('shipping changes only shipping and payable total, never discounted merchandise tax', async () => {
  await Promise.all([['USD', 1], ['INR', 83.12345], ['EUR', 0.92345], ['GBP', 0.78123]]
    .map(async ([target, rate]) => {
      const fixture = await orderFixture(target, rate);
      const {
        state, pricing, preferences, service,
      } = fixture;
      const base = selectOrder(state, pricing, preferences, service);
      ['express', 'same-day'].forEach((shippingMethodId) => {
        const next = selectOrder(state, pricing, { ...preferences, shippingMethodId }, service);
        ['subtotal', 'discount', 'tax'].forEach((component) => {
          assert.deepEqual(next.calculation.totals[component], base.calculation.totals[component]);
          assert.deepEqual(next.display[component], base.display[component]);
        });
        assert.equal(
          next.display.total.minorUnits - base.display.total.minorUnits,
          next.display.shipping.minorUnits,
        );
        assert.equal(
          next.calculation.totals.total.minorUnits - base.calculation.totals.total.minorUnits,
          shippingMethodId === 'express' ? 999 : 1499,
        );
      });
    }));
});

test('all supported currencies reconcile displayed components and preserve canonical USD', async () => {
  await Promise.all([['USD', 1], ['EUR', 0.92345], ['GBP', 0.78123], ['INR', 83.12345]]
    .map(async ([target, rate]) => {
      const {
        state, pricing, preferences, service,
      } = await orderFixture(target, rate);
      const result = selectOrder(state, pricing, preferences, service);
      const { display } = result;
      assert.deepEqual(
        calculateDisplayTotals(
          result.cart.lines,
          result.calculation.totals,
          pricing.quote,
          service,
        ),
        display,
      );
      assert.equal(display.total.currency, target);
      assert.equal(display.subtotal.minorUnits, pricing.amounts.item.minorUnits * 3);
      const reconciled = display.subtotal.minorUnits - display.discount.minorUnits
        + display.tax.minorUnits + display.shipping.minorUnits;
      assert.equal(display.total.minorUnits, reconciled);
      assert.equal(result.calculation.totals.total.minorUnits, 322);
      assert.equal(result.calculation.totals.total.currency, 'USD');
      assert.equal(result.calculationValid, true);
      assert.equal(result.persistenceReady, true);
      assert.equal(result.canProceed, true);
    }));
});

test('readiness distinguishes merchandise, calculation, storage and available Checkout workflow', async () => {
  const {
    state, pricing, preferences, service,
  } = await orderFixture();
  preferences.persistence.writeStatus = 'storage-error';
  let result = selectOrder(state, pricing, preferences, service);
  assert.equal(result.merchandiseEligible, true);
  assert.equal(result.calculationValid, true);
  assert.equal(result.persistenceReady, false);
  assert.equal(result.workflowAvailable, true);
  assert.equal(result.canProceed, false);
  state.products[0].stock = null;
  result = selectOrder(state, pricing, preferences, service);
  assert.equal(result.merchandiseEligible, false);
  assert.equal(result.calculationValid, true);
  preferences.coupon.status = 'pending';
  preferences.appliedCoupon = null;
  result = selectOrder(state, pricing, preferences, service);
  assert.equal(result.display, null);
  assert.equal(result.calculationValid, false);
});

test('missing component prices and expired quotes never produce partial order totals', async () => {
  const {
    state, pricing, preferences, service,
  } = await orderFixture();
  assert.equal(selectOrder(state, { ...pricing, amounts: {} }, preferences, service).display, null);
  const expired = { ...pricing, quote: { ...pricing.quote, expiresAt: Date.now() - 1 } };
  assert.equal(selectOrder(state, expired, preferences, service).display, null);
  state.cart.push({ productId: 'missing', quantity: 1 });
  const result = selectOrder(state, pricing, preferences, service);
  assert.equal(result.calculation.status, 'invalid');
  assert.equal(result.display, null);
  assert.equal(result.merchandiseEligible, false);
});

test('failed or pending replacement attempts keep the already applied discount', async () => {
  const {
    state, pricing, preferences, service,
  } = await orderFixture();
  const before = selectOrder(state, pricing, preferences, service).display;
  ['pending', 'invalid', 'error'].forEach((status) => {
    preferences.coupon = { code: 'BAD', status };
    assert.deepEqual(selectOrder(state, pricing, preferences, service).display, before);
  });
  preferences.appliedCoupon = null;
  preferences.coupon.status = 'invalid';
  const result = selectOrder(state, pricing, preferences, service);
  assert.equal(result.display.discount.minorUnits, 0);
  assert.equal(result.calculation.totals.total.minorUnits, 358);
});
