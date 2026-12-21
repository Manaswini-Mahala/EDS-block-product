export const PRODUCT_SORT_OPTIONS = Object.freeze([
  Object.freeze(['price-asc', 'Price: low to high']),
  Object.freeze(['price-desc', 'Price: high to low']),
  Object.freeze(['name-asc', 'Name: A to Z']),
  Object.freeze(['name-desc', 'Name: Z to A']),
  Object.freeze(['rating-desc', 'Highest rated']),
]);
export const PRODUCT_SORT_VALUES = Object.freeze(PRODUCT_SORT_OPTIONS.map(([value]) => value));

export const PRODUCT_PRICE_LOADING_TEXT = 'Loading price...';
export const PRODUCT_PRICE_UNAVAILABLE_TEXT = 'Price unavailable';
export const PRODUCT_IMAGE_UNAVAILABLE_TEXT = 'Image unavailable';
export const UNKNOWN_STOCK_MESSAGE = 'Stock quantity not provided.';

export const PRODUCT_RECOMMENDATION_POLICY = Object.freeze({
  limit: 4,
  minimumTermLength: 2,
  minimumScore: 0.5,
  weights: Object.freeze({
    name: 5, tags: 4, category: 3, searchable: 1, rating: 0.1,
  }),
  stopWords: Object.freeze([
    'for', 'the', 'and', 'with', 'that', 'have', 'want', 'need', 'best', 'good', 'some', 'under',
  ]),
});

export const REVIEW_NAME_MAX_LENGTH = 100;
export const REVIEW_TEXT_MAX_LENGTH = 5000;
export const SAVED_REVIEW_LIMIT = 200;
export const REVIEW_MAX_RATING = 5;

/** @type {readonly (keyof import('../models/product-discovery').ProductFilters)[]} */
export const DISCOVERY_FILTER_KEYS = Object.freeze([
  'searchQuery', 'selectedCategories', 'selectedBrands', 'selectedAvailability',
  'minPrice', 'maxPrice',
]);
