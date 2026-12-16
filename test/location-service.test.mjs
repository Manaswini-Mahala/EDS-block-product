/* eslint-env node */
/* eslint-disable no-await-in-loop, no-restricted-syntax */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocationService, LocationServiceError } from '../scripts/services/location-service.js';
import { locationPayload, locationResponse } from './fixtures/location-options.mjs';

test('location metadata joins by ISO2, normalizes duplicates and reuses successful/concurrent lookups', async () => {
  const calls = [];
  const service = createLocationService({ fetchImpl: async (url) => {
    calls.push(url);
    const data = locationPayload(url);
    if (Array.isArray(data)) data.push(data[0]);
    return Response.json({ error: false, data });
  } });
  const [first, second] = await Promise.all([service.getCountries(), service.getCountries()]);
  assert.equal(first, second);
  assert.equal(calls.length, 2);
  assert.deepEqual(first.map(({ iso2, dialCode }) => [iso2, dialCode]), [['IN', '+91'], ['US', '+1']]);
  assert(Object.isFrozen(first[0]));
  await Promise.all([service.getStates('IN'), service.getStates('IN')]);
  assert.equal(calls.length, 3);
  const cities = await service.getCities('IN', 'Karnataka');
  assert.deepEqual(cities, ['Bengaluru', 'Mysore']);
  assert.equal(await service.getCities('IN', 'Karnataka'), cities);
  assert.equal(calls.length, 4);
});

test('failed country requests retry without refetching previously validated codes', async () => {
  let flags = 0;
  let codes = 0;
  const service = createLocationService({ fetchImpl: async (url) => {
    if (url.endsWith('/codes')) codes += 1;
    if (url.endsWith('/flag/images') && ++flags === 1) return new Response('', { status: 503 });
    return locationResponse(url);
  } });
  await assert.rejects(service.getCountries(), LocationServiceError);
  assert.equal((await service.getCountries()).length, 2);
  assert.equal(codes, 1);
  assert.equal(flags, 2);
});

test('invalid envelopes, country metadata and unsafe flag URLs are rejected and remain retryable', async () => {
  const invalid = [
    { error: true, data: [] },
    { error: false, data: {} },
    { error: false, data: [{ name: 'India', code: 'IN', dial_code: 'invalid' }] },
  ];
  for (const payload of invalid) {
    let fail = true;
    const service = createLocationService({ fetchImpl: async (url) => (
      fail ? Response.json(payload) : locationResponse(url)
    ) });
    await assert.rejects(service.getCountries(), LocationServiceError);
    fail = false;
    assert.equal((await service.getCountries()).length, 2);
  }
  const service = createLocationService({ fetchImpl: async (url) => {
    const data = locationPayload(url);
    if (url.endsWith('/flag/images')) data[0].flag = 'javascript:alert(1)';
    return Response.json({ error: false, data });
  } });
  await assert.rejects(service.getCountries(), LocationServiceError);
});

test('city lists exceed the old 200 limit without truncation but reject oversized and malformed results', async () => {
  let size = 1123;
  const service = createLocationService({ fetchImpl: async (url) => (
    url.includes('/state/cities/q')
      ? Response.json({ error: false, data: Array.from({ length: size }, (_, i) => `City ${i}`) })
      : locationResponse(url)
  ) });
  assert.equal((await service.getCities('US', 'California')).length, 1123);
  size = 5001;
  await assert.rejects(service.getCities('US', 'New York'), LocationServiceError);
  size = 1;
  assert.equal((await service.getCities('US', 'New York')).length, 1);
  const invalid = createLocationService({ fetchImpl: async (url) => (
    url.includes('/state/cities/q')
      ? Response.json({ error: false, data: ['Valid', null] }) : locationResponse(url)
  ) });
  await assert.rejects(invalid.getCities('IN', 'Karnataka'), LocationServiceError);
});

test('timeouts reject and only public validated country/state names are transmitted', async () => {
  const timed = createLocationService({ timeoutMs: 10, fetchImpl: (url, { signal }) => (
    new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    })
  ) });
  await assert.rejects(timed.getCountries(), /timed out/);
  const calls = [];
  const service = createLocationService({ fetchImpl: async (url) => {
    calls.push(url);
    return locationResponse(url);
  } });
  await assert.rejects(service.getStates('Customer name'), LocationServiceError);
  assert.equal(calls.length, 0);
  await assert.rejects(service.getCities('IN', 'Customer street address'), LocationServiceError);
  assert(calls.every((url) => !url.includes('Customer')));
});
