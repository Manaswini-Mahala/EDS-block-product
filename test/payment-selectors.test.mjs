/* eslint-env node */
/* eslint-disable no-restricted-syntax */
import assert from 'node:assert/strict';
import test from 'node:test';
import { samePaymentMoney, selectPaymentReview, selectPayment } from '../scripts/selectors/payment-selectors.js';

const money = { currency: 'USD', fractionDigits: 2, minorUnits: 11800 };
const breakdown = Object.fromEntries(['subtotal', 'discount', 'tax', 'shipping', 'total'].map((key) => [key, money]));
const quote = {
  quoteId: 'quote', checkoutId: 'checkout', source: 'local', revision: 'a'.repeat(64), money, breakdown, expiresAt: 100,
};
const order = { canProceed: true, display: breakdown };

test('payment review requires exact Money and every existing displayed component', () => {
  assert.equal(selectPaymentReview(quote, order, 'local', 'checkout', 1).matches, true);
  for (const change of [{ currency: 'INR' }, { fractionDigits: 3 }, { minorUnits: 11801 }]) {
    assert.equal(samePaymentMoney(money, { ...money, ...change }), false);
    assert.equal(selectPaymentReview(
      { ...quote, money: { ...money, ...change } },
      order,
      'local',
      'checkout',
      1,
    ).reason, 'REVIEW_REQUIRED');
  }
  assert.equal(selectPaymentReview(
    quote,
    { ...order, display: { ...breakdown, tax: { ...money, minorUnits: 7 } } },
    'local',
    'checkout',
    1,
  ).reason, 'REVIEW_REQUIRED');
});

test('payment review fails closed for missing, expired, wrong-source and ineligible evidence', () => {
  assert.equal(selectPaymentReview(quote, order, 'local', 'checkout', 100).reason, 'QUOTE_EXPIRED');
  assert.equal(selectPaymentReview(quote, order, 'dummyjson', 'checkout', 1).reason, 'SOURCE_MISMATCH');
  assert.equal(selectPaymentReview(quote, order, 'local', 'other', 1).matches, false);
  assert.equal(selectPaymentReview(null, order, 'local', 'checkout', 1).matches, false);
  assert.equal(selectPaymentReview(quote, { ...order, canProceed: false }, 'local', 'checkout', 1).matches, false);
});

test('cross-source exposure remains visible but recovered attempts never imply a current-cart association', () => {
  const payment = {
    quote,
    attempts: {
      old: {
        attemptId: 'old',
        source: 'dummyjson',
        status: 'Timed out',
        paymentVerified: false,
        reconciliationRequired: true,
        paymentAuthorization: null,
      },
    },
    operation: { status: 'ready' },
  };
  const result = selectPayment(payment, 'local', 100);
  assert.equal(result.otherSourceUnresolved, true);
  assert.equal(result.attempts.length, 0);
  assert.equal(result.currentCartAttemptId, null);
  assert.equal(result.quoteExpired, true);
});
