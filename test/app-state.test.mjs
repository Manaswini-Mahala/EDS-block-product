import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { SourceTextModule } from 'node:vm';

const stateUrl = new URL('../scripts/state/app-state.js', import.meta.url);
const serviceUrl = new URL('../scripts/services/product-service.js', import.meta.url);
const [stateSource, serviceSource] = await Promise.all([
  readFile(stateUrl, 'utf8'), readFile(serviceUrl, 'utf8'),
]);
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

async function createStore(context, fetchImplementation = async () => ({
  ok: true, json: async () => structuredClone(catalogue),
})) {
  const fetchMock = context.mock.method(globalThis, 'fetch', fetchImplementation);
  const serviceModule = new SourceTextModule(serviceSource, {
    identifier: serviceUrl.href,
    initializeImportMeta(meta) { meta.url = serviceUrl.href; },
  });
  const stateModule = new SourceTextModule(stateSource, { identifier: stateUrl.href });
  await stateModule.link((specifier) => {
    assert.equal(new URL(specifier, stateUrl).href, serviceUrl.href);
    return serviceModule;
  });
  await stateModule.evaluate();
  return { store: stateModule.namespace, service: serviceModule.namespace, fetchMock };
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
  });
  assert.ok(Object.isFrozen(store.getState()));
  assert.ok(Object.isFrozen(store.getState().products));
  assert.ok(Object.isFrozen(store.getState().selectedCategories));
  assert.ok(Object.isFrozen(store.getState().selectedBrands));
  assert.ok(Object.isFrozen(store.getState().comparisonIds));
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('initializes through the real Product Service and reuses its immutable catalogue', async (context) => {
  const { store, service, fetchMock } = await createStore(context);
  const statuses = [];
  store.subscribe((snapshot) => statuses.push(snapshot.status));
  const ready = await store.initialize();
  assert.equal(ready, store.getState());
  assert.equal(ready.products, await service.getAllProducts());
  assert.deepEqual(ready.products, catalogue);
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

test('independent imports of the same URL share one state instance', async () => {
  const first = await import(stateUrl.href);
  const second = await import(new URL('../scripts/state/app-state.js', import.meta.url).href);
  assert.equal(first, second);
  const snapshot = first.setSort('name-asc');
  assert.equal(second.getState(), snapshot);
});
