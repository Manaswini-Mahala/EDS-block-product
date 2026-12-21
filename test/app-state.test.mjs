/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { SourceTextModule } from 'node:vm';
import createProductDetailContext from '../scripts/controllers/product-detail-context.js';
import createPaymentWorkflow from '../scripts/checkout/payment-workflow.js';
import createPaymentRecoveryService from '../scripts/services/payment-recovery-service.js';
import pdpVariantFixture from './pdp-variant-fixture.js';
import { validateCouponConfiguration } from '../scripts/config/coupons.js';
import { session } from './auth-fixtures.mjs';
import { customerId, recoveryKey } from './customer-payment-fixtures.mjs';

const stateUrl = new URL('../scripts/state/app-state.js', import.meta.url);
const serviceUrl = new URL('../scripts/services/product-service.js', import.meta.url);
const readerUrl = new URL('../scripts/config/product-source.js', import.meta.url);
const resolverUrl = new URL('../scripts/services/product-service-resolver.js', import.meta.url);
const implementationUrl = new URL(`${resolverUrl.href}?implementation`);
const preferenceUrl = new URL('../scripts/services/currency-preference-service.js', import.meta.url);
const preferenceImplementationUrl = new URL(`${preferenceUrl.href}?implementation`);
const commerceUrl = new URL('../scripts/services/commerce-persistence-service.js', import.meta.url);
const commerceImplementationUrl = new URL(`${commerceUrl.href}?implementation`);
const checkoutUrl = new URL('../scripts/services/checkout-persistence-service.js', import.meta.url);
const checkoutImplementationUrl = new URL(`${checkoutUrl.href}?implementation`);
const draftUrl = new URL('../scripts/services/checkout-draft-service.js', import.meta.url);
const draftImplementationUrl = new URL(`${draftUrl.href}?implementation`);
const preferencesCommandsUrl = new URL('../scripts/state/internal/checkout-preferences-commands.js', import.meta.url);
const preferencesCommandsImplementationUrl = new URL(`${preferencesCommandsUrl.href}?implementation`);
const dependencyUrls = [stateUrl, serviceUrl, resolverUrl,
  new URL('../scripts/config/commerce.js', import.meta.url),
  new URL('../scripts/config/orders.js', import.meta.url),
  new URL('../scripts/services/commerce-service.js', import.meta.url),
  new URL('../scripts/services/commerce-validation.js', import.meta.url),
  new URL('../scripts/selectors/commerce-selectors.js', import.meta.url),
  new URL('../scripts/state/internal/commerce-commands.js', import.meta.url),
  new URL('../scripts/config/product-sources.js', import.meta.url),
  preferencesCommandsUrl,
  new URL('../scripts/state/internal/payment-commands.js', import.meta.url),
  new URL('../scripts/state/internal/checkout-details-commands.js', import.meta.url),
  new URL('../scripts/constants/payment-constants.js', import.meta.url),
  new URL('../scripts/constants/product-constants.js', import.meta.url),
  new URL('../scripts/events/event-bus.js', import.meta.url),
  new URL('../scripts/events/application-events.js', import.meta.url),
  new URL('../scripts/config/auth.js', import.meta.url),
  new URL('../scripts/config/returns.js', import.meta.url),
  new URL('../scripts/config/customer-http.js', import.meta.url),
  new URL('../scripts/services/customer-http-service.js', import.meta.url),
  new URL('../scripts/state/auth-state.js', import.meta.url),
  new URL('../scripts/controllers/discovery-subscriptions.js', import.meta.url),
  new URL('../scripts/controllers/commerce-subscriptions.js', import.meta.url),
  new URL('../scripts/constants/form-constants.js', import.meta.url),
  new URL('../scripts/services/payment-service.js', import.meta.url),
  new URL('../scripts/services/account-service.js', import.meta.url),
  new URL('../scripts/forms/customer-details-validation.js', import.meta.url),
  new URL('../scripts/config/customer-details.js', import.meta.url),
  new URL('../scripts/config/account.js', import.meta.url),
  new URL('../scripts/services/location-service.js', import.meta.url),
  new URL('../scripts/config/payment.js', import.meta.url),
  new URL('../scripts/selectors/payment-selectors.js', import.meta.url),
  new URL('../scripts/services/checkout-draft-service.js', import.meta.url),
  new URL('../scripts/forms/schema.js', import.meta.url),
  new URL('../scripts/forms/validation.js', import.meta.url),
  new URL('../scripts/config/countries.js', import.meta.url),
  new URL('../scripts/checkout/contact.js', import.meta.url),
  new URL('../scripts/checkout/field-policy.js', import.meta.url),
  new URL('../scripts/checkout/address.js', import.meta.url),
  new URL('../scripts/config/address-geography.js', import.meta.url),
  new URL('../scripts/forms/runtime.js', import.meta.url),
  new URL('../scripts/config/checkout.js', import.meta.url),
  new URL('../scripts/config/coupons.js', import.meta.url),
  new URL('../scripts/services/checkout-persistence-service.js', import.meta.url),
  new URL('../scripts/services/coupon-service.js', import.meta.url),
  new URL('../scripts/selectors/order-selectors.js', import.meta.url),
  new URL('../scripts/selectors/cart-selectors.js', import.meta.url),
  new URL('../scripts/selectors/product-variant-selectors.js', import.meta.url),
  new URL('../scripts/services/local-product-adapter.js', import.meta.url),
  new URL('../scripts/services/dummyjson-product-service.js', import.meta.url),
  new URL('../scripts/services/product-normalizer.js', import.meta.url),
  new URL('../scripts/config/product-discovery.js', import.meta.url),
  new URL('../scripts/config/product-enrichment.js', import.meta.url),
  new URL('../scripts/config/currency.js', import.meta.url),
  new URL('../scripts/utils/custom-metadata.js', import.meta.url), preferenceUrl, commerceUrl];
const moduleSources = new Map(await Promise.all(dependencyUrls.map(async (url) => [
  url.href, await readFile(url, 'utf8'),
])));
const enrichmentRecords = JSON.parse(await readFile(new URL('../data/product-enrichment.json', import.meta.url), 'utf8'));
const couponConfiguration = JSON.parse(await readFile(new URL('../data/coupons.json', import.meta.url), 'utf8'));

const catalogue = [
  {
    id: 'P001', name: 'First', brand: 'Brand A', category: 'Laptop', price: 300, specifications: { ram: '16GB' },
  },
  {
    id: 'P002', name: 'Second', brand: 'Brand B', category: 'Tablet', price: 200,
  },
  { id: 'P003', name: 'Third', price: 100 },
  { id: 'P004', name: 'Fourth', price: 400 },
];

const apiCatalogue = catalogue.map((product, index) => ({
  id: index + 1,
  title: product.name,
  brand: product.brand,
  category: product.category,
  price: product.price,
  stock: index,
  sku: `SKU-${index + 1}`,
}));

function apiResponse(products = apiCatalogue, overrides = {}) {
  return {
    ok: true,
    json: async () => ({
      products, total: products.length, skip: 0, limit: products.length, ...overrides,
    }),
  };
}

async function createStore(context, fetchImplementation = async (url) => (
  url.hostname === 'dummyjson.com' ? apiResponse()
    : { ok: true, json: async () => structuredClone(catalogue) }
), metadata = { count: 0, value: '' }, preference = {}, commerce = {}, draft = {}) {
  const fetchMock = context.mock.fn(fetchImplementation);
  const enrichmentUrl = new URL('../data/product-enrichment.json', import.meta.url);
  context.mock.method(globalThis, 'fetch', (...args) => (
    args[0].href === enrichmentUrl.href
      ? Promise.resolve({ ok: true, json: async () => structuredClone(enrichmentRecords) })
      : fetchMock(...args)
  ));
  const sources = new Map(moduleSources);
  if (commerce.historicalWishlist?.length) {
    const source = metadata.value === 'dummyjson' ? 'dummyjson' : 'local';
    commerce = { ...commerce, saved: [...(commerce.saved || []), [
      `product-discovery.commerce.v3.${source}`,
      JSON.stringify({
        version: 3, source, cart: [], wishlistIds: commerce.historicalWishlist, savedForLater: [],
      }),
    ]] };
  }
  if (commerce.skuEnabled) {
    const configUrl = new URL('../scripts/config/checkout.js', import.meta.url).href;
    sources.set(configUrl, sources.get(configUrl).replace('export const skuCommerceEnabled = false;', 'export const skuCommerceEnabled = true;'));
  }
  sources.set(preferencesCommandsImplementationUrl.href, sources.get(preferencesCommandsUrl.href));
  sources.set(preferencesCommandsUrl.href, `
    import createCommands from './checkout-preferences-commands.js?implementation';
    export const calls = { constructions: 0, reconciliations: 0, initialStatus: null };
    export default function createPreferencesCommands(dependencies) {
      calls.constructions += 1;
      const commands = createCommands(dependencies);
      return { ...commands, reconcileCoupon(snapshot) {
        calls.reconciliations += 1;
        if (calls.reconciliations === 1) calls.initialStatus = snapshot.status;
        return commands.reconcileCoupon(snapshot);
      } };
    }
  `);
  sources.set(draftImplementationUrl.href, sources.get(draftUrl.href));
  sources.set(draftUrl.href, `
    import createPersistence from './checkout-draft-service.js?implementation';
    export const values = new Map(${JSON.stringify(draft.saved || [])});
    export const calls = { reads: 0, writes: 0, removals: 0 };
    export let failure = '';
    export function setFailure(value) { failure = value; }
    export default function createService() {
      return createPersistence({ getStorage: () => ({
        getItem(key) {
          calls.reads += 1;
          if (failure === 'read') throw new Error('Denied');
          return values.get(key) ?? null;
        },
        setItem(key, value) {
          calls.writes += 1;
          if (failure) throw new Error('Denied');
          values.set(key, value);
        },
        removeItem(key) {
          calls.removals += 1;
          if (failure) throw new Error('Denied');
          values.delete(key);
        },
      }) });
    }
  `);
  sources.set(checkoutImplementationUrl.href, sources.get(checkoutUrl.href));
  sources.set(checkoutUrl.href, `
    import createPersistence from './checkout-persistence-service.js?implementation';
    import { values, calls, failure } from './commerce-persistence-service.js';
    export default function createService() {
      return createPersistence({ getStorage: () => ({
        getItem(key) { calls.reads.push(key); return values.get(key) ?? null; },
        setItem(key, value) {
          calls.writes.push([key, value]);
          if (failure === 'setItem') throw new Error('Denied');
          values.set(key, value);
        },
      }) });
    }
  `);
  sources.set(commerceImplementationUrl.href, sources.get(commerceUrl.href));
  sources.set(commerceUrl.href, `
    import createPersistence from './commerce-persistence-service.js?implementation';
    export const values = new Map(${JSON.stringify(commerce.saved || [])});
    export const calls = { access: 0, reads: [], writes: [] };
    export let failure = ${JSON.stringify(commerce.failure || '')};
    let onRead;
    export function setFailure(value) { failure = value; }
    export function setOnRead(value) { onRead = value; }
    export default function createService(options = {}) {
      return createPersistence({
        ...options,
        getStorage() {
          calls.access += 1;
          if (failure === 'access') throw new Error('Storage unavailable');
          if (failure === 'absent') return null;
          return {
            getItem(key) {
              calls.reads.push(key);
              if (onRead) onRead();
              if (failure === 'getItem') throw new Error('Read denied');
              return values.get(key) ?? null;
            },
            setItem(key, value) {
              calls.writes.push([key, value]);
              if (failure === 'setItem') throw new Error('Quota exceeded');
              values.set(key, value);
            },
          };
        },
      });
    }
  `);
  sources.set(preferenceImplementationUrl.href, sources.get(preferenceUrl.href));
  sources.set(preferenceUrl.href, `
    import createPreference from './currency-preference-service.js?implementation';
    export const values = new Map(${JSON.stringify(preference.saved
    ? [['product-discovery.currency', preference.saved]] : [])});
    export const calls = { access: 0, getItem: 0, setItem: 0, removeItem: 0, metadata: 0 };
    export let failure = ${JSON.stringify(preference.failure || '')};
    export let metadata = ${JSON.stringify(preference.metadata || { count: 0, value: '' })};
    export function setFailure(value) { failure = value; }
    export function setDefault(value) { metadata = value; }
    function check(operation) {
      calls[operation] += 1;
      if (failure === operation) throw new Error('Storage unavailable');
    }
    export default function createService() {
      return createPreference({
        readDefault() { calls.metadata += 1; return metadata; },
        getStorage() {
          check('access');
          return {
            getItem(key) { check('getItem'); return values.get(key) ?? null; },
            setItem(key, value) { check('setItem'); values.set(key, value); },
            removeItem(key) { check('removeItem'); values.delete(key); },
          };
        },
      });
    }
  `);
  sources.set(implementationUrl.href, sources.get(resolverUrl.href));
  sources.set(resolverUrl.href, `
    import createResolver from './product-service-resolver.js?implementation';
    export let constructions = 0;
    export let instance;
    export default function createServiceResolver(readSource) {
      constructions += 1;
      instance = createResolver(readSource);
      return instance;
    }
  `);
  sources.set(readerUrl.href, `
    export let reads = 0;
    export let metadata = ${JSON.stringify(metadata)};
    let failed = false;
    let failure;
    export function setMetadata(value) { metadata = value; }
    export function failWith(value) { failed = true; failure = value; }
    export default function readSource() {
      reads += 1;
      if (failed) throw failure;
      return metadata;
    }
  `);
  const modules = new Map([...sources].map(([identifier, source]) => [identifier,
    new SourceTextModule(source, {
      identifier,
      initializeImportMeta(meta) { meta.url = identifier; },
    }),
  ]));
  const link = (specifier, referencingModule) => {
    const dependency = modules.get(new URL(specifier, referencingModule.identifier).href);
    assert.ok(dependency, `Unexpected module dependency: ${specifier}`);
    return dependency;
  };
  const stateModule = modules.get(stateUrl.href);
  await stateModule.link(link);
  await stateModule.evaluate();
  modules.get(new URL('../scripts/state/auth-state.js', import.meta.url).href)
    .namespace.authState.setIdentity('authenticated', 'restored', session(Date.now()));
  const discoverySubscriptions = modules.get(new URL('../scripts/controllers/discovery-subscriptions.js', import.meta.url).href);
  await discoverySubscriptions.link(link);
  await discoverySubscriptions.evaluate();
  const commerceSubscriptions = modules.get(new URL('../scripts/controllers/commerce-subscriptions.js', import.meta.url).href);
  await commerceSubscriptions.link(link);
  await commerceSubscriptions.evaluate();
  return {
    store: stateModule.namespace,
    auth: modules.get(new URL('../scripts/state/auth-state.js', import.meta.url).href).namespace,
    events: modules.get(new URL('../scripts/events/application-events.js', import.meta.url).href).namespace,
    subscribeDiscoveryView: discoverySubscriptions.namespace.default,
    subscribeCommerceView: commerceSubscriptions.namespace.default,
    cartSelectors: modules.get(new URL('../scripts/selectors/cart-selectors.js', import.meta.url).href).namespace,
    orderSelectors: modules.get(new URL('../scripts/selectors/order-selectors.js', import.meta.url).href).namespace,
    service: modules.get(serviceUrl.href).namespace,
    resolver: modules.get(resolverUrl.href).namespace,
    reader: modules.get(readerUrl.href).namespace,
    preferencesCommands: modules.get(preferencesCommandsUrl.href).namespace,
    preference: modules.get(preferenceUrl.href).namespace,
    get commerce() { return modules.get(commerceUrl.href).namespace; },
    get draft() { return modules.get(draftUrl.href).namespace; },
    fetchMock,
    async importTwice() {
      const importer = new SourceTextModule(`
        import * as first from '${stateUrl.href}';
        import * as second from '${stateUrl.href}';
        export { first, second };
      `);
      await importer.link(link);
      await importer.evaluate();
      return importer.namespace;
    },
  };
}

/* eslint-disable no-await-in-loop, no-restricted-syntax */
const lifecyclePaymentInput = {
  source: 'local',
  items: [{ productId: 'P001', quantity: 1 }],
  shippingMethodId: 'standard',
  couponCode: null,
  expectedMoney: { currency: 'USD', fractionDigits: 2, minorUnits: 100 },
  payment: { method: 'card', outcome: 'success' },
};

test('account and blocked modes guard every legacy commerce path before no-op or persistence', async (context) => {
  const f = await createStore(context, undefined, { count: 1, value: 'local' });
  const { store } = f;
  await store.initialize();
  const scope = store.activateAccountCommerce('local');
  store.replaceAccountCommerce(scope, {
    source: 'local',
    revision: 1,
    cart: [{
      entryId: '11111111-1111-4111-8111-111111111111',
      productId: 'missing',
      variantId: null,
      quantity: 2,
      reservedQuantity: 1,
    }],
    wishlist: [],
    savedForLater: [],
  });
  const actions = [
    () => store.addToCart('missing', 1),
    () => store.setCartQuantity('absent', 0),
    () => store.removeFromCart('absent'),
    () => store.clearCart(),
    () => store.setWishlistSelected('absent', false),
    () => store.clearWishlist(),
    () => store.moveCartItemToSaved('absent'),
    () => store.restoreSavedItem('absent'),
    () => store.removeSavedItem('absent'),
    () => store.acknowledgeCartPriceChange('absent', 0),
    () => store.resumeCommerce(),
    () => store.retryCommercePersistence(true),
  ];
  for (const mode of ['account', 'blocked']) {
    if (mode === 'blocked') store.retireCommerce();
    const before = store.getState();
    const writes = f.commerce.calls.writes.length;
    const reads = f.commerce.calls.reads.length;
    for (const action of actions) {
      assert.throws(action, { code: 'COMMERCE_GUEST_COMMAND_BLOCKED' });
      assert.equal(store.getState(), before);
    }
    assert.equal(store.clearPurchasedCartOnce('order-account', []), false);
    const service = { submitOrder: () => assert.fail('Legacy payment must not dispatch') };
    for (const items of [lifecyclePaymentInput.items, []]) {
      const request = store.submitPayment(
        { ...lifecyclePaymentInput, items },
        '11111111-1111-4111-8111-111111111111',
        { service },
      );
      await assert.rejects(request, { code: 'PAYMENT_DISABLED' });
    }
    await store.refreshProducts();
    assert.equal(store.getState().cart, before.cart);
    assert.equal(store.getState().commerce, before.commerce);
    assert.equal(f.commerce.calls.writes.length, writes);
    assert.equal(f.commerce.calls.reads.length, reads);
  }
});

test('account Cart events follow commits, track reservations and suppress retirement', async (context) => {
  const f = await createStore(context, undefined, { count: 1, value: 'local' });
  const { store } = f;
  await store.initialize();
  const scope = store.activateAccountCommerce('local');
  const facts = [];
  const eventName = f.events.APPLICATION_EVENTS.CART_CHANGED;
  const off = f.events.applicationEvents.subscribe(eventName, (value) => {
    facts.push(value);
  });
  context.after(off);
  const snapshot = {
    source: 'local',
    revision: 1,
    cart: [{
      entryId: '11111111-1111-4111-8111-111111111111',
      productId: 'missing',
      variantId: null,
      quantity: 2,
      reservedQuantity: 0,
    }],
    wishlist: [],
    savedForLater: [],
  };
  store.replaceAccountCommerce(scope, snapshot);
  await Promise.resolve();
  assert.deepEqual(facts, [{ source: 'local' }]);
  store.setCommerceOperation(scope, {
    operationId: '22222222-2222-4222-8222-222222222222',
    command: { kind: 'cart-add', input: { productId: 'missing', quantity: 1, variantId: null } },
    originalRevision: 1,
    outcome: 'pending',
    refresh: 'not-needed',
    receipt: null,
    failure: null,
  });
  await Promise.resolve();
  assert.equal(facts.length, 1);
  store.replaceAccountCommerce(scope, {
    ...snapshot, revision: 2, cart: [{ ...snapshot.cart[0], reservedQuantity: 1 }],
  });
  await Promise.resolve();
  assert.equal(facts.length, 2);
  store.replaceAccountCommerce(scope, {
    ...snapshot,
    revision: 3,
    cart: [{ ...snapshot.cart[0], entryId: '33333333-3333-4333-8333-333333333333' }],
  });
  store.retireCommerce();
  await Promise.resolve();
  assert.equal(facts.length, 3);
  assert(facts.every((value) => Object.keys(value).join(',') === 'source'));
});

test('reentrant retirement prevents later subscribers receiving retired private snapshots', async (context) => {
  const { store } = await createStore(context, undefined, { count: 1, value: 'local' });
  await store.initialize();
  const scope = store.activateAccountCommerce('local');
  const offFirst = store.subscribe((value) => {
    if (value.cart.some((entry) => entry.productId === 'private')) store.retireCommerce();
  });
  const seen = [];
  const offSecond = store.subscribe((value) => { seen.push(value); });
  context.after(() => { offFirst(); offSecond(); });
  store.replaceAccountCommerce(scope, {
    source: 'local',
    revision: 1,
    cart: [{
      entryId: '11111111-1111-4111-8111-111111111111',
      productId: 'private',
      variantId: null,
      quantity: 1,
      reservedQuantity: 0,
    }],
    wishlist: [],
    savedForLater: [],
  });
  assert.equal(store.getState().commerce.mode, 'blocked');
  assert(seen.every((value) => value.cart.length === 0));
});

test('current payment submission coalesces duplicate activation and publishes the result', async (context) => {
  const { store } = await createStore(context, undefined, { count: 1, value: 'local' });
  await store.initialize();
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  const service = {
    async submitOrder() {
      calls += 1;
      await waiting;
      return {
        submissionId: '11111111-1111-4111-8111-111111111111',
        status: 'successful',
        orderId: '22222222-2222-4222-8222-222222222222',
        order: { source: 'local', orderId: '22222222-2222-4222-8222-222222222222' },
        updatedAt: 1,
      };
    },
  };
  const input = {
    source: 'local',
    items: [{ productId: 'P001', quantity: 1 }],
    shippingMethodId: 'standard',
    couponCode: null,
    expectedMoney: { currency: 'USD', fractionDigits: 2, minorUnits: 100 },
    payment: { method: 'card', outcome: 'success' },
  };
  const first = store.submitPayment(input, '11111111-1111-4111-8111-111111111111', { service });
  assert.equal(store.submitPayment(input, '11111111-1111-4111-8111-111111111111', { service }), first);
  assert.equal(store.getState().payment.status, 'processing');
  release();
  const result = await first;
  assert.equal(calls, 1);
  assert.equal(result.status, 'successful');
  assert.equal(store.getState().payment.orderId, '22222222-2222-4222-8222-222222222222');
});

test('uncertain current payment submissions remain identifiable without blocking future IDs', async (context) => {
  const { store } = await createStore(context, undefined, { count: 1, value: 'local' });
  await store.initialize();
  const service = {
    async submitOrder() { throw Object.assign(new Error('offline'), { code: 'PAYMENT_UNAVAILABLE', uncertain: true }); },
  };
  const input = {
    source: 'local',
    items: [{ productId: 'P001', quantity: 1 }],
    shippingMethodId: 'standard',
    couponCode: null,
    expectedMoney: { currency: 'USD', fractionDigits: 2, minorUnits: 100 },
    payment: { method: 'card', outcome: 'success' },
  };
  await assert.rejects(store.submitPayment(input, '33333333-3333-4333-8333-333333333333', { service }));
  assert.equal(store.getState().payment.status, 'unknown');
  assert.equal(store.getState().payment.submissionId, '33333333-3333-4333-8333-333333333333');
});

for (const operation of ['submit', 'submission', 'order']) {
  for (const mismatch of ['source', 'order', 'submission']) {
    if (operation === 'order' && mismatch === 'submission') continue;
    test(`${operation} rejects inconsistent ${mismatch} before successful state publication`, async (context) => {
      const { store } = await createStore(context, undefined, { count: 1, value: 'local' });
      const id = '11111111-1111-4111-8111-111111111111';
      const order = {
        source: mismatch === 'source' ? 'dummyjson' : 'local',
        orderId: mismatch === 'order' ? 'wrong-order' : id,
      };
      const result = {
        status: 'successful',
        orderId: id,
        order,
        submissionId: mismatch === 'submission' ? 'wrong-submission' : id,
      };
      const service = {
        submitOrder: async () => result,
        getSubmission: async () => result,
        getOrder: async () => order,
      };
      const observed = [];
      context.after(store.subscribe((value) => observed.push(value.payment.status)));
      const request = operation === 'submit'
        ? store.submitPayment(lifecyclePaymentInput, id, { service })
        : operation === 'submission' ? store.checkPaymentSubmission(id, { service })
          : store.loadCompletedOrder(id, { service });
      await assert.rejects(request, (error) => error.code === 'INVALID_DATA');
      assert.equal(observed.includes('successful'), false);
      assert.equal(store.getState().payment.order, null);
      if (operation === 'submit') assert.equal(store.getState().payment.status, 'unknown');
    });
  }
}

test('workflow admission is checked after processing publication immediately before transport', async (context) => {
  const { store } = await createStore(context, undefined, { count: 1, value: 'local' });
  let current = true;
  const service = { submitOrder: () => assert.fail('Retired view dispatched a POST') };
  context.after(store.subscribe((value) => {
    if (value.payment.status === 'processing') current = false;
  }));
  await assert.rejects(
    store.submitPayment(
      lifecyclePaymentInput,
      '11111111-1111-4111-8111-111111111111',
      { service, canSubmit: () => current },
    ),
    (error) => error.code === 'PAYMENT_DISABLED',
  );
});

test('optional confirmation lookup cannot replace its verified order with another order or failure', async (context) => {
  const { store } = await createStore(context, undefined, { count: 1, value: 'local' });
  const id = '11111111-1111-4111-8111-111111111111';
  let response;
  const service = {
    getOrder: async () => ({ source: 'local', orderId: 'verified-order', paymentMethod: 'cod' }),
    getSubmission: async () => response,
  };
  await store.loadCompletedOrder('verified-order', { service });
  const verified = store.getState();
  for (const status of ['successful', 'failed']) {
    response = {
      status,
      submissionId: id,
      orderId: status === 'successful' ? 'other-order' : null,
      ...(status === 'successful' ? { order: { source: 'local', orderId: 'other-order' } } : {}),
    };
    await assert.rejects(
      store.checkPaymentSubmission(id, { service, expectedOrderId: 'verified-order' }),
      { code: 'INVALID_DATA' },
    );
    assert.equal(store.getState(), verified);
  }
});

test('payment ownership is registered before reentrant processing publication', async (context) => {
  const { store } = await createStore(context, undefined, { count: 1, value: 'local' });
  const pending = Promise.withResolvers();
  const id = '11111111-1111-4111-8111-111111111111';
  let calls = 0;
  const service = { submitOrder: () => { calls += 1; return pending.promise; } };
  let nested;
  context.after(store.subscribe((snapshot) => {
    if (snapshot.payment.status === 'processing') {
      nested = store.submitPayment(lifecyclePaymentInput, id, { service });
    }
  }));
  const request = store.submitPayment(lifecyclePaymentInput, id, { service });
  assert.equal(nested, request);
  const result = { submissionId: id, status: 'failed', orderId: null };
  pending.resolve(result);
  assert.equal(await request, result);
  assert.equal(calls, 1);
  assert.ok(Object.isFrozen(store.getState().payment));
});

test('payment reset during publication protects same-key replacement and its finalizer', async (context) => {
  const { store } = await createStore(context, undefined, { count: 1, value: 'local' });
  const old = Promise.withResolvers();
  const current = Promise.withResolvers();
  const id = '11111111-1111-4111-8111-111111111111';
  let calls = 0;
  const replacementInput = { ...lifecyclePaymentInput, payment: { method: 'cod', outcome: 'success' } };
  const service = {
    submitOrder: (input) => { calls += 1; return input.payment.method === 'card' ? old.promise : current.promise; },
  };
  let replacement;
  let replacing = false;
  context.after(store.subscribe((snapshot) => {
    if (snapshot.payment.status !== 'processing' || replacing) return;
    replacing = true;
    store.resetPayment();
    replacement = store.submitPayment(replacementInput, id, { service });
  }));
  context.after(store.subscribe((snapshot) => assert.equal(snapshot, store.getState())));
  const retired = store.submitPayment(lifecyclePaymentInput, id, { service });
  const processing = store.getState();
  const oldResult = {
    submissionId: id,
    status: 'successful',
    orderId: 'old-order',
    order: { source: 'local', orderId: 'old-order' },
  };
  old.resolve(oldResult);
  assert.equal(await retired, oldResult);
  assert.equal(store.getState(), processing);
  assert.equal(store.submitPayment(replacementInput, id, { service }), replacement);
  const currentResult = {
    submissionId: id,
    status: 'successful',
    orderId: 'current-order',
    order: { source: 'local', orderId: 'current-order' },
  };
  current.resolve(currentResult);
  assert.equal(await replacement, currentResult);
  assert.equal(store.getState().payment.orderId, 'current-order');
  assert.equal(calls, 2);
});

test('payment transport starts before returning so immediate abort retains uncertainty semantics', async (context) => {
  const { store } = await createStore(context, undefined, { count: 1, value: 'local' });
  const pending = Promise.withResolvers();
  const controller = new AbortController();
  const error = Object.assign(new Error('Transport aborted'), { uncertain: true, code: 'REQUEST_TIMEOUT' });
  let started = false;
  const service = {
    submitOrder: (input, id, { signal }) => {
      started = true;
      assert.equal(store.getState().payment.status, 'processing');
      signal.addEventListener('abort', () => pending.reject(error), { once: true });
      return pending.promise;
    },
  };
  const id = '11111111-1111-4111-8111-111111111111';
  const request = store.submitPayment(lifecyclePaymentInput, id, {
    service, signal: controller.signal,
  });
  assert.equal(started, true);
  controller.abort();
  await assert.rejects(request, (actual) => actual === error);
  assert.equal(store.getState().payment.status, 'unknown');
  assert.equal(store.getState().payment.submissionId, id);
});

for (const operation of ['submit', 'submit-error', 'submission', 'order', 'qr']) {
  test(`payment reset retires ${operation} publication but preserves the caller outcome`, async (context) => {
    const { store } = await createStore(context, undefined, { count: 1, value: 'local' });
    const pending = Promise.withResolvers();
    const id = '11111111-1111-4111-8111-111111111111';
    let qrCalls = 0;
    const service = {
      submitOrder: () => pending.promise,
      getSubmission: () => pending.promise,
      getOrder: () => pending.promise,
      getUpiQr: () => { qrCalls += 1; return qrCalls === 1 ? Promise.resolve('cached-qr') : pending.promise; },
    };
    await store.loadUpiQr({ service });
    let request;
    if (operation.startsWith('submit')) request = store.submitPayment(lifecyclePaymentInput, id, { service });
    else if (operation === 'submission') request = store.checkPaymentSubmission(id, { service });
    else if (operation === 'order') request = store.loadCompletedOrder(id, { service });
    else request = store.loadUpiQr({ service });
    const reset = store.resetPayment();
    if (operation === 'submit-error') {
      const error = Object.assign(new Error('Uncertain transport'), { uncertain: true, code: 'REQUEST_TIMEOUT' });
      pending.reject(error);
      await assert.rejects(request, (actual) => actual === error);
    } else {
      const result = operation === 'qr' ? 'retired-qr'
        : {
          submissionId: id,
          status: 'successful',
          orderId: id,
          paymentMethod: 'cod',
          source: 'local',
          order: { orderId: id, source: 'local' },
        };
      pending.resolve(result);
      assert.equal(await request, result);
    }
    assert.equal(store.getState(), reset);
    assert.equal(reset.payment.upiQr, 'cached-qr');
  });
}

test('payment projection ownership spans different operation keys without blocking shared QR data', async (context) => {
  const { store } = await createStore(context, undefined, { count: 1, value: 'local' });
  const submission = Promise.withResolvers();
  const recovery = Promise.withResolvers();
  const order = Promise.withResolvers();
  const qr = Promise.withResolvers();
  const service = {
    submitOrder: () => submission.promise,
    getSubmission: () => recovery.promise,
    getOrder: () => order.promise,
    getUpiQr: () => qr.promise,
  };
  const firstId = '11111111-1111-4111-8111-111111111111';
  const secondId = '22222222-2222-4222-8222-222222222222';
  const orderId = '33333333-3333-4333-8333-333333333333';
  const sending = store.submitPayment(lifecyclePaymentInput, firstId, { service });
  const checking = store.checkPaymentSubmission(secondId, { service });
  const loading = store.loadCompletedOrder(orderId, { service });
  const loadingQr = store.loadUpiQr({ service });
  const completed = { orderId, source: 'local', paymentMethod: 'cod' };
  order.resolve(completed);
  assert.equal(await loading, completed);
  qr.resolve('current-qr');
  assert.equal(await loadingQr, 'current-qr');
  const current = store.getState();
  const recovered = {
    submissionId: secondId,
    status: 'successful',
    orderId: 'older-order',
    order: { source: 'local', orderId: 'older-order' },
  };
  recovery.resolve(recovered);
  assert.equal(await checking, recovered);
  assert.equal(store.getState(), current);
  const error = Object.assign(new Error('Response lost'), { uncertain: true, code: 'PAYMENT_UNAVAILABLE' });
  submission.reject(error);
  await assert.rejects(sending, (actual) => actual === error);
  assert.equal(store.getState(), current);
  assert.equal(current.payment.order, completed);
  assert.equal(current.payment.upiQr, 'current-qr');
});

test('payment projection keeps the newer submission when an older distinct ID succeeds', async (context) => {
  const { store } = await createStore(context, undefined, { count: 1, value: 'local' });
  const old = Promise.withResolvers();
  const current = Promise.withResolvers();
  const firstId = '11111111-1111-4111-8111-111111111111';
  const secondId = '22222222-2222-4222-8222-222222222222';
  const service = { submitOrder: (input, id) => (id === firstId ? old.promise : current.promise) };
  const first = store.submitPayment(lifecyclePaymentInput, firstId, { service });
  const second = store.submitPayment(lifecyclePaymentInput, secondId, { service });
  const processing = store.getState();
  const oldResult = {
    submissionId: firstId,
    status: 'successful',
    orderId: 'old-order',
    order: { source: 'local', orderId: 'old-order' },
  };
  old.resolve(oldResult);
  assert.equal(await first, oldResult);
  assert.equal(store.getState(), processing);
  const result = {
    submissionId: secondId,
    status: 'successful',
    orderId: 'current-order',
    order: { source: 'local', orderId: 'current-order' },
  };
  current.resolve(result);
  assert.equal(await second, result);
  assert.equal(store.getState().payment.submissionId, secondId);
  assert.equal(store.getState().payment.orderId, 'current-order');
});

test.skip('legacy payment recovery projection is superseded by current submissions', async (context) => {
  for (const source of ['local', 'dummyjson']) {
    const { store, commerce } = await createStore(context, undefined, { count: 1, value: source });
    await store.initialize();
    const productId = source === 'local' ? 'P001' : '2';
    store.addToCart(productId, 1);
    store.setWishlistSelected(productId, true);
    const before = store.getState();
    const savedWrites = commerce.calls.writes.length;
    const base = {
      attemptId: 'old',
      source: source === 'local' ? 'dummyjson' : 'local',
      checkoutId: 'historical',
      quoteId: 'old-quote',
      money: { currency: 'USD', fractionDigits: 2, minorUnits: 1 },
      status: 'Timed out',
      version: 3,
    };
    let release;
    let calls = 0;
    const service = {
      initialize: async () => ({
        expiresAt: 999,
        recovery: { checkoutId: null, checkout: null, attempts: [base] },
      }),
      execute: async () => {
        calls += 1;
        if (calls === 1) return new Promise((resolve) => { release = resolve; });
        return {
          data: {
            checkouts: [{
              checkoutId: 'historical',
              lifecycle: 'completed',
              version: 2,
              attempts: [{ ...base, status: 'Successful', version: 4 }],
            }],
            nextCursor: null,
          },
          expiresAt: 1000,
        };
      },
    };
    const first = store.initializePayment(service);
    assert.equal(store.initializePayment(service), first);
    await first;
    assert.equal(store.getState().payment.activeCheckoutId, null);
    assert.equal(Object.isFrozen(store.getState().payment.attempts.old), true);
    const slow = store.executePayment('getAttempt', { attemptId: 'old' });
    assert.equal(store.executePayment('getAttempt', { attemptId: 'old' }), slow);
    await store.executePayment('history', {});
    release({ data: { ...base, version: 2 }, expiresAt: 999 });
    await slow;
    assert.equal(store.getState().payment.attempts.old.status, 'Successful');
    for (const key of ['cart', 'wishlistIds', 'checkout', 'checkoutDetails', 'checkoutDraft']) {
      assert.equal(store.getState()[key], before[key]);
    }
    assert.equal(commerce.calls.writes.length, savedWrites);
    assert.equal(JSON.stringify(store.getState().payment).includes('token'), false);
  }
});

test.skip('legacy attempt-based UPI projection is superseded by current submissions', async (context) => {
  const { store, commerce } = await createStore(context, undefined, { count: 1, value: 'local' });
  await store.initialize();
  store.addToCart('P001', 1);
  const before = store.getState();
  const writes = commerce.calls.writes.length;
  const simulated = {
    attemptId: 'simulated',
    kind: 'upi-simulated',
    source: 'local',
    checkoutId: 'checkout',
    quoteId: 'quote',
    status: 'Successful',
    version: 3,
    paymentVerified: false,
    provider: null,
    money: { currency: 'INR', fractionDigits: 2, minorUnits: 11800 },
  };
  const service = {
    initialize: async () => ({
      expiresAt: Date.now() + 100000,
      recovery: { checkoutId: 'checkout', checkout: null, attempts: [simulated] },
    }),
    execute: async (operation) => ({
      expiresAt: Date.now() + 100000,
      data: operation === 'getUpiQr' ? { imageDataUrl: 'data:image/png;base64,fictional' }
        : {
          ...simulated, kind: 'razorpay-test', version: 4, paymentVerified: true,
        },
    }),
  };
  await store.initializePayment(service);
  await store.executePayment('getUpiQr', {});
  await store.executePayment('getAttempt', { attemptId: 'simulated' });
  assert.equal(store.getState().payment.upiQr, 'data:image/png;base64,fictional');
  assert.equal(store.getState().payment.attempts.simulated.kind, 'upi-simulated');
  assert.equal(store.getState().payment.attempts.simulated.paymentVerified, false);
  assert.equal(store.getState().payment.binding, null);
  for (const key of ['cart', 'checkout', 'checkoutDetails', 'checkoutDraft']) {
    assert.equal(store.getState()[key], before[key]);
  }
  assert.equal(commerce.calls.writes.length, writes);
});

test.skip('legacy session and successor checkout recovery are removed from mock mode', async (context) => {
  for (const source of ['local', 'dummyjson']) {
    const { store } = await createStore(context, undefined, { count: 1, value: source });
    await store.initialize();
    store.addToCart(source === 'local' ? 'P001' : '2', 1);
    const before = store.getState();
    const historical = {
      attemptId: 'fictional-historical',
      checkoutId: 'local-test-checkout',
      source,
      quoteId: 'fictional-old-quote',
      money: { currency: 'INR', fractionDigits: 2, minorUnits: 100 },
      status: 'Timed out',
      version: 10,
      providerOrderStatus: null,
      paymentVerified: false,
      reconciliationRequired: true,
      retryAllowed: false,
      paymentAuthorization: null,
      localTimeoutReason: 'RECONCILIATION_UNRESOLVED',
    };
    await store.initializePayment({
      initialize: async () => ({
        expiresAt: Date.now() + 100000,
        recoveryRequired: false,
        recovery: {
          checkoutId: 'fictional-successor',
          singleUserLocalTest: true,
          checkout: {
            checkoutId: 'fictional-successor',
            lifecycle: 'open',
            version: 0,
            predecessorId: 'local-test-checkout',
            createdAt: 1,
            completedAt: null,
            canComplete: false,
            canClose: true,
            replacementAvailable: false,
            paymentBlocked: false,
            manualReviewRequired: false,
            attempts: [],
          },
          attempts: [historical],
        },
      }),
    });
    const after = store.getState();
    assert.equal(after.payment.session.status, 'ready');
    assert.equal(after.payment.activeCheckoutId, 'fictional-successor');
    assert.equal(after.payment.checkouts['fictional-successor'].version, 0);
    assert.deepEqual(after.payment.checkouts['fictional-successor'].attemptIds, []);
    assert.deepEqual(after.payment.attempts['fictional-historical'], historical);
    assert.equal(Object.isFrozen(after.payment.attempts['fictional-historical']), true);
    assert.equal(after.payment.binding, null);
    assert.equal(after.payment.quote, null);
    assert.equal(after.payment.review, null);
    for (const key of ['cart', 'checkout', 'checkoutDetails', 'checkoutDraft']) {
      assert.equal(after[key], before[key]);
    }
  }
});

test.skip('legacy checkout replacement and historical attempt binding are removed from mock mode', async (context) => {
  const { store } = await createStore(context, undefined, { count: 1, value: 'local' });
  await store.initialize();
  store.addToCart('P001', 1);
  const before = store.getState();
  const historical = {
    attemptId: 'old',
    checkoutId: 'old-checkout',
    quoteId: 'old-quote',
    source: 'local',
    money: { currency: 'USD', fractionDigits: 2, minorUnits: 1 },
    status: 'Timed out',
    version: 1,
  };
  await store.initializePayment({
    initialize: async () => ({
      expiresAt: Date.now() + 100000,
      recovery: {
        checkoutId: 'old-checkout',
        checkout: {
          checkoutId: 'old-checkout',
          lifecycle: 'open',
          version: 1,
          attempts: [historical],
        },
        attempts: [historical],
      },
    }),
    execute: async (operation) => ({
      expiresAt: Date.now() + 100000,
      data: operation === 'createCheckout' ? {
        checkoutId: 'successor',
        lifecycle: 'open',
        predecessorId: 'old-checkout',
        version: 1,
        attempts: [],
      } : operation === 'quote' ? { quoteId: 'quote', expiresAt: Date.now() + 100000 }
        : { ...historical, status: 'Successful', version: 2 },
    }),
  });
  await store.executePayment('quote', { source: 'local' });
  store.reviewPaymentQuote('accepted-old-finances', true);
  await store.executePayment('createCheckout', { previousCheckoutId: 'old-checkout' }, { operationId: 'replacement' });
  const replaced = store.getState().payment;
  assert.equal(replaced.activeCheckoutId, 'successor');
  assert.equal(replaced.binding, null);
  assert.equal(replaced.quote, null);
  assert.equal(replaced.review, null);
  await store.executePayment('getAttempt', { attemptId: 'old' });
  assert.equal(store.getState().payment.attempts.old.status, 'Successful');
  assert.equal(store.getState().payment.activeCheckoutId, 'successor');
  assert.equal(store.getState().payment.binding, null);
  for (const key of ['cart', 'checkout', 'checkoutDetails', 'checkoutDraft']) {
    assert.equal(store.getState()[key], before[key]);
  }
  await assert.rejects(store.executePayment('createAttempt', { quoteId: 'quote' }), { code: 'REVIEW_REQUIRED' });
});

test.skip('legacy quote review and attempt reconciliation are removed from mock mode', async (context) => {
  const { store } = await createStore(context, undefined, { count: 1, value: 'local' });
  await store.initialize();
  const service = {
    initialize: async () => ({ expiresAt: 1, recovery: { checkoutId: 'checkout', attempts: [] } }),
    execute: async (operation) => {
      if (operation === 'quote') return { data: { quoteId: 'quote', expiresAt: Date.now() + 100000 }, expiresAt: 1 };
      throw Object.assign(new Error('Sanitized'), { code: 'REQUEST_ABORTED', uncertain: true });
    },
  };
  await store.initializePayment(service);
  await store.executePayment('quote', { source: 'local' });
  store.reviewPaymentQuote('financial-only', true);
  store.addToCart('P001', 1);
  assert.equal(store.getState().payment.review, null);
  await assert.rejects(store.executePayment('createAttempt', { quoteId: 'quote' }), { code: 'REVIEW_REQUIRED' });
  await assert.rejects(store.executePayment('reconcileAttempt', { attemptId: 'old' }), { code: 'REQUEST_ABORTED' });
  assert.equal(store.getState().payment.operation.status, 'uncertain');
  assert.deepEqual(store.getState().payment.attempts, {});
  await assert.rejects(store.executePayment('quote', { source: 'dummyjson' }), { code: 'SOURCE_MISMATCH' });
});

test.skip('legacy payment authorization version handling is removed from mock mode', async (context) => {
  const { store } = await createStore(context, undefined, { count: 1, value: 'local' });
  const base = {
    attemptId: 'attempt',
    checkoutId: 'checkout',
    quoteId: 'original',
    source: 'local',
    money: { currency: 'USD', fractionDigits: 2, minorUnits: 11800 },
    version: 1,
    status: 'Pending',
  };
  let release;
  let authorization = 'ready';
  await store.initializePayment({
    initialize: async () => ({ expiresAt: 999, recovery: { checkoutId: 'checkout', attempts: [] } }),
    execute: async (operation) => {
      if (operation === 'history') return new Promise((resolve) => { release = resolve; });
      return { data: { ...base, paymentAuthorization: { status: authorization } }, expiresAt: 999 };
    },
  });
  const older = store.executePayment('history', {});
  await store.executePayment('getAttempt', { attemptId: 'attempt' });
  release({
    data: {
      checkouts: [{
        checkoutId: 'checkout',
        version: 1,
        attempts: [{ ...base, paymentAuthorization: { status: 'checking' } }],
      }],
      nextCursor: null,
    },
    expiresAt: 999,
  });
  await older;
  assert.equal(store.getState().payment.attempts.attempt.paymentAuthorization.status, 'ready');
  authorization = 'expired';
  await store.executePayment('getAttempt', { attemptId: 'attempt' });
  assert.equal(store.getState().payment.attempts.attempt.paymentAuthorization.status, 'expired');
});

/* eslint-enable no-await-in-loop, no-restricted-syntax */
test('Checkout draft opt-in preserves incomplete details, fixed expiry, privacy and explicit clear', async (context) => {
  const { normalizeConfigurationDocuments } = await import('../scripts/forms/loader.js');
  const { dialCountryOptions } = await import('../scripts/config/countries.js');
  const raw = JSON.parse(await readFile(new URL('./fixtures/forms-da-contact.json', import.meta.url)));
  raw.data.push({
    ...raw.data[0], id: 'contactNote', label: 'Contact note', order: '90', required: 'false',
  });
  raw.total = raw.data.length; raw.limit = raw.data.length;
  const schema = normalizeConfigurationDocuments(raw, undefined, 1, dialCountryOptions);
  const { store, draft } = await createStore(context, undefined, { count: 1, value: 'local' });
  store.initializeContactDetails(schema, Symbol('contact'));
  assert.equal(draft.calls.reads, 0);
  assert.equal(draft.calls.writes, 0);
  draft.setFailure('read');
  store.initializeCheckoutDraft('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  assert.equal(store.getState().checkoutDraft.readStatus, 'storage-error');
  draft.setFailure('');
  store.retryCheckoutDraft();
  assert.equal(store.getState().checkoutDraft.readStatus, 'empty');
  assert.equal(draft.calls.reads, 5);
  assert.equal(draft.calls.writes, 0);
  store.setContactDetails({ email: 'incomplete@', contactNote: 'Runtime only' });
  const key = 'product-discovery.checkout-draft.v4.local';
  const first = JSON.parse(draft.values.get(key));
  assert.equal(first.contact.values.email, 'incomplete@');
  assert.equal(Object.hasOwn(first.contact.values, 'contactNote'), false);
  assert.equal(first.expiresAt - first.createdAt, 1800000);
  store.setContactDetails({ firstName: 'Test', lastName: 'Person' });
  assert.equal(JSON.parse(draft.values.get(key)).expiresAt, first.expiresAt);
  draft.setFailure('write');
  store.setContactDetails({ email: 'newer@' });
  assert.equal(store.getState().checkoutDetails.contact.email, 'newer@');
  assert.equal(store.getState().checkoutDraft.writeStatus, 'storage-error');
  draft.setFailure('');
  store.retryCheckoutDraft();
  assert.equal(JSON.parse(draft.values.get(key)).contact.values.email, 'newer@');
  store.clearCheckoutDetails();
  const { writes } = draft.calls;
  store.initializeCheckoutDraft('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  store.initializeContactDetails(schema, Symbol('second'));
  assert.equal(store.getState().checkoutDetails.contact.email, '');
  assert.equal(draft.values.has(key), false);
  assert.equal(draft.calls.writes, writes);
  store.setContactDetails({ email: 'again@' });
  draft.setFailure('write');
  store.clearCheckoutDetails();
  assert.equal(draft.values.has(key), true);
  assert.equal(store.getState().checkoutDetails.contact.email, '');
  draft.setFailure('');
  store.setContactDetails({ email: 'fresh@' });
  draft.setFailure('write');
  store.setContactDetails({ email: 'retry@' });
  draft.setFailure('');
  store.retryCheckoutDraft();
  assert.equal(JSON.parse(draft.values.get(key)).contact.values.email, 'retry@');
  draft.setFailure('write');
  store.clearCheckoutDetails();
  draft.setFailure('');
  store.retryCheckoutDraft();
  assert.equal(draft.values.has(key), false);
  assert.equal(store.getState().checkoutDetails.contact.email, '');
});

test('Checkout draft restores geography parent-first without writes and never overwrites newer edits', async (context) => {
  const { normalizeConfigurationDocuments } = await import('../scripts/forms/loader.js');
  const { addressOptionProviders } = await import('../scripts/config/address-geography.js');
  const { dialCountryOptions } = await import('../scripts/config/countries.js');
  const addressRaw = JSON.parse(await readFile(new URL('./fixtures/forms-da-address.json', import.meta.url)));
  const contactRaw = JSON.parse(await readFile(new URL('./fixtures/forms-da-contact.json', import.meta.url)));
  const address = normalizeConfigurationDocuments(addressRaw, undefined, 1, addressOptionProviders);
  const contact = normalizeConfigurationDocuments(contactRaw, undefined, 1, dialCountryOptions);
  const createdAt = Date.now();
  const saved = {
    version: 4,
    ownerCustomerId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    checkoutId: null,
    billingAddress: { fieldTypes: {}, values: {} },
    billingSameAsDelivery: true,
    source: 'local',
    createdAt,
    expiresAt: createdAt + 1800000,
    contact: { fieldTypes: { email: 'email' }, values: { email: 'saved@' } },
    deliveryAddress: {
      fieldTypes: { country: 'select', state: 'select', city: 'select' },
      values: { country: 'IN', state: 'IN-KA', city: 'IN-KA-BLR' },
    },
  };
  const { store, draft } = await createStore(
    context,
    undefined,
    { count: 1, value: 'local' },
    {},
    {},
    { saved: [['product-discovery.checkout-draft.v4.local', JSON.stringify(saved)]] },
  );
  store.initializeContactDetails(contact, Symbol('contact'));
  store.setContactDetails({ email: 'newer@' });
  store.initializeCheckoutDraft('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  store.initializeDeliveryAddressDetails(address, Symbol('address'));
  assert.equal(store.getState().checkoutDetails.contact.email, 'newer@');
  assert.equal(store.getState().checkoutDetails.deliveryAddress.country, 'IN');
  assert.equal(store.getState().checkoutDetails.deliveryAddress.state, 'IN-KA');
  assert.equal(store.getState().checkoutDetails.deliveryAddress.city, 'IN-KA-BLR');
  assert.equal(draft.calls.writes, 0);
});

test('Billing state shares address rules, preserves independent values and associates details to one order', async (context) => {
  const { normalizeConfigurationDocuments } = await import('../scripts/forms/loader.js');
  const { addressOptionProviders } = await import('../scripts/config/address-geography.js');
  const { dialCountryOptions } = await import('../scripts/config/countries.js');
  const raw = JSON.parse(await readFile(new URL('./fixtures/forms-da-address.json', import.meta.url)));
  const contactRaw = JSON.parse(await readFile(new URL('./fixtures/forms-da-contact.json', import.meta.url)));
  const schema = normalizeConfigurationDocuments(raw, undefined, 1, addressOptionProviders);
  const contactSchema = normalizeConfigurationDocuments(contactRaw, undefined, 1, dialCountryOptions);
  const { store, draft } = await createStore(context, undefined, { count: 1, value: 'local' });
  store.initializeCheckoutDraft('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  store.initializeContactDetails(contactSchema, Symbol('contact'));
  store.setContactDetails({ firstName: 'Private Preview', lastName: 'Person', email: 'private@example.test' });
  store.initializeDeliveryAddressDetails(schema, Symbol('delivery'));
  store.initializeDeliveryAddressDetails(schema, Symbol('billing'), 'billing');
  assert.equal(store.getState().checkoutDetails.billingSameAsDelivery, true);
  store.setDeliveryAddressDetails({ addressLine1: 'Delivery', country: 'IN' });
  const delivery = store.getState().checkoutDetails.deliveryAddress;
  store.setDeliveryAddressDetails({ addressLine1: 'Independent', country: 'US' }, 'billing');
  store.setDeliveryAddressDetails({ state: 'US-CA' }, 'billing');
  store.setDeliveryAddressDetails({ city: 'US-CA-SFO', postalCode: '94105' }, 'billing');
  const independent = store.getState().checkoutDetails.billingAddress;
  store.setBillingSameAsDelivery(false);
  store.setBillingSameAsDelivery(true);
  assert.equal(store.getState().checkoutDetails.billingAddress, independent);
  assert.equal(store.getState().checkoutDetails.deliveryAddress, delivery);
  assert.throws(() => store.setDeliveryAddressDetails({ city: 'IN-KA-BLR' }, 'billing'));
  assert.equal(store.getState().checkoutDetails.billingAddress, independent);
  const key = 'product-discovery.checkout-draft.v4.local';
  const { checkoutDraft, checkoutDetails } = store.getState();
  store.setSort('name-desc');
  await store.loadUpiQr({ service: { getUpiQr: async () => 'cached-qr' } });
  assert.equal(store.getState().checkoutDraft, checkoutDraft);
  assert.equal(store.getState().checkoutDetails, checkoutDetails);
  assert.equal(store.associateOrderDraft('order_123'), true);
  assert.equal(store.getConfirmedContactDetails('order_123').fullName, 'Private Preview Person');
  assert.equal(store.getConfirmedContactDetails('other-order'), null);
  assert.equal(store.getConfirmedDeliveryDetails('other-order'), null);
  assert.equal(store.getConfirmedDeliveryDetails('order_123').addressLine1, 'Delivery');
  const saved = draft.values.get(key);
  assert.equal(JSON.parse(saved).version, 4);
  assert.equal(JSON.parse(saved).checkoutId, 'order_123');
  store.setBillingSameAsDelivery(false);
  assert.equal(JSON.parse(draft.values.get(key)).expiresAt, JSON.parse(saved).expiresAt);
  assert.equal(store.getConfirmedContactDetails('order_123'), null);
  assert.equal(store.getConfirmedDeliveryDetails('order_123'), null);
  assert.equal(JSON.parse(draft.values.get(key)).checkoutId, null);
  assert.equal(store.associateOrderDraft('order_456'), true);
  const restored = await createStore(
    context,
    undefined,
    { count: 1, value: 'local' },
    {},
    {},
    { saved: [[key, draft.values.get(key)]] },
  );
  restored.store.initializeCheckoutDraft('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  restored.store.initializeDeliveryAddressDetails(schema, Symbol('restored'), 'billing');
  assert.deepEqual(restored.store.getState().checkoutDetails.billingAddress, independent);
  assert.equal(restored.store.getState().checkoutDetails.billingSameAsDelivery, false);
  assert.equal(restored.store.getState().checkoutDraft.expiresAt, JSON.parse(saved).expiresAt);
  assert.equal(restored.store.getConfirmedDeliveryDetails('order_456').addressLine1, 'Delivery');
  assert.equal(
    restored.store.getConfirmedContactDetails('order_456').fullName,
    'Private Preview Person',
  );
  assert.equal(restored.store.getConfirmedContactDetails('other-order'), null);
  assert.equal(restored.store.getConfirmedContactDetails('order_123'), null);
  assert.equal(restored.store.getConfirmedDeliveryDetails('other-order'), null);
  assert.equal(restored.draft.calls.writes, 0);
  restored.store.clearCheckoutDetails();
  assert.equal(restored.store.getState().checkoutDetails.billingSameAsDelivery, true);
  assert.equal(restored.store.getState().checkoutDetails.billingAddress.addressLine1, '');
});

test('customer edits invalidate order ownership before publication, including failed writes and retry', async (context) => {
  const { normalizeConfigurationDocuments } = await import('../scripts/forms/loader.js');
  const { addressOptionProviders } = await import('../scripts/config/address-geography.js');
  const { dialCountryOptions } = await import('../scripts/config/countries.js');
  const addressRaw = JSON.parse(await readFile(new URL('./fixtures/forms-da-address.json', import.meta.url)));
  const contactRaw = JSON.parse(await readFile(new URL('./fixtures/forms-da-contact.json', import.meta.url)));
  const { store, draft } = await createStore(context, undefined, { count: 1, value: 'local' });
  store.initializeCheckoutDraft('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  store.initializeContactDetails(normalizeConfigurationDocuments(contactRaw, undefined, 1, dialCountryOptions), Symbol('contact'));
  const address = normalizeConfigurationDocuments(addressRaw, undefined, 1, addressOptionProviders);
  store.initializeDeliveryAddressDetails(address, Symbol('delivery'));
  store.initializeDeliveryAddressDetails(address, Symbol('billing'), 'billing');
  store.setContactDetails({ firstName: 'Original', lastName: 'Example' });
  const key = 'product-discovery.checkout-draft.v4.local';
  const edits = [
    () => store.setContactDetails({ firstName: 'Changed' }),
    () => store.setDeliveryAddressDetails({ addressLine1: 'Changed delivery' }),
    () => store.setDeliveryAddressDetails({ addressLine1: 'Changed billing' }, 'billing'),
    () => store.setBillingSameAsDelivery(false),
    () => store.clearCheckoutDetails(),
  ];
  for (const edit of edits) {
    if (!store.getState().checkoutDraft.expiresAt) store.setContactDetails({ firstName: 'Again' });
    assert.equal(store.associateOrderDraft('original-order'), true);
    const before = store.getState();
    const persisted = draft.values.get(key);
    store.setContactDetails({ ...before.checkoutDetails.contact });
    store.setDeliveryAddressDetails({ ...before.checkoutDetails.deliveryAddress });
    store.setBillingSameAsDelivery(before.checkoutDetails.billingSameAsDelivery);
    store.setSort('name-desc');
    assert.notEqual(store.getConfirmedContactDetails('original-order'), null);
    const observed = [];
    const off = store.subscribe((value) => {
      if (value.checkoutDetails === before.checkoutDetails) return;
      observed.push([
        store.getConfirmedContactDetails('original-order'),
        store.getConfirmedDeliveryDetails('original-order'),
      ]);
    });
    draft.setFailure('write');
    edit();
    off();
    assert.ok(observed.length > 0);
    assert.ok(observed.every(([contact, delivery]) => contact === null && delivery === null));
    assert.equal(store.getConfirmedContactDetails('original-order'), null);
    assert.equal(draft.values.get(key), persisted, 'failed writes must not persist new details under the old order');
    draft.setFailure('');
    store.retryCheckoutDraft();
    if (draft.values.has(key)) assert.equal(JSON.parse(draft.values.get(key)).checkoutId, null);
  }
  store.setContactDetails({ firstName: 'Retry' });
  assert.equal(store.associateOrderDraft('saved-order'), true);
  draft.setFailure('write');
  const observedAssociations = [];
  const offAssociation = store.subscribe(() => {
    observedAssociations.push(store.getConfirmedContactDetails('unsaved-order'));
  });
  assert.equal(store.associateOrderDraft('unsaved-order'), false);
  offAssociation();
  assert.ok(observedAssociations.length > 1);
  assert.ok(observedAssociations.every((value) => value === null));
  assert.equal(store.getConfirmedContactDetails('unsaved-order'), null);
  assert.notEqual(store.getConfirmedContactDetails('saved-order'), null);
  assert.equal(JSON.parse(draft.values.get(key)).checkoutId, 'saved-order');
  draft.setFailure('');
  assert.equal(store.associateOrderDraft('unsaved-order'), true);
});

test('Address and Contact preserve siblings, ownership and atomic geographic transitions', async (context) => {
  const { normalizeConfigurationDocuments } = await import('../scripts/forms/loader.js');
  const { addressOptionProviders } = await import('../scripts/config/address-geography.js');
  const { dialCountryOptions } = await import('../scripts/config/countries.js');
  const raw = JSON.parse(await readFile(new URL('./fixtures/forms-da-address.json', import.meta.url)));
  const contactRaw = JSON.parse(await readFile(new URL('./fixtures/forms-da-contact.json', import.meta.url)));
  const schema = normalizeConfigurationDocuments(raw, undefined, 1, addressOptionProviders);
  const contact = normalizeConfigurationDocuments(contactRaw, undefined, 1, dialCountryOptions);
  const { store, commerce, fetchMock } = await createStore(context, undefined, { count: 1, value: 'local' });
  const owner = Symbol('address');
  const other = Symbol('other address');
  const contactOwner = Symbol('contact');
  store.initializeContactDetails(contact, contactOwner);
  store.setContactDetails({ firstName: 'Private', lastName: 'Contact' });
  const sibling = store.getState().checkoutDetails.contact;
  store.initializeDeliveryAddressDetails(schema, owner);
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal(store.getState().checkoutDetails.contact, sibling);
  store.setDeliveryAddressDetails({ addressLine1: 'Private Street 12', postalCode: '560001', country: 'IN' });
  store.setDeliveryAddressDetails({ state: 'IN-KA' });
  store.setDeliveryAddressDetails({ city: 'IN-KA-BLR' });
  const selected = store.getState();
  assert.equal(store.setDeliveryAddressDetails({ country: 'IN', state: 'IN-KA' }), selected);
  store.initializeDeliveryAddressDetails(schema, other);
  assert.equal(store.getState(), selected);
  const snapshots = [];
  const unsubscribe = store.subscribe((snapshot) => snapshots.push(snapshot));
  snapshots.length = 0;
  store.setDeliveryAddressDetails({ country: 'US', state: 'US-CA', city: 'US-CA-SFO' });
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].checkoutDetails.deliveryAddress.country, 'US');
  assert.equal(snapshots[0].checkoutDetails.deliveryAddress.state, '');
  assert.equal(snapshots[0].checkoutDetails.deliveryAddress.city, '');
  assert.equal(snapshots[0].checkoutDetails.deliveryAddress.postalCode, '560001');
  store.setDeliveryAddressDetails({ state: 'US-CA' });
  store.setDeliveryAddressDetails({ city: 'US-CA-SFO' });
  snapshots.length = 0;
  store.setDeliveryAddressDetails({ state: 'US-NY', city: 'US-NY-NYC' });
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].checkoutDetails.deliveryAddress.state, 'US-NY');
  assert.equal(snapshots[0].checkoutDetails.deliveryAddress.city, '');
  const before = store.getState();
  [{ state: 'IN-KA', addressLine1: 'Should not change' }, { city: 'US-CA-SFO' }, { country: 'ZZ' }, { postalCode: 123 }, { [Symbol('unknown')]: '' }].forEach((patch) => {
    assert.throws(() => store.setDeliveryAddressDetails(patch));
    assert.equal(store.getState(), before);
  });
  const address = store.getState().checkoutDetails.deliveryAddress;
  store.setContactDetails({ email: 'test@example.test' });
  store.initializeContactDetails(contact, contactOwner);
  store.resetContactDetails();
  store.releaseContactDetails(contactOwner);
  assert.equal(store.getState().checkoutDetails.deliveryAddress, address);
  const latestContact = store.getState().checkoutDetails.contact;
  const extended = {
    ...schema,
    fields: [...schema.fields, {
      id: 'landmark', label: 'Landmark', type: 'text', required: false, order: 70, span: 12,
    }],
  };
  assert.throws(() => store.initializeDeliveryAddressDetails(extended, owner), /Conflicting/);
  store.releaseDeliveryAddressDetails(other);
  store.initializeDeliveryAddressDetails(extended, owner);
  store.setDeliveryAddressDetails({ landmark: 'Private Landmark' });
  assert.equal(store.getState().checkoutDetails.deliveryAddress.addressLine1, address.addressLine1);
  assert.equal(store.getState().checkoutDetails.contact, latestContact);
  const booleanSchema = {
    ...extended,
    fields: [...extended.fields, {
      id: 'reception',
      label: 'Leave with reception',
      type: 'checkbox',
      required: false,
      order: 80,
      span: 12,
    }],
  };
  store.initializeDeliveryAddressDetails(booleanSchema, owner);
  store.setDeliveryAddressDetails({ reception: true });
  const incompatible = {
    ...booleanSchema,
    fields: booleanSchema.fields.map((field) => (
      field.id === 'reception' ? { ...field, type: 'text' } : field
    )),
  };
  const beforeRejectedSchema = store.getState();
  assert.throws(() => store.initializeDeliveryAddressDetails(incompatible, owner));
  assert.equal(store.getState(), beforeRejectedSchema);
  store.initializeDeliveryAddressDetails(schema, owner);
  assert(!Object.hasOwn(store.getState().checkoutDetails.deliveryAddress, 'landmark'));
  const draft = store.getState().checkoutDetails.deliveryAddress;
  await store.initialize();
  store.initializeCheckoutPreferences();
  store.setCurrency('INR');
  store.addToCart('P001', 1);
  store.removeCoupon();
  store.setShippingMethod('express');
  assert.equal(store.getState().checkoutDetails.contact, latestContact);
  assert.equal(store.getState().checkoutDetails.deliveryAddress, draft);
  assert(!JSON.stringify([...commerce.values]).includes('Private Street'));
  store.resetDeliveryAddressDetails();
  assert.equal(store.getState().checkoutDetails.contact, latestContact);
  assert.equal(store.getState().checkoutDetails.deliveryAddress.country, '');
  store.releaseDeliveryAddressDetails(owner);
  unsubscribe();
});

test('dynamic Contact State reconciles fields, isolates preferences and rejects active conflicts', async (context) => {
  const { normalizeConfigurationDocuments } = await import('../scripts/forms/loader.js');
  const { dialCountryOptions } = await import('../scripts/config/countries.js');
  const raw = JSON.parse(await readFile(new URL('./fixtures/forms-da-contact.json', import.meta.url)));
  const schema = normalizeConfigurationDocuments(raw, undefined, 1, dialCountryOptions);
  const { store, commerce, fetchMock } = await createStore(context, undefined, { count: 1, value: 'local' });
  const owner = Symbol('first');
  const second = Symbol('second');
  store.initializeContactDetails(schema, owner);
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal(store.getState().checkoutDetails.contact.dialCountry, '');
  store.setContactDetails({ firstName: 'O\u2019Brien', lastName: 'Person', mobile: '0123456789' });
  const draft = store.getState().checkoutDetails.contact;
  assert(Object.isFrozen(draft));
  assert.equal(store.setContactDetails({ mobile: '0123456789' }), store.getState());
  const original = store.getState();
  store.initializeContactDetails(schema, second);
  assert.equal(store.getState(), original);
  assert.throws(() => store.setContactDetails({ unknown: '' }));
  assert.throws(() => store.setContactDetails({ mobile: 123 }));
  const extended = {
    ...schema,
    fields: [...schema.fields, {
      id: 'replyPermission', label: 'May we reply?', type: 'checkbox', required: false, order: 50, span: 12,
    }],
  };
  assert.throws(() => store.initializeContactDetails(extended, owner), /Conflicting/);
  store.releaseContactDetails(second);
  store.initializeContactDetails(extended, owner);
  assert.equal(store.getState().checkoutDetails.contact.replyPermission, false);
  store.setContactDetails({ replyPermission: true });
  const changedType = {
    ...extended,
    fields: extended.fields.map((field) => (
      field.id === 'replyPermission' ? { ...field, type: 'text' } : field
    )),
  };
  assert.throws(() => store.initializeContactDetails(changedType, owner));
  store.initializeContactDetails(schema, owner);
  assert(!Object.hasOwn(store.getState().checkoutDetails.contact, 'replyPermission'));
  assert.equal(store.getState().checkoutDetails.contact.firstName, draft.firstName);
  await store.initialize();
  store.initializeCheckoutPreferences();
  store.setCurrency('INR');
  store.addToCart('P001', 1);
  store.removeCoupon();
  assert.equal(store.getState().checkoutDetails.contact.firstName, draft.firstName);
  assert(!JSON.stringify([...commerce.values]).includes(draft.firstName));
  const { cart } = store.getState();
  store.resetContactDetails();
  assert.equal(store.getState().checkoutDetails.contact.firstName, '');
  assert.equal(store.getState().cart, cart);
  store.releaseContactDetails(owner);
});

test('preferences factory registers one immediate private reconciliation hook through the facade', async (context) => {
  const setup = await createStore(context, undefined, { count: 1, value: 'local' });
  const { store, preferencesCommands, reader } = setup;
  assert.equal(preferencesCommands.calls.constructions, 1);
  assert.equal(preferencesCommands.calls.reconciliations, 1);
  assert.equal(preferencesCommands.calls.initialStatus, 'idle');
  assert.equal(reader.reads, 0);
  assert.equal(Object.hasOwn(store, 'reconcileCoupon'), false);
  await store.initialize();
  assert.equal(preferencesCommands.calls.reconciliations, 3);
  store.initializeCheckoutPreferences();
  assert.equal(preferencesCommands.calls.reconciliations, 4);
  const calls = preferencesCommands.calls.reconciliations;
  const unsubscribe = store.subscribe(() => {});
  assert.equal(preferencesCommands.calls.reconciliations, calls);
  store.initializeCheckoutPreferences();
  assert.equal(preferencesCommands.calls.reconciliations, calls);
  store.setShippingMethod('express');
  assert.equal(preferencesCommands.calls.reconciliations, calls + 1);
  await setup.importTwice();
  assert.equal(preferencesCommands.calls.constructions, 1);
  assert.equal(preferencesCommands.calls.reconciliations, calls + 1);
  unsubscribe();
});

['local', 'dummyjson'].forEach((source) => {
  const productId = source === 'local' ? 'P002' : '2';
  const key = `product-discovery.checkout-preferences.v1.${source}`;
  const metadata = { count: 1, value: source };
  const fetchCatalogue = async (url) => {
    if (url.href.endsWith('/data/coupons.json')) {
      return { ok: true, json: async () => couponConfiguration };
    }
    if (url.hostname === 'dummyjson.com') return apiResponse();
    return { ok: true, json: async () => structuredClone(catalogue) };
  };

  test(`${source}: coupon attempts never replace a validated application or persisted preference`, async (context) => {
    const { store, commerce, fetchMock } = await createStore(context, fetchCatalogue, metadata);
    await store.initialize();
    store.addToCart(productId, 1);
    await store.applyCoupon('BAD');
    assert.equal(store.getState().checkout.appliedCoupon, null);
    assert.equal(store.getState().checkout.coupon.status, 'invalid');
    assert.equal(store.getState().checkout.coupon.code, 'BAD');
    assert.equal(commerce.values.has(key), false);
    await store.applyCoupon('COUPON');
    const applied = store.getState().checkout.appliedCoupon;
    assert.equal(applied.definition.code, 'COUPON');
    assert.equal(JSON.parse(commerce.values.get(key)).couponCode, 'COUPON');
    const saved = commerce.values.get(key);
    const writes = commerce.calls.writes.length;
    await store.applyCoupon('bad code!');
    assert.equal(store.getState().checkout.appliedCoupon, applied);
    assert.equal(store.getState().checkout.coupon.code, 'bad code!');
    assert.equal(store.getState().checkout.coupon.status, 'invalid');
    assert.equal(commerce.values.get(key), saved);
    await store.applyCoupon('BAD');
    assert.equal(store.getState().checkout.appliedCoupon, applied);
    assert.equal(commerce.values.get(key), saved);
    assert.equal(commerce.calls.writes.length, writes);
    await store.applyCoupon('TECH10');
    assert.equal(store.getState().checkout.appliedCoupon.definition.code, 'TECH10');
    store.removeCoupon();
    assert.equal(store.getState().checkout.appliedCoupon, null);
    assert.equal(store.getState().checkout.coupon.code, null);
    assert.equal(JSON.parse(commerce.values.get(key)).couponCode, null);
    const couponRequests = fetchMock.mock.calls.filter(({ arguments: args }) => (
      args[0].href.endsWith('/data/coupons.json')
    ));
    assert.equal(couponRequests.length, 1);
  });

  test(`${source}: restored coupons are revalidated before application`, async (context) => {
    const preference = {
      version: 1, source, shippingMethodId: 'standard', couponCode: 'COUPON',
    };
    const cart = {
      version: 2,
      source,
      cart: [{ productId, quantity: 1, referenceUnitPriceMinor: 20000 }],
      wishlistIds: [],
      savedForLaterIds: [],
    };
    const { store, commerce } = await createStore(context, fetchCatalogue, metadata, {}, {
      saved: [[key, JSON.stringify(preference)], [`product-discovery.commerce.v2.${source}`, JSON.stringify(cart)]],
    });
    await store.initialize();
    store.initializeCheckoutPreferences();
    assert.equal(store.getState().checkout.appliedCoupon, null);
    assert.equal(store.getState().checkout.coupon.status, 'pending');
    await store.applyCoupon('COUPON');
    assert.equal(store.getState().checkout.appliedCoupon.definition.code, 'COUPON');
    assert.equal(JSON.parse(commerce.values.get(key)).couponCode, 'COUPON');
    assert.equal(commerce.values.has(`product-discovery.checkout-preferences.v1.${source === 'local' ? 'dummyjson' : 'local'}`), false);
  });
});

['local', 'dummyjson'].forEach((source) => {
  const productId = source === 'local' ? 'P002' : '2';
  const key = `product-discovery.checkout-preferences.v1.${source}`;
  const metadata = { count: 1, value: source };
  const fetchCatalogue = async (url) => {
    if (url.href.endsWith('/data/coupons.json')) {
      return { ok: true, json: async () => couponConfiguration };
    }
    return url.hostname === 'dummyjson.com' ? apiResponse()
      : { ok: true, json: async () => structuredClone(catalogue) };
  };

  test(`${source}: shipping is guarded, immutable, no-op stable and reentrant`, async (context) => {
    const { store, commerce } = await createStore(context, fetchCatalogue, metadata, {}, {
      historicalWishlist: [productId],
    });
    const idle = store.getState();
    [null, 1, {}, 'Express', 'unknown', ' express'].forEach((id) => {
      assert.throws(() => store.setShippingMethod(id));
      assert.equal(store.getState(), idle);
    });
    assert.throws(() => store.setShippingMethod('express'), /Initialize/);
    await store.initialize();
    assert.throws(() => store.setShippingMethod('express'), /Initialize/);
    store.initializeCheckoutPreferences();
    store.addToCart(productId, 1);
    store.setWishlistSelected(productId, true);
    const before = store.getState();
    const writes = commerce.calls.writes.length;
    let notifications = 0;
    const off = store.subscribe(() => { notifications += 1; });
    assert.equal(store.setShippingMethod('standard'), before);
    assert.equal(notifications, 1);
    assert.equal(commerce.calls.writes.length, writes);
    const next = store.setShippingMethod('express');
    assert.equal(notifications, 2);
    assert(Object.isFrozen(next.checkout));
    ['checkoutDetails', 'cart', 'wishlistIds', 'savedForLater', 'products'].forEach((branch) => {
      assert.equal(next[branch], before[branch]);
    });
    assert.equal(next.checkout.coupon, before.checkout.coupon);
    assert.equal(next.checkout.appliedCoupon, before.checkout.appliedCoupon);
    assert.equal(JSON.parse(commerce.values.get(key)).shippingMethodId, 'express');
    off();
    let armed = false;
    const release = store.subscribe((snapshot) => {
      if (armed && snapshot.checkout.shippingMethodId === 'same-day') {
        store.setShippingMethod('standard');
      }
    });
    armed = true;
    store.setShippingMethod('same-day');
    assert.equal(store.getState().checkout.shippingMethodId, 'standard');
    assert.equal(JSON.parse(commerce.values.get(key)).shippingMethodId, 'standard');
    release();
  });

  test(`${source}: shipping restoration, write failure and unreadable protection`, async (context) => {
    const saved = {
      version: 1, source, shippingMethodId: 'same-day', couponCode: null,
    };
    const { store, commerce } = await createStore(context, fetchCatalogue, metadata, {}, {
      saved: [[key, JSON.stringify(saved)]],
    });
    await store.initialize();
    store.initializeCheckoutPreferences();
    assert.equal(store.getState().checkout.shippingMethodId, 'same-day');
    assert.equal(commerce.calls.writes.length, 0);
    commerce.setFailure('setItem');
    store.setShippingMethod('express');
    assert.equal(store.getState().checkout.shippingMethodId, 'express');
    assert.equal(store.getState().checkout.persistence.writeStatus, 'storage-error');
    store.initializeCheckoutPreferences(true);
    assert.equal(store.getState().checkout.shippingMethodId, 'express');
    commerce.setFailure('');
    store.retryCheckoutPersistence();
    assert.equal(JSON.parse(commerce.values.get(key)).shippingMethodId, 'express');
    commerce.values.set(key, '{');
    store.initializeCheckoutPreferences(true);
    store.setShippingMethod('same-day');
    assert.equal(commerce.values.get(key), '{');
    assert.throws(() => store.retryCheckoutPersistence(), /Confirm/);
    store.retryCheckoutPersistence(true);
    assert.equal(JSON.parse(commerce.values.get(key)).shippingMethodId, 'same-day');
  });

  test(`${source}: shipping preserves restored coupon intent until authoritative validation`, async (context) => {
    let finish;
    let announce;
    const started = new Promise((resolve) => { announce = resolve; });
    const fetchPending = async (url) => {
      if (!url.href.endsWith('/data/coupons.json')) return fetchCatalogue(url);
      announce();
      return new Promise((resolve) => { finish = resolve; });
    };
    const saved = {
      version: 1, source, shippingMethodId: 'express', couponCode: 'COUPON',
    };
    const cart = {
      version: 2,
      source,
      cart: [{ productId, quantity: 1, referenceUnitPriceMinor: 20000 }],
      wishlistIds: [],
      savedForLaterIds: [],
    };
    const { store, commerce, fetchMock } = await createStore(context, fetchPending, metadata, {}, {
      saved: [[key, JSON.stringify(saved)], [`product-discovery.commerce.v2.${source}`, JSON.stringify(cart)]],
    });
    await store.initialize();
    store.initializeCheckoutPreferences();
    await started;
    const pending = store.applyCoupon('COUPON');
    const requests = fetchMock.mock.callCount();
    store.setShippingMethod('same-day');
    assert.equal(fetchMock.mock.callCount(), requests);
    assert.equal(store.getState().checkout.appliedCoupon, null);
    assert.equal(JSON.parse(commerce.values.get(key)).couponCode, 'COUPON');
    store.removeCoupon();
    assert.equal(JSON.parse(commerce.values.get(key)).couponCode, null);
    finish({ ok: true, json: async () => couponConfiguration });
    await pending;
    assert.equal(store.getState().checkout.appliedCoupon, null);
    assert.equal(store.getState().checkout.coupon.status, 'none');
    assert.equal(JSON.parse(commerce.values.get(key)).couponCode, null);
  });

  test(`${source}: shipping during failed and superseded coupon replacements preserves intent`, async (context) => {
    const { store, commerce } = await createStore(context, fetchCatalogue, metadata);
    await store.initialize();
    store.addToCart(productId, 1);
    await store.applyCoupon('COUPON');
    const applied = store.getState().checkout.appliedCoupon;
    const pending = store.applyCoupon('BAD');
    store.setShippingMethod('express');
    assert.equal(JSON.parse(commerce.values.get(key)).couponCode, 'COUPON');
    await pending;
    assert.equal(store.getState().checkout.appliedCoupon, applied);
    store.setShippingMethod('same-day');
    assert.equal(JSON.parse(commerce.values.get(key)).couponCode, 'COUPON');
    const replacement = store.applyCoupon('TECH10');
    store.removeCoupon();
    await replacement;
    assert.equal(store.getState().checkout.appliedCoupon, null);
    assert.equal(JSON.parse(commerce.values.get(key)).couponCode, null);
  });

  test(`${source}: authoritative invalid restored coupon clears intent after a shipping save`, async (context) => {
    const inactive = structuredClone(couponConfiguration);
    inactive.coupons.forEach((coupon) => { coupon.active = false; });
    const fetchInactive = async (url) => (url.href.endsWith('/data/coupons.json')
      ? { ok: true, json: async () => inactive } : fetchCatalogue(url));
    const cart = {
      version: 2,
      source,
      cart: [{ productId, quantity: 1, referenceUnitPriceMinor: 20000 }],
      wishlistIds: [],
      savedForLaterIds: [],
    };
    const saved = {
      version: 1, source, shippingMethodId: 'standard', couponCode: 'COUPON',
    };
    const { store, commerce } = await createStore(context, fetchInactive, metadata, {}, {
      saved: [[key, JSON.stringify(saved)], [`product-discovery.commerce.v2.${source}`, JSON.stringify(cart)]],
    });
    await store.initialize();
    store.initializeCheckoutPreferences();
    const pending = store.applyCoupon('COUPON');
    store.setShippingMethod('express');
    assert.equal(JSON.parse(commerce.values.get(key)).couponCode, 'COUPON');
    await pending;
    assert.equal(store.getState().checkout.appliedCoupon, null);
    assert.equal(JSON.parse(commerce.values.get(key)).couponCode, null);
    assert.equal(store.getState().checkout.shippingMethodId, 'express');
  });
});

function createDetailFixture(context, store, readSource, url) {
  const prices = Object.freeze({
    status: 'idle',
    targetCurrency: 'USD',
    quote: null,
    error: null,
    revision: 0,
    amounts: Object.freeze({}),
  });
  const trackedStore = {
    ...store,
    initialize: context.mock.fn(store.initialize),
    subscribe: context.mock.fn(store.subscribe),
  };
  const releasePricing = context.mock.fn();
  const pricing = {
    getSnapshot: () => prices,
    subscribe: context.mock.fn((listener) => {
      listener(prices);
      return releasePricing;
    }),
  };
  return {
    detail: createProductDetailContext({
      store: trackedStore, pricing, readSource, url,
    }),
    store: trackedStore,
    pricing,
    releasePricing,
  };
}

test('source inspection and PDP initialization share the same locked State resolver and service', async (context) => {
  await ['local', 'dummyjson'].reduce((previous, source) => previous.then(() => context.test(
    source,
    async (nestedContext) => {
      const {
        store, reader, resolver, fetchMock,
      } = await createStore(nestedContext, undefined, { count: 1, value: source });
      assert.equal(store.getProductSourceSelection(), null);
      assert.equal(reader.reads, 0);
      const selection = store.resolveProductSourceSelection();
      assert.deepEqual(selection, { source, explicit: true });
      assert(Object.isFrozen(selection));
      assert.equal(selection, resolver.instance.getSourceSelection());
      assert.equal(resolver.constructions, 1);
      assert.equal(store.getState().status, 'idle');
      assert.equal(fetchMock.mock.callCount(), 0);
      reader.setMetadata({ count: 1, value: source === 'local' ? 'dummyjson' : 'local' });
      const id = source === 'local' ? 'P001' : '1';
      const fixture = createDetailFixture(
        nestedContext,
        store,
        () => ({ count: 1, value: source }),
        `/product?productId=${id}&source=${source}`,
      );
      assert.equal(fetchMock.mock.callCount(), 0);
      const first = fixture.detail.subscribe(() => {});
      const second = fixture.detail.subscribe(() => {});
      await store.initialize();
      const snapshot = fixture.detail.getSnapshot();
      assert.equal(snapshot.status, 'ready');
      assert.equal(snapshot.product, store.getState().products[0]);
      assert.equal(snapshot.product.id, id);
      assert.equal(snapshot.product.sourceCurrency, 'USD');
      assert.equal(snapshot.product, await resolver.instance.getService().getProductById(id));
      if (source === 'dummyjson') {
        ['subtitle', 'badge', 'highlights'].forEach((field) => {
          assert.equal(Object.hasOwn(snapshot.product, field), false);
        });
        assert.equal(snapshot.product.pdpContentProvenance.kind, 'demonstration');
        assert.equal(Object.isFrozen(snapshot.product.pdpContentProvenance), true);
      } else {
        assert.equal('subtitle' in snapshot.product, false);
        assert.equal('pdpContentProvenance' in snapshot.product, false);
      }
      assert.equal(fixture.store.initialize.mock.callCount(), 1);
      assert.equal(fetchMock.mock.callCount(), 1);
      assert.equal(
        fetchMock.mock.calls[0].arguments[0].hostname === 'dummyjson.com',
        source === 'dummyjson',
      );
      assert.equal(store.getProductSourceSelection(), selection);
      assert.equal(reader.reads, 1);
      first();
      second();
      assert.equal(fixture.releasePricing.mock.callCount(), 1);
      const reconnect = fixture.detail.subscribe(() => {});
      assert.equal(fixture.store.initialize.mock.callCount(), 1);
      assert.equal(fetchMock.mock.callCount(), 1);
      reconnect();
    },
  )), Promise.resolve());
});

test('PDP resolves changed metadata before subscriptions, initialization or any product request', async (context) => {
  const cases = [
    { count: 1, value: 'dummyjson' }, { count: 0, value: '' },
    { count: 1, value: '' }, { count: 1, value: 'other' },
    { count: 2, value: 'local, local' },
  ];
  await cases.reduce((previous, metadata, index) => previous.then(() => context.test(
    `changed metadata ${index + 1}`,
    async (nestedContext) => {
      const { store, reader, fetchMock } = await createStore(nestedContext, undefined, { count: 1, value: 'local' });
      const fixture = createDetailFixture(nestedContext, store, reader.default, '/product?productId=1&source=local');
      assert.equal(reader.reads, 1);
      assert.equal(store.getProductSourceSelection(), null);
      reader.setMetadata(metadata);
      const seen = [];
      const off = fixture.detail.subscribe((snapshot) => seen.push(snapshot));
      assert.equal(fixture.detail.getSnapshot().status, 'loading-error');
      assert.equal(fixture.detail.getSnapshot().error.code, 'INVALID_DATA');
      assert(seen.every((snapshot) => snapshot.product === null));
      assert.equal((await fixture.detail.retry()).status, 'loading-error');
      assert.equal(fixture.store.initialize.mock.callCount(), 0);
      assert.equal(fixture.store.subscribe.mock.callCount(), 0);
      assert.equal(fixture.pricing.subscribe.mock.callCount(), 0);
      assert.equal(fetchMock.mock.callCount(), 0);
      assert.equal(store.getState().status, 'idle');
      assert.equal(reader.reads, 2);
      off();
    },
  )), Promise.resolve());
});

test('an overlapping loaded API ID cannot bypass a mismatched PDP source lock', async (context) => {
  const { store, fetchMock } = await createStore(context, undefined, { count: 1, value: 'dummyjson' });
  await store.initialize();
  assert.equal(store.getState().products[0].id, '1');
  const fixture = createDetailFixture(context, store, () => ({ count: 1, value: 'local' }), '/product?productId=1&source=local');
  const off = fixture.detail.subscribe(() => {});
  assert.equal((await fixture.detail.retry()).status, 'loading-error');
  assert.equal(fixture.detail.getSnapshot().product, null);
  assert.equal(fixture.store.initialize.mock.callCount(), 0);
  assert.equal(fetchMock.mock.callCount(), 1);
  off();
});

test('starts with an immutable idle snapshot and the agreed defaults without fetching', async (context) => {
  const { store, fetchMock } = await createStore(context);
  assert.deepEqual(store.getState(), {
    products: [],
    status: 'idle',
    error: null,
    searchQuery: '',
    selectedCategories: [],
    selectedBrands: [],
    selectedAvailability: [],
    minPrice: null,
    maxPrice: null,
    sort: 'price-asc',
    comparisonIds: [],
    comparisonLimit: 3,
    cart: [],
    wishlistIds: [],
    savedForLater: [],
    catalogueRefresh: { status: 'idle', error: null },
    commerce: {
      mode: 'guest',
      status: 'idle',
      source: null,
      owner: null,
      backendRevision: null,
      stale: false,
      wishlistMetadata: Object.create(null),
      operation: null,
      failure: null,
      recoveryStatus: 'clear',
      blockReason: null,
    },
    commercePersistence: { readStatus: 'idle', writeStatus: 'idle' },
    selectedCurrency: 'USD',
    currencySource: 'fallback',
    payment: {
      upiQr: null,
      status: 'idle',
      method: null,
      submissionId: null,
      orderId: null,
      order: null,
      errorCode: null,
    },
    checkoutDetails: {
      contact: {}, deliveryAddress: {}, billingAddress: {}, billingSameAsDelivery: true,
    },
    checkoutDraft: { readStatus: 'idle', writeStatus: 'idle', expiresAt: null },
    checkout: {
      shippingMethodId: 'standard',
      appliedCoupon: null,
      coupon: {
        code: null, status: 'none', fingerprint: null, message: '',
      },
      persistence: { readStatus: 'idle', writeStatus: 'idle' },
    },
  });
  assert.ok(Object.isFrozen(store.getState()));
  assert.ok(Object.isFrozen(store.getState().products));
  assert.ok(Object.isFrozen(store.getState().selectedCategories));
  assert.ok(Object.isFrozen(store.getState().selectedBrands));
  assert.ok(Object.isFrozen(store.getState().selectedAvailability));
  assert.ok(Object.isFrozen(store.getState().comparisonIds));
  assert.equal(fetchMock.mock.callCount(), 0);
});

async function createCommerceStore(context, products = apiCatalogue, historicalWishlist = []) {
  const result = await createStore(context, async () => apiResponse(products), {
    count: 1, value: 'dummyjson',
  }, {}, { historicalWishlist });
  await result.store.initialize();
  return result;
}

test('Block 10 atomic saved moves, retained stock errors, price acknowledgment and refresh recovery', async (context) => {
  let price = 10;
  let stock = 5;
  let failed = false;
  const fixture = await createStore(context, async () => {
    if (failed) throw new Error('Offline');
    return {
      ok: true,
      json: async () => [{
        id: 'item', name: 'Item', price, stock, availability: true,
      }],
    };
  }, { count: 1, value: 'local' }, {}, { historicalWishlist: ['item'] });
  const { store } = fixture;
  await store.initialize();
  store.setWishlistSelected('item', true);
  store.addToCart('item', 2);
  store.addToCart('item', 1);
  assert.equal(store.getState().cart[0].quantity, 3);
  assert.equal(store.getState().cart[0].referenceUnitPriceMinor, 1000);
  price = 12;
  stock = 1;
  const request = store.refreshProducts();
  assert.equal(store.refreshProducts(), request);
  await request;
  assert.equal(store.getState().cart[0].quantity, 3);
  store.setCartQuantity('item', 2);
  assert.equal(store.getState().cart[0].referenceUnitPriceMinor, 1000);
  assert.throws(() => store.setCartQuantity('item', 3));
  store.acknowledgeCartPriceChange('item', 1200);
  assert.equal(store.getState().cart[0].referenceUnitPriceMinor, 1200);
  store.moveCartItemToSaved('item');
  assert.deepEqual(store.getState().cart, []);
  assert.deepEqual(store.getState().savedForLater, [{ productId: 'item' }]);
  assert.deepEqual(store.getState().wishlistIds, ['item']);
  store.restoreSavedItem('item');
  assert.equal(store.getState().cart[0].quantity, 1);
  assert.deepEqual(store.getState().savedForLater, []);
  failed = true;
  await assert.rejects(store.refreshProducts());
  assert.equal(store.getState().products[0].price, 12);
  assert.equal(store.getState().catalogueRefresh.status, 'error');
  failed = false;
  await store.refreshProducts();
  assert.equal(store.getState().catalogueRefresh.status, 'ready');
});

test('completed order subtracts only purchased quantities once and preserves wishlist', async (context) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const sessionValues = new Map();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      sessionStorage: {
        getItem: (key) => sessionValues.get(key) ?? null,
        setItem: (key, value) => sessionValues.set(key, value),
      },
    },
  });
  try {
    const { store, commerce } = await createStore(context, undefined, { count: 1, value: 'local' }, {}, {
      historicalWishlist: ['P003'],
    });
    await store.initialize();
    store.addToCart('P001', 4);
    store.addToCart('P002', 2);
    store.setWishlistSelected('P003', true);
    store.setWishlistSelected('P003', false);
    const completed = [{ productId: 'P001', quantity: 3 }];
    assert.equal(store.clearPurchasedCartOnce('order_123', completed), true);
    const result = store.getState();
    assert.deepEqual(result.cart.map(({ productId, quantity }) => ({ productId, quantity })), [
      { productId: 'P001', quantity: 1 }, { productId: 'P002', quantity: 2 },
    ]);
    assert.deepEqual(result.wishlistIds, []);
    assert.deepEqual(result.savedForLater, []);
    assert.equal(store.clearPurchasedCartOnce('order_123', completed), true);
    assert.equal(store.getState(), result);
    const saved = JSON.parse(commerce.values.get('product-discovery.commerce.v3.local'));
    assert.deepEqual(saved.cart.map(({ productId, quantity }) => ({ productId, quantity })), [
      { productId: 'P001', quantity: 1 }, { productId: 'P002', quantity: 2 },
    ]);
    assert.deepEqual(saved.wishlistIds, []);
    assert.deepEqual(saved.savedForLater, []);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else delete globalThis.window;
  }
});

test('workflow retains successful recovery through real cart-write and journal-finalization failures', async (context) => {
  const journal = new Map();
  let finalizationDenied = false;
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      sessionStorage: {
        getItem: (key) => journal.get(key) ?? null,
        setItem: (key, value) => {
          if (finalizationDenied && JSON.parse(value).orders.repair_order?.completed) throw new Error('Denied');
          journal.set(key, value);
        },
      },
    },
  });
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else delete globalThis.window;
  });
  const { store, commerce } = await createStore(context, undefined, { count: 1, value: 'local' });
  await store.initialize();
  store.addToCart('P001', 3);
  const markers = new Map();
  const markerKey = recoveryKey();
  const recovery = createPaymentRecoveryService({
    source: 'local',
    customerId,
    isCurrent: () => true,
    getStorage: () => ({
      getItem: (key) => markers.get(key) ?? null,
      setItem: (key, value) => markers.set(key, value),
      removeItem: (key) => markers.delete(key),
    }),
  });
  const id = '11111111-1111-4111-8111-111111111111';
  recovery.remember(id, [{ productId: 'P001', quantity: 1 }]);
  const order = { orderId: 'repair_order', source: 'local', lines: [{ productId: 'P001', quantity: 1 }] };
  const workflow = createPaymentWorkflow({
    source: 'local',
    recovery,
    discoverPaymentSubmission: () => assert.fail('Must recover by the original reference'),
    createSubmissionId: () => assert.fail('Must recover'),
    submitPayment: () => assert.fail('Completed order must not be paid again'),
    checkPaymentSubmission: async () => ({
      submissionId: id, status: 'successful', orderId: order.orderId, order,
    }),
    clearPurchasedCartOnce: store.clearPurchasedCartOnce,
  });
  const owner = { isCurrent: () => true, authorizeSubmission: () => assert.fail('Must recover') };
  commerce.setFailure('setItem');
  const failedWrite = await workflow.recoverOrSubmitPayment({ method: 'cod', outcome: 'success' }, owner);
  assert.equal(failedWrite.kind, 'successful');
  assert.equal(failedWrite.cart, 'pending');
  assert.equal(store.getState().cart[0].quantity, 3);
  assert.equal(JSON.parse(markers.get(markerKey)).submissionId, id);
  commerce.setFailure('');
  finalizationDenied = true;
  const failedJournal = await workflow.recoverOrSubmitPayment({ method: 'cod', outcome: 'success' }, owner);
  assert.equal(failedJournal.kind, 'successful');
  assert.equal(failedJournal.cart, 'pending');
  assert.equal(store.getState().cart[0].quantity, 2);
  assert.equal(JSON.parse(markers.get(markerKey)).submissionId, id);
  finalizationDenied = false;
  const completed = await workflow.recoverOrSubmitPayment({ method: 'cod', outcome: 'success' }, owner);
  assert.equal(completed.cart, 'reconciled');
  await workflow.reconcileCompletedOrder(order, () => true);
  assert.equal(markers.has(markerKey), false);
  store.addToCart('P001', 1);
  await workflow.reconcileCompletedOrder(order, () => true);
  assert.equal(store.getState().cart[0].quantity, 3);
});
test('coupon minimum revalidates quantities and variants and removes an ineligible application', async (context) => {
  const products = JSON.parse(await readFile(new URL('../data/products.json', import.meta.url), 'utf8'));
  const product = { ...products[0], stock: 4 };
  const rules = structuredClone(couponConfiguration);
  rules.coupons.find((coupon) => coupon.code === 'SAVE15').minimumSubtotalMinor = 8000000;
  const { store } = await createStore(context, async (url) => ({
    ok: true, json: async () => (url.href.endsWith('/data/coupons.json') ? rules : [product]),
  }), { count: 1, value: 'local' });
  await store.initialize();
  const variantId = product.variantGroups[0].options[1].id;
  store.addToCart(product.id, 1);
  await store.applyCoupon('SAVE15');
  assert.equal(store.getState().checkout.coupon.reason, 'minimum');
  assert.equal(store.getState().checkout.appliedCoupon, null);
  store.addToCart(product.id, 1, variantId);
  await store.revalidateCoupon();
  assert.equal(store.getState().checkout.appliedCoupon.definition.code, 'SAVE15');
  store.removeFromCart(product.id, variantId);
  await store.revalidateCoupon();
  assert.equal(store.getState().checkout.appliedCoupon, null);
  assert.equal(store.getState().checkout.coupon.reason, 'minimum');
  assert.match(store.getState().checkout.coupon.message, /no longer eligible.*Review/);
  store.setCartQuantity(product.id, 2);
  await store.revalidateCoupon();
  assert.equal(store.getState().checkout.appliedCoupon.definition.code, 'SAVE15');
});

test('coupon expiry without cart changes clears entitlement and preserves valid failed replacements', async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-14T00:00:00Z') });
  const rules = structuredClone(couponConfiguration);
  rules.coupons.find((coupon) => coupon.code === 'COUPON').expiresAt = new Date(Date.now() + 1000).toISOString();
  const { store, commerce } = await createStore(context, async (url) => ({
    ok: true, json: async () => (url.href.endsWith('/data/coupons.json') ? rules : catalogue),
  }), { count: 1, value: 'local' });
  await store.initialize();
  store.addToCart('P002', 1);
  await store.applyCoupon('COUPON');
  const { cart } = store.getState();
  const applied = store.getState().checkout.appliedCoupon;
  await store.applyCoupon('EXPIRED10');
  assert.equal(store.getState().checkout.appliedCoupon, applied);
  assert.equal(store.getState().checkout.coupon.reason, 'expired');
  context.mock.timers.tick(1000);
  const first = store.revalidateCoupon();
  assert.equal(store.revalidateCoupon(), first);
  assert.equal(store.getState().checkout.appliedCoupon, null);
  await first;
  assert.equal(store.getState().checkout.coupon.reason, 'expired');
  assert.equal(store.getState().cart, cart);
  const saved = JSON.parse(commerce.values.get('product-discovery.checkout-preferences.v1.local'));
  assert.equal(saved.couponCode, null);
});

test('stale coupon responses cannot restore discounts after cart removal', async (context) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { store } = await createStore(context, async (url) => ({
    ok: true,
    json: async () => {
      if (url.href.endsWith('/data/coupons.json')) { await gate; return couponConfiguration; }
      return catalogue;
    },
  }), { count: 1, value: 'local' });
  await store.initialize();
  store.addToCart('P002', 1);
  const pending = store.applyCoupon('FLAT10');
  store.removeFromCart('P002');
  await store.revalidateCoupon();
  release();
  await pending;
  assert.equal(store.getState().checkout.appliedCoupon, null);
  assert.equal(store.getState().checkout.coupon.status, 'invalid');
  assert.equal(store.getState().checkout.coupon.reason, 'empty');
});

test('variant cart mutations, persistence and completed removal are configuration-specific', async (context) => {
  const products = JSON.parse(await readFile(new URL('../data/products.json', import.meta.url), 'utf8'));
  const product = { ...products[0], stock: 4 };
  const variantId = product.variantGroups[0].options[1].id;
  const { store, commerce } = await createStore(context, async () => ({
    ok: true, json: async () => [product],
  }), { count: 1, value: 'local' }, {}, { historicalWishlist: [product.id] });
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const markers = new Map();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      sessionStorage: {
        getItem: (key) => markers.get(key) ?? null,
        setItem: (key, value) => markers.set(key, value),
      },
    },
  });
  try {
    await store.initialize();
    store.addToCart(product.id, 1, product.variantGroups[0].defaultVariantId);
    store.addToCart(product.id, 2, variantId);
    assert.equal(store.getState().cart.length, 2);
    assert.equal(store.getState().cart[0].variantId, undefined);
    assert.equal(store.getState().cart[1].referenceUnitPriceMinor, 8250000);
    assert.throws(() => store.addToCart(product.id, 2, variantId), /stock/);
    assert.throws(() => store.addToCart(product.id, 1, 'missing'), /variant/);
    store.setCartQuantity(product.id, 3, variantId);
    assert.throws(() => store.setCartQuantity(product.id, 2), /stock/);
    store.moveCartItemToSaved(product.id, variantId);
    assert.equal(store.getState().cart.length, 1);
    assert.deepEqual(store.getState().savedForLater, [{ productId: product.id, variantId }]);
    const reloaded = await createStore(context, async () => ({
      ok: true, json: async () => [product],
    }), { count: 1, value: 'local' }, {}, { saved: [...commerce.values] });
    const restored = await reloaded.store.initialize();
    assert.deepEqual(restored.cart, store.getState().cart);
    assert.deepEqual(restored.savedForLater, [{ productId: product.id, variantId }]);
    assert.equal(reloaded.commerce.calls.writes.length, 0);
    store.restoreSavedItem(product.id, variantId);
    store.addToCart(product.id, 1, variantId);
    store.setWishlistSelected(product.id, true);
    const lines = [{ productId: product.id, variantId, quantity: 1 }];
    assert.equal(store.clearPurchasedCartOnce('variant_order', lines), true);
    assert.deepEqual(store.getState().cart.map((entry) => entry.quantity), [1, 1]);
    assert.equal(store.clearPurchasedCartOnce('variant_order', lines), true);
    assert.deepEqual(store.getState().cart.map((entry) => entry.quantity), [1, 1]);
    store.removeFromCart(product.id, variantId);
    assert.equal(store.getState().cart.length, 1);
    assert.deepEqual(store.getState().wishlistIds, [product.id]);
    const saved = JSON.parse(commerce.values.get('product-discovery.commerce.v3.local'));
    assert.equal(saved.version, 3);
    assert.equal(saved.cart.length, 1);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else delete globalThis.window;
  }
});

async function skuStore(context, raw = pdpVariantFixture('item', 'https://store.test'), commerce = {}) {
  return createStore(context, async () => ({
    ok: true, json: async () => structuredClone([raw]),
  }), { count: 1, value: 'local' }, {}, { skuEnabled: true, ...commerce });
}

test('SKU commerce: explicit defaults, independent stock, aggregation and saved v3 restoration', async (context) => {
  const { store, commerce, cartSelectors } = await skuStore(context);
  await store.initialize();
  assert.throws(() => store.addToCart('item', 1), /explicit valid SKU/);
  assert.throws(() => store.addToCart('item', 1, 'red'), /explicit valid SKU/);
  store.addToCart('item', 1, 'red-small');
  store.addToCart('item', 1, 'red-small');
  store.addToCart('item', 2, 'blue-large');
  assert.deepEqual(
    store.getState().cart.map(({ variantId, quantity }) => [variantId, quantity]),
    [['red-small', 2], ['blue-large', 2]],
  );
  assert.throws(() => store.addToCart('item', 1, 'blue-large'), /stock/);
  assert.throws(() => store.addToCart('item', 1, 'black-small'), /stock|unavailable/);
  assert.throws(() => store.setCartQuantity('item', 4, 'red-small'), /stock/);
  const product = store.getState().products[0];
  assert.equal(cartSelectors.selectAddCapacity(store.getState(), product, 'red-small'), 1);
  store.moveCartItemToSaved('item', 'blue-large');
  const saved = JSON.parse(commerce.values.get('product-discovery.commerce.v3.local'));
  assert.equal(saved.version, 3);
  assert.equal(saved.cart[0].variantId, 'red-small');
  assert.deepEqual(saved.savedForLater, [{ productId: 'item', variantId: 'blue-large' }]);
  const reloaded = await skuStore(context, undefined, { saved: [...commerce.values] });
  await reloaded.store.initialize();
  assert.equal(reloaded.commerce.calls.writes.length, 0);
  reloaded.store.restoreSavedItem('item', 'blue-large');
  assert.deepEqual(
    reloaded.store.getState().cart.map(({ variantId, quantity }) => [variantId, quantity]),
    [['red-small', 2], ['blue-large', 1]],
  );
});

test('SKU commerce: shared inventory uses product totals and unknown stock remains unverified', async (context) => {
  const raw = pdpVariantFixture('item', 'https://store.test');
  raw.variants.inventory = 'shared';
  raw.stock = 4;
  raw.variants.skus.forEach((sku) => { delete sku.overrides.stock; });
  const { store, cartSelectors } = await skuStore(context, raw);
  await store.initialize();
  store.addToCart('item', 3, 'red-small');
  store.addToCart('item', 1, 'blue-large');
  assert.throws(() => store.addToCart('item', 1, 'blue-large'), /stock/);
  assert.throws(() => store.setCartQuantity('item', 2, 'blue-large'), /stock/);
  store.setCartQuantity('item', 2, 'red-small');
  store.setCartQuantity('item', 2, 'blue-large');
  assert.equal(cartSelectors.selectAddCapacity(store.getState(), store.getState().products[0], 'red-small'), 0);
  delete raw.stock;
  await store.refreshProducts();
  store.addToCart('item', 1, 'blue-large');
  const view = cartSelectors.selectCart(store.getState(), null);
  assert.equal(view.canCheckout, false);
  assert(view.lines.every((line) => line.issues.includes('Stock quantity could not be verified.')));
});

test('SKU commerce: removed, omitted and unknown identities remain visible without substitution', async (context) => {
  const raw = pdpVariantFixture('item', 'https://store.test');
  const { store, cartSelectors } = await skuStore(context, raw);
  await store.initialize();
  store.addToCart('item', 2, 'blue-large');
  raw.variants.skus = raw.variants.skus.filter((sku) => sku.id !== 'blue-large');
  await store.refreshProducts();
  const retained = store.getState().cart[0];
  assert.equal(retained.variantId, 'blue-large');
  assert.equal(retained.quantity, 2);
  const view = cartSelectors.selectCart(store.getState(), {
    status: 'ready',
    amounts: {},
    configurationAmounts: {
      [cartSelectors.cartPriceKey('item', 'blue-large')]: {
        currency: 'USD', fractionDigits: 2, minorUnits: 1500,
      },
    },
  });
  assert.equal(view.lines[0].product, undefined);
  assert.equal(view.lines[0].unitPrice, null);
  assert.equal(view.canCheckout, false);
  assert.throws(() => store.addToCart('item', 1, 'blue-large'), /valid SKU/);
  store.setCartQuantity('item', 1, 'blue-large');
  store.moveCartItemToSaved('item', 'blue-large');
  assert.throws(() => store.restoreSavedItem('item', 'blue-large'), /valid SKU/);
  assert.equal(store.getState().savedForLater[0].variantId, 'blue-large');
  const cart = [undefined, 'unknown', 'red-small'].map((variantId) => ({
    productId: 'item',
    ...(variantId ? { variantId } : {}),
    quantity: 1,
    referenceUnitPriceMinor: null,
  }));
  const saved = [['product-discovery.commerce.v3.local', JSON.stringify({
    version: 3, source: 'local', cart, wishlistIds: [], savedForLater: [],
  })]];
  const loaded = await skuStore(context, raw, { saved });
  const restored = await loaded.store.initialize();
  assert.deepEqual(restored.cart.map((entry) => entry.variantId), [undefined, 'unknown', 'red-small']);
});

test('SKU commerce: shared checkout totals, coupons and one display quote resolve every line', async (context) => {
  const { store, orderSelectors, cartSelectors } = await skuStore(context);
  await store.initialize();
  store.addToCart('item', 2, 'red-small');
  store.addToCart('item', 1, 'blue-large');
  const definition = validateCouponConfiguration(couponConfiguration).coupons
    .find((coupon) => coupon.code === 'FLAT10');
  const calculated = orderSelectors.calculateOrderTotals(store.getState(), definition, 'express');
  assert.equal(calculated.totals.subtotal.minorUnits, 3500);
  assert.equal(calculated.totals.discount.minorUnits, 1000);
  assert.equal(calculated.totals.tax.minorUnits, 450);
  assert.equal(calculated.totals.total.minorUnits, 3949);
  const quote = { base: 'USD', target: 'USD', rate: 1 };
  const pricing = {
    status: 'ready',
    quote,
    amounts: {},
    configurationAmounts: {
      [cartSelectors.cartPriceKey('item', 'red-small')]: { currency: 'USD', fractionDigits: 2, minorUnits: 1000 },
      [cartSelectors.cartPriceKey('item', 'blue-large')]: { currency: 'USD', fractionDigits: 2, minorUnits: 1500 },
    },
  };
  const result = orderSelectors.selectOrder(store.getState(), pricing, {
    shippingMethodId: 'express',
    appliedCoupon: { definition },
    coupon: { status: 'valid' },
    persistence: { readStatus: 'empty', writeStatus: 'idle' },
  }, { convertMoney: (money) => money });
  assert.equal(result.canProceed, true);
  assert.equal(result.display.total.minorUnits, 3949);
});

test('SKU commerce: production activation blocks direct additions, saved restoration and payment dispatch', async (context) => {
  const { store, cartSelectors } = await skuStore(context, undefined, { skuEnabled: false });
  await store.initialize();
  assert.equal(cartSelectors.canPurchaseProduct(store.getState().products[0]), false);
  assert.throws(() => store.addToCart('item', 1, 'red-small'), /not available yet/);
  let submissions = 0;
  await assert.rejects(store.submitPayment({
    source: 'local',
    items: [{ productId: 'item', variantId: 'red-small', quantity: 1 }],
    shippingMethodId: 'standard',
    couponCode: null,
    expectedMoney: { currency: 'USD', fractionDigits: 2, minorUnits: 1180 },
    payment: { method: 'cod', outcome: 'success' },
  }, '11111111-1111-4111-8111-111111111111', {
    service: { submitOrder: () => { submissions += 1; } },
  }), (error) => error.code === 'PAYMENT_DISABLED');
  assert.equal(submissions, 0);
  await assert.rejects(store.submitPayment({
    source: 'local',
    items: [{ productId: 'removed-item', variantId: 'blue-large', quantity: 1 }],
    shippingMethodId: 'standard',
    couponCode: null,
    expectedMoney: { currency: 'USD', fractionDigits: 2, minorUnits: 1770 },
    payment: { method: 'cod', outcome: 'success' },
  }, '22222222-2222-4222-8222-222222222222', {
    service: { submitOrder: () => { submissions += 1; } },
  }), (error) => error.code === 'PAYMENT_DISABLED');
  assert.equal(submissions, 0);
  const enabled = await skuStore(context);
  await enabled.store.initialize();
  enabled.store.addToCart('item', 2, 'red-small');
  enabled.store.addToCart('item', 1, 'blue-large');
  enabled.store.moveCartItemToSaved('item', 'blue-large');
  const reloaded = await skuStore(context, undefined, {
    skuEnabled: false, saved: [...enabled.commerce.values],
  });
  await reloaded.store.initialize();
  assert.throws(() => reloaded.store.restoreSavedItem('item', 'blue-large'), /not available yet/);
  assert.throws(() => reloaded.store.setCartQuantity('item', 3, 'red-small'), /not available yet/);
  reloaded.store.setCartQuantity('item', 1, 'red-small');
  const state = reloaded.store.getState();
  const pricing = {
    status: 'ready',
    quote: { base: 'USD', target: 'USD', rate: 1 },
    amounts: {},
    configurationAmounts: {
      [reloaded.cartSelectors.cartPriceKey('item', 'red-small')]: {
        currency: 'USD', fractionDigits: 2, minorUnits: 1000,
      },
    },
  };
  const view = reloaded.cartSelectors.selectCart(state, pricing);
  assert.equal(view.canCheckout, false);
  assert.deepEqual(view.lines[0].issues, ['Purchasing SKU configurations is not available yet.']);
  assert.equal(view.saved[0].canRestore, false);
  const order = reloaded.orderSelectors.selectOrder(state, pricing, state.checkout, {
    convertMoney: (money) => money,
  });
  assert.equal(order.calculationValid, true);
  assert.equal(order.canProceed, false);
  assert.equal(reloaded.store.getState().cart[0].variantId, 'red-small');
});

test('SKU commerce: pending recovery removes only purchased SKU quantities once', async (context) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const journal = new Map();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      sessionStorage: {
        getItem: (key) => journal.get(key) ?? null,
        setItem: (key, value) => journal.set(key, value),
      },
    },
  });
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else delete globalThis.window;
  });
  const { store } = await skuStore(context);
  await store.initialize();
  store.addToCart('item', 3, 'red-small');
  store.addToCart('item', 2, 'blue-large');
  const markers = new Map();
  const recovery = createPaymentRecoveryService({
    source: 'local',
    customerId,
    isCurrent: () => true,
    getStorage: () => ({
      getItem: (key) => markers.get(key) ?? null,
      setItem: (key, value) => markers.set(key, value),
      removeItem: (key) => markers.delete(key),
    }),
  });
  const id = '11111111-1111-4111-8111-111111111111';
  recovery.remember(id, [{ productId: 'item', variantId: 'blue-large', quantity: 1 }]);
  const order = Object.freeze({
    orderId: 'sku_order',
    source: 'local',
    lines: Object.freeze([{ productId: 'item', variantId: 'blue-large', quantity: 1 }]),
  });
  const before = JSON.stringify(order);
  const workflow = createPaymentWorkflow({
    source: 'local',
    recovery,
    discoverPaymentSubmission: () => assert.fail('Must recover by the original reference'),
    createSubmissionId: () => assert.fail('Must recover'),
    submitPayment: () => assert.fail('Never repay a recovered order'),
    checkPaymentSubmission: async () => ({
      submissionId: id, status: 'successful', orderId: order.orderId, order,
    }),
    clearPurchasedCartOnce: store.clearPurchasedCartOnce,
  });
  const result = await workflow.recoverOrSubmitPayment({ method: 'cod', outcome: 'success' }, {
    isCurrent: () => true, authorizeSubmission: () => assert.fail('Must recover'),
  });
  assert.equal(result.cart, 'reconciled');
  assert.deepEqual(store.getState().cart.map((line) => line.quantity), [3, 1]);
  assert.equal(store.clearPurchasedCartOnce(order.orderId, order.lines), true);
  assert.deepEqual(store.getState().cart.map((line) => line.quantity), [3, 1]);
  await workflow.reconcileCompletedOrder(order, () => true);
  assert.equal(markers.size, 0);
  assert.equal(JSON.stringify(order), before);
});

function savedCommerce(source, cart = [], wishlistIds = []) {
  return [[`product-discovery.commerce.v3.${source}`,
    JSON.stringify({
      version: 3,
      source,
      cart: cart.map((entry) => {
        const product = source === 'local' ? catalogue.find((value) => value.id === entry.productId)
          : apiCatalogue.find((value) => String(value.id) === entry.productId);
        return {
          referenceUnitPriceMinor: product?.price === undefined ? null : product.price * 100,
          ...entry,
        };
      }),
      wishlistIds,
      savedForLater: [],
    })]];
}

function assertCart(actual, expected) {
  const quantities = (entries) => entries.map(({ productId, quantity }) => ({
    productId, quantity,
  }));
  assert.deepEqual(quantities(actual), quantities(expected));
  actual.forEach(({ referenceUnitPriceMinor }) => {
    assert(referenceUnitPriceMinor === null || (Number.isSafeInteger(referenceUnitPriceMinor)
      && referenceUnitPriceMinor >= 0));
  });
}

async function createPersistedStore(
  context,
  source = 'local',
  options = {},
  products = source === 'local' ? catalogue : apiCatalogue,
) {
  return createStore(
    context,
    async () => (source === 'dummyjson' ? apiResponse(products) : {
      ok: true, json: async () => structuredClone(products),
    }),
    { count: 1, value: source },
    {},
    options,
  );
}

test('opt-in guest writers fail closed without ownership, including no-ops and cleanup', async (t) => {
  const f = await createPersistedStore(t);
  await f.store.initialize();
  f.store.addToCart('P001', 1);
  const before = f.store.getState();
  const raw = f.commerce.values.get('product-discovery.commerce.v3.local');
  const off = f.store.installCommerceWriter(() => false);
  [
    () => f.store.addToCart('P001', 1),
    () => f.store.removeFromCart('P001'),
    () => f.store.clearCart(),
    () => f.store.clearWishlist(),
    () => f.store.moveCartItemToSaved('P001'),
    () => f.store.restoreSavedItem('P001'),
    () => f.store.removeSavedItem('P001'),
    () => f.store.acknowledgeCartPriceChange('P001', 30000),
    () => f.store.retryCommercePersistence(),
  ].forEach((action) => assert.throws(action, { code: 'COMMERCE_COORDINATION_UNAVAILABLE' }));
  assert.equal(f.store.clearPurchasedCartOnce('synthetic-order', [{ productId: 'P001', quantity: 1 }]), false);
  assert.equal(f.store.writeGuestCommerce('local', JSON.parse(raw)).status, 'coordination-unavailable');
  assert.equal(f.commerce.values.get('product-discovery.commerce.v3.local'), raw);
  assert.equal(f.store.getState(), before);
  off();
  assert.throws(() => f.store.clearCart(), { code: 'COMMERCE_COORDINATION_UNAVAILABLE' });
});
test('guest hydration waits for ownership and reacquisition reads newer intent instead of overwriting', async (t) => {
  const saved = {
    version: 3,
    source: 'local',
    cart: [{ productId: 'P001', quantity: 1, referenceUnitPriceMinor: 30000 }],
    wishlistIds: [],
    savedForLater: [],
  };
  const f = await createPersistedStore(t, 'local', {
    saved: [['product-discovery.commerce.v3.local', JSON.stringify(saved)]],
  });
  let owned = false;
  f.store.installCommerceWriter(() => owned);
  await f.store.initialize();
  assert.equal(f.store.getState().cart.length, 0);
  assert.equal(f.commerce.values.get('product-discovery.commerce.v3.local'), JSON.stringify(saved));
  owned = true;
  f.store.resumeCommerce();
  assert.equal(f.store.getState().cart[0].quantity, 1);
  owned = false;
  const newer = { ...saved, cart: [{ ...saved.cart[0], quantity: 2 }], wishlistIds: ['P002'] };
  f.commerce.values.set('product-discovery.commerce.v3.local', JSON.stringify(newer));
  assert.throws(() => f.store.addToCart('P001', 1), { code: 'COMMERCE_COORDINATION_UNAVAILABLE' });
  owned = true;
  f.store.resumeCommerce();
  assert.equal(f.store.getState().cart[0].quantity, 2);
  assert.deepEqual(Array.from(f.store.getState().wishlistIds), ['P002']);
});
test('established default source preserves unsaved guest intent during authentication blocking', async (t) => {
  const f = await createStore(t);
  await f.store.initialize();
  assert.equal(f.store.getProductSourceSelection().explicit, false);
  f.store.installCommerceWriter(() => true);
  f.commerce.setFailure('setItem');
  f.store.addToCart('P001', 1);
  const before = f.commerce.values.get('product-discovery.commerce.v3.local');
  f.store.blockCommerce('authentication-unresolved');
  assert.equal(f.store.getState().cart.length, 0);
  f.auth.authState.setIdentity('anonymous', 'restored');
  f.commerce.setFailure('');
  f.store.activateGuestCommerce('local');
  assert.equal(f.store.getState().cart[0].quantity, 1);
  assert.equal(f.commerce.values.get('product-discovery.commerce.v3.local'), before);
});

function assertSavedCommerce(fixture, source = 'local') {
  const snapshot = fixture.store.getState();
  assert.deepEqual(JSON.parse(fixture.commerce.values.get(`product-discovery.commerce.v3.${source}`)), {
    version: 3,
    source,
    cart: snapshot.cart,
    wishlistIds: snapshot.wishlistIds,
    savedForLater: snapshot.savedForLater,
  });
}

test('commerce hydration reads empty storage once without import-time access or writes', async (context) => {
  const fixture = await createPersistedStore(context);
  assert.equal(fixture.commerce.calls.access, 0);
  const seen = [];
  fixture.store.subscribe((snapshot) => seen.push(snapshot));
  const first = fixture.store.initialize();
  assert.equal(fixture.store.initialize(), first);
  const ready = await first;
  assert.deepEqual(ready.cart, []);
  assert.deepEqual(ready.wishlistIds, []);
  assert.deepEqual(ready.commercePersistence, { readStatus: 'empty', writeStatus: 'idle' });
  assert.deepEqual(seen.map((snapshot) => snapshot.status), ['idle', 'loading', 'ready']);
  assert.deepEqual(fixture.commerce.calls.reads, [
    'product-discovery.commerce.v3.local',
    'product-discovery.commerce.v2.local',
    'product-discovery.commerce.v1.local',
  ]);
  assert.equal(await fixture.store.initialize(), ready);
  assert.equal(fixture.commerce.calls.reads.length, 3);
  assert.equal(fixture.commerce.calls.writes.length, 0);
});

test('commerce hydration restores valid local cart and wishlist together', async (context) => {
  const cart = [{ productId: 'P001', quantity: 2 }];
  const { store } = await createStore(context, undefined, undefined, {}, {
    saved: savedCommerce('local', cart, ['P002']),
  });
  const ready = await store.initialize();
  assertCart(ready.cart, cart);
  assert.deepEqual(ready.wishlistIds, ['P002']);
  assert.deepEqual(ready.commercePersistence, { readStatus: 'success', writeStatus: 'idle' });
});

test('commerce hydration honors an early cart clear without clearing saved wishlist', async (context) => {
  const fixture = await createStore(context, undefined, undefined, {}, {
    saved: savedCommerce('local', [{ productId: 'P001', quantity: 2 }], ['P002']),
  });
  const { store } = fixture;
  const idle = store.getState();
  assert.equal(store.clearCart(), idle);
  const ready = await store.initialize();
  assert.deepEqual(ready.cart, []);
  assert.deepEqual(ready.wishlistIds, ['P002']);
  assert.equal(fixture.commerce.calls.writes.length, 1);
  assertSavedCommerce(fixture);
});

['local', 'dummyjson'].forEach((source) => {
  [1, 2].forEach((version) => {
    test(`commerce v${version} ${source} recovery migrates once to v3 without changing legacy or other-source data`, async (context) => {
      const other = source === 'local' ? 'dummyjson' : 'local';
      const productId = source === 'local' ? 'P001' : '3';
      const wishlistId = source === 'local' ? 'P002' : '2';
      const savedId = source === 'local' ? 'P003' : '4';
      const legacy = {
        version,
        source,
        cart: [{
          productId,
          quantity: 2,
          ...(version === 2 ? { referenceUnitPriceMinor: 12345 } : {}),
        }],
        wishlistIds: [wishlistId],
        ...(version === 2 ? { savedForLaterIds: [savedId] } : {}),
      };
      const key = `product-discovery.commerce.v${version}.${source}`;
      const otherKey = `product-discovery.commerce.v${version}.${other}`;
      const raw = JSON.stringify(legacy);
      const otherRaw = JSON.stringify({ ...legacy, source: other });
      const fixture = await createPersistedStore(context, source, {
        saved: [[key, raw], [otherKey, otherRaw]],
      });
      const seen = [];
      fixture.store.subscribe((snapshot) => seen.push(snapshot));
      const ready = await fixture.store.initialize();
      const product = ready.products.find((entry) => entry.id === productId);
      assert.deepEqual(ready.cart, [{
        productId,
        quantity: 2,
        referenceUnitPriceMinor: version === 1 ? product.price * 100 : 12345,
      }]);
      assert.deepEqual(ready.wishlistIds, [wishlistId]);
      assert.deepEqual(ready.savedForLater, version === 2 ? [{ productId: savedId }] : []);
      assert.deepEqual(ready.commercePersistence, { readStatus: 'success', writeStatus: 'success' });
      assert.deepEqual(seen.map((snapshot) => snapshot.status), ['idle', 'loading', 'ready']);
      assert.equal(seen.at(-1), ready);
      const reads = [
        `product-discovery.commerce.v3.${source}`,
        `product-discovery.commerce.v2.${source}`,
      ];
      if (version === 1) reads.push(`product-discovery.commerce.v1.${source}`);
      assert.deepEqual(fixture.commerce.calls.reads, reads);
      assert.equal(fixture.commerce.calls.writes.length, 1);
      assert.equal(fixture.commerce.calls.writes[0][0], `product-discovery.commerce.v3.${source}`);
      assertSavedCommerce(fixture, source);
      assert.equal(fixture.commerce.values.get(key), raw);
      assert.equal(fixture.commerce.values.get(otherKey), otherRaw);
      assert.equal(fixture.commerce.values.has(`product-discovery.commerce.v3.${other}`), false);
      assert.equal(await fixture.store.initialize(), ready);
      assert.equal(fixture.commerce.calls.writes.length, 1);
      assert.deepEqual(fixture.commerce.calls.reads, reads);
      const reloaded = await createPersistedStore(context, source, {
        saved: [...fixture.commerce.values],
      });
      const restored = await reloaded.store.initialize();
      assert.deepEqual(restored.cart, ready.cart);
      assert.deepEqual(restored.wishlistIds, ready.wishlistIds);
      assert.deepEqual(restored.savedForLater, ready.savedForLater);
      assert.deepEqual(reloaded.commerce.calls.reads, [`product-discovery.commerce.v3.${source}`]);
      assert.equal(reloaded.commerce.calls.writes.length, 0);
    });
  });

  test(`commerce persisted ${source} changes survive a fresh State lifecycle`, async (context) => {
    const id = source === 'local' ? 'P001' : '3';
    const first = await createPersistedStore(context, source, {
      saved: savedCommerce(source, [], [id]),
    });
    await first.store.initialize();
    first.store.addToCart(id, 1);
    first.store.setWishlistSelected(id, true);
    const previous = first.store.getState();
    const reloaded = await createPersistedStore(context, source, {
      saved: [...first.commerce.values],
    });
    const ready = await reloaded.store.initialize();
    assert.notEqual(ready, previous);
    assert.notEqual(ready.cart, previous.cart);
    assert.deepEqual(ready.cart, previous.cart);
    assert.deepEqual(ready.wishlistIds, previous.wishlistIds);
    assert.equal(reloaded.commerce.calls.reads.length, 1);
    assert.equal(reloaded.commerce.calls.writes.length, 0);
  });

  test(`commerce hydration and writes isolate ${source} with overlapping opaque IDs`, async (context) => {
    const other = source === 'local' ? 'dummyjson' : 'local';
    const local = savedCommerce('local', [{ productId: '1', quantity: 2 }], ['1']);
    const api = savedCommerce('dummyjson', [{ productId: '1', quantity: 3 }], ['1']);
    const products = source === 'local' ? [{ id: '1', name: 'Local' }]
      : [{ id: 1, title: 'API', stock: 5 }];
    const saved = [...local, ...api];
    const fixture = await createPersistedStore(context, source, { saved }, products);
    const untouched = fixture.commerce.values.get(`product-discovery.commerce.v3.${other}`);
    const ready = await fixture.store.initialize();
    assertCart(ready.cart, [{ productId: '1', quantity: source === 'local' ? 2 : 3 }]);
    assert.deepEqual(ready.wishlistIds, ['1']);
    assert.equal(fixture.commerce.calls.writes.length, 0);
    fixture.reader.setMetadata({ count: 1, value: other });
    fixture.store.addToCart('1', 1);
    assertSavedCommerce(fixture, source);
    assert.equal(fixture.commerce.values.get(`product-discovery.commerce.v3.${other}`), untouched);
    assert.deepEqual(fixture.commerce.calls.reads, [`product-discovery.commerce.v3.${source}`]);
    assert.equal(fixture.commerce.calls.writes[0][0], `product-discovery.commerce.v3.${source}`);
    assert.equal(await fixture.store.initialize(), fixture.store.getState());
    assert.equal(fixture.reader.reads, 1);
    assert.equal(fixture.fetchMock.mock.callCount(), 1);
  });

  test(`commerce hydration never falls back from missing ${source} storage`, async (context) => {
    const other = source === 'local' ? 'dummyjson' : 'local';
    const fixture = await createPersistedStore(context, source, {
      saved: savedCommerce(other, [{ productId: '1', quantity: 1 }], ['1']),
    });
    const ready = await fixture.store.initialize();
    assert.deepEqual(ready.cart, []);
    assert.deepEqual(ready.wishlistIds, []);
    assert.equal(ready.commercePersistence.readStatus, 'empty');
    assert.deepEqual(fixture.commerce.calls.reads, [
      `product-discovery.commerce.v3.${source}`,
      `product-discovery.commerce.v2.${source}`,
      `product-discovery.commerce.v1.${source}`,
    ]);
    assert.equal(fixture.commerce.calls.writes.length, 0);
  });
});

test('commerce failed v2 migration preserves recovered collections and retries the v3 write', async (context) => {
  const key = 'product-discovery.commerce.v2.local';
  const legacy = JSON.stringify({
    version: 2,
    source: 'local',
    cart: [{ productId: 'P001', quantity: 2, referenceUnitPriceMinor: 12345 }],
    wishlistIds: ['P002'],
    savedForLaterIds: ['P003'],
  });
  const fixture = await createPersistedStore(context, 'local', {
    saved: [[key, legacy]], failure: 'setItem',
  });
  const ready = await fixture.store.initialize();
  assert.deepEqual(ready.cart, [{
    productId: 'P001', quantity: 2, referenceUnitPriceMinor: 12345,
  }]);
  assert.deepEqual(ready.wishlistIds, ['P002']);
  assert.deepEqual(ready.savedForLater, [{ productId: 'P003' }]);
  assert.deepEqual(ready.commercePersistence, { readStatus: 'success', writeStatus: 'storage-error' });
  assert.equal(fixture.commerce.calls.writes.length, 1);
  assert.equal(fixture.commerce.values.get(key), legacy);
  assert.equal(fixture.commerce.values.has('product-discovery.commerce.v3.local'), false);
  fixture.commerce.setFailure('');
  const recovered = fixture.store.retryCommercePersistence();
  assert.equal(recovered.cart, ready.cart);
  assert.equal(recovered.wishlistIds, ready.wishlistIds);
  assert.equal(recovered.savedForLater, ready.savedForLater);
  assert.deepEqual(recovered.commercePersistence, { readStatus: 'success', writeStatus: 'success' });
  assert.equal(fixture.commerce.calls.writes.length, 2);
  assertSavedCommerce(fixture);
  assert.equal(fixture.commerce.values.get(key), legacy);
});

test('commerce hydration retains orphaned IDs and preserves exact casing and special IDs', async (context) => {
  const products = ['1', '001', 'Case', '__proto__', 'a&b'].map((id) => ({ id, name: id }));
  const cart = products.map(({ id }) => ({ productId: id, quantity: 2 }));
  const ids = products.map(({ id }) => id);
  const fixture = await createPersistedStore(context, 'local', {
    saved: savedCommerce('local', [...cart, { productId: 'case', quantity: 1 }], [...ids, 'unknown']),
  }, products);
  const ready = await fixture.store.initialize();
  assertCart(ready.cart, [...cart, { productId: 'case', quantity: 1 }]);
  assert.deepEqual(ready.wishlistIds, ids);
  assert.equal(fixture.commerce.calls.writes.length, 0);
});

const invalidCommercePayloads = [
  '{',
  ...[0, -1, 1.5, '2', null, Number.MAX_SAFE_INTEGER + 1].map((quantity) => JSON.stringify({
    version: 1,
    source: 'local',
    cart: [{ productId: 'P001', quantity: 1 }, { productId: 'P002', quantity }],
    wishlistIds: ['P003'],
  })),
  ...[{ version: 2 }, { source: 'dummyjson' }, { price: 99 },
    { wishlistIds: ['P003', 'P003'] }, { wishlistIds: [' P003'] },
    { cart: [{ productId: 'P001', quantity: 1 }, { productId: 'P001', quantity: 2 }] }]
    .map((change) => JSON.stringify({
      version: 1, source: 'local', cart: [{ productId: 'P001', quantity: 1 }], wishlistIds: ['P003'], ...change,
    })),
];

invalidCommercePayloads.forEach((raw, index) => {
  test(`commerce hydration rejects structural corruption ${index + 1} without partial restore or repair`, async (context) => {
    const key = 'product-discovery.commerce.v1.local';
    const fixture = await createPersistedStore(context, 'local', { saved: [[key, raw]] });
    const ready = await fixture.store.initialize();
    assert.equal(ready.status, 'ready');
    assert.equal(ready.error, null);
    assert.deepEqual(ready.cart, []);
    assert.deepEqual(ready.wishlistIds, []);
    assert.deepEqual(ready.commercePersistence, { readStatus: 'invalid-data', writeStatus: 'idle' });
    assert.equal(fixture.commerce.values.get(key), raw);
    assert.equal(fixture.commerce.calls.writes.length, 0);
  });
});

test('commerce hydration retains zero-stock and excessive lines without clamping and keeps unavailable wishlist', async (context) => {
  const fixture = await createPersistedStore(context, 'dummyjson', {
    saved: savedCommerce('dummyjson', [
      { productId: '1', quantity: 1 }, { productId: '2', quantity: 1 },
      { productId: '3', quantity: 3 }, { productId: '4', quantity: 3 },
    ], ['1', '2', 'unknown']),
  });
  const ready = await fixture.store.initialize();
  assertCart(ready.cart, [
    { productId: '1', quantity: 1 }, { productId: '2', quantity: 1 },
    { productId: '3', quantity: 3 }, { productId: '4', quantity: 3 },
  ]);
  assert.deepEqual(ready.wishlistIds, ['1', '2']);
  assert.equal(ready.commercePersistence.readStatus, 'success');
  assert.equal(fixture.commerce.calls.writes.length, 0);
});

test('commerce hydration retains unavailable Local products and unknown-stock quantities', async (context) => {
  const fixture = await createPersistedStore(context, 'local', {
    saved: savedCommerce('local', [
      { productId: 'P001', quantity: 1 },
      { productId: 'P002', quantity: Number.MAX_SAFE_INTEGER },
    ], ['P001']),
  }, [{ ...catalogue[0], availability: false }, catalogue[1]]);
  const ready = await fixture.store.initialize();
  assertCart(ready.cart, [{ productId: 'P001', quantity: 1 }, { productId: 'P002', quantity: Number.MAX_SAFE_INTEGER }]);
  assert.deepEqual(ready.wishlistIds, ['P001']);
  assert.throws(() => fixture.store.addToCart('P002', 1), /Aggregate cart quantity is unsafe/);
  assert.equal(fixture.commerce.calls.writes.length, 0);
});

['access', 'absent', 'getItem'].forEach((failure) => {
  test(`commerce hydration and commands remain usable with ${failure} storage failure`, async (context) => {
    const fixture = await createPersistedStore(context, 'local', { failure });
    const ready = await fixture.store.initialize();
    const readStatus = failure === 'getItem' ? 'storage-error' : 'storage-unavailable';
    assert.equal(ready.status, 'ready');
    assert.equal(ready.error, null);
    assert.deepEqual(ready.commercePersistence, { readStatus, writeStatus: 'idle' });
    const added = fixture.store.addToCart('P001', 1);
    assert.equal(added, fixture.store.getState());
    assertCart(added.cart, [{ productId: 'P001', quantity: 1 }]);
    assert.equal(added.commercePersistence.writeStatus, 'invalid-data');
    assert.throws(() => fixture.store.setWishlistSelected('P002', true), {
      code: 'COMMERCE_WISHLIST_LOGIN_REQUIRED',
    });
    assert.deepEqual(fixture.store.getState().wishlistIds, []);
    fixture.commerce.setFailure('');
    assert.throws(() => fixture.store.retryCommercePersistence(), /Confirm replacement/);
    fixture.store.retryCommercePersistence(true);
    fixture.store.setCartQuantity('P001', 2);
    assertSavedCommerce(fixture);
    assert.deepEqual(fixture.store.getState().commercePersistence, { readStatus, writeStatus: 'success' });
    assert.equal(fixture.store.getState().error, null);
  });
});

test('commerce failed writes retain memory and stored data and recover on the next changed command', async (context) => {
  const saved = savedCommerce('local', [{ productId: 'P001', quantity: 1 }], ['P002']);
  const fixture = await createPersistedStore(context, 'local', { saved, failure: 'setItem' });
  const before = await fixture.store.initialize();
  const added = fixture.store.addToCart('P001', 1);
  assert.equal(added, fixture.store.getState());
  assertCart(added.cart, [{ productId: 'P001', quantity: 2 }]);
  assertCart(before.cart, [{ productId: 'P001', quantity: 1 }]);
  assert.deepEqual(added.commercePersistence, { readStatus: 'success', writeStatus: 'storage-error' });
  fixture.store.setWishlistSelected('P002', true);
  assert.equal(fixture.commerce.values.get(saved[0][0]), saved[0][1]);
  assert.equal(fixture.store.getState().error, null);
  fixture.commerce.setFailure('');
  fixture.store.setCartQuantity('P001', 3);
  assertSavedCommerce(fixture);
  assert.deepEqual(fixture.store.getState().wishlistIds, ['P002']);
  assert.equal(fixture.store.getState().commercePersistence.writeStatus, 'success');
});

['cart', 'wishlist'].forEach((collection) => {
  ['loading', 'read'].forEach((timing) => {
    test(`commerce early ${collection} clear during ${timing} overrides only that restored collection`, async (context) => {
      const fixture = await createPersistedStore(context, 'local', {
        saved: savedCommerce('local', [{ productId: 'P001', quantity: 2 }], ['P002']),
      });
      const clear = () => {
        const before = fixture.store.getState();
        assert.equal(collection === 'cart' ? fixture.store.clearCart() : fixture.store.clearWishlist(), before);
      };
      if (timing === 'read') fixture.commerce.setOnRead(clear);
      const request = fixture.store.initialize();
      assert.equal(fixture.store.getState().status, 'loading');
      assert.equal(fixture.commerce.calls.writes.length, 0);
      if (timing === 'loading') clear();
      const ready = await request;
      assertCart(ready.cart, collection === 'cart' ? [] : [{ productId: 'P001', quantity: 2 }]);
      assert.deepEqual(ready.wishlistIds, collection === 'wishlist' ? [] : ['P002']);
      assert.equal(fixture.commerce.calls.writes.length, 1);
      assertSavedCommerce(fixture);
    });
  });
});

test('commerce early clear intent does not discard later selections on resume', async (context) => {
  const fixture = await createPersistedStore(context, 'local', {
    saved: savedCommerce('local', [{ productId: 'P001', quantity: 1 }], ['P002']),
  });
  const { store } = fixture;
  store.clearCart();
  store.clearWishlist();
  await store.initialize();
  store.addToCart('P001', 2);
  assert.throws(() => store.setWishlistSelected('P002', true), {
    code: 'COMMERCE_WISHLIST_LOGIN_REQUIRED',
  });
  store.resumeCommerce();
  assertCart(store.getState().cart, [{ productId: 'P001', quantity: 2 }]);
  assert.deepEqual(store.getState().wishlistIds, []);
});

test('commerce idle wishlist clear and empty clears do not restore or write unnecessarily', async (context) => {
  const fixture = await createPersistedStore(context, 'local', { saved: savedCommerce('local', [], ['P002']) });
  const idle = fixture.store.getState();
  assert.equal(fixture.store.clearWishlist(), idle);
  assert.deepEqual((await fixture.store.initialize()).wishlistIds, []);
  assertSavedCommerce(fixture);
  const empty = await createPersistedStore(context);
  const initial = empty.store.getState();
  assert.equal(empty.store.clearCart(), initial);
  assert.equal(empty.store.clearWishlist(), initial);
  await empty.store.initialize();
  assert.equal(empty.commerce.calls.writes.length, 0);
});

test('commerce stored empty payload remains success and both early clears publish only once despite write failure', async (context) => {
  const empty = await createPersistedStore(context, 'local', { saved: savedCommerce('local') });
  assert.equal((await empty.store.initialize()).commercePersistence.readStatus, 'success');
  assert.equal(empty.commerce.calls.writes.length, 0);
  const saved = savedCommerce('local', [{ productId: 'P001', quantity: 1 }], ['P002']);
  const fixture = await createPersistedStore(context, 'local', { saved, failure: 'setItem' });
  const seen = [];
  fixture.store.subscribe((snapshot) => seen.push(snapshot));
  fixture.store.initialize();
  fixture.store.clearCart();
  fixture.store.clearWishlist();
  const ready = await fixture.store.initialize();
  assert.deepEqual(seen.map((snapshot) => snapshot.status), ['idle', 'loading', 'ready']);
  assert.deepEqual(ready.cart, []);
  assert.deepEqual(ready.wishlistIds, []);
  assert.deepEqual(ready.commercePersistence, { readStatus: 'success', writeStatus: 'storage-error' });
  assert.equal(ready.error, null);
  assert.equal(fixture.commerce.values.get(saved[0][0]), saved[0][1]);
  assert.equal(fixture.commerce.calls.writes.length, 1);
  assert.equal(await fixture.store.initialize(), ready);
  assert.equal(fixture.commerce.calls.writes.length, 1);
});

test('commerce product commands before hydration reject without writes and preserve initialization sharing', async (context) => {
  const fixture = await createPersistedStore(context, 'local', {
    saved: savedCommerce('local', [{ productId: 'P001', quantity: 2 }], ['P002']),
  });
  const commands = [
    () => fixture.store.addToCart('P001', 1), () => fixture.store.setCartQuantity('P001', 1),
    () => fixture.store.removeFromCart('P001'), () => fixture.store.setWishlistSelected('P002', false),
  ];
  commands.forEach((command) => assert.throws(command, /Initialize the catalogue/));
  const request = fixture.store.initialize();
  assert.equal(fixture.store.initialize(), request);
  commands.forEach((command) => assert.throws(command, /Initialize the catalogue/));
  assert.equal(fixture.commerce.calls.reads.length, 0);
  assert.equal(fixture.commerce.calls.writes.length, 0);
  await request;
  fixture.store.addToCart('P001', 1);
  const latest = fixture.store.getState();
  assert.equal(await fixture.store.initialize(), latest);
  assert.equal(fixture.commerce.calls.reads.length, 1);
  assertCart(latest.cart, [{ productId: 'P001', quantity: 3 }]);
  assertSavedCommerce(fixture);
});

test('commerce early clears survive failed catalogue initialization and same-source retry', async (context) => {
  let failed = true;
  const fixture = await createStore(context, async () => {
    if (failed) throw Error('Offline');
    return apiResponse();
  }, { count: 1, value: 'dummyjson' }, {}, {
    saved: savedCommerce('dummyjson', [{ productId: '3', quantity: 2 }], ['1']),
  });
  fixture.store.clearCart();
  await assert.rejects(fixture.store.initialize());
  assert.equal(fixture.commerce.calls.reads.length, 0);
  assert.equal(fixture.commerce.calls.writes.length, 0);
  assert.equal(fixture.store.getState().commercePersistence.readStatus, 'idle');
  failed = false;
  const ready = await fixture.store.initialize();
  assert.deepEqual(ready.cart, []);
  assert.deepEqual(ready.wishlistIds, ['1']);
  assert.equal(fixture.commerce.calls.reads.length, 1);
  assertSavedCommerce(fixture, 'dummyjson');
});

test('commerce successful changed commands each persist only current IDs and quantities', async (context) => {
  const fixture = await createPersistedStore(context, 'local', {
    saved: savedCommerce('local', [], ['P002', 'P003', 'P004']),
  });
  await fixture.store.initialize();
  const actions = [
    () => fixture.store.addToCart('P001', 1), () => fixture.store.addToCart('P001', 1),
    () => fixture.store.setCartQuantity('P001', 3), () => fixture.store.setWishlistSelected('P002', false),
    () => fixture.store.removeFromCart('P001'), () => fixture.store.addToCart('P003', 1),
    () => fixture.store.clearCart(), () => fixture.store.setWishlistSelected('P003', false),
    () => fixture.store.clearWishlist(),
  ];
  actions.forEach((action, index) => {
    assert.equal(action(), fixture.store.getState());
    assert.equal(fixture.commerce.calls.writes.length, index + 1);
    assertSavedCommerce(fixture);
  });
  const writes = fixture.commerce.calls.writes.length;
  fixture.store.applyFilters({ searchQuery: 'First' });
  fixture.store.setSort('name-desc');
  fixture.store.setCurrency('EUR');
  fixture.store.setComparisonSelected('P001', true);
  assert.equal(fixture.commerce.calls.writes.length, writes);
});

test('commerce no-op and invalid commands never write or notify', async (context) => {
  const fixture = await createPersistedStore(context, 'local', {
    saved: savedCommerce('local', [], ['P002']),
  });
  await fixture.store.initialize();
  fixture.store.addToCart('P001', 2);
  fixture.store.setWishlistSelected('P002', true);
  const listener = context.mock.fn();
  fixture.store.subscribe(listener);
  const before = fixture.store.getState();
  const writes = fixture.commerce.calls.writes.length;
  [() => fixture.store.setCartQuantity('P001', 2), () => fixture.store.removeFromCart('P003'),
    () => fixture.store.setWishlistSelected('P002', true),
    () => fixture.store.setWishlistSelected('P003', false)].forEach((action) => assert.equal(action(), before));
  [() => fixture.store.addToCart('unknown', 1), () => fixture.store.addToCart('P001', 0),
    () => fixture.store.setCartQuantity('P001', 1.5), () => fixture.store.setCartQuantity('P003', 1),
    () => fixture.store.removeFromCart('unknown'),
    () => fixture.store.setWishlistSelected('P003', 'true')].forEach((action) => assert.throws(action));
  assert.equal(fixture.store.getState(), before);
  assert.equal(fixture.commerce.calls.writes.length, writes);
  assert.equal(listener.mock.callCount(), 1);
  fixture.store.clearCart();
  fixture.store.clearWishlist();
  const empty = fixture.store.getState();
  const clearedWrites = fixture.commerce.calls.writes.length;
  assert.equal(fixture.store.clearCart(), empty);
  assert.equal(fixture.store.clearWishlist(), empty);
  assert.equal(fixture.commerce.calls.writes.length, clearedWrites);
});

test('commerce hydration sends multiple subscribers one coherent immutable ready snapshot', async (context) => {
  const fixture = await createPersistedStore(context, 'local', {
    saved: savedCommerce('local', [{ productId: 'P001', quantity: 2 }], ['P002']),
  });
  const seen = [[], [], []];
  seen.forEach((snapshots) => fixture.store.subscribe((snapshot) => snapshots.push(snapshot)));
  const ready = await fixture.store.initialize();
  seen.forEach((snapshots) => {
    assert.deepEqual(snapshots.map((snapshot) => snapshot.status), ['idle', 'loading', 'ready']);
    assert.equal(snapshots[2], ready);
    assert.deepEqual(snapshots[1].cart, []);
    assert.deepEqual(snapshots[1].wishlistIds, []);
  });
  assert(Object.isFrozen(ready));
  assert(Object.isFrozen(ready.cart));
  assert(Object.isFrozen(ready.cart[0]));
  assert(Object.isFrozen(ready.wishlistIds));
  assert(Object.isFrozen(ready.commercePersistence));
  assert.throws(() => { ready.cart[0].quantity = 3; }, TypeError);
  assert.throws(() => { ready.commercePersistence.readStatus = 'empty'; }, TypeError);
});

test('commerce hydration preserves reentrant ready commands and never saves a stale outer snapshot', async (context) => {
  const fixture = await createPersistedStore(context, 'local', {
    saved: savedCommerce('local', [{ productId: 'P001', quantity: 2 }], ['P002', 'P003']),
  });
  fixture.store.subscribe((snapshot) => {
    if (snapshot.status === 'ready' && snapshot.cart[0]?.quantity === 2) {
      fixture.store.setCartQuantity('P001', 3);
      fixture.store.setWishlistSelected('P003', false);
    }
  });
  const seen = [];
  fixture.store.subscribe((snapshot) => seen.push(snapshot));
  const ready = await fixture.store.initialize();
  assert.equal(ready, fixture.store.getState());
  assertCart(ready.cart, [{ productId: 'P001', quantity: 3 }]);
  assert.deepEqual(ready.wishlistIds, ['P002']);
  assert.equal(seen.at(-1), ready);
  assert.equal(seen.filter((snapshot) => snapshot.status === 'ready').length, 1);
  assert.equal(fixture.commerce.calls.writes.length, 2);
  assertSavedCommerce(fixture);
});

test('commerce adds, merges, updates and explicitly removes cart entries', async (context) => {
  const { store } = await createCommerceStore(context);
  const initial = store.getState();
  const added = store.addToCart('3', 1);
  assert.equal(added, store.getState());
  assertCart(added.cart, [{ productId: '3', quantity: 1 }]);
  assertCart(store.addToCart('3', 1).cart, [{ productId: '3', quantity: 2 }]);
  assertCart(store.setCartQuantity('3', 1).cart, [{ productId: '3', quantity: 1 }]);
  store.addToCart('2', 1);
  assertCart(store.removeFromCart('3').cart, [{ productId: '2', quantity: 1 }]);
  assert.deepEqual(store.clearCart().cart, []);
  assert.deepEqual(initial.cart, []);
  assertCart(added.cart, [{ productId: '3', quantity: 1 }]);
});

test('historical guest wishlist is stable, denies additions, deselects and clears independently', async (context) => {
  const { store } = await createCommerceStore(context, apiCatalogue, ['1', '3']);
  store.addToCart('2', 1);
  const selected = store.setWishlistSelected('1', true);
  assert.deepEqual(selected.wishlistIds, ['1', '3']);
  assert.equal(store.setWishlistSelected('1', true), selected);
  assert.throws(() => store.setWishlistSelected('2', true), {
    code: 'COMMERCE_WISHLIST_LOGIN_REQUIRED',
  });
  assert.deepEqual(store.setWishlistSelected('1', false).wishlistIds, ['3']);
  const cleared = store.clearWishlist();
  assert.deepEqual(cleared.wishlistIds, []);
  assert.equal(cleared.cart, selected.cart);
  assert.deepEqual(selected.wishlistIds, ['1', '3']);
});

test('commerce missing cart updates reject and absent removals are no-ops', async (context) => {
  const { store } = await createCommerceStore(context);
  const initial = store.getState();
  assert.throws(() => store.setCartQuantity('2', 1), /not in the cart/);
  assert.equal(store.removeFromCart('2'), initial);
  assert.equal(store.getState(), initial);
});

test('commerce rejects malformed and unknown IDs and nonboolean wishlist flags atomically', async (context) => {
  const { store } = await createCommerceStore(context);
  const listener = context.mock.fn();
  store.subscribe(listener);
  const initial = store.getState();
  const actions = [
    (id) => store.addToCart(id, 1), (id) => store.setCartQuantity(id, 1),
    (id) => store.removeFromCart(id), (id) => store.setWishlistSelected(id, true),
    (id) => store.setWishlistSelected(id, false),
  ];
  actions.forEach((action) => {
    [undefined, null, 3, '', ' ', ' 3', '3 ', {}].forEach((id) => {
      assert.throws(() => action(id), TypeError);
    });
    ['unknown', '03', 'P001'].forEach((id) => assert.throws(() => action(id), RangeError));
  });
  [undefined, null, 1, 'true', {}].forEach((selected) => {
    assert.throws(() => store.setWishlistSelected('3', selected), TypeError);
  });
  assert.equal(store.getState(), initial);
  assert.equal(listener.mock.callCount(), 1);
});

test('commerce rejects invalid quantities including zero without removing or notifying', async (context) => {
  const { store } = await createCommerceStore(context);
  store.addToCart('3', 1);
  const listener = context.mock.fn();
  store.subscribe(listener);
  const initial = store.getState();
  [undefined, null, '1', true, {}, 0, -1, 1.5, NaN, Infinity,
    Number.MAX_SAFE_INTEGER + 1, 1n].forEach((quantity) => {
    assert.throws(() => store.addToCart('3', quantity), TypeError);
    assert.throws(() => store.setCartQuantity('3', quantity), TypeError);
    assert.equal(store.getState(), initial);
  });
  assert.equal(listener.mock.callCount(), 1);
});

test('commerce enforces normalized numeric stock on additions, merges and updates', async (context) => {
  const { store } = await createCommerceStore(context);
  assert.throws(() => store.addToCart('1', 1), RangeError);
  assert.throws(() => store.addToCart('3', 3), /exceeds product stock/);
  store.addToCart('3', 1);
  const initial = store.getState();
  assert.throws(() => store.addToCart('3', 2), /exceeds product stock/);
  assert.throws(() => store.setCartQuantity('3', 3), /exceeds product stock/);
  assert.equal(store.getState(), initial);
  assert.equal(store.setCartQuantity('3', 2).cart[0].quantity, 2);
});

test('commerce rejects unsafe aggregate quantity without changing a safe existing entry', async (context) => {
  const { store } = await createCommerceStore(context, [
    { ...apiCatalogue[0], stock: Number.MAX_SAFE_INTEGER },
  ]);
  store.addToCart('1', Number.MAX_SAFE_INTEGER);
  const initial = store.getState();
  assert.throws(() => store.addToCart('1', 1), /Aggregate cart quantity is unsafe/);
  assert.equal(store.getState(), initial);
});

test('commerce allows valid quantities without numeric stock and ignores descriptive limits', async (context) => {
  const { store } = await createStore(context, async () => ({
    ok: true,
    json: async () => [{
      ...catalogue[0], availability: true, specifications: { 'Minimum order quantity': '99' },
    }],
  }));
  await store.initialize();
  const initial = store.getState();
  assert.equal(initial.products[0].availability, true);
  assert.equal(initial.products[0].stock, undefined);
  assertCart(store.addToCart('P001', 1).cart, [{ productId: 'P001', quantity: 1 }]);
  assert.equal(store.addToCart('P001', 1).cart[0].quantity, 2);
  assert.equal(store.setCartQuantity('P001', 3).cart[0].quantity, 3);
  assert.equal(
    store.setCartQuantity('P001', Number.MAX_SAFE_INTEGER).cart[0].quantity,
    Number.MAX_SAFE_INTEGER,
  );
  const full = store.getState();
  assert.throws(() => store.addToCart('P001', 1), /Aggregate cart quantity is unsafe/);
  assert.equal(store.getState(), full);
  assert.deepEqual(initial.cart, []);
  assert.throws(() => store.setWishlistSelected('P001', true), {
    code: 'COMMERCE_WISHLIST_LOGIN_REQUIRED',
  });
});

test('commerce rejects explicitly unavailable products even without numeric stock', async (context) => {
  const { store } = await createStore(context, async () => ({
    ok: true, json: async () => [{ ...catalogue[0], availability: false }],
  }));
  await store.initialize();
  const initial = store.getState();
  assert.equal(initial.products[0].stock, undefined);
  assert.throws(() => store.addToCart('P001', 1), /Product is unavailable/);
  assert.equal(store.getState(), initial);
  assert.throws(() => store.setWishlistSelected('P001', true), {
    code: 'COMMERCE_WISHLIST_LOGIN_REQUIRED',
  });
});

test('commerce rejects product commands in idle, loading and error and permits same-source retry', async (context) => {
  let finish;
  const { store, fetchMock } = await createStore(context, () => new Promise((resolve) => {
    finish = resolve;
  }), { count: 1, value: 'dummyjson' });
  const check = () => {
    const initial = store.getState();
    [() => store.addToCart('3', 1), () => store.setCartQuantity('3', 1),
      () => store.removeFromCart('3'), () => store.setWishlistSelected('3', true),
      () => store.setWishlistSelected('3', false)].forEach((action) => {
      assert.throws(action, /Initialize the catalogue/);
      assert.equal(store.getState(), initial);
    });
    assert.equal(store.clearCart(), initial);
    assert.equal(store.clearWishlist(), initial);
    assert(Object.isFrozen(initial.cart));
    assert(Object.isFrozen(initial.wishlistIds));
  };
  check();
  const request = store.initialize();
  check();
  finish({ ok: false, status: 503 });
  await assert.rejects(request);
  check();
  fetchMock.mock.mockImplementation(async () => apiResponse());
  await store.initialize();
  assertCart(store.addToCart('3', 1).cart, [{ productId: '3', quantity: 1 }]);
});

test('commerce snapshots and nested collections remain immutable with no-op suppression', async (context) => {
  const { store } = await createCommerceStore(context, apiCatalogue, ['3']);
  store.addToCart('3', 1);
  const snapshot = store.setWishlistSelected('3', true);
  const listener = context.mock.fn();
  store.subscribe(listener);
  assert(Object.isFrozen(snapshot));
  assert(Object.isFrozen(snapshot.cart));
  assert(Object.isFrozen(snapshot.cart[0]));
  assert(Object.isFrozen(snapshot.wishlistIds));
  assert.throws(() => { snapshot.cart = []; }, TypeError);
  assert.throws(() => snapshot.cart.push({ productId: '2', quantity: 1 }), TypeError);
  assert.throws(() => { snapshot.cart[0].quantity = 2; }, TypeError);
  assert.throws(() => snapshot.wishlistIds.push('2'), TypeError);
  assert.equal(store.setCartQuantity('3', 1), snapshot);
  assert.equal(store.removeFromCart('2'), snapshot);
  assert.equal(store.setWishlistSelected('3', true), snapshot);
  assert.equal(store.setWishlistSelected('2', false), snapshot);
  assert.equal(listener.mock.callCount(), 1);
  const cleared = store.clearCart();
  assert.equal(store.clearCart(), cleared);
  const empty = store.clearWishlist();
  assert.equal(store.clearWishlist(), empty);
});

test('commerce survives unrelated updates and locked-source initialization without extra storage', async (context) => {
  const {
    store, reader, fetchMock, preference,
  } = await createCommerceStore(context, apiCatalogue, ['3']);
  store.addToCart('3', 1);
  const snapshot = store.setWishlistSelected('3', true);
  const storageCalls = { ...preference.calls };
  store.addToCart('2', 1);
  store.removeFromCart('2');
  assert.deepEqual(preference.calls, storageCalls);
  ['1', '2', '3'].forEach((id) => store.setComparisonSelected(id, true));
  assert.throws(() => store.setComparisonSelected('4', true), /maximum of 3/);
  assert.throws(() => store.setComparisonSelected('3', true), /already selected/);
  store.applyFilters({ searchQuery: 'First' });
  store.clearFilters();
  store.setSort('name-desc');
  store.setCurrency('EUR');
  store.clearCurrencyPreference();
  store.clearComparison();
  reader.setMetadata({ count: 1, value: 'local' });
  const latest = await store.initialize();
  assert.deepEqual(latest.cart, snapshot.cart);
  assert.equal(latest.wishlistIds, snapshot.wishlistIds);
  assert.equal(latest.products, snapshot.products);
  assert.equal(latest.comparisonLimit, 3);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(reader.reads, 1);
});

test('commerce publication follows existing reentrant subscriber semantics', async (context) => {
  const { store, commerce } = await createCommerceStore(context, apiCatalogue, ['3']);
  store.subscribe((snapshot) => {
    if (snapshot.cart.length && snapshot.wishlistIds.length) store.setWishlistSelected('3', false);
  });
  const seen = [];
  store.subscribe((snapshot) => seen.push(snapshot));
  const result = store.addToCart('3', 1);
  assert.equal(result, store.getState());
  assert.equal(seen.at(-1), result);
  assert.equal(seen.length, 2);
  assert.deepEqual(result.wishlistIds, []);
  assert.equal(commerce.calls.writes.length, 2);
  assert.deepEqual(JSON.parse(commerce.calls.writes.at(-1)[1]), {
    version: 3,
    source: 'dummyjson',
    cart: result.cart,
    wishlistIds: result.wishlistIds,
    savedForLater: result.savedForLater,
  });
});

test('explicit USD is distinct from fallback and clearing restores default provenance', async (context) => {
  const { store } = await createStore(context);
  assert.equal(store.getState().currencySource, 'fallback');
  const visitor = store.setCurrency('USD');
  assert.equal(visitor.currencySource, 'visitor');
  assert.equal(store.setCurrency('USD'), visitor);
  assert.equal(store.clearCurrencyPreference().currencySource, 'fallback');
});

test('currency preference is resolved in loading, without import-time browser reads', async (context) => {
  const { store, preference, fetchMock } = await createStore(context, undefined, undefined, {
    saved: 'INR', metadata: { count: 1, value: 'EUR' },
  });
  assert.deepEqual(preference.calls, {
    access: 0, getItem: 0, setItem: 0, removeItem: 0, metadata: 0,
  });
  const snapshots = [];
  let reentrant;
  store.subscribe((snapshot) => {
    snapshots.push([snapshot.status, snapshot.selectedCurrency]);
    if (snapshot.status === 'loading') reentrant = store.initialize();
  });
  const request = store.initialize();
  assert.equal(request, reentrant);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(store.getState().selectedCurrency, 'INR');
  await request;
  await store.initialize();
  assert.deepEqual(snapshots, [['idle', 'USD'], ['loading', 'INR'], ['ready', 'INR']]);
  assert.equal(preference.calls.getItem, 1);
  assert.equal(preference.calls.metadata, 0);
});

test(
  'currency commands before initialization preserve selection and suppress no-op notifications',
  async (context) => {
    const { store, preference, fetchMock } = await createStore(context, undefined, undefined, {
      saved: 'INR', metadata: { count: 1, value: 'EUR' },
    });
    const listener = context.mock.fn();
    store.subscribe(listener);
    const initial = store.getState();
    assert.throws(() => store.setCurrency('JPY'), { code: 'INVALID_DATA' });
    assert.equal(store.getState(), initial);
    assert.equal(preference.calls.access, 0);
    assert.equal(listener.mock.callCount(), 1);
    const changed = store.setCurrency('GBP');
    assert.equal(changed, store.getState());
    assert.equal(changed.status, 'idle');
    assert.equal(changed.products, initial.products);
    assert.equal(store.setCurrency('GBP'), changed);
    assert.equal(listener.mock.callCount(), 2);
    assert.equal(fetchMock.mock.callCount(), 0);
    assert.equal((await store.initialize()).selectedCurrency, 'GBP');
    assert.equal(preference.calls.getItem, 0);
    assert.equal(preference.calls.metadata, 0);
    const cleared = store.clearCurrencyPreference();
    assert.equal(cleared.selectedCurrency, 'EUR');
    assert.equal(store.clearCurrencyPreference(), cleared);
    assert.equal(preference.values.has('product-discovery.currency'), false);
    assert.equal(fetchMock.mock.callCount(), 1);
  },
);

test(
  'failed writes and clearing remain session-local before and during initialization',
  async (context) => {
    let complete;
    const {
      store, preference, fetchMock,
    } = await createStore(context, () => new Promise((resolve) => {
      complete = resolve;
    }), undefined, { saved: 'INR', metadata: { count: 1, value: 'EUR' }, failure: 'setItem' });
    assert.equal(store.setCurrency('GBP').selectedCurrency, 'GBP');
    const request = store.initialize();
    assert.equal(store.getState().selectedCurrency, 'GBP');
    assert.equal(store.setCurrency('USD').selectedCurrency, 'USD');
    preference.setFailure('removeItem');
    assert.equal(store.clearCurrencyPreference().selectedCurrency, 'EUR');
    assert.equal(preference.values.get('product-discovery.currency'), 'INR');
    complete({ ok: true, json: async () => structuredClone(catalogue) });
    assert.equal((await request).selectedCurrency, 'EUR');
    assert.equal((await store.initialize()).selectedCurrency, 'EUR');
    assert.equal(preference.calls.getItem, 0);
    assert.equal(fetchMock.mock.callCount(), 1);
    assert.equal(store.getState().error, null);
  },
);

test('currency survives product failures, retries, and unrelated mutations', async (context) => {
  let fail = true;
  const { store, preference } = await createStore(context, async () => {
    if (fail) throw Error('Offline');
    return { ok: true, json: async () => structuredClone(catalogue) };
  }, undefined, { metadata: { count: 1, value: 'EUR' }, failure: 'getItem' });
  await assert.rejects(store.initialize());
  const failure = store.getState().error;
  preference.setFailure('access');
  store.setCurrency('INR');
  assert.equal(store.getState().status, 'error');
  assert.equal(store.getState().error, failure);
  fail = false;
  await store.initialize();
  store.applyFilters({ searchQuery: 'First' });
  store.setSort('name-desc');
  store.setComparisonSelected('P001', true);
  const before = store.getState();
  const selected = store.setCurrency('GBP');
  Object.keys(before).filter((name) => name !== 'selectedCurrency').forEach((name) => {
    assert.equal(selected[name], before[name]);
  });
  store.clearFilters();
  store.clearComparison();
  assert.equal(store.getState().selectedCurrency, 'GBP');
  assert.equal(store.getState().error, null);
  assert.equal(preference.calls.getItem, 1);
});

test(
  'clearing before initialization and reentrant currency changes retain the latest selection',
  async (context) => {
    const { store, preference } = await createStore(context, undefined, undefined, {
      saved: 'INR', metadata: { count: 1, value: 'EUR' }, failure: 'removeItem',
    });
    assert.equal(store.clearCurrencyPreference().selectedCurrency, 'EUR');
    const seen = [];
    store.subscribe((snapshot) => {
      seen.push(snapshot.selectedCurrency);
      if (snapshot.status === 'loading' && snapshot.selectedCurrency === 'EUR') {
        store.setCurrency('GBP');
      }
    });
    assert.equal((await store.initialize()).selectedCurrency, 'GBP');
    assert.deepEqual(seen, ['EUR', 'EUR', 'GBP', 'GBP']);
    assert.equal(preference.calls.getItem, 0);
    assert.equal(preference.calls.metadata, 1);
  },
);

test('initializes through the selected service and reuses normalized products', async (context) => {
  const {
    store, service, resolver, reader, fetchMock,
  } = await createStore(context);
  const statuses = [];
  store.subscribe((snapshot) => statuses.push(snapshot.status));
  const ready = await store.initialize();
  assert.equal(ready, store.getState());
  assert.equal(ready.products, await resolver.instance.getService().loadProducts());
  assert.notEqual(ready.products, await service.getAllProducts());
  assert.deepEqual(ready.products, catalogue.map((product) => ({
    ...product, sourceCurrency: 'USD',
  })));
  assert.equal(resolver.constructions, 1);
  assert.equal(reader.reads, 1);
  assert.deepEqual(statuses, ['idle', 'loading', 'ready']);
  assert.equal(ready.error, null);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.ok(Object.isFrozen(ready.products[0].specifications));
});

test('shares concurrent and reentrant initialization and returns the latest state when ready', async (context) => {
  let finishRequest;
  const { store, fetchMock } = await createStore(context, () => new Promise((resolve) => {
    finishRequest = resolve;
  }));
  let reentrantRequest;
  store.subscribe((snapshot) => {
    if (snapshot.status === 'loading') reentrantRequest = store.initialize();
  });
  const first = store.initialize();
  const second = store.initialize();
  assert.equal(first, second);
  assert.equal(first, reentrantRequest);
  assert.equal(fetchMock.mock.callCount(), 1);
  store.applyFilters({ searchQuery: 'First' });
  finishRequest({ ok: true, json: async () => structuredClone(catalogue) });
  assert.equal(await first, await second);
  assert.equal(store.getState().searchQuery, 'First');
  store.setSort('name-asc');
  assert.equal(await store.initialize(), store.getState());
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('publishes an immutable error and allows an explicit initialization retry', async (context) => {
  const { store, service, fetchMock } = await createStore(context, async () => {
    throw new Error('private network detail');
  });
  const statuses = [];
  store.subscribe((snapshot) => statuses.push(snapshot.status));
  await assert.rejects(store.initialize(), service.ProductServiceError);
  const failed = store.getState();
  assert.equal(failed.status, 'error');
  assert.equal(failed.error.code, 'NETWORK_ERROR');
  assert.ok(Object.isFrozen(failed.error));
  assert.throws(() => { failed.error.code = 'changed'; }, TypeError);
  assert.doesNotMatch(failed.error.message, /private/);
  fetchMock.mock.mockImplementation(async () => ({
    ok: true, json: async () => structuredClone(catalogue),
  }));
  const ready = await store.initialize();
  assert.equal(ready.status, 'ready');
  assert.equal(ready.error, null);
  assert.equal(failed.status, 'error');
  assert.deepEqual(statuses, ['idle', 'loading', 'error', 'loading', 'ready']);
  assert.equal(fetchMock.mock.callCount(), 2);
});

test('accepts an empty catalogue as ready and rejects unknown comparison IDs', async (context) => {
  const { store } = await createStore(context, async () => ({ ok: true, json: async () => [] }));
  await store.initialize();
  assert.equal(store.getState().status, 'ready');
  assert.deepEqual(store.getState().products, []);
  assert.throws(() => store.setComparisonSelected('P001', true), RangeError);
});

test('subscribers immediately receive the latest snapshot and can unsubscribe', async (context) => {
  const { store } = await createStore(context);
  await store.initialize();
  store.applyFilters({ searchQuery: 'First' });
  const received = [];
  const unsubscribe = store.subscribe((snapshot) => received.push(snapshot));
  assert.deepEqual(received, [store.getState()]);
  const next = store.setSort('price-desc');
  assert.equal(received[1], next);
  unsubscribe();
  unsubscribe();
  store.setSort('name-asc');
  assert.equal(received.length, 2);
});

test('rejects invalid subscribers and isolates throwing listeners', async (context) => {
  const { store } = await createStore(context);
  [null, undefined, {}, 'listener', 2].forEach((listener) => {
    assert.throws(() => store.subscribe(listener), TypeError);
  });
  store.subscribe(() => { throw new Error('listener failure'); });
  const received = [];
  store.subscribe((snapshot) => received.push(snapshot));
  assert.doesNotThrow(() => store.setSort('price-desc'));
  await store.initialize();
  assert.equal(received.at(-1), store.getState());
  assert.equal(store.getState().status, 'ready');
});

test('keeps duplicate listener registrations independent', async (context) => {
  const { store } = await createStore(context);
  const received = [];
  const listener = (snapshot) => received.push(snapshot);
  const unsubscribe = store.subscribe(listener);
  store.subscribe(listener);
  assert.equal(received.length, 2);
  unsubscribe();
  store.setSort('price-desc');
  assert.equal(received.length, 3);
});

test('does not deliver stale snapshots after a subscriber dispatches an action', async (context) => {
  const { store } = await createStore(context);
  store.subscribe((snapshot) => {
    if (snapshot.sort === 'price-desc') store.setSort('name-asc');
  });
  const received = [];
  store.subscribe((snapshot) => {
    assert.equal(snapshot, store.getState());
    received.push(snapshot.sort);
  });
  store.setSort('price-desc');
  assert.deepEqual(received, ['price-asc', 'name-asc']);
});

test('honors unsubscription during notification', async (context) => {
  const { store } = await createStore(context);
  let unsubscribe;
  store.subscribe((snapshot) => {
    if (snapshot.sort === 'price-desc') unsubscribe();
  });
  const received = [];
  unsubscribe = store.subscribe((snapshot) => received.push(snapshot));
  store.setSort('price-desc');
  assert.equal(received.length, 1);
});

test('applies filters atomically, normalizes lists, and leaves caller input untouched', async (context) => {
  const { store } = await createStore(context);
  const received = [];
  store.subscribe((snapshot) => received.push(snapshot));
  const criteria = {
    searchQuery: '  portable laptop  ',
    selectedCategories: [' Laptop ', 'Laptop', 'Tablet'],
    selectedBrands: [' Brand A ', 'Brand A'],
    selectedAvailability: [' in-stock ', 'in-stock', 'out-of-stock'],
    minPrice: 0,
    maxPrice: 500,
  };
  const snapshot = store.applyFilters(criteria);
  assert.equal(snapshot.searchQuery, 'portable laptop');
  assert.deepEqual(snapshot.selectedCategories, ['Laptop', 'Tablet']);
  assert.deepEqual(snapshot.selectedBrands, ['Brand A']);
  assert.deepEqual(snapshot.selectedAvailability, ['in-stock', 'out-of-stock']);
  assert.equal(snapshot.minPrice, 0);
  assert.equal(snapshot.maxPrice, 500);
  assert.equal(received.length, 2);
  assert.equal(criteria.searchQuery, '  portable laptop  ');
  criteria.selectedCategories.push('Monitor');
  criteria.selectedAvailability.pop();
  assert.deepEqual(snapshot.selectedCategories, ['Laptop', 'Tablet']);
  assert.ok(Object.isFrozen(snapshot.selectedCategories));
  assert.ok(Object.isFrozen(snapshot.selectedBrands));
  assert.deepEqual(snapshot.selectedAvailability, ['in-stock', 'out-of-stock']);
  assert.ok(Object.isFrozen(snapshot.selectedAvailability));
});

test('merges partial filters and supports null or equal price bounds', async (context) => {
  const { store } = await createStore(context);
  store.applyFilters({ searchQuery: 'First', minPrice: 100, maxPrice: 100 });
  store.applyFilters({ selectedBrands: ['Brand A'], minPrice: null });
  assert.equal(store.getState().searchQuery, 'First');
  assert.equal(store.getState().minPrice, null);
  assert.equal(store.getState().maxPrice, 100);
});

test('rejects malformed or conflicting filters without changing state or notifying', async (context) => {
  const { store } = await createStore(context);
  const received = [];
  store.subscribe((snapshot) => received.push(snapshot));
  const initial = store.getState();
  const invalidCriteria = [
    undefined, null, [], 'filter', 3, { unexpected: true }, { searchQuery: null },
    { selectedCategories: 'Laptop' }, { selectedCategories: [''] },
    { selectedBrands: [3] }, { selectedBrands: null },
    { selectedCategories: Array(1) }, { selectedBrands: Array(1) },
    { selectedAvailability: 'in-stock' }, { selectedAvailability: null },
    { selectedAvailability: [''] }, { selectedAvailability: [false] },
    { selectedAvailability: ['unknown'] }, { selectedAvailability: ['In stock'] },
    { searchQuery: 'must not apply', selectedAvailability: ['in-stock', 'unknown'] },
    ...[-1, NaN, Infinity, '10', undefined].map((minPrice) => ({ minPrice })),
    ...[-1, NaN, Infinity, '10', undefined].map((maxPrice) => ({ maxPrice })),
    { minPrice: 200, maxPrice: 100 },
    { searchQuery: 'must not apply', selectedBrands: ['Brand A'], minPrice: -1 },
  ];
  invalidCriteria.forEach((criteria) => {
    assert.throws(() => store.applyFilters(criteria));
    assert.equal(store.getState(), initial);
  });
  assert.equal(received.length, 1);
});

test('rejects symbol-keyed filters without exposing their mutable payload or notifying', async (context) => {
  const { store } = await createStore(context);
  store.applyFilters({ searchQuery: 'Original' });
  const previous = store.getState();
  const received = [];
  store.subscribe((snapshot) => received.push(snapshot));
  const key = Symbol('unsupported');
  const payload = { enabled: true };

  assert.throws(() => store.applyFilters({ searchQuery: 'Changed', [key]: payload }), TypeError);
  payload.enabled = false;
  assert.equal(store.getState(), previous);
  assert.equal(previous.searchQuery, 'Original');
  assert.equal(previous[key], undefined);
  assert.deepEqual(Reflect.ownKeys(store.getState()), Reflect.ownKeys(previous));
  assert.deepEqual(Object.getOwnPropertySymbols(store.getState()), []);
  assert.ok(Object.isFrozen(previous));
  assert.equal(received.length, 1);
});

test('rejects unsupported non-enumerable own keys, including symbols', async (context) => {
  const { store } = await createStore(context);
  const previous = store.getState();
  ['unsupported', Symbol('unsupported')].forEach((key) => {
    const criteria = Object.defineProperty({ searchQuery: 'Changed' }, key, {
      value: { enabled: true },
    });
    assert.throws(() => store.applyFilters(criteria), TypeError);
    assert.equal(store.getState(), previous);
  });
});

test('rejects overridden map injection without changing state or notifying', async (context) => {
  const { store } = await createStore(context);
  const previous = store.getState();
  const received = [];
  store.subscribe((snapshot) => received.push(snapshot));
  ['selectedCategories', 'selectedBrands', 'selectedAvailability'].forEach((field) => {
    const payload = { enabled: true };
    const values = ['Valid'];
    const overriddenMap = context.mock.fn(() => [payload]);
    values.map = overriddenMap;

    assert.throws(() => store.applyFilters({ searchQuery: 'Changed', [field]: values }), TypeError);
    assert.equal(overriddenMap.mock.callCount(), 0);
    payload.enabled = false;
    assert.equal(store.getState(), previous);
    assert.deepEqual(previous[field], []);
    assert.ok(Object.isFrozen(previous[field]));
    assert.equal(received.length, 1);
  });
});

test('validates and normalizes one copy of getter-backed filter arrays', async (context) => {
  const { store } = await createStore(context);
  ['selectedCategories', 'selectedBrands'].forEach((field) => {
    const payload = { enabled: true };
    let reads = 0;
    const values = [];
    Object.defineProperty(values, '0', {
      enumerable: true,
      get() {
        reads += 1;
        return reads === 1 ? ' Valid ' : { trim: () => payload };
      },
    });
    const criteria = Object.defineProperty({}, field, {
      enumerable: true,
      get: () => values,
    });

    const snapshot = store.applyFilters(criteria);
    assert.equal(reads, 1);
    assert.deepEqual(snapshot[field], ['Valid']);
    assert.ok(snapshot[field].every((value) => typeof value === 'string'));
    assert.ok(Object.isFrozen(snapshot[field]));
    payload.enabled = false;
    assert.deepEqual(snapshot[field], ['Valid']);
  });
});

test('clearFilters preserves products, sorting, and comparison selection', async (context) => {
  const { store } = await createStore(context);
  await store.initialize();
  store.setSort('price-desc');
  store.setComparisonSelected('P001', true);
  store.applyFilters({
    searchQuery: 'First',
    selectedCategories: ['Laptop'],
    selectedBrands: ['Brand A'],
    selectedAvailability: ['out-of-stock'],
    minPrice: 10,
    maxPrice: 1000,
  });
  const previous = store.getState();
  const cleared = store.clearFilters();
  assert.equal(cleared.searchQuery, '');
  assert.deepEqual(cleared.selectedCategories, []);
  assert.deepEqual(cleared.selectedBrands, []);
  assert.deepEqual(cleared.selectedAvailability, []);
  assert.equal(cleared.minPrice, null);
  assert.equal(cleared.maxPrice, null);
  assert.equal(cleared.products, previous.products);
  assert.equal(cleared.comparisonIds, previous.comparisonIds);
  assert.equal(cleared.sort, 'price-desc');
  assert.equal(cleared.cart, previous.cart);
  assert.equal(cleared.wishlistIds, previous.wishlistIds);
  assert.equal(previous.searchQuery, 'First');
});

test('updates only validated sort preferences and never sorts the catalogue in place', async (context) => {
  const { store } = await createStore(context);
  await store.initialize();
  const { products } = store.getState();
  ['price-desc', 'name-asc', 'name-desc', 'rating-desc', 'price-asc'].forEach((sort) => {
    assert.equal(store.setSort(sort).sort, sort);
  });
  [undefined, null, '', 'PRICE-ASC', 'unsupported', {}].forEach((sort) => {
    const snapshot = store.getState();
    assert.throws(() => store.setSort(sort), RangeError);
    assert.equal(store.getState(), snapshot);
  });
  assert.equal(store.getState().products, products);
  assert.deepEqual(products.map((product) => product.id), catalogue.map((product) => product.id));
});

test('rejects comparison before initialization and validates action arguments', async (context) => {
  const { store } = await createStore(context);
  assert.throws(() => store.setComparisonSelected('P001', true), /Initialize/);
  [null, 1, '', ' ', ' P001', 'P001 '].forEach((id) => {
    assert.throws(() => store.setComparisonSelected(id, true), TypeError);
  });
  [undefined, null, 1, 'true', {}].forEach((selected) => {
    assert.throws(() => store.setComparisonSelected('P001', selected), TypeError);
  });
  assert.deepEqual(store.getState().comparisonIds, []);
});

test('allows three distinct products, rejects duplicates and a fourth, and releases slots', async (context) => {
  const { store } = await createStore(context);
  await store.initialize();
  ['P001', 'P002', 'P003'].forEach((id) => store.setComparisonSelected(id, true));
  const full = store.getState();
  assert.deepEqual(full.comparisonIds, ['P001', 'P002', 'P003']);
  assert.throws(() => store.setComparisonSelected('P001', true), /already selected/);
  assert.throws(() => store.setComparisonSelected('P004', true), /maximum of 3/);
  assert.equal(store.getState(), full);
  store.setComparisonSelected('P002', false);
  store.setComparisonSelected('P004', true);
  assert.deepEqual(store.getState().comparisonIds, ['P001', 'P003', 'P004']);
  assert.deepEqual(full.comparisonIds, ['P001', 'P002', 'P003']);
  assert.ok(Object.isFrozen(store.getState().comparisonIds));
});

test('rejects unknown case-sensitive product IDs for both selection and removal', async (context) => {
  const { store } = await createStore(context);
  await store.initialize();
  const snapshot = store.getState();
  ['unknown', 'p001'].forEach((id) => {
    assert.throws(() => store.setComparisonSelected(id, true), RangeError);
    assert.throws(() => store.setComparisonSelected(id, false), RangeError);
  });
  assert.equal(store.getState(), snapshot);
});

test('clears comparison independently of filters and sorting', async (context) => {
  const { store } = await createStore(context);
  await store.initialize();
  store.applyFilters({ searchQuery: 'First' });
  store.setSort('name-asc');
  store.setComparisonSelected('P001', true);
  const cleared = store.clearComparison();
  assert.deepEqual(cleared.comparisonIds, []);
  assert.equal(cleared.searchQuery, 'First');
  assert.equal(cleared.sort, 'name-asc');
});

test('does not notify or replace snapshots for unchanged actions', async (context) => {
  const { store } = await createStore(context);
  await store.initialize();
  const received = [];
  store.subscribe((snapshot) => received.push(snapshot));
  const initial = store.getState();
  assert.equal(store.setSort('price-asc'), initial);
  assert.equal(store.applyFilters({}), initial);
  assert.equal(store.clearFilters(), initial);
  assert.equal(store.clearComparison(), initial);
  assert.equal(store.setComparisonSelected('P001', false), initial);
  assert.equal(received.length, 1);
});

test('state snapshots and nested arrays cannot be mutated', async (context) => {
  const { store } = await createStore(context);
  const initial = store.getState();
  assert.throws(() => { initial.sort = 'changed'; }, TypeError);
  assert.throws(() => initial.selectedCategories.push('Laptop'), TypeError);
  await store.initialize();
  store.setComparisonSelected('P001', true);
  const snapshot = store.getState();
  assert.throws(() => snapshot.comparisonIds.push('P002'), TypeError);
  assert.throws(() => { snapshot.products[0].specifications.ram = '32GB'; }, TypeError);
  assert.deepEqual(initial.products, []);
  assert.deepEqual(initial.comparisonIds, []);
});

test('independent imports of the same URL share one state instance', async (context) => {
  const { importTwice } = await createStore(context);
  const { first, second } = await importTwice();
  assert.equal(first, second);
  const snapshot = first.setSort('name-asc');
  assert.equal(second.getState(), snapshot);
});

function runCases(context, values, callback) {
  return values.reduce((previous, value, index) => previous.then(() => context.test(
    `case ${index + 1}`,
    (nestedContext) => callback(nestedContext, value),
  )), Promise.resolve());
}

test('each source shares one lazy resolver, service, and concurrent initial request', async (context) => {
  await runCases(context, [
    { count: 0, value: '' }, { count: 1, value: 'local' }, { count: 1, value: 'dummyjson' },
  ], async (nestedContext, metadata) => {
    let finish;
    const {
      store, reader, resolver, fetchMock,
    } = await createStore(nestedContext, () => new Promise((resolve) => {
      finish = resolve;
    }), metadata);
    assert.equal(resolver.constructions, 1);
    assert.equal(reader.reads, 0);
    assert.equal(fetchMock.mock.callCount(), 0);
    let reentrant;
    store.subscribe((snapshot) => {
      if (snapshot.status === 'loading') reentrant = store.initialize();
    });
    store.applyFilters({ searchQuery: 'First' });
    store.setSort('name-desc');
    const first = store.initialize();
    assert.equal(store.getState().status, 'loading');
    assert.equal(store.initialize(), first);
    assert.equal(reentrant, first);
    assert.equal(fetchMock.mock.callCount(), 1);
    const selected = resolver.instance.getService();
    const [url] = fetchMock.mock.calls[0].arguments;
    if (metadata.value === 'dummyjson') {
      assert.equal(url.href, 'https://dummyjson.com/products?limit=0&skip=0');
      finish(apiResponse());
    } else {
      assert.equal(url.href, new URL('../data/products.json', import.meta.url).href);
      finish({ ok: true, json: async () => structuredClone(catalogue) });
    }
    const ready = await first;
    assert.equal(ready.products, await selected.loadProducts());
    assert.ok(ready.products.every((product) => product.sourceCurrency === 'USD'));
    assert.ok(Object.isFrozen(ready.products));
    assert.ok(Object.isFrozen(ready.products[0]));
    assert.equal(ready.searchQuery, 'First');
    assert.equal(ready.sort, 'name-desc');
    store.setComparisonSelected(ready.products[0].id, true);
    const { comparisonIds } = store.getState();
    store.clearFilters();
    const latest = await store.initialize();
    assert.equal(latest, store.getState());
    assert.equal(latest.products, ready.products);
    assert.equal(latest.comparisonIds, comparisonIds);
    assert.equal(resolver.instance.getService(), selected);
    assert.equal(resolver.constructions, 1);
    assert.equal(reader.reads, 1);
    assert.equal(fetchMock.mock.callCount(), 1);
  });
});

test('invalid metadata enters loading/error and retains selection failures without fetching', async (context) => {
  await runCases(context, [
    { count: 1, value: '' }, { count: 1, value: ' ' },
    { count: 1, value: ' local' }, { count: 1, value: 'local ' },
    { count: 1, value: 'DummyJSON' }, { count: 1, value: 'unknown' },
    { count: 2, value: 'local, local' }, { count: 2, value: 'local, dummyjson' },
  ], async (nestedContext, metadata) => {
    const {
      store, reader, resolver, fetchMock, service,
    } = await createStore(nestedContext, undefined, metadata);
    const statuses = [];
    let reentrant;
    store.subscribe((snapshot) => {
      statuses.push(snapshot.status);
      if (snapshot.status === 'loading') reentrant = store.initialize();
    });
    const first = store.initialize();
    assert.equal(store.getState().status, 'loading');
    assert.equal(first, reentrant);
    assert.equal(store.initialize(), first);
    let failure;
    await assert.rejects(first, (error) => {
      failure = error;
      return error instanceof service.ProductServiceError && error.code === 'INVALID_DATA';
    });
    assert.deepEqual(store.getState().error, {
      code: 'INVALID_DATA', message: failure.message, status: null,
    });
    assert.ok(Object.isFrozen(store.getState().error));
    reader.setMetadata({ count: 1, value: 'dummyjson' });
    await assert.rejects(store.initialize(), (error) => error === failure);
    assert.deepEqual(statuses, ['idle', 'loading', 'error', 'loading', 'error']);
    assert.equal(reader.reads, 1);
    assert.equal(resolver.constructions, 1);
    assert.equal(fetchMock.mock.callCount(), 0);
  });
});

test('unexpected reader exceptions have safe snapshots and retain original rejections', async (context) => {
  await runCases(
    context,
    [new Error('Private reader detail'), null, undefined, 'private'],
    async (nestedContext, failure) => {
      const { store, reader, fetchMock } = await createStore(nestedContext);
      reader.failWith(failure);
      await assert.rejects(store.initialize(), (error) => error === failure);
      const snapshot = store.getState();
      assert.deepEqual(snapshot.error, {
        code: 'INVALID_DATA',
        message: 'Unable to resolve or load the product catalogue.',
        status: null,
      });
      assert.ok(Object.isFrozen(snapshot.error));
      await assert.rejects(store.initialize(), (error) => error === failure);
      assert.equal(reader.reads, 1);
      assert.equal(fetchMock.mock.callCount(), 0);
    },
  );
});

test('synchronous service errors enter the same lifecycle and permit explicit retry', async (context) => {
  const {
    store, resolver, service, fetchMock,
  } = await createStore(context);
  const selected = resolver.instance.getService();
  const failure = new service.ProductServiceError('NETWORK_ERROR', 'Synchronous failure');
  const loading = context.mock.method(selected, 'loadProducts', () => { throw failure; });
  const pending = store.initialize();
  assert.equal(store.getState().status, 'loading');
  await assert.rejects(pending, (error) => error === failure);
  assert.equal(store.getState().error.code, 'NETWORK_ERROR');
  assert.equal(fetchMock.mock.callCount(), 0);
  loading.mock.restore();
  await store.initialize();
  assert.equal(resolver.instance.getService(), selected);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('DummyJSON failures retry the same service without local fallback or state resets', async (context) => {
  await runCases(context, [
    ['NETWORK_ERROR', async () => { throw new Error('Offline'); }],
    ['HTTP_ERROR', async () => ({ ok: false, status: 503 })],
    ['INVALID_JSON', async () => ({ ok: true, json: async () => { throw new Error('JSON'); } })],
    ['INVALID_DATA', async () => apiResponse(apiCatalogue, { total: 5 })],
  ], async (nestedContext, [code, implementation]) => {
    const {
      store, reader, resolver, fetchMock,
    } = await createStore(nestedContext, implementation, { count: 1, value: 'dummyjson' });
    store.applyFilters({ searchQuery: 'First', selectedBrands: ['Brand A'], minPrice: 0 });
    store.setSort('rating-desc');
    await assert.rejects(store.initialize(), { code });
    const selected = resolver.instance.getService();
    assert.equal(store.getState().status, 'error');
    assert.equal(store.getState().error.code, code);
    assert.equal(fetchMock.mock.callCount(), 1);
    reader.setMetadata({ count: 1, value: 'local' });
    fetchMock.mock.mockImplementation(async () => apiResponse());
    await store.initialize();
    assert.equal(resolver.instance.getService(), selected);
    assert.equal(reader.reads, 1);
    assert.equal(store.getState().searchQuery, 'First');
    assert.deepEqual(store.getState().selectedBrands, ['Brand A']);
    assert.equal(store.getState().minPrice, 0);
    assert.equal(store.getState().sort, 'rating-desc');
    assert.equal(store.getState().products[0].id, '1');
    assert.equal(store.getState().products[0].availability, false);
    assert.equal(store.getState().products[0].specifications.SKU, 'SKU-1');
    assert.equal(fetchMock.mock.callCount(), 2);
    assert.ok(fetchMock.mock.calls.every(({ arguments: args }) => (
      args[0].hostname === 'dummyjson.com'
    )));
  });
});

test('normalized local state omits nulls/extensions and preserves media, zero, and false', async (context) => {
  const records = [{
    id: 'local',
    name: 'Local',
    brand: null,
    price: 0,
    rating: 0,
    availability: false,
    image: './photo.png',
    specifications: { RAM: '16GB' },
    metadata: { ignored: true },
  }];
  const { store } = await createStore(context, async () => ({
    ok: true, json: async () => records,
  }));
  const { products } = await store.initialize();
  assert.deepEqual(products, [{
    id: 'local',
    name: 'Local',
    sourceCurrency: 'USD',
    price: 0,
    rating: 0,
    availability: false,
    image: new URL('../data/photo.png', import.meta.url).href,
    specifications: { RAM: '16GB' },
  }]);
  assert.notEqual(products[0], records[0]);
  assert.notEqual(products[0].specifications, records[0].specifications);
  assert.ok(Object.isFrozen(products[0].specifications));
});

['local', 'dummyjson'].forEach((source) => {
  test(`Discovery events: ${source} committed mutations, validation and independent subscribers`, async (context) => {
    const setup = await createStore(context, undefined, { count: 1, value: source });
    const { store, events, subscribeDiscoveryView } = setup;
    await store.initialize();
    const name = events.APPLICATION_EVENTS.FILTERS_CHANGED;
    const facts = [];
    const offFacts = events.applicationEvents.subscribe(name, (payload) => {
      assert.equal(store.getState().searchQuery, 'First');
      facts.push(payload);
    });
    const calls = [0, 0, 0, 0];
    const cleanups = calls.map((unused, index) => subscribeDiscoveryView(() => {
      calls[index] += 1;
    }, ['products', 'status']));
    calls.fill(0);
    store.applyFilters({ searchQuery: ' First ', selectedBrands: ['Brand A'], minPrice: 0 });
    assert.equal(store.getState().searchQuery, 'First');
    assert.equal(facts.length, 0);
    await new Promise((resolve) => { setImmediate(resolve); });
    assert.equal(facts.length, 1);
    assert.deepEqual([...facts[0].changedKeys], ['searchQuery', 'selectedBrands', 'minPrice']);
    assert.equal(facts[0].source, source);
    assert(Object.isFrozen(facts[0].changedKeys));
    assert.deepEqual(calls, [1, 1, 1, 1]);
    store.applyFilters({ searchQuery: ' First ', selectedBrands: ['Brand A'], minPrice: 0 });
    assert.throws(() => store.applyFilters({ minPrice: -1 }));
    assert.throws(() => store.applyFilters({ minPrice: 5, maxPrice: 1 }));
    assert.throws(() => store.applyFilters({ selectedCategories: [''] }));
    assert.throws(() => store.applyFilters({ unsupported: true }));
    store.setSort('name-desc');
    await new Promise((resolve) => { setImmediate(resolve); });
    assert.equal(facts.length, 1);
    assert.deepEqual(calls, [1, 1, 1, 1]);
    offFacts();
    cleanups.forEach((off) => { off(); off(); });
    const removed = [];
    const offRemoval = events.applicationEvents.subscribe(name, (payload) => removed.push(payload));
    store.applyFilters({
      selectedCategories: ['Laptop'], selectedAvailability: ['in-stock'], maxPrice: 500,
    });
    await new Promise((resolve) => { setImmediate(resolve); });
    store.applyFilters({ selectedCategories: [] });
    await new Promise((resolve) => { setImmediate(resolve); });
    store.clearFilters();
    await new Promise((resolve) => { setImmediate(resolve); });
    store.clearFilters();
    await new Promise((resolve) => { setImmediate(resolve); });
    assert.deepEqual(removed.map((value) => [...value.changedKeys]), [
      ['selectedCategories', 'selectedAvailability', 'maxPrice'],
      ['selectedCategories'],
      ['searchQuery', 'selectedBrands', 'selectedAvailability', 'minPrice', 'maxPrice'],
    ]);
    assert.deepEqual(calls, [1, 1, 1, 1]);
    offRemoval();
  });
});

test('Discovery events: snapshot and event reentrancy publish each committed fact without duplicate views', async (context) => {
  const { store, events, subscribeDiscoveryView } = await createStore(context);
  await store.initialize();
  const diagnostics = context.mock.method(console, 'error', () => {});
  const name = events.APPLICATION_EVENTS.FILTERS_CHANGED;
  const facts = [];
  let views = 0;
  let changed = false;
  const offView = subscribeDiscoveryView(() => { views += 1; }, ['status', 'products', 'sort']);
  const offBroken = subscribeDiscoveryView(() => { throw new Error('PRIVATE'); }, ['status']);
  const offSnapshot = store.subscribe((snapshot) => {
    if (snapshot.searchQuery === 'First' && !changed) {
      changed = true;
      store.applyFilters({ selectedBrands: ['Brand A'] });
    }
  });
  const offEvent = events.applicationEvents.subscribe(name, (payload) => {
    facts.push(payload);
    if (facts.length === 2) store.applyFilters({ searchQuery: 'Second' });
  });
  views = 0;
  store.applyFilters({ searchQuery: 'First' });
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual(facts.map((value) => [...value.changedKeys]), [
    ['searchQuery'], ['selectedBrands'], ['searchQuery'],
  ]);
  assert.equal(views, 2);
  assert.equal(store.getState().searchQuery, 'Second');
  store.applyFilters({ minPrice: 0 });
  store.setSort('name-desc');
  assert.equal(views, 3);
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(views, 3);
  assert.deepEqual([...facts.at(-1).changedKeys], ['minPrice']);
  let initial = 0;
  const offLate = subscribeDiscoveryView(() => { initial += 1; }, ['status']);
  assert.equal(initial, 1);
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(initial, 1);
  offLate();
  assert(diagnostics.mock.calls.length > 0);
  assert(diagnostics.mock.calls.every(({ arguments: args }) => (
    args.every((value) => typeof value === 'string' && !value.includes('PRIVATE'))
  )));
  [offView, offBroken, offSnapshot, offEvent].forEach((off) => off());
});

['local', 'dummyjson'].forEach((source) => {
  test(`Commerce events: ${source} commits, persistence, no-ops and independent views`, async (context) => {
    const {
      store, events, commerce, subscribeCommerceView,
    } = await createStore(context, undefined, { count: 1, value: source });
    const facts = [];
    const persisted = [];
    const offFact = events.applicationEvents.subscribe(
      events.APPLICATION_EVENTS.CART_CHANGED,
      (value) => {
        facts.push(value);
        persisted.push({
          writes: commerce.calls.writes.length,
          cart: JSON.parse([...commerce.values.values()].at(-1)).cart.length,
          current: store.getState().cart.length,
        });
      },
    );
    await store.initialize();
    assert.equal(facts.length, 0);
    const id = source === 'local' ? 'P001' : '2';
    const renders = [0, 0, 0];
    const cleanups = renders.map((unused, index) => subscribeCommerceView(() => {
      renders[index] += 1;
    }, ['status', 'cart', 'savedForLater']));
    assert.deepEqual(renders, [1, 1, 1]);
    renders.fill(0);
    store.addToCart(id, 1);
    assert.equal(store.getState().cart.length, 1);
    assert.equal(facts.length, 0);
    assert.deepEqual(renders, [0, 0, 0]);
    await Promise.resolve();
    assert.equal(facts.length, 1);
    assert.equal(persisted[0].writes > 0, true);
    assert.equal(persisted[0].cart, persisted[0].current);
    assert.deepEqual(renders, [1, 1, 1]);
    assert.equal(facts[0].source, source);
    store.setCartQuantity(id, 1);
    assert.throws(() => store.addToCart(id, -1));
    store.removeFromCart(source === 'local' ? 'P004' : '4');
    store.removeSavedItem(id);
    store.setSort('name-desc');
    await Promise.resolve();
    assert.equal(facts.length, 1);
    store.moveCartItemToSaved(id);
    await Promise.resolve();
    store.restoreSavedItem(id);
    await Promise.resolve();
    store.removeFromCart(id);
    await Promise.resolve();
    assert.equal(facts.length, 4);
    assert(persisted.every((value) => value.cart === value.current && value.writes > 0));
    assert.deepEqual(renders, [4, 4, 4]);
    store.resumeCommerce();
    await Promise.resolve();
    assert.equal(facts.length, 4);
    events.applicationEvents.publish(events.APPLICATION_EVENTS.CART_CHANGED, {
      source: source === 'local' ? 'dummyjson' : 'local',
    });
    assert.deepEqual(renders, [4, 4, 4]);
    cleanups.forEach((off) => { off(); off(); });
    store.addToCart(id, 1);
    await Promise.resolve();
    assert.deepEqual(renders, [4, 4, 4]);
    offFact();
  });
});

test('Commerce events: shipping and payment facts never gate synchronous authoritative reads', async (context) => {
  const { store, events } = await createStore(context, undefined, { count: 1, value: 'local' });
  const facts = [];
  const names = [
    events.APPLICATION_EVENTS.SHIPPING_CHANGED, events.APPLICATION_EVENTS.PAYMENT_STATE_CHANGED,
  ];
  const offs = names.map((name) => events.applicationEvents.subscribe(
    name,
    (value) => { facts.push({ name, ...value }); },
  ));
  await store.initialize();
  store.initializeCheckoutPreferences();
  await Promise.resolve();
  assert.equal(facts.length, 0);
  store.setShippingMethod('express');
  assert.equal(store.getState().checkout.shippingMethodId, 'express');
  assert.equal(facts.length, 0);
  store.setShippingMethod('express');
  assert.throws(() => store.setShippingMethod('INVALID'));
  await Promise.resolve();
  assert.equal(facts.length, 1);
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const service = {
    async submitOrder(input, submissionId) {
      assert.equal(input.shippingMethodId, store.getState().checkout.shippingMethodId);
      await pending;
      return {
        submissionId, status: 'failed', orderId: null, order: null,
      };
    },
  };
  const request = store.submitPayment({
    source: 'local',
    items: [{ productId: 'P001', quantity: 1 }],
    shippingMethodId: store.getState().checkout.shippingMethodId,
    couponCode: null,
    expectedMoney: { currency: 'USD', fractionDigits: 2, minorUnits: 100 },
    payment: { method: 'card', outcome: 'failure' },
  }, '11111111-1111-4111-8111-111111111111', { service });
  assert.equal(store.getState().payment.status, 'processing');
  await Promise.resolve();
  assert.equal(facts.at(-1).status, 'processing');
  release();
  await request;
  assert.equal(facts.at(-1).status, 'failed');
  store.resetPayment();
  await Promise.resolve();
  assert.equal(facts.at(-1).status, 'idle');
  assert.deepEqual(facts.map(({ name }) => name), [
    events.APPLICATION_EVENTS.SHIPPING_CHANGED,
    events.APPLICATION_EVENTS.PAYMENT_STATE_CHANGED,
    events.APPLICATION_EVENTS.PAYMENT_STATE_CHANGED,
    events.APPLICATION_EVENTS.PAYMENT_STATE_CHANGED,
  ]);
  offs.forEach((off) => off());
});

test('Commerce events: hydration and resumed storage distinguish snapshots from actual mutations', async (context) => {
  const key = 'product-discovery.commerce.v3.local';
  const saved = {
    version: 3,
    source: 'local',
    cart: [{ productId: 'P001', quantity: 2, referenceUnitPriceMinor: 30000 }],
    wishlistIds: [],
    savedForLater: [],
  };
  const { store, commerce, events } = await createStore(
    context,
    undefined,
    { count: 1, value: 'local' },
    {},
    { saved: [[key, JSON.stringify(saved)]] },
  );
  const facts = [];
  const off = events.applicationEvents.subscribe(
    events.APPLICATION_EVENTS.CART_CHANGED,
    (value) => { facts.push(value); },
  );
  await store.initialize();
  assert.equal(store.getState().cart[0].quantity, 2);
  assert.equal(facts.length, 0);
  store.resumeCommerce();
  await Promise.resolve();
  assert.equal(facts.length, 0);
  saved.cart[0].quantity = 1;
  commerce.values.set(key, JSON.stringify(saved));
  store.resumeCommerce();
  assert.equal(store.getState().cart[0].quantity, 1);
  await Promise.resolve();
  assert.equal(facts.length, 1);
  off();
});

test('Commerce events: reentrant commits, async failures and late initial subscriptions remain safe', async (context) => {
  const { store, events, subscribeCommerceView } = await createStore(context, undefined, { count: 1, value: 'local' });
  await store.initialize();
  const diagnostics = context.mock.method(console, 'error', () => {});
  const facts = [];
  const seen = [];
  const offView = subscribeCommerceView((snapshot) => seen.push(snapshot.cart.length), ['cart']);
  const offBroken = subscribeCommerceView(async () => { throw new Error('PRIVATE'); }, ['cart']);
  const offFact = events.applicationEvents.subscribe(
    events.APPLICATION_EVENTS.CART_CHANGED,
    (value) => {
      facts.push(value);
      if (facts.length === 1) store.addToCart('P002', 1);
    },
  );
  store.addToCart('P001', 1);
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(facts.length, 2);
  assert.deepEqual(seen, [0, 1, 2]);
  let initial = 0;
  const offLate = subscribeCommerceView(() => { initial += 1; }, ['cart']);
  assert.equal(initial, 1);
  await Promise.resolve();
  assert.equal(initial, 1);
  assert(diagnostics.mock.calls.length > 0);
  assert(diagnostics.mock.calls.every(({ arguments: args }) => (
    args.every((value) => !String(value).includes('PRIVATE'))
  )));
  [offView, offBroken, offFact, offLate].forEach((off) => off());
});

test('Commerce events: SKU save, restoration and successful purchase reconciliation publish once', async (context) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const journal = new Map();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      sessionStorage: {
        getItem: (key) => journal.get(key) ?? null,
        setItem: (key, value) => journal.set(key, value),
      },
    },
  });
  try {
    const { store, events } = await skuStore(context);
    const facts = [];
    const off = events.applicationEvents.subscribe(
      events.APPLICATION_EVENTS.CART_CHANGED,
      (value) => { facts.push(value); },
    );
    await store.initialize();
    assert.throws(() => store.addToCart('item', 1, 'INVALID'));
    assert.equal(facts.length, 0);
    store.addToCart('item', 2, 'red-small');
    await Promise.resolve();
    store.addToCart('item', 1, 'blue-large');
    await Promise.resolve();
    store.moveCartItemToSaved('item', 'blue-large');
    await Promise.resolve();
    store.restoreSavedItem('item', 'blue-large');
    await Promise.resolve();
    const lines = [{ productId: 'item', variantId: 'red-small', quantity: 1 }];
    assert.equal(store.clearPurchasedCartOnce('commerce_order', lines), true);
    assert.equal(store.getState().cart.find((entry) => entry.variantId === 'red-small').quantity, 1);
    await Promise.resolve();
    assert.equal(facts.length, 5);
    assert.equal(store.clearPurchasedCartOnce('commerce_order', lines), true);
    await Promise.resolve();
    assert.equal(facts.length, 5);
    off();
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else delete globalThis.window;
  }
});

['timed_out', 'unknown', 'failed'].forEach((status) => {
  test(`Commerce events: payment ${status} recovery publishes status only`, async (context) => {
    const { store, events } = await createStore(context, undefined, { count: 1, value: 'local' });
    await store.initialize();
    const facts = [];
    const off = events.applicationEvents.subscribe(
      events.APPLICATION_EVENTS.PAYMENT_STATE_CHANGED,
      (value) => { facts.push(value); },
    );
    const submissionId = '11111111-1111-4111-8111-111111111111';
    const input = {
      source: 'local',
      items: [{ productId: 'P001', quantity: 1 }],
      shippingMethodId: 'standard',
      couponCode: null,
      expectedMoney: { currency: 'USD', fractionDigits: 2, minorUnits: 100 },
      payment: { method: 'card', outcome: 'failure' },
    };
    const service = {
      async submitOrder() {
        if (status === 'unknown') {
          throw Object.assign(new Error('PRIVATE'), { uncertain: true, code: 'PAYMENT_UNAVAILABLE' });
        }
        return {
          submissionId, status, orderId: null, order: null,
        };
      },
      async getSubmission() {
        return {
          submissionId, status: 'failed', orderId: null, order: null,
        };
      },
      async getOrder() {
        return { source: 'local', orderId: 'history-order' };
      },
    };
    await assert.rejects(store.submitPayment({ ...input, source: 'dummyjson' }, submissionId, { service }));
    await Promise.resolve();
    assert.equal(facts.length, 0);
    const request = store.submitPayment(input, submissionId, { service });
    if (status === 'unknown') await assert.rejects(request);
    else await request;
    await Promise.resolve();
    assert.deepEqual(facts.map((value) => value.status), ['processing', status]);
    await store.checkPaymentSubmission(submissionId, { service });
    await Promise.resolve();
    assert.equal(facts.at(-1).status, 'failed');
    const before = facts.length;
    await store.checkPaymentSubmission(submissionId, { service });
    await Promise.resolve();
    assert.equal(facts.length, before);
    await store.loadCompletedOrder('history-order', { service });
    await Promise.resolve();
    assert.equal(facts.at(-1).status, 'successful');
    assert(facts.every((value) => Object.keys(value).sort().join(',') === 'source,status'));
    assert(!Object.values(events.APPLICATION_EVENTS).some((name) => name === 'order.created'));
    off();
  });
});
