/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { normalizeConfigurationDocuments } from '../scripts/forms/loader.js';
import { addressOptionProviders } from '../scripts/config/address-geography.js';
import {
  prepareAddressSchema, validateAddressDetails, loadAddressLocations, resolveAddressRuntime,
  resolveDeliveryAddressValues, deliveryAddressFromValues,
} from '../scripts/checkout/address.js';
import { locationResponse } from './fixtures/location-options.js';

const fields = JSON.parse(await readFile(new URL('./fixtures/forms-da-address.json', import.meta.url)));
const schema = prepareAddressSchema(normalizeConfigurationDocuments(fields, undefined, 1, addressOptionProviders));

test('retiring one location consumer settles its wait without cancelling another', async (t) => {
  let release;
  const shared = new Promise((resolve) => { release = resolve; });
  t.mock.method(globalThis, 'fetch', async (url) => {
    await shared;
    return locationResponse(url);
  });
  const controller = new AbortController();
  let progress = 0;
  const retired = loadAddressLocations({}, () => { progress++; }, { signal: controller.signal });
  const active = loadAddressLocations({});
  controller.abort();
  await assert.rejects(retired, { name: 'AbortError' });
  assert.equal(progress, 0);
  release([]);
  await active;
});

test('restored legacy selections remain intact but cannot validate before asynchronous options load', async () => {
  const values = {
    addressLine1: '12 Main Road',
    addressLine2: '',
    country: 'IN',
    state: 'IN-KA',
    city: 'IN-KA-BLR',
    postalCode: '560001',
  };
  const original = globalThis.fetch;
  let release;
  let started;
  const waiting = new Promise((resolve) => { started = resolve; });
  globalThis.fetch = async (url) => {
    if (url.includes('/states/q')) {
      started();
      await new Promise((resolve) => { release = resolve; });
    }
    return locationResponse(url);
  };
  try {
    const loading = loadAddressLocations(values);
    await waiting;
    assert.equal(validateAddressDetails(values, schema).valid, false);
    assert.equal(resolveAddressRuntime(schema, values).state.disabled, true);
    assert.equal(values.city, 'IN-KA-BLR');
    release();
    await loading;
    assert.equal(validateAddressDetails(values, schema).valid, true);
    assert.equal(values.state, 'IN-KA');
    assert.equal(resolveAddressRuntime(schema, values).city.options[0].value, 'IN-KA-BLR');
  } finally { globalThis.fetch = original; }
});

test('saved DTO names resolve against verified geography without fuzzy replacement', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => locationResponse(url));
  const dto = {
    line1: '1 Synthetic Street',
    line2: '',
    countryCode: 'IN',
    region: 'Karnataka',
    city: 'Bengaluru',
    postalCode: '560001',
  };
  const values = await resolveDeliveryAddressValues(dto, schema);
  assert.equal(values.state, 'Karnataka');
  assert.equal(values.city, 'Bengaluru');
  assert.deepEqual(deliveryAddressFromValues(values), dto);
  await assert.rejects(resolveDeliveryAddressValues({ ...dto, city: 'bengaluru' }, schema), /city is unavailable/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(resolveDeliveryAddressValues(dto, schema, { signal: controller.signal }), { name: 'AbortError' });
});

test('legacy city IDs enforce their original parent even when another state has the same city name', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => (url.includes('/state/cities/q')
    ? Response.json({ error: false, data: ['Buffalo'] }) : locationResponse(url));
  const values = {
    addressLine1: '12 Main Road',
    addressLine2: '',
    country: 'US',
    state: 'US-CA',
    city: 'US-NY-BUF',
    postalCode: '94105',
  };
  try {
    await loadAddressLocations(values);
    assert.equal(validateAddressDetails(values, schema).valid, false);
    assert.equal(validateAddressDetails({ ...values, city: 'Buffalo' }, schema).valid, true);
  } finally { globalThis.fetch = original; }
});
