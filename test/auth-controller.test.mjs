/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthServiceError } from '../scripts/services/auth-service.js';
import { connectAuthLifecycle } from '../scripts/controllers/auth-controller.js';
import { session, fixture, deferred } from './auth-fixtures.mjs';
import { applicationEvents, APPLICATION_EVENTS } from '../scripts/events/application-events.js';

const credentials = { email: 'synthetic@example.test', password: 'SyntheticPass123' };
const tick = () => new Promise((resolve) => { setImmediate(resolve); });

test('payment reconciliation reuses verified restoration and its subscription is disposed with the controller', async (t) => {
  let checks = 0;
  const f = fixture(t, { async restoreSession() { checks += 1; return session(); } });
  await f.controller.initialize();
  applicationEvents.publish(APPLICATION_EVENTS.AUTH_RECONCILIATION_REQUESTED, { reason: 'payment' });
  assert.equal(f.state.getSnapshot().status, 'unknown');
  await tick();
  assert.equal(f.state.getSnapshot().status, 'authenticated');
  assert.equal(checks, 2);
  f.controller.dispose();
  applicationEvents.publish(APPLICATION_EVENTS.AUTH_RECONCILIATION_REQUESTED, { reason: 'payment' });
  await tick();
  assert.equal(checks, 2);
});

test('initialization and concurrent restoration coalesce without repeated API calls', async (t) => {
  const gate = deferred();
  const f = fixture(t, { restoreSession() { f.calls.push('restore'); return gate.promise; } });
  const initial = f.controller.initialize();
  assert.equal(f.controller.initialize(), initial);
  const first = f.controller.restoreSession();
  assert.equal(f.controller.restoreSession(), first);
  await tick();
  assert.equal(f.calls.length, 1);
  gate.resolve(session());
  await initial;
  await f.controller.initialize();
  await f.controller.resume();
  assert.equal(f.calls.length, 1);
  assert.equal(f.state.getSnapshot().status, 'authenticated');
});

test('confirmed anonymous, unavailable and uncertain login outcomes remain distinct', async (t) => {
  const anonymous = fixture(t);
  await anonymous.controller.initialize();
  assert.equal(anonymous.state.getSnapshot().status, 'anonymous');
  const unavailable = fixture(t, { async restoreSession() { throw new AuthServiceError('AUTH_NETWORK_ERROR'); } });
  await assert.rejects(unavailable.controller.initialize(), { code: 'AUTH_NETWORK_ERROR' });
  assert.equal(unavailable.state.getSnapshot().status, 'unavailable');
  const uncertain = fixture(t, { async login() { throw new AuthServiceError('AUTH_TIMEOUT', 0, true); } });
  await assert.rejects(uncertain.controller.login(credentials), { uncertain: true });
  assert.equal(uncertain.state.getSnapshot().status, 'unknown');
  assert.equal(uncertain.state.getSnapshot().operation.failure.uncertain, true);
});

test('login and explicit rotation confirm credentialed restoration before accepting identity', async (t) => {
  const f = fixture(t, { async restoreSession() { f.calls.push('restore'); return session(); } });
  await f.controller.login(credentials);
  assert.deepEqual(f.calls, ['login', 'restore']);
  await f.controller.rotateSession();
  assert.deepEqual(f.calls, ['login', 'restore', 'rotate', 'restore']);
  const missing = fixture(t);
  await assert.rejects(missing.controller.login(credentials), { code: 'AUTH_SESSION_NOT_CONFIRMED', uncertain: true });
  assert.equal(missing.state.getSnapshot().status, 'unknown');
});

test('active-account conflicts restore verified identity without accepting switching intent', async (t) => {
  const f = fixture(t, {
    async login() { throw new AuthServiceError('SESSION_ALREADY_ACTIVE', 409); },
    async restoreSession() { return session(); },
  });
  await assert.rejects(f.controller.login(credentials), { code: 'SESSION_ALREADY_ACTIVE' });
  assert.equal(f.state.getSnapshot().customer.customerId, session().customer.customerId);
  const changed = fixture(t, {
    async restoreSession() {
      return { ...session(), customer: { ...session().customer, customerId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' } };
    },
  });
  await assert.rejects(changed.controller.login(credentials), { code: 'AUTH_SESSION_CHANGED' });
  assert.equal(changed.state.getSnapshot().customer.customerId, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
});

test('logout serializes behind rotation and rejects stale identity and duplicate submission', async (t) => {
  const gate = deferred();
  let loggedOut = false;
  const f = fixture(t, {
    rotateSession() { f.calls.push('rotate'); return gate.promise; },
    async restoreSession() {
      f.calls.push('restore');
      if (loggedOut) throw new AuthServiceError('INVALID_SESSION', 401);
      return session();
    },
    async logout() { f.calls.push('logout'); loggedOut = true; },
  });
  await f.controller.initialize();
  const rotating = f.controller.rotateSession();
  const retired = assert.rejects(rotating, { code: 'AUTH_SUPERSEDED' });
  await tick();
  await assert.rejects(f.controller.login(credentials), { code: 'AUTH_OPERATION_IN_PROGRESS' });
  const logout = f.controller.logout();
  assert.equal(f.controller.logout(), logout);
  assert.equal(f.state.getSnapshot().status, 'unknown');
  assert.deepEqual(f.calls, ['restore', 'rotate']);
  gate.resolve(session());
  await retired;
  await logout;
  assert.deepEqual(f.calls, ['restore', 'rotate', 'logout', 'restore']);
  assert.equal(f.state.getSnapshot().status, 'anonymous');
});

test('late restoration after logout cannot restore identity', async (t) => {
  const gate = deferred();
  let first = true;
  const f = fixture(t, {
    restoreSession() {
      f.calls.push('restore');
      if (first) { first = false; return gate.promise; }
      throw new AuthServiceError('INVALID_SESSION', 401);
    },
  });
  const restoring = f.controller.restoreSession();
  const retired = assert.rejects(restoring, { code: 'AUTH_SUPERSEDED' });
  await tick();
  const logout = f.controller.logout();
  gate.resolve(session());
  await retired;
  await logout;
  assert.equal(f.state.getSnapshot().status, 'anonymous');
});

test('generic registration/reset request do not authenticate and reset preserves unrelated current identity', async (t) => {
  const f = fixture(t, { async restoreSession() { return session(); } });
  await f.controller.register({ ...credentials, fullName: 'Synthetic', confirmPassword: credentials.password });
  await f.controller.requestPasswordReset({ email: credentials.email });
  assert.equal(f.state.getSnapshot().status, 'unknown');
  await f.controller.resetPassword({ token: 'r'.repeat(43), newPassword: 'AnotherPass123', confirmPassword: 'AnotherPass123' });
  assert.equal(f.state.getSnapshot().status, 'authenticated');
});

test('confirmed reset remains successful when subsequent session reconciliation is unavailable', async (t) => {
  const f = fixture(t, {
    async restoreSession() { throw new AuthServiceError('AUTH_NETWORK_ERROR'); },
  });
  assert.deepEqual(await f.controller.resetPassword({
    token: 'r'.repeat(43), newPassword: 'AnotherPass123', confirmPassword: 'AnotherPass123',
  }), { reset: true });
  assert.equal(f.state.getSnapshot().status, 'unavailable');
  assert.equal(f.state.getSnapshot().operation.phase, 'succeeded');
});

test('rate-limit cooldown prevents unnecessary calls and CSRF failure does not invalidate identity', async (t) => {
  let clock = 1000;
  let count = 0;
  const f = fixture(t, {
    async login() { count += 1; throw new AuthServiceError('RATE_LIMITED', 429, false, 5); },
  }, { now: () => clock });
  await assert.rejects(f.controller.login(credentials), { code: 'RATE_LIMITED' });
  await assert.rejects(f.controller.login(credentials), { code: 'RATE_LIMITED' });
  assert.equal(count, 1);
  await f.controller.logout();
  assert.equal(f.state.getSnapshot().status, 'anonymous');
  clock += 5000;
  await assert.rejects(f.controller.login(credentials), { code: 'RATE_LIMITED' });
  assert.equal(count, 2);
  const csrf = fixture(t, { async rotateSession() { throw new AuthServiceError('FORBIDDEN', 403); } });
  csrf.state.setIdentity('authenticated', 'restored', session());
  await assert.rejects(csrf.controller.rotateSession(), { code: 'FORBIDDEN' });
  assert.equal(csrf.state.getSnapshot().status, 'authenticated');
});

test('lifecycle binding is idempotent and BFCache resumes without duplicate listeners or restoration', async (t) => {
  const doc = new EventTarget();
  doc.defaultView = new EventTarget();
  doc.visibilityState = 'visible';
  const f = fixture(t, { async restoreSession() { f.calls.push('restore'); return session(); } });
  const cleanup = connectAuthLifecycle(f.controller, doc);
  assert.equal(connectAuthLifecycle(f.controller, doc), cleanup);
  t.after(cleanup);
  await f.controller.initialize();
  doc.dispatchEvent(new Event('visibilitychange'));
  await tick();
  assert.equal(f.calls.length, 1);
  doc.defaultView.dispatchEvent(new Event('pagehide'));
  const show = new Event('pageshow');
  Object.defineProperty(show, 'persisted', { value: true });
  doc.defaultView.dispatchEvent(show);
  doc.defaultView.dispatchEvent(show);
  await tick();
  assert.equal(f.calls.length, 2);
  assert.equal(f.state.getSnapshot().status, 'authenticated');
  cleanup();
  doc.defaultView.dispatchEvent(show);
  await tick();
  assert.equal(f.calls.length, 2);
});

test('expiry marks verification required without polling or trusting a skewed client clock', async (t) => {
  const f = fixture(t, { async restoreSession() { f.calls.push('restore'); return session(); } }, { now: () => 999999 });
  await f.controller.initialize();
  await new Promise((resolve) => { setTimeout(resolve, 10); });
  assert.equal(f.state.getSnapshot().status, 'unknown');
  assert.deepEqual(f.calls, ['restore']);
});
