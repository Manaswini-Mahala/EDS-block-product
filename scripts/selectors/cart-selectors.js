/* eslint-env es2021 */
import { resolveProductVariant } from './product-variant-selectors.js';

/** @param {string} productId @param {string | undefined} variantId */
export function cartIdentity(productId, variantId) {
  return JSON.stringify([productId, variantId ?? null]);
}

/** @param {string} productId @param {string | undefined} variantId */
export function cartPriceKey(productId, variantId) {
  return variantId === undefined ? productId : `${productId}::${variantId}`;
}

/** @param {import('../models/product').Product} product @param {string | undefined} variantId
 * @returns {string | undefined} */
export function normalizeCartVariantId(product, variantId) {
  const group = product.variantGroups?.[0];
  if (!group) {
    if (variantId !== undefined) throw new RangeError('This product has no matching variant.');
    return undefined;
  }
  const selectedId = variantId ?? group.defaultVariantId;
  if (!group.options.some((option) => option.id === selectedId)) {
    throw new RangeError('Unknown product variant.');
  }
  return selectedId === group.defaultVariantId ? undefined : selectedId;
}

/** @param {import('../models/product').Product} product @param {string | undefined} variantId */
export function resolveCartProduct(product, variantId) {
  const normalized = normalizeCartVariantId(product, variantId);
  const group = product.variantGroups?.[0];
  return group ? resolveProductVariant(product, normalized
    ? { [group.id]: normalized } : {}).product : product;
}

/** @param {readonly import('../models/commerce').CartEntry[]} cart @param {string} productId */
export function selectProductCartQuantity(cart, productId) {
  return cart.reduce((total, entry) => (entry.productId === productId
    ? total + entry.quantity : total), 0);
}

/** @param {unknown} price */
export function canonicalPriceMinor(price) {
  if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) return null;
  const [mantissa, power = '0'] = String(price).split('e');
  const [integer, fraction = ''] = mantissa.split('.');
  const exponent = Number(power) - fraction.length + 2;
  const coefficient = BigInt(integer + fraction);
  const denominator = exponent < 0 ? 10n ** BigInt(-exponent) : 1n;
  const numerator = exponent > 0 ? coefficient * (10n ** BigInt(exponent)) : coefficient;
  const rounded = (numerator + denominator / 2n) / denominator;
  return rounded <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(rounded) : null;
}

/** @param {Pick<import('../models/commerce').CommerceState, 'cart'>} snapshot
 * @param {import('../models/product').Product} product */
export function selectAddCapacity(snapshot, product) {
  const quantity = selectProductCartQuantity(snapshot.cart, product.id);
  return product.availability === false ? 0
    : Math.max(0, (product.stock ?? Number.MAX_SAFE_INTEGER) - quantity);
}

/** @param {Pick<import('../models/product-discovery').ProductDiscoveryState,
 * 'products' | 'cart' | 'savedForLater' | 'catalogueRefresh'>} snapshot
 * @param {import('../models/currency').ProductPricingSnapshot | null | undefined} pricing */
export function selectCart(snapshot, pricing) {
  const products = new Map(snapshot.products.map((product) => [product.id, product]));
  const productQuantities = new Map(snapshot.products.map((product) => [
    product.id, selectProductCartQuantity(snapshot.cart, product.id),
  ]));
  const lines = snapshot.cart.map((entry) => {
    const baseProduct = products.get(entry.productId);
    let product = baseProduct;
    const issues = [];
    if (!baseProduct) issues.push('This product is no longer available.');
    else {
      try { product = resolveCartProduct(baseProduct, entry.variantId); } catch {
        product = undefined;
        issues.push('This product configuration is no longer available.');
      }
      if (product?.availability === false) issues.push('This product is unavailable.');
      if (product?.stock === undefined) issues.push('Stock quantity could not be verified.');
      else if ((productQuantities.get(entry.productId) ?? 0) > product.stock) {
        issues.push(`Only ${product.stock} available across configurations. Reduce the quantity or remove an item.`);
      }
    }
    const priceKey = cartPriceKey(entry.productId, entry.variantId);
    const unitPrice = pricing?.status === 'ready'
      && Object.prototype.hasOwnProperty.call(pricing.amounts, priceKey)
      ? pricing.amounts[priceKey] : null;
    let lineTotal = null;
    if (unitPrice) {
      const total = BigInt(unitPrice.minorUnits) * BigInt(entry.quantity);
      if (total <= BigInt(Number.MAX_SAFE_INTEGER)) {
        lineTotal = Object.freeze({ ...unitPrice, minorUnits: Number(total) });
      } else issues.push('The line total exceeds the supported amount. Reduce the quantity.');
    } else issues.push('Current price is unavailable.');
    const currentPriceMinor = canonicalPriceMinor(product?.price);
    return Object.freeze({
      ...entry,
      product,
      unitPrice,
      lineTotal,
      currentPriceMinor,
      priceChanged: currentPriceMinor !== null && entry.referenceUnitPriceMinor !== null
        && currentPriceMinor !== entry.referenceUnitPriceMinor,
      issues: Object.freeze(issues),
    });
  });
  const verified = snapshot.catalogueRefresh?.status === 'ready';
  return Object.freeze({
    lines: Object.freeze(lines),
    saved: Object.freeze(snapshot.savedForLater.map((entry) => {
      const baseProduct = products.get(entry.productId);
      /** @type {import('../models/product').Product | null | undefined} */
      let product = baseProduct;
      if (baseProduct) {
        try {
          product = resolveCartProduct(baseProduct, entry.variantId);
        } catch { product = null; }
      }
      return Object.freeze({ ...entry, product });
    })),
    canCheckout: verified && lines.length > 0 && lines.every((line) => !line.issues.length),
    verified,
  });
}
