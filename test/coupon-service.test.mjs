/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import createCouponService, {
  cartFingerprint, validateCouponEligibility,
} from '../scripts/services/coupon-service.js';
import { validateCouponConfiguration } from '../scripts/config/coupons.js';

const configuration = validateCouponConfiguration(JSON.parse(await readFile(new URL('../data/coupons.json', import.meta.url), 'utf8')));
const time = Date.parse('2026-12-14T00:00:00Z');
const context = { source: 'local', hasItems: true, fingerprint: 'cart' };
const definition = (code) => configuration.coupons.find((coupon) => coupon.code === code);
const service = createCouponService({
  loadConfiguration: async () => configuration, now: () => time,
});

test('legacy coupons, fixed amounts, existence, activity and empty carts retain eligibility rules', async () => {
  assert.equal((await service.validateCoupon('COUPON', context)).status, 'valid');
  assert.equal((await service.validateCoupon('FLAT10', context)).definition.amountMinor, 1000);
  assert.equal((await service.validateCoupon('UNKNOWN', context)).reason, 'invalid');
  assert.equal(
    (await service.validateCoupon('FLAT10', { ...context, hasItems: false })).reason,
    'empty',
  );
  assert.equal(validateCouponEligibility({ ...definition('FLAT10'), active: false }, 10000, time)
    .reason, 'inactive');
});

test('minimum eligibility uses canonical pre-discount merchandise subtotal at exact boundaries', async () => {
  const below = await service.validateCoupon('SAVE15', { ...context, subtotalMinor: 9999 });
  assert.equal(below.reason, 'minimum');
  assert.equal(below.minimumSubtotalMinor, 10000);
  assert.equal((await service.validateCoupon('SAVE15', context)).reason, 'unavailable');
  assert.equal((await service.validateCoupon('SAVE15', {
    ...context, subtotalMinor: 10000,
  })).status, 'valid');
  assert.equal((await service.validateCoupon('SAVE15', {
    ...context, subtotalMinor: 10001,
  })).status, 'valid');
});

test('expiry is rejected at its timestamp, afterwards and for the expired demonstration coupon', async () => {
  const coupon = { ...definition('COUPON'), expiresAt: new Date(time).toISOString() };
  assert.equal(validateCouponEligibility(coupon, 10000, time - 1).status, 'valid');
  assert.equal(validateCouponEligibility(coupon, 10000, time).reason, 'expired');
  assert.equal(validateCouponEligibility(coupon, 10000, time + 1).reason, 'expired');
  assert.equal((await service.validateCoupon('EXPIRED10', context)).reason, 'expired');
});

test('expiry is checked again after an asynchronous eligibility request', async () => {
  let now = time - 1;
  const coupon = { ...definition('COUPON'), expiresAt: new Date(time).toISOString() };
  const pending = createCouponService({
    loadConfiguration: async () => ({ coupons: [coupon] }),
    now: () => now,
    request: async () => { now = time; return true; },
  });
  assert.equal((await pending.validateCoupon(coupon.code, context)).reason, 'expired');
});

test('coupon fingerprints change with merchandise quantities, prices and selected variants', async () => {
  const products = JSON.parse(await readFile(new URL('../data/products.json', import.meta.url)));
  const snapshot = { products: [products[0]], cart: [{ productId: products[0].id, quantity: 1 }] };
  const fingerprint = cartFingerprint(snapshot, 'local');
  assert.notEqual(cartFingerprint({
    ...snapshot, cart: [{ ...snapshot.cart[0], quantity: 2 }],
  }, 'local'), fingerprint);
  assert.notEqual(cartFingerprint({
    ...snapshot,
    cart: [{ ...snapshot.cart[0], variantId: products[0].variantGroups[0].options[1].id }],
  }, 'local'), fingerprint);
  const plain = { products: [{ id: 'item', price: 100 }], cart: [{ productId: 'item', quantity: 1 }] };
  assert.notEqual(cartFingerprint({
    ...plain, products: [{ id: 'item', price: 101 }],
  }, 'local'), cartFingerprint(plain, 'local'));
});
