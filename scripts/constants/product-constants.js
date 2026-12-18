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

export const REVIEW_NAME_MAX_LENGTH = 100;
export const REVIEW_TEXT_MAX_LENGTH = 5000;
export const SAVED_REVIEW_LIMIT = 200;
export const REVIEW_MAX_RATING = 5;

export const DISCOVERY_FILTER_REQUEST_EVENT = 'discovery-filter-request';
export const DISCOVERY_FILTER_STATUS_EVENT = 'discovery-filter-status';
export const DISCOVERY_COMPARISON_REQUEST_EVENT = 'discovery-comparison-request';
