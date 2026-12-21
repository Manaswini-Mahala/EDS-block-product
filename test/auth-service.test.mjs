/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import config, { resolveAuthConfig } from '../scripts/config/auth.js';
import createAuthService, { isAuthSessionResponse } from '../scripts/services/auth-service.js';
import { session } from './auth-fixtures.mjs';

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', ...headers },
});
const credentials = { email: 'synthetic@example.test', password: 'SyntheticPass123' };
const registration = { ...credentials, fullName: 'Synthetic Customer', confirmPassword: credentials.password };
const reset = { token: 'r'.repeat(43), newPassword: 'AnotherPass123', confirmPassword: 'AnotherPass123' };

function transport(respond, configuration = config) {
  const calls = [];
  let challenge = 0;
  const service = createAuthService({
    configuration,
    origin: () => 'http://localhost:3000',
    fetchImpl: async (url, options) => {
      calls.push({ url, ...options });
      if (url.endsWith('/csrf')) {
        challenge += 1;
        return json({ csrfToken: String(challenge).padStart(43, 'a'), expiresAt: Date.now() + 300000 });
      }
      return respond(url, options);
    },
  });
  return { calls, service };
}

test('approved endpoints validate exact contracts and every mutation obtains a fresh private challenge', async () => {
  const f = transport((url, options) => {
    if (url.endsWith('/register') || url.endsWith('/forgot-password')) return json({ accepted: true }, 202);
    if (url.endsWith('/reset-password')) return json({ reset: true });
    if (options.method === 'DELETE') return new Response(null, { status: 204 });
    return json(session());
  });
  await f.service.register(registration);
  const login = await f.service.login(credentials);
  assert.ok(Object.isFrozen(login.customer));
  await f.service.restoreSession();
  await f.service.rotateSession();
  await f.service.logout();
  await f.service.requestPasswordReset({ email: credentials.email });
  await f.service.resetPassword(reset);
  const mutations = f.calls.filter((call) => call.method !== 'GET');
  assert.equal(mutations.length, 6);
  assert.equal(new Set(mutations.map((call) => call.headers['X-EDS-CSRF'])).size, 6);
  f.calls.forEach((call) => {
    assert.equal(call.credentials, 'include');
    assert.equal(call.redirect, 'error');
    assert.equal(call.cache, 'no-store');
    assert.equal(call.referrerPolicy, 'no-referrer');
    assert.equal(call.headers['X-EDS-Customer'], '1');
    assert.equal(call.signal.aborted, false);
    assert.ok(call.url.startsWith('http://localhost:3003/v1/customer/auth/'));
  });
  assert.equal(f.calls.find((call) => call.method === 'DELETE').body, undefined);
});

test('rejects extra input identity and malformed success/error responses without success fallbacks', async () => {
  const f = transport(() => json({ ...session(), token: 'not-public' }));
  await assert.rejects(f.service.login({ ...credentials, customerId: 'unverified' }), { code: 'INVALID_REQUEST' });
  assert.equal(f.calls.length, 0);
  await assert.rejects(f.service.restoreSession(), { code: 'AUTH_RESPONSE_INVALID' });
  assert.equal(isAuthSessionResponse({ ...session(), customer: { ...session().customer, customerId: '-'.repeat(36) } }), false);
  await Promise.all([
    () => json({ accepted: true }, 200),
    () => json({ accepted: true, customer: 'not-public' }, 202),
    () => json({ code: 'RAW_PRIVATE_FAILURE' }, 500),
    () => new Response('not JSON'),
  ].map(async (response) => {
    const bad = transport(response);
    await assert.rejects(bad.service.register(registration), { code: 'AUTH_RESPONSE_INVALID' });
  }));
});

test('CSRF, throttling and unavailable mutations are not automatically replayed', async () => {
  await Promise.all([
    [403, 'FORBIDDEN', false], [429, 'RATE_LIMITED', false], [503, 'AUTHENTICATION_UNAVAILABLE', true],
  ].map(async ([status, code, uncertain]) => {
    const f = transport(() => json({ code }, status, { 'Retry-After': '5' }));
    await assert.rejects(f.service.login(credentials), {
      code, httpStatus: status, uncertain, retryAfter: 5,
    });
    assert.equal(f.calls.length, 2);
  }));
});

test('enforces streamed response bounds and rejects invalid UTF-8', async () => {
  const large = transport(() => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(config.maximumBytes + 1));
      controller.close();
    },
  }), { headers: { 'Content-Type': 'application/json' } }));
  await assert.rejects(large.service.restoreSession(), { code: 'AUTH_RESPONSE_INVALID' });
  const invalid = transport(() => new Response(new Uint8Array([255]), {
    headers: { 'Content-Type': 'application/json' },
  }));
  await assert.rejects(invalid.service.restoreSession(), { code: 'AUTH_RESPONSE_INVALID' });
});

test('timeout and cancellation settle stalled transports, preserve uncertainty and never replay', async () => {
  const f = transport(() => new Promise(() => {}), { ...config, timeoutMs: 10 });
  await assert.rejects(f.service.login(credentials), { code: 'AUTH_TIMEOUT', uncertain: true });
  assert.equal(f.calls.length, 2);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(f.service.login(credentials, { signal: abort.signal }), { code: 'AUTH_CANCELLED', uncertain: false });
  assert.equal(f.calls.length, 2);
  const cancellation = transport(() => new Promise(() => {}));
  const pending = cancellation.service.restoreSession();
  cancellation.service.dispose();
  await assert.rejects(pending, { code: 'AUTH_CANCELLED' });
  await assert.rejects(cancellation.service.restoreSession(), { code: 'AUTHENTICATION_DISABLED' });
});

test('unsupported hosted origins never send credentials or contact the backend', async () => {
  assert.equal(resolveAuthConfig('https://unapproved--eds-block-product--manaswini-mahala.aem.page'), null);
  let called = false;
  const service = createAuthService({
    origin: () => 'https://unapproved.example',
    fetchImpl: async () => { called = true; return json(session()); },
  });
  await assert.rejects(service.restoreSession(), { code: 'AUTHENTICATION_DISABLED' });
  assert.equal(called, false);
});
