/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canonicalPriceMinor, cartPriceKey, selectCart, selectCartLines, selectAddCapacity,
  normalizeCartVariantId, resolveCartProduct,
} from '../scripts/selectors/cart-selectors.js';
import { normalizeLocalCatalogue } from '../scripts/services/product-normalizer.js';
import pdpVariantFixture from './pdp-variant-fixture.js';

test('new-format identity resolves explicitly but production commerce stays ineligible', () => {
  const [modern] = normalizeLocalCatalogue([pdpVariantFixture('item')], 'https://store.test/data/products.json');
  [undefined, 'unknown', '', 'constructor'].forEach((id) => {
    assert.throws(() => normalizeCartVariantId(modern, id), /valid SKU/);
    assert.throws(() => resolveCartProduct(modern, id), /valid SKU/);
  });
  assert.equal(normalizeCartVariantId(modern, 'red-small'), 'red-small');
  assert.equal(resolveCartProduct(modern, 'blue-large').price, 15);
  const snapshot = {
    products: [modern],
    cart: [{
      productId: 'item', variantId: 'red-small', quantity: 2, referenceUnitPriceMinor: 1000,
    }],
    savedForLater: [],
    catalogueRefresh: { status: 'ready' },
  };
  const before = JSON.stringify(snapshot.cart);
  const selected = selectCart(snapshot, null);
  assert.equal(selected.canCheckout, false);
  assert.equal(selected.lines[0].quantity, 2);
  assert.equal(selected.lines[0].issues.includes('Purchasing SKU configurations is not available yet.'), true);
  assert.equal(JSON.stringify(snapshot.cart), before);
});

test('portable cart lines share inventory and Money rules without frontend purchase admission', () => {
  const row = pdpVariantFixture('item');
  row.variants.inventory = 'shared';
  row.variants.skus.forEach((sku) => { delete sku.overrides.stock; });
  const [modern] = normalizeLocalCatalogue([row], 'https://store.test/data/products.json');
  const snapshot = {
    products: [modern],
    cart: [{
      productId: 'item', variantId: 'red-small', quantity: 2, referenceUnitPriceMinor: 1000,
    }],
    savedForLater: [],
    catalogueRefresh: { status: 'ready' },
  };
  const currentPricing = {
    status: 'ready',
    amounts: {},
    configurationAmounts: {
      [cartPriceKey('item', 'red-small')]: { currency: 'USD', fractionDigits: 2, minorUnits: 1000 },
    },
  };
  const lines = selectCartLines(snapshot, currentPricing);
  assert.equal(lines[0].lineTotal.minorUnits, 2000);
  assert.deepEqual(lines[0].issues, []);
  assert.equal(Object.isFrozen(lines), true);
  assert.equal(Object.isFrozen(lines[0]), true);
  assert.equal(selectCart(snapshot, currentPricing).canCheckout, false);
  const unknown = { ...snapshot, products: [{ ...modern, stock: undefined }] };
  assert(selectCartLines(unknown, currentPricing)[0].issues.includes('Stock quantity could not be verified.'));
});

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
