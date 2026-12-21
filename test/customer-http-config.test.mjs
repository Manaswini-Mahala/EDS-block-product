/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, SourceTextModule } from 'node:vm';
import createCustomerHttpService from '../scripts/services/customer-http-service.js';
import { hostedCustomerApiEnabled, resolveCustomerHttpConfig } from '../scripts/config/customer-http.js';

const backend = 'https://skillful-dedication-production-d1764fa4.up.railway.app';
const preview = 'https://main--eds-block-product--manaswini-mahala.aem.page';
const live = 'https://main--eds-block-product--manaswini-mahala.aem.live';
const local = 'http://localhost:3000';

async function configuration(origin, enabled = false) {
  const context = createContext({ location: { origin } });
  const modules = new Map();
  async function load(name) {
    if (modules.has(name)) return modules.get(name);
    let code = await readFile(new URL(`../scripts/config/${name}.js`, import.meta.url), 'utf8');
    if (name === 'customer-http') {
      code = code.replace(
        /export const hostedCustomerApiEnabled = (?:false|true);/,
        `export const hostedCustomerApiEnabled = ${enabled};`,
      );
    }
    const module = new SourceTextModule(code, { context });
    modules.set(name, module);
    await module.link((specifier) => load(specifier.slice(2, -3)));
    return module;
  }
  const central = await load('customer-http');
  await central.evaluate();
  const commerce = await load('commerce');
  await commerce.evaluate();
  const payment = await load('payment');
  await payment.evaluate();
  const auth = await load('auth');
  await auth.evaluate();
  const account = await load('account');
  await account.evaluate();
  return {
    central: central.namespace,
    commerce: commerce.namespace,
    payment: payment.namespace,
    auth: auth.namespace,
    account: account.namespace,
  };
}

test('shipped activation resolves approved hosted origins; disabled hosting preserves localhost', async () => {
  [preview, live].forEach((origin) => {
    assert.equal(resolveCustomerHttpConfig(origin) !== null, hostedCustomerApiEnabled);
    assert.equal(resolveCustomerHttpConfig(origin)?.backendOrigin, backend);
  });
  const profiles = await Promise.all([local, 'http://localhost:4191', preview, live]
    .map((origin) => configuration(origin)));
  profiles.forEach((profile, index) => {
    const origin = [local, 'http://localhost:4191', preview, live][index];
    const expected = index < 2;
    assert.equal(profile.commerce.commerceLifecycleEnabled, expected);
    assert.equal(profile.payment.accountCartPaymentsEnabled, expected);
    [
      profile.central.resolveCustomerHttpConfig, profile.auth.resolveAuthConfig,
      profile.account.resolveAccountConfig, profile.commerce.resolveCommerceConfig,
      profile.payment.resolvePaymentConfig,
    ].forEach((resolve) => {
      const selected = resolve(origin);
      if (expected) assert.equal(selected.backendOrigin, 'http://localhost:3003');
      else assert.equal(selected, null);
    });
  });
});

test('one hosted activation selects the HTTPS backend across features and retains feature limits', async () => {
  const profiles = await Promise.all([preview, live].map((origin) => configuration(origin, true)));
  profiles.forEach((profile, index) => {
    const origin = [preview, live][index];
    [
      profile.central.resolveCustomerHttpConfig, profile.auth.resolveAuthConfig,
      profile.account.resolveAccountConfig, profile.commerce.resolveCommerceConfig,
      profile.payment.resolvePaymentConfig,
    ].forEach((resolve) => {
      const selected = resolve(origin);
      assert.equal(selected.backendOrigin, backend);
      assert.equal(selected.allowedOrigins.includes(origin), true);
      assert.equal(selected.allowedOrigins.includes(local), false);
    });
    assert.equal(profile.commerce.commerceLifecycleEnabled, true);
    assert.equal(profile.payment.accountCartPaymentsEnabled, true);
    assert.equal(profile.payment.resolvePaymentConfig(origin).accountCartEnabled, true);
    assert.equal(profile.payment.resolvePaymentConfig(origin).timeoutMs, 45000);
    assert.equal(profile.payment.resolvePaymentConfig(origin).maximumBytes, 1048576);
    assert.equal(profile.account.resolveAccountConfig(origin).maximumBytes, 65536);
    assert.equal(profile.auth.resolveAuthConfig(origin).prefix, '/v1/customer/auth/');
    assert.equal(profile.central.resolveCustomerHttpConfig(local).backendOrigin, 'http://localhost:3003');
    ['', 'null', `${live}/`, `${live}/account`, `${live}?debug=1`, `${live}.evil.test`,
      'http://localhost:3001', 'http://127.0.0.1:3000', 'https://evil.test']
      .forEach((unknown) => {
        assert.equal(profile.central.resolveCustomerHttpConfig(unknown), null);
        assert.equal(profile.payment.resolvePaymentConfig(unknown), null);
        assert.equal(profile.auth.resolveAuthConfig(unknown), null);
        assert.equal(profile.account.resolveAccountConfig(unknown), null);
        assert.equal(profile.commerce.resolveCommerceConfig(unknown), null);
      });
  });
});

test('hosted transport retains credentials and CSRF and never retries localhost on backend failure', async () => {
  const profile = await configuration(live, true);
  const calls = [];
  let unavailable = false;
  const service = createCustomerHttpService({
    origin: () => live,
    configuration: () => profile.central.resolveCustomerHttpConfig(live),
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (unavailable) throw new Error('Synthetic hosted outage');
      const data = url.endsWith('/csrf')
        ? { csrfToken: 's'.repeat(43), expiresAt: Date.now() + 300000 } : { accepted: true };
      return new Response(JSON.stringify(data), {
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  try {
    await service.request('/v1/customer/auth/csrf', 'GET');
    await service.request(
      '/v1/customer/auth/login',
      'POST',
      { email: 'synthetic@example.test', password: 'Synthetic123' },
    );
    assert.equal(calls[2].options.headers['X-EDS-CSRF'], 's'.repeat(43));
    unavailable = true;
    await assert.rejects(
      service.request('/v1/customer/auth/csrf', 'GET'),
      { code: 'CUSTOMER_NETWORK_ERROR' },
    );
    assert.equal(calls.length, 4);
    calls.forEach(({ url, options }) => {
      assert.equal(new URL(url).origin, backend);
      assert.equal(options.credentials, 'include');
      assert.equal(options.redirect, 'error');
      assert.equal(options.cache, 'no-store');
      assert.equal(options.headers['X-EDS-Customer'], '1');
    });
  } finally { service.dispose(); }
});
