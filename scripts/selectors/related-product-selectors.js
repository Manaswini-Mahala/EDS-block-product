/** @param {{readonly id?: unknown} | null | undefined} value */
function validProduct(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && typeof value.id === 'string' && value.id.trim().length > 0 && value.id === value.id.trim();
}

/** @param {unknown} value */
function category(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

/**
 * @param {import('../models/product').Product} product
 * @param {readonly import('../models/product').Product[]} catalogue
 * @param {number} [limit]
 * @returns {import('../models/product').Product[]}
 */
export function selectRelatedProducts(product, catalogue, limit = 3) {
  if (!validProduct(product) || !Array.isArray(catalogue)
    || !Array.from(catalogue).every(validProduct)) {
    throw new TypeError('Related products require a product and catalogue with valid string IDs.');
  }
  if (typeof limit !== 'number') throw new TypeError('Related product limit must be a number.');
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new RangeError('Related product limit must be a nonnegative safe integer.');
  }
  const selectedCategory = category(product.category);
  if (!selectedCategory || !limit) return [];
  return catalogue.filter((candidate) => candidate.id !== product.id
    && category(candidate.category) === selectedCategory).slice(0, limit);
}

export default selectRelatedProducts;
