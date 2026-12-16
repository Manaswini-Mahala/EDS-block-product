/* eslint-env node */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  createShippingPresentationLoader, validateShippingPresentation,
} from '../scripts/config/shipping-presentation.js';

const captured = JSON.parse(await readFile(new URL('./fixtures/shipping-da-presentation.json', import.meta.url)));

test('actual DA presentation is immutable, detached and ordered by business configuration', () => {
  const input = structuredClone(captured);
  input.data.reverse();
  const result = validateShippingPresentation(input);
  assert.deepEqual(result.map((method) => method.id), ['standard', 'express', 'same-day']);
  assert(Object.isFrozen(result));
  assert(result.every(Object.isFrozen));
  input.data[0].label = 'Changed';
  assert.equal(result[2].label, 'Same-Day Delivery');
  assert.deepEqual(Object.keys(result[0]), ['id', 'label', 'description', 'icon']);
});

test('presentation rejects missing, duplicate, unsupported, blank and business override entries', () => {
  const mutations = [
    (value) => { value.data.pop(); value.total -= 1; },
    (value) => { value.data[1].id = 'standard'; },
    (value) => { value.data[1].id = 'priority'; },
    (value) => { value.data[0].label = ' '; },
    (value) => { value.data[0].description = ''; },
    (value) => { value.data[0].icon = 'https://example.com/icon.svg'; },
    (value) => { value.data[0].icon = '<svg>'; },
    (value) => { value.data[0].priceMinor = 1; },
    (value) => { value.data[0].eligible = false; },
    (value) => { value.data[0].order = 1; },
    (value) => { value.data[0].label = 'a'.repeat(201); },
    (value) => { value.data[0].description = 'a'.repeat(1001); },
    (value) => { delete value.data[0].icon; },
    (value) => { value.columns = ['id', 'label', 'description', 'icon', 'price']; },
    (value) => { value.columns = ['id', 'label', 'description', 'icon', 'icon']; },
    (value) => { value.columns = null; },
    (value) => { value.offset = 1; },
    (value) => { value.total = 4; },
    (value) => { value.limit = 2; },
    (value) => { value[':type'] = 'multi-sheet'; },
    (value) => { value.total = '3'; },
    (value) => { value.data[0] = null; },
  ];
  mutations.forEach((mutate) => {
    const input = structuredClone(captured);
    mutate(input);
    assert.throws(() => validateShippingPresentation(input));
  });
});

test('shipping loader coalesces, caches validated success and evicts failed normalization', async () => {
  let calls = 0;
  let invalid = true;
  const load = createShippingPresentationLoader({
    baseUrl: 'https://store.example/checkout',
    fetchImpl: async (url, options) => {
      calls += 1;
      assert.equal(options.credentials, 'same-origin');
      assert.equal(options.redirect, 'error');
      return Response.json(invalid ? { ...captured, offset: 1 } : captured);
    },
  });
  const first = load('/shipping.json');
  assert.equal(first, load('/shipping.json'));
  await assert.rejects(first);
  invalid = false;
  const result = await load('/shipping.json');
  assert.equal(result, await load('/shipping.json'));
  assert.equal(calls, 2);
  ['https://elsewhere.test/shipping.json', '//elsewhere.test/shipping.json',
    '/shipping.json?price=0', '/shipping.json#fragment', '/shipping.html']
    .forEach((url) => assert.throws(() => load(url)));
});

test('shipping transport bounds body reading and rejects redirects, oversized and invalid data', async () => {
  let finish;
  let aborted = false;
  let slow = true;
  const load = createShippingPresentationLoader({
    baseUrl: 'https://store.example/',
    timeoutMs: 10,
    fetchImpl: async (url, { signal }) => {
      if (!slow) return Response.json(captured);
      signal.addEventListener('abort', () => { aborted = true; });
      return {
        ok: true,
        url: '',
        headers: new Headers(),
        text: () => new Promise((resolve) => { finish = resolve; }),
      };
    },
  });
  await assert.rejects(load('/shipping.json'), /timed out/);
  assert(aborted);
  slow = false;
  const fresh = await load('/shipping.json');
  finish('{');
  await Promise.resolve();
  assert.equal(await load('/shipping.json'), fresh);
  await Promise.all(['{', ' '.repeat(262145)].map(async (body) => {
    const invalid = createShippingPresentationLoader({
      baseUrl: 'https://store.example/', fetchImpl: async () => new Response(body),
    });
    await assert.rejects(invalid('/shipping.json'));
  }));
  const redirected = createShippingPresentationLoader({
    baseUrl: 'https://store.example/',
    fetchImpl: async () => ({ ok: true, url: 'https://other.example/shipping.json' }),
  });
  await assert.rejects(redirected('/shipping.json'));
});
