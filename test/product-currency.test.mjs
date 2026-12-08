import assert from 'node:assert/strict';
import test from 'node:test';
import createProductCurrencyLoader, {
  homepageCurrencyPath, readHomepageCurrency,
} from '../scripts/config/product-currency.js';

function authored(...listings) {
  return {
    querySelectorAll: () => listings.map((rows) => ({
      children: rows.map((cells) => ({ children: cells.map((textContent) => ({ textContent })) })),
    })),
  };
}

function response(currency = 'INR', headers = {}, ok = true) {
  return {
    ok,
    text: async () => currency,
    headers: new Headers({
      'content-type': 'text/html', 'cache-control': 'max-age=60, must-revalidate', ...headers,
    }),
  };
}

test('homepage currency requires one Listing and exactly one valid two-cell Currency row', () => {
  ['USD', 'INR', 'EUR', 'GBP'].forEach((currency) => {
    assert.equal(readHomepageCurrency(authored([['Heading', 'Products'], [' Currency ', ` ${currency.toLowerCase()} `]])), currency);
  });
  const invalid = [
    authored(), authored([], []), authored([]), authored([['Currency']]),
    authored([['Currency', 'INR', 'extra']]), authored([['Currency', '']]),
    authored([['Currency', 'JPY']]), authored([['Currency', 'INR'], ['Currency', 'INR']]),
    authored([['Currency', 'INR'], ['Currency']]),
    authored([['Currency', 'INR'], ['Currency', 'EUR']]),
  ];
  invalid.forEach((root) => assert.throws(() => readHomepageCurrency(root)));
  const malformedDuplicate = authored([['Currency', 'INR']]);
  const listing = malformedDuplicate.querySelectorAll()[0];
  listing.children.push({ children: [], textContent: 'Currency' });
  assert.throws(() => readHomepageCurrency({ querySelectorAll: () => [listing] }));
});

test('configuration reads only the verified endpoint, deduplicates requests and revalidates', async () => {
  let finish;
  const calls = [];
  const load = createProductCurrencyLoader({
    origin: () => 'https://store.example',
    now: () => 100000,
    parse: (text) => text,
    fetchImpl: (url, options) => {
      calls.push({ url, options });
      return new Promise((resolve) => { finish = resolve; });
    },
  });
  assert.equal(calls.length, 0);
  const first = load();
  assert.equal(load(), first);
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://store.example${homepageCurrencyPath}`);
  assert.equal(calls[0].options.cache, 'no-cache');
  assert.equal(calls[0].options.redirect, 'error');
  finish(response());
  const configuration = await first;
  assert.deepEqual(configuration, { currency: 'INR', expiresAt: 160000 });
  assert.ok(Object.isFrozen(configuration));
  const second = load();
  await Promise.resolve();
  finish(response('EUR'));
  assert.equal((await second).currency, 'EUR');
  assert.equal(calls.length, 2);
});

[
  ['no-cache, max-age=7200', false, 7200000],
  ['no-store', false, 60000],
  ['max-age=0, must-revalidate', false, 0],
  ['max-age=7200, must-revalidate', true, 7200000],
].forEach(([control, reusable, lifetime]) => {
  test(`configuration reuse respects Cache-Control: ${control}`, async () => {
    let calls = 0;
    const load = createProductCurrencyLoader({
      origin: () => 'https://store.example',
      now: () => 100000,
      parse: (text) => text,
      fetchImpl: async () => {
        calls += 1;
        return response('INR', { 'cache-control': control });
      },
    });
    if (lifetime === 0) {
      await assert.rejects(load(), /expired/);
      await assert.rejects(load(), /expired/);
    } else {
      const configuration = await load();
      assert.equal(configuration.reusable !== false, reusable);
      assert.equal(configuration.expiresAt, 100000 + lifetime);
      assert(Object.isFrozen(configuration));
      await load();
    }
    assert.equal(calls, 2);
  });
});

test('configuration failures reject without stale currency and allow later recovery', async () => {
  let current = response();
  const load = createProductCurrencyLoader({
    origin: () => 'https://store.example',
    now: () => 100000,
    parse: (text) => text,
    fetchImpl: async () => {
      if (current instanceof Error) throw current;
      return current;
    },
  });
  await load();
  await [new Error('Offline'), response('INR', {}, false),
    response('INR', { 'content-type': 'application/json' }), response('JPY'),
    response('INR', { age: '60' }), response('INR', { age: 'invalid' }),
    response('INR', { 'cache-control': 'max-age=0' })].reduce(async (previous, invalid) => {
    await previous;
    current = invalid;
    await assert.rejects(load());
  }, Promise.resolve());
  current = response('GBP');
  assert.equal((await load()).currency, 'GBP');
});

test('configuration freshness accounts for Age and Date', async () => {
  const load = createProductCurrencyLoader({
    origin: () => 'https://store.example',
    now: () => 100000,
    parse: (text) => text,
    fetchImpl: async () => response('USD', { age: '10', date: new Date(80000).toUTCString() }),
  });
  assert.deepEqual(await load(), { currency: 'USD', expiresAt: 140000 });
});

test('configuration abort timeout remains active through response body reading', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let signal;
  const load = createProductCurrencyLoader({
    origin: () => 'https://store.example',
    parse: (text) => text,
    fetchImpl: async (url, options) => {
      signal = options.signal;
      return {
        ...response(),
        text: () => new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
        }),
      };
    },
  });
  const pending = load();
  await Promise.resolve();
  await Promise.resolve();
  context.mock.timers.tick(10000);
  await assert.rejects(pending);
  assert.equal(signal.aborted, true);
});
