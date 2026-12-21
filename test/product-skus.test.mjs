/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeLocalCatalogue, normalizeDummyJSONCatalogue } from '../scripts/services/product-normalizer.js';
import {
  variantDefinitionError, normalizeProductVariants, resolveDefaultVariantSelections,
  findMatchingSkus, selectCompatibleVariantOptions, resolveSelectedSku,
  resolveEffectiveProduct, selectSkuAvailability, variantSelectionSummary, resolveProductVariant,
  updateVariantSelections,
} from '../scripts/selectors/product-variant-selectors.js';

const baseUrl = new URL('https://store.test/data/products.json');
const base = {
  id: 'shirt',
  name: 'Synthetic shirt',
  sourceCurrency: 'USD',
  price: 20,
  originalPrice: 25,
  discountPercentage: 20,
  stock: 9,
  availability: true,
  description: 'Product description',
  image: 'https://store.test/base.jpg',
  images: ['https://store.test/base.jpg'],
  media360: { frames: ['https://store.test/base-frame.jpg'] },
  specifications: { material: 'Cotton', fit: 'Regular' },
  specificationHighlights: [{
    key: 'fit', icon: 'information', label: 'Fit', value: 'Regular',
  }],
};

function definition() {
  return {
    groups: [
      {
        id: 'color',
        label: 'Color',
        options: [
          { id: 'red', label: 'Red', presentation: { kind: 'color', value: '#f00' } },
          { id: 'blue', label: 'Blue', presentation: { kind: 'image', src: './blue.jpg' } },
        ],
      },
      {
        id: 'size',
        label: 'Size',
        options: [
          { id: 'small', label: 'S', presentation: { kind: 'text' } },
          { id: 'large', label: 'L' }, { id: 'extra', label: 'XL' },
        ],
      },
    ],
    skus: [
      {
        id: 'red-small', sku: 'SHIRT-R-S', selections: { color: 'red', size: 'small' }, overrides: {},
      },
      {
        id: 'red-large',
        sku: 'SHIRT-R-L',
        selections: { color: 'red', size: 'large' },
        overrides: {
          price: 24,
          originalPrice: null,
          discountPercentage: null,
          description: 'Large red description',
          subtitle: 'Large',
          specifications: { fit: 'Loose', exclusive: 'Only this SKU' },
          highlights: ['Large red highlight'],
          media: { images: ['./red-large.jpg'], media360: { frames: ['./red-frame.jpg'] } },
        },
      },
      {
        id: 'blue-small',
        sku: 'SHIRT-B-S',
        selections: { color: 'blue', size: 'small' },
        overrides: { availability: false },
      },
    ],
    defaultSkuId: 'red-small',
    inventory: 'shared',
  };
}

const normalize = (variants = definition()) => (
  normalizeLocalCatalogue([{ ...base, variants }], baseUrl)[0]
);

test('conflict clearing retains compatible prior choices in configured group order', () => {
  const variants = {
    groups: ['a', 'b', 'c'].map((id) => ({
      id, label: id, options: [0, 1].map((value) => ({ id: `${id}${value}`, label: `${value}` })),
    })),
    skus: [
      { a: 'a0', b: 'b0', c: 'c0' },
      { a: 'a0', b: 'b1', c: 'c1' },
      { a: 'a1', b: 'b0', c: 'c1' },
    ].map((selections, index) => ({
      id: `sku${index}`, sku: `MERCHANT-${index}`, selections, overrides: {},
    })),
    defaultSkuId: 'sku0',
    inventory: 'shared',
  };
  const [product] = normalizeLocalCatalogue([{
    id: 'three', name: 'Three groups', price: 5, variants,
  }], baseUrl);
  const current = resolveDefaultVariantSelections(product);
  const selected = updateVariantSelections(product, current, 'c', 'c1');
  assert.deepEqual(selected, { c: 'c1', a: 'a0' });
  assert.equal(Object.isFrozen(selected), true);
  assert.deepEqual(current, { a: 'a0', b: 'b0', c: 'c0' });
  assert.equal(resolveSelectedSku(product, selected), null);
  assert.equal(resolveSelectedSku(product, { ...selected, b: 'b1' }).id, 'sku1');
  assert.throws(() => updateVariantSelections(product, current, 'c', 'unknown'), RangeError);
});
test('plain products and legacy options retain their selector and identity contracts', () => {
  const [plain] = normalizeLocalCatalogue([{ id: 'plain', name: 'Plain', price: 3 }], baseUrl);
  assert.equal(plain.variants, undefined);
  assert.equal(resolveProductVariant(plain).product, plain);
  assert.deepEqual(resolveDefaultVariantSelections(plain), {});
  assert.deepEqual(findMatchingSkus(plain), []);
  assert.equal(resolveSelectedSku(plain, {}), null);
  assert.equal(variantSelectionSummary(plain), '');
  const groups = [{
    id: 'ram',
    label: 'RAM',
    defaultVariantId: 'ram8',
    provenance: 'demonstration',
    options: [
      {
        id: 'ram8', label: '8 GB', sku: 'MERCHANT-8', attributes: { ram: '8 GB' }, overrides: {},
      },
      {
        id: 'ram16',
        label: '16 GB',
        sku: 'MERCHANT-16',
        attributes: { ram: '16 GB' },
        overrides: { price: 30, specifications: { ram: '16 GB' } },
      },
    ],
  }];
  const [legacy] = normalizeLocalCatalogue([{
    id: 'legacy', name: 'Legacy', price: 20, stock: 4, variantGroups: groups,
  }], baseUrl);
  assert.equal(legacy.variants.inventory, 'shared');
  assert.equal(legacy.variants.legacy, true);
  assert.equal(legacy.variants.defaultSkuId, 'ram8');
  assert.deepEqual(legacy.variantGroups, groups);
  assert.notEqual(legacy.variantGroups, groups);
  assert.equal(Object.isFrozen(groups), false);
  assert.equal(Object.isFrozen(legacy.variantGroups[0].options[0].overrides), true);
  const alternate = resolveProductVariant(legacy, { ram: 'ram16', ignored: 'legacy-compatible' });
  assert.equal(alternate.product.sku, 'MERCHANT-16');
  assert.equal(alternate.product.price, 30);
  assert.equal(alternate.product.stock, 4);
  assert.equal(alternate.product.variantGroups, legacy.variantGroups);
  assert.deepEqual(alternate.selectedVariantIds, { ram: 'ram16' });
  assert.equal(resolveProductVariant(alternate.product).product.sku, 'MERCHANT-8');
  resolveProductVariant({
    id: 'raw', name: 'Raw legacy', sourceCurrency: 'USD', price: 20, variantGroups: groups,
  }, { ram: 'ram16' });
  assert.equal(Object.isFrozen(groups), false);
});

test('explicit sparse combinations resolve partial and complete selections without fabrication', () => {
  const product = normalize();
  assert.equal(product.variantGroups, undefined);
  assert.equal(product.variants.skus.length, 3);
  assert.equal(Object.isFrozen(product.variants.base.specifications), true);
  assert.deepEqual(resolveDefaultVariantSelections(product), { color: 'red', size: 'small' });
  assert.deepEqual(findMatchingSkus(product, { color: 'red' }).map((sku) => sku.id), ['red-small', 'red-large']);
  assert.equal(resolveSelectedSku(product, { color: 'red' }), null);
  assert.equal(resolveSelectedSku(product, { color: 'red', size: 'large' }).id, 'red-large');
  assert.equal(resolveSelectedSku(product, { color: 'blue', size: 'large' }), null);
  assert.deepEqual(findMatchingSkus(product, { size: 'extra' }), []);
  assert.equal(variantSelectionSummary(product, { size: 'large', color: 'red' }), 'Color: Red / Size: L');
  assert.equal(variantSelectionSummary(product, { size: 'large' }), 'Size: L');
  assert.throws(() => findMatchingSkus(product, { unknown: 'red' }), RangeError);
  assert.throws(() => resolveSelectedSku(product, { color: 'missing' }), RangeError);
});

test('compatibility separates unavailable SKUs from nonexistent configurations', () => {
  const product = normalize();
  const statuses = selectCompatibleVariantOptions(product, { color: 'blue', size: 'small' });
  assert.deepEqual(statuses.size, [
    { id: 'small', compatible: true, available: false },
    { id: 'large', compatible: false, available: false },
    { id: 'extra', compatible: false, available: false },
  ]);
  assert.deepEqual(statuses.color, [
    { id: 'red', compatible: true, available: true },
    { id: 'blue', compatible: true, available: false },
  ]);
  assert.equal(resolveSelectedSku(product, { color: 'blue', size: 'small' }).id, 'blue-small');
  assert.equal(selectSkuAvailability(product, 'blue-small').available, false);
  assert.throws(() => selectSkuAvailability(product, 'missing'), RangeError);
  assert.equal(Object.isFrozen(statuses.size), true);
});

test('SKU inventory is explicit opt-in and does not change legacy shared stock ownership', () => {
  const variants = definition();
  variants.inventory = 'sku';
  variants.skus.forEach((sku, index) => { sku.overrides.stock = index === 1 ? 0 : 2; });
  const product = normalize(variants);
  assert.deepEqual(selectSkuAvailability(product, 'red-large'), { stock: 0, available: false });
  assert.equal(resolveSelectedSku(product, { color: 'red', size: 'large' }).id, 'red-large');
  assert.equal(resolveEffectiveProduct(product, 'red-large').stock, 0);
  assert.equal(resolveEffectiveProduct(product, 'red-small').stock, 2);
  delete variants.skus[0].overrides.stock;
  assert.equal(variantDefinitionError(variants, base, baseUrl), 'variants');
  variants.inventory = 'shared';
  assert.equal(variantDefinitionError(variants, base, baseUrl), 'variants');
  const shared = normalize();
  assert.equal(resolveEffectiveProduct({ ...shared, stock: 3 }, 'red-large').stock, 3);
  assert.equal(selectSkuAvailability({ ...shared, stock: 0 }, 'red-small').available, false);
});

test('effective product inheritance survives default-alternate-default and cross-SKU resolution', () => {
  const variants = definition();
  variants.skus[0].overrides = { subtitle: 'Default only', specifications: { defaultOnly: 'Default' } };
  const product = normalize(variants);
  const alternate = resolveEffectiveProduct(product, 'red-large');
  assert.equal(alternate.price, 24);
  assert.equal(alternate.originalPrice, undefined);
  assert.equal(alternate.discountPercentage, undefined);
  assert.equal(alternate.description, 'Large red description');
  assert.equal(alternate.specifications.fit, 'Loose');
  assert.equal(alternate.specifications.material, 'Cotton');
  assert.equal(alternate.specifications.defaultOnly, undefined);
  assert.equal(alternate.specificationHighlights[0].value, 'Loose');
  const blue = resolveEffectiveProduct(alternate, 'blue-small');
  assert.equal(blue.price, 20);
  assert.equal(blue.originalPrice, 25);
  assert.equal(blue.discountPercentage, 20);
  assert.equal(blue.subtitle, undefined);
  assert.equal(blue.specifications.exclusive, undefined);
  assert.equal(blue.specificationHighlights[0].value, 'Regular');
  assert.equal(blue.highlights, undefined);
  assert.equal(blue.description, 'Product description');
  const restored = resolveEffectiveProduct(blue, 'red-small');
  assert.deepEqual(restored, product);
  assert.equal(restored.variants, product.variants);
  assert.equal(base.specifications.fit, 'Regular');
  variants.skus[1].overrides.price = 999;
  assert.equal(resolveEffectiveProduct(product, 'red-large').price, 24);
});

test('validated SKU media replaces the bundle and omitted media restores product fallback', () => {
  const product = normalize();
  assert.equal(product.variants.groups[0].options[1].presentation.src, 'https://store.test/data/blue.jpg');
  const alternate = resolveEffectiveProduct(product, 'red-large');
  assert.equal(alternate.image, 'https://store.test/data/red-large.jpg');
  assert.deepEqual(alternate.images, ['https://store.test/data/red-large.jpg']);
  assert.deepEqual(alternate.media360.frames, ['https://store.test/data/red-frame.jpg']);
  const restored = resolveEffectiveProduct(alternate, 'red-small');
  assert.deepEqual(restored.images, base.images);
  assert.deepEqual(restored.media360, base.media360);
  const variants = definition();
  variants.skus[1].overrides.media = { image: './single.jpg' };
  const single = resolveEffectiveProduct(normalize(variants), 'red-large');
  assert.equal(single.image, 'https://store.test/data/single.jpg');
  assert.equal(single.images, undefined);
  assert.equal(single.media360, undefined);
});

test('duplicates, bad references, invalid defaults and financial relationships reject at the boundary', () => {
  const invalidCases = [
    (value) => { value.skus[1].id = value.skus[0].id; },
    (value) => { value.skus[1].selections = { size: 'small', color: 'red' }; },
    (value) => { value.defaultSkuId = 'missing'; },
    (value) => { value.skus[0].selections.color = 'missing'; },
    (value) => { delete value.skus[0].selections.size; },
    (value) => { value.skus[0].selections.extra = 'small'; },
    (value) => { value.groups[1].id = value.groups[0].id; },
    (value) => { value.groups[1].options[1].id = 'small'; },
    (value) => { value.skus[0].overrides.price = -1; },
    (value) => { value.skus[0].overrides.originalPrice = 19; },
    (value) => { value.skus[0].overrides.discountPercentage = 50; },
    (value) => { value.skus[0].overrides.availability = 'yes'; },
    (value) => { value.skus = []; },
  ];
  invalidCases.forEach((mutate, index) => {
    const variants = definition();
    mutate(variants);
    assert.equal(variantDefinitionError(variants, base, baseUrl), 'variants', `case ${index}`);
    assert.throws(() => normalize(variants), /variants/, `case ${index}`);
  });
  assert.throws(() => normalizeLocalCatalogue([{
    ...base, variants: definition(), variantGroups: [],
  }], baseUrl), /not both/);
});

test('unsafe identifiers, malformed presentation and unsafe or empty media are rejected', () => {
  const invalidCases = [
    (value) => { value.groups[0].id = '__proto__'; },
    (value) => { value.groups[0].options[0].id = 'constructor'; },
    (value) => { value.skus[0].id = 'prototype'; },
    (value) => { value.skus[0].id = ' bad '; },
    (value) => { value.skus[0].id = 'x'.repeat(81); },
    (value) => { value.groups[0].options[0].presentation.value = 'red;display:none'; },
    (value) => { value.groups[0].options[1].presentation.src = 'data:image/png;base64,AAAA'; },
    (value) => { value.groups[0].options[1].presentation.src = 'https://user:pass@store.test/image'; },
    (value) => { value.groups[0].options[0].presentation = { kind: 'video' }; },
    (value) => { value.groups[0].options[0].presentation = { kind: 'text', value: 'extra' }; },
    (value) => { value.skus[0].overrides.media = { image: 'data:image/png;base64,AAAA' }; },
    (value) => { value.skus[0].overrides.media = { images: [] }; },
    (value) => { value.skus[0].overrides.media = { media360: { frames: [] } }; },
    (value) => { value.skus[0].overrides.currency = 'INR'; },
    (value) => { delete value.groups[0].options[0]; },
  ];
  invalidCases.forEach((mutate, index) => {
    const variants = definition();
    mutate(variants);
    assert.equal(variantDefinitionError(variants, base, baseUrl), 'variants', `case ${index}`);
  });
});

test('new-format bounds accept four groups, fifty options and two hundred explicit SKUs', () => {
  const variants = {
    groups: Array.from({ length: 4 }, (_, index) => ({
      id: `group${index}`,
      label: `Group ${index}`,
      options: Array.from({ length: 50 }, (entry, option) => ({ id: `o${option}`, label: `${option}` })),
    })),
    skus: Array.from({ length: 200 }, (_, index) => ({
      id: `sku${index}`,
      sku: `MERCHANT-${index}`,
      selections: {
        group0: `o${index % 50}`, group1: `o${Math.floor(index / 50)}`, group2: 'o0', group3: 'o0',
      },
      overrides: {},
    })),
    defaultSkuId: 'sku0',
    inventory: 'shared',
  };
  assert.equal(variantDefinitionError(variants, base, baseUrl), null);
  const tooManyGroups = structuredClone(variants);
  tooManyGroups.groups.push({ ...variants.groups[0], id: 'group4' });
  assert.equal(variantDefinitionError(tooManyGroups, base, baseUrl), 'variants');
  const tooManyOptions = structuredClone(variants);
  tooManyOptions.groups[0].options.push({ id: 'o50', label: '50' });
  assert.equal(variantDefinitionError(tooManyOptions, base, baseUrl), 'variants');
  variants.skus.push({ ...variants.skus[0], id: 'sku200' });
  assert.equal(variantDefinitionError(variants, base, baseUrl), 'variants');
});

test('DummyJSON enrichment uses the same canonical boundary without changing production data', () => {
  const [product] = normalizeDummyJSONCatalogue({
    products: [{
      id: 1, title: 'Synthetic', price: 20, stock: 9,
    }],
    total: 1,
    skip: 0,
    limit: 0,
  }, 'https://dummyjson.com/products', { 1: { variants: definition() } }, baseUrl);
  assert.equal(product.sku, 'SHIRT-R-S');
  assert.equal(product.variants.skus.length, 3);
  assert.equal(resolveEffectiveProduct(product, 'red-large').price, 24);
  const raw = { ...base };
  const variants = definition();
  assert.throws(() => normalizeProductVariants(raw, variants, []), /not both/);
  assert.equal(Object.isFrozen(variants), false);
});
