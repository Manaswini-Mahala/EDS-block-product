/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { SourceTextModule } from 'node:vm';

const selectorUrl = new URL('../scripts/selectors/product-selectors.js', import.meta.url);
const stateUrl = new URL('../scripts/state/app-state.js', import.meta.url);
const serviceUrl = new URL('../scripts/services/product-service.js', import.meta.url);
const readerUrl = new URL('../scripts/config/product-source.js', import.meta.url);
const moduleSources = new Map(await Promise.all(
  [selectorUrl, stateUrl, serviceUrl,
    new URL('../scripts/config/commerce.js', import.meta.url),
    new URL('../scripts/services/commerce-service.js', import.meta.url),
    new URL('../scripts/services/commerce-validation.js', import.meta.url),
    new URL('../scripts/selectors/commerce-selectors.js', import.meta.url),
    new URL('../scripts/state/internal/commerce-commands.js', import.meta.url),
    new URL('../scripts/config/product-sources.js', import.meta.url),
    new URL('../scripts/state/internal/payment-commands.js', import.meta.url),
    new URL('../scripts/state/internal/checkout-details-commands.js', import.meta.url),
    new URL('../scripts/state/internal/checkout-preferences-commands.js', import.meta.url),
    new URL('../scripts/constants/payment-constants.js', import.meta.url),
    new URL('../scripts/constants/product-constants.js', import.meta.url),
    new URL('../scripts/events/event-bus.js', import.meta.url),
    new URL('../scripts/events/application-events.js', import.meta.url),
    new URL('../scripts/config/auth.js', import.meta.url),
    new URL('../scripts/config/orders.js', import.meta.url),
    new URL('../scripts/config/returns.js', import.meta.url),
    new URL('../scripts/state/auth-state.js', import.meta.url),
    new URL('../scripts/config/customer-http.js', import.meta.url),
    new URL('../scripts/services/customer-http-service.js', import.meta.url),
    new URL('../scripts/constants/form-constants.js', import.meta.url),
    new URL('../scripts/services/payment-service.js', import.meta.url),
    new URL('../scripts/services/account-service.js', import.meta.url),
    new URL('../scripts/forms/customer-details-validation.js', import.meta.url),
    new URL('../scripts/config/customer-details.js', import.meta.url),
    new URL('../scripts/config/account.js', import.meta.url),
    new URL('../scripts/config/payment.js', import.meta.url),
    new URL('../scripts/selectors/payment-selectors.js', import.meta.url),
    new URL('../scripts/selectors/product-variant-selectors.js', import.meta.url),
    new URL('../scripts/selectors/order-selectors.js', import.meta.url),
    new URL('../scripts/services/location-service.js', import.meta.url),
    new URL('../scripts/services/checkout-draft-service.js', import.meta.url),
    new URL('../scripts/forms/schema.js', import.meta.url),
    new URL('../scripts/forms/validation.js', import.meta.url),
    new URL('../scripts/config/countries.js', import.meta.url),
    new URL('../scripts/checkout/contact.js', import.meta.url),
    new URL('../scripts/checkout/field-policy.js', import.meta.url),
    new URL('../scripts/checkout/address.js', import.meta.url),
    new URL('../scripts/config/address-geography.js', import.meta.url),
    new URL('../scripts/forms/runtime.js', import.meta.url),
    new URL('../scripts/config/checkout.js', import.meta.url),
    new URL('../scripts/config/coupons.js', import.meta.url),
    new URL('../scripts/services/checkout-persistence-service.js', import.meta.url),
    new URL('../scripts/services/coupon-service.js', import.meta.url),
    new URL('../scripts/selectors/cart-selectors.js', import.meta.url),
    new URL('../scripts/services/product-service-resolver.js', import.meta.url),
    new URL('../scripts/services/local-product-adapter.js', import.meta.url),
    new URL('../scripts/services/dummyjson-product-service.js', import.meta.url),
    new URL('../scripts/services/product-normalizer.js', import.meta.url),
    new URL('../scripts/config/product-discovery.js', import.meta.url),
    new URL('../scripts/config/product-enrichment.js', import.meta.url),
    new URL('../scripts/config/currency.js', import.meta.url),
    new URL('../scripts/utils/custom-metadata.js', import.meta.url),
    new URL('../scripts/services/commerce-persistence-service.js', import.meta.url),
    new URL('../scripts/services/currency-preference-service.js', import.meta.url)]
    .map(async (url) => [url.href, await readFile(url, 'utf8')]),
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

async function createSelectors(context, products = catalogue, source = '') {
  const fetchMock = context.mock.fn(async () => ({
    ok: true,
    json: async () => (source === 'dummyjson' ? {
      products: structuredClone(products), total: products.length, skip: 0, limit: products.length,
    } : structuredClone(products)),
  }));
  const enrichmentUrl = new URL('../data/product-enrichment.json', import.meta.url);
  context.mock.method(globalThis, 'fetch', (...args) => (
    args[0].href === enrichmentUrl.href
      ? Promise.resolve({ ok: true, json: async () => ({ local: {}, dummyjson: {} }) })
      : fetchMock(...args)
  ));
  const sources = new Map(moduleSources);
  sources.set(readerUrl.href, `
    export default function readSource() {
      return { count: ${source ? 1 : 0}, value: ${JSON.stringify(source)} };
    }
  `);
  const modules = new Map([...sources].map(([identifier, moduleSource]) => [
    identifier,
    new SourceTextModule(moduleSource, {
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

['local', 'dummyjson'].forEach((source) => {
  test(`availability combinations and combined filters for ${source}`, async (context) => {
    const ids = Array.from({ length: 5 }, (unused, index) => (
      source === 'local' ? `availability-${index}` : String(index + 1)
    ));
    const unavailable = source === 'local' ? { availability: false } : { stock: 0 };
    const products = ids.map((id, index) => ({
      id: source === 'local' ? id : Number(id),
      [source === 'local' ? 'name' : 'title']: index === 0 || index === 2
        ? 'Portable Laptop' : 'Other Device',
      category: index === 1 ? 'Tablet' : 'Laptop',
      brand: index === 4 ? 'Other' : 'Acme',
      price: (index + 1) * 100,
      ...(index === 1 ? { stock: 5 } : {}),
      ...(index === 2 ? { stock: 0, availability: true } : {}),
      ...(index === 3 ? unavailable : {}),
      ...(index === 4 ? { availability: true } : {}),
    }));
    const { store, selectProducts, fetchMock } = await createSelectors(context, products, source);
    await store.initialize();
    const catalogueSnapshot = store.getState().products;
    store.setComparisonSelected(ids[3], true);
    [
      [[], ids],
      [['in-stock'], [ids[0], ids[1], ids[4]]],
      [['out-of-stock'], [ids[2], ids[3]]],
      [['out-of-stock', 'in-stock'], ids],
    ].forEach(([selection, expected]) => {
      store.applyFilters({ selectedAvailability: selection });
      assert.deepEqual(productIds(selectProducts()), expected);
      assert.equal(store.getState().products, catalogueSnapshot);
      assert.deepEqual([...store.getState().comparisonIds], [ids[3]]);
    });
    assert.equal(catalogueSnapshot[0].stock, undefined);
    assert.equal(catalogueSnapshot[0].availability, undefined);
    assert.equal(catalogueSnapshot[4].stock, undefined);
    store.applyFilters({
      searchQuery: ' PORTABLE laptop ',
      selectedCategories: [' laptop '],
      selectedBrands: ['acme'],
      minPrice: 100,
      maxPrice: 300,
      selectedAvailability: ['in-stock'],
    });
    store.setSort('price-desc');
    assert.deepEqual(productIds(selectProducts()), [ids[0]]);
    store.applyFilters({ selectedAvailability: ['out-of-stock'] });
    assert.deepEqual(productIds(selectProducts()), [ids[2]]);
    store.applyFilters({ selectedAvailability: ['in-stock', 'out-of-stock'] });
    assert.deepEqual(productIds(selectProducts()), [ids[2], ids[0]]);
    store.clearFilters();
    assert.deepEqual(productIds(selectProducts()), [...ids].reverse());
    assert.deepEqual([...store.getState().selectedAvailability], []);
    assert.deepEqual([...store.getState().comparisonIds], [ids[3]]);
    assert.equal(fetchMock.mock.callCount(), 1);
  });
});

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

test('currency changes preserve canonical USD bounds, price ordering and comparison IDs', async (context) => {
  const { selectProducts, store, fetchMock } = await createSelectors(context);
  await store.initialize();
  const original = store.getState().products;
  const prices = original.map((product) => product.price);
  store.applyFilters({ minPrice: 200, maxPrice: 750 });
  store.setSort('price-desc');
  store.setComparisonSelected('P001', true);
  ['USD', 'INR', 'EUR', 'GBP'].forEach((currency) => {
    store.setCurrency(currency);
    assert.deepEqual(productIds(selectProducts()), ['P001', 'P003', 'P002']);
    assert.equal(store.getState().products, original);
    assert.deepEqual(original.map((product) => product.price), prices);
    assert(original.every((product) => product.sourceCurrency === 'USD'));
    assert.deepEqual([...store.getState().comparisonIds], ['P001']);
    assert.equal(store.getState().minPrice, 200);
    assert.equal(store.getState().maxPrice, 750);
  });
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('searches product titles case-insensitively without matching brand or description', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  [
    ['pRo LaP', ['P001']],
    ['skyTECH', []],
    ['TABLET', ['P002']],
    ['touchscreen', []],
  ].forEach(([searchQuery, expected]) => {
    store.applyFilters({ searchQuery });
    assert.deepEqual(productIds(selectProducts()), expected);
  });
});

test('does not match a query found only in the category', async (context) => {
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
  assert.deepEqual(selectProducts(), []);
});

test('does not search product type even when present in an explicit snapshot', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  const snapshot = store.getState();
  assert.deepEqual(selectProducts({
    ...snapshot,
    searchQuery: '  ELECTRONICS  ',
    products: snapshot.products.map((product) => ({ ...product, type: 'Electronics' })),
  }), []);
});

test('requires every whitespace-separated search term to match the title', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  store.applyFilters({ searchQuery: '  LAPTOP  pRo\t  ' });
  assert.deepEqual(productIds(selectProducts()), ['P001']);
  store.applyFilters({ searchQuery: 'laptop techpro' });
  assert.deepEqual(selectProducts(), []);
  store.applyFilters({ searchQuery: 'laptop touchscreen' });
  assert.deepEqual(selectProducts(), []);
});

test('uses literal substring search rather than interpreting regular expressions', async (context) => {
  const { selectProducts, store } = await createSelectors(context);
  await store.initialize();
  store.applyFilters({ searchQuery: 'pro lap' });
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
    searchQuery: 'laptop',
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
  Object.setPrototypeOf(before.commerce.wishlistMetadata, null);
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

test('API selectors use normalized identity and the full catalogue without extra requests', async (context) => {
  const records = [
    {
      id: 1, title: 'First', category: 'Computers', price: 20, stock: 0, sku: 'API-1',
    },
    {
      id: 2, title: 'Second', category: 'Accessories', price: 0, rating: 0,
    },
    {
      id: 3, title: 'Minimal', brand: null, price: null,
    },
  ];
  const { store, selectProducts, fetchMock } = await createSelectors(context, records, 'dummyjson');
  await store.initialize();
  const { products } = store.getState();
  assert.deepEqual(productIds(selectProducts()), ['2', '1', '3']);
  selectProducts().forEach((product) => {
    assert.equal(product, products.find((record) => record.id === product.id));
    assert.equal(product.sourceCurrency, 'USD');
  });
  assert.equal('price' in products[2], false);
  store.applyFilters({ searchQuery: '  fIrSt  ' });
  assert.deepEqual(productIds(selectProducts()), ['1']);
  store.applyFilters({ searchQuery: 'Computers' });
  assert.deepEqual(selectProducts(), []);
  store.clearFilters();
  store.setComparisonSelected('1', true);
  store.applyFilters({ selectedCategories: ['Accessories'], minPrice: 0, maxPrice: 0 });
  assert.deepEqual(productIds(selectProducts()), ['2']);
  assert.deepEqual(store.getState().comparisonIds, ['1']);
  store.clearFilters();
  store.setSort('name-desc');
  assert.deepEqual(productIds(selectProducts()), ['2', '3', '1']);
  assert.equal(store.getState().products, products);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(fetchMock.mock.calls[0].arguments[0].hostname, 'dummyjson.com');
});
