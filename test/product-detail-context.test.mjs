/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createProductDetailContext from '../scripts/controllers/product-detail-context.js';
import { getDiscoveryPricing, getProductDetailContext } from '../scripts/controllers/product-discovery-context.js';
import * as appState from '../scripts/state/app-state.js';
import createProductPricingService from '../scripts/services/product-pricing-service.js';
import createCurrencyService from '../scripts/services/currency-service.js';
import { buildProductUrl } from '../scripts/utils/product-navigation.js';
import { productSpecificationLabel, watchProductDetail } from '../scripts/utils/product-detail-block.js';

const product = Object.freeze({
  id: '001', name: 'First', sourceCurrency: 'USD', price: 10,
});
const products = Object.freeze([product]);

test('block disconnect hook runs once per connection and preserves legacy callers', (context) => {
  let observer;
  const media = {
    matches: true,
    addEventListener: context.mock.fn(),
    removeEventListener: context.mock.fn(),
  };
  const doc = {
    location: { href: 'https://example.com/product' },
    documentElement: {},
    defaultView: {
      matchMedia: () => media,
      MutationObserver: class {
        constructor(callback) {
          observer = this;
          this.check = callback;
          this.observe = context.mock.fn();
          this.disconnect = context.mock.fn();
        }
      },
    },
  };
  const detail = getProductDetailContext(doc);
  const unsubscribe = context.mock.fn();
  const subscribe = context.mock.method(detail, 'subscribe', (listener) => {
    listener(detail.getSnapshot());
    return unsubscribe;
  });
  const block = { ownerDocument: doc, isConnected: true };
  const cleanup = context.mock.fn(() => {
    assert.equal(unsubscribe.mock.callCount(), cleanup.mock.callCount() + 1);
  });
  const render = context.mock.fn();
  const lifecycle = watchProductDetail(block, render, cleanup);
  lifecycle.disconnect();
  assert.equal(cleanup.mock.callCount(), 0);
  lifecycle.connect();
  lifecycle.connect();
  assert.equal(subscribe.mock.callCount(), 1);
  block.isConnected = false;
  observer.check();
  observer.check();
  lifecycle.disconnect();
  assert.equal(cleanup.mock.callCount(), 1);
  assert.equal(observer.disconnect.mock.callCount(), 1);
  block.isConnected = true;
  lifecycle.connect();
  lifecycle.connect();
  assert.equal(subscribe.mock.callCount(), 2);
  assert.equal(render.mock.callCount(), 2);
  lifecycle.disconnect();
  lifecycle.disconnect();
  assert.equal(cleanup.mock.callCount(), 2);
  const legacy = watchProductDetail(block, render);
  legacy.connect();
  legacy.disconnect();
  assert.equal(unsubscribe.mock.callCount(), 3);
  assert.equal(cleanup.mock.callCount(), 2);
  assert.equal(media.addEventListener.mock.callCount(), 3);
  assert.equal(media.removeEventListener.mock.callCount(), 3);
});

test('specification labels preserve acronyms without changing source keys', () => {
  assert.equal(productSpecificationLabel('ram'), 'RAM');
  assert.equal(productSpecificationLabel('sku'), 'SKU');
  assert.equal(productSpecificationLabel('processor_speed'), 'Processor Speed');
  assert.equal(productSpecificationLabel('USB-C ports'), 'USB-C Ports');
});

function setup(context, url = '/product?productId=001&source=local', status = 'ready') {
  let state = Object.freeze({
    products,
    status,
    error: null,
    searchQuery: '',
    selectedCategories: [],
    selectedBrands: [],
    minPrice: null,
    maxPrice: null,
    sort: 'price-asc',
    comparisonIds: [],
    comparisonLimit: 3,
    cart: [],
    wishlistIds: [],
    selectedCurrency: 'USD',
    currencySource: 'fallback',
  });
  let prices = Object.freeze({
    status: 'idle',
    targetCurrency: 'USD',
    quote: null,
    error: null,
    revision: 0,
    amounts: Object.freeze({}),
  });
  const stateListeners = new Set();
  const priceListeners = new Set();
  const store = {
    getState: () => state,
    getProductSourceSelection: context.mock.fn(() => ({ source: 'local', explicit: true })),
    resolveProductSourceSelection: context.mock.fn(() => store.getProductSourceSelection()),
    subscribe: context.mock.fn((listener) => {
      stateListeners.add(listener);
      listener(state);
      return () => stateListeners.delete(listener);
    }),
    initialize: context.mock.fn(async () => state),
  };
  const pricing = {
    getSnapshot: () => prices,
    subscribe: context.mock.fn((listener) => {
      priceListeners.add(listener);
      listener(prices);
      return () => priceListeners.delete(listener);
    }),
    setAuthoredCurrency: context.mock.fn(),
    formatPrice: context.mock.fn(),
    formatUsd: context.mock.fn(),
  };
  const readSource = context.mock.fn(() => ({ count: 1, value: 'local' }));
  const detail = createProductDetailContext({
    store, pricing, readSource, url,
  });
  return {
    detail,
    store,
    pricing,
    readSource,
    stateListeners,
    priceListeners,
    update(changes) {
      state = Object.freeze({ ...state, ...changes });
      [...stateListeners].forEach((listener) => listener(state));
    },
    updatePricing(changes) {
      prices = Object.freeze({ ...prices, ...changes });
      [...priceListeners].forEach((listener) => listener(prices));
    },
  };
}

test('valid route preserves exact normalized product and shared pricing references lazily', (context) => {
  const { detail, store, pricing } = setup(context);
  const snapshot = detail.getSnapshot();
  assert.equal(snapshot.status, 'ready');
  assert.equal(snapshot.product, product);
  assert.equal(snapshot.appState, store.getState());
  assert.equal(snapshot.pricing, pricing.getSnapshot());
  assert(Object.isFrozen(snapshot));
  assert(Object.isFrozen(snapshot.route));
  assert.equal(detail.getSnapshot(), snapshot);
  assert.equal(store.subscribe.mock.callCount(), 0);
  assert.equal(pricing.subscribe.mock.callCount(), 0);
  assert.equal(store.initialize.mock.callCount(), 0);
});

test('missing, invalid, duplicate and unknown opaque routes keep their distinct statuses', (context) => {
  [['/product', 'missing-id'], ['/product?productId=', 'invalid-id'],
    ['/product?productId=001&productId=001', 'invalid-id'],
    ['/product?productId=1&source=local', 'not-found']].forEach(([url, status]) => {
    const { detail } = setup(context, url);
    const snapshot = detail.getSnapshot();
    assert.equal(snapshot.status, status);
    assert.equal(snapshot.product, null);
    assert.equal(snapshot.error, null);
  });
});

test('multiple consumers share subscriptions and last unsubscribe releases both services', (context) => {
  const {
    detail, store, pricing, stateListeners, priceListeners, updatePricing,
  } = setup(context);
  const first = context.mock.fn();
  const second = context.mock.fn();
  const offFirst = detail.subscribe(first);
  const offSecond = detail.subscribe(second);
  assert.equal(first.mock.callCount(), 1);
  assert.equal(second.mock.callCount(), 1);
  assert.equal(store.subscribe.mock.callCount(), 1);
  assert.equal(pricing.subscribe.mock.callCount(), 1);
  offFirst();
  updatePricing({ revision: 1 });
  assert.equal(first.mock.callCount(), 1);
  assert.equal(second.mock.callCount(), 2);
  assert.equal(second.mock.calls.at(-1).arguments[0].pricing, pricing.getSnapshot());
  offSecond();
  offSecond();
  assert.equal(stateListeners.size, 0);
  assert.equal(priceListeners.size, 0);
  updatePricing({ revision: 2 });
  assert.equal(second.mock.callCount(), 2);
});

test('document owner reuses existing pricing and one detail context without PDP blocks', async (context) => {
  const head = {
    querySelectorAll: (selector) => [{
      content: selector === 'meta[name="custom-meta-key"]'
        ? 'product-source' : 'local',
    }],
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true, value: { head },
  });
  context.after(() => {
    if (original) Object.defineProperty(globalThis, 'document', original);
    else delete globalThis.document;
  });
  const fetch = context.mock.method(globalThis, 'fetch', async () => ({
    ok: true, json: async () => [{ id: '001', name: 'First', price: 10 }],
  }));
  const doc = Object.assign(new EventTarget(), {
    head, location: new URL('https://example.com/product?productId=001&source=local'),
  });
  const detail = getProductDetailContext(doc);
  const pricing = getDiscoveryPricing(doc);
  assert.equal(getProductDetailContext(doc), detail);
  assert.equal(getDiscoveryPricing(doc), pricing);
  assert.equal(getDiscoveryPricing({ ownerDocument: doc }, 'special'), pricing);
  assert.equal(detail.getSnapshot().pricing, pricing.getSnapshot());
  assert.equal(fetch.mock.callCount(), 0);
  const off = detail.subscribe(() => {});
  const ready = await detail.retry();
  assert.equal(ready.status, 'ready');
  assert.equal(ready.product, appState.getState().products[0]);
  assert.equal(ready.pricing, pricing.getSnapshot());
  assert.equal(fetch.mock.callCount(), 1);
  doc.location.search = '?productId=other';
  assert.equal(getProductDetailContext(doc).getSnapshot().route.productId, '001');
  off();
});

test('idle and loading catalogues cannot expose a product', (context) => {
  ['idle', 'loading'].forEach((status) => {
    const { detail } = setup(context, undefined, status);
    assert.equal(detail.getSnapshot().status, 'loading');
    assert.equal(detail.getSnapshot().product, null);
    assert.equal(detail.getSnapshot().error, null);
  });
});

test('initial failure and explicit retry reuse App State initialization and ServiceFailure', async (context) => {
  const fixture = setup(context, undefined, 'idle');
  const failure = Object.freeze({ code: 'NETWORK_ERROR', message: 'Unable to load.', status: null });
  let failed = true;
  fixture.store.initialize.mock.mockImplementation(async () => {
    if (fixture.store.getState().status === 'ready') return fixture.store.getState();
    fixture.update({ status: 'loading', error: null });
    await Promise.resolve();
    if (failed) {
      fixture.update({ status: 'error', error: failure });
      throw Error('Private detail');
    }
    fixture.update({ status: 'ready', error: null });
    return fixture.store.getState();
  });
  const seen = [];
  const off = fixture.detail.subscribe((snapshot) => seen.push(snapshot.status));
  await Promise.resolve();
  await Promise.resolve();
  const error = fixture.detail.getSnapshot();
  assert.equal(error.status, 'loading-error');
  assert.equal(error.error, failure);
  assert.equal(error.product, null);
  assert.equal(fixture.store.initialize.mock.callCount(), 1);
  failed = false;
  const ready = await fixture.detail.retry();
  assert.equal(ready.status, 'ready');
  assert.equal(ready.product, product);
  assert.equal(fixture.store.initialize.mock.callCount(), 2);
  assert(seen.includes('loading'));
  assert.equal(seen.at(-1), 'ready');
  off();
  const reconnect = fixture.detail.subscribe(() => {});
  assert.equal(fixture.store.initialize.mock.callCount(), 2);
  reconnect();
});

test('missing and invalid routes never initialize or retry an unselected catalogue', async (context) => {
  await ['/product', '/product?productId=%20', '/product?productId=001&other=true']
    .reduce(async (previous, url) => {
      await previous;
      const { detail, store } = setup(context, url, 'idle');
      const off = detail.subscribe(() => {});
      const before = detail.getSnapshot();
      assert.equal(await detail.retry(), before);
      assert.equal(store.initialize.mock.callCount(), 0);
      off();
    }, Promise.resolve());
});

test('route is read once and resolution follows the current normalized catalogue', (context) => {
  const url = new URL('https://example.com/product?productId=001&source=local');
  const { detail, update } = setup(context, url);
  const off = detail.subscribe(() => {});
  url.search = '?productId=1';
  update({ products: Object.freeze([]) });
  assert.equal(detail.getSnapshot().status, 'not-found');
  assert.equal(detail.getSnapshot().route.productId, '001');
  const replacement = Object.freeze({ ...product, name: 'Updated' });
  update({ products: Object.freeze([replacement]) });
  assert.equal(detail.getSnapshot().product, replacement);
  off();
});

test('unchanged state and pricing callbacks do not notify or calculate prices', (context) => {
  const {
    detail, store, pricing, stateListeners, priceListeners,
  } = setup(context);
  const listener = context.mock.fn();
  const off = detail.subscribe(listener);
  const initial = detail.getSnapshot();
  [...stateListeners].forEach((watcher) => watcher(store.getState()));
  [...priceListeners].forEach((watcher) => watcher(pricing.getSnapshot()));
  assert.equal(detail.getSnapshot(), initial);
  assert.equal(listener.mock.callCount(), 1);
  assert.equal(pricing.setAuthoredCurrency.mock.callCount(), 0);
  assert.equal(pricing.formatPrice.mock.callCount(), 0);
  assert.equal(pricing.formatUsd.mock.callCount(), 0);
  off();
});

test('cleanup ignores late callbacks and reconnects with the latest shared snapshots', (context) => {
  const fixture = setup(context);
  const listener = context.mock.fn();
  const off = fixture.detail.subscribe(listener);
  const stale = [...fixture.stateListeners, ...fixture.priceListeners];
  off();
  fixture.update({ searchQuery: 'new' });
  fixture.updatePricing({ revision: 2 });
  stale.forEach((callback) => callback());
  assert.equal(listener.mock.callCount(), 1);
  const next = context.mock.fn();
  const reconnect = fixture.detail.subscribe(next);
  assert.equal(next.mock.callCount(), 1);
  assert.equal(next.mock.calls[0].arguments[0].appState, fixture.store.getState());
  assert.equal(next.mock.calls[0].arguments[0].pricing, fixture.pricing.getSnapshot());
  assert.equal(fixture.store.subscribe.mock.callCount(), 2);
  assert.equal(fixture.pricing.subscribe.mock.callCount(), 2);
  reconnect();
});

test('subscribers are validated, isolated and independently registered', (context) => {
  const { detail, update } = setup(context);
  assert.throws(() => detail.subscribe(null), TypeError);
  const offThrowing = detail.subscribe(() => { throw Error('Consumer failed'); });
  const listener = context.mock.fn();
  const first = detail.subscribe(listener);
  const second = detail.subscribe(listener);
  first();
  update({ searchQuery: 'new' });
  assert.equal(listener.mock.callCount(), 3);
  second();
  offThrowing();
});

test('reentrant mutations never deliver stale context snapshots', (context) => {
  const { detail, update } = setup(context);
  const first = detail.subscribe((snapshot) => {
    if (snapshot.appState.searchQuery === 'first') update({ searchQuery: 'second' });
  });
  const seen = [];
  const second = detail.subscribe((snapshot) => seen.push(snapshot.appState.searchQuery));
  update({ searchQuery: 'first' });
  assert.deepEqual(seen, ['', 'second']);
  first();
  second();
});

test('real pricing service alone computes Money and shares its snapshot with every consumer', async (context) => {
  const fixture = setup(context);
  const currencyService = createCurrencyService();
  const convert = context.mock.method(currencyService, 'convertAmount');
  const pricing = createProductPricingService({
    store: fixture.store,
    currencyService,
    loadCurrency: async () => ({ currency: 'USD', expiresAt: Date.now() + 60000 }),
  });
  const detail = createProductDetailContext({
    store: fixture.store,
    pricing,
    readSource: fixture.readSource,
    url: '/product?productId=001&source=local',
  });
  let complete;
  const settled = new Promise((resolve) => { complete = resolve; });
  const first = detail.subscribe((snapshot) => {
    if (snapshot.pricing.status === 'ready') complete(snapshot);
  });
  const second = detail.subscribe(() => {});
  const snapshot = await settled;
  assert.equal(snapshot.product, product);
  assert.equal(snapshot.pricing, pricing.getSnapshot());
  assert.equal(snapshot.pricing.amounts['001'].minorUnits, 1000);
  assert(Object.isFrozen(snapshot.pricing.amounts['001']));
  assert.equal(convert.mock.callCount(), 2);
  assert.equal(fixture.stateListeners.size, 2);
  first();
  assert.equal(fixture.stateListeners.size, 2);
  second();
  assert.equal(fixture.stateListeners.size, 0);
  assert.equal(product.price, 10);
});

test('both exact explicit sources resolve without selecting a source from the URL', (context) => {
  ['local', 'dummyjson'].forEach((source) => {
    const fixture = setup(context);
    fixture.readSource.mock.mockImplementation(() => ({ count: 1, value: source }));
    const selection = { source, explicit: true };
    fixture.store.getProductSourceSelection.mock.mockImplementation(() => selection);
    const detail = createProductDetailContext({
      store: fixture.store,
      pricing: fixture.pricing,
      readSource: fixture.readSource,
      url: buildProductUrl(product.id, source),
    });
    assert.equal(detail.getSnapshot().status, 'ready');
    assert.equal(detail.getSnapshot().product, product);
    assert.equal(detail.getSnapshot().route.source, source);
    assert.equal(fixture.store.initialize.mock.callCount(), 0);
  });
});

test('missing, invalid, duplicate or mismatched PDP metadata fails before subscriptions or loading', async (context) => {
  const cases = [
    { count: 0, value: '' }, { count: 1, value: '' }, { count: 1, value: ' local ' },
    { count: 1, value: 'LOCAL' }, { count: 1, value: 'other' },
    { count: 1, value: 'dummyjson' }, { count: 2, value: 'local, local' },
    { count: 2, value: 'local, dummyjson' },
  ];
  await cases.reduce(async (previous, metadata) => {
    await previous;
    const fixture = setup(context, undefined, 'idle');
    const readSource = context.mock.fn(() => metadata);
    const detail = createProductDetailContext({
      store: fixture.store,
      pricing: fixture.pricing,
      readSource,
      url: buildProductUrl(product.id, 'local'),
    });
    const snapshot = detail.getSnapshot();
    assert.equal(snapshot.status, 'loading-error');
    assert.equal(snapshot.product, null);
    assert.equal(snapshot.error.code, 'INVALID_DATA');
    assert(Object.isFrozen(snapshot.error));
    const off = detail.subscribe(() => {});
    assert.equal(await detail.retry(), snapshot);
    assert.equal(fixture.store.initialize.mock.callCount(), 0);
    assert.equal(fixture.store.subscribe.mock.callCount(), 0);
    assert.equal(fixture.pricing.subscribe.mock.callCount(), 0);
    assert.equal(readSource.mock.callCount(), 1);
    off();
  }, Promise.resolve());
});

test('source-reader exceptions are safe source failures, never local fallbacks', async (context) => {
  const fixture = setup(context, undefined, 'idle');
  const detail = createProductDetailContext({
    store: fixture.store,
    pricing: fixture.pricing,
    readSource: () => { throw Error('Private metadata detail'); },
    url: buildProductUrl(product.id, 'local'),
  });
  const snapshot = await detail.retry();
  assert.equal(snapshot.status, 'loading-error');
  assert.doesNotMatch(snapshot.error.message, /Private/);
  assert.equal(fixture.store.initialize.mock.callCount(), 0);
});

test('overlapping product IDs cannot resolve against another locked or implicit source', (context) => {
  [null, { source: 'dummyjson', explicit: true }, { source: 'local', explicit: false }]
    .forEach((selection) => {
      const fixture = setup(context);
      fixture.store.getProductSourceSelection.mock.mockImplementation(() => selection);
      const detail = createProductDetailContext({
        store: fixture.store,
        pricing: fixture.pricing,
        readSource: fixture.readSource,
        url: buildProductUrl(product.id, 'local'),
      });
      assert.equal(detail.getSnapshot().status, 'loading-error');
      assert.equal(detail.getSnapshot().product, null);
      const off = detail.subscribe(() => {});
      assert.equal(fixture.store.subscribe.mock.callCount(), 0);
      assert.equal(fixture.pricing.subscribe.mock.callCount(), 0);
      off();
    });
});

test('identity is established before initialization or exposing any normalized product', async (context) => {
  const fixture = setup(context, undefined, 'idle');
  let selection = null;
  fixture.store.getProductSourceSelection.mock.mockImplementation(() => selection);
  fixture.store.resolveProductSourceSelection.mock.mockImplementation(() => {
    selection = { source: 'dummyjson', explicit: true };
    return selection;
  });
  const detail = createProductDetailContext({
    store: fixture.store,
    pricing: fixture.pricing,
    readSource: fixture.readSource,
    url: buildProductUrl(product.id, 'local'),
  });
  const seen = [];
  const off = detail.subscribe((snapshot) => seen.push(snapshot));
  await Promise.resolve();
  assert.equal(fixture.store.initialize.mock.callCount(), 0);
  assert.equal(detail.getSnapshot().status, 'loading-error');
  assert(seen.every((snapshot) => snapshot.product === null));
  assert.equal((await detail.retry()).status, 'loading-error');
  assert.equal(fixture.store.subscribe.mock.callCount(), 0);
  assert.equal(fixture.pricing.subscribe.mock.callCount(), 0);
  off();
});

test('repeated consumers initialize an idle catalogue once and ready reconnection never reloads', async (context) => {
  const fixture = setup(context, undefined, 'idle');
  let finish;
  fixture.store.initialize.mock.mockImplementation(() => {
    fixture.update({ status: 'loading' });
    return new Promise((resolve) => {
      finish = () => {
        fixture.update({ status: 'ready' });
        resolve(fixture.store.getState());
      };
    });
  });
  const first = fixture.detail.subscribe(() => {});
  const second = fixture.detail.subscribe(() => {});
  assert.equal(fixture.store.initialize.mock.callCount(), 1);
  assert.equal(fixture.detail.getSnapshot().status, 'loading');
  assert.equal(fixture.store.subscribe.mock.callCount(), 1);
  assert.equal(fixture.pricing.subscribe.mock.callCount(), 1);
  finish();
  await Promise.resolve();
  assert.equal(fixture.detail.getSnapshot().status, 'ready');
  first();
  second();
  const reconnect = fixture.detail.subscribe(() => {});
  assert.equal(fixture.detail.getSnapshot().status, 'ready');
  assert.equal(fixture.store.initialize.mock.callCount(), 1);
  reconnect();
});
