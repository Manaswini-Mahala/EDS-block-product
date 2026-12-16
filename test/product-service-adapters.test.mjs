/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { SourceTextModule } from 'node:vm';
import babelParser from '@babel/eslint-parser';

const localUrl = new URL('../scripts/services/local-product-adapter.js', import.meta.url);
const apiUrl = new URL('../scripts/services/dummyjson-product-service.js', import.meta.url);
const loaderUrl = new URL('../scripts/services/product-service.js', import.meta.url);
const normalizerUrl = new URL('../scripts/services/product-normalizer.js', import.meta.url);
const variantsUrl = new URL('../scripts/selectors/product-variant-selectors.js', import.meta.url);
const configUrl = new URL('../scripts/config/product-discovery.js', import.meta.url);
const enrichmentUrl = new URL('../scripts/config/product-enrichment.js', import.meta.url);
const catalogueUrl = new URL('../data/products.json', import.meta.url);
const enrichmentDataUrl = new URL('../data/product-enrichment.json', import.meta.url);
const enrichmentText = await readFile(enrichmentDataUrl, 'utf8');
const enrichmentRecords = JSON.parse(enrichmentText);
const enrichmentFixture = {
  local: {},
  dummyjson: {
    1: {
      subtitle: 'Fixture subtitle',
      badge: 'Fixture badge',
      highlights: ['Fixture highlight'],
      pdpContentProvenance: { kind: 'demonstration', source: 'Native test fixture' },
    },
  },
};
const moduleSources = new Map(await Promise.all(
  [localUrl, apiUrl, loaderUrl, normalizerUrl, variantsUrl, configUrl, enrichmentUrl]
    .map(async (url) => [url.href, await readFile(url, 'utf8')]),
));
const localRecords = [
  {
    id: 'P001', name: 'Local', price: 0, availability: false, image: './a.png', specifications: { RAM: '16GB' },
  },
  {
    id: 'P002', name: 'Minimal', brand: null, price: null,
  },
];
const apiRecords = Array.from({ length: 45 }, (unused, index) => ({
  id: index + 1,
  title: `Product ${index + 1}`,
  price: index,
  stock: index,
  thumbnail: '/a.png',
  sku: `SKU-${index + 1}`,
}));

function responseFor(products = apiRecords, metadata = {}) {
  return {
    ok: true,
    json: async () => ({
      products: structuredClone(products),
      total: products.length,
      skip: 0,
      limit: products.length,
      ...metadata,
    }),
  };
}

function runCases(context, values, callback) {
  return values.reduce((previous, value, index) => previous.then(() => context.test(
    `case ${index + 1}`,
    (nestedContext) => callback(nestedContext, value),
  )), Promise.resolve());
}

async function createAdapters(context, implementation = async (url) => (
  url.href === catalogueUrl.href
    ? { ok: true, json: async () => structuredClone(localRecords) }
    : responseFor()
), configuration = enrichmentFixture) {
  const fetchMock = context.mock.fn(implementation);
  const enrichmentFetchMock = context.mock.fn(async () => ({
    ok: true, json: async () => structuredClone(configuration),
  }));
  context.mock.method(globalThis, 'fetch', (...args) => (
    args[0].href === enrichmentDataUrl.href ? enrichmentFetchMock(...args) : fetchMock(...args)
  ));
  const modules = new Map([...moduleSources].map(([identifier, source]) => [
    identifier,
    new SourceTextModule(source, {
      identifier,
      initializeImportMeta(meta) { meta.url = identifier; },
    }),
  ]));
  const link = async (specifier, referencingModule) => {
    const dependency = modules.get(new URL(specifier, referencingModule.identifier).href);
    assert.ok(dependency, `Unexpected module dependency: ${specifier}`);
    return dependency;
  };
  const localModule = modules.get(localUrl.href);
  await localModule.link(link);
  await localModule.evaluate();
  const apiModule = modules.get(apiUrl.href);
  await apiModule.link(link);
  await apiModule.evaluate();
  return {
    createLocal: localModule.namespace.default,
    createAPI: apiModule.namespace.default,
    loader: modules.get(loaderUrl.href).namespace,
    normalizer: modules.get(normalizerUrl.href).namespace,
    enrichment: configuration,
    loadEnrichment: modules.get(enrichmentUrl.href).namespace.default,
    invalidateEnrichment: modules.get(enrichmentUrl.href).namespace.invalidateProductEnrichment,
    enrichmentFetchMock,
    fetchMock,
  };
}

function validateAuthoredJson(text) {
  JSON.parse(text);
  const { ast } = babelParser.parseForESLint(`(${text})`, {
    requireConfigFile: false,
    babelOptions: { babelrc: false, configFile: false },
  });
  function visit(node) {
    if (node.type === 'ObjectExpression') {
      const keys = new Set();
      node.properties.forEach((property) => {
        const key = property.key.value;
        assert(!keys.has(key), `Duplicate authored JSON key: ${key}`);
        keys.add(key);
        visit(property.value);
      });
    } else if (node.type === 'ArrayExpression') {
      node.elements.forEach(visit);
    }
  }
  visit(ast.body[0].expression);
}

test('authored enrichment JSON has unique decoded keys and only the approved demonstration content', () => {
  validateAuthoredJson(enrichmentText);
  assert.deepEqual(Object.keys(enrichmentRecords), ['local', 'dummyjson']);
  assert.deepEqual(enrichmentRecords.local, {});
  assert.deepEqual(Object.keys(enrichmentRecords.dummyjson), ['1', '78', '79', '80', '81', '82']);
  assert.deepEqual(enrichmentRecords.dummyjson['1'], {
    pdpContentProvenance: { kind: 'demonstration', source: 'Storefront example configuration' },
  });
  [
    ['78', { processor: 'M1 Pro', display: 'Retina display' },
      ['M1 Pro', '8 GB', '512 GB SSD', 'Retina display'],
      ['Powerful and sleek design', 'Space Grey finish']],
    ['79', { display: 'Dual screens' }, ['Intel Core i7', '8 GB', '1 TB SSD', 'Dual screens'],
      ['Productivity for creative professionals', 'Versatile creative workflows']],
    ['80', { display: 'High-resolution touchscreen' },
      ['Intel Core i7', '8 GB', '512 GB SSD', 'Touchscreen'],
      ['Slim and stylish design', 'For users on the go']],
    ['81', { 'form factor': '2-in-1 convertible', hinge: 'Flexible hinge' },
      ['Intel Core i7', '8 GB', '512 GB SSD', '13.9-inch FHD'],
      ['Laptop and tablet modes', 'Versatile and portable design']],
    ['82', { display: 'InfinityEdge' }, ['Intel Core i7', '8 GB', '512 GB SSD', 'InfinityEdge'],
      ['Compact design', 'Performance for varied tasks']],
  ].forEach(([id, specifications, values, highlights]) => {
    const entry = enrichmentRecords.dummyjson[id];
    assert.deepEqual(entry.specifications, specifications);
    assert.deepEqual(entry.specificationHighlightKeys, Object.keys(specifications));
    assert.deepEqual(entry.specificationHighlights, [
      ['processor', 'cpu', 'Processor'], ['ram', 'memory', 'RAM'],
      ['storage', 'hard-drive', 'Storage'], ['display', 'monitor', 'Display'],
    ].map(([key, icon, label], index) => ({
      key, icon, label, value: values[index],
    })));
    assert.deepEqual(entry.highlights, highlights);
    assert.equal(entry.pdpContentProvenance.kind, 'demonstration');
    assert.equal(entry.variantGroups[0].defaultVariantId, `dummyjson-${id}-ram-8gb`);
    assert.deepEqual(entry.variantGroups[0].options.map((option) => option.label), ['8 GB', '16 GB']);
  });
  [
    '{"1": {}, "1": {}}',
    '{"dummyjson": {"1": {}, "\\u0031": {}}}',
    '{"nested": [{"badge": "first", "badge": "second"}]}',
  ].forEach((text) => assert.throws(() => validateAuthoredJson(text), /Duplicate authored JSON key/));
  assert.throws(() => validateAuthoredJson('{invalid}'), SyntaxError);
});

test('approved laptop enrichment resolves exact IDs without changing provider fields', async (context) => {
  const records = [
    { id: 78, title: 'Apple MacBook Pro 14 Inch Space Grey', price: 1999.99 },
    { id: 79, title: 'Asus Zenbook Pro Dual Screen Laptop', price: 1799.99 },
    { id: 80, title: 'Huawei Matebook X Pro', price: 1399.99 },
    { id: 81, title: 'Lenovo Yoga 920', price: 1099.99 },
    { id: 82, title: 'New DELL XPS 13 9300 Laptop', price: 1499.99 },
    { id: 178, title: 'Unconfigured test fixture' },
  ].map((record) => ({
    ...record,
    sku: `Provider SKU ${record.id}`,
    warrantyInformation: 'Provider warranty fixture',
    shippingInformation: 'Provider shipping fixture',
    returnPolicy: 'Provider return fixture',
  }));
  const {
    createAPI, fetchMock, enrichmentFetchMock,
  } = await createAdapters(context, async (url) => {
    assert.equal(url.href, 'https://dummyjson.com/products?limit=0&skip=0');
    return responseFor(records);
  }, enrichmentRecords);
  const service = createAPI();
  const products = await service.loadProducts();
  products.slice(0, 5).forEach((product, index) => {
    const entry = enrichmentRecords.dummyjson[product.id];
    assert.equal(product.name, records[index].title);
    assert.deepEqual(product.specificationHighlightKeys, entry.specificationHighlightKeys);
    assert.deepEqual(product.highlights, entry.highlights);
    assert.deepEqual(product.specificationHighlights, entry.specificationHighlights);
    assert(Object.isFrozen(product.specificationHighlights)
      && product.specificationHighlights.every(Object.isFrozen));
    Object.entries(entry.specifications).forEach(([key, value]) => {
      assert.equal(product.specifications[key], value);
    });
    assert.equal(product.sku, `DEMO-0${78 + index}-RAM8`);
    assert.equal(product.specifications.SKU, product.sku);
    assert.equal(product.warranty, records[index].warrantyInformation);
    assert.equal(product.delivery.text, records[index].shippingInformation);
    assert.equal(product.returnPolicy, records[index].returnPolicy);
    assert.equal(product.pdpContentProvenance.kind, 'demonstration');
    assert.equal(product.price, records[index].price);
    assert.equal(product.specifications.ram, '8 GB');
    assert.equal(product.sku, `DEMO-0${78 + index}-RAM8`);
    assert.equal(product.reviewCount, undefined);
    assert(Object.isFrozen(product.specifications) && Object.isFrozen(product.highlights));
  });
  assert.equal(products[5].specificationHighlightKeys, undefined);
  assert.equal(products[5].highlights, undefined);
  assert.equal(await service.loadProducts(), products);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(enrichmentFetchMock.mock.callCount(), 1);
});

test('both adapters coalesce refreshes, replace prices and preserve good caches after failure', async (context) => {
  await ['local', 'dummyjson'].reduce(async (previous, source) => {
    await previous;
    await context.test(source, async (nested) => {
      let price = 10;
      let failed = false;
      const fixture = await createAdapters(nested, async () => {
        if (failed) throw new Error('Offline');
        const products = source === 'local'
          ? [{
            id: 'stock', name: 'Stock', price, stock: 7, availability: true,
          }]
          : [{
            id: 1, title: 'Stock', price, stock: 7,
          }];
        return {
          ok: true,
          json: async () => (source === 'local' ? products
            : {
              products, total: 1, skip: 0, limit: 1,
            }),
        };
      });
      const adapter = source === 'local' ? fixture.createLocal() : fixture.createAPI();
      const initial = await adapter.loadProducts();
      price = 12;
      const request = adapter.refreshProducts();
      assert.equal(adapter.refreshProducts(), request);
      const refreshed = await request;
      assert.equal(refreshed[0].price, 12);
      assert.equal(refreshed[0].stock, 7);
      assert.notEqual(refreshed, initial);
      failed = true;
      await assert.rejects(adapter.refreshProducts());
      assert.equal(await adapter.loadProducts(), refreshed);
    });
  }, Promise.resolve());
});

test('enrichment loading is lazy, module-relative, cached, detached and deeply frozen', async (context) => {
  const {
    createLocal, createAPI, loadEnrichment, enrichmentFetchMock,
  } = await createAdapters(context);
  createAPI();
  await createLocal().loadProducts();
  assert.equal(enrichmentFetchMock.mock.callCount(), 0);
  const pending = loadEnrichment();
  assert.equal(loadEnrichment(), pending);
  const configuration = await pending;
  assert.deepEqual(configuration, enrichmentFixture);
  assert.notEqual(configuration, enrichmentFixture);
  assert.notEqual(configuration.dummyjson['1'].highlights, enrichmentFixture.dummyjson['1'].highlights);
  assert.equal(await loadEnrichment(), configuration);
  assert.equal(enrichmentFetchMock.mock.callCount(), 1);
  const [url, options] = enrichmentFetchMock.mock.calls[0].arguments;
  assert.equal(url.href, new URL('../../data/product-enrichment.json', enrichmentUrl).href);
  assert.ok(options.signal instanceof AbortSignal);
  assert(Object.isFrozen(configuration));
  assert(Object.isFrozen(configuration.dummyjson['1'].highlights));
  assert(Object.isFrozen(configuration.dummyjson['1'].pdpContentProvenance));
  assert.throws(() => configuration.dummyjson['1'].highlights.push('Mutation'), TypeError);
});

test('concurrent adapter factories share one enrichment read but retain independent catalogue requests', async (context) => {
  const {
    createAPI, loadEnrichment, fetchMock, enrichmentFetchMock,
  } = await createAdapters(context);
  let finish;
  enrichmentFetchMock.mock.mockImplementation(() => new Promise((resolve) => {
    finish = resolve;
  }));
  const firstService = createAPI();
  const first = firstService.loadProducts();
  assert.equal(firstService.loadProducts(), first);
  const lookup = firstService.getProductById('1');
  const second = createAPI().loadProducts();
  assert.equal(fetchMock.mock.callCount(), 2);
  assert.equal(enrichmentFetchMock.mock.callCount(), 1);
  finish({ ok: true, json: async () => structuredClone(enrichmentFixture) });
  const [firstProducts, secondProducts] = await Promise.all([first, second]);
  assert.deepEqual(firstProducts, secondProducts);
  assert.notEqual(firstProducts, secondProducts);
  assert.equal(await lookup, firstProducts[0]);
  assert.equal(await firstService.loadProducts(), firstProducts);
  await loadEnrichment();
  assert.equal(enrichmentFetchMock.mock.callCount(), 1);
});

test('late invalidation cannot discard a newer enrichment configuration', async (context) => {
  const {
    loadEnrichment, invalidateEnrichment, enrichmentFetchMock,
  } = await createAdapters(context);
  const previous = await loadEnrichment();
  invalidateEnrichment(previous);
  const current = await loadEnrichment();
  assert.notEqual(previous, current);
  invalidateEnrichment(previous);
  assert.equal(await loadEnrichment(), current);
  assert.equal(enrichmentFetchMock.mock.callCount(), 2);
});

test('unavailable enrichment caches API-only fallback with one safe warning', async (context) => {
  await runCases(context, [404, 503, 'network'], async (nestedContext, failure) => {
    const {
      createAPI, normalizer, loadEnrichment, enrichmentFetchMock,
    } = await createAdapters(nestedContext);
    const warning = nestedContext.mock.method(console, 'warn', () => {});
    enrichmentFetchMock.mock.mockImplementation(async () => {
      if (failure === 'network') throw new Error('Private transport detail');
      return { ok: false, status: failure };
    });
    const canonical = normalizer.normalizeDummyJSONCatalogue({
      products: apiRecords, total: apiRecords.length, skip: 0, limit: 0,
    });
    assert.deepEqual(await createAPI().loadProducts(), canonical);
    assert.deepEqual(await createAPI().loadProducts(), canonical);
    assert.deepEqual(await loadEnrichment(), { local: {}, dummyjson: {} });
    assert.equal(enrichmentFetchMock.mock.callCount(), 1);
    assert.equal(warning.mock.callCount(), 1);
    assert.match(warning.mock.calls[0].arguments[0], /API-only product data/);
    assert.doesNotMatch(warning.mock.calls[0].arguments[0], /Private|file:|https?:/);
  });
});

test('enrichment body transport failure caches API-only data with one safe warning', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const {
    createAPI, normalizer, loadEnrichment, enrichmentFetchMock,
  } = await createAdapters(context);
  const warning = context.mock.method(console, 'warn', () => {});
  let bodyController;
  const response = new Response(new ReadableStream({
    start(controller) { bodyController = controller; },
  }));
  enrichmentFetchMock.mock.mockImplementation(async () => response);
  const service = createAPI();
  const pending = service.loadProducts();
  bodyController.error(new TypeError('Private body transport detail'));
  const products = await pending;
  const canonical = normalizer.normalizeDummyJSONCatalogue({
    products: apiRecords, total: apiRecords.length, skip: 0, limit: 0,
  });
  assert.deepEqual(products, canonical);
  assert.equal(products[0].price, 0);
  assert.equal('subtitle' in products[0], false);
  assert.equal('badge' in products[0], false);
  assert.equal(await service.loadProducts(), products);
  assert.deepEqual(await createAPI().loadProducts(), canonical);
  assert.deepEqual(await loadEnrichment(), { local: {}, dummyjson: {} });
  context.mock.timers.tick(10000);
  assert.equal(enrichmentFetchMock.mock.calls[0].arguments[1].signal.aborted, false);
  assert.equal(enrichmentFetchMock.mock.callCount(), 1);
  assert.equal(warning.mock.callCount(), 1);
  assert.equal(
    warning.mock.calls[0].arguments[0],
    'Product enrichment unavailable (network failure); using API-only product data.',
  );
});

test('consumed or locked enrichment responses reject without fallback and allow explicit retry', async (context) => {
  await runCases(context, ['consumed', 'locked'], async (nestedContext, usage) => {
    nestedContext.mock.timers.enable({ apis: ['setTimeout'] });
    const { createAPI, enrichmentFetchMock } = await createAdapters(nestedContext);
    const warning = nestedContext.mock.method(console, 'warn', () => {});
    const response = Response.json(enrichmentFixture);
    let reader;
    if (usage === 'consumed') {
      await response.text();
      assert.equal(response.bodyUsed, true);
    } else {
      reader = response.body.getReader();
      assert.equal(response.bodyUsed, false);
      assert.equal(response.body.locked, true);
    }
    const json = nestedContext.mock.method(response, 'json');
    enrichmentFetchMock.mock.mockImplementation(async () => response);
    try {
      const service = createAPI();
      await assert.rejects(service.loadProducts(), {
        name: 'TypeError',
        message: 'Product enrichment response body is already consumed or locked.',
      });
      assert.equal(json.mock.callCount(), 0);
      assert.equal(warning.mock.callCount(), 0);
      nestedContext.mock.timers.tick(10000);
      assert.equal(enrichmentFetchMock.mock.calls[0].arguments[1].signal.aborted, false);
      enrichmentFetchMock.mock.mockImplementation(async () => Response.json(enrichmentFixture));
      assert.equal((await service.loadProducts())[0].badge, 'Fixture badge');
      assert.equal(enrichmentFetchMock.mock.callCount(), 2);
      assert.equal(warning.mock.callCount(), 0);
    } finally {
      reader?.releaseLock();
    }
  });
});

test('unexpected enrichment body errors propagate without fallback and allow explicit retry', async (context) => {
  const { createAPI, enrichmentFetchMock } = await createAdapters(context);
  const warning = context.mock.method(console, 'warn', () => {});
  const failure = new Error('Unexpected body reader failure');
  enrichmentFetchMock.mock.mockImplementation(async () => ({
    ok: true, json: async () => { throw failure; },
  }));
  const service = createAPI();
  await assert.rejects(service.loadProducts(), (error) => error === failure);
  assert.equal(warning.mock.callCount(), 0);
  enrichmentFetchMock.mock.mockImplementation(async () => ({
    ok: true, json: async () => structuredClone(enrichmentFixture),
  }));
  assert.equal((await service.loadProducts())[0].badge, 'Fixture badge');
  assert.equal(enrichmentFetchMock.mock.callCount(), 2);
});

test('enrichment clears timers after HTTP, malformed JSON and invalid-envelope failures', async (context) => {
  await runCases(context, ['http', 'json', 'envelope'], async (nestedContext, failure) => {
    nestedContext.mock.timers.enable({ apis: ['setTimeout'] });
    const { loadEnrichment, enrichmentFetchMock } = await createAdapters(nestedContext);
    const warning = nestedContext.mock.method(console, 'warn', () => {});
    enrichmentFetchMock.mock.mockImplementation(async () => {
      if (failure === 'http') return new Response(null, { status: 503 });
      return new Response(failure === 'json' ? '{invalid}' : '{}');
    });
    if (failure === 'http') {
      assert.deepEqual(await loadEnrichment(), { local: {}, dummyjson: {} });
    } else {
      await assert.rejects(loadEnrichment(), {
        code: failure === 'json' ? 'INVALID_JSON' : 'INVALID_DATA',
      });
    }
    nestedContext.mock.timers.tick(10000);
    assert.equal(enrichmentFetchMock.mock.calls[0].arguments[1].signal.aborted, false);
    assert.equal(warning.mock.callCount(), failure === 'http' ? 1 : 0);
  });
});

test('malformed JSON and invalid envelopes reject and permit explicit loader retry', async (context) => {
  await runCases(context, [
    'json', null, [], {}, { local: {}, dummyjson: [] },
    { local: { P001: {} }, dummyjson: {} },
    { local: {}, dummyjson: { ' 1': {} } },
    { local: {}, dummyjson: {}, other: {} },
  ], async (nestedContext, payload) => {
    const {
      createAPI, loadEnrichment, enrichmentFetchMock,
    } = await createAdapters(nestedContext);
    const warning = nestedContext.mock.method(console, 'warn', () => {});
    enrichmentFetchMock.mock.mockImplementation(async () => (
      payload === 'json' ? new Response('{invalid}') : { ok: true, json: async () => payload }
    ));
    const service = createAPI();
    await assert.rejects(service.loadProducts(), {
      code: payload === 'json' ? 'INVALID_JSON' : 'INVALID_DATA',
    });
    assert.equal(warning.mock.callCount(), 0);
    enrichmentFetchMock.mock.mockImplementation(async () => ({
      ok: true, json: async () => structuredClone(enrichmentFixture),
    }));
    assert.equal((await service.loadProducts())[0].subtitle, 'Fixture subtitle');
    assert.equal(await loadEnrichment(), await loadEnrichment());
    assert.equal(enrichmentFetchMock.mock.callCount(), 2);
  });
});

test('invalid matched fields and provenance invalidate authored cache for explicit retry', async (context) => {
  await runCases(context, [
    { brand: 'Forbidden' }, { discountPercentage: 5 }, { highlights: [''] },
    { warranty: '' }, { support: {} }, { media360: { frames: [] } },
    { pdpContentProvenance: { kind: 'verified' } },
    { pdpContentProvenance: { kind: ['provider'] } },
  ], async (nestedContext, entry) => {
    const { createAPI, enrichmentFetchMock } = await createAdapters(nestedContext);
    enrichmentFetchMock.mock.mockImplementation(async () => ({
      ok: true, json: async () => ({ local: {}, dummyjson: { 1: entry } }),
    }));
    const service = createAPI();
    await assert.rejects(service.loadProducts(), { code: 'INVALID_DATA' });
    enrichmentFetchMock.mock.mockImplementation(async () => ({
      ok: true, json: async () => structuredClone(enrichmentFixture),
    }));
    assert.equal((await service.loadProducts())[0].badge, 'Fixture badge');
    assert.equal(enrichmentFetchMock.mock.callCount(), 2);
  });
});

test('loaded enrichment matches exact IDs, ignores unknown entries and preserves provider values and order', async (context) => {
  const records = [{
    id: 1,
    title: 'Provider',
    brand: '',
    description: '',
    price: 0,
    rating: 0,
    stock: 0,
    images: [],
    reviews: [],
    reviewCount: 0,
    originalPrice: 0,
    discountPercentage: 0,
    sku: 'API SKU',
    warrantyInformation: 'Provider warranty',
  }, { id: 2, title: 'Unconfigured' }];
  const {
    createAPI, normalizer, enrichmentFetchMock,
  } = await createAdapters(context, async () => responseFor(records));
  enrichmentFetchMock.mock.mockImplementation(async () => ({
    ok: true,
    json: async () => ({
      local: {},
      dummyjson: {
        1: {
          subtitle: '',
          badge: '',
          highlights: [],
          originalPrice: 100,
          reviewCount: 5,
          images: ['https://example.com/authored.png'],
          reviews: [{ rating: 5, comment: 'Demonstration', demonstration: true }],
          warranty: 'Authored demonstration warranty',
          specifications: {
            Added: 'Supplementary', SKU: 'Other', Warranty: 'Other', Last: 'Last',
          },
          specificationHighlightKeys: ['Added', 'SKU', 'missing'],
        },
        '01': { subtitle: 'Must not match' },
        P001: { subtitle: 'Must not match' },
        unknown: { forbidden: 'Ignored unknown ID' },
      },
    }),
  }));
  const products = await createAPI().loadProducts();
  const canonical = normalizer.normalizeDummyJSONCatalogue({
    products: records, total: records.length, skip: 0, limit: 0,
  });
  Object.entries(canonical[0]).filter(([field]) => field !== 'specifications')
    .forEach(([field, value]) => assert.deepEqual(products[0][field], value));
  assert.equal(products[0].subtitle, '');
  assert.deepEqual(products[0].highlights, []);
  assert.deepEqual(Object.entries(products[0].specifications), [
    ['SKU', 'API SKU'], ['Warranty', 'Provider warranty'], ['Added', 'Supplementary'], ['Last', 'Last'],
  ]);
  assert.deepEqual(products[0].specificationHighlightKeys, ['Added', 'SKU']);
  assert.deepEqual(products[1], canonical[1]);
  assert.equal(products.length, 2);
  assert(Object.isFrozen(products[0].specifications));
  assert.throws(() => { products[0].specifications.Added = 'Mutation'; }, TypeError);
});

test('API failures reject promptly while a shared enrichment read remains pending', async (context) => {
  const {
    createAPI, loadEnrichment, fetchMock, enrichmentFetchMock,
  } = await createAdapters(context, async () => ({ ok: false, status: 503 }));
  let finish;
  enrichmentFetchMock.mock.mockImplementation(() => new Promise((resolve) => {
    finish = resolve;
  }));
  const service = createAPI();
  await assert.rejects(service.loadProducts(), { code: 'HTTP_ERROR', status: 503 });
  assert.equal(enrichmentFetchMock.mock.callCount(), 1);
  fetchMock.mock.mockImplementation(async () => responseFor());
  const retry = service.loadProducts();
  assert.equal(enrichmentFetchMock.mock.callCount(), 1);
  finish({ ok: true, json: async () => structuredClone(enrichmentFixture) });
  assert.equal((await retry).length, 45);
  await loadEnrichment();
  assert.equal(fetchMock.mock.callCount(), 2);
});

test('enrichment timeout is independent of the completed API request and caches fallback', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { createAPI, fetchMock, enrichmentFetchMock } = await createAdapters(context);
  const warning = context.mock.method(console, 'warn', () => {});
  let enrichmentSignal;
  enrichmentFetchMock.mock.mockImplementation((url, { signal }) => {
    enrichmentSignal = signal;
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
  });
  const service = createAPI();
  const pending = service.loadProducts();
  const apiSignal = fetchMock.mock.calls[0].arguments[1].signal;
  await Promise.resolve();
  await Promise.resolve();
  context.mock.timers.tick(9999);
  assert.equal(apiSignal.aborted, false);
  assert.equal(enrichmentSignal.aborted, false);
  context.mock.timers.tick(1);
  const products = await pending;
  assert.equal(apiSignal.aborted, false);
  assert.equal(enrichmentSignal.aborted, true);
  assert.equal('subtitle' in products[0], false);
  assert.equal(warning.mock.callCount(), 1);
  assert.match(warning.mock.calls[0].arguments[0], /timeout/);
  await createAPI().loadProducts();
  assert.equal(enrichmentFetchMock.mock.callCount(), 1);
});

test('enrichment body timeout falls back and successful reads clear their timer', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { loadEnrichment, enrichmentFetchMock } = await createAdapters(context);
  const warning = context.mock.method(console, 'warn', () => {});
  let signal;
  enrichmentFetchMock.mock.mockImplementation(async (url, options) => {
    signal = options.signal;
    return {
      ok: true,
      json: () => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      }),
    };
  });
  const pending = loadEnrichment();
  await Promise.resolve();
  context.mock.timers.tick(10000);
  assert.deepEqual(await pending, { local: {}, dummyjson: {} });
  assert.equal(warning.mock.callCount(), 1);
});

test('successful enrichment and API normalization failures do not abort or discard the valid configuration', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { createAPI, fetchMock, enrichmentFetchMock } = await createAdapters(context, async () => ({
    ok: true, json: async () => ({}),
  }));
  const service = createAPI();
  await assert.rejects(service.loadProducts(), { code: 'INVALID_DATA' });
  context.mock.timers.tick(10000);
  assert.equal(enrichmentFetchMock.mock.calls[0].arguments[1].signal.aborted, false);
  fetchMock.mock.mockImplementation(async () => responseFor());
  await service.loadProducts();
  assert.equal(enrichmentFetchMock.mock.callCount(), 1);
});

test('imports and factory construction are request-free and expose only contract operations', async (context) => {
  const { createLocal, createAPI, fetchMock } = await createAdapters(context);
  assert.deepEqual(Object.keys(createLocal()), ['loadProducts', 'getProductById', 'refreshProducts']);
  assert.deepEqual(Object.keys(createAPI()), ['loadProducts', 'getProductById', 'refreshProducts']);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('local adapter normalizes immutable USD products without altering raw loader records', async (context) => {
  const {
    createLocal, loader, normalizer, fetchMock,
  } = await createAdapters(context);
  const products = await createLocal().loadProducts();
  const raw = await loader.loadProducts();
  assert.deepEqual(raw, localRecords);
  assert.deepEqual(products, normalizer.normalizeLocalCatalogue(raw));
  assert.notEqual(products, raw);
  assert.notEqual(products[0], raw[0]);
  assert.notEqual(products[0].specifications, raw[0].specifications);
  assert.equal(products[0].sourceCurrency, 'USD');
  assert.equal(products[0].price, 0);
  assert.equal(products[0].availability, false);
  assert.equal(products[0].image, new URL('./a.png', catalogueUrl).href);
  assert.equal('brand' in products[1], false);
  assert.equal(Object.isFrozen(products), true);
  assert.equal(Object.isFrozen(products[0].specifications), true);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('local accessors share the in-flight promise and stable normalized cache', async (context) => {
  let finish;
  const { createLocal, fetchMock } = await createAdapters(context, () => new Promise((resolve) => {
    finish = resolve;
  }));
  const service = createLocal();
  const first = service.loadProducts();
  assert.equal(service.loadProducts(), first);
  const lookup = service.getProductById('P001');
  assert.equal(fetchMock.mock.callCount(), 1);
  finish({ ok: true, json: async () => structuredClone(localRecords) });
  const products = await first;
  assert.equal(await lookup, products[0]);
  assert.equal(await service.loadProducts(), products);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('local factories have separate normalized caches but share the existing raw loader', async (context) => {
  const { createLocal, fetchMock } = await createAdapters(context);
  const first = await createLocal().loadProducts();
  const second = await createLocal().loadProducts();
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('local failures retain ProductServiceError and permit an explicit retry', async (context) => {
  const { createLocal, loader, fetchMock } = await createAdapters(context, async () => {
    throw new Error('Private transport detail');
  });
  const service = createLocal();
  await assert.rejects(service.loadProducts(), loader.ProductServiceError);
  assert.equal(fetchMock.mock.callCount(), 1);
  fetchMock.mock.mockImplementation(async () => ({ ok: true, json: async () => localRecords }));
  assert.equal((await service.loadProducts()).length, 2);
  assert.equal(fetchMock.mock.callCount(), 2);
});

test('API requests the complete catalogue and normalizes every product including the last', async (context) => {
  const { createAPI, fetchMock } = await createAdapters(context);
  const service = createAPI();
  const products = await service.loadProducts();
  const [url, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(url.origin + url.pathname, 'https://dummyjson.com/products');
  assert.equal(url.searchParams.get('limit'), '0');
  assert.equal(url.searchParams.get('skip'), '0');
  assert.deepEqual([...url.searchParams.keys()], ['limit', 'skip']);
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(products.length, 45);
  assert.equal(products[0].id, '1');
  assert.equal(products[0].price, 0);
  assert.equal(products[0].availability, false);
  assert.equal(products[44].sourceCurrency, 'USD');
  assert.equal((await service.getProductById('45')), products[44]);
  assert.equal(products[0].image, 'https://dummyjson.com/a.png');
  assert.equal(Object.isFrozen(products[0].specifications), true);
  assert.equal(Object.isFrozen(products), true);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('API enriches only configured IDs before caching without changing canonical fields or configuration', async (context) => {
  const {
    createAPI, normalizer, enrichment, fetchMock,
  } = await createAdapters(context);
  const originalConfiguration = structuredClone(enrichment);
  const originalRecords = structuredClone(apiRecords);
  const service = createAPI();
  const products = await service.loadProducts();
  const canonical = normalizer.normalizeDummyJSONCatalogue({
    products: apiRecords, total: apiRecords.length, skip: 0, limit: 0,
  });
  assert.deepEqual(products[0], { ...canonical[0], ...enrichment.dummyjson['1'] });
  assert.deepEqual(products.slice(1), canonical.slice(1));
  Object.entries(canonical[0]).forEach(([field, value]) => {
    assert.deepEqual(products[0][field], value);
  });
  assert.equal(await service.getProductById('1'), products[0]);
  assert.equal(await service.loadProducts(), products);
  assert.equal(Object.isFrozen(products[0].highlights), true);
  assert.equal(Object.isFrozen(products[0].pdpContentProvenance), true);
  assert.notEqual(products[0].highlights, enrichment.dummyjson['1'].highlights);
  assert.notEqual(products[0].pdpContentProvenance, enrichment.dummyjson['1'].pdpContentProvenance);
  assert.throws(() => products[0].highlights.push('Mutation'), TypeError);
  assert.deepEqual(enrichment, originalConfiguration);
  assert.deepEqual(apiRecords, originalRecords);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('Local products with overlapping configured API IDs remain unenriched', async (context) => {
  const records = [{
    id: '1', name: 'Local overlap', price: 0, availability: false,
  }];
  const { createLocal, loader, fetchMock } = await createAdapters(context, async () => ({
    ok: true, json: async () => structuredClone(records),
  }));
  const [product] = await createLocal().loadProducts();
  assert.deepEqual(product, { ...records[0], sourceCurrency: 'USD' });
  assert.deepEqual(await loader.loadProducts(), records);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('API accessors share a pending request and successful cached identity', async (context) => {
  let finish;
  const { createAPI, fetchMock } = await createAdapters(context, () => new Promise((resolve) => {
    finish = resolve;
  }));
  const service = createAPI();
  const first = service.loadProducts();
  assert.equal(service.loadProducts(), first);
  const lookup = service.getProductById('45');
  finish(responseFor());
  const products = await first;
  assert.equal(await lookup, products[44]);
  assert.equal(await service.loadProducts(), products);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('API factories keep independent caches and never load local JSON', async (context) => {
  const { createAPI, createLocal, fetchMock } = await createAdapters(context);
  const first = await createAPI().loadProducts();
  const second = await createAPI().loadProducts();
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.equal(fetchMock.mock.callCount(), 2);
  assert.ok(fetchMock.mock.calls.every(({ arguments: args }) => args[0].origin === 'https://dummyjson.com'));
  const local = await createLocal().loadProducts();
  assert.equal(local[0].id, 'P001');
  assert.equal(first[0].id, '1');
});

test('both sources reject invalid lookup arguments before fetching and return null for unknown IDs', async (context) => {
  const { createLocal, createAPI, fetchMock } = await createAdapters(context);
  const services = [createLocal(), createAPI()];
  const invalidIds = [undefined, null, 1, {}, [], '', ' ', ' 1', '1 '];
  await Promise.all(services.flatMap((service) => invalidIds.map(
    (id) => assert.rejects(service.getProductById(id), TypeError),
  )));
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal(await services[0].getProductById('unknown'), null);
  assert.equal(await services[1].getProductById('unknown'), null);
  assert.equal(await services[0].getProductById('p001'), null);
  assert.equal(await services[1].getProductById('01'), null);
});

test('API transport/status/JSON failures retain structured codes and allow only explicit retries', async (context) => {
  const cases = [
    { code: 'NETWORK_ERROR', status: null, response: async () => { throw new Error('Private detail'); } },
    { code: 'HTTP_ERROR', status: 503, response: async () => ({ ok: false, status: 503 }) },
    { code: 'INVALID_JSON', status: null, response: async () => ({ ok: true, json: async () => { throw new Error('Private detail'); } }) },
  ];
  await runCases(context, cases, async (nestedContext, entry) => {
    const { createAPI, loader, fetchMock } = await createAdapters(nestedContext, entry.response);
    const service = createAPI();
    await assert.rejects(service.loadProducts(), (error) => {
      assert.ok(error instanceof loader.ProductServiceError);
      assert.equal(error.code, entry.code);
      assert.equal(error.status, entry.status);
      assert.match(error.message, /DummyJSON/);
      assert.doesNotMatch(error.message, /Private/);
      return true;
    });
    assert.equal(fetchMock.mock.callCount(), 1);
    fetchMock.mock.mockImplementation(async () => responseFor());
    assert.equal((await service.loadProducts()).length, 45);
    assert.equal(fetchMock.mock.callCount(), 2);
    assert.ok(fetchMock.mock.calls.every(({ arguments: args }) => args[0].origin === 'https://dummyjson.com'));
  });
});

test('API rejects malformed, duplicate and incomplete catalogues without publishing partial data', async (context) => {
  const invalidResponses = [
    {
      products: apiRecords, total: 46, skip: 0, limit: 45,
    },
    {
      products: apiRecords, total: 45, skip: 1, limit: 45,
    },
    {
      products: [], total: 1, skip: 0, limit: 0,
    },
    {
      products: apiRecords, total: 45, skip: 0, limit: 30,
    },
    {
      products: [{ id: 1, title: 'First' }, { id: 1, title: 'Duplicate' }], total: 2, skip: 0, limit: 2,
    },
    {
      products: [{ id: 1 }], total: 1, skip: 0, limit: 1,
    },
    {},
  ];
  await runCases(context, invalidResponses, async (nestedContext, payload) => {
    const { createAPI, loader, fetchMock } = await createAdapters(nestedContext, async () => ({
      ok: true, json: async () => payload,
    }));
    const service = createAPI();
    await assert.rejects(service.loadProducts(), (error) => {
      assert.ok(error instanceof loader.ProductServiceError);
      assert.equal(error.code, 'INVALID_DATA');
      return true;
    });
    assert.equal(fetchMock.mock.callCount(), 1);
    fetchMock.mock.mockImplementation(async () => responseFor());
    assert.equal((await service.loadProducts()).length, 45);
    assert.equal(fetchMock.mock.callCount(), 2);
  });
});

test('both sources accept and cache an empty complete catalogue', async (context) => {
  const { createLocal, createAPI, fetchMock } = await createAdapters(context, async (url) => (
    url.href === catalogueUrl.href ? { ok: true, json: async () => [] } : responseFor([])
  ));
  await Promise.all([createLocal(), createAPI()].map(async (service) => {
    const products = await service.loadProducts();
    assert.deepEqual(products, []);
    assert.equal(await service.loadProducts(), products);
    assert.equal(await service.getProductById('unknown'), null);
    assert.equal(Object.isFrozen(products), true);
  }));
  assert.equal(fetchMock.mock.callCount(), 2);
});

test('API aborts at exactly ten seconds and a subsequent explicit request uses a fresh controller', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let signal;
  const { createAPI, fetchMock } = await createAdapters(context, (url, options) => {
    signal = options.signal;
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
  });
  const service = createAPI();
  const pending = service.loadProducts();
  const rejection = assert.rejects(pending, { code: 'NETWORK_ERROR', message: /timed out after 10 seconds/ });
  context.mock.timers.tick(9999);
  assert.equal(signal.aborted, false);
  context.mock.timers.tick(1);
  assert.equal(signal.aborted, true);
  await rejection;
  assert.equal(fetchMock.mock.callCount(), 1);
  const failedSignal = signal;
  fetchMock.mock.mockImplementation(async (url, options) => {
    signal = options.signal;
    return responseFor();
  });
  await service.loadProducts();
  assert.notEqual(signal, failedSignal);
  context.mock.timers.tick(10000);
  assert.equal(signal.aborted, false);
  assert.equal(fetchMock.mock.callCount(), 2);
});

test('API timeout remains active while reading the body and reports NETWORK_ERROR', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { createAPI } = await createAdapters(context, async (url, { signal }) => ({
    ok: true,
    json: () => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }),
  }));
  const pending = createAPI().loadProducts();
  const rejection = assert.rejects(pending, { code: 'NETWORK_ERROR', message: /timed out/ });
  await Promise.resolve();
  context.mock.timers.tick(10000);
  await rejection;
});

test('API clears timeout timers after HTTP, JSON and normalization failures', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const signals = [];
  let response = { ok: false, status: 500 };
  const { createAPI } = await createAdapters(context, async (url, { signal }) => {
    signals.push(signal);
    return response;
  });
  const service = createAPI();
  await assert.rejects(service.loadProducts(), { code: 'HTTP_ERROR' });
  response = { ok: true, json: async () => { throw new Error('Invalid JSON'); } };
  await assert.rejects(service.loadProducts(), { code: 'INVALID_JSON' });
  response = { ok: true, json: async () => ({}) };
  await assert.rejects(service.loadProducts(), { code: 'INVALID_DATA' });
  context.mock.timers.tick(10000);
  assert.ok(signals.every((signal) => !signal.aborted));
});
