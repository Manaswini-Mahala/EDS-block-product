/* eslint-env node, es2021 */
/* eslint-disable no-await-in-loop, no-restricted-syntax */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';
import { getState } from '../scripts/state/app-state.js';
import createCurrencyService from '../scripts/services/currency-service.js';
import createProductPricingService from '../scripts/services/product-pricing-service.js';
import { selectOrder } from '../scripts/selectors/order-selectors.js';
import validateCheckout, { validateCheckoutDetails } from '../scripts/checkout/validation.js';
import { paymentDraftReady } from '../scripts/checkout/payment-entry.js';
import { normalizeConfigurationDocuments } from '../scripts/forms/loader.js';
import { initializeValues } from '../scripts/forms/validation.js';
import { prepareContactSchema } from '../scripts/checkout/contact.js';
import { prepareAddressSchema } from '../scripts/checkout/address.js';
import { dialCountryOptions } from '../scripts/config/countries.js';
import { addressOptionProviders } from '../scripts/config/address-geography.js';
import {
  readCommerceRoute, buildCommerceUrl, buildOrderConfirmationUrl,
} from '../scripts/utils/product-navigation.js';
import { PaymentServiceError } from '../scripts/services/payment-service.js';
import createPaymentWorkflow from '../scripts/checkout/payment-workflow.js';
import { accountCartPaymentsEnabled } from '../scripts/config/payment.js';
import * as paymentConstants from '../scripts/constants/payment-constants.js';
import * as runtimeConstants from '../scripts/constants/runtime-constants.js';
import createPaymentRecoveryService from '../scripts/services/payment-recovery-service.js';
import * as eventContracts from '../scripts/events/application-events.js';
import {
  commerceViewInputs, sameCommerceInputs,
} from '../scripts/controllers/commerce-subscriptions.js';
import { seedLocationOptions } from './fixtures/location-options.js';
import * as authenticationState from '../scripts/state/auth-state.js';
import createFulfillment from '../scripts/checkout/fulfillment.js';
import { verifiedAuthState } from './customer-payment-fixtures.mjs';

await seedLocationOptions();

const contextUrl = new URL('../scripts/controllers/order-context.js', import.meta.url);
const contextSource = await readFile(contextUrl, 'utf8');
const paymentUrl = new URL('../blocks/payment/payment.js', import.meta.url);
const paymentSource = await readFile(paymentUrl, 'utf8');
const require = createRequire(new URL('../../EDS-payment-backend/package.json', import.meta.url));
// eslint-disable-next-line import/no-unresolved
const { parseHTML } = require('linkedom');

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

class MutationObserverStub {
  observe(target) { this.target = target; }

  disconnect() { this.disconnected = true; }
}

async function fixture({
  targetCurrency = 'USD', cachedRate = 91.95, loadFreshRate = async () => 91.96,
  refreshCatalogue = async () => {}, initialize = true,
  validateCoupon = async (value) => value,
  submit = async () => ({ status: 'failed' }), publishSubmission = true, access = null,
  account = false, accountPaymentsEnabled = account,
} = {}) {
  const source = 'local';
  const authentication = verifiedAuthState();
  let rate = cachedRate;
  let refreshRate = loadFreshRate;
  const rateRequests = [];
  const currency = createCurrencyService({
    rateCache: {
      async loadRates({ refresh } = {}) {
        if (refresh) rate = await refreshRate();
        const fetchedAt = Date.now();
        return ['INR', 'EUR', 'GBP'].map((target) => ({
          base: 'USD',
          target,
          rate: target === 'INR' ? rate : 1,
          asOf: new Date(fetchedAt).toISOString().slice(0, 10),
          provider: 'frankfurter',
          fetchedAt,
          expiresAt: fetchedAt + 86400000,
        }));
      },
    },
  });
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
    commerce: { ...getState().commerce, status: 'ready', source },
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
  if (account) {
    app = {
      ...app,
      commerce: {
        ...app.commerce,
        mode: 'account',
        status: 'ready',
        source,
        backendRevision: 4,
        owner: {
          customerId: authentication.getSnapshot().customer.id,
          authEpoch: authentication.getSnapshot().epoch,
          generation: 1,
          source,
        },
      },
      cart: [{
        productId: 'item',
        quantity: 1,
        reservedQuantity: 0,
        entryId: '33333333-3333-4333-8333-333333333333',
      }],
    };
  }
  const stateListeners = new Set();
  const submitted = [];
  const associations = [];
  const revealed = [];
  const focused = [];
  let couponChecks = 0;
  let catalogueChecks = 0;
  let refresh = refreshCatalogue;
  let checkCoupon = validateCoupon;
  const state = {
    getState: () => app,
    clearCodVerification() {
      app = { ...app, payment: { ...app.payment, codVerification: null } };
      [...stateListeners].forEach((listener) => listener(app));
    },
    resetPayment() {
      app = { ...app, payment: { ...getState().payment, codVerification: null } };
      [...stateListeners].forEach((listener) => listener(app));
    },
    getContactSchema: () => contactSchema,
    getDeliveryAddressSchema: () => addressSchema,
    initializeCheckoutDraft() {},
    initializeCheckoutPreferences() {},
    resumeCommerce() {},
    refreshProducts: async () => {
      catalogueChecks += 1;
      try {
        await refresh();
        app = { ...app, products: [...app.products], catalogueRefresh: { status: 'ready' } };
      } catch (error) {
        app = { ...app, catalogueRefresh: { status: 'error' } };
        [...stateListeners].forEach((listener) => listener(app));
        throw error;
      }
      [...stateListeners].forEach((listener) => listener(app));
      return app;
    },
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
      app = await checkCoupon(app);
      [...stateListeners].forEach((listener) => listener(app));
      return app;
    },
    resolveProductSourceSelection: () => ({ source, explicit: true }),
    subscribe(listener) {
      stateListeners.add(listener);
      listener(app);
      return () => stateListeners.delete(listener);
    },
    submitPayment: async (input, id, options) => {
      submitted.push({ input, id, options });
      const result = await submit(input, id, options);
      if (publishSubmission) {
        app = {
          ...app,
          payment: {
            ...app.payment,
            status: result.status,
            submissionId: id,
            orderId: result.orderId ?? null,
          },
        };
        [...stateListeners].forEach((listener) => listener(app));
      }
      return result;
    },
    associateOrderDraft: (id) => { associations.push(id); return true; },
  };
  let entryStatus = 'idle';
  const dependencies = {
    '../config/payment.js': { accountCartPaymentsEnabled },
    './commerce-controller.js': { getCommerceController: () => null },
    '../state/auth-state.js': authenticationState,
    '../checkout/fulfillment.js': { default: createFulfillment },
    './protected-navigation.js': { default: () => access },
    '../events/application-events.js': eventContracts,
    './commerce-subscriptions.js': { commerceViewInputs, sameCommerceInputs },
    '../constants/runtime-constants.js': runtimeConstants,
    '../state/app-state.js': state,
    '../config/product-source.js': { default: () => ({ count: 1, value: source }) },
    '../services/currency-service.js': { default: createCurrencyService },
    './product-discovery-context.js': { getDiscoveryPricing: () => {}, registerCommerceLifecycle: () => {} },
    '../utils/product-navigation.js': { readCommerceRoute, buildCommerceUrl },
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
    '../services/payment-recovery-service.js': { default: createPaymentRecoveryService },
    '../checkout/payment-workflow.js': { default: createPaymentWorkflow },
  };
  const timers = new Set();
  const vm = createContext({
    AbortController,
    Date,
    URL,
    setTimeout(callback, delay) {
      const timer = globalThis.setTimeout(() => {
        timers.delete(timer);
        callback();
      }, delay);
      timers.add(timer);
      return timer;
    },
    clearTimeout(timer) {
      timers.delete(timer);
      globalThis.clearTimeout(timer);
    },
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
      MutationObserver: MutationObserverStub,
      addEventListener() {},
      removeEventListener() {},
    },
  };
  const pricing = createProductPricingService({
    store: state,
    loadCurrency: async () => ({ currency: targetCurrency, expiresAt: Date.now() + 60000 }),
    currencyService: {
      ...currency,
      getRate: (base, target, options) => {
        rateRequests.push({ base, target, ...options });
        return currency.getRate(base, target, options);
      },
    },
  });
  let cachedReady;
  const cachedRequest = new Promise((resolve) => { cachedReady = resolve; });
  const offCached = pricing.subscribe((value) => {
    if (value.status === 'ready') cachedReady(value);
  });
  const cachedPricing = await cachedRequest;
  const context = module.namespace.createOrderContext({
    authentication,
    accountPaymentsEnabled,
    state,
    currencyService: currency,
    pricing,
    route: readCommerceRoute('/local/payment', { count: 1, value: source }),
    lifecycle,
  });
  const off = context.subscribe(() => {});
  offCached();
  const registration = context.registerSection(billing, 'billing', {
    reveal: (errors) => revealed.push(errors),
    focus: (errors) => { focused.push(Object.keys(errors)[0]); return true; },
  });
  registration.update('ready');
  const initialization = context.preparePaymentEntry();
  if (initialize) await initialization;
  return {
    context,
    authentication,
    billing,
    pricing,
    initialization,
    cachedPricing,
    rateRequests,
    catalogueChecks: () => catalogueChecks,
    stateListenerCount: () => stateListeners.size,
    pendingTimers: () => timers.size,
    submitted,
    associations,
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
    setFreshRate: (callback) => { refreshRate = callback; },
    setCouponValidation: (callback) => { checkCoupon = callback; },
    visibility: (value) => {
      lifecycle.visibilityState = value;
      lifecycleListeners.get('visibilitychange')?.({ type: 'visibilitychange' });
    },
    app: () => app,
    payment: (patch) => {
      app = { ...app, payment: { ...app.payment, ...patch } };
      [...stateListeners].forEach((listener) => listener(app));
    },
    commerce: (patch) => {
      app = { ...app, commerce: { ...app.commerce, ...patch } };
      [...stateListeners].forEach((listener) => listener(app));
    },
    details: (patch) => {
      app = { ...app, checkoutDetails: { ...app.checkoutDetails, ...patch } };
      [...stateListeners].forEach((listener) => listener(app));
    },
    expireDraft: () => {
      app = { ...app, checkoutDraft: { ...app.checkoutDraft, expiresAt: Date.now() - 1 } };
      [...stateListeners].forEach((listener) => listener(app));
    },
    replaceDraft: () => {
      app = { ...app, checkoutDraft: { ...app.checkoutDraft } };
      [...stateListeners].forEach((listener) => listener(app));
    },
    unrelatedUpdate: () => {
      app = { ...app, sort: 'name-desc', payment: { ...app.payment, upiQr: 'cached-qr' } };
      [...stateListeners].forEach((listener) => listener(app));
    },
    dispose: () => { registration.dispose(); off(); },
  };
}

test('Payment restores its signal after session re-verification without discarding committed COD evidence', async () => {
  let epoch = 1;
  let allowed = true;
  let notify;
  const access = {
    canAccess: () => allowed,
    getEpoch: () => epoch,
    subscribe(listener) { notify = listener; listener({ epoch }); return () => {}; },
  };
  const f = await fixture({ access });
  try {
    f.details({ billingSameAsDelivery: true });
    const cod = {
      status: 'pending',
      challengeId: '11111111-1111-4111-8111-111111111111',
      intent: f.context.codIntentIdentity(),
      expiresAt: Date.now() + 300000,
    };
    f.payment({ codVerification: cod });
    epoch += 1;
    allowed = false;
    notify({ epoch });
    assert.equal(f.context.getSnapshot().paymentEntry.ready, false);
    assert.equal(f.app().payment.codVerification, cod);
    await assert.rejects(f.context.preparePaymentReview(), { code: 'PAYMENT_DISABLED' });
    allowed = true;
    notify({ epoch });
    await f.context.preparePaymentEntry();
    assert.equal(f.context.getSnapshot().paymentEntry.ready, true);
    assert.equal(f.app().payment.codVerification, cod);
    assert.equal((await f.context.preparePaymentReview()).order.source, 'local');
    assert.equal(f.app().payment.codVerification, cod);
    f.details({ billingSameAsDelivery: false });
    assert.equal(f.app().payment.codVerification, null);
  } finally { f.dispose(); }
});

test('COD evidence survives pending pricing but not changed settled financial amounts', async () => {
  const f = await fixture({ targetCurrency: 'INR' });
  try {
    f.details({ billingSameAsDelivery: true });
    f.payment({
      codVerification: {
        status: 'verified',
        intent: f.context.codIntentIdentity(),
        challengeId: '11111111-1111-4111-8111-111111111111',
      },
    });
    f.setFreshRate(async () => 95);
    assert.equal((await f.context.preparePaymentReview()).status, 'order_changed');
    assert.equal(f.app().payment.codVerification, null);
  } finally { f.dispose(); }
});

test('Payment clears in-flight COD evidence during re-verification and private evidence on logout', async () => {
  let epoch = 1;
  let allowed = true;
  let notify;
  const access = {
    canAccess: () => allowed,
    getEpoch: () => epoch,
    subscribe(listener) { notify = listener; listener({ epoch }); return () => {}; },
  };
  const f = await fixture({ access });
  try {
    f.payment({ codVerification: { status: 'sending' } });
    allowed = false;
    epoch += 1;
    notify({ epoch });
    assert.equal(f.app().payment.codVerification, null);
    allowed = true;
    notify({ epoch });
    await f.context.preparePaymentEntry();
    f.payment({ codVerification: { status: 'pending', challengeId: 'private-challenge' } });
    f.authentication.setIdentity('anonymous', 'logout');
    allowed = false;
    epoch += 1;
    notify({ epoch });
    assert.equal(f.app().payment.codVerification, null);
    await assert.rejects(f.context.preparePaymentReview(), { code: 'PAYMENT_DISABLED' });
  } finally { f.dispose(); }
});

async function mountPayment(context) {
  const { document } = parseHTML('<html lang="en"><body></body></html>');
  const events = new Map();
  Object.defineProperty(document, 'defaultView', {
    value: {
      MutationObserver: MutationObserverStub,
      addEventListener: (name, callback) => events.set(name, callback),
      removeEventListener: (name) => events.delete(name),
      setInterval: () => 1,
      clearInterval() {},
    },
  });
  const dependencies = {
    '../../scripts/controllers/protected-navigation.js': { default: () => ({ canAccess: () => true }) },
    '../../scripts/events/application-events.js': eventContracts,
    '../../scripts/controllers/order-context.js': {
      default: () => context,
      resolveCommerceRoute: () => context.getSnapshot().route,
    },
    '../../scripts/constants/payment-constants.js': paymentConstants,
    '../../scripts/utils/product-navigation.js': {
      buildCommerceUrl, buildOrderConfirmationUrl,
    },
    '../../scripts/services/currency-service.js': { default: createCurrencyService },
    '../../scripts/state/app-state.js': {
      getState: () => context.getSnapshot().appState,
      clearPurchasedCartOnce: () => assert.fail('Unexpected cart removal'),
    },
  };
  const vm = createContext({ URL });
  const module = new SourceTextModule(paymentSource, { context: vm, identifier: paymentUrl.href });
  await module.link((specifier) => {
    const exports = dependencies[specifier];
    assert(exports, `Unexpected dependency: ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function evaluate() {
      Object.entries(exports).forEach(([name, value]) => this.setExport(name, value));
    }, { context: vm });
  });
  await module.evaluate();
  const block = document.createElement('div');
  document.body.append(block);
  module.namespace.default(block);
  return {
    block,
    dispose: () => events.get('pagehide')?.({ persisted: false }),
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
  const checks = setup.couponChecks();
  setup.setCoupon({ ...coupon, expiresAt: new Date(Date.now() + 1000).toISOString() });
  const { cart } = setup.app();
  context.mock.timers.tick(999);
  assert.equal(setup.couponChecks(), checks);
  context.mock.timers.tick(1);
  assert.equal(setup.couponChecks(), checks + 1);
  assert.equal(setup.app().checkout.appliedCoupon, null);
  assert.equal(setup.app().cart, cart);
  assert.equal(setup.context.getSnapshot().order.display.discount.minorUnits, 0);
  setup.setCoupon({ ...coupon, expiresAt: new Date(Date.now() + 1000).toISOString() });
  setup.visibility('hidden');
  context.mock.timers.tick(1000);
  assert.equal(setup.couponChecks(), checks + 1);
  setup.visibility('visible');
  await setup.context.preparePaymentEntry();
  assert.equal(setup.couponChecks(), checks + 2);
  setup.setCoupon({ ...coupon, expiresAt: new Date(Date.now() + 1000).toISOString() });
  setup.dispose();
  context.mock.timers.tick(1000);
  assert.equal(setup.couponChecks(), checks + 2);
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

test('Payment and Summary consumers share fresh INR initialization before Pay is enabled', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const setup = await fixture({
    targetCurrency: 'INR',
    initialize: false,
    loadFreshRate: async () => { await gate; return 91.96; },
  });
  setup.details({ billingSameAsDelivery: true });
  const summaries = [];
  const offSummary = setup.context.subscribe((value) => summaries.push(value));
  const view = await mountPayment(setup.context);
  t.after(() => { view.dispose(); offSummary(); setup.dispose(); });
  assert.equal(setup.cachedPricing.quote.rate, 91.95);
  assert.equal(setup.context.preparePaymentEntry(), setup.initialization);
  assert.equal(setup.context.getSnapshot().paymentEntry.status, 'loading');
  assert.equal(setup.context.getSnapshot().paymentEntry.verified, false);
  assert.equal(view.block.querySelector('.payment-pay').disabled, true);
  assert.match(view.block.querySelector('.payment-status').textContent, /Checking/);
  release();
  await setup.initialization;
  const settled = summaries.at(-1);
  assert.equal(settled.paymentEntry.ready, true);
  assert.equal(settled.pricing.quote.rate, 91.96);
  assert.equal(settled.order.display.total.minorUnits, 1085128);
  assert.equal(view.block.querySelector('.payment-pay').disabled, false);
  assert.equal(
    view.block.querySelector('.payment-pay').textContent,
    `Pay ${createCurrencyService().formatMoney(settled.order.display.total, 'en')}`,
  );
  assert.equal(setup.catalogueChecks(), 1);
  assert.equal(setup.couponChecks(), 1);
  assert.equal(setup.rateRequests.filter((request) => request.refresh).length, 1);
  await setup.context.preparePaymentEntry();
  assert.equal(setup.catalogueChecks(), 1);
  assert.equal(setup.rateRequests.filter((request) => request.refresh).length, 1);
  assert.equal(setup.submitted.length, 0);
});

test('USD and INR unchanged first-click submissions ignore quote metadata and revision refreshes', async () => {
  for (const targetCurrency of ['USD', 'INR']) {
    const setup = await fixture({ targetCurrency });
    setup.details({ billingSameAsDelivery: true });
    const before = setup.context.getSnapshot();
    const result = await setup.context.submitPayment(
      { method: 'cod', outcome: 'success' },
      '11111111-1111-4111-8111-111111111111',
    );
    assert.equal(result.status, 'failed');
    assert.equal(setup.submitted.length, 1);
    assert.deepEqual(setup.submitted[0].input.expectedMoney, before.order.display.total);
    const after = setup.context.getSnapshot();
    assert.ok(after.pricing.revision > before.pricing.revision);
    assert.notEqual(after.pricing.quote, before.pricing.quote);
    assert.deepEqual(after.order.display, before.order.display);
    assert.equal(setup.rateRequests.filter((request) => request.refresh).length, 2);
    setup.dispose();
  }
});

test('a genuine post-initialization FX change requires review before submission', async () => {
  const setup = await fixture({ targetCurrency: 'INR' });
  setup.details({ billingSameAsDelivery: true });
  const before = setup.context.getSnapshot().order.display.total;
  setup.setFreshRate(async () => 92);
  const payment = { method: 'upi', option: 'id', outcome: 'success' };
  const id = '11111111-1111-4111-8111-111111111111';
  assert.equal((await setup.context.submitPayment(payment, id)).status, 'order_changed');
  assert.equal(setup.submitted.length, 0);
  assert.notDeepEqual(setup.context.getSnapshot().order.display.total, before);
  await setup.context.submitPayment(payment, id);
  assert.equal(setup.submitted.length, 1);
  assert.deepEqual(
    setup.submitted[0].input.expectedMoney,
    setup.context.getSnapshot().order.display.total,
  );
  setup.dispose();
});

test('failed fresh initialization stays disabled with cached prices and can be retried', async (t) => {
  const setup = await fixture({
    targetCurrency: 'INR',
    initialize: false,
    loadFreshRate: async () => { throw new Error('Rates unavailable'); },
  });
  const view = await mountPayment(setup.context);
  t.after(() => { view.dispose(); setup.dispose(); });
  await assert.rejects(setup.initialization, { code: 'FX_REFRESH_FAILED' });
  setup.details({ billingSameAsDelivery: true });
  assert.equal(setup.context.getSnapshot().paymentEntry.status, 'error');
  assert.equal(setup.context.getSnapshot().paymentEntry.verified, false);
  assert.equal(view.block.querySelector('.payment-pay').disabled, true);
  assert.match(view.block.querySelector('.payment-status').textContent, /could not be verified/);
  assert.equal(view.block.querySelector('.payment-back').getAttribute('href'), '/local/checkout');
  assert.equal(setup.submitted.length, 0);
  setup.setFreshRate(async () => 91.96);
  const retry = setup.context.preparePaymentEntry();
  assert.equal(setup.context.preparePaymentEntry(), retry);
  assert.equal(view.block.querySelector('.payment-pay').disabled, true);
  await retry;
  assert.equal(setup.context.getSnapshot().paymentEntry.ready, true);
  assert.equal(view.block.querySelector('.payment-pay').disabled, false);
  assert.equal(setup.submitted.length, 0);
});

test('catalogue initialization failure cannot reuse cached pricing and a fresh retry recovers', async () => {
  const setup = await fixture({
    initialize: false, refreshCatalogue: async () => { throw new Error('Catalogue unavailable'); },
  });
  await assert.rejects(setup.initialization, /Catalogue unavailable/);
  setup.details({ billingSameAsDelivery: true });
  assert.equal(setup.context.getSnapshot().paymentEntry.status, 'error');
  assert.equal(setup.context.getSnapshot().paymentEntry.ready, false);
  assert.equal(setup.submitted.length, 0);
  setup.setRefresh(async () => {});
  await setup.context.preparePaymentEntry();
  assert.equal(setup.context.getSnapshot().paymentEntry.ready, true);
  assert.equal(setup.catalogueChecks(), 2);
  setup.dispose();
});

test('coupon verification errors block initialization even when old monetary totals remain available', async () => {
  for (const status of ['error', 'invalid']) {
    const setup = await fixture({
      initialize: false,
      validateCoupon: async (app) => ({
        ...app,
        checkout: {
          ...app.checkout,
          appliedCoupon: {
            definition: {
              code: 'CHECKED', type: 'percentage', basisPoints: 1000, active: true,
            },
            fingerprint: 'cart',
          },
          coupon: { ...app.checkout.coupon, status },
        },
      }),
    });
    await assert.rejects(setup.initialization, { code: 'COUPON_INVALID' });
    setup.details({ billingSameAsDelivery: true });
    assert.equal(setup.context.getSnapshot().pricing.status, 'ready');
    assert.equal(setup.context.getSnapshot().order.canProceed, true);
    assert.equal(setup.context.getSnapshot().paymentEntry.ready, false);
    assert.equal(setup.submitted.length, 0);
    setup.setCouponValidation(async (app) => ({
      ...app,
      checkout: {
        ...app.checkout,
        appliedCoupon: null,
        coupon: { ...app.checkout.coupon, status: 'none' },
      },
    }));
    await setup.context.preparePaymentEntry();
    assert.equal(setup.context.getSnapshot().paymentEntry.ready, true);
    setup.dispose();
  }
});

test('the last-moment input guard still prevents submission after preparation', async () => {
  const setup = await fixture();
  setup.details({ billingSameAsDelivery: true });
  const preparation = setup.context.preparePaymentReview();
  const change = preparation.then(() => setup.details({
    contact: { ...setup.app().checkoutDetails.contact },
  }));
  await assert.rejects(setup.context.submitPayment(
    { method: 'card', outcome: 'success' },
    '11111111-1111-4111-8111-111111111111',
  ), { code: 'ORDER_CHANGED' });
  await change;
  assert.equal(setup.submitted.length, 0);
  setup.dispose();
});

test('account payment preparation captures authoritative full-Cart IDs and revision', async (t) => {
  const setup = await fixture({ account: true });
  t.after(() => setup.dispose());
  setup.details({ billingSameAsDelivery: true });
  const prepared = [];
  await setup.context.submitPayment(
    { method: 'card', outcome: 'success' },
    '11111111-1111-4111-8111-111111111111',
    {
      onPrepared: (lines, revision) => prepared.push({ lines, revision }),
    },
  );
  assert.equal(setup.submitted.length, 1);
  const { input } = setup.submitted[0];
  assert.equal(input.version, 2);
  assert.equal(Object.hasOwn(input, 'items'), false);
  assert.equal(input.cart.revision, 4);
  assert.equal(input.cart.entries.length, 1);
  assert.equal(input.cart.entries[0].entryId, setup.app().cart[0].entryId);
  assert.equal(input.cart.entries[0].productId, 'item');
  assert.equal(input.cart.entries[0].variantId, null);
  assert.equal(input.cart.entries[0].quantity, 1);
  assert.equal(prepared[0].revision, 4);
  setup.dispose();
});

test('default-off account payment cannot fall back to legacy admission', async () => {
  const setup = await fixture({ account: true, accountPaymentsEnabled: false });
  setup.details({ billingSameAsDelivery: true });
  assert.equal(setup.context.getSnapshot().order.canProceed, false);
  await assert.rejects(setup.context.submitPayment(
    { method: 'card', outcome: 'success' },
    '11111111-1111-4111-8111-111111111111',
  ), { code: 'CHECKOUT_INVALID' });
  assert.equal(setup.submitted.length, 0);
  setup.dispose();
});

test('account revision changes after preparation invalidate final admission without rebasing', async (t) => {
  const setup = await fixture({ account: true });
  t.after(() => setup.dispose());
  setup.details({ billingSameAsDelivery: true });
  const prepared = setup.context.preparePaymentReview();
  const changed = prepared.then(() => setup.commerce({ backendRevision: 5 }));
  await assert.rejects(setup.context.submitPayment(
    { method: 'card', outcome: 'success' },
    '11111111-1111-4111-8111-111111111111',
  ), { code: 'ORDER_CHANGED' });
  await changed;
  assert.equal(setup.submitted.length, 0);
  setup.dispose();
});

test('fresh re-entry verification between preparation and submission preserves the last-moment guard', async () => {
  const setup = await fixture();
  setup.details({ billingSameAsDelivery: true });
  const preparation = setup.context.preparePaymentReview();
  const resume = preparation.then(() => setup.visibility('visible'));
  await assert.rejects(setup.context.submitPayment(
    { method: 'cod', outcome: 'success' },
    '11111111-1111-4111-8111-111111111111',
  ), { code: 'ORDER_CHANGED' });
  await resume;
  await setup.context.preparePaymentEntry();
  assert.equal(setup.submitted.length, 0);
  setup.dispose();
});

test('disconnect during catalogue initialization prevents subsequent pricing and coupon refreshes', async (t) => {
  const catalogue = Promise.withResolvers();
  const started = Promise.withResolvers();
  const setup = await fixture({
    initialize: false,
    refreshCatalogue: async () => { started.resolve(); await catalogue.promise; },
  });
  const refresh = t.mock.method(setup.pricing, 'refresh');
  t.after(() => { catalogue.resolve(); setup.dispose(); });
  await started.promise;
  setup.dispose();
  assert.equal(setup.stateListenerCount(), 0);
  assert.equal(setup.pendingTimers(), 0);
  catalogue.resolve();
  await assert.rejects(setup.initialization, { code: 'PAYMENT_DISABLED' });
  assert.equal(refresh.mock.callCount(), 0);
  assert.equal(setup.couponChecks(), 0);
  assert.equal(setup.context.getSnapshot().paymentEntry.status, 'idle');
  assert.equal(setup.pricing.getSnapshot().status, 'idle');
  assert.equal(setup.submitted.length, 0);
});

test('retired catalogue initialization cannot refresh or overwrite a reconnected activation', async (t) => {
  const catalogue = Promise.withResolvers();
  const catalogueStarted = Promise.withResolvers();
  const rates = Promise.withResolvers();
  const ratesStarted = Promise.withResolvers();
  const setup = await fixture({
    targetCurrency: 'INR',
    initialize: false,
    refreshCatalogue: async () => { catalogueStarted.resolve(); await catalogue.promise; },
    loadFreshRate: async () => { ratesStarted.resolve(); return rates.promise; },
  });
  const refresh = t.mock.method(setup.pricing, 'refresh');
  let off;
  let registration;
  t.after(() => {
    catalogue.resolve();
    rates.resolve(91.96);
    registration?.dispose();
    off?.();
    setup.dispose();
  });
  await catalogueStarted.promise;
  setup.dispose();
  setup.setRefresh(async () => {});
  off = setup.context.subscribe(() => {});
  registration = setup.context.registerSection(setup.billing, 'billing');
  registration.update('ready');
  setup.details({ billingSameAsDelivery: true });
  const current = setup.context.preparePaymentEntry();
  await ratesStarted.promise;
  await new Promise(setImmediate);
  assert.equal(setup.pendingTimers(), 1);
  catalogue.resolve();
  await assert.rejects(setup.initialization, { code: 'PAYMENT_DISABLED' });
  assert.equal(setup.context.preparePaymentEntry(), current);
  assert.equal(setup.context.getSnapshot().paymentEntry.status, 'loading');
  assert.equal(
    refresh.mock.calls.filter(({ arguments: [options] }) => options?.refreshRates).length,
    1,
  );
  assert.equal(setup.couponChecks(), 1);
  rates.resolve(91.96);
  await current;
  assert.equal(setup.context.getSnapshot().paymentEntry.ready, true);
  assert.equal(setup.pendingTimers(), 0);
  assert.equal(setup.submitted.length, 0);
});

test('last disconnect immediately releases settlement subscriptions and timers before rates finish', async (t) => {
  const rates = Promise.withResolvers();
  const started = Promise.withResolvers();
  const setup = await fixture({
    targetCurrency: 'INR',
    initialize: false,
    loadFreshRate: async () => { started.resolve(); return rates.promise; },
  });
  t.after(() => { rates.resolve(91.96); setup.dispose(); });
  await started.promise;
  await new Promise(setImmediate);
  assert.equal(setup.pricing.getSnapshot().status, 'loading');
  assert.equal(setup.pendingTimers(), 1);
  assert.equal(setup.stateListenerCount(), 3);
  setup.dispose();
  assert.equal(setup.pendingTimers(), 0);
  assert.equal(setup.stateListenerCount(), 0);
  assert.equal(setup.pricing.getSnapshot().status, 'idle');
  await assert.rejects(setup.initialization, { code: 'PAYMENT_DISABLED' });
  rates.reject(new Error('Late provider failure'));
  await new Promise(setImmediate);
  assert.equal(setup.context.getSnapshot().paymentEntry.status, 'idle');
  assert.equal(setup.pricing.getSnapshot().status, 'idle');
});

test('one remaining context consumer keeps the shared initialization and settlement alive', async (t) => {
  const rates = Promise.withResolvers();
  const started = Promise.withResolvers();
  const setup = await fixture({
    targetCurrency: 'INR',
    initialize: false,
    loadFreshRate: async () => { started.resolve(); return rates.promise; },
  });
  const off = setup.context.subscribe(() => {});
  t.after(() => { rates.resolve(91.96); off(); setup.dispose(); });
  await started.promise;
  await new Promise(setImmediate);
  setup.dispose();
  assert.equal(setup.context.preparePaymentEntry(), setup.initialization);
  assert.equal(setup.pendingTimers(), 1);
  assert.equal(setup.pricing.getSnapshot().status, 'loading');
  rates.resolve(91.96);
  await setup.initialization;
  assert.equal(setup.context.getSnapshot().paymentEntry.status, 'ready');
  assert.equal(setup.catalogueChecks(), 1);
  assert.equal(setup.couponChecks(), 1);
  assert.equal(setup.rateRequests.filter((request) => request.refresh).length, 1);
  assert.equal(setup.pendingTimers(), 0);
  off();
  assert.equal(setup.stateListenerCount(), 0);
  assert.equal(setup.pricing.getSnapshot().status, 'idle');
});

test('context cancellation preserves pricing work required by an independent pricing consumer', async (t) => {
  const rates = Promise.withResolvers();
  const started = Promise.withResolvers();
  const setup = await fixture({
    targetCurrency: 'INR',
    initialize: false,
    loadFreshRate: async () => { started.resolve(); return rates.promise; },
  });
  const snapshots = [];
  const off = setup.pricing.subscribe((value) => snapshots.push(value));
  t.after(() => { rates.resolve(91.96); off(); setup.dispose(); });
  await started.promise;
  await new Promise(setImmediate);
  setup.dispose();
  assert.equal(setup.pendingTimers(), 0);
  assert.equal(setup.stateListenerCount(), 1);
  assert.equal(setup.pricing.getSnapshot().status, 'loading');
  await assert.rejects(setup.initialization, { code: 'PAYMENT_DISABLED' });
  rates.resolve(91.96);
  await new Promise(setImmediate);
  assert.equal(snapshots.at(-1).status, 'ready');
  assert.equal(snapshots.at(-1).quote.rate, 91.96);
  assert.equal(setup.context.getSnapshot().paymentEntry.status, 'idle');
  off();
  assert.equal(setup.stateListenerCount(), 0);
  assert.equal(setup.pricing.getSnapshot().status, 'idle');
});

test('retired payment preparation cannot submit or clear a new activation request', async (t) => {
  const setup = await fixture();
  const retiredCatalogue = Promise.withResolvers();
  const retiredStarted = Promise.withResolvers();
  const currentCatalogue = Promise.withResolvers();
  const currentStarted = Promise.withResolvers();
  let off;
  let registration;
  t.after(() => {
    retiredCatalogue.resolve();
    currentCatalogue.resolve();
    registration?.dispose();
    off?.();
    setup.dispose();
  });

  setup.details({ billingSameAsDelivery: true });
  setup.setRefresh(async () => { retiredStarted.resolve(); await retiredCatalogue.promise; });
  const payment = { method: 'cod', outcome: 'success' };
  const retired = setup.context.submitPayment(payment, '11111111-1111-4111-8111-111111111111');
  retired.catch(() => {});
  await retiredStarted.promise;
  setup.dispose();
  setup.setRefresh(async () => {});
  off = setup.context.subscribe(() => {});
  registration = setup.context.registerSection(setup.billing, 'billing');
  registration.update('ready');
  await setup.context.preparePaymentEntry();
  setup.setRefresh(async () => { currentStarted.resolve(); await currentCatalogue.promise; });
  const id = '22222222-2222-4222-8222-222222222222';
  const current = setup.context.submitPayment(payment, id);
  const preparation = setup.context.preparePaymentReview();
  await currentStarted.promise;
  retiredCatalogue.resolve();
  await assert.rejects(retired, { code: 'PAYMENT_DISABLED' });
  assert.equal(setup.submitted.length, 0);
  assert.equal(setup.context.submitPayment(payment, id), current);
  assert.equal(setup.context.preparePaymentReview(), preparation);
  currentCatalogue.resolve();
  assert.equal((await current).status, 'failed');
  assert.equal(setup.submitted.length, 1);
  assert.equal(setup.submitted[0].id, id);
});

for (const changedIdentity of [false, true]) {
  test(`authentication ${changedIdentity ? 'identity change' : 'loss'} during preparation blocks final submission`, async (t) => {
    let allowed = true;
    let epoch = 0;
    const setup = await fixture({
      access: {
        canAccess: () => allowed,
        getEpoch: () => epoch,
        subscribe(listener) { listener({ epoch }); return () => {}; },
      },
    });
    t.after(() => setup.dispose());
    setup.details({ billingSameAsDelivery: true });
    setup.setRefresh(async () => {
      await Promise.resolve();
      allowed = changedIdentity;
      epoch += 1;
    });
    await assert.rejects(setup.context.submitPayment({ method: 'cod' }, 'synthetic-submission'), {
      code: changedIdentity ? 'PAYMENT_DISABLED' : 'AUTHENTICATION_REQUIRED',
    });
    assert.equal(setup.submitted.length, 0);
  });
}

test('Payment view retirement during fresh pricing blocks the actual state submission', async (t) => {
  const setup = await fixture();
  t.after(setup.dispose);
  setup.details({ billingSameAsDelivery: true });
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  t.after(() => gate.resolve());
  setup.setRefresh(async () => { started.resolve(); await gate.promise; });
  let current = true;
  const request = setup.context.submitPayment(
    { method: 'cod', outcome: 'success' },
    '11111111-1111-4111-8111-111111111111',
    { canSubmit: () => current },
  );
  await started.promise;
  current = false;
  gate.resolve();
  await assert.rejects(request, { code: 'PAYMENT_DISABLED' });
  assert.equal(setup.submitted.length, 0);
  assert.equal(setup.associations.length, 0);
});

for (const mismatch of ['source', 'order', 'submission']) {
  test(`inconsistent completed ${mismatch} cannot associate current customer details`, async (t) => {
    const id = '11111111-1111-4111-8111-111111111111';
    const setup = await fixture({
      submit: async () => ({
        status: 'successful',
        orderId: 'completed-order',
        submissionId: mismatch === 'submission' ? 'other-submission' : id,
        order: {
          orderId: mismatch === 'order' ? 'other-order' : 'completed-order',
          source: mismatch === 'source' ? 'dummyjson' : 'local',
        },
      }),
    });
    t.after(setup.dispose);
    setup.details({ billingSameAsDelivery: true });
    const result = await setup.context.submitPayment({ method: 'cod', outcome: 'success' }, id);
    assert.equal(result.draftAssociated, false);
    assert.deepEqual(setup.associations, []);
  });
}

for (const scenario of ['unchanged', 'changed', 'replaced', 'expired', 'superseded', 'retired-unchanged', 'retired-changed']) {
  test(`completed payment associates only its originating valid draft: ${scenario}`, async (t) => {
    let now = Date.now();
    if (scenario === 'expired') t.mock.method(Date, 'now', () => now);
    const pending = Promise.withResolvers();
    const started = Promise.withResolvers();
    const setup = await fixture({
      publishSubmission: scenario !== 'superseded',
      submit: () => { started.resolve(); return pending.promise; },
    });
    t.after(() => { pending.resolve({ status: 'failed' }); setup.dispose(); });
    setup.details({ billingSameAsDelivery: true });
    const id = '11111111-1111-4111-8111-111111111111';
    const orderId = '22222222-2222-4222-8222-222222222222';
    const request = setup.context.submitPayment({ method: 'cod', outcome: 'success' }, id);
    await started.promise;
    const before = setup.app();
    if (scenario.startsWith('retired')) {
      setup.dispose();
      assert.equal(setup.submitted[0].options.signal.aborted, true);
    }
    if (scenario === 'changed' || scenario === 'retired-changed') {
      setup.details({ contact: { ...before.checkoutDetails.contact, email: 'newer@example.test' } });
    } else if (scenario === 'replaced') setup.replaceDraft();
    else if (scenario === 'expired') now += 60001;
    else if (scenario === 'unchanged' || scenario === 'retired-unchanged') {
      setup.unrelatedUpdate();
      assert.equal(setup.app().checkoutDraft, before.checkoutDraft);
      assert.equal(setup.app().checkoutDetails, before.checkoutDetails);
    }
    pending.resolve({
      status: 'successful',
      submissionId: id,
      orderId,
      order: { orderId, source: 'local' },
    });
    const result = await request;
    const associated = scenario === 'unchanged' || scenario === 'retired-unchanged';
    assert.equal(result.status, 'successful');
    assert.equal(result.orderId, orderId);
    assert.equal(result.draftAssociated, associated);
    assert.deepEqual(setup.associations, associated ? [orderId] : []);
    if (scenario === 'expired') assert.equal(setup.app().checkoutDraft, before.checkoutDraft);
  });
}
