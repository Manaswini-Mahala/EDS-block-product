import checkoutConfig from '../config/checkout.js';
import { isProductSource, productSources } from '../config/product-sources.js';
import { isVariantIdentifier } from '../selectors/product-variant-selectors.js';

/** @typedef {import('../models/product-detail').ProductRouteSelection} ProductRouteSelection */
/** @typedef {import('../models/product').ProductSource} ProductSource */

const routePath = '/product';
const parameter = 'productId';
const sourceParameter = 'source';
const skuParameter = 'skuId';
const orderParameter = 'orderId';
const parsingBase = 'https://product-navigation.invalid';

/** @type {readonly {id: import('../models/checkout').CommerceStep, label: string}[]} */
export const commerceSteps = Object.freeze([
  Object.freeze({ id: 'cart', label: 'Cart' }),
  Object.freeze({ id: 'checkout', label: 'Checkout' }),
  Object.freeze({ id: 'payment', label: 'Payment' }),
  Object.freeze({ id: 'order-confirmation', label: 'Order Confirmation' }),
]);

/** @param {string} step @param {string} source */
export function buildCommerceUrl(step, source) {
  if (!commerceSteps.some((entry) => entry.id === step)
    || !isProductSource(source)) throw new TypeError('Invalid commerce route.');
  return `${productSources[source].commercePrefix}/${step}`;
}

/** @param {string} source @param {string} orderId */
export function buildOrderConfirmationUrl(source, orderId) {
  if (!isProductSource(source)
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
    || metadata.count !== 1 || !isProductSource(metadata.value)) return invalid;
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

/** @param {ProductSource} source */
export function buildHomepageUrl(source) {
  if (!isProductSource(source)) throw new TypeError('Invalid homepage source.');
  return productSources[source].homepagePath;
}

/** @param {ProductSource} source */
export function buildCartUrl(source) {
  if (!isProductSource(source)) throw new TypeError('Invalid cart source.');
  return `${productSources[source].commercePrefix}/cart`;
}

/** @param {string} pathname @returns {ProductSource | null} */
export function cartSourceForPath(pathname) {
  const source = Object.keys(productSources).find(
    (id) => isProductSource(id) && buildCartUrl(id) === pathname,
  );
  return isProductSource(source) ? source : null;
}

/** @param {unknown} value @returns {value is string} */
function isProductId(value) {
  return typeof value === 'string' && value.length > 0 && value === value.trim();
}

/**
 * @param {string} productId
 * @param {import('../models/product-discovery').ProductSource} source
 * @param {string} [skuId]
 * @returns {string}
 */
export function buildProductUrl(productId, source, skuId) {
  if (!isProductId(productId)) {
    throw new TypeError('Product ID must be a nonblank string without surrounding whitespace.');
  }
  if (!isProductSource(source)) {
    throw new TypeError(`Product source must be exactly ${Object.keys(productSources).join(' or ')}.`);
  }
  if (skuId !== undefined && !isVariantIdentifier(skuId)) {
    throw new TypeError('Invalid product SKU reference.');
  }
  const url = new URL(routePath, parsingBase);
  url.searchParams.set(parameter, productId);
  url.searchParams.set(sourceParameter, source);
  if (skuId !== undefined) url.searchParams.set(skuParameter, skuId);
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
    if (key !== parameter && key !== sourceParameter && key !== skuParameter) extraParameter = true;
  });
  if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== routePath
    || extraParameter) return invalid;
  const ids = url.searchParams.getAll(parameter);
  const sources = url.searchParams.getAll(sourceParameter);
  const skus = url.searchParams.getAll(skuParameter);
  if (skus.length > 1 || (skus.length === 1 && !isVariantIdentifier(skus[0]))) return invalid;
  const [source] = sources;
  if (sources.length > 1 || (sources.length === 1 && !isProductSource(source))) return invalid;
  if (!ids.length) return Object.freeze({ status: 'missing', productId: null });
  if (ids.length !== 1 || !isProductId(ids[0]) || !isProductSource(source)) return invalid;
  return Object.freeze({
    status: 'selected',
    productId: ids[0],
    source,
    ...(skus.length ? { skuId: skus[0] } : {}),
  });
}
