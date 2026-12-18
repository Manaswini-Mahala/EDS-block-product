import readProductSource from '../config/product-source.js';
import { PRODUCT_SORT_VALUES as sortValues } from '../constants/product-constants.js';
import currencyConfig from '../config/currency.js';
import createCurrencyPreferenceService from '../services/currency-preference-service.js';
import createCommercePersistenceService from '../services/commerce-persistence-service.js';
import createProductServiceResolver from '../services/product-service-resolver.js';
import { ProductServiceError } from '../services/product-service.js';
import {
  canonicalPriceMinor, cartIdentity, normalizeCartVariantId, resolveCartProduct,
  selectProductCartQuantity,
} from '../selectors/cart-selectors.js';
import checkoutConfig from '../config/checkout.js';
import { isRecord } from '../forms/validation.js';
import createPaymentCommands from './internal/payment-commands.js';
import createCheckoutDetailsCommands from './internal/checkout-details-commands.js';
import createCheckoutPreferencesCommands from './internal/checkout-preferences-commands.js';

const productServiceResolver = createProductServiceResolver(readProductSource);
const currencyPreference = createCurrencyPreferenceService();
const commercePersistence = createCommercePersistenceService();

const emptyValues = Object.freeze([]);
const filterKeys = [
  'searchQuery', 'selectedCategories', 'selectedBrands', 'selectedAvailability',
  'minPrice', 'maxPrice',
];
const subscribers = new Set();
let initialization = null;
let publishing = false;
let commerceHydrated = false;
let cartClearedBeforeHydration = false;
let wishlistClearedBeforeHydration = false;
let refreshRequest = null;
let persistenceBlocked = false;
let unsavedCommerce = false;
let state = Object.freeze({
  products: emptyValues,
  status: 'idle',
  error: null,
  searchQuery: '',
  selectedCategories: emptyValues,
  selectedBrands: emptyValues,
  selectedAvailability: emptyValues,
  minPrice: null,
  maxPrice: null,
  sort: 'price-asc',
  comparisonIds: emptyValues,
  comparisonLimit: 3,
  cart: emptyValues,
  wishlistIds: emptyValues,
  savedForLater: emptyValues,
  catalogueRefresh: Object.freeze({ status: 'idle', error: null }),
  commercePersistence: Object.freeze({ readStatus: 'idle', writeStatus: 'idle' }),
  selectedCurrency: currencyConfig.fallbackCurrency,
  currencySource: 'fallback',
  payment: Object.freeze({
    upiQr: null,
    status: 'idle',
    method: null,
    submissionId: null,
    orderId: null,
    order: null,
    errorCode: null,
  }),
  checkoutDraft: Object.freeze({ readStatus: 'idle', writeStatus: 'idle', expiresAt: null }),
  checkoutDetails: Object.freeze({
    contact: /** @type {import('../models/forms').FormValues} */ (Object.freeze({})),
    deliveryAddress: /** @type {import('../models/forms').FormValues} */ (Object.freeze({})),
    billingAddress: /** @type {import('../models/forms').FormValues} */ (Object.freeze({})),
    billingSameAsDelivery: true,
  }),
  checkout: Object.freeze({
    shippingMethodId: checkoutConfig.defaultShippingMethodId,
    appliedCoupon: null,
    coupon: Object.freeze({
      code: null, status: 'none', fingerprint: null, message: '',
    }),
    persistence: Object.freeze({ readStatus: 'idle', writeStatus: 'idle' }),
  }),
});

function notifySubscribers(snapshot) {
  [...subscribers].forEach((subscriber) => {
    if (state === snapshot && subscribers.has(subscriber)) subscriber(snapshot);
  });
}

function persistCommerce(snapshot) {
  const selection = productServiceResolver.getSourceSelection();
  const result = selection && !persistenceBlocked ? commercePersistence.write(selection.source, {
    version: 3,
    source: selection.source,
    cart: snapshot.cart,
    wishlistIds: snapshot.wishlistIds,
    savedForLater: snapshot.savedForLater,
  }) : { status: 'invalid-data' };
  unsavedCommerce = result.status !== 'success';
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
  if (!Number.isSafeInteger(quantity)) throw new RangeError('Aggregate cart quantity is unsafe.');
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
  let baselineChanged = false;
  const cartEntries = [];
  if (saved && !cartClearedBeforeHydration) {
    saved.cart.forEach((entry) => {
      const baseProduct = catalogue.get(entry.productId);
      let { variantId } = entry;
      let effectiveProduct = baseProduct;
      if (baseProduct) {
        try {
          variantId = normalizeCartVariantId(baseProduct, variantId);
          effectiveProduct = resolveCartProduct(baseProduct, variantId);
        } catch { effectiveProduct = null; }
      }
      const price = canonicalPriceMinor(effectiveProduct?.price);
      const referenceUnitPriceMinor = entry.referenceUnitPriceMinor ?? price;
      const normalized = Object.freeze({
        productId: entry.productId,
        ...(variantId === undefined ? {} : { variantId }),
        quantity: entry.quantity,
        referenceUnitPriceMinor,
      });
      if (variantId !== entry.variantId
        || (entry.referenceUnitPriceMinor === null && price !== null)) {
        baselineChanged = true;
      }
      const identity = cartIdentity(entry.productId, variantId);
      const previousIndex = cartEntries.findIndex((value) => (
        cartIdentity(value.productId, value.variantId) === identity
      ));
      if (previousIndex < 0) cartEntries.push(normalized);
      else {
        const previous = cartEntries[previousIndex];
        const quantity = previous.quantity + normalized.quantity;
        if (Number.isSafeInteger(quantity)) {
          cartEntries[previousIndex] = Object.freeze({
            ...previous,
            quantity,
            referenceUnitPriceMinor: previous.referenceUnitPriceMinor
              ?? normalized.referenceUnitPriceMinor,
          });
          baselineChanged = true;
        } else cartEntries.push(normalized);
      }
    });
  }
  const cart = Object.freeze(cartEntries);
  const wishlistIds = !saved || wishlistClearedBeforeHydration ? emptyValues
    : Object.freeze(saved.wishlistIds.filter((id) => catalogue.has(id)));
  const savedForLater = (saved?.savedForLater ?? []).flatMap((entry) => {
    const product = catalogue.get(entry.productId);
    let { variantId } = entry;
    if (product) {
      try {
        variantId = normalizeCartVariantId(product, variantId);
      } catch { /* Preserve unavailable configurations. */ }
    }
    const normalized = Object.freeze({
      productId: entry.productId,
      ...(variantId === undefined ? {} : { variantId }),
    });
    if (variantId !== entry.variantId) baselineChanged = true;
    const identity = cartIdentity(normalized.productId, normalized.variantId);
    if (cart.some((line) => cartIdentity(line.productId, line.variantId) === identity)) {
      baselineChanged = true;
      return [];
    }
    return [normalized];
  });
  const persist = saved && ((cartClearedBeforeHydration && saved.cart.length > 0)
    || (wishlistClearedBeforeHydration && saved.wishlistIds.length > 0));
  cartClearedBeforeHydration = false;
  wishlistClearedBeforeHydration = false;
  commerceHydrated = true;
  persistenceBlocked = !['success', 'empty'].includes(result.status);
  return publish({
    products,
    status: 'ready',
    error: null,
    cart,
    wishlistIds,
    savedForLater: Object.freeze(savedForLater),
    catalogueRefresh: Object.freeze({ status: 'ready', error: null }),
    commercePersistence: Object.freeze({ readStatus: result.status, writeStatus: 'idle' }),
  }, Boolean(persist || result.migrated || baselineChanged));
}

export function resumeCommerce() {
  if (state.status !== 'ready' || unsavedCommerce || persistenceBlocked) return state;
  return hydrateCommerce(state.products);
}

export function retryCommercePersistence(replaceUnreadable = false) {
  if (!commerceHydrated) throw new Error('Initialize the catalogue first.');
  if (persistenceBlocked && replaceUnreadable !== true) {
    throw new Error('Confirm replacement of unreadable saved data first.');
  }
  persistenceBlocked = false;
  const diagnostics = persistCommerce(state);
  return publish({ commercePersistence: diagnostics });
}

function normalizeOptions(values, previous) {
  if (!Array.isArray(values)
    || Object.prototype.hasOwnProperty.call(values, 'map')) {
    throw new TypeError('Filter selections must be arrays without overridden map methods.');
  }
  const options = [...values];
  if (options.some((value) => typeof value !== 'string' || !value.trim())) {
    throw new TypeError('Filter selections must be arrays of nonblank strings.');
  }
  const normalized = [...new Set(options.map((value) => value.trim()))];
  if (normalized.length === previous.length
    && normalized.every((value, index) => value === previous[index])) return previous;
  return Object.freeze(normalized);
}

export function getState() {
  return state;
}

export const {
  submitPayment, checkPaymentSubmission, loadCompletedOrder, loadUpiQr, resetPayment,
} = createPaymentCommands({
  getState,
  publishPayment: (payment) => publish({ payment }),
  resolveSourceSelection: () => productServiceResolver.resolveSourceSelection(),
});

export const {
  initializeCheckoutDraft, retryCheckoutDraft, associateOrderDraft,
  getConfirmedDeliveryDetails, getConfirmedContactDetails, getLegacyContactName,
  initializeContactDetails, releaseContactDetails, getContactSchema,
  setContactDetails, resetContactDetails, initializeDeliveryAddressDetails,
  releaseDeliveryAddressDetails, getDeliveryAddressSchema, setDeliveryAddressDetails,
  resetDeliveryAddressDetails, setBillingSameAsDelivery, clearCheckoutDetails,
} = createCheckoutDetailsCommands({
  getState,
  publishDetails: ({
    checkoutDetails = state.checkoutDetails, checkoutDraft = state.checkoutDraft,
  }) => publish({ checkoutDetails, checkoutDraft }),
  resolveSourceSelection: () => productServiceResolver.resolveSourceSelection(),
});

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

export function refreshProducts() {
  if (state.status !== 'ready') return initialize();
  if (refreshRequest) return refreshRequest;
  refreshRequest = Promise.resolve()
    .then(() => productServiceResolver.getService().refreshProducts())
    .then((products) => {
      const catalogue = new Map(products.map((product) => [product.id, product]));
      let changed = false;
      const cart = state.cart.map((entry) => {
        const product = catalogue.get(entry.productId);
        let price = null;
        if (product) {
          try {
            price = canonicalPriceMinor(resolveCartProduct(product, entry.variantId).price);
          } catch { /* Keep unresolved lines for review. */ }
        }
        if (entry.referenceUnitPriceMinor !== null || price === null) return entry;
        changed = true;
        return Object.freeze({ ...entry, referenceUnitPriceMinor: price });
      });
      refreshRequest = null;
      return publish({
        products,
        ...(changed ? { cart: Object.freeze(cart) } : {}),
        catalogueRefresh: Object.freeze({ status: 'ready', error: null }),
      }, changed);
    }, () => {
      refreshRequest = null;
      publish({
        catalogueRefresh: Object.freeze({
          status: 'error', error: 'The catalogue could not be verified. Please retry.',
        }),
      });
      throw new Error('The catalogue could not be verified.');
    });
  publish({ catalogueRefresh: Object.freeze({ status: 'loading', error: null }) });
  return refreshRequest;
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
  filters.selectedAvailability = normalizeOptions(
    filters.selectedAvailability,
    state.selectedAvailability,
  );
  if (filters.selectedAvailability.some((value) => !['in-stock', 'out-of-stock'].includes(value))) {
    throw new TypeError('Availability selections must be in-stock or out-of-stock.');
  }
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
    selectedAvailability: emptyValues,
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

/** @param {string} productId @param {number} quantity @param {string} [variantId] */
export function addToCart(productId, quantity, variantId) {
  const base = requireCommerceProduct(productId);
  const normalized = normalizeCartVariantId(base, variantId);
  const product = resolveCartProduct(base, normalized);
  const identity = cartIdentity(productId, normalized);
  requireCartQuantity(quantity);
  const previous = state.cart.find((entry) => (
    cartIdentity(entry.productId, entry.variantId) === identity
  ));
  const total = (previous?.quantity ?? 0) + quantity;
  if (!Number.isSafeInteger(total)) throw new RangeError('Aggregate cart quantity is unsafe.');
  requireCartStock(product, selectProductCartQuantity(state.cart, productId) + quantity);
  const entry = Object.freeze({
    productId,
    ...(normalized === undefined ? {} : { variantId: normalized }),
    quantity: total,
    referenceUnitPriceMinor: previous?.referenceUnitPriceMinor
      ?? canonicalPriceMinor(product.price),
  });
  const cart = previous
    ? state.cart.map((value) => (value === previous ? entry : value))
    : [...state.cart, entry];
  return publish({
    cart: Object.freeze(cart),
    savedForLater: Object.freeze(state.savedForLater.filter((value) => (
      cartIdentity(value.productId, value.variantId) !== identity
    ))),
  }, true);
}

/** @param {string} productId @param {number} quantity @param {string} [variantId] */
export function setCartQuantity(productId, quantity, variantId) {
  if (typeof productId !== 'string' || !productId.trim() || productId !== productId.trim()) {
    throw new TypeError('Invalid product ID.');
  }
  if (state.status !== 'ready') throw new Error('Initialize the catalogue first.');
  const product = state.products.find((entry) => entry.id === productId);
  requireCartQuantity(quantity);
  const identity = cartIdentity(productId, variantId);
  const previous = state.cart.find((entry) => (
    cartIdentity(entry.productId, entry.variantId) === identity
  ));
  if (!previous) throw new RangeError('Product is not in the cart.');
  if (quantity >= previous.quantity) {
    if (!product) throw new RangeError('Product is unavailable.');
    requireCartStock(
      resolveCartProduct(product, variantId),
      selectProductCartQuantity(state.cart, productId) - previous.quantity + quantity,
    );
  }
  if (previous.quantity === quantity) return state;
  const entry = Object.freeze({ ...previous, quantity });
  return publish({
    cart: Object.freeze(state.cart.map((value) => (value === previous ? entry : value))),
  }, true);
}

/** @param {string} productId @param {string} [variantId] */
export function removeFromCart(productId, variantId) {
  if (typeof productId !== 'string' || !productId.trim() || productId !== productId.trim()) {
    throw new TypeError('Invalid product ID.');
  }
  if (state.status !== 'ready') throw new Error('Initialize the catalogue first.');
  const identity = cartIdentity(productId, variantId);
  if (!state.cart.some((entry) => cartIdentity(entry.productId, entry.variantId) === identity)) {
    requireCommerceProduct(productId);
    return state;
  }
  return publish({
    cart: Object.freeze(state.cart.filter((entry) => (
      cartIdentity(entry.productId, entry.variantId) !== identity
    ))),
  }, true);
}

export function clearPurchasedCartOnce(orderId, lines) {
  if (typeof orderId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(orderId)
    || !Array.isArray(lines) || !lines.length
    || lines.some((line) => typeof line?.productId !== 'string'
      || (line.variantId !== undefined && (typeof line.variantId !== 'string'
        || !/^[A-Za-z0-9_-]{1,80}$/.test(line.variantId)))
      || !Number.isSafeInteger(line.quantity) || line.quantity < 1)) return false;
  const selection = productServiceResolver.resolveSourceSelection();
  if (!selection.explicit) return false;
  const markerKey = `product-discovery.completed-cart.v1.${selection.source}`;
  let storage;
  let marker;
  try {
    storage = window.sessionStorage;
    const raw = storage.getItem(markerKey);
    marker = raw === null ? { version: 1, source: selection.source, orders: {} } : JSON.parse(raw);
    if (!isRecord(marker) || Object.keys(marker).length !== 3 || marker.version !== 1
      || marker.source !== selection.source || !isRecord(marker.orders)) return false;
  } catch { return false; }

  const saved = commerceHydrated ? null : commercePersistence.read(selection.source);
  if (saved && !['success', 'empty'].includes(saved.status)) return false;
  const sourceCart = commerceHydrated ? state.cart : (saved?.data?.cart ?? []);
  const sameCart = (first, second) => JSON.stringify(first) === JSON.stringify(second);
  let order = marker.orders[orderId];
  if (order) {
    if (!isRecord(order) || Object.keys(order).length !== 3
      || typeof order.completed !== 'boolean'
      || !Array.isArray(order.before) || !Array.isArray(order.after)) return false;
    if (order.completed) return true;
    if (sameCart(sourceCart, order.after)) {
      order.completed = true;
      try { storage.setItem(markerKey, JSON.stringify(marker)); } catch { return false; }
      return true;
    }
    if (!sameCart(sourceCart, order.before)) return false;
  } else {
    const quantities = new Map(lines.map(({ productId, variantId, quantity }) => [
      cartIdentity(productId, variantId), quantity,
    ]));
    if (quantities.size !== lines.length) return false;
    const nextCart = sourceCart.flatMap((entry) => {
      const remaining = entry.quantity
        - (quantities.get(cartIdentity(entry.productId, entry.variantId)) ?? 0);
      return remaining > 0 ? [Object.freeze({ ...entry, quantity: remaining })] : [];
    });
    order = { before: [...sourceCart], after: nextCart, completed: false };
    marker.orders[orderId] = order;
    try { storage.setItem(markerKey, JSON.stringify(marker)); } catch { return false; }
  }

  if (!sameCart(sourceCart, order.after)) {
    const wishlistIds = commerceHydrated ? state.wishlistIds : saved?.data?.wishlistIds ?? [];
    const savedForLater = commerceHydrated ? state.savedForLater : saved?.data?.savedForLater ?? [];
    const payload = {
      version: 3,
      source: selection.source,
      cart: order.after,
      wishlistIds,
      savedForLater,
    };
    const result = commercePersistence.write(selection.source, payload);
    if (result.status !== 'success') return false;
    if (commerceHydrated) {
      unsavedCommerce = false;
      publish({
        cart: Object.freeze(order.after),
        commercePersistence: Object.freeze({
          readStatus: state.commercePersistence.readStatus,
          writeStatus: 'success',
        }),
      });
    }
  }
  order.completed = true;
  try {
    storage.setItem(markerKey, JSON.stringify(marker));
  } catch { return false; }
  return true;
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

export function moveCartItemToSaved(productId, variantId) {
  const identity = cartIdentity(productId, variantId);
  const entry = state.cart.find((value) => (
    cartIdentity(value.productId, value.variantId) === identity
  ));
  if (state.status !== 'ready' || !entry) {
    throw new RangeError('Product is not in the cart.');
  }
  return publish({
    cart: Object.freeze(state.cart.filter((value) => value !== entry)),
    savedForLater: Object.freeze([...state.savedForLater, Object.freeze({
      productId, ...(entry.variantId === undefined ? {} : { variantId: entry.variantId }),
    })]),
  }, true);
}

export function restoreSavedItem(productId, variantId) {
  const identity = cartIdentity(productId, variantId);
  if (!state.savedForLater.some((entry) => (
    cartIdentity(entry.productId, entry.variantId) === identity
  ))) throw new RangeError('Product is not saved.');
  return addToCart(productId, 1, variantId);
}

export function removeSavedItem(productId, variantId) {
  const identity = cartIdentity(productId, variantId);
  return publish({
    savedForLater: Object.freeze(state.savedForLater.filter((entry) => (
      cartIdentity(entry.productId, entry.variantId) !== identity
    ))),
  }, true);
}

export function acknowledgeCartPriceChange(productId, expectedPriceMinor, variantId) {
  const product = resolveCartProduct(requireCommerceProduct(productId), variantId);
  const price = canonicalPriceMinor(product.price);
  if (price === null || price !== expectedPriceMinor) throw new RangeError('The price changed again. Please review it.');
  const entry = state.cart.find((line) => (
    cartIdentity(line.productId, line.variantId) === cartIdentity(productId, variantId)
  ));
  if (!entry) throw new RangeError('Product is not in the cart.');
  if (entry.referenceUnitPriceMinor === price) return state;
  return publish({
    cart: Object.freeze(state.cart.map((line) => (line === entry
      ? Object.freeze({ ...line, referenceUnitPriceMinor: price }) : line))),
  }, true);
}

const checkoutPreferencesCommands = createCheckoutPreferencesCommands({
  getState,
  publishCheckout: (checkout) => publish({ checkout }),
  getSourceSelection: () => productServiceResolver.getSourceSelection(),
});

export const {
  initializeCheckoutPreferences, setShippingMethod, removeCoupon,
  retryCheckoutPersistence, applyCoupon, revalidateCoupon,
} = checkoutPreferencesCommands;

subscribe(checkoutPreferencesCommands.reconcileCoupon);
