/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalPriceMinor, selectCart, selectAddCapacity } from '../scripts/selectors/cart-selectors.js';

const product = {
  id: 'item', name: 'Item', price: 10, stock: 5, availability: true,
};
const state = {
  products: [product],
  cart: [{ productId: 'item', quantity: 2, referenceUnitPriceMinor: 1000 }],
  savedForLater: [],
  catalogueRefresh: { status: 'ready' },
};
const pricing = { status: 'ready', amounts: { item: { currency: 'EUR', fractionDigits: 2, minorUnits: 900 } } };

test('canonical references use exact decimal half-up integer USD units', () => {
  assert.equal(canonicalPriceMinor(9.995), 1000);
  assert.equal(canonicalPriceMinor(1.005), 101);
  assert.equal(canonicalPriceMinor(1e-7), 0);
  assert.equal(canonicalPriceMinor(0), 0);
  [null, undefined, -1, Infinity, '10', Number.MAX_VALUE].forEach((value) => {
    assert.equal(canonicalPriceMinor(value), null);
  });
});

test('line totals reuse current Money; FX changes do not create catalogue price notices', () => {
  const view = selectCart(state, pricing);
  assert.deepEqual(view.lines[0].lineTotal, { currency: 'EUR', fractionDigits: 2, minorUnits: 1800 });
  assert.equal(view.lines[0].priceChanged, false);
  assert.equal(view.canCheckout, true);
  assert.equal(selectAddCapacity(state, product), 3);
  const changed = selectCart({ ...state, products: [{ ...product, price: 12 }] }, pricing);
  assert.equal(changed.lines[0].priceChanged, true);
  assert.equal(changed.canCheckout, true);
});

test('unknown, insufficient, unavailable, missing and stale inventory blocks eligibility without dropping quantities', () => {
  [[], [{ ...product, stock: 1 }], [{ ...product, stock: undefined }],
    [{ ...product, availability: false }]].forEach((products) => {
    const view = selectCart({ ...state, products }, pricing);
    assert.equal(view.lines[0].quantity, 2);
    assert.equal(view.canCheckout, false);
    assert(view.lines[0].issues.length > 0);
  });
  assert.equal(selectCart({ ...state, catalogueRefresh: { status: 'error' } }, pricing).canCheckout, false);
  assert.equal(selectCart(state, { status: 'loading', amounts: {} }).canCheckout, false);
});

test('unsafe money multiplication fails closed and saved missing IDs remain visible', () => {
  const view = selectCart({
    ...state,
    cart: [{ ...state.cart[0], quantity: Number.MAX_SAFE_INTEGER }],
    savedForLater: [{ productId: 'missing' }],
  }, pricing);
  assert.equal(view.lines[0].lineTotal, null);
  assert.equal(view.canCheckout, false);
  assert.equal(view.saved[0].productId, 'missing');
  assert.equal(view.saved[0].product, undefined);
});
