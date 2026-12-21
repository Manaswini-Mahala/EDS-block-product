import currencyConfig, { supportedCurrencies } from '../config/currency.js';
import { readCustomMetadata } from '../utils/custom-metadata.js';
import { ProductServiceError } from './product-service.js';

/** @typedef {import('../models/currency').CurrencyCode} CurrencyCode */
/** @typedef {Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>} PreferenceStorage */

const storageKey = 'product-discovery.currency';

/**
 * @param {unknown} value
 * @returns {value is CurrencyCode}
 */
function isSupported(value) {
  return supportedCurrencies.some(({ code }) => code === value);
}

/**
 * @param {object} [options]
 * @param {() => import('../utils/custom-metadata').CustomMetadata} [options.readDefault]
 * @param {() => PreferenceStorage | null | undefined} [options.getStorage]
 */
export default function createCurrencyPreferenceService({
  readDefault = () => readCustomMetadata('default-currency'),
  getStorage = () => window.localStorage,
} = {}) {
  /** @type {CurrencyCode | undefined} */
  let selectedCurrency;
  /** @type {CurrencyCode | undefined} */
  let defaultCurrency;
  /** @type {import('../models/product-discovery').CurrencyPreferenceSource} */
  let selectedSource = 'fallback';
  /** @type {import('../models/product-discovery').CurrencyPreferenceSource} */
  let defaultSource = 'fallback';

  /** @returns {CurrencyCode} */
  function configuredDefault() {
    if (defaultCurrency !== undefined) return defaultCurrency;
    defaultCurrency = currencyConfig.fallbackCurrency;
    try {
      const metadata = readDefault();
      if (metadata.count === 1 && isSupported(metadata.value)) {
        defaultCurrency = metadata.value;
        defaultSource = 'default';
      }
    } catch {
      return defaultCurrency;
    }
    return defaultCurrency;
  }

  /** @returns {CurrencyCode} */
  function getCurrency() {
    if (selectedCurrency !== undefined) return selectedCurrency;
    try {
      const saved = getStorage()?.getItem(storageKey);
      if (isSupported(saved)) {
        selectedCurrency = saved;
        selectedSource = 'visitor';
      }
    } catch {
      selectedCurrency = undefined;
    }
    if (selectedCurrency === undefined) {
      selectedCurrency = configuredDefault();
      selectedSource = defaultSource;
    }
    return selectedCurrency;
  }

  /**
   * @param {CurrencyCode} code
   * @returns {CurrencyCode}
   */
  function setCurrency(code) {
    if (!isSupported(code)) {
      throw new ProductServiceError('INVALID_DATA', 'Unsupported display currency.');
    }
    selectedCurrency = code;
    selectedSource = 'visitor';
    try {
      getStorage()?.setItem(storageKey, code);
    } catch {
      return selectedCurrency;
    }
    return selectedCurrency;
  }

  /** @returns {CurrencyCode} */
  function clearPreference() {
    selectedCurrency = configuredDefault();
    selectedSource = defaultSource;
    try {
      getStorage()?.removeItem(storageKey);
    } catch {
      return selectedCurrency;
    }
    return selectedCurrency;
  }

  function getSource() {
    getCurrency();
    return selectedSource;
  }

  return {
    getCurrency, setCurrency, clearPreference, getSource,
  };
}
