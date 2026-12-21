/* eslint-env es2021 */
import {
  resolveProductVariant, resolveEffectiveProduct, variantSelectionSummary,
} from './product-variant-selectors.js';
import { skuCommerceEnabled } from '../config/checkout.js';
import { selectCommerceReadiness, selectCartCapabilities, selectAccountCartCheckout } from './commerce-selectors.js';
import { accountCartPaymentsEnabled } from '../config/payment.js';

/** @param {string} productId @param {string | undefined} variantId */
export function cartIdentity(productId, variantId) {
  return JSON.stringify([productId, variantId ?? null]);
}

/** @param {string} productId @param {string | undefined} variantId */
export function cartPriceKey(productId, variantId) {
  return variantId === undefined ? productId : cartIdentity(productId, variantId);
}

/** @param {import('../models/product').Product} product */
export function canPurchaseProduct(product) {
  return product.variants?.legacy !== false || skuCommerceEnabled;
}

/** @param {import('../models/product').Product} product @param {string | undefined} variantId
 * @returns {string | undefined} */
export function normalizeCartVariantId(product, variantId) {
  if (product.variants?.legacy === false) {
    if (variantId === undefined
      || !product.variants.skus.some((sku) => sku.id === variantId)) {
      throw new RangeError('An explicit valid SKU is required.');
    }
    return variantId;
  }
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
export function resolveCartSku(product, variantId) {
  const normalized = normalizeCartVariantId(product, variantId);
  return product.variants?.skus.find((sku) => (
    sku.id === (normalized ?? product.variants?.defaultSkuId)
  )) ?? null;
}

/** @param {import('../models/product').Product} product @param {string | undefined} variantId */
export function cartSelectionSummary(product, variantId) {
  const sku = resolveCartSku(product, variantId);
  if (sku) return variantSelectionSummary(product, sku.selections);
  const group = product.variantGroups?.[0];
  const option = group?.options.find((value) => (
    value.id === (variantId ?? group.defaultVariantId)
  ));
  return group && option ? `${group.label}: ${option.label}` : '';
}

/** @param {import('../models/product').Product} product @param {string | undefined} variantId */
export function resolveCartProduct(product, variantId) {
  const sku = resolveCartSku(product, variantId);
  if (sku) return resolveEffectiveProduct(product, sku.id);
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

/** @param {readonly import('../models/commerce').CartEntry[]} cart
 * @param {import('../models/product').Product} product @param {string | undefined} variantId */
export function selectInventoryCartQuantity(cart, product, variantId) {
  if (product.variants?.legacy === false && product.variants.inventory === 'sku') {
    return cart.reduce((total, entry) => (
      cartIdentity(entry.productId, entry.variantId) === cartIdentity(product.id, variantId)
        ? total + entry.quantity : total
    ), 0);
  }
  return selectProductCartQuantity(cart, product.id);
}

/** @param {import('../models/currency').CartPricingInput | null | undefined} pricing
 * @param {string} productId @param {string | undefined} variantId */
export function selectCartUnitPrice(pricing, productId, variantId) {
  const amounts = variantId === undefined ? pricing?.amounts
    : pricing?.configurationAmounts ?? pricing?.amounts;
  const key = cartPriceKey(productId, variantId);
  return pricing?.status === 'ready' && amounts && Object.hasOwn(amounts, key)
    ? amounts[key] : null;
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
 * @param {import('../models/product').Product} product @param {string} [variantId] */
export function selectAddCapacity(snapshot, product, variantId) {
  let effective;
  try { effective = resolveCartProduct(product, variantId); } catch { return 0; }
  const quantity = selectInventoryCartQuantity(snapshot.cart, product, variantId);
  return effective.availability === false ? 0
    : Math.max(0, (effective.stock ?? Number.MAX_SAFE_INTEGER) - quantity);
}

/** @template {import('../models/currency').CartPricingInput | null | undefined} Pricing
 * @param {Pick<import('../models/commerce').CartSelectionInput,
 * 'products' | 'cart' | 'commerce'>} snapshot
 * @param {Pricing} pricing */
export function selectCartLines(snapshot, pricing) {
  const products = new Map(snapshot.products.map((product) => [product.id, product]));
  return Object.freeze(snapshot.cart.map((entry) => {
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
      else if (selectInventoryCartQuantity(
        snapshot.cart,
        product,
        entry.variantId,
      ) > product.stock) {
        const scope = product.variants?.legacy === false && product.variants.inventory === 'sku'
          ? 'for this configuration' : 'across configurations';
        issues.push(`Only ${product.stock} available ${scope}. `
          + 'Reduce the quantity or remove an item.');
      }
    }
    const unitPrice = product
      ? selectCartUnitPrice(pricing, entry.productId, entry.variantId) : null;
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
      ...selectCartCapabilities(snapshot, entry),
      product,
      selectionSummary: product ? cartSelectionSummary(product, entry.variantId) : '',
      unitPrice,
      lineTotal,
      currentPriceMinor,
      priceChanged: currentPriceMinor !== null && entry.referenceUnitPriceMinor !== null
        && currentPriceMinor !== entry.referenceUnitPriceMinor,
      issues: Object.freeze(issues),
    });
  }));
}

/** @template {import('../models/currency').CartPricingInput | null | undefined} Pricing
 * @param {import('../models/commerce').CartSelectionInput} snapshot
 * @param {Pricing} pricing @param {boolean} [accountPaymentsEnabled] */
export function selectCart(snapshot, pricing, accountPaymentsEnabled = accountCartPaymentsEnabled) {
  const commerce = selectCommerceReadiness(snapshot);
  const products = new Map(snapshot.products.map((product) => [product.id, product]));
  const lines = selectCartLines(snapshot, pricing).map((line) => (
    line.product && !canPurchaseProduct(line.product) ? Object.freeze({
      ...line,
      issues: Object.freeze([...line.issues, 'Purchasing SKU configurations is not available yet.']),
    }) : line
  ));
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
      return Object.freeze({
        ...entry,
        product,
        selectionSummary: product ? cartSelectionSummary(product, entry.variantId) : '',
        canRemove: commerce.canMutate,
        canRestore: commerce.canMutate && Boolean(product && canPurchaseProduct(product)
          && selectAddCapacity(snapshot, product, entry.variantId) > 0),
      });
    })),
    canCheckout: (commerce.canUseLegacyCheckout
      || selectAccountCartCheckout(snapshot, accountPaymentsEnabled))
      && verified && lines.length > 0
      && lines.every((line) => !line.issues.length),
    commerce,
    verified,
  });
}
