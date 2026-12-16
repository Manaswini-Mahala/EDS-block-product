/** @type {readonly import('../models/currency').CurrencyDefinition[]} */
export const supportedCurrencies = Object.freeze([
  Object.freeze({
    code: 'USD', displayName: 'US Dollar', symbol: '$', fractionDigits: 2,
  }),
  Object.freeze({
    code: 'INR', displayName: 'Indian Rupee', symbol: '\u20b9', fractionDigits: 2,
  }),
  Object.freeze({
    code: 'EUR', displayName: 'Euro', symbol: '\u20ac', fractionDigits: 2,
  }),
  Object.freeze({
    code: 'GBP', displayName: 'Pound Sterling', symbol: '\u00a3', fractionDigits: 2,
  }),
]);

const currencyConfig = Object.freeze({
  supportedCurrencies,
  fallbackCurrency: 'USD',
  canonicalCurrency: 'USD',
  rateCacheDurationMs: 24 * 60 * 60 * 1000,
});

export default currencyConfig;
