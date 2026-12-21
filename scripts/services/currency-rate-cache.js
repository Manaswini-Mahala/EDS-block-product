import currencyConfig, { supportedCurrencies } from '../config/currency.js';
import createFrankfurterRateProvider from './frankfurter-rate-provider.js';
import { ProductServiceError } from './product-service.js';

const targets = supportedCurrencies.map(({ code }) => code)
  .filter((code) => code !== currencyConfig.canonicalCurrency);

/** @param {string} reason @returns {never} */
function invalid(reason) {
  throw new ProductServiceError('INVALID_DATA', `Invalid currency rate cache: ${reason}.`);
}

/** @param {number} value @returns {boolean} */
function isTimestamp(value) {
  return Number.isSafeInteger(value) && value >= 0 && Number.isFinite(new Date(value).getTime());
}

/**
 * @param {readonly import('../models/currency').ExchangeRate[]} rates
 * @param {number} checkedAt
 * @returns {number}
 */
function validateRates(rates, checkedAt) {
  if (!Array.isArray(rates) || rates.length !== targets.length) invalid('batch coverage');
  const seen = new Set();
  let expiration = Infinity;
  rates.forEach((entry) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) invalid('rate record');
    if (entry.base !== currencyConfig.canonicalCurrency || entry.provider !== 'frankfurter') {
      invalid('base or provider');
    }
    if (!targets.some((target) => target === entry.target) || seen.has(entry.target)) {
      invalid('unsupported or duplicate target');
    }
    seen.add(entry.target);
    if (typeof entry.rate !== 'number' || !Number.isFinite(entry.rate) || entry.rate <= 0) {
      invalid('rate');
    }
    if (!isTimestamp(entry.fetchedAt) || !isTimestamp(entry.expiresAt)
      || entry.expiresAt !== entry.fetchedAt + currencyConfig.rateCacheDurationMs
      || entry.fetchedAt > checkedAt || entry.expiresAt <= checkedAt) {
      invalid('timestamps or expiration');
    }
    if (typeof entry.asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.asOf)) {
      invalid('observation date');
    }
    const observation = new Date(`${entry.asOf}T00:00:00.000Z`);
    if (!Number.isFinite(observation.getTime())
      || observation.toISOString().slice(0, 10) !== entry.asOf
      || observation.getTime() > entry.fetchedAt) {
      invalid('observation date');
    }
    expiration = Math.min(expiration, entry.expiresAt);
  });
  if (seen.size !== targets.length) invalid('missing target');
  return expiration;
}

/**
 * @param {{ provider?: {
 * loadRates: (options?: {refresh?: boolean}) =>
 * Promise<readonly import('../models/currency').ExchangeRate[]>
 * }, now?: () => number }} [options]
 * @returns {{ loadRates: (options?: {refresh?: boolean}) =>
 * Promise<readonly import('../models/currency').ExchangeRate[]> }}
 */
export default function createCurrencyRateCache({ provider, now = Date.now } = {}) {
  const source = provider ?? createFrankfurterRateProvider({ now });
  /** @type {{ rates: readonly import('../models/currency').ExchangeRate[],
   * expiresAt: number } | null} */
  let cached = null;
  /** @type {Promise<readonly import('../models/currency').ExchangeRate[]> | null} */
  let inFlight = null;
  let refreshing = false;
  /** @type {number | null} */
  let lastObservedAt = null;

  function readClock() {
    const time = now();
    if (!isTimestamp(time)) invalid('clock timestamp');
    if (lastObservedAt !== null && time < lastObservedAt) cached = null;
    lastObservedAt = time;
    return time;
  }

  /** @returns {Promise<readonly import('../models/currency').ExchangeRate[]>} */
  function loadRates({ refresh = false } = {}) {
    if (refresh) cached = null;
    if (inFlight) {
      if (refresh && !refreshing) {
        return inFlight.then(
          () => loadRates({ refresh: true }),
          () => loadRates({ refresh: true }),
        );
      }
      return inFlight;
    }
    let checkedAt;
    try {
      checkedAt = readClock();
    } catch (error) {
      cached = null;
      return Promise.reject(error);
    }
    if (cached) {
      try {
        if (checkedAt >= cached.expiresAt) invalid('expired batch');
        validateRates(cached.rates, checkedAt);
        return Promise.resolve(cached.rates);
      } catch {
        cached = null;
      }
    }
    refreshing = refresh;
    inFlight = Promise.resolve().then(() => source.loadRates({ refresh })).then((rates) => {
      const expiresAt = validateRates(rates, readClock());
      const snapshot = Object.freeze(rates.map((entry) => Object.freeze({
        base: entry.base,
        target: entry.target,
        rate: entry.rate,
        asOf: entry.asOf,
        provider: entry.provider,
        fetchedAt: entry.fetchedAt,
        expiresAt: entry.expiresAt,
      })));
      cached = Object.freeze({ rates: snapshot, expiresAt });
      return snapshot;
    }).then((rates) => {
      inFlight = null;
      refreshing = false;
      return rates;
    }, (error) => {
      cached = null;
      inFlight = null;
      refreshing = false;
      throw error;
    });
    return inFlight;
  }

  return { loadRates };
}

export const currencyRateCache = createCurrencyRateCache();
