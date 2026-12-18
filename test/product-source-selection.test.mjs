/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { SourceTextModule } from 'node:vm';
import { readCustomMetadata } from '../scripts/utils/custom-metadata.js';
import { defaultProductSource, isProductSource, productSources } from '../scripts/config/product-sources.js';

const resolverUrl = new URL('../scripts/services/product-service-resolver.js', import.meta.url);
const readerUrl = new URL('../scripts/config/product-source.js', import.meta.url);
const localUrl = new URL('../scripts/services/local-product-adapter.js', import.meta.url);
const apiUrl = new URL('../scripts/services/dummyjson-product-service.js', import.meta.url);
const loaderUrl = new URL('../scripts/services/product-service.js', import.meta.url);
const normalizerUrl = new URL('../scripts/services/product-normalizer.js', import.meta.url);
const variantsUrl = new URL('../scripts/selectors/product-variant-selectors.js', import.meta.url);
const configUrl = new URL('../scripts/config/product-discovery.js', import.meta.url);
const enrichmentUrl = new URL('../scripts/config/product-enrichment.js', import.meta.url);
const metadataUrl = new URL('../scripts/utils/custom-metadata.js', import.meta.url);
const moduleSources = new Map(await Promise.all(
  [resolverUrl, readerUrl, localUrl, apiUrl, loaderUrl, normalizerUrl, variantsUrl,
    configUrl, enrichmentUrl, metadataUrl,
    new URL('../scripts/config/product-sources.js', import.meta.url)].map(
    async (url) => [url.href, await readFile(url, 'utf8')],
  ),
));

function adapterDouble(source) {
  return `
    export let constructions = 0;
    export default function createService() {
      constructions += 1;
      return {
        loadProducts() { return fetch('/${source}'); },
        async getProductById() { return null; },
      };
    }
  `;
}

async function createModules(context, actualAdapters = false) {
  const fetchMock = context.mock.fn(async (url) => ({
    ok: true,
    json: async () => (url.hostname === 'dummyjson.com'
      ? {
        products: [{ id: 1, title: 'API product' }], total: 1, skip: 0, limit: 1,
      }
      : [{ id: 'P001', name: 'Local product' }]),
  }));
  const enrichmentDataUrl = new URL('../data/product-enrichment.json', import.meta.url);
  const enrichmentFetchMock = context.mock.fn(async () => ({
    ok: true, json: async () => ({ local: {}, dummyjson: {} }),
  }));
  context.mock.method(globalThis, 'fetch', (...args) => (
    args[0].href === enrichmentDataUrl.href ? enrichmentFetchMock(...args) : fetchMock(...args)
  ));
  const sources = new Map(moduleSources);
  if (!actualAdapters) {
    sources.set(localUrl.href, adapterDouble('local'));
    sources.set(apiUrl.href, adapterDouble('dummyjson'));
  }
  const modules = new Map([...sources].map(([identifier, source]) => [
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
  const resolver = modules.get(resolverUrl.href);
  await resolver.link(link);
  await resolver.evaluate();
  const reader = modules.get(readerUrl.href);
  await reader.link(link);
  await reader.evaluate();
  return {
    createResolver: resolver.namespace.default,
    readProductSource: reader.namespace.default,
    local: modules.get(localUrl.href).namespace,
    api: modules.get(apiUrl.href).namespace,
    ProductServiceError: modules.get(loaderUrl.href).namespace.ProductServiceError,
    enrichmentFetchMock,
    fetchMock,
  };
}

function runCases(context, values, callback) {
  return values.reduce((previous, value, index) => previous.then(() => context.test(
    `case ${index + 1}`,
    (nestedContext) => callback(nestedContext, value),
  )), Promise.resolve());
}

test('source validation accepts only exact registered strings and definitions cannot mutate', () => {
  Object.keys(productSources).forEach((source) => {
    assert.equal(isProductSource(source), true);
    assert(Object.isFrozen(productSources[source]));
  });
  assert.equal(isProductSource(defaultProductSource), true);
  [null, undefined, 0, true, {}, [], Object('local'), Symbol('local'), '', ' local', 'local ',
    'LOCAL', 'other', '__proto__', 'constructor', 'toString', 'hasOwnProperty']
    .forEach((value) => assert.equal(isProductSource(value), false));
  assert.throws(() => { productSources.local.homepagePath = '/changed/'; }, TypeError);
  assert.throws(() => { productSources.other = {}; }, TypeError);
});

test('real source selection loads enrichment only for DummyJSON and retains Local output', async (context) => {
  await runCases(context, ['local', 'dummyjson'], async (nestedContext, source) => {
    const {
      createResolver, fetchMock, enrichmentFetchMock,
    } = await createModules(nestedContext, true);
    assert.equal(enrichmentFetchMock.mock.callCount(), 0);
    const reader = nestedContext.mock.fn(() => ({ count: 1, value: source }));
    const resolver = createResolver(reader);
    const service = resolver.getService();
    assert.equal(enrichmentFetchMock.mock.callCount(), 0);
    const products = await service.loadProducts();
    assert.equal(await service.loadProducts(), products);
    assert.equal(enrichmentFetchMock.mock.callCount(), source === 'dummyjson' ? 1 : 0);
    assert.equal(fetchMock.mock.callCount(), 1);
    assert.equal(reader.mock.callCount(), 1);
    if (source === 'local') {
      assert.deepEqual(products, [{ id: 'P001', name: 'Local product', sourceCurrency: 'USD' }]);
    } else {
      assert.equal(products[0].id, '1');
      assert.equal(
        enrichmentFetchMock.mock.calls[0].arguments[0].href,
        new URL('../data/product-enrichment.json', import.meta.url).href,
      );
    }
  });
});

test('source identity inspection is lazy, immutable and records the locked metadata provenance', async (context) => {
  await runCases(context, [
    {
      count: 0, value: '', source: 'local', explicit: false,
    },
    {
      count: 1, value: 'local', source: 'local', explicit: true,
    },
    {
      count: 1, value: 'dummyjson', source: 'dummyjson', explicit: true,
    },
  ], async (nestedContext, input) => {
    const { createResolver, fetchMock } = await createModules(nestedContext);
    let metadata = { count: input.count, value: input.value };
    const reader = nestedContext.mock.fn(() => metadata);
    const resolver = createResolver(reader);
    assert.equal(resolver.getSourceSelection(), null);
    assert.equal(reader.mock.callCount(), 0);
    const service = resolver.getService();
    const selection = resolver.getSourceSelection();
    assert.deepEqual(selection, { source: input.source, explicit: input.explicit });
    assert(Object.isFrozen(selection));
    metadata = { count: 1, value: input.source === 'local' ? 'dummyjson' : 'local' };
    assert.equal(resolver.getService(), service);
    assert.equal(resolver.getSourceSelection(), selection);
    assert.equal(reader.mock.callCount(), 1);
    assert.equal(fetchMock.mock.callCount(), 0);
  });
});

test('explicit source resolution locks inspection without loading and reuses the selected service', async (context) => {
  await runCases(context, [
    {
      count: 0, value: '', source: 'local', explicit: false,
    },
    {
      count: 1, value: 'local', source: 'local', explicit: true,
    },
    {
      count: 1, value: 'dummyjson', source: 'dummyjson', explicit: true,
    },
  ], async (nestedContext, input) => {
    const { createResolver, fetchMock } = await createModules(nestedContext);
    const reader = nestedContext.mock.fn(() => ({ count: input.count, value: input.value }));
    const resolver = createResolver(reader);
    assert.equal(resolver.getSourceSelection(), null);
    assert.equal(reader.mock.callCount(), 0);
    const selection = resolver.resolveSourceSelection();
    const service = resolver.getService();
    assert.deepEqual(selection, { source: input.source, explicit: input.explicit });
    assert(Object.isFrozen(selection));
    assert.equal(resolver.getSourceSelection(), selection);
    assert.equal(fetchMock.mock.callCount(), 0);
    reader.mock.mockImplementation(() => ({
      count: 1, value: input.source === 'local' ? 'dummyjson' : 'local',
    }));
    assert.equal(resolver.resolveSourceSelection(), selection);
    assert.equal(resolver.getService(), service);
    assert.equal(reader.mock.callCount(), 1);
    assert.equal(fetchMock.mock.callCount(), 0);
    await service.loadProducts();
    assert.equal(fetchMock.mock.callCount(), 1);
    assert.equal(fetchMock.mock.calls[0].arguments[0], `/${input.source}`);
  });
});

test('generic metadata reader preserves positions, exact keys, blanks, and duplicate counts', () => {
  const cases = [
    [[], [], { count: 0, value: '' }],
    [[], ['USD'], { count: 0, value: '' }],
    [['currency'], ['INR'], { count: 1, value: 'INR' }],
    [['currency'], [' EUR '], { count: 1, value: ' EUR ' }],
    [['currency'], [''], { count: 1, value: '' }],
    [['currency'], [], { count: 1, value: '' }],
    [['theme', 'currency'], ['ignored'], { count: 1, value: '' }],
    [['theme', 'currency', 'product-source'], ['ignored', 'GBP', 'dummyjson'],
      { count: 1, value: 'GBP' }],
    [['Currency', ' currency', 'currency '], ['USD', 'INR', 'EUR'],
      { count: 0, value: '' }],
    [['currency', 'theme', 'currency'], ['USD', 'ignored', 'INR'],
      { count: 2, value: 'USD, INR' }],
    [['currency', 'currency'], ['USD'], { count: 2, value: 'USD, ' }],
    [['currency', 'currency'], [], { count: 2, value: ', ' }],
  ];
  cases.forEach(([keys, values, expected]) => {
    const queries = [];
    const doc = {
      head: {
        querySelectorAll(selector) {
          queries.push(selector);
          const entries = selector === 'meta[name="custom-meta-key"]' ? keys : values;
          return entries.map((content) => ({ content }));
        },
      },
    };
    assert.deepEqual(readCustomMetadata('currency', doc), expected);
    assert.deepEqual(queries, ['meta[name="custom-meta-key"]', 'meta[name="custom-meta-value"]']);
  });
});

test('metadata reader pairs custom keys and values without changing exact contents', async (context) => {
  const {
    readProductSource, fetchMock, local, api,
  } = await createModules(context);
  const cases = [
    [[], [], { count: 0, value: '' }],
    [[], ['dummyjson'], { count: 0, value: '' }],
    [['product-source'], [''], { count: 1, value: '' }],
    [['product-source'], [], { count: 1, value: '' }],
    [['product-source'], [' '], { count: 1, value: ' ' }],
    [['product-source'], ['local'], { count: 1, value: 'local' }],
    [['product-source'], ['dummyjson'], { count: 1, value: 'dummyjson' }],
    [['product-source'], [' local '], { count: 1, value: ' local ' }],
    [['product-source', 'product-source'], ['local', 'local'],
      { count: 2, value: 'local, local' }],
    [['product-source', 'product-source'], ['local', 'dummyjson'],
      { count: 2, value: 'local, dummyjson' }],
    [['product-source', 'product-source'], ['', ''], { count: 2, value: ', ' }],
    [['description'], ['dummyjson'], { count: 0, value: '' }],
    [['Product-source', ' product-source', 'product-source '], ['local', 'local', 'local'],
      { count: 0, value: '' }],
    [['description', 'product-source', 'theme'], ['Unrelated', 'dummyjson', 'local'],
      { count: 1, value: 'dummyjson' }],
    [['product-source', 'theme', 'product-source'], ['local', 'ignored', 'dummyjson'],
      { count: 2, value: 'local, dummyjson' }],
  ];
  cases.forEach(([keys, values, expected]) => {
    const queries = [];
    const doc = {
      head: {
        querySelectorAll(selector) {
          queries.push(selector);
          const entries = selector === 'meta[name="custom-meta-key"]' ? keys : values;
          return entries.map((content) => ({ content }));
        },
      },
    };
    assert.deepEqual(readProductSource(doc), expected);
    assert.deepEqual(queries, ['meta[name="custom-meta-key"]', 'meta[name="custom-meta-value"]']);
  });
  assert.equal(local.constructions, 0);
  assert.equal(api.constructions, 0);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('resolver construction neither reads metadata nor constructs adapters nor fetches', async (context) => {
  const {
    createResolver, local, api, fetchMock,
  } = await createModules(context);
  const readSource = context.mock.fn(() => ({ count: 0, value: '' }));
  const resolver = createResolver(readSource);
  assert.deepEqual(Object.keys(resolver), [
    'getService', 'resolveSourceSelection', 'getSourceSelection',
  ]);
  assert.equal(readSource.mock.callCount(), 0);
  assert.equal(local.constructions, 0);
  assert.equal(api.constructions, 0);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('absence and exact tokens construct only the selected adapter once without fetching', async (context) => {
  await runCases(context, [
    [{ count: 0, value: '' }, 'local'],
    [{ count: 1, value: 'local' }, 'local'],
    [{ count: 1, value: 'dummyjson' }, 'dummyjson'],
  ], async (nestedContext, [metadata, selected]) => {
    const {
      createResolver, local, api, fetchMock,
    } = await createModules(nestedContext);
    const readSource = nestedContext.mock.fn(() => metadata);
    const resolver = createResolver(readSource);
    const service = resolver.getService();
    assert.deepEqual(Object.keys(service), ['loadProducts', 'getProductById']);
    readSource.mock.mockImplementation(() => ({ count: 1, value: 'unknown' }));
    assert.equal(resolver.getService(), service);
    assert.equal(resolver.getService(), service);
    assert.equal(readSource.mock.callCount(), 1);
    assert.equal(local.constructions, selected === 'local' ? 1 : 0);
    assert.equal(api.constructions, selected === 'dummyjson' ? 1 : 0);
    assert.equal(fetchMock.mock.callCount(), 0);
    await service.loadProducts();
    assert.equal(fetchMock.mock.callCount(), 1);
    assert.equal(fetchMock.mock.calls[0].arguments[0], `/${selected}`);
  });
});

test('invalid metadata retains INVALID_DATA errors without constructing either adapter', async (context) => {
  const invalid = ['', ' ', '\t\n', ' local', 'local ', ' dummyjson ',
    'Local', 'LOCAL', 'DummyJSON', 'DUMMYJSON', 'unknown', 'local, dummyjson', null, 1];
  const cases = [
    ...invalid.map((value) => ({ count: 1, value })),
    { count: 2, value: 'local, local' },
    { count: 2, value: 'local, dummyjson' },
    { count: 2, value: ', ' },
    { count: 2, value: 'local' },
  ];
  await runCases(context, cases, async (nestedContext, metadata) => {
    const {
      createResolver, local, api, fetchMock, ProductServiceError,
    } = await createModules(nestedContext);
    const readSource = nestedContext.mock.fn(() => metadata);
    const resolver = createResolver(readSource);
    let retainedError;
    assert.throws(() => resolver.getService(), (error) => {
      retainedError = error;
      assert.ok(error instanceof ProductServiceError);
      assert.equal(error.code, 'INVALID_DATA');
      assert.equal(error.status, null);
      assert.match(error.message, /Product source/);
      return true;
    });
    readSource.mock.mockImplementation(() => ({ count: 1, value: 'local' }));
    assert.throws(() => resolver.getService(), (error) => error === retainedError);
    assert.throws(() => resolver.resolveSourceSelection(), (error) => error === retainedError);
    assert.throws(() => resolver.getService(), (error) => error === retainedError);
    assert.equal(readSource.mock.callCount(), 1);
    assert.equal(local.constructions, 0);
    assert.equal(api.constructions, 0);
    assert.equal(fetchMock.mock.callCount(), 0);
  });
});

test('metadata reader exceptions are retained without reselection', async (context) => {
  const {
    createResolver, local, api, fetchMock,
  } = await createModules(context);
  const failure = new Error('Metadata unavailable');
  const readSource = context.mock.fn(() => { throw failure; });
  const resolver = createResolver(readSource);
  assert.throws(() => resolver.getService(), (error) => error === failure);
  readSource.mock.mockImplementation(() => ({ count: 1, value: 'dummyjson' }));
  assert.throws(() => resolver.getService(), (error) => error === failure);
  assert.equal(readSource.mock.callCount(), 1);
  assert.equal(local.constructions, 0);
  assert.equal(api.constructions, 0);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('real adapters preserve lazy loading and explicit retries', async (context) => {
  await runCases(context, ['local', 'dummyjson'], async (nestedContext, value) => {
    const {
      createResolver, fetchMock, ProductServiceError,
    } = await createModules(nestedContext, true);
    const readSource = nestedContext.mock.fn(() => ({ count: 1, value }));
    const resolver = createResolver(readSource);
    const service = resolver.getService();
    assert.equal(fetchMock.mock.callCount(), 0);
    fetchMock.mock.mockImplementation(async () => { throw new Error('Offline'); });
    await assert.rejects(service.loadProducts(), ProductServiceError);
    assert.equal(fetchMock.mock.callCount(), 1);
    assert.equal(resolver.getService(), service);
    assert.equal(fetchMock.mock.callCount(), 1);
    fetchMock.mock.mockImplementation(async () => ({
      ok: true,
      json: async () => (value === 'local'
        ? [{ id: 'P001', name: 'Local product' }]
        : {
          products: [{ id: 1, title: 'API product' }], total: 1, skip: 0, limit: 1,
        }),
    }));
    const pending = service.loadProducts();
    assert.equal(service.loadProducts(), pending);
    const products = await pending;
    assert.equal(products[0].sourceCurrency, 'USD');
    assert.equal(await service.loadProducts(), products);
    assert.equal(await service.getProductById(products[0].id), products[0]);
    assert.equal(fetchMock.mock.callCount(), 2);
    assert.equal(readSource.mock.callCount(), 1);
    const requests = fetchMock.mock.calls.map(({ arguments: args }) => args[0]);
    assert.ok(requests.every((url) => (value === 'local'
      ? url.pathname.endsWith('/data/products.json')
      : url.hostname === 'dummyjson.com')));
  });
});
