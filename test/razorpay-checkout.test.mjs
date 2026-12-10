/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import createRazorpayCheckout from '../scripts/utils/razorpay-checkout.js';

function fixture() {
  const doc = {};
  let options;
  let failure;
  let opens = 0;
  let current = true;
  const callbacks = [];
  class Razorpay {
    constructor(value) {
      options = value;
      this.on = (name, callback) => { assert.equal(name, 'payment.failed'); failure = callback; };
      this.open = () => { opens += 1; };
      this.close = () => {};
    }
  }
  const money = { currency: 'USD', fractionDigits: 2, minorUnits: 11800 };
  const attempt = {
    attemptId: 'attempt',
    checkoutId: 'checkout',
    source: 'local',
    status: 'Pending',
    quoteId: 'quote',
    quoteExpired: false,
    money,
    provider: { orderId: 'order_fiction', keyId: 'rzp_test_fiction' },
  };
  const quote = {
    quoteId: 'quote', checkoutId: 'checkout', source: 'local', money, expiresAt: 2000,
  };
  const input = {
    attempt,
    quote,
    isCurrent: () => current,
    onVerify: (value) => callbacks.push(value),
    onDismiss: () => callbacks.push('dismiss'),
    onFailure: () => callbacks.push('failed'),
  };
  return {
    doc,
    input,
    callbacks,
    adapter: createRazorpayCheckout({ document: doc, load: async () => Razorpay, now: () => 1000 }),
    options: () => options,
    failure: () => failure(),
    opens: () => opens,
    stale: () => { current = false; },
  };
}

test('hosted Cards only, exact Money, no PII prefill, no internal retries', async () => {
  const value = fixture();
  await value.adapter.open(value.input);
  assert.equal(value.opens(), 1);
  const options = value.options();
  assert.equal(options.amount, 11800);
  assert.equal(options.currency, 'USD');
  assert.equal(options.order_id, 'order_fiction');
  assert.equal(options.prefill, undefined);
  assert.equal(options.notes, undefined);
  assert.equal(options.retry.enabled, false);
  assert.equal(options.config.display.preferences.show_default_blocks, false);
  assert.deepEqual(options.config.display.blocks.cards_only.instruments, [{ method: 'card' }]);
  await assert.rejects(value.adapter.open(value.input), /already active/);
  const other = createRazorpayCheckout({ document: value.doc, load: () => assert.fail('Duplicate load') });
  await assert.rejects(other.open(value.input), /already active/);
  value.adapter.close();
});

test('callbacks are order-correlated, once-only and discarded after a stale launch', async () => {
  const value = fixture();
  await value.adapter.open(value.input);
  value.options().handler({ razorpay_order_id: 'order_other', razorpay_payment_id: 'pay_fiction', razorpay_signature: 'a'.repeat(64) });
  await Promise.resolve();
  assert.deepEqual(value.callbacks, ['failed']);
  value.adapter.close();
  await value.adapter.open(value.input);
  value.stale();
  value.options().handler({ razorpay_order_id: 'order_fiction', razorpay_payment_id: 'pay_fiction', razorpay_signature: 'a'.repeat(64) });
  value.options().modal.ondismiss(); value.failure();
  await Promise.resolve();
  assert.deepEqual(value.callbacks, ['failed']);
  value.adapter.close();
});

test('valid callback remains transient and expired/mismatched authorization fails closed', async () => {
  const value = fixture();
  await value.adapter.open(value.input);
  value.options().handler({ razorpay_order_id: 'order_fiction', razorpay_payment_id: 'pay_fiction', razorpay_signature: 'b'.repeat(64) });
  value.options().modal.ondismiss();
  await Promise.resolve();
  assert.equal(value.callbacks.length, 1);
  assert.equal(value.callbacks[0].attemptId, 'attempt');
  value.adapter.close();
  value.input.quote.money = { ...value.input.quote.money, minorUnits: 1 };
  await assert.rejects(value.adapter.open(value.input), /authorization/);
  value.input.quote.money = value.input.attempt.money;
  value.input.attempt.paymentAuthorization = { status: 'ready', freshQuoteId: 'quote', expiresAt: 1000 };
  await assert.rejects(value.adapter.open(value.input), /authorization/);
});

test('SDK unavailability releases modal ownership for an explicit retry', async () => {
  const value = fixture();
  const broken = createRazorpayCheckout({ document: value.doc, load: async () => { throw new Error('offline'); }, now: () => 1000 });
  await assert.rejects(broken.open(value.input), /preserved/);
  await value.adapter.open(value.input);
  value.adapter.close();
});

test('a late SDK load cannot close a newer launch after cleanup', async () => {
  const value = fixture();
  let release;
  const delayed = new Promise((resolve) => { release = resolve; });
  const adapter = createRazorpayCheckout({
    document: value.doc,
    load: () => delayed,
    now: () => 1000,
  });
  const opening = adapter.open(value.input);
  adapter.close();
  await value.adapter.open(value.input);
  release(() => {});
  assert.equal(await opening, false);
  await assert.rejects(adapter.open(value.input), /already active/);
  value.adapter.close();
});
