import { getState } from '../state/app-state.js';
import { selectAddCapacity } from './cart-selectors.js';
import { PRODUCT_RECOMMENDATION_POLICY as recommendation } from '../constants/product-constants.js';

/** @typedef {import('../models/product').Product} Product */
/** @typedef {import('../models/product-discovery').SortOrder} SortOrder */

const nameCollator = new Intl.Collator('en', { sensitivity: 'base' });

/** @param {unknown} value */
function normalizeText(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

/** @param {number | undefined} first @param {number | undefined} second
 * @param {number} direction */
function compareNumbers(first, second, direction) {
  const firstPresent = Number.isFinite(first);
  const secondPresent = Number.isFinite(second);
  if (!firstPresent || !secondPresent) return Number(secondPresent) - Number(firstPresent);
  return ((/** @type {number} */ (first)) - (/** @type {number} */ (second))) * direction;
}

/** @type {Readonly<Record<SortOrder, (first: Product, second: Product) => number>>} */
const sortComparators = Object.freeze({
  'price-asc': (first, second) => compareNumbers(first.price, second.price, 1),
  'price-desc': (first, second) => compareNumbers(first.price, second.price, -1),
  'name-asc': (first, second) => nameCollator.compare(normalizeText(first.name), normalizeText(second.name)),
  'name-desc': (first, second) => nameCollator.compare(normalizeText(second.name), normalizeText(first.name)),
  'rating-desc': (first, second) => compareNumbers(first.rating, second.rating, -1),
});

/** @param {import('../models/product').Product} product
 * @returns {import('../models/product-discovery').AvailabilityFilter} */
export function selectAvailability(product) {
  return selectAddCapacity({ cart: [] }, product) > 0 ? 'in-stock' : 'out-of-stock';
}

/** @param {Pick<import('../models/product-discovery').ProductDiscoveryState,
 * keyof import('../models/product-discovery').ProductFilters | 'products' | 'sort'>} [snapshot] */
export function selectProducts(snapshot = getState()) {
  if (!Object.prototype.hasOwnProperty.call(sortComparators, snapshot.sort)) {
    throw new RangeError('Unsupported sorting preference.');
  }
  const searchTerms = normalizeText(snapshot.searchQuery).split(/\s+/).filter(Boolean);
  const categories = new Set(snapshot.selectedCategories.map(normalizeText));
  const brands = new Set(snapshot.selectedBrands.map(normalizeText));
  const hasPriceBounds = snapshot.minPrice !== null || snapshot.maxPrice !== null;

  const matchingProducts = snapshot.products.filter((product) => {
    const title = normalizeText(product.name);
    return searchTerms.every((term) => title.includes(term))
      && (categories.size === 0 || categories.has(normalizeText(product.category)))
      && (brands.size === 0 || brands.has(normalizeText(product.brand)))
      && (snapshot.selectedAvailability.length !== 1
        || selectAvailability(product) === snapshot.selectedAvailability[0])
      && (!hasPriceBounds || (Number.isFinite(product.price)
        && (snapshot.minPrice === null
          || (/** @type {number} */ (product.price)) >= snapshot.minPrice)
        && (snapshot.maxPrice === null
          || (/** @type {number} */ (product.price)) <= snapshot.maxPrice)));
  });

  return matchingProducts.sort(sortComparators[snapshot.sort]);
}

/** @param {readonly (Product & {readonly tags?: readonly string[]})[]} products
 * @param {string} query @param {number} [limit] */
export function selectRecommendedProducts(products, query, limit = recommendation.limit) {
  const terms = query.toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/)
    .filter((term) => term.length > recommendation.minimumTermLength
      && !recommendation.stopWords.includes(term));
  const priceMatch = query.match(/(?:under|below|less than)\s*\$?(\d+)/i);
  const maximumPrice = priceMatch ? Number(priceMatch[1]) : Infinity;
  const { weights } = recommendation;
  return products
    .filter((product) => product.price !== undefined && product.price <= maximumPrice)
    .map((product) => {
      const searchable = [
        product.name, product.category, product.brand || '', ...(product.tags || []),
        product.description, ...(product.reviews || []).map((review) => review.comment),
      ].join(' ').toLowerCase();
      let score = 0;
      terms.forEach((term) => {
        if (product.name.toLowerCase().includes(term)) score += weights.name;
        if ((product.tags || []).some((tag) => tag.toLowerCase().includes(term))) {
          score += weights.tags;
        }
        if ((product.category || '').toLowerCase().includes(term)) score += weights.category;
        if (searchable.includes(term)) score += weights.searchable;
      });
      score += (product.rating || 0) * weights.rating;
      return { product, score };
    })
    .filter((item) => item.score > recommendation.minimumScore)
    .sort((first, second) => second.score - first.score)
    .slice(0, limit)
    .map((item) => item.product);
}

export default selectProducts;
