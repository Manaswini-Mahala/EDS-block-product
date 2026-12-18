/* eslint-env node */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { normalizeLocalCatalogue, normalizeDummyJSONCatalogue } from '../scripts/services/product-normalizer.js';
import { productVariantError, resolveProductVariant } from '../scripts/selectors/product-variant-selectors.js';
import { selectProducts } from '../scripts/selectors/product-selectors.js';
import createProductDetailContext from '../scripts/controllers/product-detail-context.js';
import createProductPricingService from '../scripts/services/product-pricing-service.js';
import { cartPriceKey, selectCart } from '../scripts/selectors/cart-selectors.js';
import { calculateOrderTotals } from '../scripts/selectors/order-selectors.js';

const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const localRows = await readJson('../data/products.json');
const enrichment = await readJson('../data/product-enrichment.json');
const localProducts = normalizeLocalCatalogue(localRows);
const dummyRecords = [
  {
    id: 1, title: 'Unconfigured example product', category: 'smartphones', price: 99, stock: 5,
  },
  {
    id: 78, title: 'Apple MacBook Pro 14 Inch Space Grey', category: 'laptops', price: 1999.99, discountPercentage: 4.69, stock: 24,
  },
  {
    id: 79, title: 'Asus Zenbook Pro Dual Screen Laptop', category: 'laptops', price: 1799.99, discountPercentage: 11.14, stock: 45,
  },
  {
    id: 80, title: 'Huawei Matebook X Pro', category: 'laptops', price: 1399.99, discountPercentage: 9.38, stock: 75,
  },
  {
    id: 81, title: 'Lenovo Yoga 920', category: 'laptops', price: 1099.99, discountPercentage: 6.55, stock: 40,
  },
  {
    id: 82, title: 'New DELL XPS 13 9300 Laptop', category: 'laptops', price: 1499.99, discountPercentage: 11.89, stock: 74,
  },
].map((product) => ({ ...product, brand: 'Demo brand', sku: `PROVIDER-${product.id}` }));
const dummyProducts = normalizeDummyJSONCatalogue(
  {
    products: dummyRecords, total: dummyRecords.length, skip: 0, limit: 0,
  },
  'https://dummyjson.com/products?limit=0&skip=0',
  enrichment.dummyjson,
  new URL('../data/product-enrichment.json', import.meta.url),
);

test('all Local and DummyJSON laptops expose explicit default and alternate RAM options', () => {
  const laptops = [...localProducts, ...dummyProducts].filter((product) => (
    ['laptop', 'laptops'].includes(product.category?.toLowerCase())
  ));
  assert.equal(laptops.length, 13);
  const variantIds = laptops.flatMap((product) => product.variantGroups[0].options
    .map((option) => option.id));
  const variantSkus = laptops.flatMap((product) => product.variantGroups[0].options
    .map((option) => option.sku));
  assert.equal(new Set(variantIds).size, variantIds.length);
  assert.equal(new Set(variantSkus).size, variantSkus.length);
  laptops.forEach((product) => {
    const group = product.variantGroups?.[0];
    assert.equal(group.id, 'ram');
    assert.equal(group.options.length, 2);
    assert.equal(group.options.find((option) => option.id === group.defaultVariantId).label, '8 GB');
    assert.equal(['8GB', '8 GB'].includes(product.specifications.ram), true);
    const defaultPrice = resolveProductVariant(product).product.price;
    const alternatePrice = resolveProductVariant(
      product,
      { ram: group.options[1].id },
    ).product.price;
    assert.equal(defaultPrice, product.price);
    assert.equal(group.options[0].overrides.price ?? defaultPrice, defaultPrice);
    assert.equal(alternatePrice > defaultPrice, true);
    assert.equal(
      alternatePrice,
      Number((defaultPrice * 1.1).toFixed(2)),
    );
    assert.equal(group.options[1].overrides.originalPrice ?? null, null);
    assert.equal(group.options[1].overrides.discountPercentage ?? null, null);
    assert.equal(new Set(group.options.map((option) => option.id)).size, 2);
    assert.equal(new Set(group.options.map((option) => option.sku)).size, 2);
    assert.equal(Object.isFrozen(group), true);
    assert.equal(Object.isFrozen(group.options), true);
  });
  const unavailable = localProducts.find((product) => product.id === 'P007');
  assert.equal(unavailable.availability, false);
  assert.equal(unavailable.stock, undefined);
  assert.equal(unavailable.variantGroups[0].options[1].overrides.availability, undefined);
  assert.equal(resolveProductVariant(unavailable, { ram: 'p007-ram-16gb' }).product.availability, false);
});

test('default variants are canonical Listing, filter, sort and comparison products', () => {
  const snapshot = {
    products: localProducts,
    sort: 'price-asc',
    searchQuery: '',
    selectedCategories: [],
    selectedBrands: [],
    selectedAvailability: [],
    minPrice: null,
    maxPrice: null,
  };
  const ordered = selectProducts(snapshot);
  assert.equal(ordered.find((product) => product.id === 'P004').price, 58990);
  assert.equal(ordered.find((product) => product.id === 'P004').specifications.ram, '8GB');
  assert.equal(ordered.filter((product) => product.category === 'Laptop').length, 8);
  const dummy = dummyProducts.find((product) => product.id === '78');
  assert.equal(dummy.price, 1999.99);
  assert.equal(dummy.specifications.ram, '8 GB');
  assert.equal(dummy.originalPrice, undefined);
  assert.equal(dummy.discountPercentage, undefined);
  const nonVariant = dummyProducts.find((product) => product.id === '1');
  assert.equal(nonVariant.variantGroups, undefined);
  assert.equal(nonVariant.price, 99);
});

test('authored laptop copy stays concise and API descriptions survive RAM selection', () => {
  localProducts.forEach((product) => {
    assert.equal(product.description.length < 100, true);
    product.variantGroups[0].options.forEach((option) => {
      assert.equal(/demonstration|locally authored|default configuration/i.test(
        [option.overrides.subtitle, option.overrides.description, ...option.overrides.highlights]
          .join(' '),
      ), false);
    });
  });
  const [laptop] = normalizeDummyJSONCatalogue({
    products: [{
      ...dummyRecords.find((product) => product.id === 78),
      description: 'Provider catalogue description.',
    }],
    total: 1,
    skip: 0,
    limit: 1,
  }, 'https://dummyjson.com/products?limit=0&skip=0', enrichment.dummyjson);
  assert.equal(laptop.description, 'Provider catalogue description.');
  const alternate = resolveProductVariant(laptop, { ram: 'dummyjson-78-ram-16gb' }).product;
  assert.equal(alternate.description, laptop.description);
  assert.equal(alternate.price, 2199.99);
  assert.equal(alternate.specifications.ram, '16 GB');
});

test('variant definitions reject missing defaults, duplicate IDs and invalid sale relationships', () => {
  const product = localProducts.find((entry) => entry.id === 'P001');
  const group = product.variantGroups[0];
  assert.equal(productVariantError([group], product), null);
  assert.equal(productVariantError([{ ...group, defaultVariantId: 'missing' }], product), 'variantGroups');
  assert.equal(productVariantError([{ ...group, options: [group.options[0], group.options[0]] }], product), 'variantGroups');
  const badSale = {
    ...group,
    options: group.options.map((option, index) => (index ? option : ({
      ...option,
      overrides: { ...option.overrides, originalPrice: 80000, discountPercentage: 50 },
    }))),
  };
  assert.equal(productVariantError([badSale], product), 'variantGroups');
  assert.throws(() => normalizeLocalCatalogue(localRows.map((entry) => (entry.id === 'P001'
    ? { ...entry, variantGroups: [{ ...group, defaultVariantId: 'missing' }] } : entry))), /variantGroups/);
});

test('variant resolution is immutable, independent and leaves products without variants alone', () => {
  const original = localProducts.find((product) => product.id === 'P001');
  const selected = resolveProductVariant(original, { ram: 'p001-ram-16gb' });
  assert.equal(selected.product.price, 82500);
  assert.equal(selected.product.specifications.ram, '16GB');
  assert.equal(selected.product.sku, 'P001-RAM16');
  assert.equal(selected.product.brand, original.brand);
  assert.equal(selected.product.specifications.processor, original.specifications.processor);
  assert.equal(selected.product.specifications.storage, original.specifications.storage);
  assert.equal(selected.isDefault, false);
  assert.equal(original.price, 75000);
  assert.equal(original.specifications.ram, '8GB');
  const defaultAgain = resolveProductVariant(selected.product);
  assert.equal(defaultAgain.product.price, 75000);
  assert.equal(defaultAgain.product.specifications.ram, '8GB');
  assert.equal(Object.isFrozen(selected.product), true);
  const plain = {
    id: 'plain', name: 'Plain product', sourceCurrency: 'USD', price: 5,
  };
  const unchanged = resolveProductVariant(plain);
  assert.equal(unchanged.product, plain);
  assert.equal(unchanged.isDefault, true);
  assert.throws(() => resolveProductVariant(original, { ram: 'unknown' }), RangeError);
});

test('Product Detail Context switches variants and restores default without reloading state', () => {
  const original = localProducts.find((product) => product.id === 'P001');
  const appState = { products: localProducts, status: 'ready', error: null };
  const selection = { source: 'local', explicit: true };
  let initializeCalls = 0;
  const store = {
    getState: () => appState,
    subscribe: () => () => {},
    initialize: async () => { initializeCalls += 1; return appState; },
    getProductSourceSelection: () => selection,
    resolveProductSourceSelection: () => selection,
  };
  const pricing = {
    getSnapshot: () => ({
      status: 'ready',
      targetCurrency: 'USD',
      revision: 1,
      quote: { target: 'USD' },
      error: null,
      amounts: {},
      comparisons: {},
    }),
    subscribe: () => () => {},
  };
  const context = createProductDetailContext({
    store,
    pricing,
    readSource: () => ({ count: 1, value: 'local' }),
    url: 'https://store.test/product?productId=P001&source=local',
  });
  assert.equal(context.getSnapshot().product.price, 75000);
  const changed = context.selectVariant('ram', 'p001-ram-16gb');
  assert.equal(changed.product.price, 82500);
  assert.equal(changed.product.description.includes('16 GB RAM'), true);
  assert.equal(changed.product.specifications.ram, '16GB');
  assert.equal(changed.product.sku, 'P001-RAM16');
  assert.equal(changed.defaultVariantSelected, false);
  const restored = context.selectVariant('ram', 'p001-ram-8gb');
  assert.equal(restored.product.price, 75000);
  assert.equal(restored.product.description.includes('8 GB RAM'), true);
  assert.equal(restored.defaultVariantSelected, true);
  assert.equal(appState.products[0], original);
  assert.equal(initializeCalls, 0);
});

test('variant amounts format through the shared pricing quote', async () => {
  const quote = {
    base: 'USD',
    target: 'INR',
    rate: 90,
    provider: 'fixture',
    asOf: '2026-12-12',
    fetchedAt: 1000,
    expiresAt: 50000,
  };
  const currencyService = {
    getRate: async () => quote,
    convertAmount: (amount) => ({
      currency: 'INR', fractionDigits: 2, minorUnits: Math.round(amount * 9000),
    }),
    formatMoney: ({ currency: code, minorUnits }) => `${code} ${minorUnits}`,
  };
  const state = { products: localProducts, status: 'ready' };
  const pricing = createProductPricingService({
    store: {
      getState: () => state,
      subscribe: (listener) => { listener(state); return () => {}; },
    },
    currencyService,
    loadCurrency: async () => ({ currency: 'INR', expiresAt: 50000 }),
    lifecycle: undefined,
    now: () => 1000,
  });
  let formatted;
  let unsubscribe = () => {};
  const ready = new Promise((resolve) => {
    unsubscribe = pricing.subscribe((snapshot) => {
      if (snapshot.status === 'ready') {
        formatted = pricing.formatAmount(75000);
        assert.equal(snapshot.configurationAmounts[cartPriceKey('P001', 'p001-ram-16gb')].minorUnits, 742500000);
        resolve();
      }
    });
  });
  await ready;
  assert.equal(formatted, 'INR 675000000');
  unsubscribe();
});

test('cart configurations keep distinct prices and totals and share product stock', () => {
  const product = { ...localProducts[0], stock: 3 };
  const variantId = product.variantGroups[0].options[1].id;
  const snapshot = {
    products: [product],
    cart: [
      { productId: product.id, quantity: 1, referenceUnitPriceMinor: 7500000 },
      {
        productId: product.id, variantId, quantity: 2, referenceUnitPriceMinor: 8250000,
      },
    ],
    savedForLater: [],
    catalogueRefresh: { status: 'ready' },
  };
  const pricing = {
    status: 'ready',
    amounts: {
      [product.id]: { currency: 'USD', fractionDigits: 2, minorUnits: 7500000 },
      [cartPriceKey(product.id, variantId)]: { currency: 'USD', fractionDigits: 2, minorUnits: 8250000 },
    },
  };
  const cart = selectCart(snapshot, pricing);
  assert.equal(cart.canCheckout, true);
  assert.deepEqual(cart.lines.map((line) => line.product.specifications.ram), ['8GB', '16GB']);
  assert.deepEqual(cart.lines.map((line) => line.lineTotal.minorUnits), [7500000, 16500000]);
  assert.equal(calculateOrderTotals(snapshot).totals.subtotal.minorUnits, 24000000);
  const overstock = { ...snapshot, products: [{ ...product, stock: 2 }] };
  assert.equal(selectCart(overstock, pricing).canCheckout, false);
  assert.equal(selectCart(overstock, pricing).lines.every((line) => (
    line.issues.some((issue) => issue.includes('across configurations'))
  )), true);
  const invalid = { ...snapshot, cart: [{ ...snapshot.cart[1], variantId: 'missing' }] };
  assert.equal(selectCart(invalid, pricing).canCheckout, false);
  assert.equal(calculateOrderTotals(invalid).status, 'invalid');
});
