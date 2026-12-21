/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createAuthState, { captureCustomerAccess } from '../scripts/state/auth-state.js';
import createEventBus from '../scripts/events/event-bus.js';
import { APPLICATION_EVENTS, applicationEventValidators } from '../scripts/events/application-events.js';
import { session } from './auth-fixtures.mjs';

test('auth state owns immutable identity, preserves no-op identity and publishes after commits only', async () => {
  const events = createEventBus({ validators: applicationEventValidators });
  const state = createAuthState({ events });
  const facts = [];
  events.subscribe(APPLICATION_EVENTS.AUTH_STATE_CHANGED, (payload) => facts.push(payload));
  const snapshots = [];
  const stop = state.subscribe((value) => snapshots.push(value));
  assert.equal(snapshots.length, 1);
  assert.equal(state.getSnapshot().status, 'unknown');
  const input = session();
  const authenticated = state.setIdentity('authenticated', 'login', input);
  input.customer.fullName = 'Changed outside state';
  assert.equal(authenticated.customer.fullName, 'Synthetic Customer');
  assert.ok(Object.isFrozen(authenticated.customer));
  assert.equal(facts.length, 0);
  assert.equal(state.setIdentity('authenticated', 'restored', session()), authenticated);
  await Promise.resolve();
  assert.deepEqual(facts, [{ revision: 1, status: 'authenticated', reason: 'login' }]);
  stop();
  state.setIdentity('anonymous', 'logout');
  assert.equal(snapshots.length, 2);
  assert.equal(state.getSnapshot().customer, null);
});

test('customer guards survive same-session refresh but retire on rotation, expiry and identity changes', () => {
  let now = Date.now();
  const state = createAuthState();
  const identity = session(now);
  state.setIdentity('authenticated', 'login', identity);
  const current = captureCustomerAccess(state, () => now);
  assert.equal(current.isCurrent(), true);
  state.setIdentity('authenticated', 'restored', {
    ...identity, session: { ...identity.session, lastSeenAt: now + 1, idleExpiresAt: now + 120000 },
  });
  assert.equal(current.isCurrent(), true);
  state.setIdentity('authenticated', 'restored', {
    ...identity, session: { ...identity.session, createdAt: now + 1 },
  });
  assert.equal(current.isCurrent(), false);
  const rotated = captureCustomerAccess(state, () => now);
  now = identity.session.idleExpiresAt;
  assert.equal(rotated.isCurrent(), false);
  assert.equal(captureCustomerAccess(state, () => now), null);
  state.setIdentity('anonymous', 'logout');
  assert.equal(captureCustomerAccess(state, () => now), null);
});

test('operation events exclude failures and deduplicate unchanged operation records', async () => {
  const events = createEventBus({ validators: applicationEventValidators });
  const state = createAuthState({ events });
  const facts = [];
  events.subscribe(APPLICATION_EVENTS.AUTH_OPERATION_CHANGED, (payload) => facts.push(payload));
  state.setOperation('login', 'pending');
  const failure = {
    code: 'RATE_LIMITED', httpStatus: 429, uncertain: false, retryAfter: 5,
  };
  const failed = state.setOperation('login', 'failed', failure);
  assert.equal(state.setOperation('login', 'failed', { ...failure }), failed);
  await Promise.resolve();
  assert.deepEqual(facts, [
    { revision: 1, operation: 'login', phase: 'pending' },
    { revision: 2, operation: 'login', phase: 'failed' },
  ]);
  const names = [
    APPLICATION_EVENTS.AUTH_STATE_CHANGED,
    APPLICATION_EVENTS.AUTH_OPERATION_CHANGED,
  ];
  names.forEach((name) => {
    const payload = name === APPLICATION_EVENTS.AUTH_STATE_CHANGED
      ? { revision: 1, status: 'authenticated', reason: 'login' }
      : { revision: 1, operation: 'login', phase: 'pending' };
    ['password', 'token', 'csrfToken', 'customerId', 'email', 'snapshot'].forEach((key) => {
      assert.throws(() => events.publish(name, { ...payload, [key]: 'synthetic' }), TypeError);
    });
    assert.throws(() => events.publish(name, { ...payload, revision: 0 }), TypeError);
  });
});

test('reentrant snapshot commits deliver latest state without stale notifications', () => {
  const state = createAuthState();
  const seen = [];
  state.subscribe((value) => {
    if (value.status === 'authenticated') state.setIdentity('anonymous', 'logout');
  });
  state.subscribe((value) => seen.push(value.status));
  state.setIdentity('authenticated', 'login', session());
  assert.deepEqual(seen, ['unknown', 'anonymous']);
  assert.throws(() => state.setIdentity('authenticated', 'login'), TypeError);
});
