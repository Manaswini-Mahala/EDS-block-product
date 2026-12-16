/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import currencyConfig, { supportedCurrencies } from '../scripts/config/currency.js';
import createCurrencyService from '../scripts/services/currency-service.js';
import createCurrencyRateCache from '../scripts/services/currency-rate-cache.js';
import { ProductServiceError } from '../scripts/services/product-service.js';

const time = Date.UTC(2026, 10, 27, 12);
const multipliers = { INR: 90, EUR: 0.9, GBP: 0.75 };

function quoteFor(target = 'EUR', overrides = {}) {
  return {
    base: 'USD',
    target,
    rate: target === 'USD' ? 1 : multipliers[target],
    asOf: '2026-11-27',
    provider: target === 'USD' ? 'identity' : 'frankfurter',
    fetchedAt: time,
    expiresAt: time + currencyConfig.rateCacheDurationMs,
    ...overrides,
  };
}

function ratesFor() {
  return supportedCurrencies.filter(({ code }) => code !== currencyConfig.canonicalCurrency)
    .map(({ code }) => quoteFor(code));
}

function createService(context, implementation = async () => ratesFor()) {
  const rateCache = { loadRates: context.mock.fn(implementation) };
  const now = context.mock.fn(() => time);
  return { service: createCurrencyService({ rateCache, now }), rateCache, now };
}

function runCases(context, values, callback) {
  return values.reduce((previous, value, index) => previous.then(() => context.test(`case ${index + 1}`, (nested) => callback(nested, value))), Promise.resolve());
}

test('comparison savings subtract exact canonical decimals before conversion and rounding', (context) => {
  const { service } = createService(context);
  const quote = quoteFor('EUR', { rate: 0.025 });
  const comparison = service.compareAmounts(0.1, 0.3, quote);
  assert.equal(comparison.savings.minorUnits, 1);
  assert.equal(comparison.percentage, 66.67);
  const independentlyRounded = service.compareAmounts(0.1, 0.4, quoteFor('EUR', { rate: 0.05 }));
  assert.equal(independentlyRounded.savings.minorUnits, 2);
  const roundedDifference = independentlyRounded.original.minorUnits
    - independentlyRounded.current.minorUnits;
  assert.equal(roundedDifference, 1);
  assert.equal(service.compareAmounts(1e-3, 3e-3, quoteFor('EUR', { rate: 2.5 })).savings.minorUnits, 1);
  [comparison, comparison.current, comparison.original, comparison.savings]
    .forEach((value) => assert(Object.isFrozen(value)));
});

test('comparison requires a genuine higher price and suppresses invisible rounded savings', (context) => {
  const { service } = createService(context);
  const quote = quoteFor('USD');
  [10, 5].forEach((original) => assert.equal(service.compareAmounts(10, original, quote), null));
  assert.equal(service.compareAmounts(10, 10.001, quote), null);
  assert.equal(service.compareAmounts(0, 20, quote).percentage, 100);
  [NaN, Infinity, -1].forEach((original) => {
    assert.throws(() => service.compareAmounts(10, original, quote));
  });
});

test('imports and construction do not fetch, read time, or load rates', async (context) => {
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => {
    throw Error('Unexpected request');
  });
  const url = new URL('../scripts/services/currency-service.js?imports', import.meta.url);
  const imported = await import(url.href);
  imported.default();
  const { rateCache, now } = createService(context);
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal(rateCache.loadRates.mock.callCount(), 0);
  assert.equal(now.mock.callCount(), 0);
});

test('USD identity conversion does not consult the rate cache', async (context) => {
  const { service, rateCache } = createService(context, async () => { throw Error('Offline'); });
  const quote = await service.getRate('USD', 'USD');
  assert.equal(quote.base, 'USD');
  assert.equal(quote.target, 'USD');
  assert.equal(quote.rate, 1);
  assert.equal(quote.provider, 'identity');
  assert.equal(quote.fetchedAt, time);
  assert.equal(quote.expiresAt, time + currencyConfig.rateCacheDurationMs);
  assert.ok(Object.isFrozen(quote));
  assert.deepEqual(service.convertAmount(1.005, quote), {
    currency: 'USD', minorUnits: 101, fractionDigits: 2,
  });
  assert.equal(rateCache.loadRates.mock.callCount(), 0);
});

test('payment rate refresh rejects failures instead of falling back and propagates the refresh flag', async (context) => {
  const { service, rateCache } = createService(context);
  await service.getRate('USD', 'INR', { refresh: true });
  assert.deepEqual(rateCache.loadRates.mock.calls[0].arguments, [{ refresh: true }]);
  rateCache.loadRates.mock.mockImplementation(async () => { throw Error('Offline'); });
  await assert.rejects(service.getRate('USD', 'INR', { refresh: true }), /Offline/);
  assert.equal((await service.getRate('USD', 'INR')).target, 'USD');
  rateCache.loadRates.mock.mockImplementation(async () => []);
  await assert.rejects(service.getRate('USD', 'INR', { refresh: true }), { code: 'INVALID_DATA' });
});

test('configured target rates convert USD without mutating the original price or quote', (context) => (
  runCases(context, ['INR', 'EUR', 'GBP'], async (nested, target) => {
    const payload = ratesFor();
    const { service } = createService(nested, async () => payload);
    const product = Object.freeze({ price: 100, sourceCurrency: 'USD' });
    const quote = await service.getRate('USD', target);
    const money = service.convertAmount(product.price, quote);
    assert.deepEqual(money, {
      currency: target,
      minorUnits: multipliers[target] * 10000,
      fractionDigits: supportedCurrencies.find(({ code }) => code === target).fractionDigits,
    });
    assert.ok(Object.isFrozen(money));
    assert.ok(Object.isFrozen(quote));
    payload.find((entry) => entry.target === target).rate = 123;
    assert.equal(quote.rate, multipliers[target]);
    assert.equal(product.price, 100);
    assert.equal(product.sourceCurrency, 'USD');
  })
));

test(
  'decimal half-up rounding happens once after multiplication, including exponent notation',
  (context) => runCases(context, [
    [1.005, 1, 101], [2.675, 1, 268], [0.005, 1, 1], [0.0049, 1, 0],
    [1.25, 0.9, 113], [0.015, 0.75, 1], [1e-7, 1e6, 10],
    [0, 1e308, 0], [Number.MIN_VALUE, 0.9, 0], [1e20, 1e-20, 100],
  ], (nested, [amount, rate, expected]) => {
    const { service } = createService(nested);
    assert.equal(service.convertAmount(amount, quoteFor('EUR', { rate })).minorUnits, expected);
  }),
);

test(
  'formatting uses currency conventions and locale-specific grouping and decimal separators',
  (context) => runCases(context, [
    ['USD', 'en-US', 123456, '$1,234.56'],
    ['INR', 'en-IN', 123456789, '\u20b912,34,567.89'],
    ['EUR', 'de-DE', 123456, '1.234,56\u00a0\u20ac'],
    ['GBP', 'en-GB', 123456, '\u00a31,234.56'],
    ['USD', 'en-US', 0, '$0.00'],
    ['USD', 'en-US', Number.MAX_SAFE_INTEGER, '$90,071,992,547,409.91'],
  ], (nested, [currency, locale, minorUnits, expected]) => {
    const { service } = createService(nested);
    const money = Object.freeze({ currency, minorUnits, fractionDigits: 2 });
    assert.equal(service.formatMoney(money, locale), expected);
    assert.equal(money.minorUnits, minorUnits);
  }),
);

test('localized fraction digits match Intl conventions without losing cents', (context) => {
  const { service } = createService(context);
  const money = { currency: 'USD', minorUnits: 12345, fractionDigits: 2 };
  assert.equal(service.formatMoney(money, 'ar-EG'), new Intl.NumberFormat('ar-EG', {
    style: 'currency', currency: 'USD',
  }).format(123.45));
  assert.equal(service.formatMoney(money), new Intl.NumberFormat(undefined, {
    style: 'currency', currency: 'USD',
  }).format(123.45));
});

test(
  'missing, rejected, malformed, or expired rates visibly fall back to converted USD money',
  (context) => runCases(context, [
    async () => [], async () => { throw Error('Offline'); },
    () => { throw Error('Synchronous failure'); }, async () => null,
    async () => [quoteFor('GBP')], async () => [quoteFor('EUR', { rate: 0 })],
    async () => [quoteFor('EUR', { expiresAt: time })],
    async () => [quoteFor('EUR', { fetchedAt: time + 1 })],
  ], async (nested, implementation) => {
    const { service, rateCache } = createService(nested, implementation);
    const quote = await service.getRate('USD', 'EUR');
    assert.equal(quote.target, 'USD');
    assert.equal(quote.rate, 1);
    const money = service.convertAmount(10.005, quote);
    assert.deepEqual(money, { currency: 'USD', minorUnits: 1001, fractionDigits: 2 });
    assert.equal(service.formatMoney(money, 'en-US'), '$10.01');
    assert.equal(rateCache.loadRates.mock.callCount(), 1);
  }),
);

test('unsupported codes and non-USD bases reject before requesting rates', (context) => (
  runCases(context, [['USD', 'JPY'], ['EUR', 'USD'], ['USD', 'eur'],
    ['USD', ' EUR '], [null, 'EUR'], ['USD', undefined]], async (nested, [base, target]) => {
    const { service, rateCache, now } = createService(nested);
    await assert.rejects(service.getRate(base, target), (error) => (
      error instanceof ProductServiceError && error.code === 'INVALID_DATA'
    ));
    assert.equal(rateCache.loadRates.mock.callCount(), 0);
    assert.equal(now.mock.callCount(), 0);
  })
));

test('invalid USD amounts and unsafe converted minor units reject rather than coercing', (context) => (
  runCases(context, [null, undefined, '10', NaN, Infinity, -Infinity, -1,
    Number.MAX_VALUE, Number.MAX_SAFE_INTEGER], (nested, amount) => {
    const { service } = createService(nested);
    assert.throws(() => service.convertAmount(amount, quoteFor()), { code: 'INVALID_DATA' });
  })
));

test('invalid direct quotes reject rather than silently changing their currency', (context) => (
  runCases(context, [null, undefined, [], {}, ...[
    { base: 'EUR' }, { target: 'JPY' }, { rate: '1' }, { rate: NaN }, { rate: -1 },
    { rate: Infinity }, { target: 'USD', rate: 2 }, { fetchedAt: time + 1 },
    { expiresAt: time }, { expiresAt: NaN }, { provider: '' }, { asOf: '2026-02-30' },
    { asOf: '2026-11-28' },
  ].map((overrides) => quoteFor('EUR', overrides))], (nested, quote) => {
    const { service } = createService(nested);
    assert.throws(() => service.convertAmount(10, quote), { code: 'INVALID_DATA' });
  })
));

test('invalid Money and locale inputs reject without changing units or currency', (context) => (
  runCases(
    context,
    [null, [], {}, ...[
      { currency: 'JPY' }, { fractionDigits: 3 }, { minorUnits: -1 },
      { minorUnits: 1.2 }, { minorUnits: '100' }, { minorUnits: Infinity },
      { minorUnits: Number.MAX_SAFE_INTEGER + 1 },
    ].map((overrides) => ({
      currency: 'USD', minorUnits: 100, fractionDigits: 2, ...overrides,
    }))],
    (nested, money) => {
      const { service } = createService(nested);
      assert.throws(() => service.formatMoney(money, 'en-US'), { code: 'INVALID_DATA' });
    },
  )
));

test('invalid locales and clocks use structured errors', async (context) => {
  const { service, now } = createService(context);
  const money = { currency: 'USD', minorUnits: 100, fractionDigits: 2 };
  assert.throws(() => service.formatMoney(money, 'not_a_locale'), { code: 'INVALID_DATA' });
  assert.throws(() => service.formatMoney(money, null), { code: 'INVALID_DATA' });
  now.mock.mockImplementation(() => NaN);
  await assert.rejects(service.getRate('USD', 'USD'), { code: 'INVALID_DATA' });
  assert.throws(() => service.convertAmount(10, quoteFor()), { code: 'INVALID_DATA' });
});

test(
  'real cache retains deduplication, expiration, failure recovery, and USD fallback',
  async (context) => {
    let current = time;
    let reject = false;
    const provider = {
      loadRates: context.mock.fn(async () => {
        if (reject) throw Error('Offline');
        return ratesFor().map((quote) => ({
          ...quote, fetchedAt: current, expiresAt: current + currencyConfig.rateCacheDurationMs,
        }));
      }),
    };
    const now = () => current;
    const rateCache = createCurrencyRateCache({ provider, now });
    const service = createCurrencyService({ rateCache, now });
    const [inr, eur, gbp] = await Promise.all(['INR', 'EUR', 'GBP']
      .map((target) => service.getRate('USD', target)));
    assert.deepEqual([inr.target, eur.target, gbp.target], ['INR', 'EUR', 'GBP']);
    assert.equal(provider.loadRates.mock.callCount(), 1);
    await service.getRate('USD', 'EUR');
    assert.equal(provider.loadRates.mock.callCount(), 1);
    current += currencyConfig.rateCacheDurationMs;
    reject = true;
    assert.equal((await service.getRate('USD', 'EUR')).target, 'USD');
    assert.equal(provider.loadRates.mock.callCount(), 2);
    reject = false;
    assert.equal((await service.getRate('USD', 'EUR')).target, 'EUR');
    assert.equal(provider.loadRates.mock.callCount(), 3);
  },
);
