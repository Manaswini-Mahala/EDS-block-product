import {
  REVIEW_NAME_MAX_LENGTH, REVIEW_TEXT_MAX_LENGTH, SAVED_REVIEW_LIMIT, REVIEW_MAX_RATING,
} from '../constants/product-constants.js';
import { isProductSource } from '../config/product-sources.js';

/** @typedef {{name: string, rating: number, text: string}} SavedReview */
/** @typedef {import('../models/product').ProductSource} ProductSource */

/** @param {unknown} value @returns {value is SavedReview} */
export function validReview(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const review = /** @type {Record<string, unknown>} */ (value);
  return Object.keys(review).length === 3
    && typeof review.name === 'string' && review.name.trim().length > 0
    && review.name.length <= REVIEW_NAME_MAX_LENGTH
    && typeof review.rating === 'number' && Number.isInteger(review.rating)
    && review.rating >= 1 && review.rating <= REVIEW_MAX_RATING
    && typeof review.text === 'string' && review.text.trim().length > 0
    && review.text.length <= REVIEW_TEXT_MAX_LENGTH;
}

/** @param {unknown} value @returns {value is SavedReview[]} */
function validReviews(value) {
  return Array.isArray(value) && value.length <= SAVED_REVIEW_LIMIT
    && Array.from(value).every(validReview);
}

/** @param {() => Pick<Storage, 'getItem' | 'setItem'>} [getStorage] */
export default function createReviewStorage(getStorage = () => window.localStorage) {
  /** @param {ProductSource} source @param {string} productId */
  function key(source, productId) {
    if (!isProductSource(source) || typeof productId !== 'string'
      || !productId.trim() || productId !== productId.trim()) throw new TypeError('Invalid review scope');
    return `product-discovery.reviews.v1.${source}.${encodeURIComponent(productId)}`;
  }
  /** @param {ProductSource} source @param {string} productId */
  function read(source, productId) {
    let raw;
    try {
      raw = getStorage().getItem(key(source, productId));
    } catch {
      return { status: 'unavailable', reviews: [] };
    }
    if (raw === null) return { status: 'empty', reviews: [] };
    try {
      if (typeof raw !== 'string') return { status: 'invalid-data', reviews: [] };
      const data = /** @type {unknown} */ (JSON.parse(raw));
      if (!data || typeof data !== 'object' || Object.keys(data).length !== 4
        || !('version' in data) || data.version !== 1
        || !('source' in data) || data.source !== source
        || !('productId' in data) || data.productId !== productId
        || !('reviews' in data) || !validReviews(data.reviews)) {
        return { status: 'invalid-data', reviews: [] };
      }
      return { status: 'success', reviews: data.reviews };
    } catch {
      return { status: 'invalid-data', reviews: [] };
    }
  }
  /** @param {ProductSource} source @param {string} productId @param {unknown} review */
  function append(source, productId, review) {
    if (!validReview(review)) return { status: 'invalid-data' };
    const stored = read(source, productId);
    if (!['empty', 'success'].includes(stored.status)) return { status: stored.status };
    if (stored.reviews.length >= SAVED_REVIEW_LIMIT) return { status: 'full' };
    const reviews = [...stored.reviews, { ...review }];
    try {
      getStorage().setItem(key(source, productId), JSON.stringify({
        version: 1, source, productId, reviews,
      }));
      return { status: 'success', reviews };
    } catch {
      return { status: 'unavailable' };
    }
  }
  return { read, append };
}
