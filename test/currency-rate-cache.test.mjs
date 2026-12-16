/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createCurrencyRateCache from '../scripts/services/currency-rate-cache.js';
import createFrankfurterRateProvider from '../scripts/services/frankfurter-rate-provider.js';
import currencyConfig from '../scripts/config/currency.js';
import { ProductServiceError } from '../scripts/services/product-service.js';

const initialTime = Date.UTC(2026, 10, 27, 12);
const duration = currencyConfig.rateCacheDurationMs;

function ratesFor(fetchedAt = initialTime) {
  return ['INR', 'EUR', 'GBP'].map((target, index) => ({
    base: 'USD',
    target,
    rate: [90, 0.9, 0.75][index],
    asOf: new Date(fetchedAt - index * 86400000).toISOString().slice(0, 10),
    provider: 'frankfurter',
    fetchedAt,
    expiresAt: fetchedAt + duration,
  }));
}

function createCache(context, implementation) {
  let time = initialTime;
  const now = context.mock.fn(() => time);
  const provider = { loadRates: context.mock.fn(implementation ?? (async () => ratesFor(time))) };
  return {
    cache: createCurrencyRateCache({ provider, now }),
    provider,
    now,
    setTime(value) { time = value; },
  };
}

function runCases(context, values, callback) {
  return values.reduce((previous, value, index) => previous.then(() => context.test(
    `case ${index + 1}`,
    (nestedContext) => callback(nestedContext, value),
  )), Promise.resolve());
}

test('imports, shared cache and factory construction are request-free', async (context) => {
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected request');
  });
  const url = new URL('../scripts/services/currency-rate-cache.js?imports', import.meta.url);
  const first = await import(url.href);
  const second = await import(url.href);
  const { cache, provider, now } = createCache(context);
  assert.equal(first.currencyRateCache, second.currencyRateCache);
  assert.deepEqual(Object.keys(first.currencyRateCache), ['loadRates']);
  assert.deepEqual(Object.keys(cache), ['loadRates']);
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal(provider.loadRates.mock.callCount(), 0);
  assert.equal(now.mock.callCount(), 0);
});

test('stores detached immutable records and reuses valid cache identity without extending expiry', async (context) => {
  const payload = ratesFor();
  const { cache, provider, setTime } = createCache(context, async () => payload);
  const first = await cache.loadRates();
  assert.deepEqual(first, payload);
  assert.notEqual(first, payload);
  assert.notEqual(first[0], payload[0]);
  assert.ok(Object.isFrozen(first));
  first.forEach((rate) => {
    assert.ok(Object.isFrozen(rate));
    assert.throws(() => { rate.rate = 1; }, TypeError);
  });
  assert.throws(() => first.push({}), TypeError);
  payload[0].rate = 999;
  payload[1].base = 'EUR';
  payload.pop();
  setTime(initialTime + duration - 1);
  assert.equal(await cache.loadRates(), first);
  assert.equal(first[0].rate, 90);
  assert.equal(first[0].expiresAt, initialTime + duration);
  assert.equal(provider.loadRates.mock.callCount(), 1);
});

test('payment refresh bypasses a warm cache while ordinary browsing still reuses it', async (context) => {
  const { cache, provider } = createCache(context);
  const first = await cache.loadRates();
  assert.equal(await cache.loadRates(), first);
  assert.equal(provider.loadRates.mock.callCount(), 1);
  const fresh = await cache.loadRates({ refresh: true });
  assert.notEqual(fresh, first);
  assert.deepEqual(provider.loadRates.mock.calls[1].arguments, [{ refresh: true }]);
  assert.equal(await cache.loadRates(), fresh);
  assert.equal(provider.loadRates.mock.callCount(), 2);
});

test('payment refresh does not reuse an in-flight browsing result', async (context) => {
  const pending = [];
  const { cache, provider } = createCache(context, () => new Promise((resolve) => pending.push(resolve)));
  const browsing = cache.loadRates();
  const payment = cache.loadRates({ refresh: true });
  const duplicate = cache.loadRates({ refresh: true });
  await Promise.resolve();
  pending[0](ratesFor());
  await browsing;
  await Promise.resolve();
  const fresh = ratesFor().map((entry) => ({ ...entry, rate: entry.rate + 1 }));
  pending[1](fresh);
  assert.deepEqual(await payment, fresh);
  assert.equal(await duplicate, await payment);
  assert.equal(provider.loadRates.mock.callCount(), 2);
});

test('payment refresh bypasses browser HTTP cache through the shared provider', async (context) => {
  const fetchImpl = context.mock.fn(async () => ({
    ok: true,
    json: async () => ratesFor().map((entry) => ({
      base: entry.base, quote: entry.target, rate: entry.rate, date: entry.asOf,
    })),
  }));
  const provider = createFrankfurterRateProvider({ fetchImpl, now: () => initialTime });
  const cache = createCurrencyRateCache({ provider, now: () => initialTime });
  await cache.loadRates();
  assert.equal(fetchImpl.mock.calls[0].arguments[1].cache, undefined);
  await cache.loadRates({ refresh: true });
  assert.equal(fetchImpl.mock.calls[1].arguments[1].cache, 'no-store');
});

test('deduplicates initial and expired refresh requests with the same promise', async (context) => {
  let finish;
  const { cache, provider, setTime } = createCache(context, () => new Promise((resolve) => {
    finish = resolve;
  }));
  const first = cache.loadRates();
  assert.equal(cache.loadRates(), first);
  await Promise.resolve();
  assert.equal(provider.loadRates.mock.callCount(), 1);
  finish(ratesFor());
  const initial = await first;
  setTime(initialTime + duration);
  const refresh = cache.loadRates();
  assert.equal(cache.loadRates(), refresh);
  await Promise.resolve();
  assert.equal(provider.loadRates.mock.callCount(), 2);
  finish(ratesFor(initialTime + duration));
  const fresh = await refresh;
  assert.notEqual(fresh, initial);
  assert.equal(await cache.loadRates(), fresh);
});

test('provider reentrant calls share the assigned in-flight promise', async (context) => {
  let reentrant;
  const { cache, provider } = createCache(context, async () => {
    reentrant = cache.loadRates();
    return ratesFor();
  });
  const pending = cache.loadRates();
  await pending;
  assert.equal(reentrant, pending);
  assert.equal(provider.loadRates.mock.callCount(), 1);
});

test('refreshes exactly at the earliest record expiration while preserving base and individual dates', async (context) => {
  const payload = ratesFor();
  payload[1].fetchedAt -= 3600000;
  payload[1].expiresAt -= 3600000;
  const { cache, provider, setTime } = createCache(context, async () => payload);
  const first = await cache.loadRates();
  assert.deepEqual(
    first.map(({ base, target, asOf }) => ({ base, target, asOf })),
    payload.map(({ base, target, asOf }) => ({ base, target, asOf })),
  );
  setTime(payload[1].expiresAt - 1);
  assert.equal(await cache.loadRates(), first);
  const refreshTime = payload[1].expiresAt;
  setTime(refreshTime);
  provider.loadRates.mock.mockImplementation(async () => ratesFor(refreshTime));
  assert.notEqual(await cache.loadRates(), first);
  assert.equal(provider.loadRates.mock.callCount(), 2);
});

test('a calendar day change does not expire rates before their configured lifetime', async (context) => {
  const { cache, provider, setTime } = createCache(context);
  const first = await cache.loadRates();
  setTime(initialTime + 13 * 3600000);
  assert.equal(await cache.loadRates(), first);
  assert.equal(provider.loadRates.mock.callCount(), 1);
});

test('factory caches are independent even when wrapping the same provider', async (context) => {
  const { cache, provider, now } = createCache(context);
  const second = createCurrencyRateCache({ provider, now });
  const firstRates = await cache.loadRates();
  const secondRates = await second.loadRates();
  assert.notEqual(firstRates, secondRates);
  assert.equal(await cache.loadRates(), firstRates);
  assert.equal(await second.loadRates(), secondRates);
  assert.equal(provider.loadRates.mock.callCount(), 2);
});

test('failed initial requests share rejection identity, clear pending state, and permit a later call', async (context) => {
  await runCases(context, [
    new ProductServiceError('NETWORK_ERROR', 'Offline'),
    new ProductServiceError('HTTP_ERROR', 'Unavailable', 503),
    new ProductServiceError('INVALID_JSON', 'JSON'),
    new Error('Unexpected provider failure'), null, undefined,
  ], async (nestedContext, failure) => {
    const { cache, provider } = createCache(nestedContext, async () => { throw failure; });
    const pending = cache.loadRates();
    assert.equal(cache.loadRates(), pending);
    await assert.rejects(pending, (error) => error === failure);
    assert.equal(provider.loadRates.mock.callCount(), 1);
    provider.loadRates.mock.mockImplementation(async () => ratesFor());
    const ready = await cache.loadRates();
    assert.equal(await cache.loadRates(), ready);
    assert.equal(provider.loadRates.mock.callCount(), 2);
  });
});

test('synchronous provider failures use the promise lifecycle and never poison the cache', async (context) => {
  const failure = new ProductServiceError('NETWORK_ERROR', 'Synchronous');
  const { cache, provider } = createCache(context, () => { throw failure; });
  const pending = cache.loadRates();
  assert.equal(cache.loadRates(), pending);
  await assert.rejects(pending, (error) => error === failure);
  provider.loadRates.mock.mockImplementation(async () => ratesFor());
  await cache.loadRates();
  assert.equal(provider.loadRates.mock.callCount(), 2);
});

test('a failed refresh never serves stale rates and a later request can succeed', async (context) => {
  const { cache, provider, setTime } = createCache(context);
  const first = await cache.loadRates();
  setTime(initialTime + duration);
  provider.loadRates.mock.mockImplementation(async () => {
    throw new ProductServiceError('NETWORK_ERROR', 'Offline');
  });
  const pending = cache.loadRates();
  assert.equal(cache.loadRates(), pending);
  await assert.rejects(pending, { code: 'NETWORK_ERROR' });
  assert.equal(provider.loadRates.mock.callCount(), 2);
  provider.loadRates.mock.mockImplementation(async () => ratesFor(initialTime + duration));
  assert.notEqual(await cache.loadRates(), first);
  assert.equal(provider.loadRates.mock.callCount(), 3);
});

test('rejects malformed, missing, duplicate, unsupported and incorrectly attributed batches', async (context) => {
  const valid = ratesFor();
  await runCases(context, [
    null, undefined, {}, [], [null, valid[1], valid[2]], [[], valid[1], valid[2]],
    new Array(3),
    valid.slice(0, 2), [...valid, valid[0]], [valid[0], valid[0], valid[2]],
    valid.map((rate) => ({ ...rate, base: 'EUR' })),
    valid.map((rate) => ({ ...rate, target: 'USD' })),
    valid.map((rate) => ({ ...rate, target: 'JPY' })),
    valid.map((rate) => ({ ...rate, target: rate.target.toLowerCase() })),
    valid.map((rate) => ({ ...rate, provider: 'ecb' })),
  ], async (nestedContext, payload) => {
    const { cache, provider } = createCache(nestedContext, async () => payload);
    await assert.rejects(cache.loadRates(), (error) => {
      assert.ok(error instanceof ProductServiceError);
      assert.equal(error.code, 'INVALID_DATA');
      assert.equal(error.status, null);
      return true;
    });
    provider.loadRates.mock.mockImplementation(async () => ratesFor());
    await cache.loadRates();
    assert.equal(provider.loadRates.mock.callCount(), 2);
  });
});

test('validates rates and exact UTC observation dates before storing data', async (context) => {
  await runCases(context, [
    { rate: 0 }, { rate: -1 }, { rate: Infinity }, { rate: NaN }, { rate: '90' },
    { rate: null }, { rate: true }, { asOf: '2026-02-29' }, { asOf: '2026-04-31' },
    { asOf: '2026-11-28' }, { asOf: '2026-11-27T00:00:00Z' }, { asOf: ' 2026-11-27' },
    { asOf: undefined },
  ], async (nestedContext, fields) => {
    const payload = ratesFor();
    Object.assign(payload[0], fields);
    const { cache } = createCache(nestedContext, async () => payload);
    await assert.rejects(cache.loadRates(), { code: 'INVALID_DATA' });
  });
});

test('validates timestamps, lifetime relationships, freshness and future fetch times', async (context) => {
  await runCases(context, [
    { fetchedAt: NaN }, { fetchedAt: -1 }, { fetchedAt: 0.5 }, { fetchedAt: '123' },
    { expiresAt: Infinity }, { expiresAt: undefined }, { expiresAt: initialTime },
    { expiresAt: initialTime + duration + 1 }, { expiresAt: initialTime + duration - 1 },
    { fetchedAt: initialTime + 1, expiresAt: initialTime + duration + 1 },
    { fetchedAt: initialTime - duration, expiresAt: initialTime },
    { fetchedAt: Number.MAX_SAFE_INTEGER, expiresAt: Number.MAX_SAFE_INTEGER },
  ], async (nestedContext, fields) => {
    const payload = ratesFor();
    Object.assign(payload[0], fields);
    const { cache, provider } = createCache(nestedContext, async () => payload);
    await assert.rejects(cache.loadRates(), { code: 'INVALID_DATA' });
    provider.loadRates.mock.mockImplementation(async () => ratesFor());
    await cache.loadRates();
    assert.equal(provider.loadRates.mock.callCount(), 2);
  });
});

test('checks data freshness at settlement rather than only request start', async (context) => {
  let finish;
  const { cache, provider, setTime } = createCache(context, () => new Promise((resolve) => {
    finish = resolve;
  }));
  const pending = cache.loadRates();
  const rejection = assert.rejects(pending, { code: 'INVALID_DATA' });
  await Promise.resolve();
  setTime(initialTime + duration);
  finish(ratesFor());
  await rejection;
  provider.loadRates.mock.mockImplementation(async () => ratesFor(initialTime + duration));
  await cache.loadRates();
});

test('clock rollback invalidates cache even when the old fetchedAt is not in the future', async (context) => {
  const { cache, provider, setTime } = createCache(context);
  const first = await cache.loadRates();
  setTime(initialTime + 7200000);
  assert.equal(await cache.loadRates(), first);
  setTime(initialTime + 3600000);
  const fresh = await cache.loadRates();
  assert.notEqual(fresh, first);
  assert.equal(fresh[0].fetchedAt, initialTime + 3600000);
  assert.equal(provider.loadRates.mock.callCount(), 2);
});

test('rollback before fetchedAt cannot reuse old data or reinsert future data', async (context) => {
  const payload = ratesFor();
  const { cache, provider, setTime } = createCache(context, async () => payload);
  await cache.loadRates();
  setTime(initialTime - 1000);
  await assert.rejects(cache.loadRates(), { code: 'INVALID_DATA' });
  provider.loadRates.mock.mockImplementation(async () => ratesFor(initialTime - 1000));
  const fresh = await cache.loadRates();
  assert.equal(fresh[0].fetchedAt, initialTime - 1000);
  assert.equal(provider.loadRates.mock.callCount(), 3);
});

test('invalid clock readings reject safely and invalidate a retained batch', async (context) => {
  await runCases(
    context,
    [NaN, Infinity, -1, 0.5, '123', Number.MAX_SAFE_INTEGER],
    async (nestedContext, time) => {
      const { cache, provider, setTime } = createCache(nestedContext);
      const first = await cache.loadRates();
      setTime(time);
      await assert.rejects(cache.loadRates(), { code: 'INVALID_DATA' });
      assert.equal(provider.loadRates.mock.callCount(), 1);
      setTime(initialTime);
      assert.notEqual(await cache.loadRates(), first);
      assert.equal(provider.loadRates.mock.callCount(), 2);
    },
  );
});

test('real provider stays uncached while the wrapper shares requests and refreshes', async (context) => {
  let time = initialTime;
  const now = () => time;
  const fetchImpl = context.mock.fn(async () => ({
    ok: true,
    json: async () => ratesFor(time).map((rate) => ({
      base: rate.base, quote: rate.target, rate: rate.rate, date: rate.asOf,
    })),
  }));
  const provider = createFrankfurterRateProvider({ fetchImpl, now });
  const cache = createCurrencyRateCache({ provider, now });
  const first = cache.loadRates();
  assert.equal(cache.loadRates(), first);
  const rates = await first;
  assert.equal(await cache.loadRates(), rates);
  assert.equal(fetchImpl.mock.callCount(), 1);
  await provider.loadRates();
  await provider.loadRates();
  assert.equal(fetchImpl.mock.callCount(), 3);
  time += duration;
  const refresh = cache.loadRates();
  assert.equal(cache.loadRates(), refresh);
  await refresh;
  assert.equal(fetchImpl.mock.callCount(), 4);
});

test('default provider uses the injected clock and shared consumers deduplicate requests', async (context) => {
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ratesFor().map((rate) => ({
      base: rate.base, quote: rate.target, rate: rate.rate, date: rate.asOf,
    })),
  }));
  const cache = createCurrencyRateCache({ now: () => initialTime });
  const rates = await cache.loadRates();
  assert.equal(rates[0].fetchedAt, initialTime);
  const url = new URL('../scripts/services/currency-rate-cache.js?shared', import.meta.url);
  const firstConsumer = await import(url.href);
  const secondConsumer = await import(url.href);
  const first = firstConsumer.currencyRateCache.loadRates();
  assert.equal(secondConsumer.currencyRateCache.loadRates(), first);
  const shared = await first;
  assert.equal(await secondConsumer.currencyRateCache.loadRates(), shared);
  assert.equal(fetchMock.mock.callCount(), 2);
});
