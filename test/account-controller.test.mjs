import assert from 'node:assert/strict';
import test from 'node:test';
import { AccountServiceError } from '../scripts/services/account-service.js';
import { AuthServiceError } from '../scripts/services/auth-service.js';
import { connectAccountLifecycle } from '../scripts/controllers/account-controller.js';
import { fixture, deferred, profile, address, now, tick } from './account-fixtures.mjs';
import { session } from './auth-fixtures.mjs';

function settles(promise) {
  let timer;
  return Promise.race([promise, new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('ACCOUNT_WAIT_DID_NOT_SETTLE')), 2000);
  })]).finally(() => clearTimeout(timer));
}
test('construction is lazy; compatible reads coalesce and subscribers derive name changes from both stores', async (t) => {
  const gate = deferred();
  let requests = 0;
  const f = fixture(t, { profile() { requests++; return gate.promise; } });
  assert.equal(f.calls.length, 0);
  const seen = [];
  const off = f.controller.subscribe((value) => seen.push(value));
  const first = f.controller.loadProfile();
  const second = f.controller.loadProfile();
  await tick();
  assert.equal(requests, 1);
  gate.resolve(profile());
  await Promise.all([first, second]);
  assert.equal(f.controller.getSnapshot().profileView.fullName === profile().fullName, true);
  f.identity.setIdentity('authenticated', 'restored', {
    ...session(now), customer: { ...session(now).customer, fullName: 'Synthetic Renamed' },
  });
  assert.equal(seen.at(-1).profileView.fullName === 'Synthetic Renamed', true);
  f.state.setProfile({ mobile: '+12125550100', dateOfBirth: null });
  assert.equal(seen.at(-1).profileView.mobile === '+12125550100', true);
  const count = seen.length;
  off();
  f.state.setProfile({ mobile: null, dateOfBirth: null });
  assert.equal(seen.length, count);
});
test('profile mutation refreshes canonical authentication before authoritative profile projection', async (t) => {
  const f = fixture(t);
  await f.controller.loadProfile();
  const result = await f.controller.updateProfile({ fullName: 'Synthetic Updated', mobile: '+919876543210' });
  assert.equal(result.outcome, 'committed');
  assert.equal(result.refresh, 'succeeded');
  assert.equal(f.identity.getSnapshot().customer.fullName === 'Synthetic Updated', true);
  assert.equal(f.controller.getSnapshot().profileView.fullName === 'Synthetic Updated', true);
  assert.equal(f.controller.getSnapshot().profileView.mobile === '+919876543210', true);
  assert.equal(Object.hasOwn(f.state.getSnapshot().profile.data, 'fullName'), false);
});
test('every address mutation refreshes the authoritative complete list', async (t) => {
  const f = fixture(t);
  await f.controller.loadAddresses();
  const created = await f.controller.createAddress({ label: 'Office', deliveryAddress: address().deliveryAddress });
  assert.equal(created.outcome, 'committed');
  assert.equal(f.controller.getSnapshot().addressesView.length, 2);
  assert.equal((await f.controller.setDefault(address(1).addressId)).outcome, 'committed');
  assert.equal(f.controller.getSnapshot().addressesView.find((value) => value.isDefault).addressId === address(1).addressId, true);
  await f.controller.updateAddress(address(1).addressId, { label: 'Other' });
  await f.controller.deleteAddress(address(1).addressId);
  assert.equal(f.controller.getSnapshot().addressesView[0].isDefault, true);
  assert.equal(f.calls.filter((call) => call === 'addresses').length, 5);
});
test('confirmed address mutation survives failed refresh and hides stale data from the authoritative view', async (t) => {
  let fail = false;
  const f = fixture(t, { async addresses() {
    if (fail) throw new AccountServiceError('ACCOUNT_NETWORK_ERROR');
    return [address()];
  } });
  await f.controller.loadAddresses();
  fail = true;
  const result = await f.controller.deleteAddress(address().addressId);
  assert.equal(result.outcome, 'committed');
  assert.equal(result.refresh, 'failed');
  const snapshot = f.controller.getSnapshot();
  assert.equal(snapshot.addresses.stale, true);
  assert.equal(snapshot.addresses.data.length, 1);
  assert.equal(snapshot.addressesView, null);
  assert.equal(snapshot.mutations.addresses.failure.code, 'ACCOUNT_NETWORK_ERROR');
  assert.equal(snapshot.pending.addresses, false);
});
test('confirmed profile mutation survives session reconciliation failure and retires private data', async (t) => {
  const f = fixture(t, {}, { async restoreSession() { throw new AuthServiceError('AUTH_NETWORK_ERROR'); } });
  const result = await f.controller.updateProfile({ fullName: 'Synthetic Updated' });
  assert.equal(result.outcome, 'committed');
  assert.equal(['failed', 'retired'].includes(result.refresh), true);
  assert.equal(f.identity.getSnapshot().status, 'unavailable');
  assert.equal(f.controller.getSnapshot().profileView, null);
  assert.equal(f.state.getSnapshot().owner, null);
});
test('uncertain creation performs reads only and is never promoted by matching address content', async (t) => {
  let writes = 0;
  let reads = 0;
  const f = fixture(t, {
    async createAddress(input, options) {
      writes++; options.onDispatch();
      throw new AccountServiceError('ACCOUNT_TIMEOUT', 0, true);
    },
    async addresses() { reads++; return [address()]; },
  });
  const result = await f.controller.createAddress({ label: address().label, deliveryAddress: address().deliveryAddress });
  assert.equal(result.outcome, 'uncertain');
  assert.equal(result.refresh, 'succeeded');
  assert.equal(writes, 1);
  assert.equal(reads, 1);
});
test('old reads cannot overwrite a newer successful mutation', async (t) => {
  const old = deferred();
  let reads = 0;
  const f = fixture(t, { profile() { reads++; return reads === 1 ? old.promise : Promise.resolve({ ...profile(), mobile: '+12125550100' }); } });
  const initial = f.controller.loadProfile();
  const rejected = assert.rejects(initial, { code: 'ACCOUNT_SUPERSEDED' });
  await tick();
  await f.controller.updateProfile({ mobile: '+12125550100' });
  await rejected;
  old.resolve(profile());
  await tick();
  assert.equal(f.state.getSnapshot().profile.data.mobile === '+12125550100', true);
});
test('waiting reads use internal post-mutation refresh without deadlock or duplicate GET', async (t) => {
  const gate = deferred();
  let reads = 0;
  const f = fixture(t, {
    async createAddress(input, options) { options.onDispatch(); await gate.promise; return address(); },
    async addresses() { reads++; return [address()]; },
  });
  const mutation = f.controller.createAddress({ label: 'Home', deliveryAddress: address().deliveryAddress });
  const waiting = f.controller.loadAddresses();
  assert.equal((await f.controller.deleteAddress(address().addressId)).failure.code, 'ACCOUNT_OPERATION_IN_PROGRESS');
  gate.resolve();
  await settles(Promise.all([mutation, waiting]));
  assert.equal(reads, 1);
});
for (const boundary of ['failure', 'logout', 'dispose', 'suspend', 'switch', 'expiry']) {
  test(`waiting reads settle after mutation ${boundary}`, async (t) => {
    const gate = deferred();
    const f = fixture(t, { async createAddress(input, options) { options.onDispatch(); await gate.promise; return address(); } });
    const mutation = f.controller.createAddress({ label: 'Home', deliveryAddress: address().deliveryAddress });
    const waiting = f.controller.loadAddresses();
    const observed = waiting.then(() => 'ready', (error) => error.code);
    await tick();
    if (boundary === 'failure') gate.reject(new AccountServiceError('INVALID_REQUEST', 400));
    else if (boundary === 'logout') f.identity.setIdentity('anonymous', 'logout');
    else if (boundary === 'dispose') f.controller.dispose();
    else if (boundary === 'suspend') f.controller.suspend();
    else if (boundary === 'expiry') { f.advance(120001); f.controller.getSnapshot(); }
    else f.identity.setIdentity('authenticated', 'restored', {
      ...session(now), customer: { ...session(now).customer, customerId: address().addressId },
    });
    const result = await settles(mutation);
    assert.equal((await settles(observed)) === (boundary === 'failure' ? 'ready' : 'ACCOUNT_SUPERSEDED'), true);
    assert.equal(result.outcome, boundary === 'failure' ? 'rejected' : 'uncertain');
    gate.resolve();
  });
}
test('reentrant waiting reads subscribe to the real mutation promise, not placeholder progress', async (t) => {
  const gate = deferred();
  let waiting;
  let reads = 0;
  const f = fixture(t, {
    async createAddress(input, options) { options.onDispatch(); await gate.promise; return address(); },
    async addresses() { reads++; return [address()]; },
  });
  const off = f.controller.subscribe((value) => {
    if (value.pending.addresses && !waiting) waiting = f.controller.loadAddresses();
  });
  t.after(off);
  const mutation = f.controller.createAddress({ label: 'Home', deliveryAddress: address().deliveryAddress });
  await tick();
  assert.equal(reads, 0);
  gate.resolve();
  await settles(Promise.all([mutation, waiting]));
  assert.equal(reads, 1);
});
test('independent mutation domains proceed concurrently', async (t) => {
  const gate = deferred();
  const f = fixture(t, { async createAddress(input, options) { options.onDispatch(); await gate.promise; return address(); } });
  const addressMutation = f.controller.createAddress({ label: 'Home', deliveryAddress: address().deliveryAddress });
  assert.equal((await f.controller.updateProfile({ mobile: null })).outcome, 'committed');
  assert.equal(f.state.getSnapshot().pending.addresses, true);
  gate.resolve();
  await settles(addressMutation);
});
test('owner attestation mismatch reconciles authentication and retires private account data', async (t) => {
  const f = fixture(t, { async addresses() { throw new AccountServiceError('ACCOUNT_IDENTITY_CHANGED'); } });
  const owner = f.controller.getSnapshot().owner;
  await assert.rejects(f.controller.loadAddresses(), { code: 'ACCOUNT_IDENTITY_CHANGED' });
  await tick();
  assert.equal(f.identity.getSnapshot().status, 'authenticated');
  assert.equal(f.controller.getSnapshot().owner.authEpoch !== owner.authEpoch, true);
  assert.equal(f.controller.getSnapshot().addressesView, null);
});
test('account loading and mutations do not access browser persistence', async (t) => {
  for (const name of ['localStorage', 'sessionStorage']) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, get() { throw new Error('ACCOUNT_STORAGE_ACCESS'); } });
    t.after(() => { if (original) Object.defineProperty(globalThis, name, original); else delete globalThis[name]; });
  }
  const f = fixture(t);
  await Promise.all([f.controller.loadProfile(), f.controller.loadAddresses()]);
  await f.controller.updateProfile({ mobile: null });
  await f.controller.setDefault(address().addressId);
  assert.equal(f.controller.getSnapshot().addressesView.length, 1);
});
test('waiting reads settle with refresh failure; a committed mutation does not become rejected', async (t) => {
  const gate = deferred();
  const f = fixture(t, {
    async createAddress() { await gate.promise; return address(); },
    async addresses() { throw new AccountServiceError('ACCOUNT_NETWORK_ERROR'); },
  });
  const mutation = f.controller.createAddress({ label: 'Home', deliveryAddress: address().deliveryAddress });
  const waiting = assert.rejects(f.controller.loadAddresses(), { code: 'ACCOUNT_NETWORK_ERROR' });
  gate.resolve();
  assert.equal((await settles(mutation)).outcome, 'committed');
  await settles(waiting);
});
test('401 reconciles existing authentication, while unavailable account transport alone does not log out', async (t) => {
  const f = fixture(t, { async addresses() { throw new AccountServiceError('INVALID_SESSION', 401); } },
    { async restoreSession() { throw new AuthServiceError('INVALID_SESSION', 401); } });
  await assert.rejects(f.controller.loadAddresses(), { code: 'INVALID_SESSION' });
  await tick();
  assert.equal(f.identity.getSnapshot().status, 'anonymous');
  const offline = fixture(t, { async addresses() { throw new AccountServiceError('ACCOUNT_NETWORK_ERROR'); } });
  await assert.rejects(offline.controller.loadAddresses(), { code: 'ACCOUNT_NETWORK_ERROR' });
  assert.equal(offline.identity.getSnapshot().status, 'authenticated');
});
test('delayed old-owner response and local expiry cannot expose account data', async (t) => {
  const gate = deferred();
  const f = fixture(t, { profile() { return gate.promise; } });
  const pending = assert.rejects(f.controller.loadProfile(), { code: 'ACCOUNT_SUPERSEDED' });
  await tick();
  f.identity.setIdentity('authenticated', 'restored', {
    ...session(now), customer: { ...session(now).customer, customerId: address().addressId },
  });
  gate.resolve(profile());
  await pending;
  assert.equal(f.controller.getSnapshot().profileView, null);
  f.advance(120001);
  assert.equal(f.controller.getSnapshot().owner, null);
});
test('lifecycle connector has one owner and releases its listeners without fetching', (t) => {
  const f = fixture(t);
  const window = new EventTarget();
  const doc = { defaultView: window };
  const off = connectAccountLifecycle(f.controller, doc);
  assert.equal(connectAccountLifecycle(f.controller, doc), off);
  window.dispatchEvent(new Event('pagehide'));
  assert.equal(f.state.getSnapshot().owner, null);
  window.dispatchEvent(new Event('pageshow'));
  assert.equal(f.state.getSnapshot().owner !== null, true);
  off();
  window.dispatchEvent(new Event('pageshow'));
  assert.equal(f.state.getSnapshot().owner, null);
  assert.equal(f.calls.length, 0);
});
