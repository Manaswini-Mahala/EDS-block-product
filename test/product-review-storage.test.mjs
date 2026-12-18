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

  test('review validation preserves inclusive text and rating boundaries', () => {
    const review = { name: 'x'.repeat(100), text: 'x'.repeat(5000), rating: 5 };
    assert.equal(validReview(review), true);
    assert.equal(validReview({ ...review, rating: 1 }), true);
    assert.equal(validReview({ ...review, name: `${review.name}x` }), false);
    assert.equal(validReview({ ...review, text: `${review.text}x` }), false);
    assert.equal(validReview({ ...review, rating: 6 }), false);
  });
  ['{', '{}', JSON.stringify({
    version: 1,
    source: 'local',
    productId: 'A',
    reviews: [{ name: ' ', rating: 5, text: 'Invalid' }],
  })].forEach((raw) => {
    const service = createReviewStorage(() => ({ getItem: () => raw }));
    assert.equal(service.read('local', 'A').status, 'invalid-data');
    assert.equal(service.append('local', 'A', review).status, 'invalid-data');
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
      ownerDocument: doc,
      isConnected: true,
      closest: () => (sameSection ? section : null),
      compareDocumentPosition: () => 0,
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

test('review storage enforces read and append caps without overwriting rejected data', () => {
  const review = { name: 'Name', rating: 5, text: 'Text' };
  [199, 200, 201].forEach((count) => {
    let raw = JSON.stringify({
      version: 1,
      source: 'local',
      productId: 'A',
      reviews: Array.from({ length: count }, () => review),
    });
    const original = raw;
    const service = createReviewStorage(() => ({
      getItem: () => raw,
      setItem: (key, value) => { raw = value; },
    }));
    assert.equal(service.read('local', 'A').status, count > 200 ? 'invalid-data' : 'success');
    assert.equal(
      service.append('local', 'A', review).status,
      count < 200 ? 'success' : ({ 200: 'full', 201: 'invalid-data' })[count],
    );
    if (count < 200) assert.equal(service.read('local', 'A').reviews.length, 200);
    else assert.equal(raw, original);
  });
});

test('navigation prefers same section then DOM order, including re-registration', () => {
  const doc = {};
  const section = {};
  const origin = { ownerDocument: doc, closest: () => section };
  const opened = [];
  const block = (order, sameSection) => ({
    ownerDocument: doc,
    isConnected: true,
    order,
    closest: () => (sameSection ? section : null),
    compareDocumentPosition(other) { return this.order < other.order ? 4 : 2; },
  });
  const early = block(0, false);
  const nearFirst = block(1, true);
  const nearLast = block(2, true);
  const register = (node, label) => registerReviewTarget(
    node,
    () => ({ source: 'local', productId: 'A' }),
    () => opened.push(label),
    () => {},
  );
  const offLast = register(nearLast, 'near-last');
  let offFirst = register(nearFirst, 'near-first');
  const offEarly = register(early, 'early');
  openProductReview(origin, 'local', 'A');
  assert.equal(opened.pop(), 'near-first');
  offFirst();
  offFirst = register(nearFirst, 'near-first');
  openProductReview(origin, 'local', 'A');
  assert.equal(opened.pop(), 'near-first');
  nearFirst.isConnected = false;
  openProductReview(origin, 'local', 'A');
  assert.equal(opened.pop(), 'near-last');
  offLast();
  openProductReview(origin, 'local', 'A');
  assert.equal(opened.pop(), 'early');
  offFirst(); offEarly();
});
