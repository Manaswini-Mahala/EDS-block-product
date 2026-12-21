import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { normalizeConfigurationDocuments } from '../scripts/forms/loader.js';
import { addressOptionProviders } from '../scripts/config/address-geography.js';
import { prepareAddressSchema, resolveDeliveryAddressValues } from '../scripts/checkout/address.js';
import {
  savedAddressInput, changedSavedAddressPatch, validateSavedAddressForm, createSavedAddressSchema,
} from '../scripts/forms/saved-addresses.js';
import { address } from './account-fixtures.mjs';
import { seedLocationOptions } from './fixtures/location-options.js';

await seedLocationOptions();
const raw = JSON.parse(await readFile(new URL('./fixtures/forms-address-extended.json', import.meta.url)));
const configuration = normalizeConfigurationDocuments(raw, undefined, 1, addressOptionProviders);
const schema = prepareAddressSchema(configuration);
const valid = {
  addressLine1: '12 Synthetic Street',
  addressLine2: 'Suite 2',
  country: 'US',
  state: 'California',
  city: 'San Francisco',
  postalCode: '01234',
  savedAddressLabel: 'Custom label',
  landmark: '',
  leaveWithReception: false,
  deliveryNotes: '',
};

test('saved labels use code-point limits without constraining shared Checkout fields', () => {
  const unicode = { ...valid, savedAddressLabel: '😀'.repeat(40) };
  assert.equal(validateSavedAddressForm(unicode, schema).valid, true);
  ['', '😀'.repeat(41), 'a\u0000b'].forEach((label) => {
    const values = { ...valid, savedAddressLabel: label };
    assert.equal(validateSavedAddressForm(values, schema).valid, false);
    assert.throws(() => savedAddressInput({ ...valid, savedAddressLabel: label }));
  });
  const decorated = createSavedAddressSchema(schema, 'Custom name');
  assert.equal(schema.fields.some((field) => field.id === 'savedAddressLabel'), false);
  assert.equal(decorated.fields[0].maxLength, undefined);
});

test('mapping trims labels, omits UI-only fields and sends complete changed delivery replacements', () => {
  const input = savedAddressInput({ ...valid, savedAddressLabel: '  My   custom label  ' });
  assert.equal(input.label, 'My custom label');
  assert.deepEqual(Object.keys(input), ['label', 'deliveryAddress']);
  const baseline = { ...address(), ...savedAddressInput(valid) };
  assert.equal(changedSavedAddressPatch(valid, baseline), null);
  assert.deepEqual(changedSavedAddressPatch({ ...valid, savedAddressLabel: 'Office' }, baseline), { label: 'Office' });
  const patch = changedSavedAddressPatch({ ...valid, addressLine2: '' }, baseline);
  assert.equal(patch.deliveryAddress.line2, '');
  assert.deepEqual(Object.keys(patch.deliveryAddress).sort(), [
    'line1', 'line2', 'city', 'region', 'postalCode', 'countryCode',
  ].sort());
  assert.equal(Object.hasOwn(patch, 'label'), false);
  const withoutSecond = Object.fromEntries(Object.entries(valid)
    .filter(([id]) => id !== 'addressLine2'));
  assert.deepEqual(changedSavedAddressPatch({
    ...withoutSecond, savedAddressLabel: 'New label',
  }, baseline), { label: 'New label' });
});

test('saved delivery constraints reject bad payloads while resolver keeps optional line clearing', async () => {
  const input = savedAddressInput(valid);
  const restored = await resolveDeliveryAddressValues(input.deliveryAddress, schema);
  assert.equal(restored.addressLine2, 'Suite 2');
  const noSecond = prepareAddressSchema({
    ...schema, fields: schema.fields.filter((field) => field.id !== 'addressLine2'),
  });
  const minimal = await resolveDeliveryAddressValues(input.deliveryAddress, noSecond);
  assert.equal(Object.hasOwn(minimal, 'addressLine2'), false);
  assert.equal(savedAddressInput({ ...valid, addressLine2: undefined }).deliveryAddress.line2, '');
  assert.equal(validateSavedAddressForm({ ...valid, postalCode: 'bad' }, schema).valid, false);
  assert.throws(() => savedAddressInput({ ...valid, postalCode: 'bad' }));
});
