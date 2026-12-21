import currencyConfig from '../config/currency.js';
import createProductCurrencyLoader, { parseHomepageCurrency } from '../config/product-currency.js';
import * as appState from '../state/app-state.js';
import createCurrencyService from './currency-service.js';
import {
  cartPriceKey, resolveCartProduct, selectCartUnitPrice,
} from '../selectors/cart-selectors.js';
import { MAX_TIMER_DELAY_MS } from '../constants/runtime-constants.js';

/** @typedef {import('../models/currency').CurrencyCode} CurrencyCode */
/**
 * @typedef {import('../models/product-discovery').ProductPricingSnapshot} ProductPricingSnapshot
 */
/** @typedef {import('../models/product-discovery').ProductDiscoveryState} ProductDiscoveryState */

const emptyAmounts = Object.freeze({});
/** @type {WeakMap<Document,
 * import('../models/product-discovery').ProductPricingServiceContract>} */
const documentPricing = new WeakMap();

/** @param {Document | HTMLElement} [section] */
export function getDiscoveryPricing(section = document) {
  const doc = 'documentElement' in section ? section : section.ownerDocument;
  const win = doc.defaultView;
  if (!win) throw new Error('Discovery pricing requires a browser window.');
  let pricing = documentPricing.get(doc);
  if (!pricing) {
    pricing = createProductPricingService({
      store: appState,
      lifecycle: doc,
      loadCurrency: createProductCurrencyLoader({
        origin: () => doc.location.origin,
        fetchImpl: (...args) => win.fetch(...args),
        parse: (html) => parseHomepageCurrency(html, doc),
      }),
    });
    documentPricing.set(doc, pricing);
  }
  return pricing;
}

function reportSubscriberFailure() {
  try { console.error('Product Pricing subscriber failed.'); } catch {
    // Diagnostics must not interrupt notifications or cleanup.
  }
}

/**
 * @param {object} options
 * @param {{ getState: () => ProductDiscoveryState,
 * subscribe: (listener: (state: ProductDiscoveryState) => void) => () => void }} options.store
 * @param {import('../models/services').CurrencyServiceContract} [options.currencyService]
 * @param {() => Promise<Readonly<{
 * currency: CurrencyCode, expiresAt: number, reusable?: boolean}>>} [options.loadCurrency]
 * @param {Document} [options.lifecycle]
 * @param {() => number} [options.now]
 * @returns {import('../models/product-discovery').ProductPricingServiceContract}
 */
export default function createProductPricingService({
  store, currencyService = createCurrencyService(), loadCurrency = createProductCurrencyLoader(),
  lifecycle = typeof document === 'undefined' ? undefined : document, now = Date.now,
}) {
  /** @type {Set<(value: ProductPricingSnapshot) => void>} */
  const listeners = new Set();
  /** @type {Readonly<{currency: CurrencyCode, expiresAt: number, reusable?: boolean}> | null} */
  let configuration = null;
  /** @type {ProductDiscoveryState['products'] | null} */
  let products = null;
  /** @type {ProductDiscoveryState['status'] | null} */
  let catalogueStatus = null;
  let revision = 0;
  /** @type {(() => void) | null} */
  let unsubscribe = null;
  let deadline = 0;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  let connecting = false;
  let freshRateRequired = false;
  /** @type {ProductPricingSnapshot} */
  let snapshot = Object.freeze({
    status: 'idle',
    targetCurrency: null,
    revision,
    quote: null,
    error: null,
    amounts: emptyAmounts,
    comparisons: emptyAmounts,
    configurationAmounts: emptyAmounts,
    configurationComparisons: emptyAmounts,
  });

  /** @param {ProductPricingSnapshot} value */
  function publish(value) {
    const published = Object.freeze(value);
    snapshot = published;
    [...listeners].forEach((listener) => {
      if (snapshot !== published || !listeners.has(listener)) return false;
      listener(published);
      return true;
    });
  }

  /** @param {ProductDiscoveryState} state @param {boolean} [force]
   * @param {boolean} [refreshRates] */
  function update(state, force = false, refreshRates = false) {
    freshRateRequired ||= refreshRates;
    const sameInput = products === state.products && catalogueStatus === state.status;
    if (!force && sameInput && (snapshot.status === 'loading'
      || (snapshot.status === 'ready' && deadline > now()) || snapshot.status === 'error'
      || (snapshot.status === 'idle' && state.status !== 'ready'))) return;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    products = state.products;
    catalogueStatus = state.status;
    revision += 1;
    const requestRevision = revision;
    const requestFreshRate = freshRateRequired;
    deadline = 0;
    publish({
      status: state.status === 'ready' ? 'loading' : 'idle',
      targetCurrency: null,
      revision,
      quote: null,
      error: null,
      amounts: emptyAmounts,
      comparisons: emptyAmounts,
      configurationAmounts: emptyAmounts,
      configurationComparisons: emptyAmounts,
    });
    if (state.status !== 'ready' || requestRevision !== revision || !listeners.size) return;
    Promise.resolve().then(async () => {
      if (requestRevision !== revision || !listeners.size) return;
      const authority = !force && configuration && configuration.reusable !== false
        && configuration.expiresAt > now()
        ? configuration : Object.freeze({ ...await loadCurrency() });
      if (requestRevision !== revision || !listeners.size) return;
      if (!Number.isFinite(authority.expiresAt) || authority.expiresAt <= now()) {
        throw new Error('Homepage configuration has expired.');
      }
      configuration = authority;
      const quote = Object.freeze({
        ...await currencyService.getRate('USD', authority.currency, { refresh: requestFreshRate }),
      });
      if (requestRevision !== revision || !listeners.size || configuration !== authority) return;
      if (quote.base !== 'USD' || quote.target !== authority.currency) {
        throw new Error('The authoritative currency quote is unavailable.');
      }
      currencyService.convertAmount(0, quote);
      /** @type {Map<string, import('../models/currency').PriceComparison>} */
      const comparisons = new Map();
      /** @type {Map<string, import('../models/currency').PriceComparison>} */
      const configurationComparisons = new Map();
      /** @type {Map<string, import('../models/currency').Money>} */
      const amounts = new Map();
      /** @type {Map<string, import('../models/currency').Money>} */
      const configurationAmounts = new Map();
      /** @param {import('../models/product').Product} product
       * @param {string | undefined} variantId */
      function priceProduct(product, variantId) {
        const effective = variantId === undefined
          ? product : resolveCartProduct(product, variantId);
        if (!Number.isFinite(effective.price)) return;
        const key = cartPriceKey(product.id, variantId);
        const prices = variantId === undefined ? amounts : configurationAmounts;
        const sales = variantId === undefined ? comparisons : configurationComparisons;
        if (effective.sourceCurrency !== currencyConfig.canonicalCurrency) {
          throw new TypeError('Product prices must retain their canonical USD currency.');
        }
        const canonicalPrice = /** @type {number} */ (effective.price);
        const amount = currencyService.convertAmount(canonicalPrice, quote);
        const { originalPrice } = effective;
        if (effective.pdpContentProvenance?.kind !== 'demonstration'
          && typeof originalPrice === 'number' && Number.isFinite(originalPrice)
          && originalPrice > canonicalPrice) {
          try {
            const comparison = currencyService.compareAmounts(canonicalPrice, originalPrice, quote);
            if (comparison) {
              sales.set(key, Object.freeze({ ...comparison, current: amount }));
            }
          } catch {
            sales.delete(key);
          }
        }
        prices.set(key, amount);
      }
      state.products.forEach((product) => {
        priceProduct(product, undefined);
        const group = product.variantGroups?.[0];
        const tokens = product.variants?.legacy === false
          ? product.variants.skus.map((sku) => sku.id)
          : group?.options.filter((option) => option.id !== group.defaultVariantId)
            .map((option) => option.id) ?? [];
        tokens.forEach((token) => priceProduct(product, token));
      });
      deadline = Math.min(authority.expiresAt, quote.expiresAt);
      if (deadline <= now()) throw new Error('Pricing has expired.');
      freshRateRequired = false;
      timer = setTimeout(() => {
        configuration = null;
        update(store.getState(), true);
      }, Math.min(deadline - now(), MAX_TIMER_DELAY_MS));
      publish({
        status: 'ready',
        targetCurrency: authority.currency,
        revision: requestRevision,
        quote,
        error: null,
        amounts: Object.freeze(Object.fromEntries(amounts)),
        comparisons: Object.freeze(Object.fromEntries(comparisons)),
        configurationAmounts: Object.freeze(Object.fromEntries(configurationAmounts)),
        configurationComparisons: Object.freeze(Object.fromEntries(configurationComparisons)),
      });
    }).catch(() => {
      if (requestRevision !== revision || !listeners.size) return;
      publish({
        status: 'error',
        targetCurrency: configuration?.currency ?? null,
        revision: requestRevision,
        quote: null,
        error: Object.freeze({ code: 'INVALID_DATA', message: 'Prices are unavailable.', status: null }),
        amounts: emptyAmounts,
        comparisons: emptyAmounts,
        configurationAmounts: emptyAmounts,
        configurationComparisons: emptyAmounts,
      });
    });
  }

  /** @param {{refreshRates?: boolean}} [options] */
  function refresh({ refreshRates = false } = {}) {
    configuration = null;
    if (listeners.size) update(store.getState(), true, refreshRates);
  }

  function onResume() {
    if (lifecycle?.visibilityState === 'visible') refresh();
  }

  /** @param {PageTransitionEvent} event */
  function onPageShow(event) {
    if (event.persisted) refresh();
  }

  function getSnapshot() {
    if (snapshot.status === 'ready' && deadline <= now()) refresh();
    return snapshot;
  }

  /** @param {(value: ProductPricingSnapshot) => void} listener */
  function subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('A subscriber must be a function.');
    getSnapshot();
    let notified = false;
    /** @param {ProductPricingSnapshot} value */
    const subscriber = (value) => {
      notified = true;
      try {
        Promise.resolve(listener(value)).catch(reportSubscriberFailure);
      } catch {
        reportSubscriberFailure();
      }
    };
    listeners.add(subscriber);
    if (!unsubscribe && !connecting) {
      lifecycle?.addEventListener('visibilitychange', onResume);
      lifecycle?.defaultView?.addEventListener('pageshow', onPageShow);
      connecting = true;
      const off = store.subscribe(update);
      connecting = false;
      if (listeners.size) unsubscribe = off;
      else off();
    }
    if (!notified) subscriber(snapshot);
    return () => {
      if (!listeners.delete(subscriber) || listeners.size) return;
      unsubscribe?.();
      unsubscribe = null;
      lifecycle?.removeEventListener('visibilitychange', onResume);
      lifecycle?.defaultView?.removeEventListener('pageshow', onPageShow);
      if (timer !== null) clearTimeout(timer);
      timer = null;
      products = null;
      freshRateRequired = false;
      configuration = null;
      revision += 1;
      snapshot = Object.freeze({
        status: 'idle',
        targetCurrency: null,
        revision,
        quote: null,
        error: null,
        amounts: emptyAmounts,
        comparisons: emptyAmounts,
        configurationAmounts: emptyAmounts,
        configurationComparisons: emptyAmounts,
      });
    };
  }

  /** @param {string} id @param {string} [locale] @param {string} [variantId]
   * @returns {string | null} */
  function formatPrice(id, locale, variantId) {
    const amount = selectCartUnitPrice(getSnapshot(), id, variantId);
    return amount ? currencyService.formatMoney(amount, locale) : null;
  }

  /** @param {number} amount @param {string} [locale] @returns {string | null} */
  function formatAmount(amount, locale) {
    const current = getSnapshot();
    if (current.status !== 'ready' || !Number.isFinite(amount) || amount < 0) return null;
    try {
      const converted = currencyService.convertAmount(amount, current.quote);
      return currencyService.formatMoney(converted, locale);
    } catch {
      return null;
    }
  }

  /** @param {number} amount @param {number | undefined} originalPrice
    * @param {string} [locale]
    * @returns {import('../models/product-discovery').FormattedPriceComparison | null} */
  function formatComparisonAmounts(amount, originalPrice, locale) {
    const current = getSnapshot();
    if (current.status !== 'ready'
      || !Number.isFinite(amount) || amount < 0
      || !Number.isFinite(originalPrice)
      || typeof originalPrice !== 'number'
      || originalPrice < amount) {
      return null;
    }
    try {
      const comparison = currencyService.compareAmounts(amount, originalPrice, current.quote);
      if (!comparison) return null;
      return Object.freeze({
        current: currencyService.formatMoney(comparison.current, locale),
        original: currencyService.formatMoney(comparison.original, locale),
        savings: currencyService.formatMoney(comparison.savings, locale),
        percentage: comparison.percentage > 0
          ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 })
            .format(comparison.percentage)
          : '',
      });
    } catch {
      return null;
    }
  }

  /** @param {string} id @param {string} [locale] @param {string} [variantId]
   * @returns {import('../models/product-discovery').FormattedPriceComparison | null} */
  function formatComparison(id, locale, variantId) {
    const current = getSnapshot();
    const values = variantId === undefined ? current.comparisons : current.configurationComparisons;
    const key = cartPriceKey(id, variantId);
    if (current.status !== 'ready'
      || !values || !Object.hasOwn(values, key)) return null;
    const comparison = values[key];
    return Object.freeze({
      current: currencyService.formatMoney(comparison.current, locale),
      original: currencyService.formatMoney(comparison.original, locale),
      savings: currencyService.formatMoney(comparison.savings, locale),
      percentage: comparison.percentage > 0
        ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(comparison.percentage)
        : '',
    });
  }

  /** @param {number} amount @param {string} [locale] @returns {string | null} */
  function formatUsd(amount, locale) {
    try {
      const time = now();
      const quote = Object.freeze({
        base: /** @type {const} */ ('USD'),
        target: /** @type {const} */ ('USD'),
        rate: 1,
        provider: 'identity',
        asOf: new Date(time).toISOString().slice(0, 10),
        fetchedAt: time,
        expiresAt: time + currencyConfig.rateCacheDurationMs,
      });
      return currencyService.formatMoney(currencyService.convertAmount(amount, quote), locale);
    } catch {
      return null;
    }
  }

  return {
    subscribe,
    setAuthoredCurrency: () => {},
    getSnapshot,
    formatPrice,
    formatComparison,
    formatAmount,
    formatComparisonAmounts,
    formatUsd,
    refresh,
  };
}
