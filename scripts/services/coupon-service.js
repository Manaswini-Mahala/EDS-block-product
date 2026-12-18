import checkoutConfig from '../config/checkout.js';
import loadCouponConfiguration from '../config/coupons.js';
import { isProductSource } from '../config/product-sources.js';
import { resolveCartProduct } from '../selectors/cart-selectors.js';
import { ProductServiceError } from './product-service.js';

/** @typedef {import('../models/order').CouponDefinition} CouponDefinition */
/** @typedef {import('../models/order').CouponEligibilityInput} CouponEligibilityInput */
/** @typedef {{readonly coupons: readonly CouponDefinition[]}} CouponConfiguration */

/** @param {CouponDefinition} definition
 * @param {number | undefined} subtotalMinor @param {number} [now]
 * @returns {import('../models/order').CouponEligibilityResult} */
export function validateCouponEligibility(definition, subtotalMinor, now = Date.now()) {
  if (!Number.isSafeInteger(now) || now < 0) {
    throw new ProductServiceError('INVALID_DATA', 'Coupon clock is invalid.');
  }
  if (!definition.active) {
    return { status: 'invalid', reason: 'inactive', message: 'This coupon is not active.' };
  }
  if (definition.expiresAt && now >= Date.parse(definition.expiresAt)) {
    return { status: 'invalid', reason: 'expired', message: 'This coupon has expired.' };
  }
  if (definition.minimumSubtotalMinor != null) {
    if (typeof subtotalMinor !== 'number' || !Number.isSafeInteger(subtotalMinor)
      || subtotalMinor < 0) {
      return { status: 'invalid', reason: 'unavailable', message: 'Current merchandise prices could not be verified.' };
    }
    if (subtotalMinor < definition.minimumSubtotalMinor) {
      return {
        status: 'invalid',
        reason: 'minimum',
        message: 'The merchandise subtotal is below this coupon\'s minimum.',
        minimumSubtotalMinor: definition.minimumSubtotalMinor,
      };
    }
  }
  return { status: 'valid' };
}

/** @param {import('../models/commerce').MerchandiseInput} snapshot
 * @param {import('../models/product').ProductSource} source */
export function cartFingerprint(snapshot, source) {
  const products = new Map(snapshot.products.map((product) => [product.id, product]));
  return JSON.stringify([source, checkoutConfig.ruleRevision, snapshot.cart.map((entry) => {
    const base = products.get(entry.productId);
    let product;
    try { product = base && resolveCartProduct(base, entry.variantId); } catch { product = null; }
    return [entry.productId, entry.variantId ?? null, entry.quantity,
      product?.price, product?.stock, product?.availability];
  })]);
}

/** @param {{
 * loadConfiguration?: () => CouponConfiguration | Promise<CouponConfiguration>,
 * request?: (code: string, context: CouponEligibilityInput) => boolean | Promise<boolean>,
 * now?: () => number
 * }} [options] */
export default function createCouponService({
  loadConfiguration = loadCouponConfiguration,
  request = async () => true,
  now = Date.now,
} = {}) {
  /** @template {CouponEligibilityInput} Context
   * @param {string} code @param {Context} context
   * @returns {Promise<import('../models/order').CouponValidationResult>} */
  async function validateCoupon(code, context) {
    if (!isProductSource(context.source) || !context.hasItems) {
      return Object.freeze({
        status: 'invalid', reason: 'empty', message: 'Add products before applying a coupon.',
      });
    }
    const configuration = await loadConfiguration();
    const definition = configuration.coupons.find((entry) => entry.code === code);
    if (definition) {
      const eligibility = validateCouponEligibility(definition, context.subtotalMinor, now());
      if (eligibility.status !== 'valid') return Object.freeze(eligibility);
    }
    const accepted = definition && await request(code, context);
    if (!accepted) {
      return Object.freeze({
        status: 'invalid', reason: 'invalid', message: 'This coupon code is not valid.',
      });
    }
    const eligibility = validateCouponEligibility(definition, context.subtotalMinor, now());
    if (eligibility.status !== 'valid') return Object.freeze(eligibility);
    return Object.freeze({ status: 'valid', message: `${code} applied.`, definition });
  }
  return { validateCoupon };
}
