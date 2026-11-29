import { ProductServiceError } from './product-service.js';

/** @typedef {import('../models/product').Product} Product */
/** @typedef {{ -readonly [Key in keyof Product]: Product[Key] }} MutableProduct */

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
  products.forEach((product) => {
    if (product.images) Object.freeze(product.images);
    if (product.specifications) Object.freeze(product.specifications);
    Object.freeze(product);
  });
  return Object.freeze(products);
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
    if (images.length) product.images = images;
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
  return product;
}

/**
 * @param {unknown} response
 * @param {string | URL} [baseUrl]
 * @returns {readonly Product[]}
 */
export function normalizeDummyJSONCatalogue(response, baseUrl = dummyJSONCatalogueUrl) {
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
  const identifiers = new Set();
  const products = Array.from(response.products, (record, index) => (
    normalizeDummyJSONProduct(record, index, base, identifiers)
  ));
  return freezeCatalogue(products);
}
