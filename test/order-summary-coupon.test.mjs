/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';
import createCurrencyService from '../scripts/services/currency-service.js';
import createCouponService from '../scripts/services/coupon-service.js';
import { validateCouponConfiguration } from '../scripts/config/coupons.js';
import { getState } from '../scripts/state/app-state.js';
import { selectOrder } from '../scripts/selectors/order-selectors.js';
import checkoutConfig from '../scripts/config/checkout.js';
import { cartIdentity } from '../scripts/selectors/cart-selectors.js';

const require = createRequire(new URL('../../EDS-payment-backend/package.json', import.meta.url));
// eslint-disable-next-line import/no-unresolved
const { parseHTML } = require('linkedom');

const url = new URL('../blocks/order-summary/order-summary.js', import.meta.url);
const source = await readFile(url, 'utf8');
const rules = validateCouponConfiguration(JSON.parse(await readFile(new URL('../data/coupons.json', import.meta.url), 'utf8')));

async function fixture(step) {
  const { document, Event } = parseHTML('<html lang="en"><body><main></main></body></html>');
  const win = {
    innerHeight: 900,
    addEventListener() {},
    removeEventListener() {},
    MutationObserver: class {
      observe(target) { this.target = target; }

      disconnect() { this.disconnected = true; }
    },
  };
  Object.defineProperty(document, 'defaultView', { value: win });
  const createElement = document.createElement.bind(document);
  document.createElement = (tag) => {
    const node = createElement(tag);
    node.getBoundingClientRect = () => ({ width: 0, height: 0 });
    return node;
  };
  const currency = createCurrencyService();
  const quote = { ...await currency.getRate('USD', 'USD'), target: 'INR', rate: 90 };
  let app = {
    ...getState(),
    status: 'ready',
    products: [{
      id: 'item', name: 'Fictional', price: 50, sourceCurrency: 'USD', stock: 10,
    }],
    cart: [{ productId: 'item', quantity: 1 }],
    savedForLater: [],
    catalogueRefresh: { status: 'ready' },
    commercePersistence: { readStatus: 'empty', writeStatus: 'idle' },
    checkout: { ...getState().checkout, persistence: { readStatus: 'empty', writeStatus: 'idle' } },
  };
  const pricing = { status: 'ready', quote, amounts: { item: currency.convertAmount(50, quote) } };
  const listeners = new Set();
  const snapshot = () => ({
    appState: app,
    pricing,
    order: selectOrder(app, pricing, app.checkout, currency),
    route: { status: 'selected', step, source: 'local' },
    checkout: { validationReady: true, reasons: [] },
    paymentEntry: { draftReady: true },
  });
  const service = createCouponService({ loadConfiguration: async () => rules });
  async function applyCoupon(code) {
    const result = await service.validateCoupon(code, {
      source: 'local', hasItems: true, fingerprint: 'cart', subtotalMinor: 5000,
    });
    app = {
      ...app,
      checkout: {
        ...app.checkout,
        coupon: { code, ...result },
        appliedCoupon: result.status === 'valid' ? { definition: result.definition } : null,
      },
    };
    listeners.forEach((listener) => listener(snapshot()));
  }
  const context = {
    subscribe: (listener) => {
      listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener);
    },
  };
  const dependencies = {
    '../../scripts/state/app-state.js': { applyCoupon },
    '../../scripts/utils/order-context.js': {
      default: () => context,
      resolveCommerceRoute: () => snapshot().route,
      registerCheckoutSection: () => ({ update() {}, dispose() {} }),
    },
    '../../scripts/services/currency-service.js': { default: () => currency },
    '../../scripts/config/checkout.js': { default: checkoutConfig },
    '../../scripts/utils/product-navigation.js': { buildCartUrl: () => '/local/cart' },
    '../../scripts/selectors/cart-selectors.js': { cartIdentity },
  };
  const vm = createContext({});
  const module = new SourceTextModule(source, { context: vm, identifier: url.href });
  await module.link((specifier) => {
    const exports = dependencies[specifier];
    assert(exports, `Unexpected dependency: ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function evaluate() {
      Object.entries(exports).forEach(([name, value]) => this.setExport(name, value));
    }, { context: vm });
  });
  await module.evaluate();
  const block = document.createElement('div');
  block.className = 'order-summary';
  document.querySelector('main').append(block);
  module.namespace.default(block);
  return { block, applyCoupon, Event };
}

['cart', 'checkout', 'payment'].forEach((step) => {
  test(`${step}: coupon feedback stays quiet while typing and formats thresholds in INR`, async () => {
    const { block, applyCoupon, Event } = await fixture(step);
    const feedback = block.querySelector('.order-summary-coupon-status');
    assert.equal(feedback.hidden, true);
    const input = block.querySelector('input');
    if (input) {
      input.value = 'SAVE';
      input.dispatchEvent(new Event('input'));
      assert.equal(input.getAttribute('aria-invalid'), 'false');
      assert.equal(feedback.hidden, true);
    }
    await applyCoupon('SAVE15');
    assert.equal(feedback.isConnected, true);
    assert.equal(feedback.hidden, false);
    assert.equal(feedback.getAttribute('role'), 'status');
    assert.equal(feedback.dataset.tone, 'error');
    assert.match(feedback.textContent, /Minimum merchandise subtotal: ₹9,000.00/);
    await applyCoupon('EXPIRED10');
    assert.match(feedback.textContent, /expired/);
    assert.doesNotMatch(feedback.textContent, /Minimum/);
    await applyCoupon('FLAT10');
    assert.equal(feedback.hidden, true);
    assert.equal(block.querySelector('.order-summary-applied-coupon').textContent, 'FLAT10 applied.');
  });
});
