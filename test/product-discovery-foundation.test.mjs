/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import productDiscoveryConfig from '../scripts/config/product-discovery.js';

test('exposes only the agreed Product Discovery defaults', () => {
  assert.deepEqual(productDiscoveryConfig, {
    productsEndpoint: 'https://dummyjson.com/products',
    sourceCurrency: 'USD',
    defaultListingPageSize: 3,
    searchDebounceMs: 300,
  });
  const endpoint = new URL(productDiscoveryConfig.productsEndpoint);
  assert.equal(endpoint.protocol, 'https:');
  assert.equal(endpoint.search, '');
});

test('keeps configuration immutable', () => {
  assert.ok(Object.isFrozen(productDiscoveryConfig));
  assert.throws(() => { productDiscoveryConfig.defaultListingPageSize = 10; }, TypeError);
  assert.throws(() => { productDiscoveryConfig.filters = {}; }, TypeError);
  assert.equal(productDiscoveryConfig.defaultListingPageSize, 3);
});

test('importing configuration does not request products, rates, or labels', async (context) => {
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Configuration must not fetch resources.');
  });
  const configUrl = new URL('../scripts/config/product-discovery.js?foundation', import.meta.url);
  const { default: freshConfig } = await import(configUrl.href);
  assert.deepEqual(freshConfig, productDiscoveryConfig);
  assert.equal(fetchMock.mock.callCount(), 0);
});
