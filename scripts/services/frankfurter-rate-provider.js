import currencyConfig, { supportedCurrencies } from '../config/currency.js';
import { ProductServiceError } from './product-service.js';

const requestTimeoutMs = 10000;

/** @param {string} reason @returns {never} */
function invalid(reason) {
  throw new ProductServiceError('INVALID_DATA', `Invalid Frankfurter rates: ${reason}.`);
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param {unknown} payload
 * @param {readonly import('../models/currency').CurrencyCode[]} targets
 * @param {number} fetchedAt
 * @returns {readonly import('../models/currency').ExchangeRate[]}
 */
function normalizeRates(payload, targets, fetchedAt) {
  const expiresAt = fetchedAt + currencyConfig.rateCacheDurationMs;
  if (!Number.isSafeInteger(fetchedAt) || fetchedAt < 0
    || !Number.isSafeInteger(expiresAt) || !Number.isFinite(new Date(expiresAt).getTime())) {
    invalid('clock timestamp');
  }
  if (!Array.isArray(payload)) invalid('expected an array');
  /** @type {Map<import('../models/currency').CurrencyCode,
   * import('../models/currency').ExchangeRate>} */
  const rates = new Map();
  payload.forEach((row) => {
    if (!isRecord(row)) invalid('expected a rate object');
    if (row.base !== currencyConfig.canonicalCurrency) invalid('base currency');
    const target = targets.find((code) => code === row.quote);
    if (!target) invalid('unsupported target currency');
    if (rates.has(target)) invalid('duplicate target currency');
    if (typeof row.rate !== 'number' || !Number.isFinite(row.rate) || row.rate <= 0) {
      invalid('rate must be a finite positive number');
    }
    if (typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) {
      invalid('observation date');
    }
    const observation = new Date(`${row.date}T00:00:00.000Z`);
    if (!Number.isFinite(observation.getTime())
      || observation.toISOString().slice(0, 10) !== row.date
      || observation.getTime() > fetchedAt) {
      invalid('observation date');
    }
    rates.set(target, Object.freeze({
      base: currencyConfig.canonicalCurrency,
      target,
      rate: row.rate,
      asOf: row.date,
      provider: 'frankfurter',
      fetchedAt,
      expiresAt,
    }));
  });
  return Object.freeze(targets.map((target) => {
    const rate = rates.get(target);
    if (!rate) invalid('missing target currency');
    return rate;
  }));
}

/**
 * @param {{ fetchImpl?: typeof fetch, now?: () => number }} [options]
 * @returns {{ loadRates: (options?: {refresh?: boolean}) =>
 * Promise<readonly import('../models/currency').ExchangeRate[]> }}
 */
export default function createFrankfurterRateProvider({
  fetchImpl = fetch, now = Date.now,
} = {}) {
  const targets = supportedCurrencies.map(({ code }) => code)
    .filter((code) => code !== currencyConfig.canonicalCurrency);
  const ratesUrl = new URL('https://api.frankfurter.dev/v2/rates');
  ratesUrl.searchParams.set('base', currencyConfig.canonicalCurrency);
  ratesUrl.searchParams.set('quotes', targets.join(','));

  async function loadRates({ refresh = false } = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
    const networkFailure = () => new ProductServiceError(
      'NETWORK_ERROR',
      controller.signal.aborted ? 'Frankfurter rate request timed out after 10 seconds.'
        : 'Unable to load Frankfurter exchange rates.',
    );
    try {
      const requestedAt = now();
      if (!Number.isSafeInteger(requestedAt) || requestedAt < 0
        || !Number.isFinite(new Date(requestedAt).getTime())) invalid('clock timestamp');
      const requestUrl = new URL(ratesUrl);
      requestUrl.searchParams.set('date', new Date(requestedAt).toISOString().slice(0, 10));
      let response;
      try {
        response = await fetchImpl(requestUrl, {
          signal: controller.signal,
          ...(refresh ? { cache: 'no-store' } : {}),
        });
      } catch {
        throw networkFailure();
      }
      if (controller.signal.aborted) throw networkFailure();
      if (!response || typeof response.ok !== 'boolean') invalid('HTTP response');
      if (!response.ok) {
        if (!Number.isInteger(response.status) || response.status < 100 || response.status > 599) {
          invalid('HTTP status');
        }
        throw new ProductServiceError('HTTP_ERROR', 'Unable to load Frankfurter exchange rates.', response.status);
      }
      if (typeof response.json !== 'function') invalid('HTTP response body reader');
      /** @type {unknown} */
      let payload;
      try {
        payload = await response.json();
      } catch {
        if (controller.signal.aborted) throw networkFailure();
        throw new ProductServiceError('INVALID_JSON', 'Frankfurter rates are not valid JSON.');
      }
      if (controller.signal.aborted) throw networkFailure();
      return normalizeRates(payload, targets, now());
    } finally {
      clearTimeout(timeout);
    }
  }

  return { loadRates };
}
