/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { SourceTextModule } from 'node:vm';

const localUrl = new URL('../scripts/services/local-product-adapter.js', import.meta.url);
const apiUrl = new URL('../scripts/services/dummyjson-product-service.js', import.meta.url);
const loaderUrl = new URL('../scripts/services/product-service.js', import.meta.url);
const normalizerUrl = new URL('../scripts/services/product-normalizer.js', import.meta.url);
const configUrl = new URL('../scripts/config/product-discovery.js', import.meta.url);
const catalogueUrl = new URL('../data/products.json', import.meta.url);
const moduleSources = new Map(await Promise.all(
  [localUrl, apiUrl, loaderUrl, normalizerUrl, configUrl].map(async (url) => [
    url.href, await readFile(url, 'utf8'),
  ]),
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
)) {
  const fetchMock = context.mock.method(globalThis, 'fetch', implementation);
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
    fetchMock,
  };
}

test('imports and factory construction are request-free and expose only contract operations', async (context) => {
  const { createLocal, createAPI, fetchMock } = await createAdapters(context);
  assert.deepEqual(Object.keys(createLocal()), ['loadProducts', 'getProductById']);
  assert.deepEqual(Object.keys(createAPI()), ['loadProducts', 'getProductById']);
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
