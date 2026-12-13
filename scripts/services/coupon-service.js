import checkoutConfig from '../config/checkout.js';
import loadCouponConfiguration from '../config/coupons.js';
import { resolveCartProduct } from '../selectors/cart-selectors.js';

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

export default function createCouponService({
  loadConfiguration = loadCouponConfiguration,
  request = async () => true,
} = {}) {
  async function validateCoupon(code, context) {
    if (!['local', 'dummyjson'].includes(context.source) || !context.hasItems) {
      return Object.freeze({ status: 'invalid', message: 'Add products before applying a coupon.' });
    }
    const configuration = await loadConfiguration();
    const definition = configuration.coupons.find((entry) => entry.code === code && entry.active);
    const accepted = definition && await request(code, context);
    if (!accepted) {
      return Object.freeze({ status: 'invalid', message: 'This coupon code is not valid.' });
    }
    return Object.freeze({ status: 'valid', message: `${code} applied.`, definition });
  }
  return { validateCoupon };
}
