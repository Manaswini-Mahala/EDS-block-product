import checkoutConfig from '../config/checkout.js';

/** @typedef {import('../models/product-detail').ProductRouteSelection} ProductRouteSelection */

const routePath = '/product';
const parameter = 'productId';
const sourceParameter = 'source';
const orderParameter = 'orderId';
const parsingBase = 'https://product-navigation.invalid';

export const commerceSteps = Object.freeze([
  Object.freeze({ id: 'cart', label: 'Cart' }),
  Object.freeze({ id: 'checkout', label: 'Checkout' }),
  Object.freeze({ id: 'payment', label: 'Payment' }),
  Object.freeze({ id: 'order-confirmation', label: 'Order Confirmation' }),
]);

/** @param {string} step @param {string} source */
export function buildCommerceUrl(step, source) {
  if (!commerceSteps.some((entry) => entry.id === step)
    || !['local', 'dummyjson'].includes(source)) throw new TypeError('Invalid commerce route.');
  return `${source === 'local' ? '/local' : ''}/${step}`;
}

/** @param {string} source @param {string} orderId */
export function buildOrderConfirmationUrl(source, orderId) {
  if (!['local', 'dummyjson'].includes(source)
    || typeof orderId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(orderId)) {
    throw new TypeError('Invalid order confirmation reference.');
  }
  return `${buildCommerceUrl('order-confirmation', source)}?${orderParameter}=${encodeURIComponent(orderId)}`;
}

/** @param {string | URL} input @param {{count: number, value: string}} metadata
 * @param {import('../models/product-discovery').ProductSourceSelection | null} [selection] */
export function readCommerceRoute(input, metadata, selection = null) {
  const invalid = Object.freeze({
    status: 'invalid',
    step: null,
    source: null,
    message: 'Commerce route and explicit product-source metadata must match.',
  });
  let url;
  try { url = new URL(input, parsingBase); } catch { return invalid; }
  if (!['http:', 'https:'].includes(url.protocol)
    || metadata.count !== 1 || !['local', 'dummyjson'].includes(metadata.value)) return invalid;
  const step = commerceSteps.find(
    (entry) => buildCommerceUrl(entry.id, metadata.value) === url.pathname,
  );
  const orderIds = url.searchParams.getAll(orderParameter);
  const orderId = step?.id === 'order-confirmation' && orderIds.length === 1
    && /^[A-Za-z0-9_-]{1,100}$/.test(orderIds[0]) ? orderIds[0] : null;
  let queryValid = step?.id === 'order-confirmation' ? orderId !== null : url.search === '';
  if (step?.id === 'order-confirmation') {
    url.searchParams.forEach((value, key) => {
      if (key !== orderParameter || !value) queryValid = false;
    });
  }
  if (!step || !queryValid
    || (selection && (!selection.explicit || selection.source !== metadata.value))) {
    return invalid;
  }
  return Object.freeze({
    status: 'selected',
    step: step.id,
    source: metadata.value,
    orderId,
    implemented: checkoutConfig.implementedSteps.includes(step.id),
    message: '',
  });
}

/** @param {'local' | 'dummyjson'} source */
export function buildHomepageUrl(source) {
  if (source !== 'local' && source !== 'dummyjson') throw new TypeError('Invalid homepage source.');
  return source === 'local' ? '/local/' : '/';
}

/** @param {'local' | 'dummyjson'} source */
export function buildCartUrl(source) {
  if (source !== 'local' && source !== 'dummyjson') throw new TypeError('Invalid cart source.');
  return source === 'local' ? '/local/cart' : '/cart';
}

/** @param {string} pathname @returns {'local' | 'dummyjson' | null} */
export function cartSourceForPath(pathname) {
  if (pathname === '/cart') return 'dummyjson';
  return pathname === '/local/cart' ? 'local' : null;
}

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
