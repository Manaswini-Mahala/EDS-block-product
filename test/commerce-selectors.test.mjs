/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { selectCommerceReadiness, selectCartCapabilities } from '../scripts/selectors/commerce-selectors.js';
import { selectCart } from '../scripts/selectors/cart-selectors.js';
import { initialCommerceLifecycle } from '../scripts/config/commerce.js';

test('account and blocked readiness never permits legacy checkout', () => {
  for (const mode of ['account', 'blocked']) {
    const commerce = { ...initialCommerceLifecycle(), mode, status: 'ready' };
    assert.equal(selectCommerceReadiness({ commerce }).canUseLegacyCheckout, false);
  }
  assert.equal(selectCommerceReadiness({}).canUseLegacyCheckout, true);
});
test('reserved quantities describe Cart intent and safe mutation controls, not stock', () => {
  const state = { commerce: { ...initialCommerceLifecycle(), mode: 'account', status: 'ready' } };
  const entry = {
    productId: 'missing',
    entryId: 'stable',
    quantity: 3,
    reservedQuantity: 2,
    referenceUnitPriceMinor: null,
  };
  assert.deepEqual(selectCartCapabilities(state, entry), {
    entryId: 'stable',
    reservedQuantity: 2,
    unreservedQuantity: 1,
    minimumQuantity: 2,
    canChangeQuantity: true,
    canRemove: false,
    canSave: false,
  });
  const cart = selectCart({
    ...state,
    cart: [entry],
    products: [],
    savedForLater: [],
    catalogueRefresh: { status: 'ready' },
  }, null);
  assert.equal(cart.lines.length, 1);
  assert.equal(cart.lines[0].entryId, 'stable');
  assert.equal(cart.canCheckout, false);
});
test('pending, uncertain, stale and failed-refresh metadata disables mutation capabilities', () => {
  const ready = { ...initialCommerceLifecycle(), mode: 'account', status: 'ready' };
  for (const commerce of [
    { ...ready, stale: true },
    { ...ready, operation: { outcome: 'pending' } },
    { ...ready, operation: { outcome: 'uncertain' } },
    { ...ready, operation: { outcome: 'committed', refresh: 'failed' } },
  ]) assert.equal(selectCommerceReadiness({ commerce }).canMutate, false);
});
