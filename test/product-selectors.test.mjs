import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { SourceTextModule } from 'node:vm';

const selectorUrl = new URL('../scripts/selectors/product-selectors.js', import.meta.url);
const stateUrl = new URL('../scripts/state/app-state.js', import.meta.url);
const serviceUrl = new URL('../scripts/services/product-service.js', import.meta.url);
const moduleSources = new Map(await Promise.all(
  [selectorUrl, stateUrl, serviceUrl].map(async (url) => [url.href, await readFile(url, 'utf8')]),
));
const catalogue = [
  {
    id: 'P001',
    name: 'Pro Laptop',
    brand: 'TechPro',
    category: 'Laptop',
    price: 750,
    rating: 4.5,
    description: 'Lightweight portable developer computer',
    specifications: { ram: '16GB' },
  },
  {
    id: 'P002',
    name: 'Budget Tablet',
    brand: 'ValueTech',
    category: 'Tablet',
    price: 200,
    rating: 4,
    description: 'Portable touchscreen device',
  },
  {
    id: 'P003',
    name: 'Studio Monitor',
    brand: 'TechPro',
    category: 'Monitor',
    price: 300,
    rating: 4.8,
    description: 'High resolution desktop display',
  },
  {
    id: 'P004',
    name: 'Air Laptop',
    brand: 'SkyTech',
    category: 'Laptop',
    price: 1000,
    rating: 4.8,
    description: 'Lightweight travel computer',
  },
  {
    id: 'P005',
    name: 'Free Accessory',
    brand: 'ValueTech',
    category: 'Accessory',
    price: 0,
    rating: 0,
  },
  { id: 'P006', name: 'Minimal' },
];
const priceOrder = ['P005', 'P002', 'P003', 'P001', 'P004', 'P006'];

async function createSelectors(context, products = catalogue) {
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => ({
    ok: true, json: async () => structuredClone(products),
  }));
  const modules = new Map([...moduleSources].map(([identifier, source]) => [
    identifier,
    new SourceTextModule(source, {
      identifier,
      initializeImportMeta(meta) { meta.url = identifier; },
    }),
  ]));
  const selectorModule = modules.get(selectorUrl.href);
  await selectorModule.link((specifier, referencingModule) => {
    const dependency = modules.get(new URL(specifier, referencingModule.identifier).href);
    assert.ok(dependency, `Unexpected module dependency: ${specifier}`);
    return dependency;
  });
  await selectorModule.evaluate();
  assert.equal(selectorModule.namespace.default, selectorModule.namespace.selectProducts);
  return {
    selectProducts: selectorModule.namespace.selectProducts,
    store: modules.get(stateUrl.href).namespace,
    fetchMock,
  };
}

function productIds(products) {
  return products.map((product) => product.id);
}

test('reads the idle store without fetching and returns fresh empty arrays', async (context) => {
  const { selectProducts, store, fetchMock } = await createSelectors(context);
  const initial = store.getState();
  const first = selectProducts();
  const second = selectProducts();
  assert.deepEqual(first, []);
  assert.deepEqual(second, []);
  assert.notEqual(first, second);
  assert.equal(store.getState(), initial);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('uses the shared catalogue and default price-ascending preference', async (context) => {
  const { selectProducts, store, fetchMock } = await createSelectors(context);
  await store.initialize();
  const results = selectProducts();
  assert.deepEqual(productIds(results), priceOrder);
  assert.notEqual(results, store.getState().products);
  results.forEach((product) => {
    assert.equal(product, store.getState().products.find((record) => record.id === product.id));
  });
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('searches name, brand, category, and description case-insensitively', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  [
    ['pRo LaP', ['P001']],
    ['skyTECH', ['P004']],
    ['TABLET', ['P002']],
    ['touchscreen', ['P002']],
  ].forEach(([searchQuery, expected]) => {
    store.applyFilters({ searchQuery });
    assert.deepEqual(productIds(selectProducts()), expected);
  });
});

test('matches a category value absent from all other searchable fields', async (context) => {
  const products = [
    {
      id: 'category-only',
      name: 'Precision Device',
      brand: 'Acme',
      category: 'Peripherals',
      description: 'Wireless desktop equipment',
    },
    { id: 'unrelated', name: 'Other Device', category: 'Displays' },
  ];
  const { selectProducts, store } = await createSelectors(context, products);
  await store.initialize();
  store.applyFilters({ searchQuery: '  PERIPHERALS  ' });
  assert.deepEqual(productIds(selectProducts()), ['category-only']);
});

test('requires every search term while allowing matches across different fields', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  store.applyFilters({ searchQuery: '  LAPTOP  techpro\tdeveloper  ' });
  assert.deepEqual(productIds(selectProducts()), ['P001']);
  store.applyFilters({ searchQuery: 'laptop touchscreen' });
  assert.deepEqual(selectProducts(), []);
});

test('uses literal substring search rather than interpreting regular expressions', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  store.applyFilters({ searchQuery: 'dev comp' });
  assert.deepEqual(productIds(selectProducts()), ['P001']);
  store.applyFilters({ searchQuery: '.*' });
  assert.deepEqual(selectProducts(), []);
});

test('treats empty and whitespace-only queries as unrestricted', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  ['', ' \t\n '].forEach((searchQuery) => {
    store.applyFilters({ searchQuery });
    assert.deepEqual(productIds(selectProducts()), priceOrder);
  });
});

test('matches any selected category using trimmed case-insensitive exact values', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  store.applyFilters({ selectedCategories: [' laptop ', 'TABLET'] });
  assert.deepEqual(productIds(selectProducts()), ['P002', 'P001', 'P004']);
  store.applyFilters({ selectedCategories: ['Lap'] });
  assert.deepEqual(selectProducts(), []);
});

test('matches any selected brand using trimmed case-insensitive exact values', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  store.applyFilters({ selectedBrands: [' valuetech ', 'SKYTECH'] });
  assert.deepEqual(productIds(selectProducts()), ['P005', 'P002', 'P004']);
  store.applyFilters({ selectedBrands: ['Tech'] });
  assert.deepEqual(selectProducts(), []);
});

test('applies an inclusive minimum price and excludes missing prices', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  store.applyFilters({ minPrice: 300 });
  assert.deepEqual(productIds(selectProducts()), ['P003', 'P001', 'P004']);
});

test('applies an inclusive maximum price and keeps zero-priced products', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  store.applyFilters({ maxPrice: 300 });
  assert.deepEqual(productIds(selectProducts()), ['P005', 'P002', 'P003']);
});

test('supports equal price bounds, including zero, without coercing missing prices', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  store.applyFilters({ minPrice: 0, maxPrice: 0 });
  assert.deepEqual(productIds(selectProducts()), ['P005']);
  store.applyFilters({ minPrice: 750, maxPrice: 750 });
  assert.deepEqual(productIds(selectProducts()), ['P001']);
});

test('combines search, categories, brands, and both price bounds with AND', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  store.applyFilters({
    searchQuery: 'portable',
    selectedCategories: ['Laptop', 'Tablet'],
    selectedBrands: ['TechPro'],
    minPrice: 200,
    maxPrice: 800,
  });
  assert.deepEqual(productIds(selectProducts()), ['P001']);
  store.applyFilters({ selectedBrands: ['SkyTech'] });
  assert.deepEqual(selectProducts(), []);
});

test('implements all five sort preferences after filtering', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  const cases = [
    ['price-asc', priceOrder],
    ['price-desc', ['P004', 'P001', 'P003', 'P002', 'P005', 'P006']],
    ['name-asc', ['P004', 'P002', 'P005', 'P006', 'P001', 'P003']],
    ['name-desc', ['P003', 'P001', 'P006', 'P005', 'P002', 'P004']],
    ['rating-desc', ['P003', 'P004', 'P001', 'P002', 'P005', 'P006']],
  ];
  cases.forEach(([sort, expected]) => {
    store.setSort(sort);
    assert.deepEqual(productIds(selectProducts()), expected);
    store.applyFilters({ selectedCategories: ['Laptop'] });
    assert.deepEqual(productIds(selectProducts()), expected.filter((id) => ['P001', 'P004'].includes(id)));
    store.clearFilters();
  });
});

test('retains catalogue order for numeric and case-insensitive name ties', async (context) => {
  const products = [
    {
      id: 'third', name: ' Alpha ', price: 10, rating: 4,
    },
    {
      id: 'first', name: 'ALPHA', price: 10, rating: 4,
    },
    {
      id: 'second', name: 'alpha', price: 10, rating: 4,
    },
  ];
  const { selectProducts, store } = await createSelectors(context, products);
  await store.initialize();
  ['price-asc', 'price-desc', 'name-asc', 'name-desc', 'rating-desc'].forEach((sort) => {
    store.setSort(sort);
    assert.deepEqual(productIds(selectProducts()), ['third', 'first', 'second']);
  });
});

test('safely handles absent and null optional fields and sorts missing numbers last', async (context) => {
  const products = [
    { id: 'missing', name: 'Missing' },
    {
      id: 'null',
      name: 'Null',
      brand: null,
      category: null,
      description: null,
      price: null,
      rating: null,
    },
    {
      id: 'zero', name: 'Zero', price: 0, rating: 0,
    },
    {
      id: 'known', name: 'Known', price: 10, rating: 5,
    },
  ];
  const { selectProducts, store } = await createSelectors(context, products);
  await store.initialize();
  assert.deepEqual(productIds(selectProducts()), ['zero', 'known', 'missing', 'null']);
  ['price-desc', 'rating-desc'].forEach((sort) => {
    store.setSort(sort);
    assert.deepEqual(productIds(selectProducts()), ['known', 'zero', 'missing', 'null']);
  });
  store.applyFilters({ minPrice: 0 });
  assert.deepEqual(productIds(selectProducts()), ['known', 'zero']);
  store.clearFilters();
  store.applyFilters({ searchQuery: 'unknown' });
  assert.deepEqual(selectProducts(), []);
  store.clearFilters();
  store.applyFilters({ selectedBrands: ['Unknown'] });
  assert.deepEqual(selectProducts(), []);
});

test('returns an empty result for a loaded empty catalogue without fetching again', async (context) => {
  const { selectProducts, store, fetchMock } = await createSelectors(context, []);
  await store.initialize();
  store.applyFilters({ searchQuery: 'anything', selectedCategories: ['Laptop'], minPrice: 0 });
  assert.deepEqual(selectProducts(), []);
  assert.equal(store.getState().status, 'ready');
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('never changes the snapshot, catalogue order, product objects, or filter arrays', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  store.applyFilters({ selectedBrands: ['TechPro'] });
  store.setSort('price-desc');
  const snapshot = store.getState();
  const before = structuredClone(snapshot);
  const { products } = snapshot;
  const brands = snapshot.selectedBrands;
  const result = selectProducts(snapshot);
  assert.deepEqual(productIds(result), ['P001', 'P003']);
  assert.equal(result[0], products[0]);
  assert.throws(() => { result[0].specifications.ram = '32GB'; }, TypeError);
  result.reverse();
  result.pop();
  assert.equal(store.getState(), snapshot);
  assert.equal(snapshot.products, products);
  assert.equal(snapshot.selectedBrands, brands);
  assert.deepEqual(snapshot, before);
  assert.deepEqual(productIds(selectProducts()), ['P001', 'P003']);
});

test('supports historical subscription snapshots independently of current state', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  const previous = store.getState();
  store.applyFilters({ selectedCategories: ['Laptop'] });
  assert.deepEqual(productIds(selectProducts(previous)), priceOrder);
  assert.deepEqual(productIds(selectProducts()), ['P001', 'P004']);
});

test('reflects subscribed filter, sorting, and clear actions without loading products again', async (context) => {
  const { selectProducts, store, fetchMock } = await createSelectors(context);
  await store.initialize();
  const results = [];
  const unsubscribe = store.subscribe((snapshot) => {
    results.push(productIds(selectProducts(snapshot)));
  });
  store.applyFilters({ selectedBrands: ['TechPro'] });
  store.setSort('price-desc');
  store.clearFilters();
  unsubscribe();
  assert.deepEqual(results, [
    priceOrder,
    ['P003', 'P001'],
    ['P001', 'P003'],
    ['P004', 'P001', 'P003', 'P002', 'P005', 'P006'],
  ]);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('does not alter comparison selections or use them as a listing filter', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  store.setComparisonSelected('P001', true);
  const snapshot = store.getState();
  assert.deepEqual(productIds(selectProducts()), priceOrder);
  assert.equal(store.getState(), snapshot);
  assert.deepEqual(snapshot.comparisonIds, ['P001']);
});

test('does not initiate requests while catalogue initialization is pending', async (context) => {
  const { selectProducts, store, fetchMock } = await createSelectors(context);
  let finishRequest;
  fetchMock.mock.mockImplementation(() => new Promise((resolve) => { finishRequest = resolve; }));
  const pending = store.initialize();
  assert.equal(store.getState().status, 'loading');
  assert.deepEqual(selectProducts(), []);
  assert.equal(fetchMock.mock.callCount(), 1);
  finishRequest({ ok: true, json: async () => structuredClone(catalogue) });
  await pending;
  assert.deepEqual(productIds(selectProducts()), priceOrder);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('leaves initialization failures and retries under store control', async (context) => {
  const { selectProducts, store, fetchMock } = await createSelectors(context);
  fetchMock.mock.mockImplementation(async () => { throw new Error('Unavailable'); });
  await assert.rejects(store.initialize(), { code: 'NETWORK_ERROR' });
  const failed = store.getState();
  assert.deepEqual(selectProducts(), []);
  assert.equal(store.getState(), failed);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('rejects unsupported sorts in an explicit snapshot without changing the store', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  const snapshot = store.getState();
  ['unsupported', 'constructor', '__proto__', null].forEach((sort) => {
    assert.throws(() => selectProducts({ ...snapshot, sort }), RangeError);
  });
  assert.equal(store.getState(), snapshot);
});
