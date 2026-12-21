/* eslint-env node, es2021 */
/* eslint-disable no-await-in-loop, no-restricted-syntax */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';
import createWorkflow from '../scripts/checkout/payment-workflow.js';
import createRecovery from '../scripts/services/payment-recovery-service.js';
import * as paymentConstants from '../scripts/constants/payment-constants.js';
import { customerId, recoveryKey, recoveryRaw } from './customer-payment-fixtures.mjs';

const require = createRequire(new URL('../../EDS-payment-backend/package.json', import.meta.url));
// eslint-disable-next-line import/no-unresolved
const { parseHTML } = require('linkedom');

const paymentUrl = new URL('../blocks/payment/payment.js', import.meta.url);
const paymentSource = await readFile(paymentUrl, 'utf8');

async function fixture({
  source = 'local', status = 'idle', submit, check, loadQr = async () => {}, settleCart,
  mobile = '+15555550100',
  items = [{ productId: 'P001', quantity: 1 }],
} = {}) {
  const { document, Event } = parseHTML('<html lang="en"><body></body></html>');
  const storage = new Map();
  const listeners = new Set();
  const requests = [];
  const lookups = [];
  const removals = [];
  let billingChecks = 0;
  const navigations = [];
  const observers = [];
  let idSequence = 0;
  const win = {
    Event,
    location: { assign: (url) => navigations.push(url) },
    crypto: {
      randomUUID: () => {
        idSequence += 1;
        return `22222222-2222-4222-8222-${String(idSequence).padStart(12, '0')}`;
      },
    },
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }

      observe(target) { this.target = target; }

      disconnect() { this.disconnected = true; }
    },
    addEventListener() {},
    removeEventListener() {},
    setInterval: () => 1,
    clearInterval() {},
  };
  Object.defineProperty(document, 'defaultView', { value: win });
  let activeElement = document.body;
  Object.defineProperty(document, 'activeElement', { get: () => activeElement });
  const createElement = document.createElement.bind(document);
  document.createElement = (tag) => {
    const node = createElement(tag);
    if (tag === 'input') {
      node.focus = () => {
        if (activeElement !== node) activeElement.dispatchEvent(new Event('blur'));
        activeElement = node;
        node.dispatchEvent(new Event('focus'));
      };
      node.blur = () => {
        if (activeElement === node) activeElement = document.body;
        node.dispatchEvent(new Event('blur'));
      };
      Object.defineProperty(node, 'checked', {
        get: () => node.hasAttribute('checked'),
        set: (value) => { node.toggleAttribute('checked', value); },
      });
    }
    if (tag === 'details') {
      Object.defineProperty(node, 'open', {
        get: () => node.hasAttribute('open'),
        set: (value) => { node.toggleAttribute('open', value); },
      });
    }
    if (tag === 'summary') {
      node.addEventListener('click', () => {
        node.parentElement.open = !node.parentElement.open;
      });
    }
    return node;
  };
  const order = {
    source,
    orderId: '11111111-1111-4111-8111-111111111111',
    lines: [{ productId: 'P001', quantity: 1 }],
  };
  let snapshot = {
    appState: {
      cart: items,
      payment: { status, upiQr: 'data:image/png;base64,fictional' },
      checkoutDetails: {
        billingSameAsDelivery: true,
        billingAddress: { addressLine1: 'Independent billing address' },
      },
    },
    paymentEntry: {
      ready: true,
      verified: true,
      status: 'ready',
      details: { reasons: [], valid: true, errors: { billing: {} } },
    },
    order: {
      display: { total: { currency: 'INR', fractionDigits: 2, minorUnits: 10000 } },
      cart: { lines: [{}] },
      canProceed: true,
    },
  };
  snapshot.payment = snapshot.appState.payment;
  function publishPayment(nextStatus) {
    const payment = { ...snapshot.payment, status: nextStatus };
    snapshot = { ...snapshot, payment, appState: { ...snapshot.appState, payment } };
    [...listeners].forEach((listener) => listener(snapshot));
  }
  function publishCod(codVerification) {
    const payment = { ...snapshot.payment, codVerification };
    snapshot = { ...snapshot, payment, appState: { ...snapshot.appState, payment } };
    [...listeners].forEach((listener) => listener(snapshot));
  }
  const context = {
    getSnapshot: () => ({ ...snapshot, paymentRecovery: recovery.peek() }),
    subscribe: (listener) => {
      workflow.refreshRecovery();
      const notify = () => listener(context.getSnapshot());
      listeners.add(notify);
      notify();
      return () => listeners.delete(notify);
    },
    loadUpiQr: loadQr,
    codIntentIdentity: () => 'synthetic-checkout-intent',
    clearCodVerification: () => publishCod(null),
    loadCodProfile: async () => publishCod({
      status: mobile ? 'idle' : 'missing',
      maskedMobile: mobile ? '********0100' : null,
    }),
    sendCodOtp: async () => publishCod({
      status: 'pending',
      intent: 'synthetic-checkout-intent',
      challengeId: order.orderId,
      maskedMobile: '********0100',
      expiresAt: Date.now() + 300000,
      resendAt: Date.now() + 30000,
    }),
    verifyCodOtp: async (code) => {
      if (code !== '012345') {
        publishCod({ ...snapshot.payment.codVerification, status: 'error', errorCode: 'COD_CODE_INVALID' });
        throw Object.assign(new Error('Invalid simulated code'), { code: 'COD_CODE_INVALID' });
      }
      publishCod({ ...snapshot.payment.codVerification, status: 'verified', errorCode: null });
    },
    validatePaymentBilling: () => {
      billingChecks += 1;
      return !Object.keys(snapshot.paymentEntry.details.errors.billing).length;
    },
    submitPayment: async (payment, id, options) => {
      options.onPrepared(items);
      if (!options.canSubmit() || !options.onDispatch()) {
        throw Object.assign(new Error('Retired dispatch'), { code: 'PAYMENT_SUPERSEDED' });
      }
      requests.push({ payment: JSON.parse(JSON.stringify(payment)), id });
      publishPayment('processing');
      try {
        const raw = submit ? await submit(payment, id) : { status: 'successful', order };
        const result = {
          submissionId: id,
          orderId: raw.order?.orderId ?? null,
          ...raw,
          ...(raw.order ? { order: { source, ...raw.order } } : {}),
        };
        publishPayment(result.status);
        return result;
      } catch (error) {
        publishPayment(error.uncertain ? 'unknown' : 'failed');
        throw error;
      }
    },
    checkPaymentSubmission: async (id) => {
      lookups.push(id);
      const raw = check ? await check(id) : { status: 'successful', order };
      const result = {
        submissionId: id,
        orderId: raw.order?.orderId ?? null,
        ...raw,
        ...(raw.order ? { order: { source, ...raw.order } } : {}),
      };
      publishPayment(result.status);
      return result;
    },
  };
  const recovery = createRecovery({
    source, customerId, isCurrent: () => true, getStorage: () => win.localStorage,
  });
  const workflow = createWorkflow({
    source,
    recovery,
    createSubmissionId: () => win.crypto.randomUUID(),
    submitPayment: context.submitPayment,
    checkPaymentSubmission: context.checkPaymentSubmission,
    discoverPaymentSubmission: async () => null,
    clearPurchasedCartOnce: (id, lines) => {
      removals.push({ id, lines });
      return settleCart ? settleCart(id, lines) : true;
    },
    onRecoveryChange: () => [...listeners].forEach((listener) => listener(snapshot)),
  });
  context.recoverOrSubmitPayment = workflow.recoverOrSubmitPayment;
  workflow.refreshRecovery();
  context.subscribeView = context.subscribe;
  const dependencies = {
    '../../scripts/controllers/protected-navigation.js': { default: () => ({ canAccess: () => true }) },
    '../../scripts/events/application-events.js': {
      APPLICATION_EVENTS: {
        CART_CHANGED: 'cart.changed',
        SHIPPING_CHANGED: 'checkout.shipping.changed',
        PAYMENT_STATE_CHANGED: 'payment.state.changed',
      },
    },
    '../../scripts/constants/payment-constants.js': paymentConstants,
    '../../scripts/controllers/order-context.js': {
      default: () => context,
      resolveCommerceRoute: () => ({ source, status: 'selected', step: 'payment' }),
    },
    '../../scripts/utils/product-navigation.js': {
      buildCommerceUrl: (step, selectedSource) => `/${selectedSource}/${step}`,
      buildOrderConfirmationUrl: (selectedSource, id) => `/${selectedSource}/order-confirmation?orderId=${id}`,
    },
    '../../scripts/services/currency-service.js': {
      default: () => ({ formatMoney: (money) => `${money.currency} ${money.minorUnits / 100}` }),
    },
    '../../scripts/state/app-state.js': {
      getState: () => snapshot.appState,
      clearPurchasedCartOnce: (id, lines) => {
        removals.push({ id, lines });
        return settleCart ? settleCart(id, lines) : true;
      },
    },
  };
  const vm = createContext({ URL });
  const module = new SourceTextModule(paymentSource, {
    context: vm,
    identifier: paymentUrl.href,
    initializeImportMeta: (meta) => { meta.url = paymentUrl.href; },
  });
  await module.link((specifier) => {
    const exports = dependencies[specifier];
    assert(exports, `Unexpected dependency: ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function evaluate() {
      Object.entries(exports).forEach(([name, value]) => this.setExport(name, value));
    }, { context: vm });
  });
  await module.evaluate();
  const block = document.createElement('div');
  block.className = 'payment';
  document.body.append(block);
  module.namespace.default(block);
  function selectRadio(input) {
    block.querySelectorAll('input[type="radio"]').forEach((radio) => {
      if (radio.name === input.name) radio.checked = radio === input;
    });
    input.dispatchEvent(new Event('change'));
  }
  function fillCard(values = {}) {
    Object.entries({
      number: '4242 4242 4242 4242', name: 'TEST USER', expiry: '12/30', cvv: '123', ...values,
    }).forEach(([name, value]) => {
      const input = block.querySelector(`.payment-card-${name}`);
      input.value = value;
      input.dispatchEvent(new Event('input'));
    });
  }
  return {
    block,
    document,
    requests,
    lookups,
    removals,
    navigations,
    storage,
    refreshRecovery: workflow.refreshRecovery,
    emptyCart: () => {
      snapshot = {
        ...snapshot,
        appState: { ...snapshot.appState, cart: [] },
        order: { ...snapshot.order, cart: { lines: [] }, canProceed: false },
      };
      [...listeners].forEach((listener) => listener(snapshot));
    },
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
    snapshot: () => snapshot,
    billingChecks: () => billingChecks,
    setBilling: (same, errors = {}) => {
      snapshot = {
        ...snapshot,
        appState: {
          ...snapshot.appState,
          checkoutDetails: { ...snapshot.appState.checkoutDetails, billingSameAsDelivery: same },
        },
        paymentEntry: {
          ...snapshot.paymentEntry,
          ready: same || !Object.keys(errors).length,
          details: {
            ...snapshot.paymentEntry.details,
            valid: same || !Object.keys(errors).length,
            errors: { billing: same ? {} : errors },
          },
        },
      };
      [...listeners].forEach((listener) => listener(snapshot));
    },
    failVerification: () => {
      snapshot = {
        ...snapshot,
        paymentEntry: {
          ...snapshot.paymentEntry,
          ready: false,
          verified: false,
          status: 'error',
          details: {
            reasons: [],
            valid: false,
            errors: { billing: {}, contact: { email: 'Enter a valid email address.' } },
          },
        },
      };
      [...listeners].forEach((listener) => listener(snapshot));
    },
    publishPayment,
    publishCod,
    verifyCod: async () => {
      await new Promise(setImmediate);
      if (context.getSnapshot().paymentRecovery?.ticket) return;
      block.querySelector('.payment-cod-send').click();
      await new Promise(setImmediate);
      const otp = block.querySelector('.payment-cod-input');
      otp.value = '012345';
      otp.dispatchEvent(new Event('input'));
      block.querySelector('.payment-cod-verify').click();
      await new Promise(setImmediate);
    },
    fillCard,
    selectMethod: (method) => selectRadio(block.querySelector(`.payment-methods input[value="${method}"]`)),
    selectOption: (option) => selectRadio(block.querySelector(`.payment-upi-options input[value="${option}"]`)),
    selectOutcome: (outcome) => selectRadio(block.querySelector(`.payment-simulation-outcome input[value="${outcome}"]`)),
    selectContact: (value) => selectRadio(block.querySelector(`.payment-cod-contact-check input[value="${value}"]`)),
    fillUpi: (value) => {
      const input = block.querySelector('.payment-upi-id');
      input.value = value;
      input.dispatchEvent(new Event('input'));
    },
    pay: async () => {
      block.querySelector('.payment-pay').click();
      await new Promise((resolve) => { setImmediate(resolve); });
    },
  };
}

test('COD blocks admission until verification and clears OTP evidence on detach', async () => {
  const setup = await fixture();
  setup.selectMethod('cod');
  await new Promise(setImmediate);
  assert.equal(setup.block.querySelector('.payment-pay').disabled, true);
  await setup.pay();
  assert.equal(setup.requests.length, 0);
  setup.block.querySelector('.payment-cod-send').click();
  await new Promise(setImmediate);
  assert.equal(setup.block.querySelector('.payment-cod-resend').disabled, true);
  const otp = setup.block.querySelector('.payment-cod-input');
  otp.value = '999999'; otp.dispatchEvent(new setup.document.defaultView.Event('input'));
  setup.block.querySelector('.payment-cod-verify').click();
  await new Promise(setImmediate);
  assert.equal(otp.getAttribute('aria-invalid'), 'true');
  assert.equal(setup.block.querySelector('.payment-pay').disabled, true);
  setup.publishCod({ ...setup.snapshot().payment.codVerification, expiresAt: Date.now() - 1 });
  assert.match(setup.block.querySelector('.payment-cod-status').textContent, /expired/);
  assert.equal(otp.disabled, true);
  setup.publishCod({ ...setup.snapshot().payment.codVerification, expiresAt: Date.now() + 300000 });
  otp.value = '012345'; otp.dispatchEvent(new setup.document.defaultView.Event('input'));
  setup.block.querySelector('.payment-cod-verify').click();
  await new Promise(setImmediate);
  assert.equal(otp.value, '');
  assert.equal(otp.getAttribute('aria-invalid'), 'false');
  assert.equal(setup.block.querySelector('.payment-pay').disabled, false);
  assert.equal(JSON.stringify(setup.snapshot()).includes('012345'), false);
  assert.equal(setup.storage.size, 0);
  setup.detach();
  assert.equal(setup.snapshot().payment.codVerification, null);
});

test('missing registered mobile links to My Profile and cannot admit COD', async () => {
  const setup = await fixture({ mobile: null });
  setup.selectMethod('cod');
  await new Promise(setImmediate);
  const profile = setup.block.querySelector('.payment-cod-profile');
  assert.equal(profile.hidden, false);
  assert.equal(profile.getAttribute('href'), '/account/profile');
  assert.equal(setup.block.querySelector('.payment-cod-send').hidden, true);
  assert.equal(setup.block.querySelector('.payment-pay').disabled, true);
  await setup.pay();
  assert.equal(setup.requests.length, 0);
});

test('completed payment recovers with an empty cart and invalid payment or checkout fields', async () => {
  const setup = await fixture();
  const id = '11111111-1111-4111-8111-111111111111';
  setup.storage.set(recoveryKey(), recoveryRaw(id, [{ productId: 'P001', quantity: 1 }]));
  setup.refreshRecovery();
  setup.emptyCart();
  setup.failVerification();
  assert.equal(setup.block.querySelector('.payment-pay').disabled, false);
  assert.equal(setup.block.querySelector('.payment-pay').textContent, 'Check Payment');
  await setup.pay();
  assert.deepEqual(setup.lookups, [id]);
  assert.equal(setup.requests.length, 0);
  assert.equal(setup.navigations.length, 1);
});

test('successful payment with failed cart reconciliation reports cleanup, not payment failure', async () => {
  const setup = await fixture({ settleCart: () => false });
  setup.fillCard();
  await setup.pay();
  assert.equal(setup.requests.length, 1);
  assert.equal(setup.storage.size, 1);
  assert.match(setup.block.querySelector('.payment-status-text').textContent, /order is confirmed.*cleanup is pending/);
  await setup.pay();
  assert.equal(setup.requests.length, 1);
  assert.equal(setup.lookups.length, 1);
});

test('simulation disclosure defaults to success, preserves choices and keeps the disclaimer outside', async () => {
  const setup = await fixture();
  const { block } = setup;
  const simulation = block.querySelector('.payment-simulation');
  const summary = simulation.querySelector('summary');
  assert.equal(simulation.open, false);
  assert.equal(summary.textContent, 'Payment Simulation Controls');
  assert.equal(summary.querySelector('svg').getAttribute('aria-hidden'), 'true');
  assert.equal(simulation.querySelector('p').textContent, 'Configure the outcome for demonstration and testing.');
  assert.equal(block.querySelector('.payment-simulation-outcome input:checked').value, 'success');
  assert.equal(block.querySelector('.payment-cod-contact-check input:checked').value, 'pass');
  assert.equal(block.querySelectorAll('select').length, 0);
  assert.equal(block.querySelector('.payment-card-legend').textContent, 'Card details');
  assert.equal(block.textContent.includes('MockAPI'), false);
  assert.equal(block.textContent.includes('Test Mode'), false);
  assert.equal(simulation.contains(block.querySelector('.payment-notice')), false);
  assert.equal(
    block.querySelector('.payment-notice').textContent,
    'Demonstration only. Use fictional payment information. No real payment will be processed.',
  );
  summary.click();
  assert.equal(simulation.open, true);
  setup.selectOutcome('timeout');
  summary.click();
  summary.click();
  assert.equal(block.querySelector('.payment-simulation-outcome input:checked').value, 'timeout');
  setup.selectMethod('upi');
  assert.equal(block.querySelector('.payment-simulation-outcome input:checked').value, 'timeout');
  setup.selectMethod('cod');
  assert.equal(block.querySelector('.payment-simulation-outcome').hidden, true);
  assert.equal(block.querySelector('.payment-cod').hidden, false);
  assert.deepEqual([...block.querySelectorAll('.payment-cod input')].map((input) => input.value), ['pass', 'fail']);
  setup.selectContact('fail');
  setup.selectMethod('card');
  setup.selectMethod('cod');
  assert.equal(block.querySelector('.payment-cod input:checked').value, 'fail');
});

['local', 'dummyjson'].forEach((source) => {
  test(`${source}: method radios and simulation outcomes preserve request mapping`, async () => {
    for (const [method, option, outcome] of [
      ['card', null, 'success'], ['card', null, 'failure'], ['card', null, 'timeout'],
      ['upi', 'qr', 'success'], ['upi', 'id', 'failure'],
      ['cod', null, 'pass'], ['cod', null, 'fail'],
    ]) {
      const setup = await fixture({ source });
      setup.selectMethod(method);
      if (method === 'card') setup.fillCard();
      if (method === 'upi') {
        setup.selectOption(option);
        if (option === 'id') setup.fillUpi('demo@poc');
      }
      if (method === 'cod') { setup.selectContact(outcome); await setup.verifyCod(); } else setup.selectOutcome(outcome);
      assert.equal(setup.block.querySelector('.payment-pay').disabled, false);
      await setup.pay();
      const expected = { method, outcome };
      if (method === 'upi') expected.option = option;
      if (method === 'cod') expected.outcome = outcome === 'pass' ? 'success' : 'failure';
      assert.deepEqual(setup.requests[0].payment, expected);
      assert.match(setup.requests[0].id, /^[0-9a-f-]{36}$/);
      assert.equal(setup.requests.length, 1);
      assert.equal(setup.removals.length, 1);
      assert.equal(setup.navigations.length, 1);
      assert.equal(setup.storage.size, 1);
      assert.equal(JSON.parse(setup.storage.get(recoveryKey(source))).submissionId, setup.requests[0].id);
      const methodLabel = setup.block.querySelector(`.payment-method:has(input[value="${method}"])`);
      assert.equal(methodLabel.querySelector('svg').getAttribute('aria-hidden'), 'true');
      assert.equal(methodLabel.querySelector('input').checked, true);
    }
  });
});

test('shared feedback distinguishes failure, confirmed timeout, uncertainty and processing', async () => {
  for (const [status, tone, text] of [
    ['failed', 'error', /failed/],
    ['timed_out', 'warning', /timed out/],
    ['unknown', 'warning', /unresolved.*Check Payment/],
    ['processing', 'processing', /previous simulated submission/],
  ]) {
    const setup = await fixture({ status });
    const feedback = setup.block.querySelector('.payment-status');
    assert.equal(feedback.hidden, false);
    assert.equal(feedback.dataset.tone, tone);
    assert.match(feedback.textContent, text);
    assert.equal(feedback.getAttribute('role'), tone === 'error' ? 'alert' : 'status');
    assert.equal(feedback.getAttribute('aria-live'), tone === 'error' ? 'assertive' : 'polite');
    assert.equal(feedback.getAttribute('aria-atomic'), 'true');
    assert.equal(feedback.querySelector('svg').getAttribute('aria-hidden'), 'true');
  }
});

test('confirmed failures and timeouts use the shared status across methods', async () => {
  for (const [method, resultStatus, tone] of [
    ['card', 'failed', 'error'], ['upi', 'timed_out', 'warning'], ['cod', 'failed', 'error'],
  ]) {
    const setup = await fixture({ submit: async () => ({ status: resultStatus }) });
    setup.selectMethod(method);
    if (method === 'cod') await setup.verifyCod();
    if (method === 'card') setup.fillCard();
    await setup.pay();
    assert.equal(setup.block.querySelector('.payment-status').dataset.tone, tone);
    assert.match(setup.block.querySelector('.payment-status').textContent, /cart and details are saved/);
    assert.equal(setup.storage.size, 0);
    assert.equal(setup.removals.length, 0);
  }
});

test('card focus and initial input stay neutral; blur reveals only the relevant field error', async () => {
  for (const name of ['number', 'name', 'expiry', 'cvv']) {
    const setup = await fixture();
    const fields = [...setup.block.querySelectorAll('.payment-card-form input')];
    assert.ok(fields.every((input) => input.getAttribute('aria-invalid') === 'false'));
    assert.ok([...setup.block.querySelectorAll('.payment-card-error')].every((error) => error.hidden));
    const input = setup.block.querySelector(`.payment-card-${name}`);
    const error = setup.document.getElementById(input.getAttribute('aria-describedby'));
    input.focus();
    assert.equal(input.getAttribute('aria-invalid'), 'false');
    assert.equal(error.hidden, true);
    setup.fillCard({ [name]: 'invalid' });
    assert.equal(input.getAttribute('aria-invalid'), 'false');
    assert.equal(error.hidden, true);
    input.blur();
    assert.equal(input.getAttribute('aria-invalid'), 'true');
    assert.equal(error.hidden, false);
    assert.match(error.textContent, /approved fictional/);
    assert.equal(error.getAttribute('role'), 'status');
    assert.ok(fields.filter((field) => field !== input)
      .every((field) => field.getAttribute('aria-invalid') === 'false'));
    setup.fillCard();
    assert.equal(input.getAttribute('aria-invalid'), 'false');
    assert.equal(error.hidden, true);
    assert.equal(error.textContent, '');
    assert.equal(setup.requests.length, 0);
  }
});

test('Pay reveals every invalid card field, focuses the first and blocks IDs and requests', async () => {
  const setup = await fixture();
  assert.equal(setup.block.querySelector('.payment-pay').disabled, false);
  await setup.pay();
  const fields = [...setup.block.querySelectorAll('.payment-card-form input')];
  assert.ok(fields.every((input) => input.getAttribute('aria-invalid') === 'true'));
  assert.equal(setup.document.activeElement, fields[0]);
  assert.ok([...setup.block.querySelectorAll('.payment-card-error')]
    .every((error) => /approved fictional/.test(error.textContent)));
  assert.equal(setup.requests.length, 0);
  assert.equal(setup.storage.size, 0);
  setup.fillCard({ number: '4000 0000 0000 0000' });
  assert.equal(setup.block.querySelector('.payment-card-number').getAttribute('aria-invalid'), 'true');
  assert.ok(fields.slice(1).every((input) => input.getAttribute('aria-invalid') === 'false'));
  await setup.pay();
  assert.equal(setup.requests.length, 0);
  assert.equal(setup.storage.size, 0);
  setup.fillCard();
  assert.ok(fields.every((input) => input.getAttribute('aria-invalid') === 'false'));
  await setup.pay();
  assert.equal(setup.requests.length, 1);
  assert.equal(setup.removals.length, 1);
});

test('UPI ID uses blur and correction timing; Pay focuses it without validating hidden card fields', async () => {
  const setup = await fixture();
  setup.selectMethod('upi');
  setup.selectOption('id');
  const input = setup.block.querySelector('.payment-upi-id');
  const error = setup.block.querySelector('.payment-upi-error');
  input.focus();
  assert.equal(input.getAttribute('aria-invalid'), 'false');
  setup.fillUpi('invalid');
  assert.equal(error.hidden, true);
  input.blur();
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.match(error.textContent, /name@handle/);
  assert.equal(input.getAttribute('aria-describedby'), error.id);
  setup.fillUpi('still-invalid');
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  setup.fillUpi('demo@poc');
  assert.equal(input.getAttribute('aria-invalid'), 'false');
  assert.equal(error.textContent, '');
  setup.fillUpi('');
  await setup.pay();
  assert.equal(setup.document.activeElement, input);
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.ok([...setup.block.querySelectorAll('.payment-card-form input')]
    .every((field) => field.getAttribute('aria-invalid') === 'false'));
  assert.equal(setup.storage.size, 0);
  assert.equal(setup.requests.length, 0);
  setup.fillUpi('demo@poc');
  await setup.pay();
  assert.equal(setup.requests.length, 1);
});

test('switching methods preserves independent review state and COD needs no card or UPI fields', async () => {
  const setup = await fixture();
  const number = setup.block.querySelector('.payment-card-number');
  number.blur();
  assert.equal(number.getAttribute('aria-invalid'), 'true');
  setup.selectMethod('upi');
  setup.selectOption('id');
  const input = setup.block.querySelector('.payment-upi-id');
  assert.equal(input.getAttribute('aria-invalid'), 'false');
  assert.equal(setup.block.querySelector('.payment-upi-error').hidden, true);
  input.blur();
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  setup.selectOption('qr');
  assert.equal(setup.block.querySelector('.payment-upi-error').hidden, true);
  setup.selectOption('id');
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  setup.selectMethod('card');
  assert.equal(number.getAttribute('aria-invalid'), 'true');
  assert.ok([...setup.block.querySelectorAll('.payment-card-form input')].slice(1)
    .every((field) => field.getAttribute('aria-invalid') === 'false'));
  setup.selectMethod('cod');
  await setup.verifyCod();
  assert.equal(setup.block.querySelector('.payment-pay').disabled, false);
  await setup.pay();
  assert.equal(setup.requests.length, 1);
  assert.deepEqual(setup.requests[0].payment, { method: 'cod', outcome: 'success' });
});

test('UPI ID boundaries and validation feedback remain exact across repeated edits', async () => {
  const setup = await fixture();
  setup.selectMethod('upi');
  setup.selectOption('id');
  const input = setup.block.querySelector('.payment-upi-id');
  const error = setup.block.querySelector('.payment-upi-error');
  assert.equal(input.maxLength, 97);
  assert.equal(input.placeholder, 'demo@poc');
  input.blur();
  const maximum = `${'a'.repeat(64)}@${'b'.repeat(32)}`;
  for (const value of ['ab@cd', maximum, 'A._-0@Bank123']) {
    setup.fillUpi(value);
    assert.equal(input.getAttribute('aria-invalid'), 'false', value);
  }
  for (const value of [
    'a@cd', 'ab@c', `${'a'.repeat(65)}@bank`, `ab@${'b'.repeat(33)}`,
    'ab@1bank', ' demo@poc', 'demo@poc\n', 'demo@@poc',
  ]) {
    setup.fillUpi(value);
    assert.equal(input.getAttribute('aria-invalid'), 'true', JSON.stringify(value));
    assert.equal(error.textContent, 'Enter a UPI ID in name@handle format, for example demo@poc.');
  }
  assert.equal(setup.requests.length, 0);
});

test('processing protects submission and disclosure changes preserve the uncertain recovery ID', async () => {
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const setup = await fixture({ submit: () => pending });
  setup.fillCard();
  setup.selectOutcome('failure');
  await setup.pay();
  const firstId = setup.requests[0].id;
  assert.equal(setup.block.querySelector('.payment-pay').disabled, true);
  assert.equal(setup.block.querySelector('.payment-methods').disabled, true);
  assert.equal(setup.block.querySelector('.payment-simulation-outcome').disabled, true);
  assert.equal(setup.block.querySelector('.payment-card-number').disabled, true);
  assert.equal(setup.block.querySelector('.payment-status').dataset.tone, 'processing');
  setup.block.querySelector('summary').click();
  setup.block.querySelector('summary').click();
  await setup.pay();
  assert.equal(setup.requests.length, 1);
  assert.equal(JSON.parse(setup.storage.get(recoveryKey())).submissionId, firstId);
  finish({ status: 'unknown' });
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(setup.block.querySelector('.payment-status').dataset.tone, 'warning');
  setup.selectOutcome('success');
  assert.equal(JSON.parse(setup.storage.get(recoveryKey())).submissionId, firstId);
  assert.equal(setup.snapshot().payment.status, 'unknown');
  await setup.pay();
  assert.deepEqual(setup.lookups, [firstId]);
  assert.equal(setup.requests.length, 1);
  assert.equal(setup.removals.length, 1);
  assert.equal(setup.storage.size, 1);
});

test('uncertain transport errors keep warning feedback and the existing submission for recovery', async () => {
  const setup = await fixture({
    submit: async () => { throw Object.assign(new Error('offline'), { uncertain: true }); },
    check: async () => ({ status: 'processing' }),
  });
  setup.selectMethod('cod');
  await setup.verifyCod();
  await setup.pay();
  const { id } = setup.requests[0];
  assert.equal(setup.block.querySelector('.payment-status').dataset.tone, 'warning');
  assert.match(setup.block.querySelector('.payment-status').textContent, /could not be confirmed.*check the submission/);
  setup.selectContact('fail');
  await setup.pay();
  assert.deepEqual(setup.lookups, [id]);
  assert.equal(setup.requests.length, 1);
  assert.equal(setup.block.querySelector('.payment-status').dataset.tone, 'processing');
  assert.equal(JSON.parse(setup.storage.get(recoveryKey())).submissionId, id);
  assert.equal(setup.removals.length, 0);
});

test('billing editing stays quiet and payment attempts validate fields before creating a submission', async () => {
  for (const method of ['card', 'upi', 'cod']) {
    const setup = await fixture();
    setup.selectMethod(method);
    if (method === 'card') setup.fillCard();
    const independent = setup.snapshot().appState.checkoutDetails.billingAddress;
    if (method === 'cod') await setup.verifyCod();
    setup.setBilling(false, { addressLine1: 'Enter an address.' });
    assert.equal(setup.block.querySelector('.payment-status').hidden, true);
    assert.equal(setup.block.querySelector('.payment-issues').textContent, '');
    assert.equal(setup.block.querySelector('.payment-pay').disabled, false);
    assert.equal(setup.billingChecks(), 0);
    await setup.pay();
    assert.equal(setup.billingChecks(), 1);
    assert.equal(setup.requests.length, 0);
    assert.equal(setup.storage.size, 0);
    assert.equal(setup.block.querySelector('.payment-status').hidden, true);
    setup.setBilling(true);
    assert.equal(setup.snapshot().appState.checkoutDetails.billingAddress, independent);
    assert.equal(setup.block.querySelector('.payment-issues').textContent, '');
    setup.setBilling(false);
    assert.equal(setup.snapshot().appState.checkoutDetails.billingAddress, independent);
    await setup.pay();
    assert.equal(setup.requests.length, 1);
    assert.equal(setup.removals.length, 1);
  }
});

test('genuine recovered-checkout failures remain visible and block payment', async () => {
  const setup = await fixture();
  setup.fillCard();
  setup.failVerification();
  assert.equal(setup.block.querySelector('.payment-status').hidden, false);
  assert.match(setup.block.querySelector('.payment-status').textContent, /Checkout details could not be verified/);
  assert.match(setup.block.querySelector('.payment-issues').textContent, /Review Contact Information/);
  assert.equal(setup.block.querySelector('.payment-pay').disabled, true);
  await setup.pay();
  assert.equal(setup.billingChecks(), 0);
  assert.equal(setup.requests.length, 0);
});

const pendingSubmissionKey = recoveryKey();
const recoveryId = '11111111-1111-4111-8111-111111111111';

for (const outcome of ['successful', 'failed', 'timed_out', 'unknown', 'not-found']) {
  test(`detached recovery cannot commit ${outcome} effects or start another submission`, async () => {
    const pending = Promise.withResolvers();
    const setup = await fixture({ check: () => pending.promise });
    setup.storage.set(pendingSubmissionKey, recoveryRaw(recoveryId, [{ productId: 'P001', quantity: 1 }]));
    setup.selectMethod('cod');
    await setup.verifyCod();
    await setup.pay();
    setup.detach();
    const status = setup.block.querySelector('.payment-status').textContent;
    if (outcome === 'not-found') {
      pending.reject(Object.assign(new Error('Not found'), { code: 'NOT_FOUND' }));
    } else {
      pending.resolve({
        status: outcome,
        order: { orderId: recoveryId, lines: [{ productId: 'P001', quantity: 1 }] },
      });
    }
    await new Promise(setImmediate);
    assert.equal(setup.requests.length, 0);
    assert.equal(setup.navigations.length, 0);
    assert.equal(setup.removals.length, 0);
    assert.equal(JSON.parse(setup.storage.get(pendingSubmissionKey)).submissionId, recoveryId);
    assert.equal(setup.block.querySelector('.payment-status').textContent, status);
  });
}

test('a replacement Payment recovers completion and uses the real cart journal exactly once', async (t) => {
  const { clearPurchasedCartOnce } = await import('../scripts/state/app-state.js');
  const pending = Promise.withResolvers();
  const order = {
    orderId: recoveryId,
    lines: [{ productId: 'P001', variantId: 'red', quantity: 1 }],
  };
  const setup = await fixture({
    items: order.lines,
    submit: () => pending.promise,
    check: async () => ({ status: 'successful', order }),
    settleCart: clearPurchasedCartOnce,
  });
  const win = setup.document.defaultView;
  const journal = new Map();
  win.sessionStorage = {
    getItem: (key) => journal.get(key) ?? null,
    setItem: (key, value) => journal.set(key, value),
  };
  ['key', 'value'].forEach((name) => {
    const meta = setup.document.createElement('meta');
    meta.name = `custom-meta-${name}`;
    meta.content = name === 'key' ? 'product-source' : 'local';
    setup.document.head.append(meta);
  });
  ['window', 'document'].forEach((name) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {
      configurable: true, value: name === 'window' ? win : setup.document,
    });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  });
  t.after(setup.detach);
  const commerceKey = 'product-discovery.commerce.v3.local';
  const cart = [
    {
      productId: 'P001', variantId: 'red', quantity: 3, referenceUnitPriceMinor: 100,
    },
    { productId: 'P002', quantity: 1, referenceUnitPriceMinor: 200 },
  ];
  setup.storage.set(commerceKey, JSON.stringify({
    version: 3, source: 'local', cart, wishlistIds: ['P002'], savedForLater: [],
  }));
  setup.selectMethod('cod');
  await setup.verifyCod();
  await setup.pay();
  const { id } = setup.requests[0];
  setup.replace();
  pending.resolve({ status: 'successful', order });
  await new Promise(setImmediate);
  assert.equal(setup.navigations.length, 0);
  assert.equal(setup.removals.length, 0);
  assert.equal(JSON.parse(setup.storage.get(pendingSubmissionKey)).submissionId, id);
  setup.selectMethod('cod');
  await setup.verifyCod();
  await setup.pay();
  assert.deepEqual(setup.lookups, [id]);
  assert.equal(setup.requests.length, 1);
  assert.equal(setup.navigations.length, 1);
  assert.equal(setup.removals.length, 1);
  assert.equal(setup.storage.has(pendingSubmissionKey), true);
  const after = JSON.parse(setup.storage.get(commerceKey));
  assert.deepEqual(after.cart, [{ ...cart[0], quantity: 2 }, cart[1]]);
  assert.deepEqual(after.wishlistIds, ['P002']);
  assert.equal(clearPurchasedCartOnce(order.orderId, order.lines), true);
  assert.deepEqual(JSON.parse(setup.storage.get(commerceKey)), after);
  const savedJournal = JSON.parse(journal.get('product-discovery.completed-cart.v1.local'));
  assert.equal(savedJournal.orders[order.orderId].completed, true);
});

test('retired errors and finalizers cannot unlock a reconnected activation checking recovery', async () => {
  const old = Promise.withResolvers();
  const current = Promise.withResolvers();
  const setup = await fixture({ submit: () => old.promise, check: () => current.promise });
  setup.selectMethod('cod');
  await setup.verifyCod();
  await setup.pay();
  const { id } = setup.requests[0];
  setup.detach();
  setup.reconnect();
  await setup.pay();
  assert.equal(setup.block.querySelector('.payment-pay').disabled, true);
  old.reject(Object.assign(new Error('Response lost'), { uncertain: true }));
  await new Promise(setImmediate);
  assert.equal(setup.block.querySelector('.payment-pay').disabled, true);
  assert.equal(setup.block.querySelector('.payment-status').dataset.tone, 'processing');
  assert.equal(JSON.parse(setup.storage.get(pendingSubmissionKey)).submissionId, id);
  current.resolve({ status: 'processing' });
  await new Promise(setImmediate);
  assert.equal(setup.block.querySelector('.payment-pay').disabled, false);
  assert.equal(setup.requests.length, 1);
  assert.equal(setup.navigations.length, 0);
  assert.equal(setup.removals.length, 0);
});

test('an earlier QR failure cannot alter a reconnected Payment activation', async () => {
  const pending = Promise.withResolvers();
  const setup = await fixture({ loadQr: () => pending.promise });
  setup.selectMethod('upi');
  setup.block.querySelector('.payment-qr').dispatchEvent(new setup.document.defaultView.Event('error'));
  setup.block.querySelector('.payment-qr-retry').click();
  setup.detach();
  setup.reconnect();
  pending.reject(new Error('Retired QR request'));
  await new Promise(setImmediate);
  assert.equal(setup.block.querySelector('.payment-qr-retry').hidden, true);
  assert.equal(setup.block.querySelector('.payment-qr-status').textContent, 'Demo QR only. Not payable.');
});

test('an old submission cannot clear a newer recovery marker or reconcile its cart', async () => {
  const pending = Promise.withResolvers();
  const setup = await fixture({ submit: () => pending.promise });
  setup.selectMethod('cod');
  await setup.verifyCod();
  await setup.pay();
  const newer = '33333333-3333-4333-8333-333333333333';
  setup.storage.set(pendingSubmissionKey, recoveryRaw(newer, [{ productId: 'P001', quantity: 1 }]));
  pending.resolve({
    status: 'successful',
    order: { orderId: recoveryId, lines: [{ productId: 'P001', quantity: 1 }] },
  });
  await new Promise(setImmediate);
  assert.equal(JSON.parse(setup.storage.get(pendingSubmissionKey)).submissionId, newer);
  assert.equal(setup.navigations.length, 0);
  assert.equal(setup.removals.length, 0);
  await setup.pay();
  assert.deepEqual(setup.lookups, [newer]);
  assert.equal(setup.requests.length, 1);
  assert.equal(setup.navigations.length, 1);
  assert.equal(setup.removals.length, 1);
  assert.equal(JSON.parse(setup.storage.get(pendingSubmissionKey)).submissionId, newer);
});

test('storage-denied submission cannot dispatch or delete a different stored marker', async (t) => {
  const pending = Promise.withResolvers();
  const setup = await fixture({ submit: () => pending.promise });
  let readable = false;
  const storage = setup.document.defaultView.localStorage;
  const original = recoveryRaw(recoveryId, [{ productId: 'P001', quantity: 1 }]);
  setup.storage.set(pendingSubmissionKey, original);
  t.mock.method(storage, 'getItem', (key) => {
    if (!readable) throw new Error('Storage unavailable');
    return setup.storage.get(key) ?? null;
  });
  t.mock.method(storage, 'setItem', () => { throw new Error('Storage write denied'); });
  setup.selectMethod('cod');
  await setup.verifyCod();
  await setup.pay();
  assert.equal(setup.requests.length, 0);
  assert.match(setup.block.querySelector('.payment-status').textContent, /Enable local storage/);
  assert.equal(setup.storage.get(pendingSubmissionKey), original);
  readable = true;
  setup.refreshRecovery();
  await setup.pay();
  assert.deepEqual(setup.lookups, [recoveryId]);
  assert.equal(setup.requests.length, 0);
  assert.equal(setup.navigations.length, 1);
  assert.equal(setup.removals.length, 1);
  assert.equal(setup.storage.get(pendingSubmissionKey), original);
});

test('cart publication can retire a successful Payment view before navigation', async () => {
  const setup = await fixture({ settleCart: () => { setup.replace(); return true; } });
  setup.selectMethod('cod');
  await setup.verifyCod();
  await setup.pay();
  assert.equal(setup.removals.length, 1);
  assert.equal(setup.navigations.length, 0);
  assert.equal(setup.block.querySelector('.payment-content').isConnected, true);
});
