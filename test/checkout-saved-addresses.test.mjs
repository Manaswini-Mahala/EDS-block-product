import assert from 'node:assert/strict';
import test from 'node:test';
import { createCheckoutAddressSelection } from '../scripts/checkout/saved-addresses.js';
import {
  fixture, deferred, address, tick,
} from './account-fixtures.mjs';

function commerce(pristine = true) {
  let revision = 0;
  const replacements = [];
  const delivery = {};
  return {
    replacements,
    edit() { revision += 1; },
    getState: () => ({ checkoutDetails: { deliveryAddress: delivery } }),
    captureDeliveryAddressTarget() {
      const captured = revision;
      return { canPopulateDefault: pristine, isCurrent: () => captured === revision };
    },
    replaceDeliveryAddressDetails(values, target) {
      if (!target.isCurrent()) return 'retired';
      replacements.push(values);
      revision += 1;
      return 'applied';
    },
  };
}

function selection(t, f, store, options = {}) {
  const views = [];
  const instance = createCheckoutAddressSelection({
    schema: {},
    account: f.controller,
    commerce: store,
    resolve: async () => ({ addressLine1: 'Resolved synthetic address' }),
    onChange: (view) => views.push(view),
    ...options,
  });
  t.after(() => instance.dispose());
  return { instance, views };
}

test('default population occurs once, never on address refresh or subsequent loading', async (t) => {
  const f = fixture(t);
  const store = commerce();
  const { instance } = selection(t, f, store);
  assert.equal(await instance.load(), 'applied');
  f.state.setAddresses([address()]);
  await instance.load();
  await instance.load();
  assert.equal(store.replacements.length, 1);
});

test('existing delivery intent prevents default population even with empty values', async (t) => {
  const f = fixture(t);
  const store = commerce(false);
  const { instance } = selection(t, f, store);
  assert.equal(await instance.load(), 'preserved');
  assert.equal(store.replacements.length, 0);
});

test('Enter Manually settles a delayed read without writes or replay', async (t) => {
  const waiting = deferred();
  const f = fixture(t, { addresses: () => waiting.promise });
  const store = commerce();
  const { instance } = selection(t, f, store);
  const loading = instance.load();
  await tick();
  instance.enterManually();
  assert.equal(await loading, 'retired');
  waiting.resolve([address()]);
  await tick();
  assert.equal(store.replacements.length, 0);
  assert.equal(f.calls.some((call) => /createAddress|updateAddress|deleteAddress|setDefault/.test(call)), false);
});

test('manual edit during geographic resolution retires the captured replacement', async (t) => {
  const f = fixture(t);
  await f.controller.loadAddresses();
  const waiting = deferred();
  const store = commerce();
  const { instance, views } = selection(t, f, store, { resolve: () => waiting.promise });
  const applying = instance.select(address().addressId);
  store.edit();
  waiting.resolve({ addressLine1: 'Resolved synthetic address' });
  assert.equal(await applying, 'retired');
  assert.equal(store.replacements.length, 0);
  assert.equal(views.at(-1).selectedAddressId, null);
});

test('an address changed during resolution is not applied from a retired list version', async (t) => {
  const f = fixture(t);
  await f.controller.loadAddresses();
  const waiting = deferred();
  const store = commerce();
  const { instance } = selection(t, f, store, { resolve: () => waiting.promise });
  const applying = instance.select(address().addressId);
  f.state.setAddresses([{ ...address(), updatedAt: address().updatedAt + 1 }]);
  waiting.resolve({ addressLine1: 'Resolved synthetic address' });
  assert.equal(await applying, 'preserved');
  assert.equal(store.replacements.length, 0);
});

test('manual mode retires geographic waits even when an injected resolver ignores cancellation', async (t) => {
  const f = fixture(t);
  await f.controller.loadAddresses();
  const waiting = deferred();
  const store = commerce();
  const { instance } = selection(t, f, store, { resolve: () => waiting.promise });
  const applying = instance.select(address().addressId);
  instance.enterManually();
  assert.equal(await applying, 'retired');
  assert.equal(store.replacements.length, 0);
  waiting.resolve({});
});

test('identity loss and disposal settle waiting selection reads', async (t) => {
  for (const retire of ['identity', 'dispose']) {
    const waiting = deferred();
    const f = fixture(t, { addresses: () => waiting.promise });
    const store = commerce();
    const { instance, views } = selection(t, f, store);
    const loading = instance.load();
    await tick();
    if (retire === 'identity') f.identity.setIdentity('anonymous', 'logout');
    else instance.dispose();
    assert.equal(await loading, 'retired');
    assert.equal(store.replacements.length, 0);
    if (retire === 'identity') assert.equal(views.at(-1).addresses.length, 0);
    waiting.resolve([address()]);
  }
});

test('address and geography failures preserve manual delivery entry', async (t) => {
  const f = fixture(t, { addresses: async () => { throw new Error('Synthetic outage'); } });
  const store = commerce();
  const { instance, views } = selection(t, f, store);
  assert.equal(await instance.load(), 'failed');
  assert.match(views.at(-1).message, /manually/);
  assert.equal(store.replacements.length, 0);
  const good = fixture(t);
  await good.controller.loadAddresses();
  const next = selection(t, good, store, { resolve: async () => { throw new TypeError('Unavailable city'); } });
  assert.equal(await next.instance.select(address().addressId), 'failed');
  assert.equal(store.replacements.length, 0);
});
