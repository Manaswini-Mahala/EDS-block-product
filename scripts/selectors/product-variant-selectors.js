/* eslint-disable no-restricted-syntax */
import { deepFreeze, productPdpError } from '../services/product-service.js';

/** @typedef {import('../models/product').Product} Product */
/** @typedef {import('../models/product').ProductVariantDefinition} VariantDefinition */
/** @typedef {import('../models/product').NormalizedProductVariants} NormalizedVariants */
/** @typedef {import('../models/product').ProductSku} ProductSku */
/** @typedef {import('../models/product').ProductVariantBase} VariantBase */
/** @typedef {{ -readonly [Key in keyof Product]: Product[Key] }} MutableProduct */

const overrideFields = /** @type {const} */ ([
  'price', 'originalPrice', 'discountPercentage', 'subtitle', 'description',
  'highlights', 'specifications', 'stock', 'availability',
]);
const baseFields = /** @type {const} */ ([
  ...overrideFields, 'sku', 'image', 'images', 'media360', 'specificationHighlights',
]);
/** @param {unknown} value @returns {value is string} */
const nonblank = (value) => typeof value === 'string' && value.trim().length > 0;
/** @param {unknown} value @returns {value is string} */
const identifier = (value) => typeof value === 'string'
  && /^[A-Za-z0-9_-]{1,80}$/.test(value)
  && value !== 'prototype' && !Object.hasOwn(Object.prototype, value);

export { identifier as isVariantIdentifier };
/** @param {unknown} value @returns {value is Record<string, unknown>} */
const record = (value) => value !== null && typeof value === 'object'
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
/** @param {unknown} value @returns {value is readonly unknown[]} */
const list = (value) => Array.isArray(value)
  && Array.from(value).every((entry, index) => Object.hasOwn(value, index));
/** @param {unknown} value @returns {value is number} */
const amount = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
/** @param {unknown} value @returns {value is number} */
const stock = (value) => amount(value) && Number.isSafeInteger(value);
/** @param {unknown} value @returns {value is Record<string, string>} */
const strings = (value) => record(value) && Object.values(value).every(
  (entry) => typeof entry === 'string',
);

/** @param {Record<string, unknown>} value @param {readonly string[]} allowed
 * @param {readonly string[]} [required] */
function keys(value, allowed, required = allowed) {
  return Object.keys(value).every((key) => allowed.includes(key))
    && required.every((key) => Object.hasOwn(value, key));
}

/** @param {unknown} value @param {URL | undefined} base @param {boolean} [allowFile] */
function mediaReference(value, base, allowFile = true) {
  if (!nonblank(value)) return false;
  try {
    const url = new URL(value, base);
    return !url.username && !url.password && (['https:', 'http:'].includes(url.protocol)
      || (allowFile && base?.protocol === 'file:' && url.protocol === 'file:'));
  } catch {
    return false;
  }
}

/** @param {unknown} value @param {URL | undefined} base
 * @returns {value is import('../models/product').ProductVariantPresentation} */
function presentation(value, base) {
  if (!record(value)) return false;
  if (value.kind === 'text') return keys(value, ['kind']);
  if (value.kind === 'color') {
    return keys(value, ['kind', 'value']) && typeof value.value === 'string'
      && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.value);
  }
  return value.kind === 'image' && keys(value, ['kind', 'src'])
    && mediaReference(value.src, base, false);
}

/** @param {unknown} value @param {URL | undefined} base
 * @returns {value is import('../models/product').ProductVariantMedia} */
function media(value, base) {
  if (!record(value) || !keys(value, ['image', 'images', 'media360'], [])) return false;
  if (value.image !== undefined && !mediaReference(value.image, base)) return false;
  if (value.images !== undefined && (!list(value.images) || !value.images.length
    || !value.images.every((url) => mediaReference(url, base)))) return false;
  if (value.media360 !== undefined && (!record(value.media360)
    || !keys(value.media360, ['frames']) || !list(value.media360.frames)
    || !value.media360.frames.length
    || !value.media360.frames.every((url) => mediaReference(url, base)))) return false;
  return value.image !== undefined || value.images !== undefined;
}

/** @param {unknown} value @param {VariantBase} product @param {URL} [base]
 * @param {boolean} [withMedia]
 * @returns {value is import('../models/product').ProductSkuOverrides} */
function overrides(value, product, base, withMedia = false) {
  if (!record(value)
    || !keys(value, withMedia ? [...overrideFields, 'media'] : overrideFields, [])) return false;
  if (value.price !== undefined && !amount(value.price)) return false;
  const price = value.price ?? product.price;
  if (value.originalPrice != null && (!amount(value.originalPrice)
    || typeof price !== 'number' || value.originalPrice < price)) return false;
  if (value.discountPercentage != null && (!amount(value.discountPercentage)
    || value.discountPercentage > 100)) return false;
  if (['subtitle', 'description'].some((key) => (
    value[key] != null && typeof value[key] !== 'string'
  ))) return false;
  if (value.highlights !== undefined && (!list(value.highlights)
    || !value.highlights.every((entry) => typeof entry === 'string'))) return false;
  if (value.specifications !== undefined && !strings(value.specifications)) return false;
  if (value.stock !== undefined && !stock(value.stock)) return false;
  if (value.availability !== undefined && typeof value.availability !== 'boolean') return false;
  if (value.discountPercentage != null && value.originalPrice != null) {
    if (typeof price !== 'number' || typeof value.originalPrice !== 'number'
      || typeof value.discountPercentage !== 'number') return false;
    const percentage = value.originalPrice === 0 ? 0
      : ((value.originalPrice - price) / value.originalPrice) * 100;
    if (Math.abs(percentage - value.discountPercentage) > 0.011) return false;
  }
  return value.media === undefined || media(value.media, base);
}

/** @param {unknown} value @param {VariantBase} product
 * @returns {value is import('../models/product').ProductVariantGroup} */
function legacyGroup(value, product) {
  if (!record(value) || !keys(value, [
    'id', 'label', 'defaultVariantId', 'provenance', 'options',
  ]) || !identifier(value.id) || !nonblank(value.label)
    || !identifier(value.defaultVariantId) || value.provenance !== 'demonstration'
    || !list(value.options) || value.options.length < 2) return false;
  const ids = new Set();
  for (const option of value.options) {
    if (!record(option) || !keys(option, ['id', 'label', 'sku', 'attributes', 'overrides'])
      || !identifier(option.id) || ids.has(option.id) || !nonblank(option.label)
      || !nonblank(option.sku) || !strings(option.attributes)
      || !Object.keys(option.attributes).length || !nonblank(option.attributes[value.id])
      || Object.entries(option.attributes).some(([key, entry]) => (
        !nonblank(key) || !nonblank(entry)
      ))
      || !overrides(option.overrides, product)) return false;
    ids.add(option.id);
  }
  const selected = value.options.find((option) => (
    record(option) && option.id === value.defaultVariantId
  ));
  return record(selected) && record(selected.overrides) && amount(product.price)
    && (selected.overrides.price === undefined || selected.overrides.price === product.price);
}

/** Legacy input validation; its field-error API remains unchanged.
 * @param {unknown} groups @param {VariantBase} [product] */
export function productVariantError(groups, product = {}) {
  if (groups === undefined) return null;
  return list(groups) && groups.length === 1 && legacyGroup(groups[0], product)
    ? null : 'variantGroups';
}

/** @param {unknown} value @param {URL | undefined} base
 * @returns {value is import('../models/product').ProductVariantAxis} */
function axis(value, base) {
  return record(value) && keys(value, ['id', 'label', 'options', 'provenance'], [
    'id', 'label', 'options',
  ]) && identifier(value.id) && nonblank(value.label)
    && (value.provenance === undefined || ['demonstration', 'provider'].includes(
      typeof value.provenance === 'string' ? value.provenance : '',
    )) && list(value.options) && value.options.length > 0 && value.options.length <= 50
    && value.options.every((option) => record(option)
      && keys(option, ['id', 'label', 'presentation', 'attributes'], ['id', 'label'])
      && identifier(option.id) && nonblank(option.label)
      && (option.presentation === undefined || presentation(option.presentation, base))
      && (option.attributes === undefined || strings(option.attributes)))
    && new Set(value.options.map((option) => (record(option) ? option.id : null))).size
      === value.options.length;
}

/** @param {unknown} value @param {VariantBase} product @param {URL | undefined} base
 * @returns {value is VariantDefinition} */
function definition(value, product, base) {
  if (!record(value) || !keys(value, ['groups', 'skus', 'defaultSkuId', 'inventory'])
    || !identifier(value.defaultSkuId) || !['shared', 'sku'].includes(
    typeof value.inventory === 'string' ? value.inventory : '',
  ) || !list(value.groups) || !value.groups.length || value.groups.length > 4
    || !value.groups.every((group) => axis(group, base))
    || new Set(value.groups.map((group) => group.id)).size !== value.groups.length
    || !list(value.skus) || !value.skus.length || value.skus.length > 200) return false;
  const { groups } = value;
  const ids = new Set();
  const combinations = new Set();
  for (const sku of value.skus) {
    if (!record(sku) || !keys(sku, ['id', 'sku', 'selections', 'overrides'])
      || !identifier(sku.id) || ids.has(sku.id) || !nonblank(sku.sku)
      || !record(sku.selections)
      || Object.keys(sku.selections).length !== groups.length) return false;
    const { selections } = sku;
    if (!groups.every((group) => Object.hasOwn(selections, group.id)
      && group.options.some((option) => option.id === selections[group.id]))
      || !overrides(sku.overrides, product, base, true)) return false;
    if (value.inventory === 'sku' ? !stock(sku.overrides.stock)
      : sku.overrides.stock !== undefined) return false;
    const effective = {
      price: sku.overrides.price ?? product.price,
      originalPrice: sku.overrides.originalPrice === null ? undefined
        : sku.overrides.originalPrice ?? product.originalPrice,
      discountPercentage: sku.overrides.discountPercentage === null ? undefined
        : sku.overrides.discountPercentage ?? product.discountPercentage,
    };
    if (!amount(effective.price)
      || productPdpError(effective, base ?? new URL(import.meta.url))) return false;
    const combination = JSON.stringify(groups.map((group) => selections[group.id]));
    if (combinations.has(combination)) return false;
    ids.add(sku.id);
    combinations.add(combination);
  }
  return ids.has(value.defaultSkuId);
}

/** Validate trusted explicit combinations, never a Cartesian expansion.
 * @param {unknown} value @param {VariantBase} [product] @param {URL} [base] */
export function variantDefinitionError(value, product, base) {
  return definition(value, product ?? {}, base) ? null : 'variants';
}

/** @param {import('../models/product').ProductVariantMedia} value @param {URL | undefined} base */
function copyMedia(value, base) {
  return {
    ...(value.image !== undefined ? { image: new URL(value.image, base).href } : {}),
    ...(value.images ? { images: value.images.map((url) => new URL(url, base).href) } : {}),
    ...(value.media360 ? {
      media360: { frames: value.media360.frames.map((url) => new URL(url, base).href) },
    } : {}),
  };
}

/** Capture inheritance before default overrides and derive legacy input exactly once.
 * @param {Product} product @param {unknown} input @param {unknown} legacy
 * @param {URL} [base] @returns {NormalizedVariants | undefined} */
function normalizeDefinition(product, input, legacy, base) {
  if (input === undefined && legacy === undefined) return undefined;
  if (input !== undefined && legacy !== undefined) {
    throw new TypeError('Supply variants or legacy variantGroups, not both.');
  }
  /** @type {VariantDefinition} */
  let variants;
  if (input !== undefined) {
    if (!definition(input, product, base)) throw new TypeError('Invalid variants definition.');
    variants = input;
  } else {
    if (!list(legacy) || legacy.length !== 1 || !legacyGroup(legacy[0], product)) {
      throw new TypeError('Invalid variantGroups definition.');
    }
    const [group] = legacy;
    variants = {
      groups: [{
        id: group.id,
        label: group.label,
        provenance: group.provenance,
        options: group.options.map(({ id, label, attributes }) => ({ id, label, attributes })),
      }],
      skus: group.options.map((option) => ({
        id: option.id,
        sku: option.sku,
        selections: { [group.id]: option.id },
        overrides: option.overrides,
      })),
      defaultSkuId: group.defaultVariantId,
      inventory: 'shared',
    };
  }
  const copied = structuredClone(variants);
  /** @type {NormalizedVariants} */
  const normalized = deepFreeze({
    ...copied,
    groups: copied.groups.map((group) => ({
      ...group,
      options: group.options.map((option) => ({
        ...option,
        ...(option.presentation?.kind === 'image' ? {
          presentation: {
            kind: /** @type {const} */ ('image'),
            src: new URL(option.presentation.src, base).href,
          },
        } : {}),
      })),
    })),
    skus: copied.skus.map((sku) => ({
      ...sku,
      overrides: {
        ...sku.overrides,
        ...(sku.overrides.media ? { media: copyMedia(sku.overrides.media, base) } : {}),
      },
    })),
    base: structuredClone(Object.fromEntries(
      baseFields.filter((field) => Object.hasOwn(product, field))
        .map((field) => [field, product[field]]),
    )),
    legacy: legacy !== undefined,
  });
  return normalized;
}

/** @param {Product} product @returns {NormalizedVariants | undefined} */
function variantsFor(product) {
  if (product.variants) return product.variants;
  return normalizeDefinition(product, undefined, product.variantGroups);
}

/** @param {NormalizedVariants | undefined} variants
 * @param {Readonly<Record<string, string>>} selections */
function checkSelections(variants, selections) {
  if (!record(selections) || Object.keys(selections).some((id) => {
    const group = variants?.groups.find((entry) => entry.id === id);
    return !group || !group.options.some((option) => option.id === selections[id]);
  })) throw new RangeError('Unknown variant group or option.');
}

/** @param {Product} product @returns {Readonly<Record<string, string>>} */
export function resolveDefaultVariantSelections(product) {
  const variants = variantsFor(product);
  if (!variants) return Object.freeze({});
  const sku = variants.skus.find((entry) => entry.id === variants.defaultSkuId);
  if (!sku) throw new RangeError('Unknown default SKU.');
  return sku.selections;
}

/** @param {Product} product @param {Readonly<Record<string, string>>} [selections]
 * @returns {readonly ProductSku[]} */
export function findMatchingSkus(product, selections = {}) {
  const variants = variantsFor(product);
  checkSelections(variants, selections);
  if (!variants) return Object.freeze([]);
  return Object.freeze(variants.skus.filter((sku) => Object.entries(selections)
    .every(([id, option]) => sku.selections[id] === option)));
}

/** Preserve the new choice, retaining compatible prior choices in configured group order.
 * @param {Product} product @param {Readonly<Record<string, string>>} selections
 * @param {string} groupId @param {string} optionId
 * @returns {Readonly<Record<string, string>>} */
export function updateVariantSelections(product, selections, groupId, optionId) {
  const variants = variantsFor(product);
  checkSelections(variants, selections);
  checkSelections(variants, { [groupId]: optionId });
  /** @type {Record<string, string>} */
  const next = { [groupId]: optionId };
  for (const group of variants?.groups ?? []) {
    if (group.id !== groupId && Object.hasOwn(selections, group.id)) {
      const candidate = { ...next, [group.id]: selections[group.id] };
      if (findMatchingSkus(product, candidate).length) next[group.id] = selections[group.id];
    }
  }
  return Object.freeze(next);
}

/** Partial or nonexistent combinations return null; sold-out SKUs still resolve.
 * @param {Product} product @param {Readonly<Record<string, string>>} selections
 * @returns {ProductSku | null} */
export function resolveSelectedSku(product, selections) {
  const matches = findMatchingSkus(product, selections);
  const variants = variantsFor(product);
  return variants && Object.keys(selections).length === variants.groups.length
    ? matches[0] ?? null : null;
}

/** @param {NormalizedVariants} variants */
function legacyFacade(variants) {
  const [group] = variants.groups;
  if (!variants.legacy || !group) return undefined;
  return deepFreeze([{
    id: group.id,
    label: group.label,
    defaultVariantId: variants.defaultSkuId,
    provenance: /** @type {const} */ ('demonstration'),
    options: group.options.map((option) => {
      const sku = variants.skus.find((entry) => entry.selections[group.id] === option.id);
      if (!sku) throw new RangeError('Missing legacy SKU.');
      return {
        id: option.id,
        label: option.label,
        sku: sku.sku,
        attributes: option.attributes ?? {},
        overrides: sku.overrides,
      };
    }),
  }]);
}

/** @param {Product} product @param {NormalizedVariants} variants @param {ProductSku} sku */
function skuInventory(product, variants, sku) {
  const stockBase = variants.skus.some((entry) => entry.overrides.stock !== undefined)
    ? variants.base.stock : product.stock;
  const availabilityBase = variants.skus.some((entry) => entry.overrides.availability !== undefined)
    ? variants.base.availability : product.availability;
  return {
    stock: sku.overrides.stock ?? stockBase,
    availability: sku.overrides.availability ?? availabilityBase,
  };
}

/** Resolve only against the captured base, never a previously selected SKU.
 * @param {Product} product @param {string} skuId @returns {Product} */
export function resolveEffectiveProduct(product, skuId) {
  const variants = variantsFor(product);
  const selected = variants?.skus.find((sku) => sku.id === skuId);
  if (!variants || !selected) throw new RangeError('Unknown product SKU.');
  /** @type {MutableProduct} */
  const resolved = { ...product, variants };
  for (const field of baseFields) delete resolved[field];
  delete resolved.variantGroups;
  Object.assign(resolved, variants.base);
  const { specifications, media: replacement, ...fields } = selected.overrides;
  Object.assign(resolved, fields);
  // Fields without SKU overrides stay owned by the current product inventory snapshot.
  const inventory = skuInventory(product, variants, selected);
  for (const field of /** @type {const} */ (['stock', 'availability'])) {
    if (inventory[field] === undefined) delete resolved[field];
    else Object.assign(resolved, { [field]: inventory[field] });
  }
  for (const field of /** @type {const} */ ([
    'originalPrice', 'discountPercentage', 'subtitle', 'description',
  ])) {
    if (resolved[field] === null) delete resolved[field];
  }
  resolved.sku = selected.sku;
  resolved.specifications = {
    ...variants.base.specifications, ...specifications, SKU: selected.sku,
  };
  if (variants.base.specificationHighlights && specifications) {
    resolved.specificationHighlights = variants.base.specificationHighlights.map((highlight) => (
      Object.hasOwn(specifications, highlight.key)
        ? { ...highlight, value: specifications[highlight.key] } : highlight
    ));
  }
  if (replacement) {
    delete resolved.image;
    delete resolved.images;
    delete resolved.media360;
    Object.assign(resolved, replacement);
    if (resolved.image === undefined && replacement.images?.[0]) {
      [resolved.image] = replacement.images;
    }
  }
  const facade = product.variants === variants ? product.variantGroups : undefined;
  const groups = facade ?? legacyFacade(variants);
  if (groups) {
    Object.defineProperty(resolved, 'variantGroups', {
      enumerable: true, get: () => groups,
    });
  }
  return deepFreeze(resolved);
}

/** Establish the canonical definition and materialize its default, retaining a legacy facade.
 * @param {Product} product @param {unknown} input @param {unknown} legacy
 * @param {URL} [base] @returns {Product} */
export function normalizeProductVariants(product, input, legacy, base) {
  const variants = normalizeDefinition(product, input, legacy, base);
  if (!variants) return product;
  const normalized = { ...product, variants };
  delete normalized.variantGroups;
  return resolveEffectiveProduct(normalized, variants.defaultSkuId);
}

/** @param {Product} product @param {string} skuId */
export function selectSkuAvailability(product, skuId) {
  const variants = variantsFor(product);
  const sku = variants?.skus.find((entry) => entry.id === skuId);
  if (!variants || !sku) throw new RangeError('Unknown product SKU.');
  const effective = skuInventory(product, variants, sku);
  return Object.freeze({
    available: effective.availability !== false
      && (effective.stock === undefined || effective.stock > 0),
    stock: effective.stock,
  });
}

/** Compatibility ignores the current value of the group being evaluated.
 * @param {Product} product @param {Readonly<Record<string, string>>} [selections]
 * @returns {Readonly<Record<string,
 * readonly import('../models/product').ProductVariantOptionStatus[]>>}
 */
export function selectCompatibleVariantOptions(product, selections = {}) {
  const variants = variantsFor(product);
  checkSelections(variants, selections);
  if (!variants) return Object.freeze({});
  return deepFreeze(Object.fromEntries(variants.groups.map((group) => {
    const other = Object.fromEntries(Object.entries(selections).filter(([id]) => id !== group.id));
    return [group.id, group.options.map((option) => {
      const matches = findMatchingSkus(product, { ...other, [group.id]: option.id });
      return {
        id: option.id,
        compatible: matches.length > 0,
        available: matches.some((sku) => selectSkuAvailability(product, sku.id).available),
      };
    })];
  })));
}

/** @param {Product} product @param {Readonly<Record<string, string>>} [selections] */
export function variantSelectionSummary(product, selections = {}) {
  const variants = variantsFor(product);
  checkSelections(variants, selections);
  if (!variants) return '';
  return variants.groups.flatMap((group) => {
    const option = group.options.find((entry) => entry.id === selections[group.id]);
    return option ? [`${group.label}: ${option.label}`] : [];
  }).join(' / ');
}

/** Existing default-filled selector API, including its legacy selection identities.
 * @param {Product} product @param {Readonly<Record<string, string>>} [selections] */
export function resolveProductVariant(product, selections = {}) {
  const variants = variantsFor(product);
  if (!variants) {
    return Object.freeze({
      product, selectedVariantIds: Object.freeze({}), isDefault: true,
    });
  }
  const defaults = resolveDefaultVariantSelections(product);
  const selectedVariantIds = Object.freeze(variants.legacy
    ? Object.fromEntries(variants.groups.map((group) => [
      group.id, selections[group.id] ?? defaults[group.id],
    ])) : { ...defaults, ...selections });
  const sku = resolveSelectedSku(product, selectedVariantIds);
  if (!sku) throw new RangeError('No matching product SKU.');
  return Object.freeze({
    product: resolveEffectiveProduct(product, sku.id),
    selectedVariantIds,
    isDefault: sku.id === variants.defaultSkuId,
  });
}
