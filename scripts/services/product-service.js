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
}

/**
 * @template Value
 * @param {Value} value
 * @returns {Value}
 */
function deepFreeze(value) {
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
    response = await fetch(productsUrl);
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

export function loadProducts() {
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
