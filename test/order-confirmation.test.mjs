/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';
import checkoutConfig, { shippingMethods } from '../scripts/config/checkout.js';
import { countries } from '../scripts/config/countries.js';
import { states, cities } from '../scripts/config/address-geography.js';
import { fulfillment } from './customer-payment-fixtures.mjs';

const require = createRequire(new URL('../../EDS-payment-backend/package.json', import.meta.url));
// eslint-disable-next-line import/no-unresolved
const { parseHTML } = require('linkedom');
const blockUrl = new URL('../blocks/order-confirmation/order-confirmation.js', import.meta.url);
const blockSource = await readFile(blockUrl, 'utf8');
const amount = { currency: 'USD', fractionDigits: 2, minorUnits: 200 };
const zero = { ...amount, minorUnits: 0 };
const totals = { subtotal: amount, discount: zero, shipping: zero, tax: zero, total: amount };
const historicalOrder = {
  version: 1, fulfillment, paymentStatus: 'due_on_delivery',
  orderId: '11111111-1111-4111-8111-111111111111',
  orderReference: 'ORD-HISTORICAL',
  source: 'local',
  completedAt: '2026-12-01T10:00:00Z',
  lines: [{
    productId: 'P001', name: 'Historical product', quantity: 1,
    variantId: 'red', variantLabel: 'Red', sku: 'SKU-RED',
    unitPrice: amount, lineTotal: amount,
  }],
  canonicalTotals: totals,
  displayedTotals: totals,
  shippingMethodId: 'standard',
  couponCode: null,
  paymentMethod: 'cod',
  outcome: 'accepted',
};
const tick = () => new Promise(setImmediate);

async function fixture({
  loadOrder = async () => historicalOrder,
  refresh = async () => {},
  clipboard = async () => {},
  onReconcile,
  complete,
} = {}) {
  const { document, Event } = parseHTML('<html lang="en"><body></body></html>');
  const events = new Map();
  const observers = [];
  const reconciliations = [];
  let products = [];
  let refreshes = 0;
  let authorized = true;
  const accessListeners = new Set();
  const win = {
    navigator: { clipboard: { writeText: clipboard } },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }

      observe() {}

      disconnect() { this.disconnected = true; }
    },
    addEventListener: (name, callback) => events.set(name, callback),
    removeEventListener: (name) => events.delete(name),
  };
  Object.defineProperty(document, 'defaultView', { value: win });
  const dependencies = {
    '../../scripts/controllers/protected-navigation.js': {
      default: () => ({
        canAccess: () => authorized,
        subscribe(listener) { accessListeners.add(listener); listener(); return () => accessListeners.delete(listener); },
      }),
    },
    '../../scripts/events/application-events.js': {
      APPLICATION_EVENTS: { AUTH_STATE_CHANGED: 'auth.state.changed' },
      applicationEvents: { subscribe: () => () => {} },
    },
    '../../scripts/state/app-state.js': {
      getState: () => ({ products }),
      refreshProducts: async () => {
        refreshes += 1;
        await refresh();
        products = [{ id: 'P001', price: 999999, image: '/icons/catalogue.svg' }];
      },
      clearPurchasedCartOnce: (id, lines) => {
        reconciliations.push({ id, lines });
        onReconcile?.(block);
        return true;
      },
      getConfirmedDeliveryDetails: () => null,
      getConfirmedContactDetails: () => null,
    },
    '../../scripts/controllers/order-context.js': {
      default: () => ({
        getCompletedOrder: loadOrder,
        reconcileCompletedOrder: async (order) => {
          reconciliations.push({ id: order.orderId, lines: order.lines });
          onReconcile?.(block);
          return complete ? complete(order) : { cart: 'reconciled' };
        },
      }),
      resolveCommerceRoute: () => ({
        status: 'selected', step: 'order-confirmation', source: 'local', orderId: historicalOrder.orderId,
      }),
    },
    '../../scripts/services/currency-service.js': {
      default: () => ({ formatMoney: (money) => `${money.currency}:${money.minorUnits}` }),
    },
    '../../scripts/utils/product-navigation.js': { buildHomepageUrl: () => '/local/' },
    '../../scripts/config/checkout.js': { default: checkoutConfig, shippingMethods },
    '../../scripts/config/countries.js': { countries },
    '../../scripts/config/address-geography.js': { states, cities },
  };
  const vm = createContext({});
  const module = new SourceTextModule(blockSource, { context: vm, identifier: blockUrl.href });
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
    Event,
    reconciliations,
    refreshes: () => refreshes,
    setAuthorized(value) { authorized = value; [...accessListeners].forEach((listener) => listener()); },
    detach: () => {
      block.remove();
      observers.filter((observer) => !observer.disconnected).forEach((observer) => observer.callback());
    },
    reconnect: () => {
      document.body.append(block);
      module.namespace.default(block);
    },
    replace: () => {
      block.replaceChildren();
      module.namespace.default(block);
    },
    resume: () => events.get('pageshow')?.({ persisted: true }),
  };
}

test('Confirmation renders a valid historical order while local cart cleanup remains pending', async () => {
  const setup = await fixture({ complete: async () => ({
    cart: 'pending', recovery: 'retained', cleanupCode: 'CART_RECONCILIATION_FAILED',
  }) });
  await tick();
  assert.equal(setup.block.querySelector('.order-confirmation-status').dataset.state, 'confirmed');
  assert.equal(setup.block.querySelector('.order-confirmation-total').textContent, 'USD:200');
  assert.match(setup.block.querySelector('.order-confirmation-cart-warning').textContent, /order is confirmed/);
});

test('Confirmation never requests current catalogue data and cannot update a detached view', async () => {
  const pending = Promise.withResolvers();
  const setup = await fixture({ refresh: () => pending.promise });
  await tick();
  assert.equal(setup.refreshes(), 0);
  setup.detach();
  const before = setup.block.innerHTML;
  pending.resolve();
  await tick();
  assert.equal(setup.block.innerHTML, before);
  assert.equal(setup.reconciliations.length, 1);
});

for (const activation of ['reconnect', 'bfcache']) {
  test(`Confirmation ${activation} owns rendering and busy state over an older catalogue refresh`, async () => {
    const catalogue = Promise.withResolvers();
    const currentOrder = Promise.withResolvers();
    let reads = 0;
    const setup = await fixture({
      loadOrder: () => { reads += 1; return reads === 1 ? Promise.resolve(historicalOrder) : currentOrder.promise; },
      refresh: () => catalogue.promise,
    });
    await tick();
    if (activation === 'reconnect') {
      setup.detach();
      setup.reconnect();
    } else setup.resume();
    catalogue.resolve();
    await tick();
    assert.equal(setup.block.querySelector('.order-confirmation-status').dataset.state, 'loading');
    assert.equal(setup.block.querySelector('.order-confirmation-content').getAttribute('aria-busy'), 'true');
    assert.equal(setup.block.querySelector('.order-confirmation-success-heading'), null);
    currentOrder.resolve(historicalOrder);
    await tick();
    assert.equal(setup.block.querySelector('.order-confirmation-status').dataset.state, 'confirmed');
    assert.equal(setup.block.querySelector('.order-confirmation-content').getAttribute('aria-busy'), 'false');
    assert.equal(setup.block.querySelector('.order-confirmation-total').textContent, 'USD:200');
    assert.equal(setup.block.querySelector('.order-confirmation-item-name').textContent, 'Historical product');
    assert.match(setup.block.querySelector('.order-confirmation-item-spec').textContent, /Red.*SKU-RED/);
    assert.equal(setup.block.querySelector('.order-confirmation-shopping').getAttribute('href'), '/local/');
    assert.deepEqual(setup.reconciliations[0], {
      id: historicalOrder.orderId, lines: historicalOrder.lines,
    });
  });
}

test('Confirmation rejects replaced content ownership before an order response arrives', async () => {
  const pending = Promise.withResolvers();
  const setup = await fixture({ loadOrder: () => pending.promise });
  const previous = setup.block.firstElementChild;
  setup.block.replaceChildren();
  pending.resolve(historicalOrder);
  await tick();
  assert.equal(setup.reconciliations.length, 0);
  assert.equal(setup.refreshes(), 0);
  assert.equal(previous.querySelector('.order-confirmation-success-heading'), null);
  assert.equal(setup.block.childElementCount, 0);
});

test('Confirmation cart publication retirement cannot start a presentation refresh', async () => {
  const setup = await fixture({ onReconcile: (block) => block.remove() });
  await tick();
  assert.equal(setup.reconciliations.length, 1);
  assert.equal(setup.refreshes(), 0);
  assert.equal(setup.block.querySelector('.order-confirmation-success-heading'), null);
});

for (const outcome of ['success', 'failure']) {
  test(`Confirmation ${outcome} clipboard and image callbacks cannot update retired nodes`, async () => {
    const pending = Promise.withResolvers();
    const setup = await fixture({ clipboard: () => pending.promise });
    await tick();
    const copy = setup.block.querySelector('.order-confirmation-copy');
    const feedback = copy.querySelector('.order-confirmation-copy-feedback');
    const image = setup.block.querySelector('.order-confirmation-item-image');
    const originalImage = image.getAttribute('src');
    copy.click();
    setup.replace();
    await tick();
    if (outcome === 'success') pending.resolve();
    else pending.reject(new Error('Clipboard unavailable'));
    image.dispatchEvent(new setup.Event('error'));
    await tick();
    assert.equal(feedback.textContent, '');
    assert.equal(image.getAttribute('src'), originalImage);
    const currentCopy = setup.block.querySelector('.order-confirmation-copy');
    assert.equal(currentCopy.querySelector('.order-confirmation-copy-feedback').textContent, '');
    currentCopy.click();
    await tick();
    assert.equal(currentCopy.querySelector('.order-confirmation-copy-feedback').textContent,
      outcome === 'success' ? 'Copied' : 'Copy unavailable');
    const currentImage = setup.block.querySelector('.order-confirmation-item-image');
    currentImage.dispatchEvent(new setup.Event('error'));
    assert.equal(currentImage.getAttribute('src'), '/icons/laptop.svg');
  });
}
