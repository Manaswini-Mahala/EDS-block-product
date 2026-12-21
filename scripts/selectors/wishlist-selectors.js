import { selectCommerceReadiness, selectWishlistMetadata } from './commerce-selectors.js';
import {
  canPurchaseProduct, resolveCartProduct, selectAddCapacity, selectCartUnitPrice,
} from './cart-selectors.js';
import { wishlistSorts } from '../config/wishlist.js';

/** @param {import('../models/product-discovery').ProductDiscoveryState} state
 * @param {import('../models/product-discovery').ProductPricingSnapshot} pricing
 * @param {{customerId: string, epoch: number} | null} principal
 * @param {string} [search] @param {string} [sort] */
export function selectWishlist(state, pricing, principal, search = '', sort = 'recent') {
  if (!wishlistSorts.some((value) => value === sort)) throw new TypeError('Invalid Wishlist sort.');
  const { commerce } = state;
  const { owner } = commerce;
  const authorized = commerce.mode === 'account' && !!principal && !!owner
    && owner.customerId === principal.customerId && owner.authEpoch === principal.epoch
    && owner.source === commerce.source;
  const readiness = selectCommerceReadiness(state);
  const products = new Map(state.products.map((product) => [product.id, product]));
  const all = authorized ? state.wishlistIds.map((id) => {
    const base = products.get(id);
    const variantId = base?.variants?.legacy === false ? base.variants.defaultSkuId : undefined;
    let product = base ?? null;
    if (base) {
      try { product = resolveCartProduct(base, variantId); } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        product = null;
      }
    }
    const metadata = selectWishlistMetadata(state, id);
    const addedAt = typeof metadata?.addedAt === 'number' && Number.isFinite(metadata.addedAt)
      ? metadata.addedAt : null;
    return Object.freeze({
      id,
      product,
      variantId,
      addedAt,
      money: product ? selectCartUnitPrice(pricing, id, variantId) : null,
      canRemove: readiness.canMutate && !!metadata?.entryId,
      canAdd: readiness.canMutate && state.status === 'ready'
        && state.catalogueRefresh.status === 'ready' && !!product
        && Number.isFinite(product.price) && canPurchaseProduct(product)
        && selectAddCapacity(state, product, variantId) >= 1,
    });
  }) : [];
  const query = search.trim().toLocaleLowerCase();
  const rows = all.filter((row) => !query || row.product?.name.toLocaleLowerCase().includes(query));
  rows.sort((a, b) => {
    if (sort === 'recent') return (b.addedAt ?? -Infinity) - (a.addedAt ?? -Infinity) || 0;
    if (sort === 'name') {
      if (!a.product || !b.product) return Number(!a.product) - Number(!b.product);
      return a.product.name.localeCompare(b.product.name, undefined, { sensitivity: 'base' });
    }
    if (!a.money || !b.money) return Number(!a.money) - Number(!b.money);
    return (sort === 'low' ? 1 : -1) * (a.money.minorUnits - b.money.minorUnits);
  });
  return Object.freeze({
    authorized,
    total: all.length,
    all: Object.freeze(all),
    rows: Object.freeze(rows),
    readiness,
  });
}

export default selectWishlist;
