/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { validateCouponConfiguration } from '../scripts/config/coupons.js';
import createPersistence from '../scripts/services/checkout-persistence-service.js';
import createCouponService, { cartFingerprint } from '../scripts/services/coupon-service.js';

const configuration = validateCouponConfiguration(JSON.parse(await readFile(new URL('../data/coupons.json', import.meta.url), 'utf8')));

const payload = (source = 'local') => ({
  version: 1, source, shippingMethodId: 'standard', couponCode: 'TECH10',
});

test('checkout preferences are exact, immutable, source scoped and read without writes', () => {
  const values = new Map();
  const writes = [];
  const service = createPersistence({
    getStorage: () => ({
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { writes.push(key); values.set(key, value); },
    }),
  });
  assert.equal(service.read('local').status, 'empty');
  assert.equal(service.write('local', payload()).status, 'success');
  assert.equal(service.read('dummyjson').status, 'empty');
  const result = service.read('local');
  assert.deepEqual(result.data, payload());
  assert(Object.isFrozen(result.data));
  assert.deepEqual(writes, ['product-discovery.checkout-preferences.v1.local']);
  [{ ...payload(), total: 0 }, { ...payload(), version: 2 }, payload('dummyjson'),
    { ...payload(), shippingMethodId: 'invalid' }, { ...payload(), couponCode: ' tech10 ' }]
    .forEach((value) => assert.equal(service.write('local', value).status, 'invalid-data'));
  values.set(writes[0], '{');
  assert.equal(service.read('local').status, 'invalid-data');
  assert.equal(values.get(writes[0]), '{');
});

test('preference storage failures are explicit', () => {
  assert.equal(createPersistence({ getStorage: () => null }).read('local').status, 'storage-unavailable');
  const service = createPersistence({
    getStorage: () => ({
      getItem: () => { throw new Error('Denied'); },
      setItem: () => { throw new Error('Denied'); },
    }),
  });
  assert.equal(service.read('local').status, 'storage-error');
  assert.equal(service.write('local', payload()).status, 'storage-error');
  const malformed = new Proxy(payload(), { ownKeys() { throw new Error('Malformed'); } });
  assert.equal(service.write('local', malformed).status, 'invalid-data');
});

test('all configured shipping selections retain the exact v1 preference payload', () => {
  ['local', 'dummyjson'].forEach((source) => {
    let stored;
    const service = createPersistence({
      getStorage: () => ({
        getItem: () => stored ?? null,
        setItem: (key, value) => { stored = value; },
      }),
    });
    ['standard', 'express', 'same-day'].forEach((shippingMethodId) => {
      const value = { ...payload(source), shippingMethodId };
      assert.equal(service.write(source, value).status, 'success');
      assert.deepEqual(service.read(source).data, value);
      assert.deepEqual(Object.keys(JSON.parse(stored)), ['version', 'source', 'shippingMethodId', 'couponCode']);
    });
  });
});

test('coupon validation is asynchronous, injectable, and does not invent entitlements', async () => {
  const context = { source: 'local', hasItems: true };
  const loadConfiguration = async () => configuration;
  const service = createCouponService({ loadConfiguration });
  assert.equal((await service.validateCoupon('TECH10', context)).status, 'valid');
  assert.equal((await service.validateCoupon('BAD', context)).status, 'invalid');
  assert.equal((await service.validateCoupon('TECH10', { ...context, hasItems: false })).status, 'invalid');
  await assert.rejects(createCouponService({ loadConfiguration, request: async () => { throw new Error('Offline'); } })
    .validateCoupon('TECH10', context));
  const state = { cart: [{ productId: '1', quantity: 1 }], products: [{ id: '1', price: 10 }] };
  const fingerprint = cartFingerprint(state, 'local');
  assert.notEqual(fingerprint, cartFingerprint(state, 'dummyjson'));
  assert.equal(fingerprint, cartFingerprint({ ...state, savedForLaterIds: ['2'] }, 'local'));
});
