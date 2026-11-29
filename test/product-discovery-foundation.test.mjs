/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import productDiscoveryConfig from '../scripts/config/product-discovery.js';
import currencyConfig, { supportedCurrencies } from '../scripts/config/currency.js';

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

test('defines exactly four supported currencies and the agreed currency defaults', () => {
  assert.deepEqual(supportedCurrencies, [
    {
      code: 'USD', displayName: 'US Dollar', symbol: '$', fractionDigits: 2,
    },
    {
      code: 'INR', displayName: 'Indian Rupee', symbol: '\u20b9', fractionDigits: 2,
    },
    {
      code: 'EUR', displayName: 'Euro', symbol: '\u20ac', fractionDigits: 2,
    },
    {
      code: 'GBP', displayName: 'Pound Sterling', symbol: '\u00a3', fractionDigits: 2,
    },
  ]);
  assert.deepEqual(currencyConfig, {
    supportedCurrencies,
    fallbackCurrency: 'USD',
    canonicalCurrency: 'USD',
    rateCacheDurationMs: 86400000,
  });
  assert.equal(Reflect.get(currencyConfig, 'supportedCurrencies'), supportedCurrencies);
});

test('deeply freezes currency configuration, its collection, and each definition', () => {
  assert.ok(Object.isFrozen(currencyConfig));
  assert.ok(Object.isFrozen(supportedCurrencies));
  assert.throws(() => { currencyConfig.canonicalCurrency = 'INR'; }, TypeError);
  assert.throws(() => { currencyConfig.fallbackCurrency = 'EUR'; }, TypeError);
  assert.throws(() => { currencyConfig.rateCacheDurationMs = 0; }, TypeError);
  assert.throws(() => Object.assign(currencyConfig, { supportedCurrencies: [] }), TypeError);
  assert.throws(() => { supportedCurrencies.push({}); }, TypeError);
  assert.throws(() => { supportedCurrencies[0] = {}; }, TypeError);
  supportedCurrencies.forEach((definition) => {
    assert.ok(Object.isFrozen(definition));
    assert.throws(() => { definition.code = 'GBP'; }, TypeError);
    assert.throws(() => { definition.displayName = 'Changed'; }, TypeError);
    assert.throws(() => { definition.symbol = '?'; }, TypeError);
    assert.throws(() => { definition.fractionDigits = 0; }, TypeError);
  });
});

test('importing currency configuration does not request rates or other resources', async (context) => {
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Currency configuration must not fetch resources.');
  });
  const url = new URL('../scripts/config/currency.js?foundation', import.meta.url);
  const { default: freshConfig } = await import(url.href);
  assert.deepEqual(freshConfig, currencyConfig);
  assert.equal(fetchMock.mock.callCount(), 0);
});
