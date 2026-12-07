/** @typedef {import('../models/product-detail').ProductRouteSelection} ProductRouteSelection */

const routePath = '/product';
const parameter = 'productId';
const sourceParameter = 'source';
const parsingBase = 'https://product-navigation.invalid';

/** @param {unknown} value @returns {value is string} */
function isProductId(value) {
  return typeof value === 'string' && value.length > 0 && value === value.trim();
}

/**
 * @param {string} productId
 * @param {import('../models/product-discovery').ProductSource} source
 * @returns {string}
 */
export function buildProductUrl(productId, source) {
  if (!isProductId(productId)) {
    throw new TypeError('Product ID must be a nonblank string without surrounding whitespace.');
  }
  if (source !== 'local' && source !== 'dummyjson') {
    throw new TypeError('Product source must be exactly local or dummyjson.');
  }
  const url = new URL(routePath, parsingBase);
  url.searchParams.set(parameter, productId);
  url.searchParams.set(sourceParameter, source);
  return `${url.pathname}${url.search}`;
}

/** @param {unknown} input @returns {ProductRouteSelection} */
export function readProductRoute(input) {
  const invalid = Object.freeze({ status: 'invalid', productId: null });
  if (!(input instanceof URL) && (typeof input !== 'string' || !input
    || input !== input.trim()
    || (!input.startsWith('/') && !/^https?:\/\//i.test(input))
    || input.startsWith('//'))) return invalid;
  let url;
  try {
    url = new URL(input instanceof URL ? input.href : input, parsingBase);
  } catch {
    return invalid;
  }
  let extraParameter = false;
  url.searchParams.forEach((value, key) => {
    if (key !== parameter && key !== sourceParameter) extraParameter = true;
  });
  if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== routePath
    || extraParameter) return invalid;
  const ids = url.searchParams.getAll(parameter);
  const sources = url.searchParams.getAll(sourceParameter);
  if (sources.length > 1 || (sources.length === 1
    && sources[0] !== 'local' && sources[0] !== 'dummyjson')) return invalid;
  if (!ids.length) return Object.freeze({ status: 'missing', productId: null });
  if (ids.length !== 1 || !isProductId(ids[0]) || sources.length !== 1) return invalid;
  const source = /** @type {import('../models/product-discovery').ProductSource} */ (sources[0]);
  return Object.freeze({ status: 'selected', productId: ids[0], source });
}
