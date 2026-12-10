/* eslint-env es2021 */
import currencyConfig, { supportedCurrencies } from '../config/currency.js';
import { currencyRateCache } from './currency-rate-cache.js';
import { ProductServiceError } from './product-service.js';

/** @typedef {import('../models/currency').CurrencyCode} CurrencyCode */
/** @typedef {import('../models/currency').ExchangeRate} ExchangeRate */
/** @typedef {import('../models/currency').Money} Money */

/** @param {string} reason @returns {never} */
function invalid(reason) {
  throw new ProductServiceError('INVALID_DATA', `Invalid currency service input: ${reason}.`);
}

/** @param {CurrencyCode} code */
function definitionFor(code) {
  const definition = supportedCurrencies.find((entry) => entry.code === code);
  if (!definition) invalid('unsupported currency');
  return definition;
}

/** @param {number} value @returns {boolean} */
function isTimestamp(value) {
  return Number.isSafeInteger(value) && value >= 0 && Number.isFinite(new Date(value).getTime());
}

/** @param {ExchangeRate} quote @param {number} time */
function validateQuote(quote, time) {
  if (quote === null || typeof quote !== 'object' || Array.isArray(quote)) invalid('quote');
  definitionFor(quote.target);
  if (quote.base !== currencyConfig.canonicalCurrency) invalid('non-USD base');
  if (!Number.isFinite(quote.rate) || quote.rate <= 0
    || (quote.target === currencyConfig.canonicalCurrency && quote.rate !== 1)) invalid('rate');
  if (!isTimestamp(quote.fetchedAt) || !isTimestamp(quote.expiresAt)
    || quote.fetchedAt > time || quote.expiresAt <= time
    || quote.expiresAt <= quote.fetchedAt) invalid('quote timestamps');
  if (typeof quote.provider !== 'string' || !quote.provider.trim()) invalid('quote provider');
  if (typeof quote.asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(quote.asOf)) {
    invalid('quote observation date');
  }
  const observation = new Date(`${quote.asOf}T00:00:00.000Z`);
  if (!Number.isFinite(observation.getTime())
    || observation.toISOString().slice(0, 10) !== quote.asOf
    || observation.getTime() > quote.fetchedAt) invalid('quote observation date');
}

/** @param {number} value */
function decimalParts(value) {
  const [mantissa, exponent = '0'] = value.toString().split('e');
  const [integer, fraction = ''] = mantissa.split('.');
  return {
    coefficient: BigInt(integer + fraction),
    exponent: Number(exponent) - fraction.length,
  };
}

/** @param {number | {coefficient: bigint, exponent: number}} amount
 * @param {number} rate @param {number} fractionDigits */
function roundedMinorUnits(amount, rate, fractionDigits) {
  const price = typeof amount === 'number' ? decimalParts(amount) : amount;
  const multiplier = decimalParts(rate);
  const exponent = price.exponent + multiplier.exponent + fractionDigits;
  const coefficient = price.coefficient * multiplier.coefficient;
  const numerator = exponent > 0 ? coefficient * (10n ** BigInt(exponent)) : coefficient;
  const denominator = exponent < 0 ? 10n ** BigInt(-exponent) : 1n;
  const rounded = (numerator + denominator / 2n) / denominator;
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) invalid('unsafe converted amount');
  return Number(rounded);
}

/**
 * @param {object} [options]
 * @param {{ loadRates: (options?: {refresh?: boolean}) =>
 * Promise<readonly ExchangeRate[]> }} [options.rateCache]
 * @param {() => number} [options.now]
 * @returns {import('../models/services').CurrencyServiceContract}
 */
export default function createCurrencyService({
  rateCache = currencyRateCache, now = Date.now,
} = {}) {
  function readTime() {
    const time = now();
    if (!isTimestamp(time)) invalid('clock timestamp');
    return time;
  }

  /** @returns {ExchangeRate} */
  function identityQuote() {
    const fetchedAt = readTime();
    const expiresAt = fetchedAt + currencyConfig.rateCacheDurationMs;
    if (!isTimestamp(expiresAt)) invalid('identity expiration');
    return Object.freeze({
      base: currencyConfig.canonicalCurrency,
      target: currencyConfig.fallbackCurrency,
      rate: 1,
      asOf: new Date(fetchedAt).toISOString().slice(0, 10),
      provider: 'identity',
      fetchedAt,
      expiresAt,
    });
  }

  /** @param {CurrencyCode} base @param {CurrencyCode} target
   * @param {{refresh?: boolean}} [options] @returns {Promise<ExchangeRate>} */
  async function getRate(base, target, { refresh = false } = {}) {
    definitionFor(base);
    definitionFor(target);
    if (base !== currencyConfig.canonicalCurrency) invalid('non-USD base');
    if (target === currencyConfig.canonicalCurrency) return identityQuote();
    try {
      const rates = await rateCache.loadRates({ refresh });
      const quote = rates.find((entry) => entry?.base === base && entry.target === target);
      if (!quote) {
        if (refresh) invalid('requested rate unavailable');
        return identityQuote();
      }
      validateQuote(quote, readTime());
      return Object.freeze({ ...quote });
    } catch (error) {
      if (refresh) throw error;
      return identityQuote();
    }
  }

  /** @param {number} amount @param {ExchangeRate} quote @returns {Money} */
  function convertAmount(amount, quote) {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) invalid('USD amount');
    validateQuote(quote, readTime());
    const { fractionDigits } = definitionFor(quote.target);
    return Object.freeze({
      currency: quote.target,
      minorUnits: roundedMinorUnits(amount, quote.rate, fractionDigits),
      fractionDigits,
    });
  }

  /** @param {Money} amount @param {ExchangeRate} quote @returns {Money} */
  function convertMoney(amount, quote) {
    if (!amount || amount.currency !== 'USD' || amount.fractionDigits !== 2
      || !Number.isSafeInteger(amount.minorUnits) || amount.minorUnits < 0) invalid('USD money');
    validateQuote(quote, readTime());
    const { fractionDigits } = definitionFor(quote.target);
    return Object.freeze({
      currency: quote.target,
      minorUnits: roundedMinorUnits({
        coefficient: BigInt(amount.minorUnits), exponent: -2,
      }, quote.rate, fractionDigits),
      fractionDigits,
    });
  }

  /** @param {number} amount @param {number} original @param {ExchangeRate} quote
   * @returns {import('../models/currency').PriceComparison | null} */
  function compareAmounts(amount, original, quote) {
    const current = convertAmount(amount, quote);
    if (!Number.isFinite(original) || original < 0) invalid('original USD amount');
    if (original <= amount) return null;
    const selling = decimalParts(amount);
    const listed = decimalParts(original);
    const exponent = Math.min(selling.exponent, listed.exponent);
    const originalCoefficient = listed.coefficient * (10n ** BigInt(listed.exponent - exponent));
    const currentCoefficient = selling.coefficient * (10n ** BigInt(selling.exponent - exponent));
    const coefficient = originalCoefficient - currentCoefficient;
    const previous = convertAmount(original, quote);
    const savings = Object.freeze({
      currency: quote.target,
      minorUnits: roundedMinorUnits({ coefficient, exponent }, quote.rate, current.fractionDigits),
      fractionDigits: current.fractionDigits,
    });
    if (!savings.minorUnits || previous.minorUnits <= current.minorUnits) return null;
    const percentage = Number((coefficient * 10000n + originalCoefficient / 2n)
      / originalCoefficient) / 100;
    return Object.freeze({
      current, original: previous, savings, percentage,
    });
  }

  /** @param {Money} money @param {string} [locale] @returns {string} */
  function formatMoney(money, locale) {
    if (money === null || typeof money !== 'object' || Array.isArray(money)) invalid('money');
    const { fractionDigits } = definitionFor(money.currency);
    if (money.fractionDigits !== fractionDigits || !Number.isSafeInteger(money.minorUnits)
      || money.minorUnits < 0) invalid('minor units or fraction digits');
    if (locale !== undefined && typeof locale !== 'string') invalid('locale');
    try {
      const formatter = new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: money.currency,
        minimumFractionDigits: fractionDigits,
        maximumFractionDigits: fractionDigits,
      });
      const scale = 10n ** BigInt(fractionDigits);
      const units = BigInt(money.minorUnits);
      if (fractionDigits === 0) return formatter.format(units);
      const fraction = new Intl.NumberFormat(locale, {
        useGrouping: false, minimumIntegerDigits: fractionDigits, maximumFractionDigits: 0,
      }).format(Number(units % scale));
      return formatter.formatToParts(units / scale)
        .map((part) => (part.type === 'fraction' ? fraction : part.value)).join('');
    } catch {
      return invalid('locale or formatting');
    }
  }

  return {
    getRate, convertAmount, convertMoney, compareAmounts, formatMoney,
  };
}
