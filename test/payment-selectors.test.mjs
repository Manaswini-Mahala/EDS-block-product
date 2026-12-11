/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import { samePaymentMoney } from '../scripts/selectors/payment-selectors.js';

const usd = { currency: 'USD', fractionDigits: 2, minorUnits: 11800 };

test('payment Money equality compares currency, fraction digits and minor units only', () => {
  assert.equal(samePaymentMoney(usd, { ...usd }), true);
  assert.equal(samePaymentMoney(usd, { ...usd, currency: 'INR' }), false);
  assert.equal(samePaymentMoney(usd, { ...usd, fractionDigits: 0 }), false);
  assert.equal(samePaymentMoney(usd, { ...usd, minorUnits: 11801 }), false);
  assert.equal(samePaymentMoney(usd, null), false);
});
