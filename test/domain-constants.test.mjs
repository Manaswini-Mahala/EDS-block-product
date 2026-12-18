import assert from 'node:assert/strict';
import test from 'node:test';
import { FICTIONAL_CARD_DETAILS } from '../scripts/constants/payment-constants.js';
import {
  PRODUCT_SORT_OPTIONS, PRODUCT_SORT_VALUES,
} from '../scripts/constants/product-constants.js';

test('shared fictional card data cannot be mutated by another Payment view', () => {
  assert(Object.isFrozen(FICTIONAL_CARD_DETAILS));
  Object.values(FICTIONAL_CARD_DETAILS).forEach((details) => {
    assert(Object.isFrozen(details));
    assert.throws(() => { details[0] = 'changed'; }, TypeError);
    assert.throws(() => details.push('changed'), TypeError);
  });
  assert.throws(() => { FICTIONAL_CARD_DETAILS.number = []; }, TypeError);
  assert.deepEqual(FICTIONAL_CARD_DETAILS.number, [
    '4242424242424242', 'Enter the approved fictional card number 4242 4242 4242 4242.',
  ]);
});

test('shared sort options and accepted values retain their order after mutation attempts', () => {
  assert(Object.isFrozen(PRODUCT_SORT_OPTIONS));
  assert(Object.isFrozen(PRODUCT_SORT_VALUES));
  PRODUCT_SORT_OPTIONS.forEach((option) => {
    assert(Object.isFrozen(option));
    assert.throws(() => { option[0] = 'unknown'; }, TypeError);
    assert.throws(() => option.push('changed'), TypeError);
  });
  assert.throws(() => PRODUCT_SORT_OPTIONS.reverse(), TypeError);
  assert.throws(() => PRODUCT_SORT_VALUES.push('unknown'), TypeError);
  assert.deepEqual(PRODUCT_SORT_OPTIONS, [
    ['price-asc', 'Price: low to high'],
    ['price-desc', 'Price: high to low'],
    ['name-asc', 'Name: A to Z'],
    ['name-desc', 'Name: Z to A'],
    ['rating-desc', 'Highest rated'],
  ]);
  assert.deepEqual(PRODUCT_SORT_VALUES, [
    'price-asc', 'price-desc', 'name-asc', 'name-desc', 'rating-desc',
  ]);
});
