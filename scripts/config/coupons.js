import { deepFreeze, ProductServiceError } from '../services/product-service.js';
import { isRecord } from '../forms/validation.js';

const configurationUrl = new URL('../../data/coupons.json', import.meta.url);
const fields = ['code', 'type', 'active', 'maximumDiscountMinor', 'minimumSubtotalMinor', 'expiresAt'];

/** @param {unknown} value @returns {value is string} */
export function isCouponCode(value) {
  return typeof value === 'string' && /^[A-Z0-9_-]{1,64}$/.test(value);
}

/** @param {Record<string, unknown>} value @param {string} field */
function optionalMinor(value, field) {
  const amount = value[field];
  return !Object.hasOwn(value, field) || value[field] === null
    || (typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0);
}

/** @param {unknown} value */
function validExpiry(value) {
  if (value === null) return true;
  if (typeof value !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return false;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return false;
  const normalized = new Date(time).toISOString();
  return value === normalized || value === normalized.replace('.000Z', 'Z');
}

/** @param {unknown} value @returns {value is import('../models/order').CouponDefinition} */
export function isCouponDefinition(value) {
  if (!isRecord(value) || typeof value.type !== 'string') return false;
  const amount = value.type === 'percentage' ? 'basisPoints' : 'amountMinor';
  const amountValue = value[amount];
  return ['percentage', 'fixed'].includes(value.type)
    && Object.keys(value).every((field) => fields.includes(field) || field === amount)
    && ['code', 'type', 'active', amount].every((field) => Object.hasOwn(value, field))
    && isCouponCode(value.code) && typeof value.active === 'boolean'
    && typeof amountValue === 'number' && Number.isSafeInteger(amountValue) && amountValue > 0
    && (value.type !== 'percentage' || amountValue <= 10000)
    && optionalMinor(value, 'maximumDiscountMinor')
    && optionalMinor(value, 'minimumSubtotalMinor')
    && (!Object.hasOwn(value, 'expiresAt') || validExpiry(value.expiresAt));
}

/** @param {unknown} value */
export function validateCouponConfiguration(value) {
  if (!value || Array.isArray(value) || typeof value !== 'object') {
    throw new ProductServiceError('INVALID_DATA', 'Coupon configuration is invalid.');
  }
  const configuration = /** @type {Record<string, unknown>} */ (value);
  if (Object.keys(configuration).length !== 2 || !Object.hasOwn(configuration, 'version')
    || !Object.hasOwn(configuration, 'coupons') || configuration.version !== 1
    || !Array.isArray(configuration.coupons)) {
    throw new ProductServiceError('INVALID_DATA', 'Coupon configuration is invalid.');
  }
  const codes = new Set();
  const definitions = Array.from(configuration.coupons, (definition) => {
    if (!isCouponDefinition(definition) || codes.has(definition.code)) {
      throw new ProductServiceError('INVALID_DATA', 'Coupon definitions are invalid or duplicated.');
    }
    codes.add(definition.code);
    return { ...definition };
  });
  return deepFreeze({ version: 1, coupons: definitions });
}

/** @param {{fetchImpl?: typeof fetch}} [options] */
export function createCouponConfigurationLoader({ fetchImpl = (...args) => fetch(...args) } = {}) {
  /** @type {Promise<ReturnType<typeof validateCouponConfiguration>> | null} */
  let request = null;
  async function read() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetchImpl(configurationUrl, { signal: controller.signal });
      if (!response.ok) throw new ProductServiceError('HTTP_ERROR', 'Coupon configuration is unavailable.', response.status);
      return validateCouponConfiguration(await response.json());
    } finally { clearTimeout(timeout); }
  }
  return function load() {
    if (!request) {
      request = Promise.resolve().then(read).catch((error) => {
        request = null;
        throw error;
      });
    }
    return request;
  };
}

export default createCouponConfigurationLoader();
