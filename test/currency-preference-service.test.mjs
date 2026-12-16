/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import currencyConfig, { supportedCurrencies } from '../scripts/config/currency.js';
import createCurrencyPreferenceService from '../scripts/services/currency-preference-service.js';
import { ProductServiceError } from '../scripts/services/product-service.js';

const key = 'product-discovery.currency';

function createPreference(context, saved = null, metadata = { count: 1, value: 'EUR' }) {
  const values = new Map(saved === null ? [] : [[key, saved]]);
  const storage = {
    getItem: context.mock.fn((name) => values.get(name) ?? null),
    setItem: context.mock.fn((name, value) => values.set(name, value)),
    removeItem: context.mock.fn((name) => values.delete(name)),
  };
  const readDefault = context.mock.fn(() => metadata);
  const getStorage = context.mock.fn(() => storage);
  const service = createCurrencyPreferenceService({ readDefault, getStorage });
  return {
    service, storage, values, readDefault, getStorage,
  };
}

function runCases(context, values, callback) {
  return values.reduce((previous, value, index) => previous.then(() => context.test(`case ${index + 1}`, (nested) => callback(nested, value))), Promise.resolve());
}

test('provenance distinguishes saved/explicit USD, valid defaults, and automatic fallback', (context) => {
  const saved = createPreference(context, 'USD').service;
  assert.equal(saved.getSource(), 'visitor');
  const defaults = createPreference(context).service;
  assert.equal(defaults.getSource(), 'default');
  const fallback = createPreference(context, null, { count: 0, value: '' }).service;
  assert.equal(fallback.getSource(), 'fallback');
  fallback.setCurrency('USD');
  assert.equal(fallback.getSource(), 'visitor');
  fallback.clearPreference();
  assert.equal(fallback.getSource(), 'fallback');
});

test('construction is lazy and saved selection is resolved once without reading metadata', (context) => {
  const {
    service, readDefault, getStorage, storage, values,
  } = createPreference(context, 'INR');
  assert.equal(getStorage.mock.callCount(), 0);
  assert.equal(readDefault.mock.callCount(), 0);
  assert.equal(service.getCurrency(), 'INR');
  values.set(key, 'GBP');
  assert.equal(service.getCurrency(), 'INR');
  assert.equal(storage.getItem.mock.callCount(), 1);
  assert.equal(getStorage.mock.callCount(), 1);
  assert.equal(readDefault.mock.callCount(), 0);
});

test('every configured code can be saved, selected, and restored by a new instance', (context) => (
  runCases(context, supportedCurrencies, (nested, { code }) => {
    const {
      service, storage, readDefault, getStorage, values,
    } = createPreference(nested);
    assert.equal(service.setCurrency(code), code);
    assert.equal(values.get(key), code);
    assert.equal(service.getCurrency(), code);
    const restored = createCurrencyPreferenceService({ readDefault, getStorage });
    assert.equal(restored.getCurrency(), code);
    assert.equal(storage.setItem.mock.calls[0].arguments[0], key);
    assert.equal(readDefault.mock.callCount(), 0);
  })
));

test('invalid saved values are ignored without rewriting and metadata is memoized', (context) => (
  runCases(context, [null, '', ' ', 'eur', ' EUR ', 'JPY', '"EUR"'], (nested, saved) => {
    const {
      service, readDefault, storage, values,
    } = createPreference(nested, saved);
    assert.equal(service.getCurrency(), 'EUR');
    readDefault.mock.mockImplementation(() => ({ count: 1, value: 'GBP' }));
    values.set(key, 'INR');
    assert.equal(service.getCurrency(), 'EUR');
    assert.equal(service.clearPreference(), 'EUR');
    assert.equal(service.clearPreference(), 'EUR');
    assert.equal(readDefault.mock.callCount(), 1);
    assert.equal(storage.getItem.mock.callCount(), 1);
    assert.equal(storage.setItem.mock.callCount(), 0);
    assert.equal(storage.removeItem.mock.callCount(), 2);
  })
));

test('only one exact supported metadata value is accepted', (context) => (
  runCases(context, [
    ...supportedCurrencies.map(({ code }) => [{ count: 1, value: code }, code]),
    ...[
      { count: 0, value: '' }, { count: 1, value: '' }, { count: 1, value: ' ' },
      { count: 1, value: 'usd' }, { count: 1, value: ' USD ' },
      { count: 1, value: 'JPY' }, { count: 2, value: 'USD, USD' },
      { count: 2, value: 'USD' },
    ].map((metadata) => [metadata, currencyConfig.fallbackCurrency]),
  ], (nested, [metadata, expected]) => {
    const { service, readDefault } = createPreference(nested, null, metadata);
    assert.equal(service.getCurrency(), expected);
    readDefault.mock.mockImplementation(() => ({ count: 1, value: 'INR' }));
    assert.equal(service.clearPreference(), expected);
    assert.equal(service.clearPreference(), expected);
    assert.equal(readDefault.mock.callCount(), 1);
  })
));

test('unsupported mutations throw INVALID_DATA before any reads or writes', (context) => (
  runCases(context, ['JPY', 'eur', ' EUR ', '', null, undefined, 1, {}], (nested, code) => {
    const { service, getStorage, readDefault } = createPreference(nested, 'INR');
    assert.throws(() => service.setCurrency(code), (error) => (
      error instanceof ProductServiceError && error.code === 'INVALID_DATA'
    ));
    assert.equal(getStorage.mock.callCount(), 0);
    assert.equal(readDefault.mock.callCount(), 0);
    assert.equal(service.getCurrency(), 'INR');
    assert.throws(() => service.setCurrency(code), { code: 'INVALID_DATA' });
    assert.equal(service.getCurrency(), 'INR');
  })
));

test('storage acquisition and getItem failures fall through to the page default', (context) => (
  runCases(context, ['access', 'getItem', 'null', 'undefined'], (nested, failure) => {
    const {
      service, storage, getStorage, readDefault,
    } = createPreference(nested, 'INR');
    if (failure === 'access') getStorage.mock.mockImplementation(() => { throw Error('Denied'); });
    if (failure === 'getItem') {
      storage.getItem.mock.mockImplementation(() => { throw Error('Denied'); });
    }
    if (failure === 'null') getStorage.mock.mockImplementation(() => null);
    if (failure === 'undefined') getStorage.mock.mockImplementation(() => undefined);
    assert.equal(service.getCurrency(), 'EUR');
    assert.equal(service.getCurrency(), 'EUR');
    assert.equal(getStorage.mock.callCount(), 1);
    assert.equal(readDefault.mock.callCount(), 1);
  })
));

test('failed persistence retains the new selection even before initial resolution', (context) => (
  runCases(context, ['access', 'setItem'], (nested, failure) => {
    const {
      service, getStorage, storage, values, readDefault,
    } = createPreference(nested, 'INR');
    if (failure === 'access') getStorage.mock.mockImplementation(() => { throw Error('Denied'); });
    else storage.setItem.mock.mockImplementation(() => { throw Error('Full'); });
    assert.equal(service.setCurrency('GBP'), 'GBP');
    assert.equal(service.getCurrency(), 'GBP');
    assert.equal(values.get(key), 'INR');
    assert.equal(storage.getItem.mock.callCount(), 0);
    assert.equal(readDefault.mock.callCount(), 0);
  })
));

test('clearing reuses the first resolved page default and never rereads stale storage', (context) => (
  runCases(context, ['success', 'access', 'removeItem'], (nested, failure) => {
    const {
      service, storage, getStorage, values, readDefault,
    } = createPreference(nested, 'INR');
    assert.equal(service.getCurrency(), 'INR');
    assert.equal(readDefault.mock.callCount(), 0);
    readDefault.mock.mockImplementation(() => ({ count: 1, value: 'GBP' }));
    if (failure === 'access') getStorage.mock.mockImplementation(() => { throw Error('Denied'); });
    if (failure === 'removeItem') {
      storage.removeItem.mock.mockImplementation(() => { throw Error('Denied'); });
    }
    assert.equal(service.clearPreference(), 'GBP');
    assert.equal(service.getCurrency(), 'GBP');
    readDefault.mock.mockImplementation(() => ({ count: 1, value: 'EUR' }));
    service.setCurrency('USD');
    assert.equal(service.clearPreference(), 'GBP');
    assert.equal(service.getCurrency(), 'GBP');
    assert.equal(readDefault.mock.callCount(), 1);
    assert.equal(storage.getItem.mock.callCount(), 1);
    const retained = failure === 'access' ? 'INR' : 'USD';
    assert.equal(values.get(key), failure === 'success' ? undefined : retained);
  })
));

test('clearing before resolution ignores saved storage and clears only the owned key', (context) => {
  const { service, storage, values } = createPreference(context, 'INR', { count: 0, value: '' });
  values.set('other.preference', 'untouched');
  assert.equal(service.clearPreference(), currencyConfig.fallbackCurrency);
  assert.equal(service.getCurrency(), currencyConfig.fallbackCurrency);
  assert.equal(storage.getItem.mock.callCount(), 0);
  assert.equal(values.get('other.preference'), 'untouched');
  assert.equal(values.has(key), false);
});

test('unavailable metadata and browser globals fall back safely', (context) => {
  const { service, readDefault } = createPreference(context);
  readDefault.mock.mockImplementation(() => { throw Error('No document'); });
  assert.equal(service.getCurrency(), currencyConfig.fallbackCurrency);
  readDefault.mock.mockImplementation(() => ({ count: 1, value: 'EUR' }));
  assert.equal(service.clearPreference(), currencyConfig.fallbackCurrency);
  assert.equal(service.clearPreference(), currencyConfig.fallbackCurrency);
  assert.equal(readDefault.mock.callCount(), 1);
  const defaults = createCurrencyPreferenceService();
  assert.equal(defaults.getCurrency(), currencyConfig.fallbackCurrency);
  assert.equal(defaults.setCurrency('INR'), 'INR');
  assert.equal(defaults.clearPreference(), currencyConfig.fallbackCurrency);
});
