import currencyConfig, { supportedCurrencies } from '../config/currency.js';
import createCurrencyService from './currency-service.js';

/** @typedef {import('../models/currency').CurrencyCode} CurrencyCode */
/** @typedef {import('../models/currency').ProductPricingSnapshot} ProductPricingSnapshot */
/** @typedef {import('../models/product-discovery').ProductDiscoveryState} ProductDiscoveryState */

const emptyAmounts = Object.freeze({});

/**
 * @param {object} options
 * @param {{ getState: () => ProductDiscoveryState,
 * subscribe: (listener: (state: ProductDiscoveryState) => void) => () => void }} options.store
 * @param {import('../models/services').CurrencyServiceContract} [options.currencyService]
 * @param {() => number} [options.now]
 * @returns {import('../models/services').ProductPricingServiceContract}
 */
export default function createProductPricingService({
  store, currencyService = createCurrencyService(), now = Date.now,
}) {
  /** @type {Set<(value: ProductPricingSnapshot) => void>} */
  const listeners = new Set();
  /** @type {CurrencyCode | null} */
  let authoredCurrency = null;
  /** @type {ProductDiscoveryState['products'] | null} */
  let products = null;
  let revision = 0;
  /** @type {(() => void) | null} */
  let unsubscribe = null;
  /** @type {import('../models/currency').ExchangeRate | null} */
  let usdQuote = null;
  /** @type {ProductPricingSnapshot} */
  let snapshot = Object.freeze({
    status: 'idle',
    targetCurrency: currencyConfig.fallbackCurrency,
    revision,
    quote: null,
    error: null,
    amounts: emptyAmounts,
  });

  /** @param {ProductPricingSnapshot} value */
  function publish(value) {
    snapshot = Object.freeze(value);
    [...listeners].forEach((listener) => {
      if (!listeners.has(listener)) return false;
      try {
        listener(snapshot);
        return true;
      } catch {
        return false;
      }
    });
  }

  /** @param {ProductDiscoveryState} state */
  function update(state) {
    const targetCurrency = state.currencySource === 'fallback' && authoredCurrency
      ? authoredCurrency : state.selectedCurrency;
    const sameInput = products === state.products && snapshot.targetCurrency === targetCurrency;
    if (state.status !== 'ready') {
      if (snapshot.status === 'idle' && sameInput) return;
      products = state.products;
      revision += 1;
      publish({
        status: 'idle',
        targetCurrency,
        revision,
        quote: null,
        error: null,
        amounts: emptyAmounts,
      });
      return;
    }
    if (sameInput && (snapshot.status === 'loading'
      || (snapshot.status === 'ready' && snapshot.quote.expiresAt > now()))) return;
    products = state.products;
    revision += 1;
    const requestRevision = revision;
    usdQuote = null;
    publish({
      status: 'loading',
      targetCurrency,
      revision,
      quote: null,
      error: null,
      amounts: emptyAmounts,
    });
    Promise.resolve().then(() => currencyService.getRate(
      currencyConfig.canonicalCurrency,
      targetCurrency,
    )).then(async (quote) => {
      if (requestRevision !== revision || !listeners.size) return;
      const identity = quote.target === currencyConfig.canonicalCurrency ? quote
        : await currencyService.getRate(
          currencyConfig.canonicalCurrency,
          currencyConfig.canonicalCurrency,
        );
      if (requestRevision !== revision || !listeners.size) return;
      const amounts = Object.fromEntries(state.products.filter(
        (product) => Number.isFinite(product.price),
      ).map((product) => {
        if (product.sourceCurrency !== currencyConfig.canonicalCurrency) {
          throw new TypeError('Product prices must retain their canonical USD currency.');
        }
        const amount = currencyService.convertAmount(/** @type {number} */ (product.price), quote);
        return [product.id, amount];
      }));
      usdQuote = identity;
      publish({
        status: 'ready',
        targetCurrency,
        revision: requestRevision,
        quote,
        error: null,
        amounts: Object.freeze(amounts),
      });
    }).catch(() => {
      if (requestRevision !== revision || !listeners.size) return;
      publish({
        status: 'error',
        targetCurrency,
        revision: requestRevision,
        quote: null,
        error: Object.freeze({ code: 'INVALID_DATA', message: 'Prices are unavailable.', status: null }),
        amounts: emptyAmounts,
      });
    });
  }

  /** @param {(value: ProductPricingSnapshot) => void} listener */
  function subscribe(listener) {
    listeners.add(listener);
    if (!unsubscribe) unsubscribe = store.subscribe(update);
    listener(snapshot);
    return () => {
      if (!listeners.delete(listener) || listeners.size) return;
      unsubscribe?.();
      unsubscribe = null;
      products = null;
      revision += 1;
    };
  }

  /** @param {string | null} currency */
  function setAuthoredCurrency(currency) {
    const next = supportedCurrencies.find(({ code }) => code === currency)?.code ?? null;
    if (next === authoredCurrency) return;
    authoredCurrency = next;
    if (listeners.size) update(store.getState());
  }

  /** @param {string} id @param {string} [locale] @returns {string | null} */
  function formatPrice(id, locale) {
    if (snapshot.status !== 'ready'
      || !Object.prototype.hasOwnProperty.call(snapshot.amounts, id)) return null;
    return currencyService.formatMoney(snapshot.amounts[id], locale);
  }

  /** @param {number} amount @param {string} [locale] @returns {string | null} */
  function formatUsd(amount, locale) {
    if (!usdQuote || usdQuote.expiresAt <= now()) return null;
    try {
      return currencyService.formatMoney(currencyService.convertAmount(amount, usdQuote), locale);
    } catch {
      return null;
    }
  }

  return {
    subscribe, setAuthoredCurrency, getSnapshot: () => snapshot, formatPrice, formatUsd,
  };
}
