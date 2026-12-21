import { selectCommerceReadiness } from './commerce-selectors.js';
import {
  canPurchaseProduct, resolveCartProduct, selectAddCapacity, selectCartUnitPrice,
} from './cart-selectors.js';

/** @param {import('../models/customer-payment').CustomerOrderSnapshot} order
 * @param {import('../models/product-discovery').ProductDiscoveryState} state
 * @param {import('../models/product-discovery').ProductPricingSnapshot} pricing
 * @param {{customerId: string, epoch: number} | null} principal */
export function selectBuyAgain(order, state, pricing, principal) {
  const { owner } = state.commerce;
  const ready = selectCommerceReadiness(state).canMutate && state.commerce.mode === 'account'
    && !!principal && owner?.customerId === principal.customerId
    && owner.authEpoch === principal.epoch
    && state.commerce.source === order.source && state.status === 'ready'
    && state.catalogueRefresh.status === 'ready';
  return order.lines.map((line) => {
    const base = state.products.find((product) => product.id === line.productId);
    let product = null;
    if (base) {
      try { product = resolveCartProduct(base, line.variantId); } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
    }
    const money = product ? selectCartUnitPrice(pricing, line.productId, line.variantId) : null;
    const eligible = ready && !!product && !!money && canPurchaseProduct(product)
      && product.availability === true && typeof product.stock === 'number'
      && Number.isSafeInteger(product.stock) && Number.isFinite(product.price)
      && selectAddCapacity(state, product, line.variantId) >= line.quantity;
    return Object.freeze({ line, eligible, money });
  });
}
export default selectBuyAgain;
