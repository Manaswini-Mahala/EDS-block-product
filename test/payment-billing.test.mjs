/* eslint-env node, es2021 */
/* eslint-disable no-await-in-loop, no-restricted-syntax */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';
import { getState } from '../scripts/state/app-state.js';
import createCurrencyService from '../scripts/services/currency-service.js';
import { selectOrder } from '../scripts/selectors/order-selectors.js';
import validateCheckout, { validateCheckoutDetails } from '../scripts/checkout/validation.js';
import { paymentDraftReady } from '../scripts/checkout/payment-entry.js';
import { normalizeConfigurationDocuments } from '../scripts/forms/loader.js';
import { initializeValues } from '../scripts/forms/validation.js';
import { prepareContactSchema } from '../scripts/checkout/contact.js';
import { prepareAddressSchema } from '../scripts/checkout/address.js';
import { dialCountryOptions } from '../scripts/config/countries.js';
import { addressOptionProviders } from '../scripts/config/address-geography.js';
import { readCommerceRoute, buildCommerceUrl } from '../scripts/utils/product-navigation.js';
import { PaymentServiceError } from '../scripts/services/payment-service.js';
import { seedLocationOptions } from './fixtures/location-options.mjs';

await seedLocationOptions();

const contextUrl = new URL('../scripts/utils/order-context.js', import.meta.url);
const contextSource = await readFile(contextUrl, 'utf8');
const contactDocument = JSON.parse(await readFile(
  new URL('./fixtures/forms-da-contact.json', import.meta.url),
));
const addressDocument = JSON.parse(await readFile(
  new URL('./fixtures/forms-da-address.json', import.meta.url),
));
const contactSchema = prepareContactSchema(
  normalizeConfigurationDocuments(contactDocument, undefined, 1, dialCountryOptions),
);
const addressSchema = prepareAddressSchema(
  normalizeConfigurationDocuments(addressDocument, undefined, 1, addressOptionProviders),
);

async function fixture() {
  const source = 'local';
  const currency = createCurrencyService();
  const quote = await currency.getRate('USD', 'USD');
  const address = {
    addressLine1: '12 Test Road',
    addressLine2: '',
    country: 'IN',
    state: 'IN-KA',
    city: 'IN-KA-BLR',
    postalCode: '560001',
  };
  let app = {
    ...getState(),
    status: 'ready',
    products: [{
      id: 'item', name: 'Item', price: 100, sourceCurrency: 'USD', stock: 10,
    }],
    cart: [{ productId: 'item', quantity: 1 }],
    catalogueRefresh: { status: 'ready' },
    commercePersistence: { readStatus: 'empty', writeStatus: 'idle' },
    checkout: { ...getState().checkout, persistence: { readStatus: 'empty', writeStatus: 'idle' } },
    checkoutDraft: {
      ...getState().checkoutDraft,
      expiresAt: Date.now() + 60000,
      readStatus: 'success',
      writeStatus: 'success',
    },
    checkoutDetails: {
      ...getState().checkoutDetails,
      contact: {
        firstName: 'Test', lastName: 'Person', email: 'fiction@example.com', dialCountry: 'IN', mobile: '9876543210',
      },
      deliveryAddress: address,
      billingAddress: initializeValues(addressSchema),
      billingSameAsDelivery: false,
    },
  };
  const stateListeners = new Set();
  const submitted = [];
  const revealed = [];
  const focused = [];
  let couponChecks = 0;
  let refresh = async () => {};
  const state = {
    getState: () => app,
    getContactSchema: () => contactSchema,
    getDeliveryAddressSchema: () => addressSchema,
    initializeCheckoutDraft() {},
    initializeCheckoutPreferences() {},
    resumeCommerce() {},
    refreshProducts: () => refresh(),
    revalidateCoupon: async () => {
      couponChecks += 1;
      const coupon = app.checkout.appliedCoupon?.definition;
      if (coupon?.expiresAt && Date.now() >= Date.parse(coupon.expiresAt)) {
        app = {
          ...app,
          checkout: {
            ...app.checkout,
            appliedCoupon: null,
            coupon: {
              code: coupon.code, status: 'invalid', reason: 'expired', message: 'Expired.',
            },
          },
        };
        [...stateListeners].forEach((listener) => listener(app));
      }
      return app;
    },
    resolveProductSourceSelection: () => ({ source, explicit: true }),
    subscribe(listener) {
      stateListeners.add(listener);
      listener(app);
      return () => stateListeners.delete(listener);
    },
    submitPayment: async (input, id) => {
      submitted.push({ input, id });
      return { status: 'failed' };
    },
  };
  let entryStatus = 'idle';
  const dependencies = {
    '../state/app-state.js': state,
    '../config/product-source.js': { default: () => ({ count: 1, value: source }) },
    '../services/currency-service.js': { default: createCurrencyService },
    './product-discovery-context.js': { getDiscoveryPricing: () => {}, registerCommerceLifecycle: () => {} },
    './product-navigation.js': { readCommerceRoute, buildCommerceUrl },
    '../selectors/order-selectors.js': { selectOrder },
    '../checkout/validation.js': { default: validateCheckout, validateCheckoutDetails },
    '../checkout/payment-entry.js': {
      paymentDraftReady,
      default: () => ({
        getStatus: () => entryStatus,
        load: async () => { entryStatus = 'ready'; },
        dispose: () => { entryStatus = 'idle'; },
      }),
    },
    '../services/payment-service.js': { PaymentServiceError },
  };
  const vm = createContext({
    AbortController, Date, URL, setTimeout, clearTimeout,
  });
  const module = new SourceTextModule(contextSource, { context: vm, identifier: contextUrl.href });
  await module.link((specifier) => {
    const exports = dependencies[specifier];
    assert(exports, `Unexpected dependency: ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function evaluate() {
      Object.entries(exports).forEach(([name, value]) => this.setExport(name, value));
    }, { context: vm });
  });
  await module.evaluate();
  const billing = { closest: () => ({}), isConnected: true };
  const lifecycleListeners = new Map();
  const lifecycle = {
    documentElement: {},
    body: {},
    location: { href: 'http://localhost:3000/local/payment' },
    querySelectorAll: () => [billing],
    addEventListener(name, callback) { lifecycleListeners.set(name, callback); },
    removeEventListener(name) { lifecycleListeners.delete(name); },
    defaultView: {
      MutationObserver: class {
        observe(target) { this.target = target; }

        disconnect() { this.disconnected = true; }
      },
      addEventListener() {},
      removeEventListener() {},
    },
  };
  const price = { status: 'ready', quote, amounts: { item: currency.convertAmount(100, quote) } };
  const context = module.namespace.createOrderContext({
    state,
    currencyService: currency,
    pricing: { getSnapshot: () => price, subscribe: () => () => {} },
    route: readCommerceRoute('/local/payment', { count: 1, value: source }),
    lifecycle,
  });
  const off = context.subscribe(() => {});
  const registration = context.registerSection(billing, 'billing', {
    reveal: (errors) => revealed.push(errors),
    focus: (errors) => { focused.push(Object.keys(errors)[0]); return true; },
  });
  registration.update('ready');
  await context.preparePaymentEntry();
  return {
    context,
    submitted,
    revealed,
    focused,
    address,
    couponChecks: () => couponChecks,
    setCoupon: (definition) => {
      app = {
        ...app,
        checkout: {
          ...app.checkout,
          appliedCoupon: { definition, fingerprint: 'cart' },
          coupon: { code: definition.code, status: 'valid', message: 'Applied.' },
        },
      };
      [...stateListeners].forEach((listener) => listener(app));
    },
    setRefresh: (callback) => { refresh = callback; },
    visibility: (value) => {
      lifecycle.visibilityState = value;
      lifecycleListeners.get('visibilitychange')?.({ type: 'visibilitychange' });
    },
    app: () => app,
    details: (patch) => {
      app = { ...app, checkoutDetails: { ...app.checkoutDetails, ...patch } };
      [...stateListeners].forEach((listener) => listener(app));
    },
    expireDraft: () => {
      app = { ...app, checkoutDraft: { ...app.checkoutDraft, expiresAt: Date.now() - 1 } };
      [...stateListeners].forEach((listener) => listener(app));
    },
    dispose: () => { registration.dispose(); off(); },
  };
}

test('billing completeness is independent of checkout verification but remains a payment guard', async () => {
  const setup = await fixture();
  assert.equal(setup.context.getSnapshot().paymentEntry.verified, true);
  assert.equal(setup.context.getSnapshot().paymentEntry.ready, false);
  assert.equal(setup.revealed.length, 0);
  assert.equal(setup.context.validatePaymentBilling(), false);
  assert.ok(setup.revealed[0].addressLine1);
  assert.equal(setup.focused[0], 'addressLine1');
  await assert.rejects(setup.context.submitPayment(
    { method: 'cod', outcome: 'success' },
    '11111111-1111-4111-8111-111111111111',
  ), { code: 'CHECKOUT_INVALID' });
  assert.equal(setup.submitted.length, 0);
  setup.details({ billingAddress: setup.address });
  assert.equal(setup.context.getSnapshot().paymentEntry.ready, true);
  for (const payment of [
    { method: 'card', outcome: 'success' },
    { method: 'upi', option: 'qr', outcome: 'success' },
    { method: 'cod', outcome: 'success' },
  ]) {
    await setup.context.submitPayment(payment, '11111111-1111-4111-8111-111111111111');
  }
  assert.equal(setup.submitted.length, 3);
  setup.dispose();
});

test('inherited billing uses delivery values without overwriting independent address data', async () => {
  const setup = await fixture();
  const independent = { ...setup.address, addressLine1: '' };
  setup.details({ billingAddress: independent });
  setup.details({ billingSameAsDelivery: true });
  assert.equal(setup.context.getSnapshot().paymentEntry.ready, true);
  assert.equal(setup.context.validatePaymentBilling(), true);
  assert.equal(setup.app().checkoutDetails.billingAddress, independent);
  setup.details({ billingSameAsDelivery: false });
  assert.equal(setup.context.getSnapshot().paymentEntry.verified, true);
  assert.equal(setup.context.getSnapshot().paymentEntry.ready, false);
  assert.equal(setup.app().checkoutDetails.billingAddress, independent);
  assert.equal(setup.revealed.length, 0);
  setup.dispose();
});

test('contact, delivery and draft-recovery failures remain genuine checkout verification failures', async () => {
  const setup = await fixture();
  setup.details({ billingSameAsDelivery: true, contact: initializeValues(contactSchema) });
  assert.equal(setup.context.getSnapshot().paymentEntry.verified, false);
  assert.ok(setup.context.getSnapshot().paymentEntry.details.errors.contact.email);
  setup.dispose();
  const delivery = await fixture();
  delivery.details({ deliveryAddress: initializeValues(addressSchema) });
  assert.equal(delivery.context.getSnapshot().paymentEntry.verified, false);
  assert.ok(delivery.context.getSnapshot().paymentEntry.details.errors.address.addressLine1);
  delivery.dispose();
  const expired = await fixture();
  expired.expireDraft();
  assert.equal(expired.context.getSnapshot().paymentEntry.verified, false);
  assert.equal(expired.context.getSnapshot().paymentEntry.ready, false);
  expired.dispose();
});

test('coupon expiry timer revalidates without cart changes and respects visibility and disposal', async (context) => {
  context.mock.timers.enable({
    apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-14T00:00:00Z'),
  });
  const coupon = {
    code: 'TIMED', type: 'percentage', basisPoints: 1000, active: true,
  };
  const setup = await fixture();
  setup.details({ billingSameAsDelivery: true });
  setup.setCoupon({ ...coupon, expiresAt: new Date(Date.now() + 1000).toISOString() });
  const { cart } = setup.app();
  context.mock.timers.tick(999);
  assert.equal(setup.couponChecks(), 0);
  context.mock.timers.tick(1);
  assert.equal(setup.couponChecks(), 1);
  assert.equal(setup.app().checkout.appliedCoupon, null);
  assert.equal(setup.app().cart, cart);
  assert.equal(setup.context.getSnapshot().order.display.discount.minorUnits, 0);
  setup.setCoupon({ ...coupon, expiresAt: new Date(Date.now() + 1000).toISOString() });
  setup.visibility('hidden');
  context.mock.timers.tick(1000);
  assert.equal(setup.couponChecks(), 1);
  setup.visibility('visible');
  assert.equal(setup.couponChecks(), 2);
  setup.setCoupon({ ...coupon, expiresAt: new Date(Date.now() + 1000).toISOString() });
  setup.dispose();
  context.mock.timers.tick(1000);
  assert.equal(setup.couponChecks(), 2);
});

test('coupon expiry during payment preparation requires changed-total review before submission', async (context) => {
  context.mock.timers.enable({
    apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-14T00:00:00Z'),
  });
  const setup = await fixture();
  setup.details({ billingSameAsDelivery: true });
  setup.setCoupon({
    code: 'TIMED',
    type: 'percentage',
    basisPoints: 1000,
    active: true,
    expiresAt: new Date(Date.now() + 1000).toISOString(),
  });
  setup.setRefresh(async () => { context.mock.timers.tick(1000); });
  const result = await setup.context.submitPayment(
    { method: 'cod', outcome: 'success' },
    '11111111-1111-4111-8111-111111111111',
  );
  assert.equal(result.status, 'order_changed');
  assert.equal(setup.submitted.length, 0);
  assert.equal(setup.app().checkout.appliedCoupon, null);
  setup.dispose();
});
