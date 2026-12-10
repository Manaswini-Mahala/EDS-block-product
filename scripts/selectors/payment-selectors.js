/** @param {import('../models/currency').Money | null | undefined} first
 * @param {import('../models/currency').Money | null | undefined} second */
export function samePaymentMoney(first, second) {
  return !!first && !!second && first.currency === second.currency
    && first.fractionDigits === second.fractionDigits && first.minorUnits === second.minorUnits;
}

/** @param {import('../models/payment').PaymentQuote | null} quote
 * @param {{display: import('../models/order').OrderTotals | null,
 * canProceed: boolean} | null} order
 * @param {string} source @param {string | null} checkoutId @param {number} now */
export function selectPaymentReview(quote, order, source, checkoutId, now) {
  let reason = null;
  const display = order?.display;
  if (!quote || !order?.canProceed || !display) reason = 'ORDER_UNAVAILABLE';
  else if (quote.source !== source || quote.checkoutId !== checkoutId) reason = 'SOURCE_MISMATCH';
  else if (quote.expiresAt <= now) reason = 'QUOTE_EXPIRED';
  else if (quote.money.minorUnits <= 0 || !samePaymentMoney(quote.money, display.total)
    || !Object.keys(quote.breakdown).every((key) => samePaymentMoney(
      quote.breakdown[/** @type {keyof import('../models/order').OrderTotals} */ (key)],
      display[/** @type {keyof import('../models/order').OrderTotals} */ (key)],
    ))) reason = 'REVIEW_REQUIRED';
  return Object.freeze({ matches: reason === null, reason });
}

/** @param {import('../models/payment').PaymentState} payment @param {string} source
 * @param {number} now */
export function selectPayment(payment, source, now) {
  const attempts = Object.values(payment.attempts);
  const unresolved = attempts.filter((attempt) => !attempt.paymentVerified
    || attempt.reconciliationRequired);
  return Object.freeze({
    attempts: Object.freeze(attempts.filter((attempt) => attempt.source === source)),
    otherSourceUnresolved: unresolved.some((attempt) => attempt.source !== source),
    recoveryRequired: payment.recoveryRequired,
    quoteExpired: !!payment.quote && payment.quote.expiresAt <= now,
    authorizationReady: Object.freeze(attempts.filter((attempt) => attempt.source === source
      && attempt.status === 'Pending' && attempt.paymentAuthorization?.status === 'ready'
      && attempt.paymentAuthorization.expiresAt > now).map((attempt) => attempt.attemptId)),
    currentCartAttemptId: null,
  });
}
