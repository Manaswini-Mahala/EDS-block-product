/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { SourceTextModule } from 'node:vm';

const stateUrl = new URL('../scripts/state/app-state.js', import.meta.url);
const serviceUrl = new URL('../scripts/services/product-service.js', import.meta.url);
const readerUrl = new URL('../scripts/config/product-source.js', import.meta.url);
const resolverUrl = new URL('../scripts/services/product-service-resolver.js', import.meta.url);
const implementationUrl = new URL(`${resolverUrl.href}?implementation`);
const preferenceUrl = new URL('../scripts/services/currency-preference-service.js', import.meta.url);
const preferenceImplementationUrl = new URL(`${preferenceUrl.href}?implementation`);
const dependencyUrls = [stateUrl, serviceUrl, resolverUrl,
  new URL('../scripts/services/local-product-adapter.js', import.meta.url),
  new URL('../scripts/services/dummyjson-product-service.js', import.meta.url),
  new URL('../scripts/services/product-normalizer.js', import.meta.url),
  new URL('../scripts/config/product-discovery.js', import.meta.url),
  new URL('../scripts/config/currency.js', import.meta.url),
  new URL('../scripts/utils/custom-metadata.js', import.meta.url), preferenceUrl];
const moduleSources = new Map(await Promise.all(dependencyUrls.map(async (url) => [
  url.href, await readFile(url, 'utf8'),
])));
const catalogue = [
  {
    id: 'P001', name: 'First', brand: 'Brand A', category: 'Laptop', price: 300, specifications: { ram: '16GB' },
  },
  {
    id: 'P002', name: 'Second', brand: 'Brand B', category: 'Tablet', price: 200,
  },
  { id: 'P003', name: 'Third', price: 100 },
  { id: 'P004', name: 'Fourth', price: 400 },
];

const apiCatalogue = catalogue.map((product, index) => ({
  id: index + 1,
  title: product.name,
  brand: product.brand,
  category: product.category,
  price: product.price,
  stock: index,
  sku: `SKU-${index + 1}`,
}));

function apiResponse(products = apiCatalogue, overrides = {}) {
  return {
    ok: true,
    json: async () => ({
      products, total: products.length, skip: 0, limit: products.length, ...overrides,
    }),
  };
}

async function createStore(context, fetchImplementation = async (url) => (
  url.hostname === 'dummyjson.com' ? apiResponse()
    : { ok: true, json: async () => structuredClone(catalogue) }
), metadata = { count: 0, value: '' }, preference = {}) {
  const fetchMock = context.mock.method(globalThis, 'fetch', fetchImplementation);
  const sources = new Map(moduleSources);
  sources.set(preferenceImplementationUrl.href, sources.get(preferenceUrl.href));
  sources.set(preferenceUrl.href, `
    import createPreference from './currency-preference-service.js?implementation';
    export const values = new Map(${JSON.stringify(preference.saved
    ? [['product-discovery.currency', preference.saved]] : [])});
    export const calls = { access: 0, getItem: 0, setItem: 0, removeItem: 0, metadata: 0 };
    export let failure = ${JSON.stringify(preference.failure || '')};
    export let metadata = ${JSON.stringify(preference.metadata || { count: 0, value: '' })};
    export function setFailure(value) { failure = value; }
    export function setDefault(value) { metadata = value; }
    function check(operation) {
      calls[operation] += 1;
      if (failure === operation) throw new Error('Storage unavailable');
    }
    export default function createService() {
      return createPreference({
        readDefault() { calls.metadata += 1; return metadata; },
        getStorage() {
          check('access');
          return {
            getItem(key) { check('getItem'); return values.get(key) ?? null; },
            setItem(key, value) { check('setItem'); values.set(key, value); },
            removeItem(key) { check('removeItem'); values.delete(key); },
          };
        },
      });
    }
  `);
  sources.set(implementationUrl.href, sources.get(resolverUrl.href));
  sources.set(resolverUrl.href, `
    import createResolver from './product-service-resolver.js?implementation';
    export let constructions = 0;
    export let instance;
    export default function createServiceResolver(readSource) {
      constructions += 1;
      instance = createResolver(readSource);
      return instance;
    }
  `);
  sources.set(readerUrl.href, `
    export let reads = 0;
    export let metadata = ${JSON.stringify(metadata)};
    let failed = false;
    let failure;
    export function setMetadata(value) { metadata = value; }
    export function failWith(value) { failed = true; failure = value; }
    export default function readSource() {
      reads += 1;
      if (failed) throw failure;
      return metadata;
    }
  `);
  const modules = new Map([...sources].map(([identifier, source]) => [identifier,
    new SourceTextModule(source, {
      identifier,
      initializeImportMeta(meta) { meta.url = identifier; },
    }),
  ]));
  const link = (specifier, referencingModule) => {
    const dependency = modules.get(new URL(specifier, referencingModule.identifier).href);
    assert.ok(dependency, `Unexpected module dependency: ${specifier}`);
    return dependency;
  };
  const stateModule = modules.get(stateUrl.href);
  await stateModule.link(link);
  await stateModule.evaluate();
  return {
    store: stateModule.namespace,
    service: modules.get(serviceUrl.href).namespace,
    resolver: modules.get(resolverUrl.href).namespace,
    reader: modules.get(readerUrl.href).namespace,
    preference: modules.get(preferenceUrl.href).namespace,
    fetchMock,
    async importTwice() {
      const importer = new SourceTextModule(`
        import * as first from '${stateUrl.href}';
        import * as second from '${stateUrl.href}';
        export { first, second };
      `);
      await importer.link(link);
      await importer.evaluate();
      return importer.namespace;
    },
  };
}

test('starts with an immutable idle snapshot and the agreed defaults without fetching', async (context) => {
  const { store, fetchMock } = await createStore(context);
  assert.deepEqual(store.getState(), {
    products: [],
    status: 'idle',
    error: null,
    searchQuery: '',
    selectedCategories: [],
    selectedBrands: [],
    minPrice: null,
    maxPrice: null,
    sort: 'price-asc',
    comparisonIds: [],
    comparisonLimit: 3,
    selectedCurrency: 'USD',
    currencySource: 'fallback',
  });
  assert.ok(Object.isFrozen(store.getState()));
  assert.ok(Object.isFrozen(store.getState().products));
  assert.ok(Object.isFrozen(store.getState().selectedCategories));
  assert.ok(Object.isFrozen(store.getState().selectedBrands));
  assert.ok(Object.isFrozen(store.getState().comparisonIds));
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('explicit USD is distinct from fallback and clearing restores default provenance', async (context) => {
  const { store } = await createStore(context);
  assert.equal(store.getState().currencySource, 'fallback');
  const visitor = store.setCurrency('USD');
  assert.equal(visitor.currencySource, 'visitor');
  assert.equal(store.setCurrency('USD'), visitor);
  assert.equal(store.clearCurrencyPreference().currencySource, 'fallback');
});

test('currency preference is resolved in loading, without import-time browser reads', async (context) => {
  const { store, preference, fetchMock } = await createStore(context, undefined, undefined, {
    saved: 'INR', metadata: { count: 1, value: 'EUR' },
  });
  assert.deepEqual(preference.calls, {
    access: 0, getItem: 0, setItem: 0, removeItem: 0, metadata: 0,
  });
  const snapshots = [];
  let reentrant;
  store.subscribe((snapshot) => {
    snapshots.push([snapshot.status, snapshot.selectedCurrency]);
    if (snapshot.status === 'loading') reentrant = store.initialize();
  });
  const request = store.initialize();
  assert.equal(request, reentrant);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(store.getState().selectedCurrency, 'INR');
  await request;
  await store.initialize();
  assert.deepEqual(snapshots, [['idle', 'USD'], ['loading', 'INR'], ['ready', 'INR']]);
  assert.equal(preference.calls.getItem, 1);
  assert.equal(preference.calls.metadata, 0);
});

test(
  'currency commands before initialization preserve selection and suppress no-op notifications',
  async (context) => {
    const { store, preference, fetchMock } = await createStore(context, undefined, undefined, {
      saved: 'INR', metadata: { count: 1, value: 'EUR' },
    });
    const listener = context.mock.fn();
    store.subscribe(listener);
    const initial = store.getState();
    assert.throws(() => store.setCurrency('JPY'), { code: 'INVALID_DATA' });
    assert.equal(store.getState(), initial);
    assert.equal(preference.calls.access, 0);
    assert.equal(listener.mock.callCount(), 1);
    const changed = store.setCurrency('GBP');
    assert.equal(changed, store.getState());
    assert.equal(changed.status, 'idle');
    assert.equal(changed.products, initial.products);
    assert.equal(store.setCurrency('GBP'), changed);
    assert.equal(listener.mock.callCount(), 2);
    assert.equal(fetchMock.mock.callCount(), 0);
    assert.equal((await store.initialize()).selectedCurrency, 'GBP');
    assert.equal(preference.calls.getItem, 0);
    assert.equal(preference.calls.metadata, 0);
    const cleared = store.clearCurrencyPreference();
    assert.equal(cleared.selectedCurrency, 'EUR');
    assert.equal(store.clearCurrencyPreference(), cleared);
    assert.equal(preference.values.has('product-discovery.currency'), false);
    assert.equal(fetchMock.mock.callCount(), 1);
  },
);

test(
  'failed writes and clearing remain session-local before and during initialization',
  async (context) => {
    let complete;
    const {
      store, preference, fetchMock,
    } = await createStore(context, () => new Promise((resolve) => {
      complete = resolve;
    }), undefined, { saved: 'INR', metadata: { count: 1, value: 'EUR' }, failure: 'setItem' });
    assert.equal(store.setCurrency('GBP').selectedCurrency, 'GBP');
    const request = store.initialize();
    assert.equal(store.getState().selectedCurrency, 'GBP');
    assert.equal(store.setCurrency('USD').selectedCurrency, 'USD');
    preference.setFailure('removeItem');
    assert.equal(store.clearCurrencyPreference().selectedCurrency, 'EUR');
    assert.equal(preference.values.get('product-discovery.currency'), 'INR');
    complete({ ok: true, json: async () => structuredClone(catalogue) });
    assert.equal((await request).selectedCurrency, 'EUR');
    assert.equal((await store.initialize()).selectedCurrency, 'EUR');
    assert.equal(preference.calls.getItem, 0);
    assert.equal(fetchMock.mock.callCount(), 1);
    assert.equal(store.getState().error, null);
  },
);

test('currency survives product failures, retries, and unrelated mutations', async (context) => {
  let fail = true;
  const { store, preference } = await createStore(context, async () => {
    if (fail) throw Error('Offline');
    return { ok: true, json: async () => structuredClone(catalogue) };
  }, undefined, { metadata: { count: 1, value: 'EUR' }, failure: 'getItem' });
  await assert.rejects(store.initialize());
  const failure = store.getState().error;
  preference.setFailure('access');
  store.setCurrency('INR');
  assert.equal(store.getState().status, 'error');
  assert.equal(store.getState().error, failure);
  fail = false;
  await store.initialize();
  store.applyFilters({ searchQuery: 'First' });
  store.setSort('name-desc');
  store.setComparisonSelected('P001', true);
  const before = store.getState();
  const selected = store.setCurrency('GBP');
  Object.keys(before).filter((name) => name !== 'selectedCurrency').forEach((name) => {
    assert.equal(selected[name], before[name]);
  });
  store.clearFilters();
  store.clearComparison();
  assert.equal(store.getState().selectedCurrency, 'GBP');
  assert.equal(store.getState().error, null);
  assert.equal(preference.calls.getItem, 1);
});

test(
  'clearing before initialization and reentrant currency changes retain the latest selection',
  async (context) => {
    const { store, preference } = await createStore(context, undefined, undefined, {
      saved: 'INR', metadata: { count: 1, value: 'EUR' }, failure: 'removeItem',
    });
    assert.equal(store.clearCurrencyPreference().selectedCurrency, 'EUR');
    const seen = [];
    store.subscribe((snapshot) => {
      seen.push(snapshot.selectedCurrency);
      if (snapshot.status === 'loading' && snapshot.selectedCurrency === 'EUR') {
        store.setCurrency('GBP');
      }
    });
    assert.equal((await store.initialize()).selectedCurrency, 'GBP');
    assert.deepEqual(seen, ['EUR', 'EUR', 'GBP', 'GBP']);
    assert.equal(preference.calls.getItem, 0);
    assert.equal(preference.calls.metadata, 1);
  },
);

test('initializes through the selected service and reuses normalized products', async (context) => {
  const {
    store, service, resolver, reader, fetchMock,
  } = await createStore(context);
  const statuses = [];
  store.subscribe((snapshot) => statuses.push(snapshot.status));
  const ready = await store.initialize();
  assert.equal(ready, store.getState());
  assert.equal(ready.products, await resolver.instance.getService().loadProducts());
  assert.notEqual(ready.products, await service.getAllProducts());
  assert.deepEqual(ready.products, catalogue.map((product) => ({
    ...product, sourceCurrency: 'USD',
  })));
  assert.equal(resolver.constructions, 1);
  assert.equal(reader.reads, 1);
  assert.deepEqual(statuses, ['idle', 'loading', 'ready']);
  assert.equal(ready.error, null);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.ok(Object.isFrozen(ready.products[0].specifications));
});

test('shares concurrent and reentrant initialization and returns the latest state when ready', async (context) => {
  let finishRequest;
  const { store, fetchMock } = await createStore(context, () => new Promise((resolve) => {
    finishRequest = resolve;
  }));
  let reentrantRequest;
  store.subscribe((snapshot) => {
    if (snapshot.status === 'loading') reentrantRequest = store.initialize();
  });
  const first = store.initialize();
  const second = store.initialize();
  assert.equal(first, second);
  assert.equal(first, reentrantRequest);
  assert.equal(fetchMock.mock.callCount(), 1);
  store.applyFilters({ searchQuery: 'First' });
  finishRequest({ ok: true, json: async () => structuredClone(catalogue) });
  assert.equal(await first, await second);
  assert.equal(store.getState().searchQuery, 'First');
  store.setSort('name-asc');
  assert.equal(await store.initialize(), store.getState());
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('publishes an immutable error and allows an explicit initialization retry', async (context) => {
  const { store, service, fetchMock } = await createStore(context, async () => {
    throw new Error('private network detail');
  });
  const statuses = [];
  store.subscribe((snapshot) => statuses.push(snapshot.status));
  await assert.rejects(store.initialize(), service.ProductServiceError);
  const failed = store.getState();
  assert.equal(failed.status, 'error');
  assert.equal(failed.error.code, 'NETWORK_ERROR');
  assert.ok(Object.isFrozen(failed.error));
  assert.throws(() => { failed.error.code = 'changed'; }, TypeError);
  assert.doesNotMatch(failed.error.message, /private/);
  fetchMock.mock.mockImplementation(async () => ({
    ok: true, json: async () => structuredClone(catalogue),
  }));
  const ready = await store.initialize();
  assert.equal(ready.status, 'ready');
  assert.equal(ready.error, null);
  assert.equal(failed.status, 'error');
  assert.deepEqual(statuses, ['idle', 'loading', 'error', 'loading', 'ready']);
  assert.equal(fetchMock.mock.callCount(), 2);
});

test('accepts an empty catalogue as ready and rejects unknown comparison IDs', async (context) => {
  const { store } = await createStore(context, async () => ({ ok: true, json: async () => [] }));
  await store.initialize();
  assert.equal(store.getState().status, 'ready');
  assert.deepEqual(store.getState().products, []);
  assert.throws(() => store.setComparisonSelected('P001', true), RangeError);
});

test('subscribers immediately receive the latest snapshot and can unsubscribe', async (context) => {
  const { store } = await createStore(context);
  await store.initialize();
  store.applyFilters({ searchQuery: 'First' });
  const received = [];
  const unsubscribe = store.subscribe((snapshot) => received.push(snapshot));
  assert.deepEqual(received, [store.getState()]);
  const next = store.setSort('price-desc');
  assert.equal(received[1], next);
  unsubscribe();
  unsubscribe();
  store.setSort('name-asc');
  assert.equal(received.length, 2);
});

test('rejects invalid subscribers and isolates throwing listeners', async (context) => {
  const { store } = await createStore(context);
  [null, undefined, {}, 'listener', 2].forEach((listener) => {
    assert.throws(() => store.subscribe(listener), TypeError);
  });
  store.subscribe(() => { throw new Error('listener failure'); });
  const received = [];
  store.subscribe((snapshot) => received.push(snapshot));
  assert.doesNotThrow(() => store.setSort('price-desc'));
  await store.initialize();
  assert.equal(received.at(-1), store.getState());
  assert.equal(store.getState().status, 'ready');
});

test('keeps duplicate listener registrations independent', async (context) => {
  const { store } = await createStore(context);
  const received = [];
  const listener = (snapshot) => received.push(snapshot);
  const unsubscribe = store.subscribe(listener);
  store.subscribe(listener);
  assert.equal(received.length, 2);
  unsubscribe();
  store.setSort('price-desc');
  assert.equal(received.length, 3);
});

test('does not deliver stale snapshots after a subscriber dispatches an action', async (context) => {
  const { store } = await createStore(context);
  store.subscribe((snapshot) => {
    if (snapshot.sort === 'price-desc') store.setSort('name-asc');
  });
  const received = [];
  store.subscribe((snapshot) => {
    assert.equal(snapshot, store.getState());
    received.push(snapshot.sort);
  });
  store.setSort('price-desc');
  assert.deepEqual(received, ['price-asc', 'name-asc']);
});

test('honors unsubscription during notification', async (context) => {
  const { store } = await createStore(context);
  let unsubscribe;
  store.subscribe((snapshot) => {
    if (snapshot.sort === 'price-desc') unsubscribe();
  });
  const received = [];
  unsubscribe = store.subscribe((snapshot) => received.push(snapshot));
  store.setSort('price-desc');
  assert.equal(received.length, 1);
});

test('applies filters atomically, normalizes lists, and leaves caller input untouched', async (context) => {
  const { store } = await createStore(context);
  const received = [];
  store.subscribe((snapshot) => received.push(snapshot));
  const criteria = {
    searchQuery: '  portable laptop  ',
    selectedCategories: [' Laptop ', 'Laptop', 'Tablet'],
    selectedBrands: [' Brand A ', 'Brand A'],
    minPrice: 0,
    maxPrice: 500,
  };
  const snapshot = store.applyFilters(criteria);
  assert.equal(snapshot.searchQuery, 'portable laptop');
  assert.deepEqual(snapshot.selectedCategories, ['Laptop', 'Tablet']);
  assert.deepEqual(snapshot.selectedBrands, ['Brand A']);
  assert.equal(snapshot.minPrice, 0);
  assert.equal(snapshot.maxPrice, 500);
  assert.equal(received.length, 2);
  assert.equal(criteria.searchQuery, '  portable laptop  ');
  criteria.selectedCategories.push('Monitor');
  assert.deepEqual(snapshot.selectedCategories, ['Laptop', 'Tablet']);
  assert.ok(Object.isFrozen(snapshot.selectedCategories));
  assert.ok(Object.isFrozen(snapshot.selectedBrands));
});

test('merges partial filters and supports null or equal price bounds', async (context) => {
  const { store } = await createStore(context);
  store.applyFilters({ searchQuery: 'First', minPrice: 100, maxPrice: 100 });
  store.applyFilters({ selectedBrands: ['Brand A'], minPrice: null });
  assert.equal(store.getState().searchQuery, 'First');
  assert.equal(store.getState().minPrice, null);
  assert.equal(store.getState().maxPrice, 100);
});

test('rejects malformed or conflicting filters without changing state or notifying', async (context) => {
  const { store } = await createStore(context);
  const received = [];
  store.subscribe((snapshot) => received.push(snapshot));
  const initial = store.getState();
  const invalidCriteria = [
    undefined, null, [], 'filter', 3, { unexpected: true }, { searchQuery: null },
    { selectedCategories: 'Laptop' }, { selectedCategories: [''] },
    { selectedBrands: [3] }, { selectedBrands: null },
    { selectedCategories: Array(1) }, { selectedBrands: Array(1) },
    ...[-1, NaN, Infinity, '10', undefined].map((minPrice) => ({ minPrice })),
    ...[-1, NaN, Infinity, '10', undefined].map((maxPrice) => ({ maxPrice })),
    { minPrice: 200, maxPrice: 100 },
    { searchQuery: 'must not apply', selectedBrands: ['Brand A'], minPrice: -1 },
  ];
  invalidCriteria.forEach((criteria) => {
    assert.throws(() => store.applyFilters(criteria));
    assert.equal(store.getState(), initial);
  });
  assert.equal(received.length, 1);
});

test('rejects symbol-keyed filters without exposing their mutable payload or notifying', async (context) => {
  const { store } = await createStore(context);
  store.applyFilters({ searchQuery: 'Original' });
  const previous = store.getState();
  const received = [];
  store.subscribe((snapshot) => received.push(snapshot));
  const key = Symbol('unsupported');
  const payload = { enabled: true };

  assert.throws(() => store.applyFilters({ searchQuery: 'Changed', [key]: payload }), TypeError);
  payload.enabled = false;
  assert.equal(store.getState(), previous);
  assert.equal(previous.searchQuery, 'Original');
  assert.equal(previous[key], undefined);
  assert.deepEqual(Reflect.ownKeys(store.getState()), Reflect.ownKeys(previous));
  assert.deepEqual(Object.getOwnPropertySymbols(store.getState()), []);
  assert.ok(Object.isFrozen(previous));
  assert.equal(received.length, 1);
});

test('rejects unsupported non-enumerable own keys, including symbols', async (context) => {
  const { store } = await createStore(context);
  const previous = store.getState();
  ['unsupported', Symbol('unsupported')].forEach((key) => {
    const criteria = Object.defineProperty({ searchQuery: 'Changed' }, key, {
      value: { enabled: true },
    });
    assert.throws(() => store.applyFilters(criteria), TypeError);
    assert.equal(store.getState(), previous);
  });
});

test('rejects overridden map injection without changing state or notifying', async (context) => {
  const { store } = await createStore(context);
  const previous = store.getState();
  const received = [];
  store.subscribe((snapshot) => received.push(snapshot));
  ['selectedCategories', 'selectedBrands'].forEach((field) => {
    const payload = { enabled: true };
    const values = ['Valid'];
    const overriddenMap = context.mock.fn(() => [payload]);
    values.map = overriddenMap;

    assert.throws(() => store.applyFilters({ searchQuery: 'Changed', [field]: values }), TypeError);
    assert.equal(overriddenMap.mock.callCount(), 0);
    payload.enabled = false;
    assert.equal(store.getState(), previous);
    assert.deepEqual(previous[field], []);
    assert.ok(Object.isFrozen(previous[field]));
    assert.equal(received.length, 1);
  });
});

test('validates and normalizes one copy of getter-backed filter arrays', async (context) => {
  const { store } = await createStore(context);
  ['selectedCategories', 'selectedBrands'].forEach((field) => {
    const payload = { enabled: true };
    let reads = 0;
    const values = [];
    Object.defineProperty(values, '0', {
      enumerable: true,
      get() {
        reads += 1;
        return reads === 1 ? ' Valid ' : { trim: () => payload };
      },
    });
    const criteria = Object.defineProperty({}, field, {
      enumerable: true,
      get: () => values,
    });

    const snapshot = store.applyFilters(criteria);
    assert.equal(reads, 1);
    assert.deepEqual(snapshot[field], ['Valid']);
    assert.ok(snapshot[field].every((value) => typeof value === 'string'));
    assert.ok(Object.isFrozen(snapshot[field]));
    payload.enabled = false;
    assert.deepEqual(snapshot[field], ['Valid']);
  });
});

test('clearFilters preserves products, sorting, and comparison selection', async (context) => {
  const { store } = await createStore(context);
  await store.initialize();
  store.setSort('price-desc');
  store.setComparisonSelected('P001', true);
  store.applyFilters({
    searchQuery: 'First',
    selectedCategories: ['Laptop'],
    selectedBrands: ['Brand A'],
    minPrice: 10,
    maxPrice: 1000,
  });
  const previous = store.getState();
  const cleared = store.clearFilters();
  assert.equal(cleared.searchQuery, '');
  assert.deepEqual(cleared.selectedCategories, []);
  assert.deepEqual(cleared.selectedBrands, []);
  assert.equal(cleared.minPrice, null);
  assert.equal(cleared.maxPrice, null);
  assert.equal(cleared.products, previous.products);
  assert.equal(cleared.comparisonIds, previous.comparisonIds);
  assert.equal(cleared.sort, 'price-desc');
  assert.equal(previous.searchQuery, 'First');
});

test('updates only validated sort preferences and never sorts the catalogue in place', async (context) => {
  const { store } = await createStore(context);
  await store.initialize();
  const { products } = store.getState();
  ['price-desc', 'name-asc', 'name-desc', 'rating-desc', 'price-asc'].forEach((sort) => {
    assert.equal(store.setSort(sort).sort, sort);
  });
  [undefined, null, '', 'PRICE-ASC', 'unsupported', {}].forEach((sort) => {
    const snapshot = store.getState();
    assert.throws(() => store.setSort(sort), RangeError);
    assert.equal(store.getState(), snapshot);
  });
  assert.equal(store.getState().products, products);
  assert.deepEqual(products.map((product) => product.id), catalogue.map((product) => product.id));
});

test('rejects comparison before initialization and validates action arguments', async (context) => {
  const { store } = await createStore(context);
  assert.throws(() => store.setComparisonSelected('P001', true), /Initialize/);
  [null, 1, '', ' ', ' P001', 'P001 '].forEach((id) => {
    assert.throws(() => store.setComparisonSelected(id, true), TypeError);
  });
  [undefined, null, 1, 'true', {}].forEach((selected) => {
    assert.throws(() => store.setComparisonSelected('P001', selected), TypeError);
  });
  assert.deepEqual(store.getState().comparisonIds, []);
});

test('allows three distinct products, rejects duplicates and a fourth, and releases slots', async (context) => {
  const { store } = await createStore(context);
  await store.initialize();
  ['P001', 'P002', 'P003'].forEach((id) => store.setComparisonSelected(id, true));
  const full = store.getState();
  assert.deepEqual(full.comparisonIds, ['P001', 'P002', 'P003']);
  assert.throws(() => store.setComparisonSelected('P001', true), /already selected/);
  assert.throws(() => store.setComparisonSelected('P004', true), /maximum of 3/);
  assert.equal(store.getState(), full);
  store.setComparisonSelected('P002', false);
  store.setComparisonSelected('P004', true);
  assert.deepEqual(store.getState().comparisonIds, ['P001', 'P003', 'P004']);
  assert.deepEqual(full.comparisonIds, ['P001', 'P002', 'P003']);
  assert.ok(Object.isFrozen(store.getState().comparisonIds));
});

test('rejects unknown case-sensitive product IDs for both selection and removal', async (context) => {
  const { store } = await createStore(context);
  await store.initialize();
  const snapshot = store.getState();
  ['unknown', 'p001'].forEach((id) => {
    assert.throws(() => store.setComparisonSelected(id, true), RangeError);
    assert.throws(() => store.setComparisonSelected(id, false), RangeError);
  });
  assert.equal(store.getState(), snapshot);
});

test('clears comparison independently of filters and sorting', async (context) => {
  const { store } = await createStore(context);
  await store.initialize();
  store.applyFilters({ searchQuery: 'First' });
  store.setSort('name-asc');
  store.setComparisonSelected('P001', true);
  const cleared = store.clearComparison();
  assert.deepEqual(cleared.comparisonIds, []);
  assert.equal(cleared.searchQuery, 'First');
  assert.equal(cleared.sort, 'name-asc');
});

test('does not notify or replace snapshots for unchanged actions', async (context) => {
  const { store } = await createStore(context);
  await store.initialize();
  const received = [];
  store.subscribe((snapshot) => received.push(snapshot));
  const initial = store.getState();
  assert.equal(store.setSort('price-asc'), initial);
  assert.equal(store.applyFilters({}), initial);
  assert.equal(store.clearFilters(), initial);
  assert.equal(store.clearComparison(), initial);
  assert.equal(store.setComparisonSelected('P001', false), initial);
  assert.equal(received.length, 1);
});

test('state snapshots and nested arrays cannot be mutated', async (context) => {
  const { store } = await createStore(context);
  const initial = store.getState();
  assert.throws(() => { initial.sort = 'changed'; }, TypeError);
  assert.throws(() => initial.selectedCategories.push('Laptop'), TypeError);
  await store.initialize();
  store.setComparisonSelected('P001', true);
  const snapshot = store.getState();
  assert.throws(() => snapshot.comparisonIds.push('P002'), TypeError);
  assert.throws(() => { snapshot.products[0].specifications.ram = '32GB'; }, TypeError);
  assert.deepEqual(initial.products, []);
  assert.deepEqual(initial.comparisonIds, []);
});

test('independent imports of the same URL share one state instance', async (context) => {
  const { importTwice } = await createStore(context);
  const { first, second } = await importTwice();
  assert.equal(first, second);
  const snapshot = first.setSort('name-asc');
  assert.equal(second.getState(), snapshot);
});

function runCases(context, values, callback) {
  return values.reduce((previous, value, index) => previous.then(() => context.test(
    `case ${index + 1}`,
    (nestedContext) => callback(nestedContext, value),
  )), Promise.resolve());
}

test('each source shares one lazy resolver, service, and concurrent initial request', async (context) => {
  await runCases(context, [
    { count: 0, value: '' }, { count: 1, value: 'local' }, { count: 1, value: 'dummyjson' },
  ], async (nestedContext, metadata) => {
    let finish;
    const {
      store, reader, resolver, fetchMock,
    } = await createStore(nestedContext, () => new Promise((resolve) => {
      finish = resolve;
    }), metadata);
    assert.equal(resolver.constructions, 1);
    assert.equal(reader.reads, 0);
    assert.equal(fetchMock.mock.callCount(), 0);
    let reentrant;
    store.subscribe((snapshot) => {
      if (snapshot.status === 'loading') reentrant = store.initialize();
    });
    store.applyFilters({ searchQuery: 'First' });
    store.setSort('name-desc');
    const first = store.initialize();
    assert.equal(store.getState().status, 'loading');
    assert.equal(store.initialize(), first);
    assert.equal(reentrant, first);
    assert.equal(fetchMock.mock.callCount(), 1);
    const selected = resolver.instance.getService();
    const [url] = fetchMock.mock.calls[0].arguments;
    if (metadata.value === 'dummyjson') {
      assert.equal(url.href, 'https://dummyjson.com/products?limit=0&skip=0');
      finish(apiResponse());
    } else {
      assert.equal(url.href, new URL('../data/products.json', import.meta.url).href);
      finish({ ok: true, json: async () => structuredClone(catalogue) });
    }
    const ready = await first;
    assert.equal(ready.products, await selected.loadProducts());
    assert.ok(ready.products.every((product) => product.sourceCurrency === 'USD'));
    assert.ok(Object.isFrozen(ready.products));
    assert.ok(Object.isFrozen(ready.products[0]));
    assert.equal(ready.searchQuery, 'First');
    assert.equal(ready.sort, 'name-desc');
    store.setComparisonSelected(ready.products[0].id, true);
    const { comparisonIds } = store.getState();
    store.clearFilters();
    const latest = await store.initialize();
    assert.equal(latest, store.getState());
    assert.equal(latest.products, ready.products);
    assert.equal(latest.comparisonIds, comparisonIds);
    assert.equal(resolver.instance.getService(), selected);
    assert.equal(resolver.constructions, 1);
    assert.equal(reader.reads, 1);
    assert.equal(fetchMock.mock.callCount(), 1);
  });
});

test('invalid metadata enters loading/error and retains selection failures without fetching', async (context) => {
  await runCases(context, [
    { count: 1, value: '' }, { count: 1, value: ' ' },
    { count: 1, value: ' local' }, { count: 1, value: 'local ' },
    { count: 1, value: 'DummyJSON' }, { count: 1, value: 'unknown' },
    { count: 2, value: 'local, local' }, { count: 2, value: 'local, dummyjson' },
  ], async (nestedContext, metadata) => {
    const {
      store, reader, resolver, fetchMock, service,
    } = await createStore(nestedContext, undefined, metadata);
    const statuses = [];
    let reentrant;
    store.subscribe((snapshot) => {
      statuses.push(snapshot.status);
      if (snapshot.status === 'loading') reentrant = store.initialize();
    });
    const first = store.initialize();
    assert.equal(store.getState().status, 'loading');
    assert.equal(first, reentrant);
    assert.equal(store.initialize(), first);
    let failure;
    await assert.rejects(first, (error) => {
      failure = error;
      return error instanceof service.ProductServiceError && error.code === 'INVALID_DATA';
    });
    assert.deepEqual(store.getState().error, {
      code: 'INVALID_DATA', message: failure.message, status: null,
    });
    assert.ok(Object.isFrozen(store.getState().error));
    reader.setMetadata({ count: 1, value: 'dummyjson' });
    await assert.rejects(store.initialize(), (error) => error === failure);
    assert.deepEqual(statuses, ['idle', 'loading', 'error', 'loading', 'error']);
    assert.equal(reader.reads, 1);
    assert.equal(resolver.constructions, 1);
    assert.equal(fetchMock.mock.callCount(), 0);
  });
});

test('unexpected reader exceptions have safe snapshots and retain original rejections', async (context) => {
  await runCases(
    context,
    [new Error('Private reader detail'), null, undefined, 'private'],
    async (nestedContext, failure) => {
      const { store, reader, fetchMock } = await createStore(nestedContext);
      reader.failWith(failure);
      await assert.rejects(store.initialize(), (error) => error === failure);
      const snapshot = store.getState();
      assert.deepEqual(snapshot.error, {
        code: 'INVALID_DATA',
        message: 'Unable to resolve or load the product catalogue.',
        status: null,
      });
      assert.ok(Object.isFrozen(snapshot.error));
      await assert.rejects(store.initialize(), (error) => error === failure);
      assert.equal(reader.reads, 1);
      assert.equal(fetchMock.mock.callCount(), 0);
    },
  );
});

test('synchronous service errors enter the same lifecycle and permit explicit retry', async (context) => {
  const {
    store, resolver, service, fetchMock,
  } = await createStore(context);
  const selected = resolver.instance.getService();
  const failure = new service.ProductServiceError('NETWORK_ERROR', 'Synchronous failure');
  const loading = context.mock.method(selected, 'loadProducts', () => { throw failure; });
  const pending = store.initialize();
  assert.equal(store.getState().status, 'loading');
  await assert.rejects(pending, (error) => error === failure);
  assert.equal(store.getState().error.code, 'NETWORK_ERROR');
  assert.equal(fetchMock.mock.callCount(), 0);
  loading.mock.restore();
  await store.initialize();
  assert.equal(resolver.instance.getService(), selected);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('DummyJSON failures retry the same service without local fallback or state resets', async (context) => {
  await runCases(context, [
    ['NETWORK_ERROR', async () => { throw new Error('Offline'); }],
    ['HTTP_ERROR', async () => ({ ok: false, status: 503 })],
    ['INVALID_JSON', async () => ({ ok: true, json: async () => { throw new Error('JSON'); } })],
    ['INVALID_DATA', async () => apiResponse(apiCatalogue, { total: 5 })],
  ], async (nestedContext, [code, implementation]) => {
    const {
      store, reader, resolver, fetchMock,
    } = await createStore(nestedContext, implementation, { count: 1, value: 'dummyjson' });
    store.applyFilters({ searchQuery: 'First', selectedBrands: ['Brand A'], minPrice: 0 });
    store.setSort('rating-desc');
    await assert.rejects(store.initialize(), { code });
    const selected = resolver.instance.getService();
    assert.equal(store.getState().status, 'error');
    assert.equal(store.getState().error.code, code);
    assert.equal(fetchMock.mock.callCount(), 1);
    reader.setMetadata({ count: 1, value: 'local' });
    fetchMock.mock.mockImplementation(async () => apiResponse());
    await store.initialize();
    assert.equal(resolver.instance.getService(), selected);
    assert.equal(reader.reads, 1);
    assert.equal(store.getState().searchQuery, 'First');
    assert.deepEqual(store.getState().selectedBrands, ['Brand A']);
    assert.equal(store.getState().minPrice, 0);
    assert.equal(store.getState().sort, 'rating-desc');
    assert.equal(store.getState().products[0].id, '1');
    assert.equal(store.getState().products[0].availability, false);
    assert.equal(store.getState().products[0].specifications.SKU, 'SKU-1');
    assert.equal(fetchMock.mock.callCount(), 2);
    assert.ok(fetchMock.mock.calls.every(({ arguments: args }) => (
      args[0].hostname === 'dummyjson.com'
    )));
  });
});

test('normalized local state omits nulls/extensions and preserves media, zero, and false', async (context) => {
  const records = [{
    id: 'local',
    name: 'Local',
    brand: null,
    price: 0,
    rating: 0,
    availability: false,
    image: './photo.png',
    specifications: { RAM: '16GB' },
    metadata: { ignored: true },
  }];
  const { store } = await createStore(context, async () => ({
    ok: true, json: async () => records,
  }));
  const { products } = await store.initialize();
  assert.deepEqual(products, [{
    id: 'local',
    name: 'Local',
    sourceCurrency: 'USD',
    price: 0,
    rating: 0,
    availability: false,
    image: new URL('../data/photo.png', import.meta.url).href,
    specifications: { RAM: '16GB' },
  }]);
  assert.notEqual(products[0], records[0]);
  assert.notEqual(products[0].specifications, records[0].specifications);
  assert.ok(Object.isFrozen(products[0].specifications));
});
