import assert from 'node:assert/strict';
import test from 'node:test';
import createReviewStorage, { validReview } from '../scripts/services/product-review-storage.js';
import { registerReviewTarget, openProductReview, refreshProductReviews } from '../scripts/utils/product-review-navigation.js';

test('review storage persists validated text with product and source isolation', () => {
  const values = new Map();
  const storage = () => ({
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  });
  const service = createReviewStorage(storage);
  const review = { name: '<b>Name</b>', rating: 5, text: '<img src=x>' };
  assert.equal(service.append('local', 'A /&', review).status, 'success');
  assert.deepEqual(createReviewStorage(storage).read('local', 'A /&').reviews, [review]);
  assert.deepEqual(service.read('local', 'B').reviews, []);
  assert.deepEqual(service.read('dummyjson', 'A /&').reviews, []);
  assert.deepEqual(review, { name: '<b>Name</b>', rating: 5, text: '<img src=x>' });
});

test('invalid submissions and storage failures never report persistence success', () => {
  const review = { name: 'Name', rating: 3, text: 'Text' };
  [null, {}, { ...review, name: ' ' }, { ...review, text: '' },
    { ...review, rating: 0 }, { ...review, rating: 6 }, { ...review, rating: 1.5 },
    { ...review, extra: true }, { ...review, name: 'x'.repeat(101) }].forEach((invalid) => {
    assert.equal(validReview(invalid), false);
  });
  ['{', '{}', JSON.stringify({
    version: 1,
    source: 'local',
    productId: 'A',
    reviews: [{ name: ' ', rating: 5, text: 'Invalid' }],
  })].forEach((raw) => {
    const service = createReviewStorage(() => ({ getItem: () => raw }));
    assert.notEqual(service.append('local', 'A', review).status, 'success');
  });
  const denied = createReviewStorage(() => { throw new Error('Denied'); });
  assert.equal(denied.read('local', 'A').status, 'unavailable');
  assert.equal(denied.append('local', 'A', review).status, 'unavailable');
  const quota = createReviewStorage(() => ({
    getItem: () => null,
    setItem: () => { throw new Error('Quota'); },
  }));
  assert.equal(quota.append('local', 'A', review).status, 'unavailable');
});

test('review navigation matches document source product section and unregisters', () => {
  const doc = {};
  const section = {};
  const origin = { ownerDocument: doc, closest: () => section };
  const calls = [];
  const register = (id, source, sameSection = false) => registerReviewTarget(
    {
      ownerDocument: doc, isConnected: true, closest: () => (sameSection ? section : null),
    },
    () => ({ source, productId: id }),
    () => calls.push(`${source}:${id}`),
    () => calls.push(`refresh:${id}`),
  );
  const other = register('B', 'local');
  const source = register('A', 'dummyjson');
  const first = register('A', 'local');
  const near = register('A', 'local', true);
  assert.equal(openProductReview(origin, 'local', 'A'), true);
  assert.deepEqual(calls, ['local:A']);
  refreshProductReviews(doc, 'local', 'A');
  assert.deepEqual(calls.slice(1), ['refresh:A', 'refresh:A']);
  near(); first();
  assert.equal(openProductReview(origin, 'local', 'A'), false);
  assert.equal(openProductReview({ ...origin, ownerDocument: {} }, 'dummyjson', 'A'), false);
  other(); source();
});
