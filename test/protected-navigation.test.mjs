/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createProtectedNavigationController } from '../scripts/controllers/protected-navigation.js';
// eslint-disable-next-line import/extensions
import { fixture, session, deferred } from './auth-fixtures.mjs';
import { AuthServiceError } from '../scripts/services/auth-service.js';

function documentFor(path = '/checkout', source = 'dummyjson') {
  const doc = new EventTarget();
  doc.location = new URL(path, 'http://localhost:3000');
  doc.visibilityState = 'visible';
  doc.head = {
    querySelectorAll: (selector) => [{
      content: selector.includes('custom-meta-key') ? 'product-source' : source,
    }],
  };
  doc.defaultView = new EventTarget();
  return doc;
}
function setup(t, path, overrides = {}, checkoutOverrides = {}) {
  const auth = fixture(t, overrides);
  const doc = documentFor(path);
  const calls = [];
  const destinations = [];
  const checkout = {
    prepare(id) { calls.push(['prepare', id]); return true; },
    suspend() { calls.push(['suspend']); },
    clear() { calls.push(['clear']); return true; },
    ...checkoutOverrides,
  };
  const access = createProtectedNavigationController(doc, {
    state: auth.state,
    controller: auth.controller,
    checkout,
    now: () => 1000,
    navigate: (destination) => destinations.push(destination),
  });
  t.after(() => access.dispose());
  return {
    ...auth, doc, access, checkoutCalls: calls, destinations,
  };
}

test('public browsing starts without waiting or calling authentication', async (t) => {
  const f = setup(t, '/cart');
  assert.equal((await f.access.initialize()).kind, 'public');
  assert.deepEqual(f.calls, []);
});
test('Profile access and intended return remain source-independent without checkout preparation', async (t) => {
  const guest = setup(t, '/account/profile');
  assert.equal((await guest.access.initialize()).kind, 'signin-required');
  guest.access.login();
  assert.equal(new URL(guest.destinations[0], guest.doc.location).searchParams.get('returnTo'),
    '/account/profile');
  const customer = setup(t, '/account/profile', { async restoreSession() { return session(); } });
  assert.equal((await customer.access.initialize()).kind, 'allowed');
  assert.equal(customer.checkoutCalls.some(([kind]) => kind === 'prepare'), false);
  const epoch = customer.access.getEpoch();
  customer.state.setIdentity('authenticated', 'restored', { ...session(), customer: {
    ...session().customer, fullName: 'Synthetic Name Change',
  } });
  assert.equal(customer.access.canAccess(), true);
  assert.equal(customer.access.getEpoch(), epoch);
});
test('protected initialization coalesces, withholds access and prepares only a verified owner', async (t) => {
  const gate = deferred();
  const f = setup(t, '/checkout', { restoreSession: () => gate.promise });
  const first = f.access.initialize();
  assert.equal(f.access.initialize(), first);
  assert.equal(f.access.canAccess(), false);
  assert.equal(f.checkoutCalls.some(([kind]) => kind === 'prepare'), false);
  gate.resolve(session());
  assert.equal((await first).kind, 'allowed');
  assert.equal(f.access.canAccess('checkout'), true);
  assert.equal(f.checkoutCalls.filter(([kind]) => kind === 'prepare').length, 1);
});

test('Addresses guest access returns safely and authenticated access is source-independent', async (t) => {
  const guest = setup(t, '/account/addresses');
  assert.equal((await guest.access.initialize()).kind, 'signin-required');
  guest.access.login();
  assert.equal(new URL(guest.destinations[0], guest.doc.location).searchParams.get('returnTo'),
    '/account/addresses');
  const customer = setup(t, '/account/addresses', { async restoreSession() { return session(); } });
  assert.equal((await customer.access.initialize()).kind, 'allowed');
  assert.equal(customer.checkoutCalls.some(([kind]) => kind === 'prepare'), false);
  customer.state.setIdentity('anonymous', 'logout');
  assert.equal(customer.access.canAccess(), false);
});
test('anonymous and unavailable entry remain distinct; Payment cannot use anonymous recovery', async (t) => {
  assert.equal((await setup(t, '/checkout').access.initialize()).kind, 'signin-required');
  const unavailable = setup(t, '/checkout', { async restoreSession() { throw new AuthServiceError('AUTH_NETWORK_ERROR'); } });
  assert.equal((await unavailable.access.initialize()).kind, 'unavailable');
  const recovery = setup(t, '/payment');
  assert.equal((await recovery.access.initialize()).kind, 'signin-required');
  assert.equal(recovery.access.canAccess('payment'), false);
  assert.equal(recovery.checkoutCalls.some(([kind]) => kind === 'prepare'), false);
});
test('cleanup failure fails closed without granting authenticated access', async (t) => {
  const f = setup(t, '/checkout', {}, { clear: () => false });
  await f.access.initialize();
  f.state.setIdentity('authenticated', 'login', session());
  assert.equal(f.access.getSnapshot().reason, 'privacy');
  assert.equal(f.access.canAccess(), false);
});
test('owner changes invalidate activation and clear customer details before preparing the next owner', async (t) => {
  const f = setup(t, '/checkout', { async restoreSession() { return session(); } });
  await f.access.initialize();
  const before = f.access.getEpoch();
  f.checkoutCalls.length = 0;
  const other = { ...session(), customer: { ...session().customer, customerId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' } };
  f.state.setIdentity('authenticated', 'restored', other);
  assert(f.access.getEpoch() > before);
  assert.equal(f.checkoutCalls[0][0], 'clear');
  assert.equal(f.checkoutCalls[1][0], 'prepare');
});
test('a verified customer change during restoration retires old payment epochs without leaving access stuck checking', async (t) => {
  let identity = session();
  const f = setup(t, '/checkout', { async restoreSession() { return identity; } });
  await f.access.initialize();
  const before = f.access.getEpoch();
  identity = { ...identity, customer: { ...identity.customer, customerId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' } };
  const decision = await f.access.verify();
  assert.equal(decision.kind, 'allowed');
  assert(f.access.getEpoch() > before);
  assert.equal(f.state.getSnapshot().customer.customerId, identity.customer.customerId);
  assert.equal(f.checkoutCalls.filter(([kind]) => kind === 'clear').length, 1);
});
test('fresh visibility and BFCache checks coalesce and do not reuse a stale authenticated snapshot', async (t) => {
  let checks = 0;
  let gate;
  const f = setup(t, '/checkout', { restoreSession() { checks += 1; return gate?.promise ?? Promise.resolve(session()); } });
  await f.access.initialize();
  gate = deferred();
  f.doc.dispatchEvent(new Event('visibilitychange'));
  f.doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(f.access.canAccess(), false);
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(checks, 2);
  gate.resolve(session());
  await f.access.verify();
  f.doc.defaultView.dispatchEvent(new Event('pagehide'));
  assert.equal(f.access.canAccess(), false);
  const show = new Event('pageshow');
  Object.defineProperty(show, 'persisted', { value: true });
  f.doc.defaultView.dispatchEvent(show);
  await f.access.verify();
  assert.equal(checks, 3);
});
test('logout supersedes pending verification and cannot redirect or reactivate retired access', async (t) => {
  const gate = deferred();
  let first = true;
  const f = setup(t, '/checkout', {
    restoreSession() {
      if (first) { first = false; return gate.promise; }
      throw new AuthServiceError('INVALID_SESSION', 401);
    },
  });
  const initializing = f.access.initialize();
  await new Promise((resolve) => { setImmediate(resolve); });
  const logout = f.controller.logout();
  gate.resolve(session());
  await initializing;
  await logout;
  assert.equal(f.access.canAccess(), false);
  assert.equal(f.checkoutCalls.some(([kind]) => kind === 'prepare'), false);
  assert.equal(f.access.isConfirmedLogout(), true);
});
test('safe protected navigation retains source, rejects unsafe input and does not navigate on failure', async (t) => {
  const f = setup(t, '/cart');
  await f.access.navigate('/local/checkout');
  assert.equal(new URL(f.destinations[0], f.doc.location).searchParams.get('returnTo'), '/local/checkout');
  await assert.rejects(f.access.navigate('//external.test'), TypeError);
  const offline = setup(t, '/cart', { async restoreSession() { throw new AuthServiceError('AUTH_NETWORK_ERROR'); } });
  assert.equal(await offline.access.navigate('/checkout'), false);
  assert.deepEqual(offline.destinations, []);
});

test('same-customer fresh verification retires prior payment activation epochs', async (t) => {
  let gate;
  const f = setup(t, '/checkout', { restoreSession: () => gate?.promise ?? Promise.resolve(session()) });
  await f.access.initialize();
  const epoch = f.access.getEpoch();
  gate = deferred();
  const verifying = f.access.verify();
  assert.equal(f.access.canAccess(), false);
  assert.equal(f.access.getEpoch(), epoch + 1);
  gate.resolve(session());
  await verifying;
  assert.equal(f.access.canAccess(), true);
  assert.equal(f.access.getEpoch(), epoch + 1);
});

test('protected confirmation hides all order access during fresh verification independently of checkout drafts', async (t) => {
  let gate;
  const f = setup(t, '/order-confirmation?orderId=completed-order', {
    restoreSession: () => gate?.promise ?? Promise.resolve(session()),
  });
  await f.access.initialize();
  await f.access.verify();
  assert.equal(f.access.canAccess('customer-details'), true);
  const values = [];
  const off = f.access.subscribe(() => values.push(f.access.canAccess('customer-details')));
  gate = deferred();
  const pending = f.access.verify();
  assert.equal(values.at(-1), false);
  gate.resolve(session());
  await pending;
  assert.equal(values.at(-1), true);
  off();
});
