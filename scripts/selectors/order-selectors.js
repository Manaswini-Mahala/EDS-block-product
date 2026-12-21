/* eslint-env es2021 */
import checkoutConfig, { shippingMethods } from '../config/checkout.js';
import { isCouponDefinition } from '../config/coupons.js';
import { canonicalPriceMinor, resolveCartProduct, selectCart } from './cart-selectors.js';
import { validateCouponEligibility } from '../services/coupon-service.js';

/** @typedef {import('../models/currency').Money} Money */
/** @typedef {import('../models/services').CurrencyServiceContract} CurrencyService */

const maximum = BigInt(Number.MAX_SAFE_INTEGER);
/** @param {number} minorUnits @returns {Money} */
const money = (minorUnits) => Object.freeze({ currency: 'USD', fractionDigits: 2, minorUnits });
/** @param {bigint} amount @param {number} basisPoints */
const halfUp = (amount, basisPoints) => (amount * BigInt(basisPoints) + 5000n) / 10000n;

/** @param {import('../models/commerce').MerchandiseInput} snapshot
 * @param {import('../models/order').CouponDefinition | null} [coupon]
 * @param {string} [shippingMethodId] @param {number} [now]
 * @returns {import('../models/order').OrderCalculation} */
export function calculateOrderTotals(snapshot, coupon = null, shippingMethodId = 'standard', now = Date.now()) {
  const shipping = shippingMethods.find((method) => method.id === shippingMethodId);
  if (!shipping) return Object.freeze({ status: 'invalid', reason: 'Invalid shipping selection.', totals: null });
  const products = new Map(snapshot.products.map((product) => [product.id, product]));
  let subtotal = 0n;
  let itemCount = 0n;
  const valid = snapshot.cart.every((entry) => {
    const base = products.get(entry.productId);
    let product;
    try { product = base && resolveCartProduct(base, entry.variantId); } catch { return false; }
    const minor = product?.sourceCurrency === 'USD' ? canonicalPriceMinor(product.price) : null;
    if (minor === null || !Number.isSafeInteger(entry.quantity)
      || entry.quantity <= 0) return false;
    subtotal += BigInt(minor) * BigInt(entry.quantity);
    itemCount += BigInt(entry.quantity);
    return subtotal <= maximum && itemCount <= maximum;
  });
  if (!valid) return Object.freeze({ status: 'invalid', reason: 'Current prices or quantities cannot be calculated safely.', totals: null });
  if (coupon !== null && (!isCouponDefinition(coupon) || !coupon.active)) {
    return Object.freeze({ status: 'invalid', reason: 'Coupon has not been validated.', totals: null });
  }
  if (coupon) {
    const eligibility = validateCouponEligibility(coupon, Number(subtotal), now);
    if (eligibility.status !== 'valid') {
      return Object.freeze({ status: 'invalid', reason: eligibility.message, totals: null });
    }
  }
  let discount = 0n;
  if (coupon) {
    discount = coupon.type === 'fixed' ? BigInt(coupon.amountMinor)
      : halfUp(subtotal, coupon.basisPoints);
  }
  const limited = coupon && coupon.maximumDiscountMinor != null
    && discount > BigInt(coupon.maximumDiscountMinor)
    ? BigInt(coupon.maximumDiscountMinor) : discount;
  const capped = limited > subtotal ? subtotal : limited;
  const tax = halfUp(subtotal - capped, checkoutConfig.taxBasisPoints);
  const total = subtotal - capped + tax + BigInt(shipping.priceMinor);
  if (total > maximum) return Object.freeze({ status: 'invalid', reason: 'The order exceeds the supported amount.', totals: null });
  return Object.freeze({
    status: 'ready',
    reason: null,
    itemCount: Number(itemCount),
    shipping,
    totals: Object.freeze({
      subtotal: money(Number(subtotal)),
      discount: money(Number(capped)),
      tax: money(Number(tax)),
      shipping: money(shipping.priceMinor),
      total: money(Number(total)),
    }),
  });
}

/** @param {readonly {readonly lineTotal: Money | null}[]} lines
 * @param {import('../models/order').OrderTotals} totals
 * @param {import('../models/currency').ExchangeRate} quote
 * @param {Pick<CurrencyService, 'convertMoney'>} currencyService */
export function calculateDisplayTotals(lines, totals, quote, currencyService) {
  if (lines.some((line) => !line.lineTotal
    || line.lineTotal.currency !== quote.target)) throw new Error('Prices unavailable');
  const subtotal = lines.reduce((sum, line) => sum
    + BigInt((/** @type {NonNullable<typeof line.lineTotal>} */ (line.lineTotal)).minorUnits), 0n);
  const discount = currencyService.convertMoney(totals.discount, quote);
  const shipping = currencyService.convertMoney(totals.shipping, quote);
  const tax = currencyService.convertMoney(totals.tax, quote);
  const total = subtotal - BigInt(discount.minorUnits)
    + BigInt(shipping.minorUnits) + BigInt(tax.minorUnits);
  if (subtotal > maximum || total > maximum || total < 0n) {
    throw new Error('Unsafe display total');
  }
  return Object.freeze({
    subtotal: Object.freeze({ ...tax, minorUnits: Number(subtotal) }),
    discount,
    shipping,
    tax,
    total: Object.freeze({ ...tax, minorUnits: Number(total) }),
  });
}

/** @param {import('../models/order').OrderSelectionInput} snapshot
 * @param {import('../models/currency').OrderPricingInput | null | undefined} pricing
 * @param {import('../models/order').OrderSelectionPreferences} preferences
 * @param {Pick<CurrencyService, 'convertMoney'>} currencyService */
export function selectOrder(
  snapshot,
  pricing,
  preferences,
  currencyService,
  accountPaymentsEnabled = false,
) {
  const cart = selectCart(snapshot, pricing, accountPaymentsEnabled);
  const { coupon, appliedCoupon } = preferences;
  const calculation = calculateOrderTotals(
    snapshot,
    appliedCoupon?.definition ?? null,
    preferences.shippingMethodId,
  );
  const reasons = [...new Set(cart.lines.flatMap((line) => line.issues))];
  if (!snapshot.cart.length) reasons.push('Your cart is empty.');
  if (!cart.verified) reasons.push('Verify current prices and stock before continuing.');
  if (calculation.status !== 'ready') reasons.push(calculation.reason);
  if (coupon.status === 'pending') reasons.push('Your coupon is being verified.');
  let display = null;
  const pending = coupon.status === 'pending' && !appliedCoupon;
  if (calculation.status === 'ready' && pricing?.status === 'ready' && !pending) {
    try {
      display = calculateDisplayTotals(
        cart.lines,
        calculation.totals,
        pricing.quote,
        currencyService,
      );
    } catch { reasons.push('Display prices cannot be calculated safely.'); }
  }
  if (!display) reasons.push('Current order prices are unavailable.');
  const diagnostics = snapshot.commerce?.mode === 'account'
    ? [preferences.persistence] : [snapshot.commercePersistence, preferences.persistence];
  const persistenceReady = diagnostics.every((value) => (
    value.writeStatus === 'success' || (['empty', 'success'].includes(value.readStatus)
    && value.writeStatus === 'idle')
  ));
  if (!persistenceReady) reasons.push('Save your current selections before continuing.');
  const canProceed = cart.canCheckout && calculation.status === 'ready' && display !== null
    && persistenceReady && coupon.status !== 'pending';
  return Object.freeze({
    cart,
    calculation,
    display,
    reasons: Object.freeze([...new Set(reasons)]),
    merchandiseEligible: cart.canCheckout,
    calculationValid: calculation.status === 'ready' && display !== null,
    persistenceReady,
    workflowAvailable: checkoutConfig.implementedSteps.includes('checkout'),
    canProceed,
  });
}
