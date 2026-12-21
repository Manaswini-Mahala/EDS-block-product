import * as store from '../scripts/state/app-state.js';
import getOrderContext from '../scripts/controllers/order-context.js';
import loadConfiguration from '../scripts/forms/loader.js';
import { dialCountryOptions } from '../scripts/config/countries.js';
import { addressOptionProviders } from '../scripts/config/address-geography.js';
import { currencyRateCache } from '../scripts/services/currency-rate-cache.js';
import seedHistoricalWishlist from './commerce-guest-fixtures.js';

const parameters = new URLSearchParams(window.location.search);
const source = parameters.get('source') ?? (window.location.pathname.startsWith('/local/') ? 'local' : 'dummyjson');
const scenario = parameters.get('scenario')
  ?? new URLSearchParams(window.location.hash.slice(1)).get('scenario') ?? '';
const replacementScenario = scenario === 'replacement' || parameters.get('replacement') === '1';
document.querySelector('meta[name="custom-meta-value"]').content = source;
if (!window.location.pathname.includes('order-confirmation')) {
  window.history.replaceState(null, '', source === 'local' ? '/local/payment' : '/payment');
}
const originalFetch = window.fetch.bind(window);
const fixture = {
  calls: [],
  unexpected: [],
  status: 'Pending',
  version: 1,
  created: false,
  mismatch: false,
  unavailable: false,
  quote: null,
  replaced: false,
  lateCaptured: false,
  options: null,
  opened: 0,
  fxRate: 90,
  fxFailure: false,
  fxRequests: 0,
  quoteVersion: 0,
  currentAttempt: null,
  retryAllowed: false,
  authorization: null,
  qrFailure: false,
  loseResponse: false,
  upiCount: 0,
  codCount: 0,
  cardCount: 0,
  completed: false,
  completedOrder: null,
  completedAt: null,
  completedCheckoutId: null,
  completeCount: 0,
};
window.paymentFixture = fixture;
if (scenario.startsWith('upi') || scenario.startsWith('cod') || scenario.startsWith('billing')
  || scenario.startsWith('mockapi')) {
  currencyRateCache.loadRates = async () => {
    fixture.fxRequests += 1;
    return ['INR', 'EUR', 'GBP'].map((target) => ({
      base: 'USD',
      target,
      rate: fixture.fxRate,
      provider: 'frankfurter',
      asOf: new Date().toISOString().slice(0, 10),
      fetchedAt: Date.now(),
      expiresAt: Date.now() + 86400000,
    }));
  };
}
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json' },
});
function attempt() {
  const verified = fixture.status === 'Successful';
  return {
    attemptId: '11111111-1111-4111-8111-111111111111',
    kind: 'razorpay-test',
    checkoutId: 'fictional-checkout',
    source,
    quoteId: replacementScenario ? 'fictional-quote-1'
      : fixture.quote?.quoteId ?? 'fictional-quote-1',
    money: replacementScenario ? { currency: 'USD', fractionDigits: 2, minorUnits: 9000 }
      : fixture.quote?.money ?? { currency: 'USD', fractionDigits: 2, minorUnits: 11800 },
    status: fixture.status,
    version: fixture.version,
    createdAt: 1,
    updatedAt: fixture.version,
    quoteExpiresAt: Date.now() + 100000,
    quoteExpired: false,
    localTimeoutReason: null,
    providerOrderStatus: verified ? 'paid' : null,
    paymentVerified: verified,
    reconciliationRequired: ['Processing', 'Timed out'].includes(fixture.status),
    retryAllowed: fixture.retryAllowed,
    nextReconciliationAt: 0,
    successfulAttemptId: verified ? '11111111-1111-4111-8111-111111111111' : null,
    paymentAuthorization: fixture.authorization,
    provider: { orderId: 'order_fictional', keyId: 'rzp_test_fictional' },
  };
}
function checkout(id = fixture.replaced ? 'fictional-successor' : 'fictional-checkout') {
  const historical = id === 'fictional-checkout';
  const completed = fixture.completed && fixture.completedCheckoutId === id;
  const latest = fixture.currentAttempt ?? (fixture.created ? attempt() : null);
  let lifecycle = 'open';
  if (completed) lifecycle = 'completed';
  else if (historical && fixture.replaced) lifecycle = 'replaced';
  return {
    checkoutId: id,
    lifecycle,
    version: completed || (historical && fixture.replaced) ? 2 : 1,
    predecessorId: historical ? null : 'fictional-checkout',
    createdAt: 1,
    completedAt: completed ? fixture.completedAt : null,
    canComplete: !completed && latest?.status === 'Successful'
      && latest.successfulAttemptId === latest.attemptId
      && (latest.kind === 'razorpay-test' ? latest.paymentVerified : !latest.paymentVerified),
    canClose: !completed && (!historical || !fixture.created) && !fixture.currentAttempt,
    replacementAvailable: replacementScenario && !fixture.replaced,
    paymentBlocked: fixture.lateCaptured,
    manualReviewRequired: fixture.lateCaptured,
    attempts: historical && fixture.created
      ? [attempt()] : [fixture.currentAttempt].filter(Boolean),
    ...(completed ? { completedOrder: fixture.completedOrder } : {}),
  };
}
function makeCompletedOrder(checkoutId) {
  const snapshot = getOrderContext(document).getSnapshot().order;
  const latest = fixture.currentAttempt ?? attempt();
  return {
    checkoutId,
    orderReference: `ORD-${checkoutId.toUpperCase()}`,
    source,
    completedAt: new Date(fixture.completedAt).toISOString(),
    lines: snapshot.cart.lines.map((line) => ({
      productId: line.productId,
      name: line.product.name,
      image: scenario.includes('partial') ? null : (line.product.image ?? null),
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      lineTotal: line.lineTotal,
    })),
    canonicalTotals: snapshot.calculation.totals,
    displayedTotals: snapshot.display,
    shippingMethodId: store.getState().checkout.shippingMethodId,
    couponCode: store.getState().checkout.appliedCoupon?.definition.code ?? null,
    paymentMethod: latest.kind,
    paymentVerified: latest.paymentVerified,
  };
}
window.paymentSDKDouble = class FictionalCheckout {
  constructor(options) {
    if (fixture.sdkUnavailable) throw new Error('Fictional SDK unavailable');
    fixture.options = options;
    this.on = (name, callback) => { fixture.failure = callback; };
    this.open = () => { fixture.opened += 1; };
    this.close = () => { fixture.closed = true; };
  }
};
window.Razorpay = window.paymentSDKDouble;
const checkoutDocument = `<!doctype html><html lang="en"><head>
  <meta name="custom-meta-key" content="product-source">
  <meta name="custom-meta-value" content="${source}">
</head><body><main>
  <div class="contact-information">
    <div><div>Heading</div><div>Contact Information</div></div>
    <div><div>Description</div><div>Your contact details.</div></div>
    <div><div>Schema version</div><div>1</div></div>
    <div><div>Fields</div><div><a href="/test/fixtures/forms-da-contact.json">Fields</a></div></div>
  </div>
  <div class="delivery-address">
    <div><div>Heading</div><div>Delivery Address</div></div>
    <div><div>Description</div><div>Your delivery details.</div></div>
    <div><div>Schema version</div><div>1</div></div>
    <div><div>Fields</div><div><a href="/test/fixtures/forms-da-address.json">Fields</a></div></div>
  </div>
  <div class="shipping-method">
    <div><div>Heading</div><div>Shipping Method</div></div>
    <div><div>Description</div><div>Your delivery method.</div></div>
    <div><div>Schema version</div><div>1</div></div>
    <div><div>Methods</div><div><a href="/test/fixtures/shipping-da-presentation.json">Methods</a></div></div>
  </div>
</main></body></html>`;
window.fetch = async (input, init = {}) => {
  const url = new URL(input.url ?? input.href ?? input, window.location.href);
  if (['/checkout', '/local/checkout'].includes(url.pathname)) {
    return new Response(checkoutDocument, { headers: { 'Content-Type': 'text/html' } });
  }
  if ((scenario === 'fx' || scenario.startsWith('upi') || scenario.startsWith('cod')
    || scenario.startsWith('billing') || scenario.startsWith('mockapi'))
    && url.pathname === '/index.plain.html') {
    let target = scenario === 'upi-usd' ? 'USD' : 'INR';
    if (scenario.startsWith('cod')) target = source === 'local' ? 'USD' : 'GBP';
    return new Response(`<div class="product-listing"><div><div>Currency</div><div>${target}</div></div></div>`, {
      headers: { 'Content-Type': 'text/html', 'Cache-Control': 'max-age=3600' },
    });
  }
  if (url.pathname === '/data/products.json' || url.hostname === 'dummyjson.com') {
    const product = { price: 100, stock: 10, image: `${window.location.origin}/icons/laptop.svg` };
    return json(source === 'local' ? [{ ...product, id: 'item', name: 'Fictional Laptop' }]
      : {
        products: [{
          ...product, id: 1, title: 'Fictional Laptop', thumbnail: product.image,
        }],
        total: 1,
        skip: 0,
        limit: 1,
      });
  }
  if (url.pathname === '/data/product-enrichment.json') return json({ local: {}, dummyjson: {} });
  if (url.origin === 'http://localhost:3002') {
    if (init.body && /billing|Independent/.test(init.body)) throw new Error('Customer billing escaped.');
    if (init.body && /4242 4242 4242 4242|TEST USER|"cvv"|"expiry"/.test(init.body)) {
      throw new Error('Fictional Card fields escaped the browser.');
    }
    fixture.calls.push({ path: url.pathname, method: init.method, key: init.headers?.['Idempotency-Key'] });
    if (fixture.unavailable) throw new Error('Fictional backend unavailable');
    if (url.pathname === '/v1/session') {
      let checkoutId = null;
      if (!fixture.completed) {
        checkoutId = fixture.replaced ? 'fictional-successor' : 'fictional-checkout';
      }
      return json({
        token: 'b'.repeat(64),
        expiresAt: Date.now() + 100000,
        checkoutId,
        checkout: fixture.completed ? null : checkout(),
        singleUserLocalTest: true,
        attempts: [...(fixture.created ? [attempt()] : []),
          ...[fixture.currentAttempt].filter(Boolean)],
      });
    }
    if (url.pathname === '/v1/upi/qr') {
      if (fixture.qrFailure) return json({ code: 'QR_UNAVAILABLE' }, 502);
      return json({ imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=' });
    }
    if (url.pathname === '/v1/attempts'
      && ['card-simulated', 'upi-simulated', 'cod-simulated'].includes(JSON.parse(init.body).kind)) {
      const inputValue = JSON.parse(init.body);
      const card = inputValue.kind === 'card-simulated';
      const cod = inputValue.kind === 'cod-simulated';
      if (cod) fixture.codCount += 1;
      else if (card) fixture.cardCount += 1;
      else fixture.upiCount += 1;
      const id = crypto.randomUUID();
      let outcome;
      if (cod) outcome = inputValue.cod.contactCheck === 'pass' ? 'success' : 'failure';
      else if (card) outcome = inputValue.card.outcome;
      else outcome = inputValue.upi.outcome;
      const successful = outcome === 'success';
      let localTimeoutReason = null;
      if (outcome === 'timeout') {
        localTimeoutReason = card ? 'MOCKAPI_SIMULATED_TIMEOUT' : 'UPI_SIMULATED_TIMEOUT';
      }
      fixture.currentAttempt = {
        ...attempt(),
        attemptId: id,
        kind: inputValue.kind,
        quoteId: inputValue.quoteId,
        money: inputValue.expectedMoney,
        status: { success: 'Successful', failure: 'Failed', timeout: 'Timed out' }[outcome],
        provider: null,
        paymentVerified: false,
        providerOrderStatus: null,
        paymentAuthorization: null,
        successfulAttemptId: successful ? id : null,
        localTimeoutReason,
        reconciliationRequired: false,
        retryAllowed: !successful,
      };
      if (fixture.loseResponse) throw new Error('Fictional lost local response');
      return json(fixture.currentAttempt);
    }
    if (url.pathname === '/v1/checkouts') {
      if (!replacementScenario || !JSON.parse(init.body).replacement?.acknowledged) {
        return json({ code: 'REPLACEMENT_BLOCKED' }, 409);
      }
      fixture.replaced = true;
      return json(checkout());
    }
    const completeMatch = url.pathname.match(/^\/v1\/checkouts\/([^/]+)\/complete$/);
    if (completeMatch) {
      const checkoutId = completeMatch[1];
      if (!fixture.completed) {
        if (!checkout(checkoutId).canComplete) return json({ code: 'PAYMENT_BLOCKED' }, 409);
        fixture.completedAt = Date.now();
        fixture.completedCheckoutId = checkoutId;
        fixture.completedOrder = makeCompletedOrder(checkoutId);
        fixture.completed = true;
        fixture.completeCount += 1;
        if (scenario.includes('partial')) {
          const productId = source === 'local' ? 'item' : '1';
          store.setCartQuantity(productId, 5);
        }
        sessionStorage.setItem('order-confirmation-fixture', JSON.stringify({
          checkout: checkout(checkoutId),
          calls: fixture.calls,
          completeCount: fixture.completeCount,
          commerceBeforeCompletion: localStorage.getItem(`product-discovery.commerce.v2.${source}`),
        }));
      }
      return json(checkout(checkoutId));
    }
    if (url.pathname.startsWith('/v1/checkouts/')) return json(checkout(url.pathname.split('/').pop()));
    if (url.pathname === '/v1/quotes') {
      const { display } = getOrderContext(document).getSnapshot().order;
      const money = fixture.mismatch
        ? { ...display.total, minorUnits: display.total.minorUnits + 1 } : display.total;
      fixture.quoteVersion += 1;
      let quoteId = fixture.replaced ? 'fictional-quote-2' : 'fictional-quote-1';
      if (scenario === 'fx') quoteId = `fictional-fx-quote-${fixture.quoteVersion}`;
      fixture.quote = {
        quoteId,
        checkoutId: fixture.replaced ? 'fictional-successor' : 'fictional-checkout',
        source,
        revision: 'a'.repeat(64),
        money,
        breakdown: { ...display, total: money },
        expiresAt: Date.now() + 100000,
      };
      return json(fixture.quote);
    }
    if (scenario === 'replacement' && url.pathname.endsWith('/reconcile')) {
      fixture.status = 'Successful'; fixture.version += 1; fixture.lateCaptured = true;
      return json(attempt());
    }
    if (fixture.currentAttempt && url.pathname.includes(fixture.currentAttempt.attemptId)) {
      fixture.currentAttempt = {
        ...fixture.currentAttempt, version: fixture.currentAttempt.version + 1,
      };
      return json(fixture.currentAttempt);
    }
    if (fixture.replaced && url.pathname === '/v1/attempts') {
      fixture.currentAttempt = {
        ...attempt(),
        attemptId: '22222222-2222-4222-8222-222222222222',
        checkoutId: 'fictional-successor',
        quoteId: fixture.quote.quoteId,
        money: fixture.quote.money,
        status: 'Pending',
        reconciliationRequired: false,
        provider: { orderId: 'order_fictionalSuccessor', keyId: 'rzp_test_fictional' },
      };
      return json(fixture.currentAttempt);
    }
    if (url.pathname.endsWith('/verify')) { fixture.status = 'Successful'; fixture.version += 1; }
    if (url.pathname.endsWith('/resume')) {
      fixture.status = 'Pending'; fixture.version += 1; fixture.retryAllowed = false;
      fixture.authorization = {
        authorizationId: 'fictional-authorization',
        freshQuoteId: JSON.parse(init.body).quoteId,
        expiresAt: Date.now() + 100000,
        status: 'ready',
      };
    }
    if (url.pathname.endsWith('/cancel')) fixture.version += 1;
    fixture.created = true;
    return json(attempt());
  }
  if (url.origin !== window.location.origin) {
    fixture.unexpected.push(url.href);
    throw new Error('External request blocked by fictional fixture.');
  }
  return originalFetch(input, init);
};

async function run() {
  const authoredBilling = document.querySelector('.delivery-address');
  if (scenario === 'billing-missing') authoredBilling.remove();
  if (scenario === 'billing-duplicate') authoredBilling.after(authoredBilling.cloneNode(true));
  if (scenario === 'billing-invalid') {
    authoredBilling.append(authoredBilling.firstElementChild.cloneNode(true));
  }
  if (scenario === 'billing-unknown') authoredBilling.firstElementChild.lastElementChild.textContent = 'other';
  await store.initialize();
  if ((scenario.startsWith('upi') || scenario.startsWith('mockapi')) && scenario !== 'upi-usd') {
    store.setCurrency('INR');
  }
  if (scenario === 'upi-blocked') { fixture.created = true; fixture.status = 'Timed out'; }
  if (scenario === 'cod-card-blocked') { fixture.created = true; fixture.status = 'Timed out'; }
  if (scenario === 'cod-upi-blocked') {
    fixture.currentAttempt = {
      ...attempt(),
      kind: 'upi-simulated',
      status: 'Timed out',
      money: { currency: 'INR', fractionDigits: 2, minorUnits: 11800 },
      provider: null,
      reconciliationRequired: true,
      retryAllowed: false,
    };
  }
  if (scenario.startsWith('successor-')) {
    fixture.replaced = true;
    fixture.created = true;
    fixture.status = 'Timed out';
    if (scenario === 'successor-unresolved') {
      fixture.currentAttempt = {
        ...attempt(),
        attemptId: '22222222-2222-4222-8222-222222222222',
        checkoutId: 'fictional-successor',
        quoteId: 'fictional-quote-2',
        provider: null,
        localTimeoutReason: 'CREATE_OUTCOME_UNKNOWN',
      };
    }
  }
  if (parameters.get('seed') !== '0') {
    const owner = Symbol('Fictional seed');
    store.initializeCheckoutDraft();
    store.initializeContactDetails(await loadConfiguration('/test/fixtures/forms-da-contact.json', {
      optionProviders: dialCountryOptions,
    }), owner);
    store.initializeDeliveryAddressDetails(await loadConfiguration('/test/fixtures/forms-da-address.json', {
      optionProviders: addressOptionProviders,
    }), owner);
    const productId = source === 'local' ? 'item' : '1';
    store.addToCart(productId, 1);
    if (scenario.includes('order-confirmation')) {
      store.setCartQuantity(productId, 3);
      seedHistoricalWishlist(store, window.localStorage, [productId]);
    }
    store.setContactDetails({
      firstName: 'Fictional', lastName: 'Person', email: 'fiction@example.test', dialCountry: 'IN', mobile: '9876543210',
    });
    store.setDeliveryAddressDetails({ addressLine1: '12 Fictional Road', country: 'IN', postalCode: '560001' });
    store.setDeliveryAddressDetails({ state: 'IN-KA' });
    store.setDeliveryAddressDetails({ city: 'IN-KA-BLR' });
    if (scenario.includes('order-confirmation')) {
      store.setCartQuantity(productId, 3);
      seedHistoricalWishlist(store, window.localStorage, [productId]);
    }
    store.releaseContactDetails(owner); store.releaseDeliveryAddressDetails(owner);
  }
  if (scenario === 'fx') {
    store.initializeCheckoutPreferences();
    store.setShippingMethod('express');
    await store.applyCoupon('COUPON');
  }
  if (scenario === 'historical') { fixture.created = true; fixture.status = 'Successful'; }
  if (replacementScenario) { fixture.created = true; fixture.status = 'Timed out'; }
  await import('../scripts/scripts.js');
  if (scenario.includes('order-confirmation') && parameters.get('seed') !== '0') {
    const productId = source === 'local' ? 'item' : '1';
    seedHistoricalWishlist(store, window.localStorage, [productId]);
  }
  document.body.dataset.fixture = 'ready';
}
window.paymentBrowserResult = run().catch((error) => {
  document.body.dataset.fixture = 'failed';
  document.body.dataset.error = error.message;
});
