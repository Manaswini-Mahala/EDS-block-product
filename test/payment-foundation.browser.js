/* eslint-disable no-await-in-loop, no-restricted-syntax */
import * as store from '../scripts/state/app-state.js';
import getOrderContext from '../scripts/controllers/order-context.js';
import { getDiscoveryPricing } from '../scripts/controllers/product-discovery-context.js';
import createPaymentService from '../scripts/services/payment-service.js';
import decorateContact from '../blocks/contact-information/contact-information.js';
import decorateAddress from '../blocks/delivery-address/delivery-address.js';
import decorateShipping from '../blocks/shipping-method/shipping-method.js';
import decorateSummary from '../blocks/order-summary/order-summary.js';

const parameters = new URLSearchParams(window.location.search);
const source = parameters.get('source') === 'dummyjson' ? 'dummyjson' : 'local';
const recovered = parameters.get('recovered') === '1';
const originalFetch = window.fetch.bind(window);
const calls = [];
const unexpected = [];
let assertions = 0;
let quoteNumber = 0;
let backendStatus = recovered ? 'Successful' : 'Pending';
let backendVersion = 1;
let mismatch = false;
let authExpired = false;
let sessions = 0;
const attemptId = '11111111-1111-4111-8111-111111111111';
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json' },
});
function assert(condition, message) {
  assertions += 1;
  if (!condition) throw new Error(message);
}
function storage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    values,
  };
}
const local = storage();
const sessionStorageFixture = storage();
Object.defineProperty(window, 'localStorage', { configurable: true, value: local });
Object.defineProperty(window, 'sessionStorage', { configurable: true, value: sessionStorageFixture });
document.querySelector('meta[name="custom-meta-value"]').content = source;
window.history.replaceState(null, '', source === 'local' ? '/local/checkout' : '/checkout');
window.hlx = { ...window.hlx, codeBasePath: '' };
window.fetch = async (input, init) => {
  const url = new URL(input.url ?? input.href ?? input, window.location.href);
  if (url.pathname === '/index.plain.html') return new Response('<div class="product-listing"><div><div>Currency</div><div>USD</div></div></div>', { headers: { 'Content-Type': 'text/html' } });
  if (url.pathname === '/data/products.json' || url.hostname === 'dummyjson.com') {
    const product = { price: 100, stock: 10, sourceCurrency: 'USD' };
    return json(source === 'local' ? [{ ...product, id: 'item', name: 'Fictional Product' }]
      : {
        products: [{ ...product, id: 1, title: 'Fictional Product' }], total: 1, skip: 0, limit: 1,
      });
  }
  if (url.pathname === '/data/product-enrichment.json') return json({ local: {}, dummyjson: {} });
  if (url.origin !== window.location.origin) {
    unexpected.push(url.origin);
    throw new Error('Unintended network request blocked.');
  }
  return originalFetch(input, init);
};

function attempt(status = backendStatus) {
  const verified = status === 'Successful';
  return {
    attemptId,
    kind: 'razorpay-test',
    checkoutId: 'fictional-checkout',
    source,
    quoteId: 'fictional-quote-1',
    money: { currency: 'USD', fractionDigits: 2, minorUnits: 11800 },
    status,
    version: backendVersion,
    createdAt: 1,
    updatedAt: backendVersion,
    quoteExpiresAt: Date.now() + 100000,
    quoteExpired: false,
    localTimeoutReason: null,
    providerOrderStatus: verified ? 'paid' : null,
    paymentVerified: verified,
    reconciliationRequired: !verified,
    retryAllowed: false,
    nextReconciliationAt: 0,
    successfulAttemptId: verified ? attemptId : null,
    paymentAuthorization: null,
    provider: { orderId: 'order_fictional', keyId: 'rzp_test_fictional' },
  };
}
function checkout() {
  return {
    checkoutId: 'fictional-checkout',
    lifecycle: 'open',
    version: 1,
    predecessorId: null,
    createdAt: 1,
    completedAt: null,
    canComplete: false,
    canClose: true,
    replacementAvailable: false,
    paymentBlocked: false,
    manualReviewRequired: false,
    attempts: [],
  };
}
async function paymentFetch(url, init) {
  calls.push({ path: new URL(url).pathname, method: init.method, body: init.body });
  const path = new URL(url).pathname;
  if (path === '/v1/session') {
    sessions += 1;
    const foreign = {
      ...attempt('Timed out'),
      source: source === 'local' ? 'dummyjson' : 'local',
      attemptId: '22222222-2222-4222-8222-222222222222',
      checkoutId: 'historical-checkout',
    };
    return json({
      token: 'b'.repeat(64),
      expiresAt: Date.now() + 100000,
      checkoutId: 'fictional-checkout',
      checkout: checkout(),
      singleUserLocalTest: true,
      attempts: [attempt(), foreign],
    });
  }
  if (authExpired) { authExpired = false; return json({ code: 'SESSION_EXPIRED' }, 401); }
  if (path === '/v1/quotes') {
    quoteNumber += 1;
    const { display } = getOrderContext(document).getSnapshot().order;
    const money = mismatch
      ? { ...display.total, minorUnits: display.total.minorUnits + 1 } : display.total;
    return json({
      quoteId: `fictional-quote-${quoteNumber}`,
      checkoutId: 'fictional-checkout',
      source,
      revision: 'a'.repeat(64),
      money,
      breakdown: { ...display, total: money },
      expiresAt: Date.now() + 100000,
    });
  }
  if (path === '/v1/checkouts') return json({ checkouts: [checkout()], nextCursor: null });
  return json(attempt());
}

function authored(name, key, reference) {
  const block = document.createElement('div');
  block.className = name;
  if (key) {
    [['Heading', name], ['Description', 'Fictional fixture'], ['Schema version', '1']].forEach(([title, text]) => {
      const row = document.createElement('div');
      const label = document.createElement('div');
      const value = document.createElement('div');
      label.textContent = title; value.textContent = text;
      row.append(label, value); block.append(row);
    });
    const row = document.createElement('div');
    const label = document.createElement('div');
    const value = document.createElement('div');
    const anchor = document.createElement('a');
    label.textContent = key; anchor.href = reference; anchor.textContent = key;
    value.append(anchor); row.append(label, value); block.append(row);
  }
  document.querySelector('main').append(block);
  return block;
}
async function waitFor(check) {
  const deadline = performance.now() + 10000;
  while (!check()) {
    if (performance.now() > deadline) throw new Error('Fixture readiness timed out.');
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
}
async function rejects(action, code) {
  try { await action(); } catch (error) { assert(error.code === code, `${code}: ${error.code}`); return; }
  throw new Error(`Expected ${code}`);
}
async function run() {
  await decorateContact(authored('contact-information', 'Fields', '/test/fixtures/forms-da-contact.json'));
  await decorateAddress(authored('delivery-address', 'Fields', '/test/fixtures/forms-da-address.json'));
  await decorateShipping(authored('shipping-method', 'Methods', '/test/fixtures/shipping-da-presentation.json'));
  decorateSummary(authored('order-summary'));
  await waitFor(() => store.getContactSchema() && store.getDeliveryAddressSchema()
    && store.getState().status === 'ready');
  store.addToCart(source === 'local' ? 'item' : '1', 1);
  store.setContactDetails({
    firstName: 'Fictional', lastName: 'Person', email: 'fictional@example.test', dialCountry: 'IN', mobile: '9876543210',
  });
  store.setDeliveryAddressDetails({ addressLine1: '12 Fictional Road', postalCode: '560001', country: 'IN' });
  store.setDeliveryAddressDetails({ state: 'IN-KA' });
  store.setDeliveryAddressDetails({ city: 'IN-KA-BLR' });
  const context = getOrderContext(document);
  await waitFor(() => context.getSnapshot().checkout.validationReady);
  assert(calls.length === 0, 'Existing blocks issue zero payment requests');
  const off = context.subscribe(() => {});
  const service = createPaymentService({ fetchImpl: paymentFetch });
  await context.initializePayment(service);
  assert(sessions === 1, 'Explicit session initialization');
  assert(context.getSnapshot().payment.otherSourceUnresolved, 'Cross-source unresolved protection retained');
  assert(context.getSnapshot().payment.currentCartAttemptId === null, 'Recovery never associates by source and Money');
  await rejects(() => context.executePayment(
    'createCheckout',
    { previousCheckoutId: 'historical-checkout' },
    { operationId: 'blocked-by-other-source' },
  ), 'RECOVERY_REQUIRED');
  if (recovered) {
    assert(store.getState().payment.attempts[attemptId].status === 'Successful', 'Fresh document recovers verified outcome');
    assert(calls.length === 1 && calls[0].path === '/v1/session', 'Fresh-document recovery performs zero transaction mutations');
    off(); service.dispose();
    return {
      source, recovered, assertions, sessions, unexpected, paymentRequests: calls.length,
    };
  }
  const protectedState = () => JSON.stringify(['cart', 'wishlistIds', 'checkout', 'checkoutDetails', 'checkoutDraft']
    .map((key) => store.getState()[key]));
  const before = protectedState();
  const storageBefore = JSON.stringify([...local.values, ...sessionStorageFixture.values]);
  await context.preparePaymentReview();
  const { quote } = store.getState().payment;
  assert(!store.getState().payment.review.accepted, 'Preparation does not accept review');
  context.acceptPaymentReview(quote.quoteId);
  assert(store.getState().payment.review.accepted, 'Explicit exact-Money review acceptance');
  store.setContactDetails({ email: 'changed@example.test' });
  assert(store.getState().payment.review === null, 'Customer edits invalidate review');
  store.setContactDetails({ email: 'fictional@example.test' });
  mismatch = true;
  await rejects(() => context.preparePaymentReview(), 'REVIEW_REQUIRED');
  mismatch = false;
  await context.preparePaymentReview();
  getDiscoveryPricing(document).refresh();
  await rejects(() => context.acceptPaymentReview(store.getState().payment.quote.quoteId), 'REVIEW_REQUIRED');
  await waitFor(() => context.getSnapshot().order.canProceed);
  const states = ['Pending', 'Processing', 'Failed', 'Cancelled', 'Timed out', 'Successful'];
  for (const status of states) {
    backendStatus = status; backendVersion += 1;
    await context.executePayment('getAttempt', { attemptId });
    assert(store.getState().payment.attempts[attemptId].status === status, `Backend ${status} preserved`);
  }
  assert(before === protectedState(), 'Every outcome including success preserves Checkout and commerce');
  assert(storageBefore === JSON.stringify([...local.values, ...sessionStorageFixture.values]), 'Payment outcomes never change storage');
  authExpired = true;
  await context.executePayment('getAttempt', { attemptId });
  assert(sessions === 2, 'One bounded session renewal');
  await context.executePayment('history', {});
  const count = calls.length;
  await store.initializePayment();
  assert(calls.length === count + 1 && calls.at(-1).path === '/v1/session', 'Recovery performs only session/read work');
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  await waitFor(() => sessions === 4);
  assert(!calls.some((entry) => /resume|reconcile|cancel|complete|\/v1\/attempts$/.test(entry.path)), 'No implicit transaction mutations');
  assert(context.getSnapshot().route.step === 'checkout', 'Foundation never performs Payment navigation');
  assert(!JSON.stringify(store.getState().payment).includes('b'.repeat(64)), 'No capability in State');
  assert(unexpected.length === 0, 'Zero backend/provider requests escape fixture');
  off(); service.dispose();
  return {
    source, assertions, sessions, unexpected, paymentRequests: calls.length,
  };
}
window.paymentFoundationResult = run().then((result) => {
  document.getElementById('result').textContent = JSON.stringify(result);
  document.body.dataset.result = 'passed';
  return result;
}, (error) => {
  document.getElementById('result').textContent = error.stack;
  document.body.dataset.result = 'failed';
  return { error: error.message, assertions, source };
});
