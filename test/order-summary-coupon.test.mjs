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
import { discoveryDesktopMedia } from '../scripts/config/product-discovery.js';
import * as productConstants from '../scripts/constants/product-constants.js';

const require = createRequire(new URL('../../EDS-payment-backend/package.json', import.meta.url));
// eslint-disable-next-line import/no-unresolved
const { parseHTML } = require('linkedom');

const url = new URL('../blocks/order-summary/order-summary.js', import.meta.url);
const source = await readFile(url, 'utf8');
const toastUrl = new URL('../scripts/utils/toast-notification.js', import.meta.url);
const toastSource = await readFile(toastUrl, 'utf8');
const rules = validateCouponConfiguration(JSON.parse(await readFile(new URL('../data/coupons.json', import.meta.url), 'utf8')));

async function fixture(step) {
  const { document, Event } = parseHTML('<html lang="en"><body><main></main></body></html>');
  let desktop = true;
  const observers = [];
  const win = {
    innerHeight: 900,
    matchMedia: (query) => {
      assert.equal(query, discoveryDesktopMedia);
      return { matches: desktop };
    },
    addEventListener() {},
    removeEventListener() {},
    MutationObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }

      observe(target) { this.target = target; }

      disconnect() { this.disconnected = true; }
    },
  };
  Object.defineProperty(document, 'defaultView', { value: win });
  let activeElement = document.body;
  Object.defineProperty(document, 'activeElement', { get: () => activeElement });
  const createElement = document.createElement.bind(document);
  document.createElement = (tag) => {
    const node = createElement(tag);
    node.getBoundingClientRect = () => ({ width: 0, height: 0 });
    node.focus = () => { activeElement = node; };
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
  let couponRevision = 0;
  let gate = Promise.resolve();
  let removalError = false;
  const publish = () => listeners.forEach((listener) => listener(snapshot()));
  async function applyCoupon(code) {
    const revision = ++couponRevision;
    await gate;
    const normalized = code.trim().toUpperCase();
    const result = await service.validateCoupon(normalized, {
      source: 'local', hasItems: true, fingerprint: 'cart', subtotalMinor: 5000,
    });
    if (revision !== couponRevision) return app;
    app = {
      ...app,
      checkout: {
        ...app.checkout,
        coupon: { code: normalized, ...result },
        appliedCoupon: result.status === 'valid'
          ? { definition: result.definition } : app.checkout.appliedCoupon,
      },
    };
    publish();
    return app;
  }
  function removeCoupon() {
    if (removalError) throw new Error('Coupon removal failed.');
    couponRevision += 1;
    app = {
      ...app,
      checkout: {
        ...app.checkout,
        appliedCoupon: null,
        coupon: { code: null, status: 'none', message: '' },
      },
    };
    publish();
    return app;
  }
  const context = {
    subscribeView: (listener) => {
      listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener);
    },
  };
  const dependencies = {
    '../../scripts/constants/product-constants.js': productConstants,
    '../../scripts/state/app-state.js': { applyCoupon, removeCoupon, getState: () => app },
    '../../scripts/controllers/order-context.js': {
      default: () => context,
      resolveCommerceRoute: () => snapshot().route,
      registerCheckoutSection: () => ({ update() {}, dispose() {} }),
    },
    '../../scripts/services/currency-service.js': { default: () => currency },
    '../../scripts/config/checkout.js': { default: checkoutConfig },
    '../../scripts/utils/product-navigation.js': { buildCartUrl: () => '/local/cart' },
    '../../scripts/selectors/cart-selectors.js': { cartIdentity },
    '../../scripts/config/product-discovery.js': { discoveryDesktopMedia },
  };
  const vm = createContext({ URL, Date, setTimeout, clearTimeout, console });
  const toastModule = new SourceTextModule(toastSource, {
    context: vm,
    identifier: toastUrl.href,
    initializeImportMeta: (meta) => { meta.url = toastUrl.href; },
  });
  await toastModule.link(() => new SyntheticModule(['loadCSS'], function evaluate() {
    this.setExport('loadCSS', async () => {});
  }, { context: vm }));
  await toastModule.evaluate();
  const module = new SourceTextModule(source, { context: vm, identifier: url.href });
  await module.link((specifier) => {
    if (specifier === '../../scripts/utils/toast-notification.js') return toastModule;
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
  return {
    block,
    document,
    applyCoupon,
    Event,
    publish,
    setDesktop(value) { desktop = value; },
    failRemoval() { removalError = true; },
    defer() {
      let release;
      gate = new Promise((resolve) => { release = resolve; });
      return release;
    },
    disconnect() {
      block.remove();
      observers.forEach((observer) => {
        if (!observer.disconnected) observer.callback();
      });
    },
  };
}

['cart', 'checkout', 'payment'].forEach((step) => {
  test(`${step}: coupon feedback stays quiet while typing and formats thresholds in INR`, async (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const setup = await fixture(step);
    const { block, applyCoupon, Event } = setup;
    context.after(setup.disconnect);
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
    assert.equal(block.querySelector('.order-summary-applied-coupon'), null);
    assert.equal(setup.document.querySelector('.toast-notification'), null);
  });
});

const settle = () => new Promise((resolve) => { setImmediate(resolve); });
function submit(setup, code) {
  setup.block.querySelector('input').value = code;
  setup.block.querySelector('form').dispatchEvent(new setup.Event('submit', { cancelable: true }));
}

test('coupon actions toast committed codes, replace in place and keep validation errors inline', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const setup = await fixture('cart');
  context.after(setup.disconnect);
  const { block, document } = setup;
  const node = () => document.querySelector('.toast-notification');
  assert.equal(node(), null);
  const release = setup.defer();
  submit(setup, ' flat10 ');
  assert.equal(node(), null, 'No success before validation commits');
  release();
  await settle();
  const toast = node();
  assert.equal(toast.hidden, false);
  assert.equal(toast.dataset.type, 'success');
  assert.equal(toast.querySelector('strong').textContent, 'Coupon applied');
  assert.equal(toast.querySelector('p').textContent, 'FLAT10 has been applied.');
  assert.equal(toast.parentNode, document.body, 'Toast stays outside the Summary layout');
  setup.publish();
  assert.equal(node(), toast, 'Unrelated renders must not replace feedback');
  submit(setup, 'FLAT10');
  await settle();
  assert.equal(node(), toast, 'Reapplying the same coupon must not create another toast');
  submit(setup, 'TECH10');
  await settle();
  assert.equal(node(), toast, 'A replacement updates the existing keyed toast');
  assert.equal(toast.querySelector('strong').textContent, 'Coupon replaced');
  assert.equal(toast.querySelector('p').textContent, 'TECH10 has replaced FLAT10.');
  toast.querySelector('button').click();
  context.mock.timers.tick(180);
  assert.equal(node(), null);
  submit(setup, 'EXPIRED10');
  await settle();
  assert.equal(node(), null);
  assert.match(block.querySelector('.order-summary-coupon-status').textContent, /expired/);
  submit(setup, 'SAVE15');
  await settle();
  assert.equal(node(), null);
  assert.match(block.querySelector('.order-summary-coupon-status').textContent, /Minimum/);
  block.querySelector('.order-summary-remove-coupon').click();
  await settle();
  assert.equal(node().dataset.type, 'neutral');
  assert.equal(node().querySelector('p').textContent, 'TECH10 has been removed.');
});

test('removal uses the neutral shared icon and repeated actions leave no queued notifications', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const setup = await fixture('cart');
  context.after(setup.disconnect);
  submit(setup, 'FLAT10');
  await settle();
  const toast = setup.document.querySelector('.toast-notification');
  setup.block.querySelector('.order-summary-remove-coupon').click();
  await settle();
  assert.equal(setup.document.querySelectorAll('.toast-notification').length, 1);
  assert.equal(setup.document.querySelector('.toast-notification'), toast);
  assert.equal(toast.dataset.type, 'neutral');
  assert.equal(toast.querySelector('strong').textContent, 'Coupon removed');
  assert.equal(toast.querySelector('p').textContent, 'FLAT10 has been removed.');
  assert.match(toast.querySelector('path').getAttribute('d'), /M8 8l8 8M16 8l-8 8/);
  assert.equal(setup.block.querySelector('.order-summary-coupon-status').hidden, true);
  setup.block.querySelector('.order-summary-remove-coupon').click();
  await settle();
  assert.equal(setup.document.querySelector('.toast-notification'), toast);
  context.mock.timers.tick(5000);
  assert.equal(toast.dataset.leaving, 'true');
  context.mock.timers.tick(180);
  assert.equal(setup.document.querySelector('.toast-notification'), null);
  context.mock.timers.tick(10000);
  assert.equal(setup.document.querySelector('.toast-notification'), null);
});

test('superseded requests and disconnected summaries never announce late success', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const setup = await fixture('cart');
  context.after(setup.disconnect);
  const release = setup.defer();
  submit(setup, 'FLAT10');
  submit(setup, 'TECH10');
  release();
  await settle();
  const toast = setup.document.querySelector('.toast-notification');
  assert.equal(toast.querySelector('p').textContent, 'TECH10 has been applied.');
  assert.equal(setup.document.querySelectorAll('.toast-notification').length, 1);
  const releaseRemoved = setup.defer();
  submit(setup, 'FLAT10');
  setup.block.querySelector('.order-summary-remove-coupon').click();
  releaseRemoved();
  await settle();
  assert.equal(toast.dataset.type, 'neutral');
  assert.equal(toast.querySelector('p').textContent, 'TECH10 has been removed.');
  const releaseNext = setup.defer();
  submit(setup, 'FLAT10');
  setup.disconnect();
  releaseNext();
  await settle();
  assert.equal(setup.document.querySelector('.toast-notification'), null);
});

['cart', 'checkout'].forEach((step) => {
  test(`${step}: restored coupons stay quiet and failed removals stay inline`, async (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const setup = await fixture(step);
    context.after(setup.disconnect);
    await setup.applyCoupon('FLAT10');
    setup.publish();
    assert.equal(setup.document.querySelector('.toast-notification'), null);
    setup.failRemoval();
    setup.block.querySelector('.order-summary-remove-coupon').click();
    assert.equal(setup.document.querySelector('.toast-notification'), null);
    const feedback = setup.block.querySelector('.order-summary-coupon-status');
    assert.equal(feedback.hidden, false);
    assert.equal(feedback.dataset.tone, 'error');
    assert.equal(feedback.textContent, 'Coupon removal failed.');
  });
});

test('coupon notifications reuse desktop/mobile placement and dispose with their Summary', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const setup = await fixture('cart');
  context.after(setup.disconnect);
  submit(setup, 'FLAT10');
  await settle();
  const toast = setup.document.querySelector('.toast-notification');
  assert.equal(toast.dataset.placement, 'top');
  setup.setDesktop(false);
  setup.block.querySelector('.order-summary-remove-coupon').click();
  await settle();
  assert.equal(toast.dataset.placement, 'bottom');
  assert.equal(toast.style.getPropertyValue('--toast-offset'), '0px');
  setup.disconnect();
  assert.equal(setup.document.querySelector('.toast-notification'), null);
  context.mock.timers.tick(10000);
  assert.equal(setup.document.querySelector('.toast-notification'), null);
});
