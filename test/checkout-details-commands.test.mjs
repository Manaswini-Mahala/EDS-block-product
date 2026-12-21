import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import createCheckoutDetailsCommands from '../scripts/state/internal/checkout-details-commands.js';
import { normalizeConfigurationDocuments } from '../scripts/forms/loader.js';
import { dialCountryOptions } from '../scripts/config/countries.js';
import { addressOptionProviders } from '../scripts/config/address-geography.js';
import { seedLocationOptions } from './fixtures/location-options.js';

const contactRaw = JSON.parse(await readFile(new URL('./fixtures/forms-da-contact.json', import.meta.url)));
const addressRaw = JSON.parse(await readFile(new URL('./fixtures/forms-da-address.json', import.meta.url)));
const contact = normalizeConfigurationDocuments(contactRaw, undefined, 1, dialCountryOptions);
const address = normalizeConfigurationDocuments(addressRaw, undefined, 1, addressOptionProviders);
const key = 'product-discovery.checkout-draft.v4.local';
const customerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const resolvedAddress = {
  addressLine1: '1 Synthetic Street',
  addressLine2: '',
  country: 'US',
  state: 'California',
  city: 'San Francisco',
  postalCode: '94105',
};

function fixture(context, { saved, source = 'local' } = {}) {
  const values = new Map(saved ? [[key, JSON.stringify(saved)]] : []);
  const events = [];
  let failure = '';
  let accesses = 0;
  let resolutions = 0;
  let reads = 0;
  let onPublish = () => {};
  const storage = {
    getItem(id) {
      events.push('read');
      if (failure === 'read') throw new Error('Denied');
      return values.get(id) ?? null;
    },
    setItem(id, value) {
      events.push('write');
      if (failure === 'write') throw new Error('Denied');
      values.set(id, value);
    },
    removeItem(id) {
      events.push('clear');
      if (failure === 'clear') throw new Error('Denied');
      values.delete(id);
    },
  };
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      get sessionStorage() {
        accesses += 1;
        if (failure === 'access') throw new Error('Denied');
        return storage;
      },
      get localStorage() { throw new Error('Customer details must not use localStorage'); },
    },
  });
  context.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else delete globalThis.window;
  });
  let snapshot = Object.freeze({
    payment: Object.freeze({ status: 'idle' }),
    checkout: Object.freeze({ shippingMethodId: 'standard' }),
    cart: Object.freeze([]),
    checkoutDraft: Object.freeze({ readStatus: 'idle', writeStatus: 'idle', expiresAt: null }),
    checkoutDetails: Object.freeze({
      contact: Object.freeze({}),
      deliveryAddress: Object.freeze({}),
      billingAddress: Object.freeze({}),
      billingSameAsDelivery: true,
    }),
  });
  const dependencies = {
    getState() { reads += 1; return snapshot; },
    publishDetails(changes) {
      assert(Object.keys(changes).every((branch) => (
        ['checkoutDetails', 'checkoutDraft'].includes(branch)
      )));
      assert(Object.values(changes).every(Object.isFrozen));
      events.push(Object.hasOwn(changes, 'checkoutDetails') ? 'details' : 'diagnostic');
      snapshot = Object.freeze({ ...snapshot, ...changes });
      onPublish(changes);
      return snapshot;
    },
    resolveSourceSelection() { resolutions += 1; return { source, explicit: true }; },
  };
  return {
    commands: createCheckoutDetailsCommands(dependencies),
    dependencies,
    values,
    events,
    getState: () => snapshot,
    replaceState: (next) => { snapshot = next; },
    setFailure: (next) => { failure = next; },
    onPublish: (callback) => { onPublish = callback; },
    counts: () => ({ accesses, resolutions, reads }),
  };
}

function savedDraft(createdAt = Date.now()) {
  return {
    version: 4,
    ownerCustomerId: customerId,
    source: 'local',
    checkoutId: 'saved-order',
    createdAt,
    expiresAt: createdAt + 1800000,
    contact: {
      fieldTypes: { fullName: 'text', email: 'email' },
      values: { fullName: 'Legacy Example', email: 'saved@' },
    },
    deliveryAddress: {
      fieldTypes: { city: 'select', state: 'select', country: 'select' },
      values: { city: 'IN-KA-BLR', state: 'IN-KA', country: 'IN' },
    },
    billingAddress: {
      fieldTypes: { city: 'select', state: 'select', country: 'select' },
      values: { city: 'IN-KA-MYS', state: 'IN-KA', country: 'IN' },
    },
    billingSameAsDelivery: false,
  };
}

test('contact prefill preserves same-value clears and later edits without adding storage writes', async (t) => {
  await seedLocationOptions();
  const setup = fixture(t);
  setup.commands.initializeCheckoutDraft(customerId);
  setup.commands.initializeContactDetails(contact, Symbol('contact'));
  const target = setup.commands.captureContactTarget();
  setup.commands.setContactDetails({ email: '' });
  const before = setup.counts().accesses;
  assert.equal(setup.commands.populateContactDetails({
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.test',
    dialCountry: 'IN',
    mobile: '9876543210',
  }, target), 'applied');
  assert.equal(setup.getState().checkoutDetails.contact.email, '');
  assert.equal(setup.getState().checkoutDetails.contact.mobile, '9876543210');
  assert.equal(setup.counts().accesses, before);
  setup.commands.setContactDetails({ firstName: 'Manual', mobile: '' });
  setup.commands.populateContactDetails({
    firstName: 'Delayed', email: 'delayed@example.test', dialCountry: 'US', mobile: '4155552671',
  }, target);
  assert.equal(setup.getState().checkoutDetails.contact.firstName, 'Manual');
  assert.equal(setup.getState().checkoutDetails.contact.email, '');
  assert.equal(setup.getState().checkoutDetails.contact.mobile, '');
  assert.equal(setup.getState().checkoutDetails.contact.dialCountry, 'IN');
  setup.commands.clearCustomerCheckoutData();
});

test('contact prefill preserves restored blank fields and retires suspended or released targets', (t) => {
  const saved = {
    ...savedDraft(),
    contact: {
      fieldTypes: { firstName: 'text', email: 'email' },
      values: { firstName: 'Draft', email: '' },
    },
  };
  const setup = fixture(t, { saved });
  setup.commands.initializeCheckoutDraft(customerId);
  const owner = Symbol('contact');
  setup.commands.initializeContactDetails(contact, owner);
  const target = setup.commands.captureContactTarget();
  setup.commands.populateContactDetails({
    firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.test',
  }, target);
  assert.equal(setup.getState().checkoutDetails.contact.firstName, 'Draft');
  assert.equal(setup.getState().checkoutDetails.contact.email, '');
  assert.equal(setup.getState().checkoutDetails.contact.lastName, 'Lovelace');
  setup.commands.suspendCheckoutDraft();
  setup.commands.initializeCheckoutDraft(customerId);
  assert.equal(setup.commands.populateContactDetails({ email: 'other@example.test' }, target), 'retired');
  const live = setup.commands.captureContactTarget();
  setup.commands.releaseContactDetails(owner);
  assert.equal(setup.commands.populateContactDetails({ email: 'other@example.test' }, live), 'retired');
  assert.throws(() => setup.commands.populateContactDetails({}, { isCurrent: () => true }));
  setup.commands.clearCustomerCheckoutData();
});

test('construction is inert and source/storage resolution remains command-driven', (context) => {
  const timers = context.mock.method(globalThis, 'setTimeout');
  const network = context.mock.method(globalThis, 'fetch');
  const setup = fixture(context);
  assert.deepEqual(setup.counts(), { accesses: 0, resolutions: 0, reads: 0 });
  assert.equal(timers.mock.callCount(), 0);
  assert.equal(network.mock.callCount(), 0);
  setup.commands.initializeContactDetails(contact, Symbol('contact'));
  assert.equal(setup.counts().resolutions, 1);
  assert.equal(setup.counts().accesses, 0);
  assert.equal(timers.mock.callCount(), 0);
  setup.commands.initializeCheckoutDraft(customerId);
  assert.equal(setup.counts().resolutions, 2);
  setup.commands.initializeCheckoutDraft(customerId);
  assert.equal(setup.counts().resolutions, 2);
  assert.equal(timers.mock.callCount(), 0);
  assert.equal(network.mock.callCount(), 0);
});

test('resolved delivery replacement is atomic and preserves contact and independent billing', async (t) => {
  await seedLocationOptions();
  const setup = fixture(t);
  setup.commands.initializeCheckoutDraft(customerId);
  setup.commands.initializeContactDetails(contact, Symbol('contact'));
  setup.commands.setContactDetails({ email: 'synthetic@example.test' });
  setup.commands.initializeDeliveryAddressDetails(address, Symbol('delivery'));
  setup.commands.initializeDeliveryAddressDetails(address, Symbol('billing'), 'billing');
  setup.commands.setBillingSameAsDelivery(false);
  const before = setup.getState().checkoutDetails;
  const target = setup.commands.captureDeliveryAddressTarget();
  assert.equal(target.canPopulateDefault, true);
  const observed = [];
  setup.onPublish((changes) => {
    if (changes.checkoutDetails) observed.push(changes.checkoutDetails.deliveryAddress);
  });
  assert.equal(setup.commands.replaceDeliveryAddressDetails(resolvedAddress, target, true), 'applied');
  assert.deepEqual(observed, [resolvedAddress]);
  const after = setup.getState().checkoutDetails;
  assert.equal(after.contact, before.contact);
  assert.equal(after.billingAddress, before.billingAddress);
  assert.equal(after.billingSameAsDelivery, false);
  assert.equal(setup.commands.associateOrderDraft('old-order'), true);
  const next = setup.commands.captureDeliveryAddressTarget();
  setup.commands.replaceDeliveryAddressDetails({ ...resolvedAddress, addressLine1: '2 Synthetic Street' }, next);
  assert.equal(setup.commands.getConfirmedDeliveryDetails('old-order'), null);
  setup.commands.clearCustomerCheckoutData();
});

test('partial and empty existing delivery drafts are never eligible for automatic population', (t) => {
  for (const values of [{ addressLine1: 'Partial draft' }, {}]) {
    const saved = {
      ...savedDraft(),
      deliveryAddress: {
        fieldTypes: Object.fromEntries(Object.keys(values).map((id) => [id, 'text'])), values,
      },
    };
    const setup = fixture(t, { saved });
    setup.commands.initializeCheckoutDraft(customerId);
    setup.commands.initializeDeliveryAddressDetails(address, Symbol('delivery'));
    assert.equal(setup.commands.captureDeliveryAddressTarget().canPopulateDefault, false);
    setup.commands.clearCustomerCheckoutData();
  }
});

test('editing and clearing all fields retains manual intent and retires delayed targets', (t) => {
  const setup = fixture(t);
  setup.commands.initializeCheckoutDraft(customerId);
  setup.commands.initializeDeliveryAddressDetails(address, Symbol('delivery'));
  const target = setup.commands.captureDeliveryAddressTarget();
  setup.commands.setDeliveryAddressDetails({ addressLine1: 'Manual' });
  setup.commands.setDeliveryAddressDetails({ addressLine1: '' });
  assert.equal(target.isCurrent(), false);
  assert.equal(setup.commands.captureDeliveryAddressTarget().canPopulateDefault, false);
  assert.equal(setup.commands.replaceDeliveryAddressDetails(resolvedAddress, target, true), 'retired');
  setup.commands.clearCustomerCheckoutData();
});

test('same-value editing intent preserves snapshot identity but excludes automatic default', (t) => {
  const setup = fixture(t);
  setup.commands.initializeCheckoutDraft(customerId);
  setup.commands.initializeDeliveryAddressDetails(address, Symbol('delivery'));
  const before = setup.getState();
  setup.commands.setDeliveryAddressDetails({ addressLine1: '' });
  assert.equal(setup.getState(), before);
  assert.equal(setup.commands.captureDeliveryAddressTarget().canPopulateDefault, false);
  setup.commands.clearCustomerCheckoutData();
});

test('customer retirement, suspension and schema release invalidate captured delivery targets', (t) => {
  for (const action of ['suspend', 'clear', 'release']) {
    const setup = fixture(t);
    setup.commands.initializeCheckoutDraft(customerId);
    const owner = Symbol('delivery');
    setup.commands.initializeDeliveryAddressDetails(address, owner);
    const target = setup.commands.captureDeliveryAddressTarget();
    if (action === 'suspend') setup.commands.suspendCheckoutDraft();
    if (action === 'clear') setup.commands.clearCustomerCheckoutData();
    if (action === 'release') setup.commands.releaseDeliveryAddressDetails(owner);
    assert.equal(target.isCurrent(), false);
    setup.commands.clearCustomerCheckoutData();
  }
});

test('commands use live state, publish only details/draft and retain no-op snapshot identity', (context) => {
  const setup = fixture(context);
  setup.commands.initializeContactDetails(contact, Symbol('contact'));
  const current = setup.getState();
  const live = Object.freeze({
    ...current,
    checkoutDetails: Object.freeze({
      ...current.checkoutDetails,
      contact: Object.freeze({ ...current.checkoutDetails.contact, firstName: 'External' }),
    }),
  });
  setup.replaceState(live);
  setup.events.length = 0;
  assert.equal(setup.commands.setContactDetails({ firstName: 'External' }), live);
  assert.deepEqual(setup.events, []);
  const next = setup.commands.setContactDetails({ lastName: 'Example' });
  assert.equal(next, setup.getState());
  assert.equal(next.checkoutDetails.contact.firstName, 'External');
  for (const branch of ['payment', 'checkout', 'cart', 'checkoutDraft']) {
    assert.equal(next[branch], live[branch]);
  }
  assert.deepEqual(setup.events, ['details']);
});

test('factories independently own schema registrations, releases and draft bookkeeping', (context) => {
  const setup = fixture(context);
  const first = setup.commands;
  const second = createCheckoutDetailsCommands(setup.dependencies);
  const owner = Symbol('first');
  const other = Symbol('other');
  const changedContact = {
    ...contact, fields: contact.fields.map((field) => ({ ...field, label: `${field.label} changed` })),
  };
  const changedAddress = {
    ...address, fields: address.fields.map((field) => ({ ...field, label: `${field.label} changed` })),
  };
  first.initializeContactDetails(contact, owner);
  first.initializeContactDetails(contact, other);
  assert.equal(second.getContactSchema(), null);
  second.initializeContactDetails(changedContact, owner);
  assert.throws(() => first.initializeContactDetails(changedContact, owner), /Conflicting Contact/);
  assert.equal(first.releaseContactDetails(other), undefined);
  first.initializeContactDetails(changedContact, owner);
  first.initializeDeliveryAddressDetails(address, owner);
  first.initializeDeliveryAddressDetails(address, other);
  first.initializeDeliveryAddressDetails(changedAddress, other, 'billing');
  assert.equal(second.getDeliveryAddressSchema(), null);
  assert.throws(() => first.initializeDeliveryAddressDetails(changedAddress, owner), /Conflicting Address/);
  assert.equal(first.releaseDeliveryAddressDetails(other), undefined);
  first.initializeDeliveryAddressDetails(changedAddress, owner);
  first.releaseDeliveryAddressDetails(other, 'billing');
  assert.notEqual(first.getDeliveryAddressSchema(), first.getDeliveryAddressSchema('billing'));
  first.initializeCheckoutDraft(customerId);
  first.setContactDetails({ firstName: 'First' });
  assert.equal(first.associateOrderDraft('first-order'), true);
  assert.equal(second.associateOrderDraft('second-order'), false);
  assert.equal(second.getConfirmedContactDetails('first-order'), null);
  first.clearCheckoutDetails();
});

for (const timing of ['before', 'after']) {
  test(`draft restores ${timing} schema registration, with independent parent-first addresses`, (context) => {
    const setup = fixture(context, { saved: savedDraft() });
    const register = () => {
      setup.commands.initializeContactDetails(contact, Symbol('contact'));
      setup.commands.initializeDeliveryAddressDetails(address, Symbol('delivery'));
      setup.commands.initializeDeliveryAddressDetails(address, Symbol('billing'), 'billing');
    };
    if (timing === 'after') register();
    setup.commands.initializeCheckoutDraft(customerId);
    assert.equal(setup.commands.getConfirmedDeliveryDetails('unrelated-order'), null);
    assert.deepEqual(setup.commands.getConfirmedContactDetails('saved-order'), { fullName: 'Legacy Example' });
    if (timing === 'before') register();
    const details = setup.getState().checkoutDetails;
    assert.equal(details.contact.email, 'saved@');
    assert.equal(details.deliveryAddress.country, 'IN');
    assert.equal(details.deliveryAddress.state, 'IN-KA');
    assert.equal(details.deliveryAddress.city, 'IN-KA-BLR');
    assert.equal(details.billingAddress.city, 'IN-KA-MYS');
    assert.equal(details.billingSameAsDelivery, false);
    assert.equal(setup.commands.getLegacyContactName(), 'Legacy Example');
    assert.equal(setup.events.includes('write'), false);
    setup.commands.clearCheckoutDetails();
  });
}

test('uncertain authentication suspends draft writes and confirmed cleanup preserves guest commerce', (context) => {
  const setup = fixture(context, { saved: savedDraft() });
  setup.commands.initializeCheckoutDraft(customerId);
  setup.commands.initializeContactDetails(contact, Symbol('contact'));
  const commerce = setup.getState();
  const stored = setup.values.get(key);
  setup.commands.suspendCheckoutDraft();
  assert.throws(() => setup.commands.setContactDetails({ firstName: 'Late customer edit' }), /verification required/);
  assert.equal(setup.commands.getConfirmedContactDetails('saved-order'), null);
  assert.equal(setup.values.get(key), stored);
  setup.values.set('product-discovery.checkout-draft.v4.dummyjson', stored);
  const cleared = setup.commands.clearCustomerCheckoutData();
  assert.equal(setup.values.size, 0);
  assert.equal(cleared.checkoutDraft.writeStatus, 'success');
  assert.deepEqual(cleared.checkoutDetails.contact, {});
  for (const branch of ['cart', 'checkout', 'payment']) assert.equal(cleared[branch], commerce[branch]);
});

test('customer cleanup fails explicitly without returning or reviving retained draft values', (context) => {
  const setup = fixture(context, { saved: savedDraft() });
  setup.commands.initializeCheckoutDraft(customerId);
  setup.setFailure('clear');
  const cleared = setup.commands.clearCustomerCheckoutData();
  assert.equal(cleared.checkoutDraft.writeStatus, 'storage-error');
  assert.deepEqual(cleared.checkoutDetails.contact, {});
  setup.commands.initializeCheckoutDraft('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  assert.equal(setup.getState().checkoutDraft.readStatus, 'storage-error');
  assert.deepEqual(setup.getState().checkoutDetails.contact, {});
});

test('restoration never replaces newer contact, delivery or billing-preference edits', (context) => {
  const saved = { ...savedDraft(), billingSameAsDelivery: true };
  const setup = fixture(context, { saved });
  setup.commands.initializeContactDetails(contact, Symbol('contact'));
  setup.commands.initializeDeliveryAddressDetails(address, Symbol('delivery'));
  setup.commands.setContactDetails({ email: 'newer@' });
  setup.commands.setDeliveryAddressDetails({ addressLine1: 'Newer example' });
  setup.commands.setBillingSameAsDelivery(false);
  setup.commands.initializeCheckoutDraft(customerId);
  assert.equal(setup.getState().checkoutDetails.contact.email, 'newer@');
  assert.equal(setup.getState().checkoutDetails.deliveryAddress.addressLine1, 'Newer example');
  assert.equal(setup.getState().checkoutDetails.deliveryAddress.country, '');
  assert.equal(setup.getState().checkoutDetails.billingSameAsDelivery, false);
  assert.equal(setup.events.includes('write'), false);
  setup.commands.clearCheckoutDetails();
});

test('draft expiry retains its original deadline across edits and retires order association', (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1700000000000 });
  const saved = savedDraft(Date.now() - 1000);
  const setup = fixture(context, { saved });
  setup.commands.initializeCheckoutDraft(customerId);
  setup.commands.initializeContactDetails(contact, Symbol('contact'));
  context.mock.timers.tick(1798999);
  setup.commands.setContactDetails({ email: 'edited@' });
  assert.equal(JSON.parse(setup.values.get(key)).expiresAt, saved.expiresAt);
  assert.equal(setup.commands.associateOrderDraft('current-order'), true);
  const details = setup.getState().checkoutDetails;
  context.mock.timers.tick(1);
  assert.equal(setup.getState().checkoutDraft.readStatus, 'expired');
  assert.equal(setup.getState().checkoutDraft.expiresAt, null);
  assert.equal(setup.getState().checkoutDetails, details);
  assert.equal(setup.values.has(key), false);
  assert.equal(setup.commands.getConfirmedContactDetails('current-order'), null);
  assert.equal(setup.commands.getLegacyContactName(), '');
});

test('genuine edits invalidate association before publication even when persistence fails', (context) => {
  const setup = fixture(context);
  const { commands } = setup;
  commands.initializeCheckoutDraft(customerId);
  commands.initializeContactDetails(contact, Symbol('contact'));
  commands.setContactDetails({ firstName: 'Original', lastName: 'Example' });
  assert.equal(commands.associateOrderDraft('original-order'), true);
  const unchanged = setup.getState();
  setup.events.length = 0;
  assert.equal(commands.setContactDetails({ firstName: 'Original' }), unchanged);
  assert.deepEqual(setup.events, []);
  assert.deepEqual(commands.getConfirmedContactDetails('original-order'), { fullName: 'Original Example' });
  let observed = false;
  setup.onPublish((changes) => {
    if (!changes.checkoutDetails) return;
    observed = true;
    assert.equal(commands.getConfirmedContactDetails('original-order'), null);
    assert.equal(setup.getState().checkoutDraft.writeStatus, 'success');
  });
  setup.setFailure('write');
  commands.setContactDetails({ firstName: 'Changed' });
  assert.equal(observed, true);
  assert.deepEqual(setup.events, ['details', 'write', 'diagnostic']);
  assert.equal(setup.getState().checkoutDraft.writeStatus, 'storage-error');
  assert.equal(JSON.parse(setup.values.get(key)).checkoutId, 'original-order');
  assert.equal(commands.associateOrderDraft('unsaved-order'), false);
  setup.setFailure('');
  commands.retryCheckoutDraft();
  assert.equal(JSON.parse(setup.values.get(key)).checkoutId, null);
  assert.equal(commands.getConfirmedContactDetails('original-order'), null);
  assert.equal(commands.associateOrderDraft('new-order'), true);
  setup.onPublish(() => {});
  commands.clearCheckoutDetails();
});

test('denied storage reads and failed clears retain explicit retry and clear semantics', (context) => {
  const setup = fixture(context);
  setup.setFailure('access');
  setup.commands.initializeCheckoutDraft(customerId);
  assert.equal(setup.getState().checkoutDraft.readStatus, 'storage-error');
  setup.setFailure('');
  setup.commands.retryCheckoutDraft();
  assert.equal(setup.getState().checkoutDraft.readStatus, 'empty');
  setup.commands.initializeContactDetails(contact, Symbol('contact'));
  setup.commands.setContactDetails({ firstName: 'Example' });
  assert.equal(setup.values.has(key), true);
  setup.setFailure('clear');
  setup.commands.clearCheckoutDetails();
  assert.equal(setup.getState().checkoutDetails.contact.firstName, '');
  assert.equal(setup.getState().checkoutDraft.writeStatus, 'storage-error');
  assert.equal(setup.values.has(key), true);
  setup.setFailure('');
  setup.commands.retryCheckoutDraft();
  assert.equal(setup.values.has(key), false);
  assert.equal(setup.getState().checkoutDraft.writeStatus, 'success');
});
