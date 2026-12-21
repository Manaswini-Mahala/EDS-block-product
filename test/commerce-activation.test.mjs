/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';
import customerHttp, { resolveCustomerHttpConfig } from '../scripts/config/customer-http.js';

test('commerce and account payment activate only on centrally enabled origins', async () => {
  const modules = await Promise.all(['commerce', 'payment'].map((name) => readFile(new URL(`../scripts/config/${name}.js`, import.meta.url), 'utf8')));
  const origins = [
    undefined, 'http://localhost:3000', 'http://localhost:4191',
    'http://localhost:3001', 'https://localhost:3000', 'http://127.0.0.1:3000',
    'http://localhost:3000.evil.test',
    'https://main--eds-block-product--manaswini-mahala.aem.page',
    'https://main--eds-block-product--manaswini-mahala.aem.live',
  ];
  for (const origin of origins) {
    const context = createContext({ location: origin ? { origin } : undefined });
    const values = [];
    for (const code of modules) {
      const module = new SourceTextModule(code, { context });
      await module.link((specifier) => {
        if (specifier === './commerce.js') {
          return new SyntheticModule(['commerceLifecycleEnabled'], function evaluate() {
            this.setExport('commerceLifecycleEnabled', values[0].commerceLifecycleEnabled);
          }, { context });
        }
        assert.equal(specifier, './customer-http.js');
        return new SyntheticModule(['default', 'resolveCustomerHttpConfig'], function evaluate() {
          this.setExport('default', customerHttp);
          this.setExport('resolveCustomerHttpConfig', resolveCustomerHttpConfig);
        }, { context });
      });
      await module.evaluate();
      values.push(module.namespace);
    }
    const expected = resolveCustomerHttpConfig(origin ?? '') !== null;
    assert.equal(values[0].commerceLifecycleEnabled, expected, origin);
    assert.equal(values[1].accountCartPaymentsEnabled, expected, origin);
    assert.equal(values[1].default.accountCartEnabled, expected, origin);
  }
});

const source = await readFile(new URL('../scripts/scripts.js', import.meta.url), 'utf8');
const bootstrap = source.slice(source.indexOf('async function loadPage()'))
  .replace(/\nloadPage\(\);\s*$/, '\nawait loadPage();');

for (const enabled of [false, true]) {
  for (const kind of ['public', 'checkout']) {
    test(`bootstrap ${kind}, local activation ${enabled}: lifecycle precedes eager consumers`, async () => {
      const calls = [];
      const doc = {};
      const navigation = {
        policy: { kind },
        initialize: async () => { calls.push('navigation'); },
      };
      const context = createContext({
        document: doc,
        commerceLifecycleEnabled: enabled,
        createCommerceLifecycle: ({ doc: actual }) => {
          assert.equal(actual, doc);
          calls.push('create');
          return {
            start: async () => { calls.push('start'); },
            reconcile: async () => { calls.push('reconcile'); },
          };
        },
        initializeCommerceAuthentication: () => {
          calls.push('authentication');
          return kind === 'public' ? new Promise(() => {}) : Promise.resolve();
        },
        getProtectedNavigation: () => navigation,
        loadProtectedPage: async () => { calls.push('protected'); },
        loadEager: async () => { calls.push('eager'); },
        loadLazy: async () => { calls.push('lazy'); },
        loadDelayed: () => { calls.push('delayed'); },
      });
      const module = new SourceTextModule(bootstrap, { context });
      await module.link(() => assert.fail('Bootstrap fixture has no imports'));
      await module.evaluate();
      const prefix = enabled ? ['create', 'start', 'authentication'] : [];
      const suffix = kind === 'public'
        ? ['navigation', ...(enabled ? ['reconcile'] : []), 'eager', 'lazy', 'delayed']
        : ['protected'];
      assert.deepEqual(calls, [...prefix, ...suffix]);
    });
  }
}
