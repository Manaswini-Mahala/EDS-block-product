/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import validateCheckout, { validateCheckoutDetails } from '../scripts/checkout/validation.js';
import { prepareContactSchema } from '../scripts/checkout/contact.js';
import { prepareAddressSchema } from '../scripts/checkout/address.js';
import { normalizeConfigurationDocuments } from '../scripts/forms/loader.js';
import { dialCountryOptions } from '../scripts/config/countries.js';
import { addressOptionProviders } from '../scripts/config/address-geography.js';
import { seedLocationOptions } from './fixtures/location-options.mjs';

await seedLocationOptions();

let order = 0;
const field = (id, type = 'text', optionsRef = '') => {
  order += 10;
  return {
    id, label: id, type, required: true, order, ...(optionsRef ? { optionsRef } : {}),
  };
};
const contactSchema = prepareContactSchema(normalizeConfigurationDocuments({
  version: 1,
  fields: [field('fullName'), field('email', 'email'),
    field('dialCountry', 'select', 'dial-countries'), field('mobile', 'tel'), field('contactNote')],
}, undefined, 1, dialCountryOptions));
const addressSchema = prepareAddressSchema(normalizeConfigurationDocuments({
  version: 1,
  fields: [field('addressLine1'), field('country', 'select', 'countries'),
    field('state', 'select', 'states'), field('city', 'select', 'cities'), field('postalCode'), field('landmark')],
}, undefined, 1, addressOptionProviders));
const input = () => ({
  contactSchema,
  addressSchema,
  contactValues: {
    firstName: 'Test', lastName: 'Person', email: 'test@example.com', dialCountry: 'IN', mobile: '9876543210', contactNote: 'Call',
  },
  addressValues: {
    addressLine1: '12 Main Road', country: 'IN', state: 'IN-KA', city: 'IN-KA-BLR', postalCode: '560001', landmark: 'Gate',
  },
  shippingMethodId: 'standard',
  sections: {
    contact: 'ready', address: 'ready', shipping: 'ready', summary: 'ready',
  },
  order: {
    merchandiseEligible: true, calculationValid: true, persistenceReady: true, reasons: [],
  },
  couponStatus: 'none',
});

test('combined validation is immutable and separate from navigation permission', () => {
  const source = input();
  const result = validateCheckout(source);
  assert.equal(result.validationReady, true);
  assert.equal(result.navigationAllowed, false);
  assert(Object.isFrozen(result.sections.contact.errors));
  assert(Object.isFrozen(result.sections));
  assert(Object.isFrozen(result.reasons));
  source.contactValues.firstName = 'Changed';
  assert.equal(result.validationReady, true);
});

test('every required role must be active, unique and successfully configured', () => {
  ['contact', 'address', 'shipping', 'summary'].forEach((role) => {
    ['missing', 'duplicate', 'loading', 'error', 'detached'].forEach((status) => {
      const source = input(); source.sections[role] = status;
      const result = validateCheckout(source);
      assert.equal(result.validationReady, false);
      assert.equal(result.sections[role].status, status);
    });
  });
  assert.equal(validateCheckout({ ...input(), contactSchema: null }).validationReady, false);
  assert.equal(validateCheckout({ ...input(), addressSchema: null }).validationReady, false);
  assert.equal(validateCheckout({ ...input(), shippingMethodId: 'unsupported' }).validationReady, false);
});

test('dynamic required fields and existing mobile, postal and geography rules are reused', () => {
  const source = input();
  source.contactValues.contactNote = '';
  source.contactValues.mobile = '123';
  source.addressValues.landmark = '';
  source.addressValues.postalCode = '056001';
  source.addressValues.city = 'US-CA-SFO';
  const result = validateCheckout(source);
  assert(result.sections.contact.errors.contactNote);
  assert(result.sections.contact.errors.mobile);
  assert(result.sections.address.errors.landmark);
  assert(result.sections.address.errors.postalCode);
  assert(result.sections.address.errors.city);
  assert.equal(source.addressValues.city, 'US-CA-SFO');
});

test('commerce, pricing, coupon and persistence readiness fail independently', () => {
  ['merchandiseEligible', 'calculationValid', 'persistenceReady'].forEach((key) => {
    const source = input(); source.order[key] = false;
    assert.equal(validateCheckout(source).validationReady, false);
  });
  assert.equal(validateCheckout({ ...input(), order: null }).validationReady, false);
  assert.equal(validateCheckout({ ...input(), couponStatus: 'pending' }).validationReady, false);
  assert.equal(validateCheckout({ ...input(), couponStatus: 'invalid' }).validationReady, true);
});

test('headless business validation needs real schemas and values, not mounted sections', () => {
  const source = input();
  delete source.sections;
  assert.equal(validateCheckoutDetails(source).valid, true);
  assert.equal(validateCheckoutDetails({ ...source, contactSchema: null }).valid, false);
  source.addressValues.landmark = '';
  assert(validateCheckoutDetails(source).errors.address.landmark);
  assert.equal(validateCheckoutDetails(source).valid, false);
});

test('billing reuses address validation only when required and validates the effective values', () => {
  const source = {
    ...input(), billingRequired: true, billingSchema: addressSchema, billingValues: {},
  };
  assert.equal(validateCheckoutDetails(source).valid, false);
  assert(validateCheckoutDetails(source).errors.billing.addressLine1);
  assert.equal(validateCheckoutDetails(source).checkoutValid, true);
  assert.equal(validateCheckoutDetails({ ...source, contactSchema: null }).checkoutValid, false);
  assert.equal(validateCheckoutDetails({ ...source, addressSchema: null }).checkoutValid, false);
  source.billingValues = source.addressValues;
  assert.equal(validateCheckoutDetails(source).valid, true);
  assert.equal(validateCheckoutDetails({ ...source, billingSchema: null }).valid, false);
  assert.equal(validateCheckoutDetails({
    ...source, billingRequired: false, billingValues: {},
  }).valid, true);
});
