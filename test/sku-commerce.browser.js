/* eslint-disable no-await-in-loop */
import pdpVariantFixture from './pdp-variant-fixture.js';

const raw = pdpVariantFixture('item');
const originalFetch = window.fetch.bind(window);
const values = new Map();
const unexpected = [];
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  },
});
window.history.replaceState(null, '', '/product?productId=item&source=local');
window.fetch = async (input, options) => {
  const url = new URL(input.url ?? input.href ?? input, window.location.href);
  if (url.pathname === '/data/products.json') return Response.json([raw]);
  if (url.pathname === '/index.plain.html') {
    return new Response(
      '<div class="product-listing"><div><div>Currency</div><div>USD</div></div></div>',
      { headers: { 'Content-Type': 'text/html', 'Cache-Control': 'max-age=3600' } },
    );
  }
  if (url.origin !== window.location.origin) {
    unexpected.push(url.href);
    throw new Error('External requests are not permitted in the synthetic fixture.');
  }
  return originalFetch(input, options);
};

function assert(condition, message = 'Assertion failed') {
  if (!condition) throw new Error(message);
}

async function waitFor(condition) {
  const deadline = performance.now() + 5000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error('Timed out waiting for SKU commerce.');
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
}

const store = await import('../scripts/state/app-state.js');
const { getDiscoveryPricing } = await import('../scripts/controllers/product-discovery-context.js');
const { default: information } = await import('../blocks/product-information/product-information.js');
const { default: actions } = await import('../blocks/product-actions/product-actions.js');
const { default: cart } = await import('../blocks/shopping-cart/shopping-cart.js');
const { default: summary } = await import('../blocks/order-summary/order-summary.js');
const { default: getOrderContext } = await import('../scripts/controllers/order-context.js');
const { canPurchaseProduct } = await import('../scripts/selectors/cart-selectors.js');
const { readProductRoute } = await import('../scripts/utils/product-navigation.js');
const find = (selector) => document.querySelector(selector);
const add = () => find('.product-actions-add').click();
const choose = (id) => find(`.swatch-input[value="${id}"]`).click();
const row = (id) => find(`.shopping-cart-product-link[href*="skuId=${id}"]`)?.closest('li');
let passed = 0;
let failed = 0;

async function check(name, run) {
  const result = document.createElement('li');
  try {
    await run();
    passed += 1;
    result.textContent = `PASS: ${name}`;
  } catch (error) {
    failed += 1;
    result.textContent = `FAIL: ${name}: ${error.stack || error.message}`;
  }
  find('#test-results').append(result);
}

await check('PDP stores explicit defaults and separate SKUs; sparse selections cannot purchase', async () => {
  await store.initialize();
  assert(canPurchaseProduct(store.getState().products[0]), 'Test-only import map enables this isolated module graph');
  information(find('.product-information'));
  actions(find('.product-actions'));
  await waitFor(() => !find('.product-actions-add').disabled);
  window.history.replaceState(null, '', '/local/cart');
  cart(find('.shopping-cart'));
  add();
  assert(store.getState().cart[0].variantId === 'red-small');
  choose('blue');
  assert(find('.product-actions-add').disabled);
  assert(find('.product-information-price').textContent === 'Price unavailable');
  choose('large');
  add();
  add();
  assert(store.getState().cart.length === 2);
  assert(store.getState().cart[1].quantity === 2);
  assert(find('.product-actions-add').disabled, 'Independent blue stock is exhausted');
  choose('red');
  choose('small');
  assert(!find('.product-actions-add').disabled, 'Red retains independent capacity');
});

await check('Cart prices, summaries, exact PDP links and Save for Later share SKU identity', async () => {
  await waitFor(() => getDiscoveryPricing(document).getSnapshot().status === 'ready');
  await waitFor(() => row('blue-large') && row('red-small'));
  const red = row('red-small');
  const blue = row('blue-large');
  assert(red.textContent.includes('Color: Red / Size: Small'));
  assert(blue.textContent.includes('$15.00') && blue.textContent.includes('$30.00'));
  assert(blue.querySelector('.shopping-cart-increase').disabled);
  assert(!red.querySelector('.shopping-cart-increase').disabled);
  const url = blue.querySelector('a').href;
  assert(readProductRoute(url).skuId === 'blue-large');
  blue.querySelector('.shopping-cart-save').click();
  await waitFor(() => find('.shopping-cart-restore'));
  assert(store.getState().savedForLater[0].variantId === 'blue-large');
  assert(row('blue-large').textContent.includes('$15.00'));
  find('.shopping-cart-restore').click();
  assert(store.getState().cart[1].variantId === 'blue-large');
  assert(store.getState().cart[1].quantity === 1);
  assert(row('red-small') === red, 'Unchanged rows retain their DOM identity');
  const saved = JSON.parse(values.get('product-discovery.commerce.v3.local'));
  assert(saved.version === 3 && saved.cart[0].variantId === 'red-small');
});

await check('Checkout summary renders every selected group and reuses canonical and displayed totals', async () => {
  window.history.replaceState(null, '', '/local/checkout');
  summary(find('.order-summary'));
  const context = getOrderContext(document);
  await waitFor(() => context.getSnapshot().order?.merchandiseEligible
    && context.getSnapshot().order.display);
  const { order } = context.getSnapshot();
  assert(order.merchandiseEligible);
  assert(order.calculation.totals.subtotal.minorUnits === 2500);
  assert(order.display.total.minorUnits === 2950);
  const text = find('.order-summary-products').textContent;
  assert(text.includes('Color: Red / Size: Small') && text.includes('Color: Blue / Size: Large'));
  assert(getDiscoveryPricing(document).getSnapshot().targetCurrency === 'USD');
});

await check('Removed SKUs retain quantities and become visibly unavailable without a default link', async () => {
  raw.variants.skus = raw.variants.skus.filter((sku) => sku.id !== 'blue-large');
  await store.refreshProducts();
  await waitFor(() => [...document.querySelectorAll('.shopping-cart-issues')]
    .some((node) => node.textContent.includes('configuration is no longer available')));
  const retained = store.getState().cart.find((entry) => entry.variantId === 'blue-large');
  assert(retained.quantity === 1);
  assert(!row('blue-large'), 'Removed configuration has no link to another SKU');
  assert(!getOrderContext(document).getSnapshot().order.merchandiseEligible);
  assert(unexpected.length === 0, 'No backend or external payment request was sent');
});

document.title = `${passed} passed, ${failed} failed`;
