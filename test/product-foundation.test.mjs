import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const catalogueUrl = new URL('../data/products.json', import.meta.url);
const catalogueText = await readFile(catalogueUrl, 'utf8');
let moduleNumber = 0;

async function freshService() {
  moduleNumber += 1;
  const serviceUrl = new URL('../scripts/services/product-service.js', import.meta.url);
  serviceUrl.searchParams.set('test', String(moduleNumber));
  return import(serviceUrl.href);
}

function mockCatalogue(context, products) {
  return context.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => structuredClone(products),
  }));
}

function runCases(context, values, callback) {
  return values.reduce((previous, value, index) => previous.then(() => context.test(
    `case ${index + 1}`,
    (nestedContext) => callback(nestedContext, value),
  )), Promise.resolve());
}

test('loads the existing catalogue from a module-relative URL without changing records', async (context) => {
  const originalProducts = JSON.parse(catalogueText);
  const fetchMock = mockCatalogue(context, originalProducts);
  const service = await freshService();
  const products = await service.loadProducts();

  assert.deepEqual(products, originalProducts);
  assert.equal(fetchMock.mock.calls[0].arguments[0].href, catalogueUrl.href);
  assert.equal(await readFile(catalogueUrl, 'utf8'), catalogueText);
});

test('shares the in-flight request and successful catalogue across all accessors', async (context) => {
  let finishRequest;
  const fetchMock = context.mock.method(globalThis, 'fetch', () => new Promise((resolve) => {
    finishRequest = resolve;
  }));
  const service = await freshService();
  const firstRequest = service.loadProducts();
  const secondRequest = service.loadProducts();
  const allRequest = service.getAllProducts();
  const lookupRequest = service.getProductById('P001');

  assert.equal(firstRequest, secondRequest);
  assert.equal(fetchMock.mock.callCount(), 1);
  finishRequest({ ok: true, json: async () => JSON.parse(catalogueText) });
  const products = await firstRequest;
  assert.equal(await allRequest, products);
  assert.equal(await lookupRequest, products[0]);
  assert.equal(await service.getAllProducts(), products);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('returns exact case-sensitive matches and null for unknown IDs', async (context) => {
  mockCatalogue(context, [{ id: 'P001', name: 'First' }, { id: 'P002', name: 'Second' }]);
  const service = await freshService();

  assert.equal((await service.getProductById('P002')).name, 'Second');
  assert.equal(await service.getProductById('p001'), null);
  assert.equal(await service.getProductById('unknown'), null);
});

test('rejects invalid ID arguments before fetching', async (context) => {
  const fetchMock = mockCatalogue(context, []);
  const service = await freshService();

  await Promise.all([undefined, null, 1, {}, [], '', '  ', ' P001', 'P001 '].map(
    (id) => assert.rejects(service.getProductById(id), TypeError),
  ));
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('freezes the catalogue, products, specifications, and nested extension data', async (context) => {
  mockCatalogue(context, [{
    id: 'P001',
    name: 'First',
    specifications: { ram: '16GB' },
    metadata: { tags: ['portable'] },
  }]);
  const service = await freshService();
  const products = await service.getAllProducts();

  assert.ok(Object.isFrozen(products));
  assert.ok(Object.isFrozen(products[0]));
  assert.ok(Object.isFrozen(products[0].specifications));
  assert.ok(Object.isFrozen(products[0].metadata));
  assert.ok(Object.isFrozen(products[0].metadata.tags));
  assert.throws(() => products.push({}), TypeError);
  assert.throws(() => { products[0].specifications.ram = '32GB'; }, TypeError);
});

test('accepts empty catalogues and caches them', async (context) => {
  const fetchMock = mockCatalogue(context, []);
  const service = await freshService();

  assert.deepEqual(await service.getAllProducts(), []);
  assert.equal(await service.getProductById('P001'), null);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('preserves missing and null optional fields and valid zero values', async (context) => {
  const products = [
    { id: 'minimal', name: 'Minimal' },
    {
      id: 'optional',
      name: 'Optional',
      price: null,
      rating: null,
      availability: null,
      brand: null,
      category: null,
      description: null,
      image: null,
      specifications: null,
    },
    {
      id: 'zero',
      name: 'Zero',
      price: 0,
      rating: 0,
      availability: false,
      brand: '',
      category: '',
      description: '',
      image: '',
      specifications: {},
    },
  ];
  mockCatalogue(context, products);
  const service = await freshService();

  assert.deepEqual(await service.loadProducts(), products);
});

test('rejects invalid catalogue shapes', async (context) => {
  await runCases(context, [null, {}, 'products', 42], async (nestedContext, products) => {
    mockCatalogue(nestedContext, products);
    const service = await freshService();
    await assert.rejects(service.loadProducts(), { name: 'ProductServiceError', code: 'INVALID_DATA' });
  });
});

test('rejects invalid records without returning a partial catalogue', async (context) => {
  const invalidRecords = [
    null, [], 'product', {}, { id: 'P002' }, { id: '', name: 'Name' },
    { id: ' P002 ', name: 'Name' }, { id: 2, name: 'Name' },
    { id: 'P002', name: ' ' }, { id: 'P002', name: 2 },
    ...['brand', 'category', 'image', 'description'].map((field) => ({
      id: 'P002', name: 'Name', [field]: 2,
    })),
    ...['75000', -1, NaN, Infinity].map((price) => ({ id: 'P002', name: 'Name', price })),
    ...['4.5', -1, 6, NaN, Infinity].map((rating) => ({ id: 'P002', name: 'Name', rating })),
    { id: 'P002', name: 'Name', availability: 'true' },
    ...[[], 'ram', { ram: 16 }, { nested: {} }].map((specifications) => ({
      id: 'P002', name: 'Name', specifications,
    })),
    ...['javascript', 'data', 'ftp'].map((protocol) => ({
      id: 'P002', name: 'Name', image: `${protocol}://example.com/image.webp`,
    })),
    ...['https://[invalid'].map((image) => ({
      id: 'P002', name: 'Name', image,
    })),
  ];
  await runCases(context, invalidRecords, async (nestedContext, product) => {
    mockCatalogue(nestedContext, [{ id: 'P001', name: 'Valid' }, product]);
    const service = await freshService();
    await assert.rejects(service.loadProducts(), { name: 'ProductServiceError', code: 'INVALID_DATA' });
  });
});

test('rejects duplicate IDs', async (context) => {
  mockCatalogue(context, [{ id: 'P001', name: 'First' }, { id: 'P001', name: 'Second' }]);
  const service = await freshService();

  await assert.rejects(service.loadProducts(), { code: 'INVALID_DATA', message: /duplicate id/ });
});

test('accepts relative and HTTP(S) image URLs without rewriting them', async (context) => {
  const products = ['/images/product.webp', './product.webp', 'https://example.com/image.webp',
    'http://example.com/image.webp'].map((image, index) => ({ id: String(index), name: 'Name', image }));
  mockCatalogue(context, products);
  const service = await freshService();

  assert.deepEqual(await service.loadProducts(), products);
});

test('reports structured failures and permits an explicit retry through any accessor', async (context) => {
  const failures = [
    { code: 'NETWORK_ERROR', response: async () => { throw new Error('private network detail'); } },
    { code: 'HTTP_ERROR', status: 503, response: async () => ({ ok: false, status: 503 }) },
    { code: 'INVALID_JSON', response: async () => ({ ok: true, json: async () => { throw new SyntaxError('private body'); } }) },
    { code: 'INVALID_DATA', response: async () => ({ ok: true, json: async () => ({}) }) },
  ];
  await runCases(context, failures, async (nestedContext, failure) => {
    const fetchMock = nestedContext.mock.method(globalThis, 'fetch', failure.response);
    const service = await freshService();
    await assert.rejects(service.getAllProducts(), (error) => {
      assert.ok(error instanceof service.ProductServiceError);
      assert.equal(error.code, failure.code);
      assert.equal(error.status, failure.status ?? null);
      assert.doesNotMatch(error.message, /private/);
      return true;
    });
    assert.equal(fetchMock.mock.callCount(), 1);
    fetchMock.mock.mockImplementation(async () => ({
      ok: true, json: async () => [{ id: 'P001', name: 'Recovered' }],
    }));
    assert.equal((await service.getProductById('P001')).name, 'Recovered');
    assert.equal(fetchMock.mock.callCount(), 2);
  });
});
