/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createProductPricingService from '../scripts/services/product-pricing-service.js';
import createCurrencyService from '../scripts/services/currency-service.js';
import currencyConfig from '../scripts/config/currency.js';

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

function setup(context, implementation, now = () => time) {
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
  const pricing = createProductPricingService({ store, currencyService, now });
  return {
    pricing,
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
  'authored currency is used only for fallback, including explicit visitor USD precedence',
  async (context) => {
    const { pricing, update } = setup(context);
    pricing.setAuthoredCurrency('INR');
    update({ selectedCurrency: 'USD', currencySource: 'fallback' });
    const off = pricing.subscribe(() => {});
    assert.equal((await settled(pricing)).quote.target, 'INR');
    update({ currencySource: 'visitor' });
    assert.equal((await settled(pricing)).quote.target, 'USD');
    update({ currencySource: 'default', selectedCurrency: 'GBP' });
    assert.equal((await settled(pricing)).quote.target, 'GBP');
    pricing.setAuthoredCurrency(null);
    assert.equal(pricing.getSnapshot().quote.target, 'GBP');
    off();
  },
);

test('missing rates apply the same USD fallback to every displayed amount', async (context) => {
  const { pricing } = setup(context, async () => { throw Error('Offline'); });
  const off = pricing.subscribe(() => {});
  const snapshot = await settled(pricing);
  assert.equal(snapshot.targetCurrency, 'EUR');
  assert.equal(snapshot.quote.target, 'USD');
  assert.equal(snapshot.amounts.one.currency, 'USD');
  assert.equal(snapshot.amounts.two.currency, 'USD');
  assert.equal(pricing.formatPrice('one', 'en-US'), '$10.00');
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
  assert.equal(pricing.formatUsd(10), null);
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
    const { pricing, update } = setup(context, () => new Promise((resolve) => {
      finish.push(resolve);
    }));
    const snapshots = [];
    const off = pricing.subscribe((snapshot) => snapshots.push(snapshot));
    await Promise.resolve();
    update({ selectedCurrency: 'GBP' });
    assert.equal(pricing.formatPrice('one'), null);
    await Promise.resolve();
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
    await Promise.resolve();
    off();
    finish([]);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(watchers.size, 0);
    const reconnected = settled(pricing);
    await Promise.resolve();
    finish([]);
    assert.equal((await reconnected).quote.target, 'USD');
  },
);
