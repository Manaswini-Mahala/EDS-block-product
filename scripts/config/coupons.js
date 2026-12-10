import { deepFreeze, ProductServiceError } from '../services/product-service.js';

const configurationUrl = new URL('../../data/coupons.json', import.meta.url);
const fields = ['code', 'type', 'basisPoints', 'active', 'maximumDiscountMinor'];

export function isCouponDefinition(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === fields.length
    && fields.every((field) => Object.hasOwn(value, field))
    && typeof value.code === 'string' && /^[A-Z0-9_-]{1,64}$/.test(value.code)
    && value.type === 'percentage' && typeof value.active === 'boolean'
    && Number.isSafeInteger(value.basisPoints) && value.basisPoints > 0
    && value.basisPoints <= 10000
    && (value.maximumDiscountMinor === null
      || (Number.isSafeInteger(value.maximumDiscountMinor) && value.maximumDiscountMinor >= 0));
}

export function validateCouponConfiguration(value) {
  if (!value || Array.isArray(value) || typeof value !== 'object'
    || Object.keys(value).length !== 2 || !Object.hasOwn(value, 'version')
    || !Object.hasOwn(value, 'coupons') || value.version !== 1 || !Array.isArray(value.coupons)) {
    throw new ProductServiceError('INVALID_DATA', 'Coupon configuration is invalid.');
  }
  const codes = new Set();
  const definitions = Array.from(value.coupons, (definition) => {
    if (!isCouponDefinition(definition) || codes.has(definition.code)) {
      throw new ProductServiceError('INVALID_DATA', 'Coupon definitions are invalid or duplicated.');
    }
    codes.add(definition.code);
    return { ...definition };
  });
  return deepFreeze({ version: 1, coupons: definitions });
}

export function createCouponConfigurationLoader({ fetchImpl = (...args) => fetch(...args) } = {}) {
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
