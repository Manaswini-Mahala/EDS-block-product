/* eslint-env node */
/* eslint-disable no-restricted-syntax */
import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveAccessPolicy, accountNavigation } from '../scripts/config/access-policy.js';
import { validateAuthDestination, buildAuthModeUrl } from '../scripts/utils/auth-navigation.js';

const base = 'http://localhost:3000/login';
test('source-aware policy protects Checkout and Payment without closing public commerce', () => {
  for (const source of ['local', 'dummyjson']) {
    const prefix = source === 'local' ? '/local' : '';
    for (const step of ['cart', 'checkout', 'payment', 'order-confirmation']) {
      const query = step === 'order-confirmation' ? '?orderId=valid_order' : '';
      const route = resolveAccessPolicy(`${base.replace('/login', prefix)}/${step}${query}`, { count: 1, value: source });
      assert.equal(route.kind, ['checkout', 'payment', 'order-confirmation'].includes(step) ? 'protected' : 'public');
      assert.equal(route.source, source);
    }
    assert.equal(resolveAccessPolicy(`${base.replace('/login', prefix)}/checkout`, {
      count: 1, value: source === 'local' ? 'dummyjson' : 'local',
    }).kind, 'invalid');
  }
  for (const path of ['/', '/local/', '/product', '/compare', '/login', '/register']) {
    assert.equal(resolveAccessPolicy(new URL(path, base).href, { count: 0, value: '' }).kind, 'public');
  }
  assert.equal(resolveAccessPolicy(new URL('/checkout', base).href, { count: 2, value: 'local, local' }).kind, 'invalid');
});

test('configured protected return destinations reject open redirects, secrets and unavailable accounts', () => {
  for (const destination of ['/checkout', '/local/checkout', '/payment', '/local/payment']) {
    assert.equal(validateAuthDestination(destination, base), destination);
    assert.equal(new URL(buildAuthModeUrl('login', destination, base), base).searchParams.get('returnTo'), destination);
  }
  for (const destination of ['//other.test', '/%5cother.test', '/checkout?token=private',
    '/payment#private', '/login?returnTo=/checkout', '/__demo/reset-inbox/',
    '/order-confirmation?orderId=private&token=secret', '/v1/orders', '/account/security']) {
    assert.equal(validateAuthDestination(destination, base), null);
  }
  assert.deepEqual(accountNavigation.destinations.filter((item) => item.enabled)
    .map((item) => item.id), ['profile', 'orders', 'addresses', 'wishlist', 'returns']);
  assert.equal(validateAuthDestination('/account/orders', base), '/account/orders');
  assert.equal(validateAuthDestination('/account/orders?customerId=private', base), null);
  assert.equal(validateAuthDestination('/account/wishlist', base), '/account/wishlist');
  assert.equal(validateAuthDestination('/account/wishlist?private=secret', base), null);
  assert.equal(validateAuthDestination('/account/wishlist#private', base), null);
  assert.equal(resolveAccessPolicy(
    new URL('/account/wishlist', base).href,
    { count: 1, value: 'local' },
  ).kind, 'protected');
  assert.equal(validateAuthDestination('/account/addresses', base), '/account/addresses');
  assert.equal(validateAuthDestination('/account/addresses?source=local', base), null);
  assert.equal(validateAuthDestination('/account/addresses#private', base), null);
  assert.equal(validateAuthDestination('/account/profile', base), '/account/profile');
  for (const source of [{ count: 0, value: '' }, { count: 2, value: 'invalid' },
    { count: 1, value: 'local' }]) {
    assert.equal(resolveAccessPolicy(new URL('/account/profile', base).href, source).kind, 'protected');
    assert.equal(resolveAccessPolicy(new URL('/account/addresses', base).href, source).kind, 'protected');
  }
  assert.equal(validateAuthDestination('/account/profile?source=local', base), null);
  assert.equal(validateAuthDestination('/account/profile#private', base), null);
  for (const destination of ['/order-confirmation?orderId=valid_order', '/local/order-confirmation?orderId=valid_order']) {
    assert.equal(validateAuthDestination(destination, base), destination);
  }
});

test('return pages protect exact owned-identity query shapes and safe sign-in destinations', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  for (const [path, key] of [['/account/returns', 'returnId'],
    ['/account/return-request', 'orderId']]) {
    for (const destination of [path, `${path}?${key}=${id}`]) {
      assert.equal(validateAuthDestination(destination, base), destination);
      assert.equal(resolveAccessPolicy(
        new URL(destination, base).href,
        { count: 0, value: '' },
      ).kind, 'protected');
    }
    for (const query of [`?${key}=bad`, `?${key}=${id}&${key}=${id}`,
      `?${key}=${id}&customerId=private`, '?unexpected=secret', '#private']) {
      assert.equal(validateAuthDestination(path + query, base), null);
      assert.equal(resolveAccessPolicy(
        new URL(path + query, base).href,
        { count: 0, value: '' },
      ).kind, 'invalid');
    }
  }
});
