const productsUrl = new URL('../../data/products.json', import.meta.url);
/** @type {Promise<readonly import('../models/product').CatalogueProduct[]> | null} */
let catalogueRequest = null;

export class ProductServiceError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {number | null} [status]
   */
  constructor(code, message, status = null) {
    super(message);
    this.name = 'ProductServiceError';
    this.code = code;
    this.status = status;
  }
}

/** @param {unknown} value */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {value is string}
 */
function isNonblankString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export const pdpFieldNames = /** @type {const} */ ([
  'subtitle', 'badge', 'highlights', 'images', 'media360', 'reviewCount', 'originalPrice',
  'discountPercentage', 'specificationHighlightKeys', 'delivery', 'warranty', 'returnPolicy',
  'reviews', 'qAndA', 'support', 'relatedProductIds', 'pdpContentProvenance',
  'specificationHighlights',
]);

/** @param {unknown} value @param {URL} base @param {boolean} media @param {boolean} allowFile */
function validReference(value, base, media, allowFile) {
  if (!isNonblankString(value)) return false;
  try {
    const url = new URL(value, base);
    return !url.username && !url.password && (['http:', 'https:'].includes(url.protocol)
      || (media && allowFile && base.protocol === 'file:' && url.protocol === 'file:'));
  } catch {
    return false;
  }
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function pdpRecord(value) {
  return isRecord(value);
}

/** @param {unknown} value @param {(entry: unknown) => boolean} check */
function validList(value, check) {
  return Array.isArray(value) && Array.from(value).every(check);
}

/** @param {unknown} value */
function optionalText(value) {
  return value == null || typeof value === 'string';
}

/** @param {unknown} value */
function validDate(value) {
  if (value == null) return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

/**
 * @param {Record<string, unknown> | import('../models/product').CatalogueProduct} record
 * @param {URL} base
 * @param {boolean} [allowFile]
 * @returns {string | null}
 */
export function productPdpError(record, base, allowFile = base.protocol === 'file:') {
  const textError = (/** @type {const} */ (['subtitle', 'badge']))
    .find((field) => !optionalText(record[field]));
  if (textError) return textError;
  const policyError = (/** @type {const} */ (['warranty', 'returnPolicy']))
    .find((field) => record[field] != null && !isNonblankString(record[field]));
  if (policyError) return policyError;
  const listError = (/** @type {const} */ (['highlights', 'specificationHighlightKeys', 'relatedProductIds']))
    .find((field) => {
      const values = record[field];
      if (values != null && !validList(values, isNonblankString)) return true;
      if (Array.isArray(values) && field !== 'highlights') {
        if (new Set(values).size !== values.length) return true;
        if (field === 'relatedProductIds'
        && values.some((id) => id !== id.trim() || id === record.id)) return true;
      }
      return false;
    });
  if (listError) return listError;
  if (record.specificationHighlights != null) {
    const entries = record.specificationHighlights;
    const icons = ['cpu', 'memory', 'hard-drive', 'monitor', 'laptop',
      'battery', 'shield-check', 'information'];
    if (!Array.isArray(entries) || entries.length > 4 || !validList(entries, (entry) => (
      pdpRecord(entry) && Object.keys(entry).length === 4
      && ['key', 'icon', 'label', 'value'].every((field) => (
        Object.prototype.hasOwnProperty.call(entry, field) && isNonblankString(entry[field])
      )) && typeof entry.key === 'string' && entry.key === entry.key.trim()
      && typeof entry.icon === 'string' && icons.includes(entry.icon)
    )) || new Set(entries.map((entry) => entry.key)).size !== entries.length) {
      return 'specificationHighlights';
    }
  }
  if (record.images != null && !validList(
    record.images,
    (url) => validReference(url, base, true, allowFile),
  )) return 'images';
  if (record.media360 != null && (!pdpRecord(record.media360)
    || !validList(record.media360.frames, (url) => validReference(url, base, true, allowFile))
    || !Array.isArray(record.media360.frames) || !record.media360.frames.length)) return 'media360';
  if (record.reviewCount != null && (typeof record.reviewCount !== 'number'
    || !Number.isSafeInteger(record.reviewCount) || record.reviewCount < 0)) return 'reviewCount';
  if (record.discountPercentage != null && (typeof record.discountPercentage !== 'number'
    || !Number.isFinite(record.discountPercentage) || record.discountPercentage < 0
    || record.discountPercentage > 100)) return 'discountPercentage';
  if (record.originalPrice != null) {
    if (typeof record.originalPrice !== 'number' || !Number.isFinite(record.originalPrice)
      || record.originalPrice < 0 || typeof record.price !== 'number'
      || !Number.isFinite(record.price) || record.price < 0
      || record.originalPrice < record.price) return 'originalPrice';
    if (typeof record.discountPercentage === 'number') {
      const percentage = record.originalPrice === 0 ? 0
        : ((record.originalPrice - record.price) / record.originalPrice) * 100;
      if (Math.abs(percentage - record.discountPercentage) > 0.011) return 'originalPrice discount relationship';
    }
  }
  if (record.delivery != null && (!pdpRecord(record.delivery)
    || !isNonblankString(record.delivery.text))) return 'delivery';
  if (record.reviews != null && !validList(record.reviews, (entry) => pdpRecord(entry)
    && typeof entry.rating === 'number' && Number.isFinite(entry.rating)
    && entry.rating >= 0 && entry.rating <= 5 && isNonblankString(entry.comment)
    && optionalText(entry.author) && validDate(entry.date)
    && (entry.demonstration == null || typeof entry.demonstration === 'boolean'))) return 'reviews';
  if (record.qAndA != null && !validList(record.qAndA, (entry) => pdpRecord(entry)
    && isNonblankString(entry.question) && optionalText(entry.answer)
    && (entry.demonstration == null || typeof entry.demonstration === 'boolean'))) return 'qAndA';
  if (record.support != null) {
    const { support } = record;
    if (!pdpRecord(support) || !optionalText(support.text)
      || (support.links != null && !validList(support.links, (entry) => pdpRecord(entry)
        && isNonblankString(entry.label) && validReference(entry.url, base, false, false)))
      || (!isNonblankString(support.text)
        && (!Array.isArray(support.links) || !support.links.length))) return 'support';
  }
  if (record.pdpContentProvenance != null) {
    const provenance = record.pdpContentProvenance;
    if (!pdpRecord(provenance) || typeof provenance.kind !== 'string'
      || !['demonstration', 'provider'].includes(provenance.kind)
      || !optionalText(provenance.source)) return 'pdpContentProvenance';
  }
  return null;
}

/**
 * @param {import('../models/product').CatalogueProduct} product
 * @param {number} index
 * @param {Set<string>} identifiers
 */
function validateProduct(product, index, identifiers) {
  /** @param {string} field @returns {never} */
  const invalid = (field) => {
    throw new ProductServiceError('INVALID_DATA', `Invalid product ${index + 1}: ${field}.`);
  };

  if (!isRecord(product)) invalid('expected an object');
  if (!isNonblankString(product.id) || product.id !== product.id.trim()) invalid('id');
  if (!isNonblankString(product.name)) invalid('name');
  if (identifiers.has(product.id)) invalid('duplicate id');
  identifiers.add(product.id);

  (/** @type {const} */ (['brand', 'category', 'image', 'description'])).forEach((field) => {
    if (product[field] != null && typeof product[field] !== 'string') invalid(field);
  });

  if (product.price != null && (!Number.isFinite(product.price) || product.price < 0)) {
    invalid('price');
  }
  if (product.rating != null
    && (!Number.isFinite(product.rating) || product.rating < 0 || product.rating > 5)) {
    invalid('rating');
  }
  if (product.availability != null && typeof product.availability !== 'boolean') {
    invalid('availability');
  }
  if (product.stock !== undefined && (!Number.isSafeInteger(product.stock) || product.stock < 0)) {
    invalid('stock');
  }
  if (product.specifications != null) {
    if (!isRecord(product.specifications)
      || Object.values(product.specifications).some((value) => typeof value !== 'string')) {
      invalid('specifications');
    }
  }
  if (product.image) {
    let imageUrl;
    try {
      imageUrl = new URL(product.image, productsUrl);
    } catch {
      invalid('image URL');
    }
    if (!['http:', 'https:'].includes(imageUrl.protocol)
      && !(imageUrl.protocol === 'file:' && productsUrl.protocol === 'file:')) {
      invalid('image URL protocol');
    }
  }
  const pdpError = productPdpError(product, productsUrl);
  if (pdpError) invalid(pdpError);
}

/**
 * @template Value
 * @param {Value} value
 * @returns {Value}
 */
export function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/** @returns {Promise<readonly import('../models/product').CatalogueProduct[]>} */
async function fetchProducts() {
  let response;
  try {
    response = await fetch(productsUrl, { cache: 'no-cache' });
  } catch {
    throw new ProductServiceError('NETWORK_ERROR', 'Unable to load the product catalogue.');
  }
  if (!response.ok) {
    throw new ProductServiceError('HTTP_ERROR', 'Unable to load the product catalogue.', response.status);
  }

  /** @type {unknown} */
  let products;
  try {
    products = await response.json();
  } catch {
    throw new ProductServiceError('INVALID_JSON', 'The product catalogue is not valid JSON.');
  }
  if (!Array.isArray(products)) {
    throw new ProductServiceError('INVALID_DATA', 'The product catalogue must be an array.');
  }
  const identifiers = new Set();
  products.forEach((product, index) => validateProduct(product, index, identifiers));
  return deepFreeze(products);
}

/** @type {Promise<readonly import('../models/product').CatalogueProduct[]> | null} */
let refreshRequest = null;

export function refreshProducts() {
  if (!refreshRequest) {
    refreshRequest = fetchProducts().then((products) => {
      catalogueRequest = Promise.resolve(products);
      return products;
    }).finally(() => { refreshRequest = null; });
  }
  return refreshRequest;
}

export function loadProducts() {
  if (refreshRequest) return refreshRequest;
  if (!catalogueRequest) {
    catalogueRequest = fetchProducts().catch((error) => {
      catalogueRequest = null;
      throw error;
    });
  }
  return catalogueRequest;
}

export async function getAllProducts() {
  return loadProducts();
}

/** @param {string} id */
export async function getProductById(id) {
  if (!isNonblankString(id) || id !== id.trim()) {
    throw new TypeError('Product ID must be a nonblank string without surrounding whitespace.');
  }
  const products = await loadProducts();
  return products.find((product) => product.id === id) ?? null;
}
