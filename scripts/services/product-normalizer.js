import {
  ProductServiceError, deepFreeze, pdpFieldNames, productPdpError,
} from './product-service.js';
import { productVariantError, resolveProductVariant } from '../selectors/product-variant-selectors.js';

/** @typedef {import('../models/product').Product} Product */
/** @typedef {NonNullable<Product['variantGroups']>} VariantGroups */
/** @typedef {import('../models/product').ProductVariantOption} VariantOption */
/** @typedef {{ -readonly [Key in keyof Product]: Product[Key] }} MutableProduct */
/** @typedef {import('../models/product').ProductPdpFields} ProductPdpFields */
/**
 * @typedef {{ -readonly [Key in keyof ProductPdpFields]: ProductPdpFields[Key] }} MutablePdpFields
 */

const localCatalogueUrl = new URL('../../data/products.json', import.meta.url);
const dummyJSONCatalogueUrl = new URL('https://dummyjson.com/products');

/** @param {string} source @param {string} reason @returns {never} */
function invalid(source, reason) {
  throw new ProductServiceError('INVALID_DATA', `${source} catalogue: ${reason}.`);
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** @param {unknown} value @returns {value is string} */
function isNonblankString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/** @param {unknown} value @param {number} [maximum] @returns {value is number} */
function isFiniteNonnegativeNumber(value, maximum = Infinity) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= maximum;
}

/** @param {unknown} value @returns {value is number} */
function isNonnegativeSafeInteger(value) {
  return isFiniteNonnegativeNumber(value) && Number.isSafeInteger(value);
}

/** @param {unknown} value @returns {value is Record<string, string>} */
function isSpecifications(value) {
  return isRecord(value) && Object.values(value).every((entry) => typeof entry === 'string');
}

/** @param {string | URL} value @param {string} source @returns {URL} */
function catalogueBase(value, source) {
  let base;
  try {
    base = new URL(value);
  } catch {
    return invalid(source, 'invalid base URL');
  }
  if (!['http:', 'https:'].includes(base.protocol)
    && !(source === 'Local' && base.protocol === 'file:')) {
    invalid(source, 'invalid base URL protocol');
  }
  return base;
}

/** @param {unknown} value @param {URL} base @returns {string | undefined} */
function imageUrl(value, base) {
  if (!isNonblankString(value)) return undefined;
  try {
    const image = new URL(value, base);
    if (['http:', 'https:'].includes(image.protocol)
      || (base.protocol === 'file:' && image.protocol === 'file:')) return image.href;
  } catch {
    return undefined;
  }
  return undefined;
}

/** @param {Product[]} products @returns {readonly Product[]} */
function freezeCatalogue(products) {
  const ids = new Set(products.map((product) => product.id));
  products.forEach((value) => {
    const product = /** @type {MutableProduct} */ (value);
    if (product.relatedProductIds) {
      product.relatedProductIds = product.relatedProductIds.filter((id) => ids.has(id));
    }
    if (product.specificationHighlightKeys) {
      product.specificationHighlightKeys = product.specificationHighlightKeys.filter(
        (key) => Object.prototype.hasOwnProperty.call(product.specifications || {}, key),
      );
    }
  });
  return deepFreeze(products);
}

/** @param {Record<string, unknown>} record @param {URL} base */
function copyPdp(record, base) {
  const fields = /** @type {MutablePdpFields} */ (
    Object.fromEntries(pdpFieldNames.filter((field) => record[field] != null)
      .map((field) => [field, record[field]]))
  );
  if (fields.images) fields.images = fields.images.map((url) => new URL(url, base).href);
  if (fields.highlights) fields.highlights = [...fields.highlights];
  if (fields.specificationHighlights) {
    fields.specificationHighlights = fields.specificationHighlights.map((entry) => ({
      key: entry.key, icon: entry.icon, label: entry.label, value: entry.value,
    }));
  }
  if (fields.relatedProductIds) fields.relatedProductIds = [...fields.relatedProductIds];
  if (fields.specificationHighlightKeys) {
    fields.specificationHighlightKeys = [...fields.specificationHighlightKeys];
  }
  if (fields.media360) {
    fields.media360 = { frames: fields.media360.frames.map((url) => new URL(url, base).href) };
  }
  if (fields.delivery) fields.delivery = { text: fields.delivery.text };
  if (fields.pdpContentProvenance) {
    const { kind, source } = fields.pdpContentProvenance;
    fields.pdpContentProvenance = {
      kind,
      ...(typeof source === 'string' ? { source } : {}),
    };
  }
  if (fields.reviews) {
    fields.reviews = fields.reviews.map((entry) => ({
      rating: entry.rating,
      comment: entry.comment,
      ...(typeof entry.author === 'string' ? { author: entry.author } : {}),
      ...(typeof entry.date === 'string' ? { date: entry.date } : {}),
      ...(typeof entry.demonstration === 'boolean' ? { demonstration: entry.demonstration } : {}),
    }));
  }
  if (fields.qAndA) {
    fields.qAndA = fields.qAndA.map((entry) => ({
      question: entry.question,
      ...(typeof entry.answer === 'string' ? { answer: entry.answer } : {}),
      ...(typeof entry.demonstration === 'boolean' ? { demonstration: entry.demonstration } : {}),
    }));
  }
  if (fields.support) {
    fields.support = {
      ...(typeof fields.support.text === 'string' ? { text: fields.support.text } : {}),
      ...(fields.support.links ? {
        links: fields.support.links.map((link) => ({
          label: link.label, url: new URL(link.url, base).href,
        })),
      } : {}),
    };
  }
  return fields;
}

/** @param {VariantGroups} groups */
function copyVariantGroups(groups) {
  return groups.map((group) => ({
    ...group,
    options: group.options.map((option) => ({
      ...option,
      attributes: { ...option.attributes },
      overrides: {
        ...option.overrides,
        ...(option.overrides.highlights ? { highlights: [...option.overrides.highlights] } : {}),
        ...(option.overrides.specifications
          ? { specifications: { ...option.overrides.specifications } } : {}),
      },
    })),
  }));
}

/** @param {MutableProduct} product @param {unknown} groups @param {string} source */
function applyDefaultVariants(product, groups, source) {
  if (groups === undefined) return;
  const error = productVariantError(groups, product);
  if (error) invalid(source, `product ${product.id}: invalid ${error}`);
  // The validator checks the complete shape, override keys and default option membership.
  product.variantGroups = copyVariantGroups(/** @type {VariantGroups} */ (groups));
  const defaultOption = /** @type {VariantOption} */ (
    (/** @type {VariantGroups} */ (groups))[0].options.find(
      (option) => option.id === (/** @type {VariantGroups} */ (groups))[0].defaultVariantId,
    )
  );
  Object.entries(defaultOption.overrides).forEach(([field, value]) => {
    if (value === null) delete product[/** @type {keyof VariantOption['overrides']} */ (field)];
  });
  Object.assign(product, resolveProductVariant(product).product);
}

/**
 * @param {unknown} records
 * @param {string | URL} [baseUrl]
 * @returns {readonly Product[]}
 */
export function normalizeLocalCatalogue(records, baseUrl = localCatalogueUrl) {
  const source = 'Local';
  if (!Array.isArray(records)) invalid(source, 'expected an array');
  const base = catalogueBase(baseUrl, source);
  const identifiers = new Set();
  const products = Array.from(records, (record, index) => {
    const position = `product ${index + 1}`;
    if (!isRecord(record)) invalid(source, `${position}: expected an object`);
    if (!isNonblankString(record.id) || record.id !== record.id.trim()) {
      invalid(source, `${position}: invalid id`);
    }
    if (!isNonblankString(record.name)) invalid(source, `${position}: invalid name`);
    if (identifiers.has(record.id)) invalid(source, `${position}: duplicate id`);
    identifiers.add(record.id);
    /** @type {MutableProduct} */
    const product = { id: record.id, name: record.name, sourceCurrency: 'USD' };
    (/** @type {const} */ (['brand', 'category', 'description'])).forEach((field) => {
      const value = record[field];
      if (value != null) {
        if (typeof value !== 'string') invalid(source, `${position}: invalid ${field}`);
        product[field] = value;
      }
    });
    (/** @type {const} */ (['price', 'rating'])).forEach((field) => {
      const value = record[field];
      if (value != null) {
        if (!isFiniteNonnegativeNumber(value, field === 'rating' ? 5 : Infinity)) {
          invalid(source, `${position}: invalid ${field}`);
        }
        product[field] = value;
      }
    });
    if (record.availability != null) {
      if (typeof record.availability !== 'boolean') invalid(source, `${position}: invalid availability`);
      product.availability = record.availability;
    }
    if (record.stock !== undefined) {
      if (!isNonnegativeSafeInteger(record.stock)) invalid(source, `${position}: invalid stock`);
      product.stock = record.stock;
    }
    if (record.image != null) {
      if (typeof record.image !== 'string') invalid(source, `${position}: invalid image`);
      if (record.image.trim()) {
        const image = imageUrl(record.image, base);
        if (image === undefined) invalid(source, `${position}: invalid image URL protocol or value`);
        product.image = image;
      } else {
        // Both blocks skip blank images rather than loading the catalogue URL.
        product.image = record.image;
      }
    }
    if (record.specifications != null) {
      if (!isSpecifications(record.specifications)) invalid(source, `${position}: invalid specifications`);
      product.specifications = Object.fromEntries(Object.entries(record.specifications));
    }
    const error = productPdpError(record, base);
    if (error) invalid(source, `${position}: invalid ${error}`);
    Object.assign(product, copyPdp(record, base));
    applyDefaultVariants(product, record.variantGroups, source);
    return product;
  });
  return freezeCatalogue(products);
}

/**
 * @param {unknown} record
 * @param {number} index
 * @param {URL} base
 * @param {Set<string>} identifiers
 * @returns {Product}
 */
function normalizeDummyJSONProduct(record, index, base, identifiers) {
  const source = 'DummyJSON';
  const position = `product ${index + 1}`;
  if (!isRecord(record)) invalid(source, `${position}: expected an object`);
  if (!isNonnegativeSafeInteger(record.id) || record.id === 0) {
    invalid(source, `${position}: invalid id`);
  }
  if (!isNonblankString(record.title)) invalid(source, `${position}: invalid title`);
  const id = String(record.id);
  if (identifiers.has(id)) invalid(source, `${position}: duplicate id`);
  identifiers.add(id);
  /** @type {MutableProduct} */
  const product = { id, name: record.title, sourceCurrency: 'USD' };
  (/** @type {const} */ (['brand', 'category', 'description'])).forEach((field) => {
    if (typeof record[field] === 'string') product[field] = record[field];
  });
  if (isFiniteNonnegativeNumber(record.price)) product.price = record.price;
  if (isFiniteNonnegativeNumber(record.rating, 5)) product.rating = record.rating;
  if (isFiniteNonnegativeNumber(record.discountPercentage, 100)) {
    product.discountPercentage = record.discountPercentage;
  }
  if (isNonnegativeSafeInteger(record.stock)) {
    product.stock = record.stock;
    product.availability = record.stock > 0;
  }
  if (Array.isArray(record.images)) {
    const images = Array.from(record.images, (value) => imageUrl(value, base))
      .filter((value) => value !== undefined);
    if (images.length || record.images.length === 0) product.images = images;
  }
  const image = imageUrl(record.thumbnail, base) ?? product.images?.[0];
  if (image !== undefined) product.image = image;
  /** @type {Record<string, string>} */
  const specifications = {};
  (/** @type {const} */ ([
    ['sku', 'SKU'], ['warrantyInformation', 'Warranty'],
    ['shippingInformation', 'Shipping'], ['returnPolicy', 'Return policy'],
  ])).forEach(([field, label]) => {
    if (isNonblankString(record[field])) specifications[label] = record[field];
  });
  if (isNonnegativeSafeInteger(record.minimumOrderQuantity) && record.minimumOrderQuantity > 0) {
    specifications['Minimum order quantity'] = String(record.minimumOrderQuantity);
  }
  if (Object.keys(specifications).length) product.specifications = specifications;
  const providerFields = {
    delivery: isNonblankString(record.shippingInformation)
      ? { text: record.shippingInformation } : undefined,
    warranty: record.warrantyInformation,
    returnPolicy: record.returnPolicy,
    originalPrice: record.originalPrice,
    reviewCount: record.reviewCount,
    specificationHighlights: record.specificationHighlights,
  };
  Object.entries(providerFields).forEach(([field, value]) => {
    if (value == null) return;
    const candidate = { ...product, [field]: value };
    if (!productPdpError(candidate, base, false)) {
      Object.assign(product, copyPdp({ [field]: value }, base));
    }
  });
  if (Array.isArray(record.reviews)) {
    const reviews = record.reviews.filter(isRecord).map((entry) => ({
      rating: entry.rating,
      comment: entry.comment,
      ...(typeof entry.reviewerName === 'string' ? { author: entry.reviewerName } : {}),
      ...(entry.date != null ? { date: entry.date } : {}),
      demonstration: true,
    })).filter((entry) => !productPdpError({ reviews: [entry] }, base, false));
    if (reviews.length || record.reviews.length === 0) {
      Object.assign(product, copyPdp({ reviews }, base));
    }
  }
  return product;
}

/**
 * @param {MutableProduct} product
 * @param {import('../models/product').ProductEnrichment | undefined} entry
 * @param {URL} base
 */
function enrichProduct(product, entry, base) {
  if (entry === undefined) return;
  if (!isRecord(entry)) invalid('DummyJSON', `product ${product.id}: invalid enrichment`);
  const allowed = [...pdpFieldNames.filter((field) => field !== 'discountPercentage'),
    'specifications', 'variantGroups'];
  if (Object.keys(entry).some((field) => !allowed.includes(field))) {
    invalid('DummyJSON', `product ${product.id}: forbidden enrichment field`);
  }
  const error = productPdpError({ ...entry, price: 0, id: product.id }, base, false);
  if (error) invalid('DummyJSON', `product ${product.id}: invalid enrichment ${error}`);
  if (entry.specifications != null && !isSpecifications(entry.specifications)) {
    invalid('DummyJSON', `product ${product.id}: invalid enrichment specifications`);
  }
  const missing = Object.fromEntries(Object.entries(entry)
    .filter(([field]) => field !== 'specifications' && !Object.prototype.hasOwnProperty.call(product, field)));
  const fields = copyPdp(missing, base);
  const effectiveError = productPdpError({ ...product, ...fields }, base, false);
  if (effectiveError) invalid('DummyJSON', `product ${product.id}: invalid enrichment ${effectiveError}`);
  Object.assign(product, fields);
  if (entry.specifications) {
    const supplementary = Object.fromEntries(Object.entries(entry.specifications)
      .filter(([key]) => !Object.prototype.hasOwnProperty.call(product.specifications || {}, key)));
    product.specifications = { ...product.specifications, ...supplementary };
  }
  if (entry.variantGroups !== undefined) applyDefaultVariants(product, entry.variantGroups, 'DummyJSON');
}

/**
 * @param {unknown} response
 * @param {string | URL} [baseUrl]
 * @param {Readonly<Record<string, import('../models/product').ProductEnrichment>>} [enrichment]
 * @param {string | URL} [enrichmentBaseUrl]
 * @returns {readonly Product[]}
 */
export function normalizeDummyJSONCatalogue(
  response,
  baseUrl = dummyJSONCatalogueUrl,
  enrichment = {},
  enrichmentBaseUrl = localCatalogueUrl,
) {
  const source = 'DummyJSON';
  if (!isRecord(response) || !Array.isArray(response.products)) {
    invalid(source, 'expected a response object with a products array');
  }
  if (!isNonnegativeSafeInteger(response.total)
    || !isNonnegativeSafeInteger(response.skip)
    || !isNonnegativeSafeInteger(response.limit)) {
    invalid(source, 'total, skip and limit must be nonnegative safe integers');
  }
  if (response.skip !== 0 || response.products.length !== response.total) {
    invalid(source, 'incomplete response: skip must be zero and products.length must equal total');
  }
  if (response.limit !== 0 && response.limit < response.products.length) {
    invalid(source, 'limit cannot be smaller than the returned product count');
  }
  const base = catalogueBase(baseUrl, source);
  if (!isRecord(enrichment)
    || Object.keys(enrichment).some((id) => !id.trim() || id !== id.trim())) {
    invalid(source, 'invalid enrichment identifiers');
  }
  const supplementalBase = catalogueBase(enrichmentBaseUrl, 'Local');
  const identifiers = new Set();
  const products = Array.from(response.products, (record, index) => (
    normalizeDummyJSONProduct(record, index, base, identifiers)
  ));
  products.forEach((value) => {
    const entry = Object.prototype.hasOwnProperty.call(enrichment, value.id)
      ? enrichment[value.id] : undefined;
    enrichProduct(/** @type {MutableProduct} */ (value), entry, supplementalBase);
  });
  return freezeCatalogue(products);
}
