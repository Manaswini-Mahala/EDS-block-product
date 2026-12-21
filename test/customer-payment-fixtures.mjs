import createAuthState from '../scripts/state/auth-state.js';
import { session, customerId } from './auth-fixtures.mjs';

export { customerId };
export const submissionId = '22222222-2222-4222-8222-222222222222';
export const orderId = '11111111-1111-4111-8111-111111111111';
export const fulfillment = {
  recipientName: 'Synthetic Customer', email: 'synthetic@example.test', mobile: '+91 9876543210',
  deliveryAddress: { line1: 'Synthetic street', line2: '', city: 'Bengaluru',
    region: 'Karnataka', postalCode: '560001', countryCode: 'IN' },
};
export const purchasedLines = [{ productId: 'P001', quantity: 2 }];
export const recoveryKey = (source = 'local', owner = customerId) => `product-discovery.payment-submission.v2.${source}.${owner}`;
export const recoveryRaw = (id = submissionId, lines = purchasedLines, source = 'local', owner = customerId) => JSON.stringify({
  version: 2, source, customerId: owner, submissionId: id, purchasedLines: lines,
});
export function verifiedAuthState(now = Date.now()) {
  const state = createAuthState();
  const identity = session(now);
  identity.session.idleExpiresAt = now + 1800000;
  identity.session.absoluteExpiresAt = now + 28800000;
  state.setIdentity('authenticated', 'restored', identity);
  return state;
}
export function customerOrder(method = 'card', source = 'local', currency = 'USD') {
  const money = (minorUnits, code = currency) => ({ currency: code, fractionDigits: 2, minorUnits });
  const totals = (code) => ({ subtotal: money(200, code), discount: money(0, code),
    tax: money(0, code), shipping: money(0, code), total: money(200, code) });
  const rate = { base: 'USD', target: currency, rate: 1, asOf: '2026-12-01',
    provider: 'Synthetic fixture', fetchedAt: 1000, expiresAt: 2000 };
  return {
    version: 1, orderId, orderReference: 'ORD-111111111111', source,
    completedAt: new Date(1000).toISOString(),
    lines: [{ productId: 'P001', name: 'Historical synthetic product', image: null, quantity: 2,
      unitPrice: money(100), lineTotal: money(200),
      canonicalUnitPrice: money(100, 'USD'), canonicalLineTotal: money(200, 'USD') }],
    canonicalTotals: totals('USD'), displayedTotals: totals(currency),
    shippingMethodId: 'standard', couponCode: null, fulfillment,
    pricingEvidence: { ruleRevision: 1, coupon: null,
      fx: { base: rate.base, target: rate.target, rate: rate.rate, asOf: rate.asOf }, rate },
    paymentMethod: method, outcome: method === 'cod' ? 'accepted' : 'simulated',
    paymentStatus: method === 'cod' ? 'due_on_delivery' : 'simulated_paid',
  };
}
export function customerResult(status = 'successful', method = 'card', source = 'local', currency = 'USD') {
  return { submissionId, status, orderId: status === 'successful' ? orderId : null,
    updatedAt: 1000, ...(status === 'successful' ? { order: customerOrder(method, source, currency) } : {}) };
}
export function paymentInput(method = 'card', source = 'local') {
  return { source, items: purchasedLines, shippingMethodId: 'standard', couponCode: null,
    expectedMoney: { currency: method === 'upi' ? 'INR' : 'USD', fractionDigits: 2, minorUnits: 200 },
    payment: { method, outcome: 'success', ...(method === 'upi' ? { option: 'id' } : {}) }, fulfillment };
}
