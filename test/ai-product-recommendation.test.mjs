/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';
import { normalizeLocalCatalogue, normalizeDummyJSONCatalogue } from '../scripts/services/product-normalizer.js';
import createCurrencyService from '../scripts/services/currency-service.js';
import * as productConstants from '../scripts/constants/product-constants.js';
import createProductCard from '../components/product-card/product-card.js';
import { selectRecommendedProducts } from '../scripts/selectors/product-selectors.js';

const require = createRequire(new URL('../../EDS-payment-backend/package.json', import.meta.url));
// eslint-disable-next-line import/no-unresolved
const { parseHTML } = require('linkedom');
const blockUrl = new URL('../blocks/ai-product-recommendation/ai-product-recommendation.js', import.meta.url);
const blockSource = await readFile(blockUrl, 'utf8');
const tick = () => new Promise(setImmediate);
const money = (minorUnits, currency = 'USD') => ({ currency, fractionDigits: 2, minorUnits });
const baseUrl = 'https://store.example/data/products.json';

function catalogue(source) {
  const products = [
    { id: 'one', name: 'Student laptop', price: 20, rating: 4, category: 'Computers',
      description: 'Lightweight computer', image: 'https://images.example/laptop.png' },
    { id: 'two', name: 'Desk lamp', price: 10, rating: 4.5, category: 'Furniture',
      description: 'For a student desk' },
    { id: 'three', name: 'Gaming laptop', price: 50, rating: 4.8, category: 'Computers' },
  ];
  return source === 'local' ? normalizeLocalCatalogue(products, baseUrl)
    : normalizeDummyJSONCatalogue({ total: products.length, skip: 0, limit: products.length,
      products: products.map(({ id, name, image, ...product }, index) => ({
      ...product, id: index + 1, title: name, thumbnail: image,
    })) }, 'https://dummyjson.com/products');
}

async function fixture({
  source = 'local', load = async () => {}, products = catalogue(source),
} = {}) {
  const { document, Event } = parseHTML('<html lang="en-US"><body></body></html>');
  const stateListeners = new Set();
  const priceListeners = new Set();
  const observers = [];
  const events = new Map();
  const errors = [];
  let initializes = 0;
  let pricingDocument;
  let app = { status: 'idle', products: [] };
  let price = { status: 'ready',
    amounts: Object.fromEntries(products.filter((product) => Number.isFinite(product.price))
      .map((product) => [product.id, money(Math.round(product.price * 100))])) };
  const win = {
    MutationObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }

      observe() {}

      disconnect() { this.disconnected = true; }
    },
    addEventListener: (name, callback) => events.set(name, callback),
    removeEventListener: (name) => events.delete(name),
  };
  Object.defineProperty(document, 'defaultView', { value: win });
  const publish = () => [...stateListeners].forEach((listener) => listener(app));
  const dependencies = {
    '../../scripts/selectors/product-selectors.js': { selectRecommendedProducts },
    '../../components/product-card/product-card.js': { default: createProductCard },
    '../../scripts/constants/product-constants.js': productConstants,
    '../../scripts/state/app-state.js': {
      getState: () => app,
      getProductSourceSelection: () => ({ source, explicit: true }),
      initialize: async () => {
        initializes += 1;
        if (app.status === 'ready') return app;
        try {
          await load();
          app = { status: 'ready', products };
          publish();
          return app;
        } catch (error) {
          app = { ...app, status: 'error' };
          publish();
          throw error;
        }
      },
      subscribe: (listener) => {
        stateListeners.add(listener);
        listener(app);
        return () => stateListeners.delete(listener);
      },
    },
    '../../scripts/controllers/product-discovery-context.js': {
      getDiscoveryPricing: (doc) => {
        pricingDocument = doc;
        return {
          getSnapshot: () => price,
          formatPrice: (id, locale) => (price.status === 'ready' && price.amounts[id]
            ? createCurrencyService().formatMoney(price.amounts[id], locale) : null),
          subscribe: (listener) => {
            priceListeners.add(listener);
            listener(price);
            return () => priceListeners.delete(listener);
          },
        };
      },
    },
  };
  const vm = createContext({
    document, Event,
    fetch: () => assert.fail('Block must not independently fetch a catalogue'),
    console: { error: (...args) => errors.push(args) },
  });
  const module = new SourceTextModule(blockSource, { context: vm, identifier: blockUrl.href });
  await module.link((specifier) => {
    const exports = dependencies[specifier];
    assert(exports, `Unexpected dependency: ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function evaluate() {
      Object.entries(exports).forEach(([name, value]) => this.setExport(name, value));
    }, { context: vm });
  });
  await module.evaluate();
  const block = document.createElement('div');
  [
    'Find a product', 'Describe your product', 'Search', 'Try these', 'student under $25',
  ].forEach((text) => {
    const row = document.createElement('div');
    const cell = document.createElement('div');
    cell.textContent = text;
    row.append(cell);
    block.append(row);
  });
  document.body.append(block);
  module.namespace.default(block);
  return {
    block, document, errors,
    initializes: () => initializes,
    pricingDocument: () => pricingDocument,
    subscriptions: () => [stateListeners.size, priceListeners.size],
    search: async (query, key = false) => {
      const input = block.querySelector('input');
      input.value = query;
      input.dispatchEvent(new Event('input'));
      if (key) {
        const event = new Event('keydown');
        Object.defineProperty(event, 'key', { value: 'Enter' });
        input.dispatchEvent(event);
      } else block.querySelector('button').click();
      await tick();
    },
    prices: (value) => {
      price = value;
      [...priceListeners].forEach((listener) => listener(price));
    },
    products: (value) => {
      app = { status: 'ready', products: value };
      publish();
    },
    status: (value) => {
      app = { ...app, status: value };
      publish();
    },
    detach: () => {
      block.remove();
      observers.filter((observer) => !observer.disconnected).forEach((observer) => observer.callback());
    },
    reconnect: () => {
      document.body.append(block);
      module.namespace.default(block);
    },
    replace: () => {
      block.replaceChildren();
      module.namespace.default(block);
    },
    redecorate: () => module.namespace.default(block),
    hide: (persisted = false) => events.get('pagehide')?.({ persisted }),
  };
}

for (const source of ['local', 'dummyjson']) {
  test(`${source}: recommendation consumes normalized names/images and shared pricing, not a provider request`, async () => {
    const setup = await fixture({ source });
    assert.equal(setup.initializes(), 0, 'decoration must not eagerly fetch');
    assert.deepEqual(setup.subscriptions(), [0, 0]);
    await setup.search('student under $25');
    assert.equal(setup.initializes(), 1);
    assert.equal(setup.pricingDocument(), setup.document);
    const cards = setup.block.querySelectorAll('article');
    assert.deepEqual([...cards].map((card) => card.querySelector('h3').textContent), ['Student laptop', 'Desk lamp']);
    assert.equal(cards[0].querySelector('img').getAttribute('src'), 'https://images.example/laptop.png');
    assert.equal(cards[0].querySelector('img').alt, 'Student laptop');
    assert.equal(cards[0].querySelector('.ai-product-recommendation-meta').textContent, '$20.00 • ★ 4 • Computers');
    assert.equal(cards[1].querySelector('img'), null);
    assert.equal(setup.block.querySelector('.ai-product-recommendation-results').getAttribute('aria-live'), 'polite');
    setup.detach();
    assert.deepEqual(setup.subscriptions(), [0, 0]);
  });
}

test('shared pricing updates current recommendations without reloading or changing canonical USD budget ranking', async () => {
  const setup = await fixture();
  await setup.search('student under $25');
  setup.prices({ status: 'ready', amounts: { one: money(180000, 'INR'), two: money(90000, 'INR') } });
  const format = createCurrencyService().formatMoney;
  assert.equal(setup.block.querySelector('.ai-product-recommendation-meta').textContent,
    `${format(money(180000, 'INR'), 'en-US')} • ★ 4 • Computers`);
  assert.equal(setup.block.querySelectorAll('article').length, 2);
  assert.equal(setup.initializes(), 1);
  setup.prices({ status: 'loading', amounts: {} });
  assert.match(setup.block.querySelector('.ai-product-recommendation-meta').textContent, /^Loading price/);
  setup.prices({
    status: 'ready',
    amounts: {},
  });
  assert.match(
    setup.block.querySelector('.ai-product-recommendation-meta').textContent,
    /^Loading price/,
  );
  setup.prices({ status: 'error', amounts: {} });
  assert.match(setup.block.querySelector('.ai-product-recommendation-meta').textContent, /^Price unavailable/);
  setup.detach();
});

test('current search reflects shared catalogue replacement rather than a private product cache', async () => {
  const setup = await fixture();
  await setup.search('student');
  setup.products(normalizeLocalCatalogue([{ id: 'updated', name: 'Student replacement', price: 0 }], baseUrl));
  setup.prices({ status: 'ready', amounts: { updated: money(0) } });
  assert.deepEqual([...setup.block.querySelectorAll('h3')].map((node) => node.textContent), ['Student replacement']);
  assert.equal(setup.block.querySelector('.ai-product-recommendation-meta').textContent, '$0.00');
  assert.equal(setup.initializes(), 1);
  setup.detach();
});

test('unchanged catalogue and pricing notifications retain existing recommendation cards', async () => {
  const setup = await fixture();
  await setup.search('student');
  const prices = { status: 'ready', amounts: { one: money(2000), two: money(1000) } };
  setup.prices(prices);
  const card = setup.block.querySelector('article');
  setup.prices(prices);
  assert.equal(setup.block.querySelector('article'), card);
  setup.status('error');
  assert(setup.block.querySelector('.ai-product-recommendation-error'));
  setup.status('ready');
  assert.equal(setup.block.querySelector('h3').textContent, 'Student laptop');
  setup.detach();
});

test('ranking preserves name/category/review weights, rating tie-breaks and top-four limit', async () => {
  const products = normalizeLocalCatalogue([
    { id: 'name', name: 'Laptop name match', price: 10, rating: 1 },
    { id: 'category', name: 'Category match', category: 'laptop', price: 10, rating: 5 },
    { id: 'review', name: 'Review match', price: 10, rating: 5,
      reviews: [{ rating: 5, comment: 'Laptop works well' }] },
    { id: 'description', name: 'Description match', price: 10, rating: 4, description: 'Laptop accessories' },
    { id: 'brand', name: 'Brand match', price: 10, rating: 3, brand: 'Laptop' },
  ], baseUrl);
  const setup = await fixture({ products });
  await setup.search('laptop');
  assert.deepEqual([...setup.block.querySelectorAll('h3')].map((node) => node.textContent),
    ['Laptop name match', 'Category match', 'Review match', 'Description match']);
  setup.detach();
});

test('optional normalized fields and unavailable prices do not crash or fabricate product values', async () => {
  const setup = await fixture({ products: normalizeLocalCatalogue([
    { id: 'minimal', name: 'Laptop minimal' },
    { id: 'free', name: 'Laptop free', price: 0, rating: 0 },
  ], baseUrl) });
  await setup.search('laptop');
  assert.equal(setup.block.querySelectorAll('article').length, 1, 'unpriced items retain existing budget eligibility');
  assert.equal(setup.block.querySelector('h3').textContent, 'Laptop free');
  assert.equal(setup.block.querySelector('.ai-product-recommendation-meta').textContent, '$0.00 • ★ 0');
  assert.equal(setup.block.querySelector('img'), null);
  assert.equal(setup.block.textContent.includes('undefined'), false);
  setup.detach();
});

test('button, Enter and suggestion activation retain query behavior and reuse subscriptions', async () => {
  const setup = await fixture();
  const content = setup.block.firstElementChild;
  setup.redecorate();
  assert.equal(setup.block.firstElementChild, content);
  await setup.search('student', true);
  assert.match(setup.block.querySelector('.ai-product-recommendation-summary').textContent, /"student"/);
  setup.block.querySelector('li').click();
  await tick();
  assert.equal(setup.block.querySelector('input').value, 'student under $25');
  assert.equal(setup.block.querySelectorAll('article').length, 2);
  assert.deepEqual(setup.subscriptions(), [1, 1]);
  await setup.search('under $0');
  assert.match(setup.block.querySelector('.ai-product-recommendation-empty').textContent, /No matching products/);
  setup.detach();
});

test('failed shared source selection/loading reports an error and remains explicitly retryable', async () => {
  let failure = true;
  const setup = await fixture({ load: async () => {
    if (failure) throw new Error('Invalid source or unavailable catalogue');
  } });
  await setup.search('student');
  assert.match(setup.block.querySelector('.ai-product-recommendation-error').textContent, /Unable to fetch/);
  assert.equal(setup.block.querySelectorAll('article').length, 0);
  assert.equal(setup.errors.length, 1);
  failure = false;
  await setup.search('student');
  assert.equal(setup.block.querySelectorAll('article').length, 2);
  setup.detach();
});

for (const outcome of ['success', 'failure']) {
  test(`detached search ${outcome} cannot render or retain subscriptions`, async () => {
    const gate = Promise.withResolvers();
    const setup = await fixture({ load: () => gate.promise });
    await setup.search('student');
    setup.detach();
    const retired = setup.block.innerHTML;
    if (outcome === 'success') gate.resolve();
    else gate.reject(new Error('Offline'));
    await tick();
    assert.equal(setup.block.innerHTML, retired);
    assert.deepEqual(setup.subscriptions(), [0, 0]);
    assert.equal(setup.errors.length, 0);
    if (outcome === 'success') {
      setup.reconnect();
      assert.equal(setup.block.querySelectorAll('article').length, 2);
      assert.deepEqual(setup.subscriptions(), [1, 1]);
      setup.detach();
    }
  });
}

test('an older pending search cannot overwrite a newer query or replaced block content', async () => {
  const gate = Promise.withResolvers();
  const setup = await fixture({ load: () => gate.promise });
  await setup.search('student');
  await setup.search('gaming');
  gate.resolve();
  await tick();
  assert.equal(setup.block.querySelector('h3').textContent, 'Gaming laptop');
  assert.match(setup.block.querySelector('.ai-product-recommendation-summary').textContent, /"gaming"/);
  const secondGate = Promise.withResolvers();
  const replaced = await fixture({ load: () => secondGate.promise });
  await replaced.search('student');
  const retired = replaced.block.firstElementChild;
  replaced.replace();
  const previous = retired.innerHTML;
  secondGate.resolve();
  await tick();
  assert.equal(retired.innerHTML, previous);
  assert.equal(replaced.block.querySelectorAll('article').length, 0);
  assert.deepEqual(replaced.subscriptions(), [0, 0]);
  setup.detach();
  replaced.detach();
});

test('pagehide releases ownership while BFCache suspension retains it', async () => {
  const setup = await fixture();
  await setup.search('student');
  setup.hide(true);
  assert.deepEqual(setup.subscriptions(), [1, 1]);
  setup.hide();
  assert.deepEqual(setup.subscriptions(), [0, 0]);
  setup.redecorate();
  assert.deepEqual(setup.subscriptions(), [1, 1]);
  setup.detach();
});
