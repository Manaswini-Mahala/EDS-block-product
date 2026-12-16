/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeConfigurationDocuments } from '../scripts/forms/loader.js';
import { initializeValues } from '../scripts/forms/validation.js';
import { addressOptionProviders } from '../scripts/config/address-geography.js';
import {
  prepareAddressSchema, resolveAddressRuntime, applyAddressPatch, validateAddressDetails,
} from '../scripts/checkout/address.js';
import { seedLocationOptions } from './fixtures/location-options.mjs';

await seedLocationOptions();

const fields = [
  ['addressLine1', 'text', true, 12], ['addressLine2', 'text', false, 12],
  ['country', 'select', true, 3], ['state', 'select', true, 3],
  ['city', 'select', true, 3], ['postalCode', 'text', true, 3],
].map(([id, type, required, span], index) => ({
  id,
  label: id,
  type,
  required,
  span,
  order: (index + 1) * 10,
  ...(['country', 'state', 'city'].includes(id)
    ? { optionsRef: { country: 'countries', state: 'states', city: 'cities' }[id] } : {}),
}));
const schema = (extra = []) => prepareAddressSchema(normalizeConfigurationDocuments({
  version: 1, fields: [...fields, ...extra],
}, undefined, 1, addressOptionProviders));
const valid = {
  addressLine1: '12, Main Road #4', addressLine2: '', country: 'IN', state: 'IN-KA', city: 'IN-KA-BLR', postalCode: '560001',
};

test('Address mandatory profile, optional additions and immutable runtime guidance', () => {
  const prepared = schema([{
    id: 'landmark', label: 'Landmark', type: 'text', required: false, order: 70, span: 12,
  }]);
  const values = initializeValues(prepared);
  assert.equal(values.landmark, '');
  assert.equal(values.country, '');
  const runtime = resolveAddressRuntime(prepared, values);
  assert.equal(runtime.state.disabled, true);
  assert.equal(runtime.state.help, '');
  assert.equal(runtime.city.help, '');
  assert.deepEqual(runtime.state.options, []);
  assert.equal(validateAddressDetails(values, prepared).valid, false);
  assert.equal(validateAddressDetails({ ...valid, landmark: '' }, prepared).valid, true);
  assert.equal(prepared.optionSets.states.length, 4);
  const selected = resolveAddressRuntime(prepared, valid);
  assert.equal(selected.state.help, '');
  assert.equal(selected.city.help, '');
  assert.equal(selected.city.options.length, 2);
  ['addressLine1', 'country', 'state', 'city', 'postalCode'].forEach((id) => {
    const removed = { ...prepared, fields: prepared.fields.filter((field) => field.id !== id) };
    const weakened = {
      ...prepared,
      fields: prepared.fields.map((field) => (
        field.id === id ? { ...field, required: false } : field
      )),
    };
    assert.throws(() => prepareAddressSchema(removed));
    assert.throws(() => prepareAddressSchema(weakened));
    [{ visibleWhen: { field: 'landmark', equals: 'hidden' } }, { type: 'checkbox' },
      { defaultValue: 'Prefilled' }].forEach((patch) => {
      assert.throws(() => prepareAddressSchema({
        ...prepared,
        fields: prepared.fields.map((field) => (field.id === id ? { ...field, ...patch } : field)),
      }));
    });

    test('disabled dependent fields remain mandatory for checkout eligibility without instructional help', () => {
      const prepared = schema();
      const countryOnly = { ...valid, state: '', city: '' };
      const runtime = resolveAddressRuntime(prepared, countryOnly);
      assert.equal(runtime.state.disabled, false);
      assert.equal(runtime.city.disabled, true);
      assert.equal(runtime.city.help, '');
      const result = validateAddressDetails(countryOnly, prepared);
      assert.equal(result.valid, false);
      assert(result.errors.state);
      assert(result.errors.city);
    });
  });
  assert.throws(() => schema([{
    id: 'passport', label: 'Passport', type: 'text', required: false, order: 80,
  }]));
  assert.throws(() => prepareAddressSchema({
    ...prepared,
    fields: prepared.fields.map((field) => (
      field.id === 'addressLine2' ? { ...field, required: true } : field
    )),
  }));
});

test('Address transitions clear descendants atomically and reject unsupported patches', () => {
  const prepared = schema();
  assert.deepEqual(applyAddressPatch(prepared, valid, { country: 'IN' }), valid);
  const changed = applyAddressPatch(prepared, valid, { country: 'US', state: 'US-CA', city: 'US-CA-SFO' });
  assert.equal(changed.state, '');
  assert.equal(changed.city, '');
  assert.equal(changed.postalCode, '560001');
  assert.equal(changed.addressLine1, valid.addressLine1);
  assert.equal(applyAddressPatch(prepared, valid, { state: 'IN-MH', city: 'IN-MH-MUM' }).city, '');
  [{ country: 'ZZ' }, { state: 'US-CA' }, { city: 'IN-MH-MUM' }, { unknown: '' }, { city: 3 }].forEach((patch) => {
    assert.throws(() => applyAddressPatch(prepared, valid, patch));
  });
});

test('Address validation checks geographic context, Unicode lines and raw postal formats', () => {
  const prepared = schema();
  assert(validateAddressDetails({ ...valid, addressLine1: '\u0c95\u0ca8\u0ccd\u0ca8\u0ca1 12 / A, #4' }, prepared).valid);
  [{ addressLine1: '  ' }, { addressLine1: 'x'.repeat(501) }, { addressLine2: 'x\u0000' }, { state: 'US-CA' }, { city: 'IN-MH-MUM' }, { country: 'ZZ' }, { postalCode: '056001' }, { postalCode: '560 001' }, { postalCode: '560001 ' }].forEach((patch) => {
    assert.equal(validateAddressDetails({ ...valid, ...patch }, prepared).valid, false);
  });
  ['constructor', '__proto__', 'ZZ'].forEach((country) => {
    assert.equal(validateAddressDetails({ ...valid, country }, prepared).valid, false);
  });
  const us = {
    ...valid, country: 'US', state: 'US-CA', city: 'US-CA-SFO',
  };
  ['01234', '01234-5678'].forEach((postalCode) => {
    assert(validateAddressDetails({ ...us, postalCode }, prepared).valid);
  });
  ['1234', '123456', '12345 6789'].forEach((postalCode) => {
    assert.equal(validateAddressDetails({ ...us, postalCode }, prepared).valid, false);
  });
});
