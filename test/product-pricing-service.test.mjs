/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createProductPricingService from '../scripts/services/product-pricing-service.js';
import createCurrencyService from '../scripts/services/currency-service.js';
import currencyConfig from '../scripts/config/currency.js';
import createProductCurrencyLoader from '../scripts/config/product-currency.js';
import pdpVariantFixture from './pdp-variant-fixture.js';
import { cartPriceKey, selectCartUnitPrice } from '../scripts/selectors/cart-selectors.js';
import {
  normalizeLocalCatalogue, normalizeDummyJSONCatalogue,
} from '../scripts/services/product-normalizer.js';

const time = Date.UTC(2026, 10, 29, 12);

const products = Object.freeze([
  Object.freeze({
    id: 'one', name: 'First', price: 10, sourceCurrency: 'USD',
  }),
  Object.freeze({
    id: 'two', name: 'Second', price: 0, sourceCurrency: 'USD',
  }),
  Object.freeze({ id: 'missing', name: 'Missing', sourceCurrency: 'USD' }),
]);

function setup(context, implementation, now = () => time, options = {}) {
  let state = {
    products, status: 'ready', selectedCurrency: 'EUR', currencySource: 'visitor',
  };
  const watchers = new Set();
  const store = {
    getState: () => state,
    subscribe(listener) {
      watchers.add(listener);
      listener(state);
      return () => watchers.delete(listener);
    },
  };
  const rateCache = {
    loadRates: context.mock.fn(implementation ?? (async () => (
      ['INR', 'EUR', 'GBP'].map((target, index) => ({
        base: 'USD',
        target,
        rate: [90, 0.9, 0.75][index],
        provider: 'frankfurter',
        asOf: '2026-11-29',
        fetchedAt: now(),
        expiresAt: now() + currencyConfig.rateCacheDurationMs,
      }))
    ))),
  };
  const currencyService = createCurrencyService({ rateCache, now });
  let authority = 'EUR';
  let failure = false;
  const loadCurrency = context.mock.fn(async () => {
    if (failure) throw Error('Configuration unavailable');
    return { currency: authority, expiresAt: now() + currencyConfig.rateCacheDurationMs };
  });
  const pricing = createProductPricingService({
    store, currencyService, now, loadCurrency, ...options,
  });
  return {
    pricing,
    loadCurrency,
    authority(value) { authority = value; },
    failConfiguration(value) { failure = value; },
    rateCache,
    watchers,
    update(changes) {
      state = { ...state, ...changes };
      [...watchers].forEach((watcher) => watcher(state));
    },
  };
}

function settled(pricing) {
  return new Promise((resolve) => {
    let off;
    const listener = (snapshot) => {
      if (['ready', 'error'].includes(snapshot.status)) {
        resolve(snapshot);
        off?.();
      }
    };
    off = pricing.subscribe(listener);
    if (['ready', 'error'].includes(pricing.getSnapshot().status)) off();
  });
}

test('observer regression: pricing initial exceptions still return accessible cleanup', (context) => {
  const diagnostics = context.mock.method(console, 'error', () => { throw new Error('Broken sink'); });
  const { pricing, watchers, update } = setup(context);
  update({ status: 'idle' });
  const keep = pricing.subscribe(() => {});
  context.after(keep);
  let off;
  assert.doesNotThrow(() => {
    off = pricing.subscribe(() => { throw new Error('PRIVATE customer data'); });
  });
  keep();
  assert.equal(watchers.size, 1);
  off();
  off();
  assert.equal(watchers.size, 0);
  assert.equal(pricing.getSnapshot().status, 'idle');
  assert(diagnostics.mock.callCount() > 0);
  assert(diagnostics.mock.calls.flatMap(({ arguments: args }) => args)
    .every((value) => typeof value === 'string' && !value.includes('PRIVATE')));
});

test('pricing identical callbacks have independent ownership and async failures are isolated', async (context) => {
  context.mock.method(console, 'error', () => {});
  const { pricing, watchers, update } = setup(context);
  update({ status: 'idle' });
  let calls = 0;
  const listener = () => { calls += 1; };
  const first = pricing.subscribe(listener);
  const second = pricing.subscribe(listener);
  const rejected = pricing.subscribe(async () => { throw new Error('PRIVATE'); });
  first();
  const before = calls;
  update({ products: [...products] });
  assert.equal(calls, before + 1);
  second();
  assert.equal(watchers.size, 1);
  rejected();
  assert.equal(watchers.size, 0);
  await new Promise((resolve) => { setImmediate(resolve); });
});

test('canonical SKUs share USD authority, rounding and sale comparisons across supported currencies', async (context) => {
  const { pricing, authority, update } = setup(context);
  const catalogue = normalizeLocalCatalogue([pdpVariantFixture('item')], 'https://store.test/data/products.json');
  update({ products: catalogue });
  const off = pricing.subscribe(() => {});
  context.after(off);
  await [['USD', 1], ['INR', 90], ['EUR', 0.9], ['GBP', 0.75]].reduce(async (previous, [currency, rate]) => {
    await previous;
    authority(currency);
    pricing.refresh();
    const snapshot = await settled(pricing);
    [['red-small', 10, 20], ['blue-large', 15, 30]].forEach(([id, price, original]) => {
      const key = cartPriceKey('item', id);
      assert.equal(snapshot.configurationAmounts[key].minorUnits, Math.round(price * rate * 100));
      const comparison = snapshot.configurationComparisons[key];
      assert.equal(comparison.original.minorUnits, Math.round(original * rate * 100));
      assert.equal(comparison.percentage, 50);
      assert.equal(pricing.formatPrice('item', 'en', id), pricing.formatComparison('item', 'en', id).current);
      assert.equal(selectCartUnitPrice(snapshot, 'item', id), snapshot.configurationAmounts[key]);
    });
    assert.equal(catalogue[0].price, 10);
    assert.equal(catalogue[0].sourceCurrency, 'USD');
    assert(Object.isFrozen(snapshot.configurationAmounts));
    assert.equal(pricing.formatPrice('item', 'en', 'unknown'), null);
  }, Promise.resolve());
});

test('configuration pricing cannot collide with product IDs or retain removed SKU amounts', async (context) => {
  const raw = pdpVariantFixture('item', 'https://store.test');
  const collisionId = cartPriceKey('item', 'blue-large');
  const plain = {
    id: collisionId, name: 'Opaque ID', price: 123, originalPrice: 246, sourceCurrency: 'USD',
  };
  const { pricing, authority, update } = setup(context);
  authority('USD');
  update({ products: [...normalizeLocalCatalogue([raw]), plain] });
  const off = pricing.subscribe(() => {});
  context.after(off);
  const first = await settled(pricing);
  assert.equal(first.amounts[collisionId].minorUnits, 12300);
  assert.equal(first.configurationAmounts[collisionId].minorUnits, 1500);
  assert.equal(pricing.formatPrice(collisionId, 'en'), '$123.00');
  assert.equal(pricing.formatPrice('item', 'en', 'blue-large'), '$15.00');
  assert.equal(pricing.formatComparison(collisionId, 'en').original, '$246.00');
  assert.equal(pricing.formatComparison('item', 'en', 'blue-large').original, '$30.00');
  raw.variants.skus = raw.variants.skus.filter((sku) => sku.id !== 'blue-large');
  update({ products: [...normalizeLocalCatalogue([raw]), plain] });
  const next = await settled(pricing);
  assert.equal(Object.hasOwn(next.configurationAmounts, collisionId), false);
  assert.equal(pricing.formatPrice('item', 'en', 'blue-large'), null);
  assert.equal(pricing.formatPrice(collisionId, 'en'), '$123.00');
});

test(
  'construction is lazy and consumers share one atomic Money snapshot without source mutation',
  async (context) => {
    const {
      pricing, rateCache, watchers, update,
    } = setup(context);
    assert.equal(watchers.size, 0);
    assert.equal(rateCache.loadRates.mock.callCount(), 0);
    const seen = [];
    const off = pricing.subscribe((snapshot) => seen.push(snapshot));
    const first = await settled(pricing);
    assert.equal(first.quote.target, 'EUR');
    assert.equal(first.amounts.one.minorUnits, 900);
    assert.equal(first.amounts.two.minorUnits, 0);
    assert.equal(first.amounts.missing, undefined);
    assert.equal(pricing.formatPrice('one', 'en-US'), '\u20ac9.00');
    assert.equal(pricing.formatPrice('missing', 'en-US'), null);
    assert.equal(pricing.formatUsd(10, 'en-US'), '$10.00');
    assert.ok(Object.isFrozen(first.amounts));
    assert.ok(Object.isFrozen(first.amounts.one));
    assert.equal(products[0].price, 10);
    update({ minPrice: 5, sort: 'price-desc' });
    assert.equal(pricing.getSnapshot(), first);
    assert.equal(rateCache.loadRates.mock.callCount(), 1);
    assert.equal(seen.at(-1), first);
    off();
    assert.equal(watchers.size, 0);
  },
);

test(
  'only homepage authority selects currency, ignoring visitor, metadata and block defaults',
  async (context) => {
    const { pricing, update, authority } = setup(context);
    pricing.setAuthoredCurrency('INR');
    update({ selectedCurrency: 'USD', currencySource: 'fallback' });
    const off = pricing.subscribe(() => {});
    assert.equal((await settled(pricing)).quote.target, 'EUR');
    update({ currencySource: 'visitor' });
    assert.equal((await settled(pricing)).quote.target, 'EUR');
    update({ currencySource: 'default', selectedCurrency: 'GBP' });
    assert.equal((await settled(pricing)).quote.target, 'EUR');
    pricing.setAuthoredCurrency(null);
    assert.equal(pricing.getSnapshot().quote.target, 'EUR');
    authority('USD');
    pricing.refresh();
    assert.equal((await settled(pricing)).quote.target, 'USD');
    off();
  },
);

test('payment refresh updates the shared Money snapshot and passes through strict rate refresh', async (context) => {
  const { pricing, rateCache } = setup(context);
  const off = pricing.subscribe(() => {});
  const first = await settled(pricing);
  rateCache.loadRates.mock.mockImplementation(async () => ['INR', 'EUR', 'GBP'].map((target) => ({
    base: 'USD',
    target,
    rate: 2,
    provider: 'frankfurter',
    asOf: '2026-11-29',
    fetchedAt: time,
    expiresAt: time + currencyConfig.rateCacheDurationMs,
  })));
  pricing.refresh({ refreshRates: true });
  assert.equal(pricing.getSnapshot().status, 'loading');
  assert.deepEqual(pricing.getSnapshot().amounts, {});
  const fresh = await settled(pricing);
  assert.equal(fresh.amounts.one.minorUnits, 2000);
  assert.notEqual(fresh.amounts.one.minorUnits, first.amounts.one.minorUnits);
  assert.deepEqual(rateCache.loadRates.mock.calls.at(-1).arguments, [{ refresh: true }]);
  rateCache.loadRates.mock.mockImplementation(async () => { throw Error('Offline'); });
  pricing.refresh({ refreshRates: true });
  const failed = await settled(pricing);
  assert.equal(failed.status, 'error');
  assert.equal(failed.quote, null);
  assert.deepEqual(failed.amounts, {});
  off();
});

test('payment fresh FX requirement survives overtaking product and automatic refreshes', async (context) => {
  const {
    pricing, loadCurrency, rateCache, update,
  } = setup(context);
  const off = pricing.subscribe(() => {});
  await settled(pricing);
  let release;
  loadCurrency.mock.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  pricing.refresh({ refreshRates: true });
  await Promise.resolve();
  update({ products: [...products] });
  pricing.refresh();
  await settled(pricing);
  assert.deepEqual(rateCache.loadRates.mock.calls.at(-1).arguments, [{ refresh: true }]);
  const current = pricing.getSnapshot();
  release({ currency: 'EUR', expiresAt: time + currencyConfig.rateCacheDurationMs });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(pricing.getSnapshot(), current);
  off();
});

test('missing rates fail closed without losing canonical USD threshold formatting', async (context) => {
  const { pricing } = setup(context, async () => { throw Error('Offline'); });
  const off = pricing.subscribe(() => {});
  const snapshot = await settled(pricing);
  assert.equal(snapshot.targetCurrency, 'EUR');
  assert.equal(snapshot.status, 'error');
  assert.equal(snapshot.quote, null);
  assert.deepEqual(snapshot.amounts, {});
  assert.equal(pricing.formatPrice('one', 'en-US'), null);
  assert.equal(pricing.formatUsd(10, 'en-US'), '$10.00');
  off();
});

test('conversion errors clear the whole snapshot without partially converted prices', async (context) => {
  const { pricing, update } = setup(context);
  const off = pricing.subscribe(() => {});
  await settled(pricing);
  update({ products: [...products, { id: 'unsafe', price: Number.MAX_SAFE_INTEGER, sourceCurrency: 'USD' }] });
  assert.equal(pricing.formatPrice('one'), null);
  const snapshot = await settled(pricing);
  assert.equal(snapshot.status, 'error');
  assert.equal(snapshot.quote, null);
  assert.deepEqual(snapshot.amounts, {});
  assert.equal(pricing.formatPrice('one'), null);
  assert.equal(pricing.formatUsd(10, 'en-US'), '$10.00');
  assert.equal(products[0].price, 10);
  off();
});

test('an expired snapshot refreshes on the next state update without retaining old prices', async (context) => {
  let clock = time;
  const { pricing, update, rateCache } = setup(context, undefined, () => clock);
  const off = pricing.subscribe(() => {});
  const first = await settled(pricing);
  clock = first.quote.expiresAt;
  update({ sort: 'price-desc' });
  assert.equal(pricing.formatPrice('one'), null);
  const refreshed = await settled(pricing);
  assert.equal(refreshed.status, 'ready');
  assert.equal(refreshed.quote.fetchedAt, clock);
  assert.equal(refreshed.amounts.one.currency, 'EUR');
  assert.equal(rateCache.loadRates.mock.callCount(), 2);
  off();
});

test(
  'rapid changes discard stale rate responses and never publish mixed currency amounts',
  async (context) => {
    const finish = [];
    const { pricing, authority } = setup(context, () => new Promise((resolve) => {
      finish.push(resolve);
    }));
    const snapshots = [];
    const off = pricing.subscribe((snapshot) => snapshots.push(snapshot));
    await new Promise(setImmediate);
    authority('GBP');
    pricing.refresh();
    assert.equal(pricing.formatPrice('one'), null);
    await new Promise(setImmediate);
    const quote = (target, rate) => ({
      base: 'USD',
      target,
      rate,
      provider: 'frankfurter',
      asOf: '2026-11-29',
      fetchedAt: time,
      expiresAt: time + currencyConfig.rateCacheDurationMs,
    });
    finish[1]([quote('GBP', 0.75)]);
    const latest = await settled(pricing);
    finish[0]([quote('EUR', 0.9)]);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(pricing.getSnapshot(), latest);
    assert.equal(latest.amounts.one.currency, 'GBP');
    snapshots.filter((snapshot) => snapshot.status === 'ready').forEach((snapshot) => {
      const amounts = Object.values(snapshot.amounts);
      assert(amounts.every((money) => money.currency === snapshot.quote.target));
    });
    off();
  },
);

test(
  'disconnection invalidates pending results and reconnecting obtains current prices',
  async (context) => {
    let finish;
    const {
      pricing, watchers,
    } = setup(context, () => new Promise((resolve) => { finish = resolve; }));
    const off = pricing.subscribe(() => {});
    await new Promise(setImmediate);
    off();
    finish([]);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(watchers.size, 0);
    const reconnected = settled(pricing);
    await new Promise(setImmediate);
    finish([]);
    assert.equal((await reconnected).status, 'error');
  },
);

test('configuration failure clears prices without a USD fallback and permits explicit recovery', async (context) => {
  const { pricing, failConfiguration } = setup(context);
  const off = pricing.subscribe(() => {});
  await settled(pricing);
  failConfiguration(true);
  pricing.refresh();
  assert.equal(pricing.formatPrice('one'), null);
  const failed = await settled(pricing);
  assert.equal(failed.status, 'error');
  assert.equal(failed.targetCurrency, null);
  assert.deepEqual(failed.amounts, {});
  assert.equal(pricing.formatUsd(10, 'en-US'), '$10.00');
  failConfiguration(false);
  pricing.refresh();
  assert.equal((await settled(pricing)).status, 'ready');
  off();
});

[
  ['no-cache, max-age=7200', false],
  ['no-store', false],
  ['max-age=7200, must-revalidate', true],
].forEach(([control, reusable]) => {
  test(`pricing generations respect configuration reuse for ${control}`, async (context) => {
    let calls = 0;
    const loadCurrency = createProductCurrencyLoader({
      origin: () => 'https://store.example',
      now: () => time,
      parse: (text) => text,
      fetchImpl: async () => {
        calls += 1;
        return new Response(calls === 1 ? 'EUR' : 'GBP', {
          headers: { 'content-type': 'text/html', 'cache-control': control },
        });
      },
    });
    const { pricing, update } = setup(context, undefined, () => time, { loadCurrency });
    const off = pricing.subscribe(() => {});
    assert.equal((await settled(pricing)).targetCurrency, 'EUR');
    update({ products: [...products] });
    assert.equal(pricing.formatPrice('one'), null);
    assert.equal((await settled(pricing)).targetCurrency, reusable ? 'EUR' : 'GBP');
    assert.equal(calls, reusable ? 1 : 2);
    off();
  });
});

test('expiry timer revalidates authority without state updates and clears old amounts', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = time;
  const { pricing, authority, loadCurrency } = setup(context, undefined, () => clock);
  const off = pricing.subscribe(() => {});
  await settled(pricing);
  authority('INR');
  clock += currencyConfig.rateCacheDurationMs;
  context.mock.timers.tick(currencyConfig.rateCacheDurationMs);
  assert.equal(pricing.getSnapshot().status, 'loading');
  assert.equal(pricing.formatPrice('one'), null);
  assert.equal((await settled(pricing)).targetCurrency, 'INR');
  assert.equal(loadCurrency.mock.callCount(), 2);
  off();
});

test('expired prices are invalidated on read after suspended timers', async (context) => {
  let clock = time;
  const { pricing } = setup(context, undefined, () => clock);
  const off = pricing.subscribe(() => {});
  await settled(pricing);
  clock += currencyConfig.rateCacheDurationMs;
  assert.equal(pricing.formatPrice('one'), null);
  assert.equal((await settled(pricing)).status, 'ready');
  off();
});

test('new subscriptions invalidate expired snapshots once without running timers', async (context) => {
  let clock = time;
  const {
    pricing, loadCurrency, rateCache, watchers,
  } = setup(context, undefined, () => clock);
  const existing = [];
  const off = pricing.subscribe((snapshot) => existing.push(snapshot));
  assert.deepEqual(existing.map(({ status }) => status), ['loading']);
  const expired = await settled(pricing);
  clock += currencyConfig.rateCacheDurationMs + 1;
  const seen = [];
  const offSecond = pricing.subscribe((snapshot) => seen.push(snapshot));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].status, 'loading');
  assert.notEqual(seen[0], expired);
  assert.deepEqual(seen[0].amounts, {});
  assert.equal(existing.at(-1), seen[0]);
  const current = await settled(pricing);
  assert.deepEqual(seen.map(({ status }) => status), ['loading', 'ready']);
  assert.equal(seen[1], current);
  assert.equal(loadCurrency.mock.callCount(), 2);
  assert.equal(rateCache.loadRates.mock.callCount(), 2);
  assert.equal(watchers.size, 1);
  offSecond();
  off();
  assert.equal(watchers.size, 0);
});

test('reentrant refresh never delivers an obsolete ready snapshot to later listeners', async (context) => {
  const { pricing } = setup(context);
  let refreshed = false;
  const first = pricing.subscribe((snapshot) => {
    if (snapshot.status === 'ready' && !refreshed) { refreshed = true; pricing.refresh(); }
  });
  const seen = [];
  const second = pricing.subscribe((snapshot) => seen.push(snapshot));
  await new Promise(setImmediate);
  assert.equal(seen.filter((snapshot) => snapshot.status === 'ready').length, 1);
  assert.equal(seen.at(-1), pricing.getSnapshot());
  first();
  second();
});

test('resume and BFCache restoration revalidate authority and last unsubscribe removes hooks', async (context) => {
  const lifecycle = Object.assign(new EventTarget(), {
    visibilityState: 'visible', defaultView: new EventTarget(),
  });
  const { pricing, authority, loadCurrency } = setup(context, undefined, () => time, { lifecycle });
  const off = pricing.subscribe(() => {});
  await settled(pricing);
  authority('INR');
  lifecycle.dispatchEvent(new Event('visibilitychange'));
  assert.equal(pricing.formatPrice('one'), null);
  assert.equal((await settled(pricing)).targetCurrency, 'INR');
  authority('GBP');
  const restored = Object.assign(new Event('pageshow'), { persisted: true });
  lifecycle.defaultView.dispatchEvent(restored);
  assert.equal((await settled(pricing)).targetCurrency, 'GBP');
  assert.equal(loadCurrency.mock.callCount(), 3);
  off();
  lifecycle.dispatchEvent(new Event('visibilitychange'));
  lifecycle.defaultView.dispatchEvent(restored);
  await new Promise(setImmediate);
  assert.equal(loadCurrency.mock.callCount(), 3);
});

test('late configuration responses and retained-array catalogue failures cannot expose prices', async (context) => {
  const finish = [];
  const { pricing, update } = setup(context, undefined, () => time, {
    loadCurrency: () => new Promise((resolve) => { finish.push(resolve); }),
  });
  const off = pricing.subscribe(() => {});
  await new Promise(setImmediate);
  pricing.refresh();
  await new Promise(setImmediate);
  finish[1]({ currency: 'INR', expiresAt: time + 60000 });
  const current = await settled(pricing);
  finish[0]({ currency: 'GBP', expiresAt: time + 60000 });
  await new Promise(setImmediate);
  assert.equal(pricing.getSnapshot(), current);
  update({ status: 'error' });
  assert.equal(pricing.formatPrice('one'), null);
  assert.equal(pricing.getSnapshot().status, 'idle');
  off();
});

test('one quote atomically supplies current, original, savings and canonical percentages in all targets', async (context) => {
  const { pricing, authority, update } = setup(context);
  const off = pricing.subscribe(() => {});
  await settled(pricing);
  update({
    products: [
      { ...products[0], originalPrice: 20, discountPercentage: 90 },
      { ...products[1], originalPrice: 20 },
      {
        ...products[0], id: 'demo', originalPrice: 20, pdpContentProvenance: { kind: 'demonstration' },
      },
      { ...products[0], id: 'equal', originalPrice: 10 },
      { ...products[0], id: 'lower', originalPrice: 5 },
      { ...products[0], id: 'percentage-only', discountPercentage: 20 },
      { ...products[0], id: 'invalid-original', originalPrice: NaN },
      { ...products[0], id: 'unsafe-original', originalPrice: Number.MAX_VALUE },
    ],
  });
  await settled(pricing);
  await ['USD', 'INR', 'EUR', 'GBP'].reduce(async (previous, currency) => {
    await previous;
    authority(currency);
    pricing.refresh();
    assert.equal(pricing.formatComparison('one'), null);
    assert.deepEqual(pricing.getSnapshot().comparisons, {});
    const snapshot = await settled(pricing);
    const comparison = snapshot.comparisons.one;
    assert.equal(comparison.current, snapshot.amounts.one);
    assert.equal(comparison.original.currency, currency);
    assert.equal(comparison.savings.currency, currency);
    assert.equal(comparison.percentage, 50);
    assert.equal(snapshot.comparisons.two.percentage, 100);
    assert.equal(pricing.formatComparison('one', 'en').percentage, '50');
    assert.equal(pricing.formatComparison('one', 'en').current, pricing.formatPrice('one', 'en'));
    assert.deepEqual(Object.keys(snapshot.comparisons), ['one', 'two']);
    assert(Object.isFrozen(snapshot.comparisons));
    assert(Object.isFrozen(comparison));
    assert.equal(snapshot.amounts['unsafe-original'].minorUnits, snapshot.amounts.one.minorUnits);
  }, Promise.resolve());
  off();
});

['local', 'dummyjson'].forEach((source) => {
  test(`${source} normalized trusted originals supply comparisons without inventing missing prices`, async (context) => {
    const records = [
      { price: 80, originalPrice: 100, discountPercentage: 20 },
      { price: 80, discountPercentage: 20 },
      { price: 80, originalPrice: 80, discountPercentage: 0 },
      { price: 0, originalPrice: 0, discountPercentage: 0 },
      { price: 80, originalPrice: 100, discountPercentage: 20 },
    ];
    let catalogue;
    if (source === 'local') {
      catalogue = normalizeLocalCatalogue(records.map((record, index) => ({
        id: String(index + 1).padStart(3, '0'),
        name: 'Local pricing fixture',
        ...record,
        ...(index === 4 ? { pdpContentProvenance: { kind: 'demonstration' } } : {}),
      })));
    } else {
      const provider = [...records, { price: 80, discountPercentage: 20 }]
        .map((record, index) => ({ id: index + 1, title: 'API pricing fixture', ...record }));
      catalogue = normalizeDummyJSONCatalogue({
        products: provider, total: provider.length, skip: 0, limit: 0,
      }, 'https://dummyjson.com/products', {
        1: { originalPrice: 120 },
        5: { pdpContentProvenance: { kind: 'demonstration' } },
        6: {
          originalPrice: 100,
          pdpContentProvenance: { kind: 'provider', source: 'Curated pricing test fixture' },
        },
      });
    }
    const { pricing, authority, update } = setup(context);
    authority('INR');
    update({ products: catalogue });
    const off = pricing.subscribe(() => {});
    const snapshot = await settled(pricing);
    const eligible = source === 'local' ? ['001'] : ['1', '6'];
    assert.equal(snapshot.targetCurrency, 'INR');
    assert.deepEqual(Object.keys(snapshot.comparisons), eligible);
    eligible.forEach((id) => {
      assert.equal(catalogue.find((product) => product.id === id).originalPrice, 100);
      assert.deepEqual(pricing.formatComparison(id, 'en'), {
        current: '\u20b97,200.00', original: '\u20b99,000.00', savings: '\u20b91,800.00', percentage: '20',
      });
      assert.equal(snapshot.comparisons[id].current, snapshot.amounts[id]);
    });
    catalogue.forEach((product) => {
      assert.equal(product.sourceCurrency, 'USD');
      assert(Object.isFrozen(product));
      if (!eligible.includes(product.id)) assert.equal(pricing.formatComparison(product.id), null);
    });
    assert.equal(catalogue[0].price, 80);
    assert.equal(Object.hasOwn(catalogue[1], 'originalPrice'), false);
    off();
  });
});

test('comparison maps preserve prototype-like opaque product identifiers', async (context) => {
  const { pricing, update } = setup(context);
  const off = pricing.subscribe(() => {});
  await settled(pricing);
  update({
    products: ['__proto__', 'constructor'].map((id) => ({
      id, price: 10, originalPrice: 20, sourceCurrency: 'USD',
    })),
  });
  const snapshot = await settled(pricing);
  assert.deepEqual(Object.keys(snapshot.comparisons), ['__proto__', 'constructor']);
  assert.equal(pricing.formatComparison('__proto__', 'en').percentage, '50');
  assert.equal(pricing.formatComparison('constructor', 'en').current, '\u20ac9.00');
  off();
});
