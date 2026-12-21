/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createCommands from '../scripts/controllers/internal/commerce-consumer-commands.js';
import { getCommerceController } from '../scripts/controllers/commerce-controller.js';
import { getState } from '../scripts/state/app-state.js';
import createAuthState from '../scripts/state/auth-state.js';
import { commerceFailureMessage, initialCommerceLifecycle } from '../scripts/config/commerce.js';
import { CommerceServiceError } from '../scripts/services/commerce-service.js';
import { session } from './auth-fixtures.mjs';
import {
  fixture, operationId, entryId, input, receipt, snapshot, deferred, tick,
} from './commerce-controller-fixtures.mjs';

function guestFixture(t, authenticated = false) {
  const identity = createAuthState({ events: { publish() {} } });
  identity.setIdentity('anonymous', 'restored');
  let value = {
    ...getState(),
    status: 'ready',
    commerce: { ...initialCommerceLifecycle(), status: 'ready', source: 'local' },
    wishlistIds: ['historical'],
  };
  const calls = [];
  const guest = {
    addToCart(...args) {
      calls.push(args);
      value = { ...value, cart: [input], commercePersistence: { writeStatus: 'storage-error' } };
      return value;
    },
    setWishlistSelected(id, selected) {
      calls.push([id, selected]);
      value = { ...value, wishlistIds: [] };
      return value;
    },
  };
  const commands = createCommands({
    state: {
      getState: () => value, getProductSourceSelection: () => ({ source: 'local', explicit: true }),
    },
    guest,
    identity,
    account: () => { throw new Error('Guest must not use an account controller.'); },
    now: Date.now,
    operationId: () => { throw new Error('Guest must not create account operation IDs.'); },
  });
  if (authenticated) {
    identity.setIdentity('authenticated', 'restored', session(Date.now()));
  }
  return {
    commands,
    calls,
    identity,
    getState: () => value,
    block: () => { value = { ...value, commerce: { ...value.commerce, mode: 'blocked' } }; },
  };
}

test('guest intent delegates without account IDs and retains committed session-only changes', async (t) => {
  const f = guestFixture(t);
  const result = await f.commands.addToCart('synthetic', 1);
  assert.deepEqual(f.calls, [['synthetic', 1, undefined]]);
  assert.equal(result.outcome, 'committed');
  assert.equal(result.durability, 'session-only');
  assert.equal(result.operationId, null);
  assert.equal(f.getState().cart.length, 1);
});
test('guest Wishlist additions do not call a writer, but historical removals remain possible', async (t) => {
  const f = guestFixture(t);
  const denied = await f.commands.setWishlistSelected('new', true);
  assert.equal(commerceFailureMessage(denied.code), 'Please log in to add items to your wishlist.');
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.getState().wishlistIds, ['historical']);
  assert.equal((await f.commands.setWishlistSelected('historical', false)).outcome, 'committed');
  assert.deepEqual(f.calls, [['historical', false]]);
});
test('verified login does not grant a browser Wishlist fallback while account activation is disabled', async (t) => {
  const f = guestFixture(t, true);
  assert.equal((await f.commands.setWishlistSelected('new', true)).code, 'COMMERCE_ACCOUNT_DISABLED');
  assert.deepEqual(f.calls, []);
});
test('blocked commerce never falls back to guest commands', async (t) => {
  const f = guestFixture(t);
  f.block();
  assert.equal((await f.commands.addToCart('synthetic', 1)).outcome, 'rejected');
  assert.deepEqual(f.calls, []);
});
test('account intent uses the existing service and preserves commitment when refresh fails', async (t) => {
  let reads = 0;
  const f = fixture(t, {
    readSnapshot: () => {
      reads += 1;
      if (reads > 1) throw new CommerceServiceError('COMMERCE_UNAVAILABLE');
      return snapshot(0, 1);
    },
  });
  await f.activate();
  const result = await f.controller.addToCart('synthetic', 1);
  assert.equal(result.outcome, 'committed');
  assert.equal(result.refresh, 'failed');
  assert.equal(result.operationId, operationId);
  assert.equal('receipt' in result, false);
  assert.equal(f.calls.filter((call) => call.method === 'addCartEntry').length, 1);
});
test('account removal preserves unavailable merchandise identity and does not require a catalogue product', async (t) => {
  const f = fixture(t);
  f.setSnapshot(snapshot());
  await f.activate();
  const result = await f.controller.removeFromCart('synthetic');
  assert.equal(result.outcome, 'committed');
  assert.equal(f.calls.find((call) => call.method === 'removeCartEntry').args[1], entryId);
});
test('reservation limits reject quantity reduction, removal and save before dispatch', async (t) => {
  const f = fixture(t);
  f.setSnapshot({ ...snapshot(1, 3), cart: [{ ...snapshot(1, 3).cart[0], reservedQuantity: 2 }] });
  await f.activate();
  const results = await Promise.all([
    f.controller.setCartQuantity('synthetic', 1),
    f.controller.removeFromCart('synthetic'),
    f.controller.moveCartItemToSaved('synthetic'),
  ]);
  assert.ok(results.every((result) => result.code === 'CART_QUANTITY_RESERVED'));
  assert.equal(f.calls.length, 1);
});
test('pending account intents and uncertain outcomes cannot admit another operation or replacement ID', async (t) => {
  const wait = deferred();
  let ids = 0;
  const f = fixture(t, {
    addCartEntry: async (...args) => {
      args.at(-1).onDispatch();
      await wait.promise;
      throw new CommerceServiceError('COMMERCE_TIMEOUT', 0, true);
    },
  }, {}, { operationId: () => { ids += 1; return operationId; } });
  await f.activate();
  const first = f.controller.addToCart('synthetic', 1);
  await tick();
  assert.equal((await f.controller.addToCart('synthetic', 1)).outcome, 'rejected');
  wait.resolve();
  assert.equal((await first).outcome, 'uncertain');
  assert.equal((await f.controller.addToCart('synthetic', 1)).outcome, 'rejected');
  assert.equal(ids, 1);
  assert.equal(f.calls.filter((call) => call.method === 'addCartEntry').length, 1);
  assert.equal(f.calls.filter((call) => call.method === 'recover').length, 0);
});
test('explicit consumer recovery retains the original ID and performs GET only', async (t) => {
  const f = fixture(t, {
    addCartEntry: async (...args) => {
      args.at(-1).onDispatch();
      throw new CommerceServiceError('COMMERCE_TIMEOUT', 0, true);
    },
    getOperation: () => receipt(),
  });
  await f.activate();
  await f.controller.addToCart('synthetic', 1);
  assert.equal((await f.controller.recoverCommerce()).outcome, 'committed');
  assert.equal(f.calls.filter((call) => call.method === 'addCartEntry').length, 1);
  assert.equal(f.calls.find((call) => call.method === 'recover').id, operationId);
});
test('account Wishlist removal resolves backend identity instead of a browser product key', async (t) => {
  const f = fixture(t);
  f.setSnapshot({ ...snapshot(), wishlist: [{ entryId, productId: 'synthetic', addedAt: 1 }] });
  await f.activate();
  assert.equal((await f.controller.setWishlistSelected('synthetic', false)).outcome, 'committed');
  assert.equal(f.calls.find((call) => call.method === 'removeWishlistEntry').args[1], entryId);
});
test('one shared Controller survives repeated access and is replaced only after disposal', () => {
  const win = new EventTarget();
  const doc = { defaultView: win };
  const first = getCommerceController(doc);
  assert.equal(first, getCommerceController(doc));
  const hide = new Event('pagehide');
  Object.defineProperty(hide, 'persisted', { value: true });
  win.dispatchEvent(hide);
  assert.equal(first, getCommerceController(doc));
  first.dispose();
  const second = getCommerceController(doc);
  assert.notEqual(first, second);
  second.dispose();
});
