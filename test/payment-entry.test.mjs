/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { paymentDraftReady, readCheckoutDefinition } from '../scripts/checkout/payment-entry.js';
import loadConfiguration from '../scripts/forms/loader.js';
import { prepareContactSchema } from '../scripts/checkout/contact.js';
import { prepareAddressSchema } from '../scripts/checkout/address.js';
import { dialCountryOptions } from '../scripts/config/countries.js';
import { addressOptionProviders } from '../scripts/config/address-geography.js';
import { seedLocationOptions } from './fixtures/location-options.mjs';

await seedLocationOptions();

test('Payment handoff retains the fixed expiry and positive persistence allowlist', async () => {
  const { normalizeConfigurationDocuments } = await import('../scripts/forms/loader.js');
  const schema = async (name, providers, prepare) => prepare(normalizeConfigurationDocuments(
    JSON.parse(await readFile(new URL(`./fixtures/forms-da-${name}.json`, import.meta.url))),
    undefined,
    1,
    providers,
  ));
  const contact = await schema('contact', dialCountryOptions, prepareContactSchema);
  const address = await schema('address', addressOptionProviders, prepareAddressSchema);
  const app = {
    checkoutDraft: { expiresAt: 2000, readStatus: 'success', writeStatus: 'idle' },
    checkoutDetails: {
      contact: {
        firstName: 'Test', lastName: 'Person', email: 'fiction@example.com', dialCountry: 'IN', mobile: '9876543210',
      },
      deliveryAddress: {
        addressLine1: '12 Test Road', addressLine2: '', country: 'IN', state: 'IN-KA', city: 'IN-KA-BLR', postalCode: '560001',
      },
    },
  };
  const state = {
    getState: () => app,
    getContactSchema: () => contact,
    getDeliveryAddressSchema: () => address,
  };
  assert.equal(paymentDraftReady(state, 1000), true);
  assert.equal(paymentDraftReady(state, 2000), false);
  app.checkoutDraft.writeStatus = 'storage-error';
  assert.equal(paymentDraftReady(state, 1000), false);
  app.checkoutDraft.writeStatus = 'success';
  app.checkoutDetails.deliveryAddress.city = 'US-CA-SFO';
  assert.equal(paymentDraftReady(state, 1000), false);
  assert.equal(typeof loadConfiguration, 'function');
});

test('entry rejects mismatched metadata before reading authored configuration', () => {
  const doc = { head: { querySelectorAll: () => [] } };
  assert.throws(() => readCheckoutDefinition(doc, 'https://example.com/checkout', 'dummyjson'));
});
