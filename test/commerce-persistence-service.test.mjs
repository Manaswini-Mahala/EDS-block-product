/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createCommercePersistenceService from '../scripts/services/commerce-persistence-service.js';

function payload(source = 'local') {
  return {
    version: 3,
    source,
    cart: [{ productId: 'P001', quantity: 2, referenceUnitPriceMinor: null }],
    wishlistIds: ['101'],
    savedForLater: [],
  };
}

function setup(context) {
  const values = new Map();
  const storage = {
    getItem: context.mock.fn((key) => values.get(key) ?? null),
    setItem: context.mock.fn((key, value) => { values.set(key, value); }),
  };
  const getStorage = context.mock.fn(() => storage);
  return {
    service: createCommercePersistenceService({ getStorage }), storage, values, getStorage,
  };
}

test('construction and import are lazy and never fetch products or browser storage', async (context) => {
  const { getStorage } = setup(context);
  assert.equal(getStorage.mock.callCount(), 0);
  const fetch = context.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected fetch'); });
  const url = new URL('../scripts/services/commerce-persistence-service.js?gate2', import.meta.url);
  const module = await import(url.href);
  const service = module.default();
  assert.deepEqual(service.read('local'), { status: 'storage-unavailable', data: null });
  assert.deepEqual(service.write('local', payload()), { status: 'storage-unavailable' });
  assert.equal(fetch.mock.callCount(), 0);
});

test('both sources use only their exact versioned key and restore detached frozen data', (context) => {
  const { service, storage, values } = setup(context);
  ['local', 'dummyjson'].forEach((source) => {
    const input = payload(source);
    const key = `product-discovery.commerce.v3.${source}`;
    assert.deepEqual(service.write(source, input), { status: 'success' });
    assert.deepEqual(JSON.parse(values.get(key)), input);
    const result = service.read(source);
    assert.deepEqual(result, { status: 'success', data: input });
    assert.notEqual(result.data, input);
    assert.notEqual(result.data.cart, input.cart);
    assert(Object.isFrozen(result));
    assert(Object.isFrozen(result.data));
    assert(Object.isFrozen(result.data.cart));
    assert(Object.isFrozen(result.data.cart[0]));
    assert(Object.isFrozen(result.data.wishlistIds));
    assert.equal(storage.getItem.mock.calls.at(-1).arguments[0], key);
    assert.equal(storage.setItem.mock.calls.at(-1).arguments[0], key);
  });
  assert.equal(values.size, 2);
});

test('missing data is empty and never falls back to another source or writes', (context) => {
  const { service, values, storage } = setup(context);
  values.set('product-discovery.commerce.v1.dummyjson', JSON.stringify({
    version: 1, source: 'dummyjson', cart: [], wishlistIds: [],
  }));
  assert.deepEqual(service.read('local'), { status: 'empty', data: null });
  assert.equal(storage.getItem.mock.callCount(), 3);
  assert.equal(storage.setItem.mock.callCount(), 0);
});

test('a stored empty payload succeeds and is distinct from a missing key', (context) => {
  const { service } = setup(context);
  const input = { ...payload(), cart: [], wishlistIds: [] };
  assert.equal(service.write('local', input).status, 'success');
  assert.deepEqual(service.read('local'), { status: 'success', data: input });
});

test('every read reflects storage rather than an independent in-memory commerce cache', (context) => {
  const { service, values } = setup(context);
  const key = 'product-discovery.commerce.v3.local';
  assert.equal(service.read('local').status, 'empty');
  values.set(key, JSON.stringify(payload()));
  assert.equal(service.read('local').data.cart[0].quantity, 2);
  values.delete(key);
  assert.equal(service.read('local').status, 'empty');
});

test('malformed JSON returns invalid-data and is never rewritten', (context) => {
  const { service, values, storage } = setup(context);
  const key = 'product-discovery.commerce.v3.local';
  ['', '{', 'undefined', '{"cart":'].forEach((raw) => {
    values.set(key, raw);
    assert.deepEqual(service.read('local'), { status: 'invalid-data', data: null });
    assert.equal(values.get(key), raw);
  });
  assert.equal(storage.setItem.mock.callCount(), 0);
});

const invalidPayloads = [
  null, [], true, 'commerce', {},
  { ...payload(), version: 2 }, { ...payload(), version: '3' },
  { ...payload(), source: 'dummyjson' }, { ...payload(), source: 'other' },
  { ...payload(), cart: null }, { ...payload(), cart: {} },
  { ...payload(), wishlistIds: null }, { ...payload(), wishlistIds: {} },
  { ...payload(), price: 99 }, { ...payload(), products: [] },
  { ...payload(), uiState: {} }, { ...payload(), extra: true },
  ...[null, 1, [], {}, { productId: 'P001' },
    { productId: 'P001', quantity: 1, price: 99 }].map((entry) => ({ ...payload(), cart: [entry] })),
  ...['', ' ', ' P001', 'P001 ', 101, null].map((productId) => ({
    ...payload(), cart: [{ productId, quantity: 1 }],
  })),
  ...[0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '2', null].map((quantity) => ({
    ...payload(), cart: [{ productId: 'P001', quantity }],
  })),
  { ...payload(), cart: [{ productId: 'P001', quantity: 1 }, { productId: 'P001', quantity: 2 }] },
  ...['', ' ', ' 101', '101 ', 101, null].map((id) => ({ ...payload(), wishlistIds: [id] })),
  { ...payload(), wishlistIds: ['101', '101'] },
];

invalidPayloads.forEach((input, index) => {
  test(`invalid payload case ${index + 1} rejects reads and writes without changing storage`, (context) => {
    const {
      service, storage, values, getStorage,
    } = setup(context);
    const key = 'product-discovery.commerce.v3.local';
    const raw = JSON.stringify(input);
    values.set(key, raw);
    assert.deepEqual(service.read('local'), { status: 'invalid-data', data: null });
    const acquisitions = getStorage.mock.callCount();
    assert.deepEqual(service.write('local', input), { status: 'invalid-data' });
    assert.equal(getStorage.mock.callCount(), acquisitions);
    assert.equal(storage.setItem.mock.callCount(), 0);
    assert.equal(values.get(key), raw);
  });
});

test('source mismatch is rejected for each requested source', (context) => {
  const { service, values } = setup(context);
  ['local', 'dummyjson'].forEach((source) => {
    const other = source === 'local' ? 'dummyjson' : 'local';
    values.set(`product-discovery.commerce.v3.${source}`, JSON.stringify(payload(other)));
    assert.equal(service.read(source).status, 'invalid-data');
    assert.equal(service.write(source, payload(other)).status, 'invalid-data');
  });
});

test('invalid source identifiers never acquire storage', (context) => {
  const { service, getStorage } = setup(context);
  ['', 'LOCAL', ' local ', 'other', '__proto__', null, undefined].forEach((source) => {
    assert.equal(service.read(source).status, 'invalid-data');
    assert.equal(service.write(source, payload()).status, 'invalid-data');
  });
  assert.equal(getStorage.mock.callCount(), 0);
});

test('storage acquisition failure or absence is nonfatal for reads and writes', () => {
  [() => { throw Error('Denied'); }, () => null, () => undefined].forEach((getStorage) => {
    const service = createCommercePersistenceService({ getStorage });
    assert.deepEqual(service.read('local'), { status: 'storage-unavailable', data: null });
    assert.deepEqual(service.write('local', payload()), { status: 'storage-unavailable' });
  });
});

test('getItem failures return storage-error without attempting a write', (context) => {
  const { service, storage } = setup(context);
  storage.getItem.mock.mockImplementation(() => { throw Error('Read denied'); });
  assert.deepEqual(service.read('local'), { status: 'storage-error', data: null });
  assert.equal(storage.setItem.mock.callCount(), 0);
});

test('failed writes never mutate supplied commerce or keep a replacement cache', (context) => {
  const { service, storage, values } = setup(context);
  const input = payload();
  const original = structuredClone(input);
  const key = 'product-discovery.commerce.v3.local';
  const old = JSON.stringify({ ...input, cart: [] });
  values.set(key, old);
  storage.setItem.mock.mockImplementation(() => { throw Error('Quota exceeded'); });
  assert.deepEqual(service.write('local', input), { status: 'storage-error' });
  assert.deepEqual(input, original);
  assert.equal(Object.isFrozen(input), false);
  assert.equal(values.get(key), old);
  assert.deepEqual(service.read('local').data.cart, []);
});

test('successful writes preserve IDs, quantities and caller mutability without catalogue checks', (context) => {
  const { service } = setup(context);
  const input = {
    ...payload(),
    cart: [
      { productId: 'unknown', quantity: Number.MAX_SAFE_INTEGER, referenceUnitPriceMinor: 123 },
      { productId: '00101', quantity: 1, referenceUnitPriceMinor: null },
    ],
    wishlistIds: ['unknown', '101', '00101', '__proto__'],
  };
  const original = structuredClone(input);
  assert.equal(service.write('local', input).status, 'success');
  assert.deepEqual(input, original);
  input.cart[0].quantity = 3;
  input.wishlistIds.push('later');
  assert.deepEqual(service.read('local').data, original);
});

test('sparse arrays, array extensions, symbol fields and throwing getters are invalid', (context) => {
  const { service, getStorage } = setup(context);
  const symbolPayload = { ...payload(), [Symbol('extra')]: true };
  const arrayPayload = payload();
  arrayPayload.cart.extra = true;
  const getterPayload = payload();
  Object.defineProperty(getterPayload, 'cart', {
    enumerable: true, get() { throw Error('Sensitive getter'); },
  });
  [symbolPayload, arrayPayload, getterPayload, { ...payload(), cart: Array(1) },
    { ...payload(), wishlistIds: Array(1) }, { ...payload(), cart: [{ productId: 'P001', quantity: 1n }] }]
    .forEach((input) => {
      assert.equal(service.write('local', input).status, 'invalid-data');
    });
  assert.equal(getStorage.mock.callCount(), 0);
});

test('serialization failures are explicit and do not acquire storage', (context) => {
  const { service, getStorage } = setup(context);
  context.mock.method(JSON, 'stringify', () => { throw Error('Serialization failed'); });
  assert.equal(service.write('local', payload()).status, 'invalid-data');
  assert.equal(getStorage.mock.callCount(), 0);
});

test('v1 migrates only when newer versions are absent and reads never modify legacy keys', (context) => {
  const { service, values, storage } = setup(context);
  const legacy = {
    version: 1, source: 'local', cart: [{ productId: 'P001', quantity: 2 }], wishlistIds: ['101'],
  };
  values.set('product-discovery.commerce.v1.local', JSON.stringify(legacy));
  assert.deepEqual(service.read('local'), { status: 'success', data: payload(), migrated: true });
  assert.equal(storage.setItem.mock.callCount(), 0);
  values.set('product-discovery.commerce.v3.local', '{');
  assert.equal(service.read('local').status, 'invalid-data');
  service.write('local', { ...payload(), cart: [] });
  assert.deepEqual(service.read('local').data.cart, []);
  assert.equal(values.get('product-discovery.commerce.v1.local'), JSON.stringify(legacy));
});

test('v2 migrates cart and saved IDs losslessly while v3 validates variant identity strictly', (context) => {
  const { service, values, storage } = setup(context);
  const legacy = {
    version: 2,
    source: 'local',
    cart: [{ productId: 'P001', quantity: 2, referenceUnitPriceMinor: 12345 }],
    wishlistIds: ['P002'],
    savedForLaterIds: ['P003'],
  };
  values.set('product-discovery.commerce.v2.local', JSON.stringify(legacy));
  assert.deepEqual(service.read('local'), {
    status: 'success',
    data: {
      version: 3,
      source: 'local',
      cart: [{ ...legacy.cart[0] }],
      wishlistIds: ['P002'],
      savedForLater: [{ productId: 'P003' }],
    },
    migrated: true,
  });
  assert.equal(storage.setItem.mock.callCount(), 0);
  const upgraded = {
    ...payload(),
    cart: [
      {
        productId: 'P001', variantId: 'P001-RAM8', quantity: 1, referenceUnitPriceMinor: 12345,
      },
      {
        productId: 'P001', variantId: 'P001-RAM16', quantity: 2, referenceUnitPriceMinor: 12345,
      },
    ],
    savedForLater: [{ productId: 'P002', variantId: 'P002-RAM16' }],
  };
  assert.equal(service.write('local', upgraded).status, 'success');
  assert.equal(service.read('local').data.cart.length, 2);
  assert.equal(service.write('local', {
    ...upgraded,
    cart: [...upgraded.cart, { ...upgraded.cart[0] }],
  }).status, 'invalid-data');
  assert.equal(service.write('local', {
    ...upgraded,
    savedForLater: [{ productId: 'P001', variantId: 'P001-RAM8' }],
  }).status, 'invalid-data');
  assert.equal(service.write('local', {
    ...payload(), savedForLater: [{ productId: 'P001', variantId: '' }],
  }).status, 'invalid-data');
});

test('v3 validates Saved membership and integer reference prices strictly', (context) => {
  const { service } = setup(context);
  assert.equal(service.write('local', {
    ...payload(), savedForLater: [{ productId: 'saved' }],
  }).status, 'success');
  [
    { ...payload(), savedForLater: [{ productId: 'P001' }] },
    { ...payload(), savedForLater: [{ productId: 'saved' }, { productId: 'saved' }] },
    ...[-1, 1.5, '2', Number.MAX_SAFE_INTEGER + 1].map((referenceUnitPriceMinor) => ({
      ...payload(), cart: [{ productId: 'P001', quantity: 1, referenceUnitPriceMinor }],
    })),
  ].forEach((value) => assert.equal(service.write('local', value).status, 'invalid-data'));
});
