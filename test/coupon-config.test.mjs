/* eslint-env node */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createCouponConfigurationLoader, validateCouponConfiguration } from '../scripts/config/coupons.js';

const configuration = JSON.parse(await readFile(new URL('../data/coupons.json', import.meta.url), 'utf8'));

test('coupon JSON validates capped, uncapped and inactive percentage definitions', () => {
  const result = validateCouponConfiguration(configuration);
  assert.equal(result.coupons.find((coupon) => coupon.code === 'COUPON').maximumDiscountMinor, null);
  assert.equal(result.coupons.find((coupon) => coupon.code === 'TECH10').maximumDiscountMinor, 20000);
  assert(Object.isFrozen(result.coupons[0]));
  assert.notEqual(result.coupons[0], configuration.coupons[0]);
  assert.equal(validateCouponConfiguration({ version: 1, coupons: [] }).coupons.length, 0);
  assert.equal(validateCouponConfiguration({
    version: 1, coupons: [{ ...configuration.coupons[0], active: false }],
  }).coupons[0].active, false);
});

test('invalid envelopes, definitions and duplicate codes reject the entire configuration', () => {
  const definition = configuration.coupons[0];
  [null, [], {}, { ...configuration, version: 2 }, { ...configuration, extra: true },
    { version: 1, coupons: Array(1) },
    { version: 1, coupons: [definition, definition] },
    ...[{ code: 'tech10' }, { type: 'fixed' }, { basisPoints: 0 }, { basisPoints: 10001 },
      { basisPoints: 10.1 }, { maximumDiscountMinor: -1 }, { maximumDiscountMinor: 1.5 },
      { active: 'true' }, { extra: 1 }, { minimumSubtotalMinor: -1 },
      { minimumSubtotalMinor: 1.5 }, { expiresAt: '2026-12-14' },
      { expiresAt: '2026-02-30T00:00:00Z' },
      { expiresAt: '2027-01-01T00:00:00+05:30' }].map((changes) => ({
      version: 1, coupons: [{ ...definition, ...changes }],
    }))].forEach((value) => assert.throws(() => validateCouponConfiguration(value)));
});

test('configuration loads lazily, coalesces concurrent requests and caches success', async () => {
  let requests = 0;
  const load = createCouponConfigurationLoader({
    fetchImpl: async (url) => {
      requests += 1;
      assert(url.href.endsWith('/data/coupons.json'));
      return { ok: true, json: async () => configuration };
    },
  });
  assert.equal(requests, 0);
  const first = load();
  assert.equal(first, load());
  assert.equal(await first, await load());
  assert.equal(requests, 1);
});

test('unavailable, malformed and invalid configuration never falls back and permits explicit retry', async () => {
  await Promise.all([
    async () => { throw new Error('Offline'); },
    async () => ({ ok: false, status: 404 }),
    async () => ({ ok: true, json: async () => { throw new SyntaxError('Malformed'); } }),
    async () => ({ ok: true, json: async () => ({ version: 1, coupons: [{}] }) }),
  ].map(async (failure) => {
    let requests = 0;
    const load = createCouponConfigurationLoader({
      fetchImpl: (...args) => {
        requests += 1; return requests === 1 ? failure(...args)
          : Promise.resolve({ ok: true, json: async () => configuration });
      },
    });
    await assert.rejects(load());
    assert.equal((await load()).coupons.length, configuration.coupons.length);
    assert.equal(requests, 2);
  }));
});

test('fixed definitions and optional rules validate without changing legacy percentage definitions', () => {
  const result = validateCouponConfiguration(configuration);
  assert.equal(result.coupons.find((coupon) => coupon.code === 'FLAT10').amountMinor, 1000);
  assert.equal(result.coupons.find((coupon) => coupon.code === 'SAVE15').minimumSubtotalMinor, 10000);
  const fixed = result.coupons.find((coupon) => coupon.code === 'FLAT10');
  [0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1].forEach((amountMinor) => {
    assert.throws(() => validateCouponConfiguration({
      version: 1, coupons: [{ ...fixed, amountMinor }],
    }));
  });
  assert.throws(() => validateCouponConfiguration({
    version: 1, coupons: [{ ...fixed, basisPoints: 1000 }],
  }));
  assert.equal(validateCouponConfiguration({
    version: 1,
    coupons: [{
      ...fixed, maximumDiscountMinor: null, minimumSubtotalMinor: null, expiresAt: null,
    }],
  }).coupons[0].type, 'fixed');
});

test('configuration requests time out with an abort rather than granting fallback coupons', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let signal;
  const load = createCouponConfigurationLoader({
    fetchImpl: (url, options) => {
      signal = options.signal;
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('Timed out')));
      });
    },
  });
  const request = load();
  await Promise.resolve();
  context.mock.timers.tick(10000);
  await assert.rejects(request);
  assert.equal(signal.aborted, true);
});
