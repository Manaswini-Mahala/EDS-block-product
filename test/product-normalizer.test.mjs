/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  normalizeLocalCatalogue, normalizeDummyJSONCatalogue,
} from '../scripts/services/product-normalizer.js';
import { ProductServiceError } from '../scripts/services/product-service.js';

const localBase = 'https://example.com/data/products.json';
const apiBase = 'https://dummyjson.com/products';
const scriptImage = ['javascript', 'alert(1)'].join(':');

function envelope(products, metadata = {}) {
  return {
    products, total: products.length, skip: 0, limit: products.length, ...metadata,
  };
}

function rejects(operation, source, reason) {
  assert.throws(operation, (error) => {
    assert.ok(error instanceof ProductServiceError);
    assert.equal(error.code, 'INVALID_DATA');
    assert.equal(error.status, null);
    assert.match(error.message, new RegExp(source));
    if (reason) assert.match(error.message, reason);
    return true;
  });
}

test('normalizes the existing local catalogue without changing values or image destinations', async () => {
  const base = new URL('../data/products.json', import.meta.url);
  const records = JSON.parse(await readFile(base, 'utf8'));
  const original = structuredClone(records);
  const products = normalizeLocalCatalogue(records, base);
  assert.deepEqual(products, records.map((record) => ({
    ...record, sourceCurrency: 'USD', image: new URL(record.image, base).href,
  })));
  assert.deepEqual(records, original);
  assert.equal(Object.isFrozen(records), false);
});

test('preserves local zero, false, empty strings, whitespace, and empty specifications', () => {
  const record = {
    id: 'zero',
    name: ' Name ',
    brand: '',
    category: ' ',
    description: '',
    price: 0,
    rating: 0,
    availability: false,
    image: '',
    specifications: {},
  };
  assert.deepEqual(normalizeLocalCatalogue([record], localBase), [{ ...record, sourceCurrency: 'USD' }]);
  assert.equal(normalizeLocalCatalogue([{ ...record, image: ' ' }], localBase)[0].image, ' ');
});

test('preserves the exact relative and absolute image destinations used by both blocks', () => {
  const images = [
    './images/a.png', '../icons/a.png', '/media/a.png', 'a b.png?size=2#preview',
    'https://cdn.example.com/a.png', 'http://cdn.example.com/a.png', '//cdn.example.com/a.png',
  ];
  images.forEach((image) => {
    const [product] = normalizeLocalCatalogue([{ id: 'image', name: 'Image', image }], localBase);
    const expected = new URL(image, localBase).href;
    assert.equal(product.image, expected);
    assert.equal(new URL(product.image, localBase).href, expected);
  });
  const [product] = normalizeLocalCatalogue([{ id: 'default', name: 'Default', image: './a.png' }]);
  const defaultBase = new URL('../data/products.json', import.meta.url);
  assert.equal(product.image, new URL('./a.png', defaultBase).href);
});

test('preserves the blocks blank-image behavior for missing, nullable and whitespace values', () => {
  [undefined, null, '', ' ', '\t\n'].forEach((image) => {
    const [product] = normalizeLocalCatalogue([{ id: 'blank', name: 'Blank', image }], localBase);
    if (image == null) assert.equal('image' in product, false);
    else assert.equal(product.image, image);
    assert.equal(Boolean(product.image?.trim()), false);
  });
});

test('omits local null/undefined values and unmodeled extensions without filling missing fields', () => {
  const product = normalizeLocalCatalogue([{
    id: 'minimal',
    name: 'Minimal',
    brand: null,
    category: undefined,
    price: null,
    rating: null,
    image: null,
    availability: null,
    specifications: null,
    metadata: { ignored: true },
  }], localBase)[0];
  assert.deepEqual(product, { id: 'minimal', name: 'Minimal', sourceCurrency: 'USD' });
});

test('normalizes API identities, values, media and useful comparison specifications', () => {
  const record = {
    id: 42,
    title: 'Product',
    brand: 'Brand',
    category: 'Category',
    description: 'Description',
    price: 10,
    rating: 4.5,
    stock: 2,
    discountPercentage: 20,
    thumbnail: '/thumb.png',
    images: ['/one.png', './two.png'],
    sku: 'SKU-42',
    warrantyInformation: '1 year',
    shippingInformation: '3 days',
    returnPolicy: '30 days',
    minimumOrderQuantity: 2,
    weight: 5,
    dimensions: { width: 4 },
    reviews: [{ reviewerEmail: 'private@example.com' }],
    meta: { barcode: 'private' },
  };
  assert.deepEqual(normalizeDummyJSONCatalogue(envelope([record])), [{
    id: '42',
    name: 'Product',
    sourceCurrency: 'USD',
    brand: 'Brand',
    category: 'Category',
    description: 'Description',
    price: 10,
    rating: 4.5,
    stock: 2,
    availability: true,
    discountPercentage: 20,
    image: 'https://dummyjson.com/thumb.png',
    images: ['https://dummyjson.com/one.png', 'https://dummyjson.com/two.png'],
    specifications: {
      SKU: 'SKU-42',
      Warranty: '1 year',
      Shipping: '3 days',
      'Return policy': '30 days',
      'Minimum order quantity': '2',
    },
  }]);
});

test('preserves API zero/empty values and derives false availability only from valid stock', () => {
  assert.deepEqual(normalizeDummyJSONCatalogue(envelope([{
    id: 1,
    title: 'Zero',
    brand: '',
    category: '',
    description: '',
    price: 0,
    rating: 0,
    stock: 0,
    discountPercentage: 0,
    availabilityStatus: 'In Stock',
    availability: true,
  }])), [{
    id: '1',
    name: 'Zero',
    sourceCurrency: 'USD',
    brand: '',
    category: '',
    description: '',
    price: 0,
    rating: 0,
    stock: 0,
    discountPercentage: 0,
    availability: false,
  }]);
});

test('omits invalid optional API fields without dropping the product or fabricating values', () => {
  const product = normalizeDummyJSONCatalogue(envelope([{
    id: 1,
    title: 'Minimal',
    brand: 2,
    category: [],
    description: null,
    price: '10',
    rating: 6,
    stock: -1,
    discountPercentage: 101,
    thumbnail: scriptImage,
    images: 'not an array',
    sku: ' ',
    warrantyInformation: false,
    shippingInformation: {},
    returnPolicy: '',
    minimumOrderQuantity: 0,
  }]))[0];
  assert.deepEqual(product, { id: '1', name: 'Minimal', sourceCurrency: 'USD' });
  [NaN, Infinity, -1, '0', null, undefined].forEach((value) => {
    const result = normalizeDummyJSONCatalogue(envelope([{
      id: 1, title: 'Numeric', price: value, rating: value, stock: value, discountPercentage: value,
    }]))[0];
    assert.deepEqual(result, { id: '1', name: 'Numeric', sourceCurrency: 'USD' });
  });
  [0.5, Number.MAX_SAFE_INTEGER + 1].forEach((stock) => {
    const [stockProduct] = normalizeDummyJSONCatalogue(envelope([{ id: 1, title: 'Stock', stock }]));
    assert.equal('availability' in stockProduct, false);
  });
});

test('resolves safe media, drops unsafe API entries, and falls back to the first valid image', () => {
  const response = envelope([{
    id: 1,
    title: 'Images',
    thumbnail: 'data:image/png;base64,abc',
    images: [scriptImage, null, 3, '', 'file:///secret.png', 'ftp://example.com/a', './safe.png', '//cdn.example.com/a.png'],
  }]);
  const product = normalizeDummyJSONCatalogue(response, 'https://example.com/api/products')[0];
  assert.deepEqual(product.images, ['https://example.com/api/safe.png', 'https://cdn.example.com/a.png']);
  assert.equal(product.image, product.images[0]);
  assert.equal(normalizeLocalCatalogue([{ id: '1', name: 'Local', image: '../icons/a.png' }], localBase)[0].image, 'https://example.com/icons/a.png');
  assert.equal(normalizeLocalCatalogue([{ id: '1', name: 'Local', image: './a.png' }], 'file:///catalogue/products.json')[0].image, 'file:///catalogue/a.png');
});

test('rejects unsafe local image destinations and invalid base URL protocols', () => {
  [scriptImage, 'data:image/png;base64,abc', 'ftp://example.com/a', 'file:///secret.png', 'https://[invalid'].forEach((image) => {
    rejects(() => normalizeLocalCatalogue([{ id: '1', name: 'Local', image }], localBase), 'Local', /image/);
  });
  ['not a URL', 'data:text/plain,hello', 'ftp://example.com/base'].forEach((base) => {
    rejects(() => normalizeLocalCatalogue([], base), 'Local', /base URL/);
    rejects(() => normalizeDummyJSONCatalogue(envelope([]), base), 'DummyJSON', /base URL/);
  });
  rejects(() => normalizeDummyJSONCatalogue(envelope([]), 'file:///products.json'), 'DummyJSON', /protocol/);
});

test('rejects invalid local structures, records, required fields, and optional field values', () => {
  [null, {}, 'products', 1].forEach((records) => rejects(() => normalizeLocalCatalogue(records), 'Local', /array/));
  const invalidRecords = [
    null, [], 'record', {}, { id: '1' }, { id: 1, name: 'Name' },
    { id: '', name: 'Name' }, { id: ' 1', name: 'Name' }, { id: '1 ', name: 'Name' },
    { id: '1', name: ' ' }, { id: '1', name: 2 },
    ...[{ brand: 1 }, { category: [] }, { description: false }, { image: 1 },
      { price: -1 }, { price: '1' }, { price: Infinity }, { rating: 6 }, { rating: NaN },
      { availability: 1 }, { specifications: [] }, { specifications: { RAM: 16 } }]
      .map((fields) => ({ id: 'invalid', name: 'Invalid', ...fields })),
  ];
  invalidRecords.forEach((record) => rejects(() => normalizeLocalCatalogue([{ id: 'valid', name: 'Valid' }, record]), 'Local', /product 2/));
  rejects(() => normalizeLocalCatalogue(new Array(1)), 'Local', /product 1/);
});

test('rejects missing or invalid API required fields without returning partial results', () => {
  const invalidRecords = [
    null, [], 'record', {}, { id: 1 }, { id: '1', title: 'Name' },
    ...[0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1].map((id) => ({ id, title: 'Name' })),
    { id: 2, title: '' }, { id: 2, title: ' ' }, { id: 2, title: null },
  ];
  invalidRecords.forEach((record) => rejects(() => normalizeDummyJSONCatalogue(envelope([{ id: 3, title: 'Valid' }, record])), 'DummyJSON', /product 2/));
  rejects(() => normalizeDummyJSONCatalogue(envelope(new Array(1))), 'DummyJSON', /product 1/);
});

test('rejects duplicate local and normalized API IDs', () => {
  rejects(() => normalizeLocalCatalogue([{ id: 'same', name: 'First' }, { id: 'same', name: 'Second' }]), 'Local', /duplicate id/);
  rejects(() => normalizeDummyJSONCatalogue(envelope([{ id: 1, title: 'First' }, { id: 1, title: 'Second' }])), 'DummyJSON', /duplicate id/);
});

test('validates API envelope structure and nonnegative safe-integer metadata', () => {
  [null, [], 'response', {}, { products: null }, { products: {} }].forEach((response) => {
    rejects(() => normalizeDummyJSONCatalogue(response), 'DummyJSON', /response object/);
  });
  ['total', 'skip', 'limit'].forEach((field) => {
    [undefined, null, '0', -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1].forEach((value) => {
      rejects(() => normalizeDummyJSONCatalogue(envelope([], { [field]: value })), 'DummyJSON', /safe integers/);
    });
  });
});

test('rejects incomplete responses and accepts zero or nonzero returned limits', () => {
  const records = [{ id: 1, title: 'First' }, { id: 2, title: 'Second' }];
  [0, 2, 30].forEach((limit) => assert.equal(
    normalizeDummyJSONCatalogue(envelope(records, { limit })).length,
    2,
  ));
  [{ total: 3 }, { total: 1 }, { skip: 1 }, { products: [], total: 1 }].forEach((metadata) => {
    rejects(() => normalizeDummyJSONCatalogue(envelope(records, metadata)), 'DummyJSON', /incomplete/);
  });
  rejects(() => normalizeDummyJSONCatalogue(envelope(records, { limit: 1 })), 'DummyJSON', /limit/);
});

test('accepts empty complete catalogues and returns frozen arrays', () => {
  const local = normalizeLocalCatalogue([]);
  assert.deepEqual(local, []);
  assert.ok(Object.isFrozen(local));
  [0, 1, 30].forEach((limit) => {
    const api = normalizeDummyJSONCatalogue(envelope([], { limit }));
    assert.deepEqual(api, []);
    assert.ok(Object.isFrozen(api));
  });
});

test('returns deterministic detached frozen output without mutating or freezing inputs', () => {
  const local = [{ id: '1', name: 'Local', specifications: { RAM: '', toString: 'Value' } }];
  const api = envelope([{
    id: 1, title: 'API', images: ['/a.png'], sku: 'SKU',
  }]);
  const localBefore = structuredClone(local);
  const apiBefore = structuredClone(api);
  const products = normalizeLocalCatalogue(local, localBase);
  const apiProducts = normalizeDummyJSONCatalogue(api, apiBase);
  assert.deepEqual(products, normalizeLocalCatalogue(local, localBase));
  assert.deepEqual(apiProducts, normalizeDummyJSONCatalogue(api, apiBase));
  assert.deepEqual(local, localBefore);
  assert.deepEqual(api, apiBefore);
  assert.notEqual(products[0], local[0]);
  assert.notEqual(products[0].specifications, local[0].specifications);
  assert.ok(Object.isFrozen(products[0]));
  assert.ok(Object.isFrozen(products[0].specifications));
  assert.ok(Object.isFrozen(apiProducts[0]));
  assert.ok(Object.isFrozen(apiProducts[0].images));
  assert.ok(Object.isFrozen(apiProducts[0].specifications));
  assert.equal(Object.isFrozen(local[0].specifications), false);
  assert.equal(Object.isFrozen(api.products[0].images), false);
  assert.throws(() => { products[0].name = 'Changed'; }, TypeError);
  assert.throws(() => { products[0].specifications.RAM = 'Changed'; }, TypeError);
  assert.throws(() => apiProducts[0].images.push('/b.png'), TypeError);
  local[0].specifications.RAM = 'Changed';
  api.products[0].images.push('/b.png');
  assert.equal(products[0].specifications.RAM, '');
  assert.equal(apiProducts[0].images.length, 1);
});

test('importing and running normalizers never requests products or other resources', async (context) => {
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => { throw new Error('No requests allowed'); });
  const moduleUrl = new URL('../scripts/services/product-normalizer.js?request-free', import.meta.url);
  const fresh = await import(moduleUrl.href);
  fresh.normalizeLocalCatalogue([{ id: '1', name: 'Local' }]);
  fresh.normalizeDummyJSONCatalogue(envelope([{ id: 1, title: 'API' }]));
  assert.equal(fetchMock.mock.callCount(), 0);
});
