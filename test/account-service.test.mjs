import assert from 'node:assert/strict';
import test from 'node:test';
import createAccountService, { AccountServiceError, validateProfilePatch, validateAddressPatch } from '../scripts/services/account-service.js';
import accountConfig from '../scripts/config/account.js';
import authConfig from '../scripts/config/auth.js';
import { profile, address, now, customerId, deferred } from './account-fixtures.mjs';

const options = () => ({ customerId, canDispatch: () => true });
const response = (body, status = 200, owner = customerId) => new Response(status === 204 ? null : JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', ...(owner === null ? {} : { 'X-EDS-Customer-Id': owner }) },
});
function service(t, handle) {
  const calls = [];
  const api = createAccountService({ configuration: accountConfig, origin: () => 'http://localhost:3000', now: () => now,
    async fetchImpl(url, request) {
      calls.push({ url, request });
      if (url.endsWith('/auth/csrf')) return response({ csrfToken: 'c'.repeat(43), expiresAt: now + 60000 });
      return handle(url, request);
    } });
  t.after(() => api.dispose());
  return { api, calls };
}
test('all account methods use credentialed transport, per-mutation CSRF and exact success contracts', async (t) => {
  const f = service(t, (url, request) => {
    if (url.endsWith('/profile')) return response({ profile: profile() });
    if (request.method === 'DELETE') return response(undefined, 204);
    if (url.endsWith('/addresses') && request.method === 'GET') return response({ addresses: [address()] });
    return response({ address: address() }, request.method === 'POST' ? 201 : 200);
  });
  const input = { label: 'Home', deliveryAddress: address().deliveryAddress };
  await f.api.profile(options());
  await f.api.updateProfile({ mobile: null, dateOfBirth: null }, options());
  await f.api.addresses(options());
  await f.api.createAddress(input, options());
  await f.api.updateAddress(address().addressId, { label: 'Office' }, options());
  await f.api.deleteAddress(address().addressId, options());
  await f.api.setDefault(address().addressId, options());
  assert.equal(f.calls.filter((call) => call.url.endsWith('/auth/csrf')).length, 5);
  for (const { request } of f.calls) {
    assert.equal(request.credentials, 'include');
    assert.equal(request.cache, 'no-store');
    assert.equal(request.redirect, 'error');
    assert.equal(Object.hasOwn(request.headers, 'X-EDS-Customer-Id'), false);
    if (request.method !== 'GET') assert.equal(request.headers['X-EDS-CSRF'].length, 43);
  }
  assert.equal(Object.isFrozen(await f.api.profile(options())), true);
});
test('strict inputs reject identity/credentials, invalid contact/DOB and partial geographic replacement before dispatch', async (t) => {
  const f = service(t, () => response({ profile: profile() }));
  for (const input of [null, 1, [], {}, { email: 'synthetic@example.test' }, { customerId },
    { fullName: '' }, { password: 'synthetic' }, { mobile: '+441234567890' },
    { dateOfBirth: '2001-02-29' }, { dateOfBirth: '1899-12-31' }, { dateOfBirth: '2026-12-21' }]) {
    await assert.rejects(f.api.updateProfile(input, options()), { code: 'INVALID_REQUEST' });
  }
  assert.equal(f.calls.length, 0);
  assert.equal(validateProfilePatch({ mobile: '+919876543210', dateOfBirth: null }, now).mobile === '+919876543210', true);
  assert.equal(validateProfilePatch({ fullName: '  Synthetic   Name ' }, now).fullName === 'Synthetic Name', true);
  for (const input of [{ isDefault: true }, { deliveryAddress: { city: 'Synthetic City' } },
    { label: '' }, { label: 'a'.repeat(41) }, { deliveryAddress: { ...address().deliveryAddress, countryCode: 'GB' } }]) {
    assert.throws(() => validateAddressPatch(input), { code: 'INVALID_REQUEST' });
  }
});
test('responses reject extra data, foreign profile IDs, duplicate addresses and invalid default invariants', async (t) => {
  for (const body of [{ profile: { ...profile(), credentials: 'synthetic' } },
    { profile: { ...profile(), customerId: address().addressId } }, { profile: { ...profile(), dateOfBirth: '2000-02-30' } }]) {
    const f = service(t, () => response(body));
    await assert.rejects(f.api.profile(options()), { code: 'ACCOUNT_RESPONSE_INVALID' });
  }
  for (const values of [[address(), address()], [{ ...address(), isDefault: false }],
    [address(), { ...address(1), isDefault: true }], Array.from({ length: 21 }, (_, index) => address(index))]) {
    const f = service(t, () => response({ addresses: values }));
    await assert.rejects(f.api.addresses(options()), { code: 'ACCOUNT_RESPONSE_INVALID' });
  }
});
test('DELETE 204 requires owner attestation; mismatch during CSRF never dispatches the mutation', async (t) => {
  const f = service(t, () => response(undefined, 204, null));
  await assert.rejects(f.api.deleteAddress(address().addressId, options()), { code: 'ACCOUNT_IDENTITY_CHANGED', uncertain: true });
  let calls = 0;
  const api = createAccountService({ configuration: accountConfig, origin: () => 'http://localhost:3000',
    async fetchImpl() { calls++; return response({ csrfToken: 'c'.repeat(43), expiresAt: now }, 200, address().addressId); } });
  t.after(() => api.dispose());
  await assert.rejects(api.updateProfile({ mobile: null }, options()), { code: 'ACCOUNT_IDENTITY_CHANGED', uncertain: false });
  assert.equal(calls, 1);
});
test('account-specific limit accepts a valid list exceeding auth bounds without increasing auth configuration', async (t) => {
  const values = Array.from({ length: 20 }, (_, index) => ({ ...address(index),
    deliveryAddress: { ...address().deliveryAddress, line1: '\u6f22'.repeat(160), line2: '\u6f22'.repeat(160),
      city: '\u6f22'.repeat(80), region: '\u6f22'.repeat(80) } }));
  assert.equal(new TextEncoder().encode(JSON.stringify({ addresses: values })).length > authConfig.maximumBytes, true);
  const f = service(t, () => response({ addresses: values }));
  assert.equal((await f.api.addresses(options())).length, 20);
  assert.equal(authConfig.maximumBytes, 16384);
  assert.equal(accountConfig.maximumBytes, 65536);
});
test('sanitized failures retain Retry-After and uncertain dispatched responses without retries', async (t) => {
  const f = service(t, () => new Response(JSON.stringify({ code: 'RATE_LIMITED' }), {
    status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '60' },
  }));
  await assert.rejects(f.api.profile(options()), { code: 'RATE_LIMITED', retryAfter: 60, uncertain: false });
  const invalid = service(t, () => response({ notProfile: true }));
  await assert.rejects(invalid.api.updateProfile({ mobile: null }, options()), { code: 'ACCOUNT_RESPONSE_INVALID', uncertain: true });
  assert.equal(invalid.calls.length, 2);
  const offline = service(t, () => { throw new Error('synthetic-private-error'); });
  await assert.rejects(offline.api.updateProfile({ mobile: null }, options()), (error) => (
    error instanceof AccountServiceError && error.uncertain && !error.message.includes('synthetic-private-error')
  ));
  assert.equal(offline.calls.length, 2);
});
test('account responses enforce the exact 64 KiB UTF-8 byte boundary', async (t) => {
  const json = JSON.stringify({ profile: profile() });
  const bytes = new TextEncoder().encode(json).length;
  for (const extra of [0, 1]) {
    const f = service(t, () => new Response(`${json}${' '.repeat(65536 - bytes + extra)}`, {
      headers: { 'Content-Type': 'application/json', 'X-EDS-Customer-Id': customerId },
    }));
    if (extra) await assert.rejects(f.api.profile(options()), { code: 'ACCOUNT_RESPONSE_INVALID' });
    else assert.equal((await f.api.profile(options())).customerId === customerId, true);
  }
});
test('cancellation and final dispatch guards prevent retired requests', async (t) => {
  const gate = deferred();
  const abort = new AbortController();
  const f = service(t, () => gate.promise);
  const read = f.api.profile({ ...options(), signal: abort.signal });
  const rejected = assert.rejects(read, { code: 'ACCOUNT_CANCELLED' });
  abort.abort();
  await rejected;
  await assert.rejects(f.api.profile({ ...options(), canDispatch: () => false }), { code: 'ACCOUNT_AUTHENTICATION_REQUIRED' });
  gate.resolve(response({ profile: profile() }));
});
