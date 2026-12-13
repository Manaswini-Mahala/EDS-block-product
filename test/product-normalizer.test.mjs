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

test('Local stock is optional, a nonnegative safe integer, and independent of availability', () => {
  [0, 15, Number.MAX_SAFE_INTEGER].forEach((stock) => {
    const [product] = normalizeLocalCatalogue([{
      id: 'stock', name: 'Stock', stock, availability: false,
    }]);
    assert.equal(product.stock, stock);
    assert.equal(product.availability, false);
  });
  assert.equal(normalizeLocalCatalogue([{ id: 'unknown', name: 'Unknown' }])[0].stock, undefined);
  [-1, 1.5, '2', null, Infinity, Number.MAX_SAFE_INTEGER + 1].forEach((stock) => {
    assert.throws(() => normalizeLocalCatalogue([{ id: 'bad', name: 'Bad', stock }]), /stock/);
  });
});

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

test('structured highlights are validated, detached, frozen and API-first', () => {
  const entry = {
    key: 'ram', icon: 'memory', label: 'RAM', value: 'Supplied RAM',
  };
  const authored = { specificationHighlights: [entry], pdpContentProvenance: { kind: 'demonstration' } };
  const record = { id: 78, title: 'Provider fixture', specifications: { ignored: 'Not normalized' } };
  const [product] = normalizeDummyJSONCatalogue(envelope([record]), apiBase, { 78: authored });
  assert.deepEqual(product.specificationHighlights, [entry]);
  assert.notEqual(product.specificationHighlights[0], entry);
  assert(Object.isFrozen(product.specificationHighlights));
  assert(Object.isFrozen(product.specificationHighlights[0]));
  assert.equal(Object.isFrozen(entry), false);
  assert.equal(product.pdpContentProvenance.kind, 'demonstration');
  const providerEntry = { ...entry, value: 'Provider RAM' };
  const [provider] = normalizeDummyJSONCatalogue(envelope([
    { ...record, specificationHighlights: [providerEntry] },
  ]), apiBase, { 78: authored });
  assert.deepEqual(provider.specificationHighlights, [providerEntry]);
  const [empty] = normalizeDummyJSONCatalogue(envelope([
    { ...record, specificationHighlights: [] },
  ]), apiBase, { 78: authored });
  assert.deepEqual(empty.specificationHighlights, []);
  const [local] = normalizeLocalCatalogue([{ id: 'local', name: 'Local', ...authored }], localBase);
  assert.deepEqual(local.specificationHighlights, [entry]);
  assert.equal(normalizeLocalCatalogue([{ id: 'none', name: 'None' }], localBase)[0]
    .specificationHighlights, undefined);
});

test('structured highlights reject malformed authored entries, including losing values', () => {
  const valid = {
    key: 'ram', icon: 'memory', label: 'RAM', value: 'Supplied RAM',
  };
  const missing = ['key', 'icon', 'label', 'value'].map((field) => {
    const entry = { ...valid };
    delete entry[field];
    return [entry];
  });
  const invalid = [
    {}, 'invalid', [null], new Array(1), ...missing,
    [{ ...valid, label: ' ' }], [{ ...valid, value: '' }], [{ ...valid, key: ' ram' }],
    [{ ...valid, icon: 'unknown' }], [{ ...valid, icon: '<svg>' }],
    [{ ...valid, extra: 'forbidden' }], [valid, { ...valid }],
    Array.from({ length: 5 }, (unused, index) => ({ ...valid, key: `key-${index}` })),
  ];
  invalid.forEach((specificationHighlights) => {
    const authored = { specificationHighlights };
    rejects(() => normalizeDummyJSONCatalogue(envelope([
      { id: 78, title: 'Provider', specificationHighlights: [valid] },
    ]), apiBase, { 78: authored }), 'DummyJSON', /specificationHighlights/);
    rejects(
      () => normalizeLocalCatalogue([{ id: 'local', name: 'Local', ...authored }], localBase),
      'Local',
      /specificationHighlights/,
    );
    const [provider] = normalizeDummyJSONCatalogue(envelope([
      { id: 78, title: 'Provider', specificationHighlights },
    ]), apiBase);
    assert.equal(provider.specificationHighlights, undefined);
  });
});

test('normalizes Local catalogue defaults without mutating authored values or image destinations', async () => {
  const base = new URL('../data/products.json', import.meta.url);
  const records = JSON.parse(await readFile(base, 'utf8'));
  const original = structuredClone(records);
  const products = normalizeLocalCatalogue(records, base);
  assert.equal(products.length, records.length);
  records.forEach((record, index) => {
    const product = products[index];
    assert.equal(product.id, record.id);
    assert.equal(product.name, record.name);
    assert.equal(product.price, record.price);
    assert.equal(product.sourceCurrency, 'USD');
    assert.equal(product.image, new URL(record.image, base).href);
    assert.equal(product.variantGroups?.length, 1);
    assert.equal(product.variantGroups?.[0].defaultVariantId, `${record.id.toLowerCase()}-ram-8gb`);
    assert.equal(product.specifications.ram, '8GB');
    assert.equal(product.sku, `${record.id}-RAM8`);
    assert.equal(product.availability, record.availability);
    assert.equal(product.stock, record.stock);
    assert.equal(Object.isFrozen(product.variantGroups?.[0].options[0]), true);
  });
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
    delivery: { text: '3 days' },
    warranty: '1 year',
    returnPolicy: '30 days',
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

test('rejects blank or malformed Local and enrichment policies but omits invalid API policies', () => {
  const invalidPolicies = ['', ' ', '\t\r\n', false, 0, [], {}, Object('policy')];
  ['warranty', 'returnPolicy'].forEach((field) => {
    invalidPolicies.forEach((value) => {
      rejects(() => normalizeLocalCatalogue([
        { id: 'policy', name: 'Policy', [field]: value },
      ], localBase), 'Local', new RegExp(field));
      rejects(() => normalizeDummyJSONCatalogue(envelope([{ id: 1, title: 'Policy' }]), apiBase, { 1: { [field]: value } }), 'DummyJSON', new RegExp(`enrichment ${field}`));
    });
  });
  [...invalidPolicies, null, undefined].forEach((value) => {
    const [product] = normalizeDummyJSONCatalogue(envelope([{
      id: 1, title: 'Policy', warrantyInformation: value, returnPolicy: value,
    }]));
    assert.deepEqual(product, { id: '1', name: 'Policy', sourceCurrency: 'USD' });
  });
});

test('absent and null policies remain optional while valid strings retain exact values', () => {
  [null, undefined].forEach((value) => {
    assert.deepEqual(normalizeLocalCatalogue([{
      id: 'policy', name: 'Policy', warranty: value, returnPolicy: value,
    }], localBase), [{ id: 'policy', name: 'Policy', sourceCurrency: 'USD' }]);
    assert.deepEqual(normalizeDummyJSONCatalogue(
      envelope([{ id: 1, title: 'Policy' }]),
      apiBase,
      { 1: { warranty: value, returnPolicy: value } },
    ), [{ id: '1', name: 'Policy', sourceCurrency: 'USD' }]);
  });
  const policies = { warranty: ' 1 year ', returnPolicy: '30 days' };
  assert.deepEqual(normalizeLocalCatalogue([
    { id: 'policy', name: 'Policy', ...policies },
  ], localBase), [{
    id: 'policy', name: 'Policy', sourceCurrency: 'USD', ...policies,
  }]);
  const [product] = normalizeDummyJSONCatalogue(envelope([{
    id: 1, title: 'Policy', warrantyInformation: policies.warranty, returnPolicy: policies.returnPolicy,
  }]));
  assert.deepEqual(product, {
    id: '1',
    name: 'Policy',
    sourceCurrency: 'USD',
    ...policies,
    specifications: { Warranty: policies.warranty, 'Return policy': policies.returnPolicy },
  });
});

test('supplementary policies preserve canonical API fields and reject protected overrides', () => {
  const response = envelope([{
    id: 1,
    title: 'Canonical',
    price: 0,
    stock: 0,
    rating: 0,
    warrantyInformation: 'Provider warranty',
    returnPolicy: 'Provider returns',
  }]);
  const original = structuredClone(response);
  const canonical = normalizeDummyJSONCatalogue(response, apiBase);
  assert.deepEqual(normalizeDummyJSONCatalogue(response, apiBase, {
    1: { warranty: 'Supplementary warranty', returnPolicy: 'Supplementary returns' },
  }), canonical);
  Object.entries({
    id: '2',
    name: 'Replacement',
    title: 'Replacement',
    price: 100,
    stock: 5,
    availability: true,
    sourceCurrency: 'EUR',
  }).forEach(([field, value]) => {
    rejects(() => normalizeDummyJSONCatalogue(response, apiBase, {
      1: { [field]: value },
    }), 'DummyJSON', /forbidden enrichment field/);
  });
  assert.deepEqual(response, original);
});

test('trusted explicit original prices survive Local, provider and curated enrichment normalization', () => {
  const localRecord = {
    id: '001', name: 'Local pricing fixture', price: 80, originalPrice: 100, discountPercentage: 20,
  };
  const providerRecord = {
    id: 1, title: 'Provider pricing fixture', price: 80, originalPrice: 100, discountPercentage: 20,
  };
  const [local] = normalizeLocalCatalogue([localRecord], localBase);
  const [provider] = normalizeDummyJSONCatalogue(envelope([providerRecord]), apiBase, {
    1: { originalPrice: 120 },
  });
  const { originalPrice, ...missingOriginal } = providerRecord;
  const curated = {
    originalPrice,
    pdpContentProvenance: { kind: 'provider', source: 'Curated pricing test fixture' },
  };
  const [enriched] = normalizeDummyJSONCatalogue(
    envelope([missingOriginal]),
    apiBase,
    { 1: curated },
  );
  [local, provider, enriched].forEach((product) => {
    assert.equal(product.price, 80);
    assert.equal(product.originalPrice, 100);
    assert.equal(product.discountPercentage, 20);
    assert.equal(product.sourceCurrency, 'USD');
    assert(Object.isFrozen(product));
  });
  assert.equal(local.id, '001');
  assert.equal(provider.id, '1');
  assert.equal(enriched.id, '1');
  assert.equal(enriched.pdpContentProvenance.source, curated.pdpContentProvenance.source);
  assert.equal(Object.hasOwn(missingOriginal, 'originalPrice'), false);
  assert.equal(localRecord.originalPrice, 100);
  assert.equal(providerRecord.originalPrice, 100);
});

test('discount percentage alone never creates an original price for either source', () => {
  const [local] = normalizeLocalCatalogue([
    {
      id: '001', name: 'Local percentage fixture', price: 80, discountPercentage: 20,
    },
  ], localBase);
  const [provider] = normalizeDummyJSONCatalogue(envelope([
    {
      id: 1, title: 'Provider percentage fixture', price: 80, discountPercentage: 20,
    },
  ]), apiBase);
  [local, provider].forEach((product) => {
    assert.equal(product.discountPercentage, 20);
    assert.equal(Object.hasOwn(product, 'originalPrice'), false);
    assert.equal(product.price, 80);
    assert.equal(product.sourceCurrency, 'USD');
  });
});

test('invalid original prices reject authored data and are omitted from provider data', () => {
  [-1, NaN, Infinity, '100', 79].forEach((originalPrice) => {
    rejects(() => normalizeLocalCatalogue([
      {
        id: '001', name: 'Invalid Local fixture', price: 80, originalPrice,
      },
    ], localBase), 'Local', /originalPrice/);
    const [provider] = normalizeDummyJSONCatalogue(envelope([
      {
        id: 1, title: 'Invalid provider fixture', price: 80, originalPrice,
      },
    ]), apiBase);
    assert.equal(Object.hasOwn(provider, 'originalPrice'), false);
    rejects(() => normalizeDummyJSONCatalogue(envelope([
      { id: 1, title: 'Invalid curated fixture', price: 80 },
    ]), apiBase, { 1: { originalPrice } }), 'DummyJSON', /enrichment originalPrice/);
  });
});

test('API-first enrichment validates losing values independently and effective price relationships', () => {
  const response = envelope([{
    id: 1,
    title: 'Canonical',
    brand: '',
    description: '',
    price: 80,
    originalPrice: 100,
    discountPercentage: 20,
    stock: 0,
    rating: 0,
    reviewCount: 0,
    images: ['./provider.png'],
    warrantyInformation: 'Provider warranty',
    reviews: [{
      rating: 0, comment: 'Provider sample', reviewerName: '', date: '2025-01-01T00:00:00.000Z',
    }],
  }]);
  const canonical = normalizeDummyJSONCatalogue(response, apiBase);
  assert.deepEqual(normalizeDummyJSONCatalogue(response, apiBase, {
    1: {
      originalPrice: 0,
      reviewCount: 4,
      images: ['https://example.com/supplementary.png'],
      warranty: 'Other warranty',
      reviews: [{ rating: 5, comment: 'Other sample', demonstration: true }],
    },
  }), canonical);
  assert.equal(canonical[0].reviewCount, 0);
  assert.equal(canonical[0].brand, '');
  assert.equal(canonical[0].description, '');
  assert.equal(canonical[0].rating, 0);
  assert.equal(canonical[0].availability, false);
  rejects(() => normalizeDummyJSONCatalogue(response, apiBase, {
    1: { originalPrice: -1 },
  }), 'DummyJSON', /enrichment originalPrice/);
  const missingOriginal = envelope([{
    id: 1, title: 'Price', price: 80, discountPercentage: 20,
  }]);
  assert.equal(normalizeDummyJSONCatalogue(missingOriginal, apiBase, {
    1: { originalPrice: 100 },
  })[0].originalPrice, 100);
  [0, 90, 120].forEach((originalPrice) => {
    rejects(() => normalizeDummyJSONCatalogue(missingOriginal, apiBase, {
      1: { originalPrice },
    }), 'DummyJSON', /enrichment originalPrice/);
  });
  ['brand', 'description', 'image', 'rating', 'category', 'discountPercentage'].forEach((field) => {
    rejects(() => normalizeDummyJSONCatalogue(response, apiBase, {
      1: { [field]: null },
    }), 'DummyJSON', /forbidden enrichment field/);
  });
});

test('explicitly empty API arrays and zero values are not replaced by enrichment', () => {
  const response = envelope([{
    id: 1,
    title: 'Empty collections',
    price: 0,
    rating: 0,
    stock: 0,
    discountPercentage: 0,
    originalPrice: 0,
    reviewCount: 0,
    images: [],
    reviews: [],
  }]);
  const canonical = normalizeDummyJSONCatalogue(response, apiBase);
  const products = normalizeDummyJSONCatalogue(response, apiBase, {
    1: {
      originalPrice: 100,
      reviewCount: 10,
      images: ['https://example.com/other.png'],
      reviews: [{ rating: 5, comment: 'Sample', demonstration: true }],
    },
  });
  assert.deepEqual(products, canonical);
  assert.deepEqual(products[0].images, []);
  assert.deepEqual(products[0].reviews, []);
  assert.equal(products[0].originalPrice, 0);
  assert.equal(products[0].reviewCount, 0);
  assert.equal(products[0].discountPercentage, 0);
  assert.equal(products[0].price, 0);
});

test('enrichment fills missing fields, retains empty values and appends only missing specification keys', () => {
  const response = envelope([{
    id: 1, title: 'Specifications', sku: 'API SKU', warrantyInformation: 'API warranty',
  }]);
  const entry = {
    subtitle: '',
    badge: '',
    highlights: [],
    images: [],
    reviews: [],
    reviewCount: 0,
    qAndA: [],
    relatedProductIds: [],
    delivery: { text: 'Demonstration delivery information' },
    specifications: {
      Added: 'Supplementary', Warranty: 'Not API', SKU: 'Not API', Last: 'Last value',
    },
    specificationHighlightKeys: ['Added', 'SKU', 'Unknown'],
  };
  const [product] = normalizeDummyJSONCatalogue(response, apiBase, { 1: entry });
  ['subtitle', 'badge', 'highlights', 'images', 'reviews', 'reviewCount', 'qAndA', 'relatedProductIds'].forEach((field) => {
    assert.deepEqual(product[field], entry[field]);
  });
  assert.deepEqual(product.delivery, entry.delivery);
  assert.deepEqual(Object.entries(product.specifications), [
    ['SKU', 'API SKU'], ['Warranty', 'API warranty'], ['Added', 'Supplementary'], ['Last', 'Last value'],
  ]);
  assert.deepEqual(product.specificationHighlightKeys, ['Added', 'SKU']);
  assert.deepEqual(normalizeDummyJSONCatalogue(response, apiBase, {
    1: { subtitle: null, images: undefined, specifications: null },
  }), normalizeDummyJSONCatalogue(response, apiBase));
});

test('provenance rejects coercible and unsupported kinds for Local and matched enrichment', () => {
  [null, undefined, 0, true, '', ' ', 'verified', ['provider'], Object('provider'),
    { toString: () => 'provider' }].forEach((kind) => {
    const pdpContentProvenance = { kind };
    rejects(
      () => normalizeLocalCatalogue([{ id: '1', name: 'Local', pdpContentProvenance }], localBase),
      'Local',
      /pdpContentProvenance/,
    );
    rejects(() => normalizeDummyJSONCatalogue(
      envelope([{ id: 1, title: 'API' }]),
      apiBase,
      { 1: { pdpContentProvenance } },
    ), 'DummyJSON', /enrichment pdpContentProvenance/);
  });
  ['provider', 'demonstration'].forEach((kind) => {
    assert.equal(normalizeDummyJSONCatalogue(
      envelope([{ id: 1, title: 'API' }]),
      apiBase,
      { 1: { pdpContentProvenance: { kind } } },
    )[0].pdpContentProvenance.kind, kind);
  });
});

test('enrichment reconciles exact related references without adding products', () => {
  const response = envelope([{ id: 1, title: 'One' }, { id: 2, title: 'Two' }]);
  const products = normalizeDummyJSONCatalogue(response, apiBase, {
    1: { relatedProductIds: ['2', '02', 'missing'] },
    '01': { subtitle: 'Not matched' },
    missing: { subtitle: 'Not created' },
  });
  assert.deepEqual(products.map((product) => product.id), ['1', '2']);
  assert.deepEqual(products[0].relatedProductIds, ['2']);
  assert.equal('subtitle' in products[0], false);
  [['2', '2'], ['1'], [''], [' '], [' 2'], ['2 '], [2]].forEach((relatedProductIds) => {
    rejects(
      () => normalizeDummyJSONCatalogue(response, apiBase, { 1: { relatedProductIds } }),
      'DummyJSON',
      /enrichment relatedProductIds/,
    );
  });
});

test('enrichment detaches and freezes nested content without retaining private review metadata', () => {
  const response = envelope([{ id: 1, title: 'One' }, { id: 2, title: 'Two' }]);
  const entry = {
    highlights: ['Demonstration'],
    images: ['./image.png'],
    media360: { frames: ['./frame.png'] },
    reviews: [{
      rating: 0, comment: 'Sample', demonstration: true, reviewerEmail: 'private@example.com',
    }],
    qAndA: [{ question: 'Sample question', answer: 'Sample answer', demonstration: true }],
    support: { text: 'Sample support', links: [{ label: 'Support', url: './support' }] },
    delivery: { text: 'Sample delivery' },
    relatedProductIds: ['2', 'missing'],
    specifications: { Sample: 'Sample value' },
    specificationHighlightKeys: ['Sample'],
    pdpContentProvenance: { kind: 'demonstration', source: 'Example configuration' },
  };
  const enrichment = { 1: entry };
  const originalResponse = structuredClone(response);
  const originalEnrichment = structuredClone(enrichment);
  const [product] = normalizeDummyJSONCatalogue(response, apiBase, enrichment, 'https://example.com/config/enrichment.js');
  assert.equal(product.media360.frames[0], 'https://example.com/config/frame.png');
  assert.equal(product.support.links[0].url, 'https://example.com/config/support');
  assert.equal('reviewerEmail' in product.reviews[0], false);
  const checkFrozen = (value) => {
    if (value !== null && typeof value === 'object') {
      assert.equal(Object.isFrozen(value), true);
      Object.values(value).forEach(checkFrozen);
    }
  };
  checkFrozen(product);
  Object.keys(entry).forEach((field) => assert.notEqual(product[field], entry[field]));
  assert.throws(() => { product.reviews[0].rating = 5; }, TypeError);
  assert.throws(() => { product.media360.frames.push('other'); }, TypeError);
  assert.deepEqual(response, originalResponse);
  assert.deepEqual(enrichment, originalEnrichment);
  entry.highlights.push('Later change');
  assert.deepEqual(product.highlights, ['Demonstration']);
  [null, [], { images: [scriptImage] },
    { support: { links: [{ label: 'Bad', url: 'https://user:secret@example.com' }] } },
    { reviewCount: -1 }, { reviews: [{ rating: 6, comment: 'Bad' }] }].forEach((invalidEntry) => {
    rejects(
      () => normalizeDummyJSONCatalogue(response, apiBase, { 1: invalidEntry }),
      'DummyJSON',
      /invalid enrichment/,
    );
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
