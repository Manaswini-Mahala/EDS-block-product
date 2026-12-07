import readProductSource from '../config/product-source.js';
import currencyConfig from '../config/currency.js';
import createCurrencyPreferenceService from '../services/currency-preference-service.js';
import createCommercePersistenceService from '../services/commerce-persistence-service.js';
import createProductServiceResolver from '../services/product-service-resolver.js';
import { ProductServiceError } from '../services/product-service.js';

const productServiceResolver = createProductServiceResolver(readProductSource);
const currencyPreference = createCurrencyPreferenceService();
const commercePersistence = createCommercePersistenceService();

const emptyValues = Object.freeze([]);
const filterKeys = ['searchQuery', 'selectedCategories', 'selectedBrands', 'minPrice', 'maxPrice'];
const sortValues = ['price-asc', 'price-desc', 'name-asc', 'name-desc', 'rating-desc'];
const subscribers = new Set();
let initialization = null;
let publishing = false;
let commerceHydrated = false;
let cartClearedBeforeHydration = false;
let wishlistClearedBeforeHydration = false;
let state = Object.freeze({
  products: emptyValues,
  status: 'idle',
  error: null,
  searchQuery: '',
  selectedCategories: emptyValues,
  selectedBrands: emptyValues,
  minPrice: null,
  maxPrice: null,
  sort: 'price-asc',
  comparisonIds: emptyValues,
  comparisonLimit: 3,
  cart: emptyValues,
  wishlistIds: emptyValues,
  commercePersistence: Object.freeze({ readStatus: 'idle', writeStatus: 'idle' }),
  selectedCurrency: currencyConfig.fallbackCurrency,
  currencySource: 'fallback',
});

function notifySubscribers(snapshot) {
  [...subscribers].forEach((subscriber) => {
    if (state === snapshot && subscribers.has(subscriber)) subscriber(snapshot);
  });
}

function persistCommerce(snapshot) {
  const selection = productServiceResolver.getSourceSelection();
  const result = selection ? commercePersistence.write(selection.source, {
    version: 1,
    source: selection.source,
    cart: snapshot.cart,
    wishlistIds: snapshot.wishlistIds,
  }) : { status: 'invalid-data' };
  return result.status === snapshot.commercePersistence.writeStatus
    ? snapshot.commercePersistence
    : Object.freeze({ ...snapshot.commercePersistence, writeStatus: result.status });
}

function publish(changes, persist = false) {
  if (!Object.keys(changes).some((key) => changes[key] !== state[key])) return state;
  const next = { ...state, ...changes };
  if (persist && commerceHydrated) next.commercePersistence = persistCommerce(next);
  state = Object.freeze(next);
  if (publishing) return state;

  publishing = true;
  try {
    let snapshot;
    do {
      snapshot = state;
      notifySubscribers(snapshot);
    } while (state !== snapshot);
  } finally {
    publishing = false;
  }
  return state;
}

/** @param {import('../models/product').Product} product @param {number} quantity */
function requireCartStock(product, quantity) {
  if (product.availability === false) throw new RangeError('Product is unavailable.');
  if (product.stock !== undefined && quantity > product.stock) {
    throw new RangeError('Cart quantity exceeds product stock.');
  }
}

function hydrateCommerce(products) {
  const selection = productServiceResolver.getSourceSelection();
  const result = selection ? commercePersistence.read(selection.source)
    : { status: 'invalid-data', data: null };
  const catalogue = new Map(products.map((product) => [product.id, product]));
  const saved = result.data;
  const cart = !saved || cartClearedBeforeHydration ? emptyValues
    : Object.freeze(saved.cart.filter((entry) => {
      const product = catalogue.get(entry.productId);
      if (!product) return false;
      try {
        requireCartStock(product, entry.quantity);
        return true;
      } catch {
        return false;
      }
    }));
  const wishlistIds = !saved || wishlistClearedBeforeHydration ? emptyValues
    : Object.freeze(saved.wishlistIds.filter((id) => catalogue.has(id)));
  const persist = saved && ((cartClearedBeforeHydration && saved.cart.length > 0)
    || (wishlistClearedBeforeHydration && saved.wishlistIds.length > 0));
  commerceHydrated = true;
  return publish({
    products,
    status: 'ready',
    error: null,
    cart,
    wishlistIds,
    commercePersistence: Object.freeze({ readStatus: result.status, writeStatus: 'idle' }),
  }, Boolean(persist));
}

function normalizeOptions(values, previous) {
  if (!Array.isArray(values)
    || Object.prototype.hasOwnProperty.call(values, 'map')) {
    throw new TypeError('Filter selections must be arrays without overridden map methods.');
  }
  const options = [...values];
  if (options.some((value) => typeof value !== 'string' || !value.trim())) {
    throw new TypeError('Selected categories and brands must be arrays of nonblank strings.');
  }
  const normalized = [...new Set(options.map((value) => value.trim()))];
  if (normalized.length === previous.length
    && normalized.every((value, index) => value === previous[index])) return previous;
  return Object.freeze(normalized);
}

export function getState() {
  return state;
}

export function getProductSourceSelection() {
  return productServiceResolver.getSourceSelection();
}

export function resolveProductSourceSelection() {
  return productServiceResolver.resolveSourceSelection();
}

export function subscribe(listener) {
  if (typeof listener !== 'function') throw new TypeError('A subscriber must be a function.');
  const subscriber = (snapshot) => {
    try {
      listener(snapshot);
      return true;
    } catch {
      return false;
    }
  };
  subscribers.add(subscriber);
  subscriber(state);
  return () => subscribers.delete(subscriber);
}

export function initialize() {
  if (state.status === 'ready') return Promise.resolve(state);
  if (initialization) return initialization;

  /** @type {Promise<readonly import('../models/product').Product[]>} */
  let request;
  try {
    request = productServiceResolver.getService().loadProducts();
  } catch (error) {
    request = Promise.reject(error);
  }
  initialization = request.then(hydrateCommerce, (error) => {
    initialization = null;
    const failure = error instanceof ProductServiceError ? error : new ProductServiceError(
      'INVALID_DATA',
      'Unable to resolve or load the product catalogue.',
    );
    publish({
      status: 'error',
      error: Object.freeze({
        code: failure.code, message: failure.message, status: failure.status,
      }),
    });
    throw error;
  });
  publish({
    status: 'loading',
    error: null,
    selectedCurrency: currencyPreference.getCurrency(),
    currencySource: currencyPreference.getSource(),
  });
  return initialization;
}

/** @param {import('../models/currency').CurrencyCode} code */
export function setCurrency(code) {
  return publish({
    selectedCurrency: currencyPreference.setCurrency(code),
    currencySource: currencyPreference.getSource(),
  });
}

export function clearCurrencyPreference() {
  return publish({
    selectedCurrency: currencyPreference.clearPreference(),
    currencySource: currencyPreference.getSource(),
  });
}

export function applyFilters(criteria) {
  if (criteria === null || typeof criteria !== 'object' || Array.isArray(criteria)
    || Reflect.ownKeys(criteria).some((key) => !filterKeys.includes(key))) {
    throw new TypeError('Filters must be an object containing supported filter fields.');
  }
  const filters = Object.fromEntries(filterKeys.map((key) => [key, state[key]]));
  filterKeys.forEach((key) => {
    if (Object.prototype.propertyIsEnumerable.call(criteria, key)) filters[key] = criteria[key];
  });
  if (typeof filters.searchQuery !== 'string') throw new TypeError('Search query must be a string.');
  filters.searchQuery = filters.searchQuery.trim();
  filters.selectedCategories = normalizeOptions(
    filters.selectedCategories,
    state.selectedCategories,
  );
  filters.selectedBrands = normalizeOptions(filters.selectedBrands, state.selectedBrands);
  ['minPrice', 'maxPrice'].forEach((key) => {
    const value = filters[key];
    if (value !== null && (!Number.isFinite(value) || value < 0)) {
      throw new TypeError('Price bounds must be null or finite nonnegative numbers.');
    }
  });
  if (filters.minPrice !== null && filters.maxPrice !== null
    && filters.minPrice > filters.maxPrice) {
    throw new RangeError('Minimum price cannot exceed maximum price.');
  }
  return publish(filters);
}

export function clearFilters() {
  return applyFilters({
    searchQuery: '',
    selectedCategories: emptyValues,
    selectedBrands: emptyValues,
    minPrice: null,
    maxPrice: null,
  });
}

export function setSort(value) {
  if (!sortValues.includes(value)) throw new RangeError('Unsupported sorting preference.');
  return publish({ sort: value });
}

export function setComparisonSelected(id, selected) {
  if (typeof id !== 'string' || !id.trim() || id !== id.trim()) {
    throw new TypeError('Product ID must be a nonblank string without surrounding whitespace.');
  }
  if (typeof selected !== 'boolean') throw new TypeError('Selected must be a boolean.');
  if (state.status !== 'ready') throw new Error('Initialize the catalogue before selecting products.');
  if (!state.products.some((product) => product.id === id)) throw new RangeError('Unknown product ID.');

  const alreadySelected = state.comparisonIds.includes(id);
  if (selected && alreadySelected) throw new RangeError('Product is already selected for comparison.');
  if (!selected && !alreadySelected) return state;
  if (selected && state.comparisonIds.length >= state.comparisonLimit) {
    throw new RangeError('A maximum of 3 products can be compared.');
  }
  const comparisonIds = selected
    ? [...state.comparisonIds, id]
    : state.comparisonIds.filter((productId) => productId !== id);
  return publish({ comparisonIds: Object.freeze(comparisonIds) });
}

export function clearComparison() {
  if (state.comparisonIds.length === 0) return state;
  return publish({ comparisonIds: emptyValues });
}

/** @param {string} productId */
function requireCommerceProduct(productId) {
  if (typeof productId !== 'string' || !productId.trim() || productId !== productId.trim()) {
    throw new TypeError('Product ID must be a nonblank string without surrounding whitespace.');
  }
  if (state.status !== 'ready') throw new Error('Initialize the catalogue before selecting products.');
  const product = state.products.find((entry) => entry.id === productId);
  if (!product) throw new RangeError('Unknown product ID.');
  return product;
}

/** @param {number} quantity */
function requireCartQuantity(quantity) {
  if (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new TypeError('Cart quantity must be a positive safe integer.');
  }
}

/** @param {string} productId @param {number} quantity */
export function addToCart(productId, quantity) {
  const product = requireCommerceProduct(productId);
  requireCartQuantity(quantity);
  const previous = state.cart.find((entry) => entry.productId === productId);
  const total = (previous?.quantity ?? 0) + quantity;
  if (!Number.isSafeInteger(total)) throw new RangeError('Aggregate cart quantity is unsafe.');
  requireCartStock(product, total);
  const entry = Object.freeze({ productId, quantity: total });
  const cart = previous
    ? state.cart.map((value) => (value.productId === productId ? entry : value))
    : [...state.cart, entry];
  return publish({ cart: Object.freeze(cart) }, true);
}

/** @param {string} productId @param {number} quantity */
export function setCartQuantity(productId, quantity) {
  const product = requireCommerceProduct(productId);
  requireCartQuantity(quantity);
  const previous = state.cart.find((entry) => entry.productId === productId);
  if (!previous) throw new RangeError('Product is not in the cart.');
  requireCartStock(product, quantity);
  if (previous.quantity === quantity) return state;
  const entry = Object.freeze({ productId, quantity });
  return publish({
    cart: Object.freeze(state.cart.map((value) => (value.productId === productId ? entry : value))),
  }, true);
}

/** @param {string} productId */
export function removeFromCart(productId) {
  requireCommerceProduct(productId);
  if (!state.cart.some((entry) => entry.productId === productId)) return state;
  return publish({
    cart: Object.freeze(state.cart.filter((entry) => entry.productId !== productId)),
  }, true);
}

export function clearCart() {
  if (!commerceHydrated) cartClearedBeforeHydration = true;
  if (state.cart.length === 0) return state;
  return publish({ cart: emptyValues }, true);
}

/** @param {string} productId @param {boolean} selected */
export function setWishlistSelected(productId, selected) {
  if (typeof selected !== 'boolean') throw new TypeError('Selected must be a boolean.');
  requireCommerceProduct(productId);
  if (state.wishlistIds.includes(productId) === selected) return state;
  const wishlistIds = selected
    ? [...state.wishlistIds, productId]
    : state.wishlistIds.filter((id) => id !== productId);
  return publish({ wishlistIds: Object.freeze(wishlistIds) }, true);
}

export function clearWishlist() {
  if (!commerceHydrated) wishlistClearedBeforeHydration = true;
  if (state.wishlistIds.length === 0) return state;
  return publish({ wishlistIds: emptyValues }, true);
}
