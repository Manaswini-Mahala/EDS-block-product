/* eslint-disable no-await-in-loop */
import pdpVariantFixture from './pdp-variant-fixture.js';
import { normalizeLocalCatalogue } from '../scripts/services/product-normalizer.js';
import { selectCartLines, cartPriceKey } from '../scripts/selectors/cart-selectors.js';
import { calculateOrderTotals, calculateDisplayTotals } from '../scripts/selectors/order-selectors.js';
import createCurrencyService from '../scripts/services/currency-service.js';

const originalFetch = window.fetch.bind(window);
const raw = pdpVariantFixture('item', window.location.origin);
const products = normalizeLocalCatalogue([raw], window.location.href);
const currency = createCurrencyService();
const quote = await currency.getRate('USD', 'USD');
const selected = [{ productId: 'item', variantId: 'blue-large', quantity: 1 }];
const canonical = calculateOrderTotals({ products, cart: selected }).totals;
const lines = selectCartLines({ products, cart: selected }, {
  status: 'ready',
  amounts: {},
  configurationAmounts: {
    [cartPriceKey('item', 'blue-large')]: currency.convertAmount(15, quote),
  },
});
const id = '77777777-7777-4777-8777-777777777777';
const orderId = '88888888-8888-4888-8888-888888888888';
const order = {
  orderId,
  orderReference: 'ORD-888888888888',
  source: 'local',
  completedAt: new Date().toISOString(),
  lines: lines.map((line) => ({
    productId: line.productId,
    variantId: line.variantId,
    name: line.product.name,
    variantLabel: line.selectionSummary,
    sku: line.product.sku,
    image: line.product.image,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    lineTotal: line.lineTotal,
  })),
  canonicalTotals: canonical,
  displayedTotals: calculateDisplayTotals(lines, canonical, quote, currency),
  shippingMethodId: 'standard',
  couponCode: null,
  paymentMethod: 'card',
  outcome: 'simulated',
};
const result = {
  submissionId: id, status: 'successful', orderId, updatedAt: Date.now(), order,
};
const requests = [];
const unexpected = [];
const storage = () => {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
};
Object.defineProperty(window, 'localStorage', { configurable: true, value: storage() });
Object.defineProperty(window, 'sessionStorage', { configurable: true, value: storage() });
window.fetch = async (input, options = {}) => {
  const url = new URL(input.url ?? input.href ?? input, window.location.href);
  if (url.pathname === '/data/products.json') return Response.json([raw]);
  if (url.origin === 'http://localhost:3002') {
    requests.push({ path: url.pathname, method: options.method ?? 'GET', body: options.body });
    if (url.pathname === '/v1/orders' && options.method === 'POST') {
      const request = JSON.parse(options.body);
      if (request.items.length !== 1 || request.items[0].productId !== 'item'
        || request.items[0].variantId !== 'blue-large' || request.items[0].quantity !== 1
        || request.expectedMoney.minorUnits !== order.displayedTotals.total.minorUnits
        || options.headers['Idempotency-Key'] !== id) {
        return Response.json({ code: 'ORDER_CHANGED' }, { status: 409 });
      }
      return Response.json(result);
    }
    if (url.pathname === `/v1/orders/${orderId}`) return Response.json(order);
    if (url.pathname === `/v1/submissions/${id}`) return Response.json(result);
    unexpected.push(url.href);
    throw new Error('Unsupported mock payment operation.');
  }
  if (url.origin !== window.location.origin) {
    unexpected.push(url.href);
    throw new Error('External requests are blocked.');
  }
  return originalFetch(input, options);
};
window.history.replaceState(null, '', '/product?productId=item&source=local');
const store = await import('../scripts/state/app-state.js');
const { default: decorate } = await import('../blocks/order-confirmation/order-confirmation.js');
const block = document.querySelector('.order-confirmation');
let passed = 0;
let failed = 0;
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
async function check(name, run) {
  const item = document.createElement('li');
  try {
    await run();
    passed += 1;
    item.textContent = `PASS: ${name}`;
  } catch (error) {
    failed += 1;
    item.textContent = `FAIL: ${name}: ${error.stack || error.message}`;
  }
  document.querySelector('#test-results').append(item);
}
await check('active mock submission keeps the exact SKU token and uses no payment network', async () => {
  await store.initialize();
  store.addToCart('item', 2, 'red-small');
  store.addToCart('item', 2, 'blue-large');
  const submitted = await store.submitPayment({
    source: 'local',
    items: selected,
    shippingMethodId: 'standard',
    couponCode: null,
    expectedMoney: order.displayedTotals.total,
    payment: { method: 'card', outcome: 'success' },
  }, id);
  assert(submitted.status === 'successful', 'Mock payment must complete.');
  assert(submitted.order.lines[0].variantId === 'blue-large', 'Keep the canonical token.');
  assert(requests.length === 1 && requests[0].method === 'POST', 'Exactly one intercepted POST.');
});
await check('confirmation renders the purchased SKU snapshot and preserves unrelated quantities', async () => {
  window.history.replaceState(null, '', `/local/order-confirmation?orderId=${orderId}`);
  decorate(block);
  const deadline = performance.now() + 5000;
  while (block.querySelector('.order-confirmation-status')?.dataset.state === 'loading') {
    if (performance.now() > deadline) throw new Error('Confirmation did not settle.');
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  assert(block.querySelector('.order-confirmation-status').dataset.state === 'confirmed', block.textContent);
  assert(block.textContent.includes('Color: Blue / Size: Large'), 'Render all configuration labels.');
  assert(block.textContent.includes('FIXTURE-B-L'), 'Render the trusted merchant SKU.');
  assert(
    block.querySelector('.order-confirmation-item-image').src.endsWith('/icons/cart.svg'),
    'Render the purchased SKU media.',
  );
  const remaining = store.getState().cart;
  assert(
    remaining.find((line) => line.variantId === 'red-small')?.quantity === 2,
    'Do not remove the other configuration.',
  );
  assert(
    remaining.find((line) => line.variantId === 'blue-large')?.quantity === 1,
    'Remove only the purchased quantity.',
  );
  assert(
    block.querySelector('.order-confirmation-shopping').getAttribute('href') === '/local/',
    'Continue Shopping uses the configured catalogue homepage.',
  );
});
await check('repeat confirmation remains idempotent and all fixture storage is isolated', async () => {
  const before = JSON.stringify(store.getState().cart);
  decorate(block);
  assert(store.clearPurchasedCartOnce(orderId, order.lines), 'Journal replay should succeed.');
  assert(JSON.stringify(store.getState().cart) === before, 'Do not clear purchased quantities twice.');
  assert(unexpected.length === 0, 'No hosted/backend/provider network calls.');
  assert(requests.filter((request) => request.method === 'POST').length === 1, 'Never repeat payment.');
  assert(
    JSON.parse(window.localStorage.getItem('product-discovery.commerce.v3.local')).cart.length === 2,
    'Persist only to this fixture storage.',
  );
});
document.title = `${passed} passed, ${failed} failed`;
