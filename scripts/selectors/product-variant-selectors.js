/* eslint-disable no-restricted-syntax */
import { deepFreeze } from '../services/product-service.js';

/** @param {unknown} value */
const optionId = (value) => typeof value === 'string'
  && /^[A-Za-z0-9_-]{1,80}$/.test(value);
/** @param {unknown} value */
const nonblank = (value) => typeof value === 'string' && value.trim().length > 0;
const overrideFields = ['price', 'originalPrice', 'discountPercentage', 'subtitle', 'description',
  'highlights', 'specifications', 'stock', 'availability'];

/** @param {unknown} value @returns {value is Record<string, any>} */
function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** @param {unknown} groups @param {Record<string, any>} [product] */
export function productVariantError(groups, product = {}) {
  if (groups === undefined) return null;
  if (!Array.isArray(groups) || groups.length !== 1) return 'variantGroups';
  const [group] = groups;
  const groupKeys = ['id', 'label', 'defaultVariantId', 'provenance', 'options'];
  if (!record(group) || Object.keys(group).length !== groupKeys.length
    || groupKeys.some((key) => !Object.hasOwn(group, key))
    || !optionId(group.id) || !nonblank(group.label)
    || group.provenance !== 'demonstration'
    || !optionId(group.defaultVariantId) || !Array.isArray(group.options)
    || group.options.length < 2) return 'variantGroups';
  const ids = new Set();
  let hasDefault = false;
  for (const option of group.options) {
    const keys = ['id', 'label', 'sku', 'attributes', 'overrides'];
    if (!record(option) || Object.keys(option).length !== keys.length
      || keys.some((key) => !Object.hasOwn(option, key))
      || !optionId(option.id) || ids.has(option.id) || !nonblank(option.label)
      || !nonblank(option.sku) || !record(option.attributes)
      || !Object.keys(option.attributes).length || !record(option.overrides)) return 'variantGroups';
    ids.add(option.id);
    hasDefault ||= option.id === group.defaultVariantId;
    if (Object.keys(option.attributes).some((key) => (
      !nonblank(key) || !nonblank(option.attributes[key])
    ))) return 'variantGroups';
    if (!nonblank(option.attributes[group.id])) return 'variantGroups';
    if (Object.keys(option.overrides).some((key) => (
      !overrideFields.includes(key)
    ))) return 'variantGroups';
    const { overrides } = option;
    if (overrides.price !== undefined
      && (!Number.isFinite(overrides.price) || overrides.price < 0)) return 'variantGroups';
    const effectivePrice = overrides.price ?? product.price;
    if (overrides.originalPrice !== undefined && overrides.originalPrice !== null
      && (!Number.isFinite(overrides.originalPrice)
        || overrides.originalPrice < effectivePrice)) {
      return 'variantGroups';
    }
    if (overrides.discountPercentage !== undefined && overrides.discountPercentage !== null
      && (!Number.isFinite(overrides.discountPercentage) || overrides.discountPercentage < 0
        || overrides.discountPercentage > 100)) return 'variantGroups';
    if (overrides.subtitle !== undefined && overrides.subtitle !== null
      && typeof overrides.subtitle !== 'string') return 'variantGroups';
    if (overrides.description !== undefined && overrides.description !== null
      && typeof overrides.description !== 'string') return 'variantGroups';
    if (overrides.highlights !== undefined && (!Array.isArray(overrides.highlights)
      || overrides.highlights.some((value) => typeof value !== 'string'))) return 'variantGroups';
    if (overrides.specifications !== undefined && (!record(overrides.specifications)
      || Object.values(overrides.specifications).some((value) => typeof value !== 'string'))) {
      return 'variantGroups';
    }
    if (overrides.stock !== undefined
      && (!Number.isSafeInteger(overrides.stock) || overrides.stock < 0)) {
      return 'variantGroups';
    }
    if (overrides.availability !== undefined && typeof overrides.availability !== 'boolean') {
      return 'variantGroups';
    }
    if (overrides.discountPercentage != null && overrides.originalPrice != null) {
      const percentage = overrides.originalPrice === 0 ? 0
        : ((overrides.originalPrice - effectivePrice) / overrides.originalPrice) * 100;
      if (Math.abs(percentage - overrides.discountPercentage) > 0.011) {
        return 'variantGroups';
      }
    }
  }
  if (!hasDefault) return 'variantGroups';
  if (!Number.isFinite(product.price) || product.price < 0) return 'variantGroups';
  const defaultPrice = group.options.find((option) => (
    option.id === group.defaultVariantId
  )).overrides.price;
  if (defaultPrice !== undefined && defaultPrice !== product.price) return 'variantGroups';
  return null;
}

/** @param {import('../models/product').Product} product
 * @param {Readonly<Record<string, string>>} [selections]
 * @returns {{product: import('../models/product').Product,
 * selectedVariantIds: Readonly<Record<string, string>>, isDefault: boolean}} */
export function resolveProductVariant(product, selections = {}) {
  const groups = product.variantGroups ?? [];
  if (!groups.length) {
    return Object.freeze({
      product,
      selectedVariantIds: Object.freeze({}),
      isDefault: true,
    });
  }
  const selectedVariantIds = /** @type {Record<string, string>} */ ({});
  const resolved = /** @type {Record<string, any>} */ ({
    ...product,
    specifications: product.specifications ? { ...product.specifications } : {},
  });
  let isDefault = true;
  groups.forEach((group) => {
    const selectedId = selections[group.id] ?? group.defaultVariantId;
    const selected = group.options.find((option) => option.id === selectedId);
    if (!selected) throw new RangeError(`Unknown ${group.label} variant.`);
    selectedVariantIds[group.id] = selected.id;
    isDefault &&= selected.id === group.defaultVariantId;
    const { specifications, ...overrides } = selected.overrides;
    Object.entries(overrides).forEach(([key, value]) => {
      if (value === null) delete resolved[key];
      else resolved[key] = value;
    });
    resolved.sku = selected.sku;
    resolved.specifications = { ...resolved.specifications, ...specifications, SKU: selected.sku };
    if (resolved.specificationHighlights && specifications) {
      /** @type {import('../models/product').ProductSpecificationHighlight[]} */
      const highlights = resolved.specificationHighlights;
      resolved.specificationHighlights = highlights.map((highlight) => (
        Object.hasOwn(specifications, highlight.key)
          ? { ...highlight, value: specifications[highlight.key] } : highlight
      ));
    }
  });
  return Object.freeze({
    product: deepFreeze(/** @type {import('../models/product').Product} */ (resolved)),
    selectedVariantIds: Object.freeze(selectedVariantIds),
    isDefault,
  });
}
