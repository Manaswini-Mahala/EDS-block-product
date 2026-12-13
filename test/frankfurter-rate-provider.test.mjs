/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createFrankfurterRateProvider from '../scripts/services/frankfurter-rate-provider.js';
import currencyConfig from '../scripts/config/currency.js';
import { ProductServiceError } from '../scripts/services/product-service.js';

const fetchedAt = Date.UTC(2026, 10, 27, 12);
const rows = [
  {
    date: '2026-11-27', base: 'USD', quote: 'EUR', rate: 0.9,
  },
  {
    date: '2026-11-26', base: 'USD', quote: 'GBP', rate: 0.75,
  },
  {
    date: '2026-11-25', base: 'USD', quote: 'INR', rate: 90,
  },
];

function responseFor(payload = rows) {
  return { ok: true, status: 200, json: async () => structuredClone(payload) };
}

function createProvider(context, implementation = async () => responseFor()) {
  const fetchImpl = context.mock.fn(implementation);
  const now = context.mock.fn(() => fetchedAt);
  return { provider: createFrankfurterRateProvider({ fetchImpl, now }), fetchImpl, now };
}

function runCases(context, values, callback) {
  return values.reduce((previous, value, index) => previous.then(() => context.test(
    `case ${index + 1}`,
    (nestedContext) => callback(nestedContext, value),
  )), Promise.resolve());
}

test('imports and constructs without fetching or reading the clock', async (context) => {
  const fetchImpl = context.mock.method(globalThis, 'fetch', async () => responseFor());
  const now = context.mock.fn(() => fetchedAt);
  const url = new URL('../scripts/services/frankfurter-rate-provider.js?imports', import.meta.url);
  const { default: createFresh } = await import(url.href);
  assert.deepEqual(Object.keys(createFresh({ now })), ['loadRates']);
  assert.equal(fetchImpl.mock.callCount(), 0);
  assert.equal(now.mock.callCount(), 0);
  await createFresh({ now }).loadRates();
  assert.equal(fetchImpl.mock.callCount(), 1);
});

test('requests all configured non-USD targets once and normalizes immutable ordered rates', async (context) => {
  const { provider, fetchImpl, now } = createProvider(context);
  const rates = await provider.loadRates();
  const [url, options] = fetchImpl.mock.calls[0].arguments;
  assert.equal(url.origin + url.pathname, 'https://api.frankfurter.dev/v2/rates');
  assert.equal(url.searchParams.get('base'), 'USD');
  assert.equal(url.searchParams.get('quotes'), 'INR,EUR,GBP');
  assert.equal(url.searchParams.get('date'), '2026-11-27');
  assert.deepEqual([...url.searchParams.keys()], ['base', 'quotes', 'date']);
  assert.ok(options.signal instanceof AbortSignal);
  assert.deepEqual(rates, ['INR', 'EUR', 'GBP'].map((target) => {
    const row = rows.find((entry) => entry.quote === target);
    return {
      base: 'USD',
      target,
      rate: row.rate,
      asOf: row.date,
      provider: 'frankfurter',
      fetchedAt,
      expiresAt: fetchedAt + currencyConfig.rateCacheDurationMs,
    };
  }));
  assert.ok(Object.isFrozen(rates));
  rates.forEach((rate) => {
    assert.ok(Object.isFrozen(rate));
    assert.throws(() => { rate.rate = 1; }, TypeError);
  });
  assert.throws(() => rates.push({}), TypeError);
  assert.equal(fetchImpl.mock.callCount(), 1);
  assert.equal(now.mock.callCount(), 2);
});

test('returns detached records and discards unrelated provider properties', async (context) => {
  const payload = structuredClone(rows);
  payload[0].providers = [{ key: 'ecb' }];
  const { provider } = createProvider(context, async () => ({
    ok: true, json: async () => payload,
  }));
  const rates = await provider.loadRates();
  const euro = rates.find((rate) => rate.target === 'EUR');
  assert.notEqual(euro, payload[0]);
  assert.equal('providers' in euro, false);
  payload[0].rate = 99;
  assert.equal(euro.rate, 0.9);
  assert.equal(Object.isFrozen(payload[0]), false);
});

test('every sequential and concurrent call makes a fresh request without caching', async (context) => {
  const { provider, fetchImpl, now } = createProvider(context);
  const first = await provider.loadRates();
  const second = await provider.loadRates();
  assert.notEqual(first, second);
  assert.notEqual(first[0], second[0]);
  const pending = provider.loadRates();
  const another = provider.loadRates();
  assert.notEqual(pending, another);
  await Promise.all([pending, another]);
  assert.equal(fetchImpl.mock.callCount(), 4);
  assert.equal(now.mock.callCount(), 8);
  const signals = fetchImpl.mock.calls.map(({ arguments: args }) => args[1].signal);
  assert.equal(new Set(signals).size, 4);
});

test('rejects malformed arrays, rows, wrong bases, missing, duplicate and unsupported targets', async (context) => {
  await runCases(context, [
    null, {}, 'rates', [], [null], [1], [[]],
    rows.slice(0, 2), [...rows, rows[0]],
    rows.map((row) => ({ ...row, base: 'EUR' })),
    rows.map((row) => ({ ...row, base: 'usd' })),
    rows.map((row) => ({ ...row, quote: row.quote.toLowerCase() })),
    [...rows, { ...rows[0], quote: 'USD', rate: 1 }],
    [...rows, { ...rows[0], quote: 'JPY' }],
    rows.map((row) => ({ ...row, quote: ' INR ' })),
    rows.map(({ base, date, rate }) => ({ base, date, rate })),
  ], async (nestedContext, payload) => {
    const { provider, fetchImpl } = createProvider(nestedContext, async () => responseFor(payload));
    await assert.rejects(provider.loadRates(), (error) => {
      assert.ok(error instanceof ProductServiceError);
      assert.equal(error.code, 'INVALID_DATA');
      assert.equal(error.status, null);
      return true;
    });
    assert.equal(fetchImpl.mock.callCount(), 1);
  });
});

test('rejects nonnumeric, nonfinite and nonpositive rates without coercion', async (context) => {
  await runCases(
    context,
    [0, -1, NaN, Infinity, -Infinity, '0.9', null, undefined, true, {}, []],
    async (nestedContext, rate) => {
      const payload = rows.map((row, index) => (index === 0 ? { ...row, rate } : row));
      const { provider } = createProvider(nestedContext, async () => responseFor(payload));
      await assert.rejects(provider.loadRates(), { code: 'INVALID_DATA' });
    },
  );
});

test('rejects malformed, impossible and future observation dates', async (context) => {
  await runCases(context, [
    '2026-02-29', '2026-04-31', '2026-13-01', '2026-00-01', '2026-01-00',
    '2026-11-28', '2026-11-27T00:00:00Z', ' 2026-11-27', '2026-1-01',
    'not-a-date', null, undefined, {},
  ], async (nestedContext, date) => {
    const payload = rows.map((row, index) => (index === 0 ? { ...row, date } : row));
    const { provider } = createProvider(nestedContext, async () => responseFor(payload));
    await assert.rejects(provider.loadRates(), { code: 'INVALID_DATA' });
  });
});

test('accepts leap days and differing observation dates and uses the injected UTC day', async (context) => {
  const payload = rows.map((row) => ({ ...row, date: '2024-02-29' }));
  const { provider, now } = createProvider(context, async () => responseFor(payload));
  assert.ok((await provider.loadRates()).every((rate) => rate.asOf === '2024-02-29'));
  now.mock.mockImplementation(() => Date.parse('2026-11-27T00:30:00+02:00'));
  payload[0].date = '2026-11-27';
  await assert.rejects(provider.loadRates(), { code: 'INVALID_DATA' });
  payload[0].date = '2026-11-26';
  await provider.loadRates();
});

test('dates normal and forced requests by UTC across local midnight and subsequent UTC days', async (context) => {
  let time = Date.parse('2026-11-28T02:30:00+05:30');
  const fetchImpl = context.mock.fn(async () => responseFor());
  const provider = createFrankfurterRateProvider({ fetchImpl, now: () => time });
  await provider.loadRates();
  time = Date.parse('2026-11-28T00:30:00Z');
  await provider.loadRates({ refresh: true });
  const [normal, refreshed] = fetchImpl.mock.calls.map(({ arguments: args }) => args);
  assert.equal(normal[0].searchParams.get('date'), '2026-11-27');
  assert.equal(normal[1].cache, undefined);
  assert.equal(refreshed[0].searchParams.get('date'), '2026-11-28');
  assert.equal(refreshed[1].cache, 'no-store');
  assert.notEqual(normal[0], refreshed[0]);
});

test('weekends and holidays retain previous-business-day observations and fresh receipt metadata', async (context) => {
  const payload = rows.map((row) => ({ ...row, date: '2026-12-24' }));
  const fetchImpl = context.mock.fn(async () => responseFor(payload));
  let time = Date.parse('2026-12-25T12:00:00Z');
  const provider = createFrankfurterRateProvider({ fetchImpl, now: () => time });
  const holiday = await provider.loadRates();
  time = Date.parse('2026-12-27T12:00:00Z');
  const weekend = await provider.loadRates({ refresh: true });
  assert.equal(fetchImpl.mock.calls[0].arguments[0].searchParams.get('date'), '2026-12-25');
  assert.equal(fetchImpl.mock.calls[1].arguments[0].searchParams.get('date'), '2026-12-27');
  [holiday, weekend].forEach((rates) => {
    assert.ok(rates.every((rate) => rate.asOf === '2026-12-24'));
    assert.ok(rates.every((rate) => (
      rate.expiresAt === rate.fetchedAt + currencyConfig.rateCacheDurationMs
    )));
  });
  assert.equal(weekend[0].fetchedAt, time);
});

test('a local-calendar-today observation still fails when it is in the UTC future', async (context) => {
  const payload = rows.map((row) => ({ ...row, date: '2026-11-28' }));
  const fetchImpl = context.mock.fn(async () => responseFor(payload));
  const provider = createFrankfurterRateProvider({
    fetchImpl, now: () => Date.parse('2026-11-28T02:30:00+05:30'),
  });
  await assert.rejects(provider.loadRates({ refresh: true }), {
    code: 'INVALID_DATA', message: 'Invalid Frankfurter rates: observation date.',
  });
  assert.equal(fetchImpl.mock.calls[0].arguments[0].searchParams.get('date'), '2026-11-27');
});

test('rejects invalid clock timestamps', async (context) => {
  await runCases(
    context,
    [NaN, Infinity, -1, 0.5, '123', Number.MAX_SAFE_INTEGER],
    async (nestedContext, timestamp) => {
      const { provider, now } = createProvider(nestedContext);
      now.mock.mockImplementation(() => timestamp);
      await assert.rejects(provider.loadRates(), { code: 'INVALID_DATA' });
    },
  );
});

test('uses structured failures for network, HTTP and JSON errors without retries', async (context) => {
  await runCases(context, [
    ['NETWORK_ERROR', null, async () => { throw new Error('Private transport details'); }],
    ['HTTP_ERROR', 422, async () => ({ ok: false, status: 422 })],
    ['HTTP_ERROR', 503, async () => ({ ok: false, status: 503 })],
    ['INVALID_JSON', null, async () => ({
      ok: true, json: async () => { throw new SyntaxError('Private body details'); },
    })],
  ], async (nestedContext, [code, status, implementation]) => {
    const { provider, fetchImpl } = createProvider(nestedContext, implementation);
    await assert.rejects(provider.loadRates(), (error) => {
      assert.ok(error instanceof ProductServiceError);
      assert.equal(error.code, code);
      assert.equal(error.status, status);
      assert.equal(error.message.includes('Private'), false);
      return true;
    });
    assert.equal(fetchImpl.mock.callCount(), 1);
  });
});

test('rejects malformed HTTP responses and body readers', async (context) => {
  await runCases(
    context,
    [null, undefined, {}, { ok: 'true' }, { ok: true },
      { ok: false }, { ok: false, status: 0 }, { ok: false, status: '503' },
      { ok: false, status: 600 }, { ok: true, json: 'invalid' }],
    async (nestedContext, response) => {
      const { provider } = createProvider(nestedContext, async () => response);
      await assert.rejects(provider.loadRates(), { code: 'INVALID_DATA' });
    },
  );
});

test('aborts a pending request at exactly ten seconds without retrying', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let signal;
  const { provider, fetchImpl } = createProvider(context, (url, options) => {
    signal = options.signal;
    return new Promise((resolve, reject) => {
      signal.addEventListener(
        'abort',
        () => reject(new DOMException('Aborted', 'AbortError')),
        { once: true },
      );
    });
  });
  const pending = provider.loadRates();
  const rejection = assert.rejects(pending, { code: 'NETWORK_ERROR', message: /timed out/ });
  context.mock.timers.tick(9999);
  assert.equal(signal.aborted, false);
  context.mock.timers.tick(1);
  await rejection;
  assert.equal(signal.aborted, true);
  assert.equal(fetchImpl.mock.callCount(), 1);
});

test('keeps the timeout active during response body reading', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let enterBody;
  const bodyEntered = new Promise((resolve) => { enterBody = resolve; });
  const { provider, fetchImpl } = createProvider(context, async (url, { signal }) => ({
    ok: true,
    json: () => {
      enterBody();
      return new Promise((resolve, reject) => {
        signal.addEventListener(
          'abort',
          () => reject(new DOMException('Aborted', 'AbortError')),
          { once: true },
        );
      });
    },
  }));
  const pending = provider.loadRates();
  const rejection = assert.rejects(pending, { code: 'NETWORK_ERROR', message: /timed out/ });
  await bodyEntered;
  context.mock.timers.tick(10000);
  await rejection;
  assert.equal(fetchImpl.mock.callCount(), 1);
});

test('cleans up timers after success and every early failure path', async (context) => {
  await runCases(context, [
    [null, async () => responseFor(), false],
    ['NETWORK_ERROR', async () => { throw new Error('Offline'); }, false],
    ['HTTP_ERROR', async () => ({ ok: false, status: 500 }), false],
    ['INVALID_JSON', async () => ({ ok: true, json: async () => { throw new Error('JSON'); } }), false],
    ['INVALID_DATA', async () => responseFor([]), false],
    ['INVALID_DATA', async () => null, false],
    ['INVALID_DATA', async () => ({ ok: true }), false],
    ['INVALID_DATA', async () => responseFor(), true],
  ], async (nestedContext, [code, implementation, invalidClock]) => {
    nestedContext.mock.timers.enable({ apis: ['setTimeout'] });
    let signal;
    const { provider, now, fetchImpl } = createProvider(nestedContext, (url, options) => {
      signal = options.signal;
      return implementation();
    });
    if (invalidClock) now.mock.mockImplementation(() => NaN);
    if (code) await assert.rejects(provider.loadRates(), { code });
    else await provider.loadRates();
    nestedContext.mock.timers.tick(10000);
    if (invalidClock) assert.equal(fetchImpl.mock.callCount(), 0);
    else assert.equal(signal.aborted, false);
  });
});
