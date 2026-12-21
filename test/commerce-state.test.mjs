/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fixture, snapshot, empty, entryId,
} from './commerce-controller-fixtures.mjs';
import { selectWishlistMetadata } from '../scripts/selectors/commerce-selectors.js';

test('account snapshot replacement is atomic, preserves unrelated state and hides suspended guests', async (t) => {
  const f = fixture(t, {}, { cart: [{ productId: 'guest-secret', quantity: 4, referenceUnitPriceMinor: 100 }] });
  const original = f.state.getState();
  await f.activate();
  assert.equal(f.state.getState().cart.length, 0);
  assert.equal(JSON.stringify(f.state.getState()).includes('guest-secret'), false);
  f.setSnapshot(snapshot());
  await f.controller.refresh();
  const state = f.state.getState();
  assert.equal(state.cart[0].entryId, entryId);
  assert.equal(state.commerce.backendRevision, 1);
  assert.equal(state.cart[0].referenceUnitPriceMinor, null);
  assert.equal(state.products, original.products);
  assert.equal(state.checkout, original.checkout);
  assert.equal(state.comparisonIds, original.comparisonIds);
  assert.equal(Object.isFrozen(state.cart[0]), true);
});
test('decreasing and inconsistent equal revisions fail closed without replacing data', async (t) => {
  const f = fixture(t);
  f.setSnapshot(snapshot(3));
  await f.activate();
  const { cart } = f.state.getState();
  for (const value of [snapshot(2), snapshot(3, 2), {
    ...snapshot(3),
    wishlist: [
      { entryId, productId: 'other', addedAt: 100 },
    ],
  }]) {
    f.setSnapshot(value);
    await assert.rejects(f.controller.refresh(), { code: 'COMMERCE_REVISION_INVALID' });
    assert.equal(f.state.getState().cart, cart);
    assert.equal(f.state.getState().commerce.backendRevision, 3);
  }
  f.setSnapshot(snapshot(3));
  await f.controller.refresh();
  assert.equal(f.state.getState().cart, cart);
});
test('opaque Wishlist product IDs use safe metadata lookup without prototype pollution', async (t) => {
  const f = fixture(t);
  f.setSnapshot({
    ...empty(1),
    wishlist: [
      { entryId, productId: '__proto__', addedAt: 10 },
      { entryId: '55555555-5555-4555-8555-555555555555', productId: 'constructor', addedAt: 20 },
    ],
  });
  await f.activate();
  const state = f.state.getState();
  assert.equal(Object.getPrototypeOf(state.commerce.wishlistMetadata), null);
  assert.equal(selectWishlistMetadata(state, '__proto__').addedAt, 10);
  assert.equal(selectWishlistMetadata(state, 'constructor').addedAt, 20);
  assert.equal(selectWishlistMetadata(state, 'toString'), null);
  await f.controller.refresh();
  assert.equal(f.state.getState().wishlistIds, state.wishlistIds);
  f.setSnapshot({
    ...empty(1),
    wishlist: [
      { entryId, productId: '__proto__', addedAt: 11 },
      { entryId: '55555555-5555-4555-8555-555555555555', productId: 'constructor', addedAt: 20 },
    ],
  });
  await assert.rejects(f.controller.refresh(), { code: 'COMMERCE_REVISION_INVALID' });
});
test('verified anonymous activation restores unsaved guest intent and original diagnostics', async (t) => {
  const cart = [{ productId: 'guest', quantity: 7, referenceUnitPriceMinor: null }];
  const diagnostics = { readStatus: 'success', writeStatus: 'storage-error' };
  const f = fixture(t, {}, { cart, diagnostics });
  await f.activate();
  assert.throws(() => f.controller.activateGuest('local'), { code: 'COMMERCE_ANONYMOUS_REQUIRED' });
  f.identity.setIdentity('anonymous', 'logout');
  f.controller.activateGuest('local');
  assert.deepEqual(f.state.getState().cart, cart);
  assert.equal(f.state.getState().commercePersistence, diagnostics);
});
test('cross-tab storage changes cannot be overwritten by stale suspended guest data', async (t) => {
  const f = fixture(t, {}, { cart: [{ productId: 'guest', quantity: 1, referenceUnitPriceMinor: null }] });
  await f.activate();
  f.setStorage({
    status: 'success',
    data: {
      version: 3,
      source: 'local',
      cart: [],
      wishlistIds: ['new-other-tab'],
      savedForLater: [],
    },
  });
  f.identity.setIdentity('anonymous', 'logout');
  assert.throws(() => f.controller.activateGuest('local'), { code: 'GUEST_RECONCILIATION_REQUIRED' });
  assert.equal(f.state.getState().commerce.mode, 'blocked');
  assert.equal(f.state.getState().cart.length, 0);
});
test('stale scope cannot commit after retirement or customer epoch replacement', async (t) => {
  const f = fixture(t);
  const scope = f.commands.activateAccountCommerce('local');
  f.commands.retireCommerce();
  assert.throws(() => f.commands.replaceAccountCommerce(scope, snapshot()), { code: 'COMMERCE_SUPERSEDED' });
  assert.equal(f.state.getState().commerce.owner, null);
});

test('unreadable guest storage cannot establish safe suspended restoration', async (t) => {
  const f = fixture(t, {}, { cart: [{ productId: 'guest', quantity: 3 }] });
  f.setStorage({ status: 'storage-unavailable', data: null });
  await f.activate();
  f.identity.setIdentity('anonymous', 'logout');
  assert.throws(() => f.controller.activateGuest('local'), {
    code: 'GUEST_RECONCILIATION_REQUIRED',
  });
  assert.equal(f.state.getState().commerce.mode, 'blocked');
  assert.equal(JSON.stringify(f.state.getState()).includes('"guest"'), false);
});
