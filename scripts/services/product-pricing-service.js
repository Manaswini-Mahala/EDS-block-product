import currencyConfig from '../config/currency.js';
import createProductCurrencyLoader from '../config/product-currency.js';
import createCurrencyService from './currency-service.js';
import { cartPriceKey, resolveCartProduct } from '../selectors/cart-selectors.js';
import { MAX_TIMER_DELAY_MS } from '../constants/runtime-constants.js';

/** @typedef {import('../models/currency').CurrencyCode} CurrencyCode */
/**
 * @typedef {import('../models/product-discovery').ProductPricingSnapshot} ProductPricingSnapshot
 */
/** @typedef {import('../models/product-discovery').ProductDiscoveryState} ProductDiscoveryState */

const emptyAmounts = Object.freeze({});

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
  });

  /** @param {ProductPricingSnapshot} value */
  function publish(value) {
    const published = Object.freeze(value);
    snapshot = published;
    [...listeners].forEach((listener) => {
      if (snapshot !== published || !listeners.has(listener)) return false;
      try {
        listener(published);
        return true;
      } catch {
        return false;
      }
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
      const amounts = Object.fromEntries(state.products.flatMap((product) => {
        const group = product.variantGroups?.[0];
        return [
          product,
          ...(group?.options.filter((option) => (
            option.id !== group.defaultVariantId
          )).map((option) => ({
            ...resolveCartProduct(product, option.id),
            id: cartPriceKey(product.id, option.id),
          })) ?? []),
        ];
      }).filter(
        (product) => Number.isFinite(product.price),
      ).map((product) => {
        if (product.sourceCurrency !== currencyConfig.canonicalCurrency) {
          throw new TypeError('Product prices must retain their canonical USD currency.');
        }
        const canonicalPrice = /** @type {number} */ (product.price);
        const amount = currencyService.convertAmount(canonicalPrice, quote);
        const { originalPrice } = product;
        if (product.pdpContentProvenance?.kind !== 'demonstration'
          && typeof originalPrice === 'number' && Number.isFinite(originalPrice)
          && originalPrice > canonicalPrice) {
          try {
            const comparison = currencyService.compareAmounts(canonicalPrice, originalPrice, quote);
            if (comparison) {
              comparisons.set(product.id, Object.freeze({ ...comparison, current: amount }));
            }
          } catch {
            comparisons.delete(product.id);
          }
        }
        return [product.id, amount];
      }));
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
        amounts: Object.freeze(amounts),
        comparisons: Object.freeze(Object.fromEntries(comparisons)),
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
    const initial = getSnapshot();
    listeners.add(listener);
    if (!unsubscribe && !connecting) {
      lifecycle?.addEventListener('visibilitychange', onResume);
      lifecycle?.defaultView?.addEventListener('pageshow', onPageShow);
      connecting = true;
      const off = store.subscribe(update);
      connecting = false;
      if (listeners.size) unsubscribe = off;
      else off();
    }
    if (snapshot === initial) listener(snapshot);
    return () => {
      if (!listeners.delete(listener) || listeners.size) return;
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
      });
    };
  }

  /** @param {string} id @param {string} [locale] @returns {string | null} */
  function formatPrice(id, locale) {
    const current = getSnapshot();
    if (current.status !== 'ready'
      || !Object.prototype.hasOwnProperty.call(current.amounts, id)) return null;
    return currencyService.formatMoney(current.amounts[id], locale);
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

  /** @param {string} id @param {string} [locale]
   * @returns {import('../models/product-discovery').FormattedPriceComparison | null} */
  function formatComparison(id, locale) {
    const current = getSnapshot();
    if (current.status !== 'ready'
      || !Object.prototype.hasOwnProperty.call(current.comparisons, id)) return null;
    const comparison = current.comparisons[id];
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
