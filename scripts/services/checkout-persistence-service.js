import { shippingMethods } from '../config/checkout.js';
import { isCouponCode } from '../config/coupons.js';

/** @typedef {import('../models/product-discovery').ProductSource} ProductSource */
/** @typedef {import('../models/order').CheckoutPreferences} CheckoutPreferences */
/** @typedef {import('../models/services').CheckoutReadResult} CheckoutReadResult */
/** @typedef {import('../models/services').CheckoutWriteResult} CheckoutWriteResult */

/** @param {unknown} source @returns {source is ProductSource} */
const validSource = (source) => source === 'local' || source === 'dummyjson';
/** @param {ProductSource} source */
const keyFor = (source) => `product-discovery.checkout-preferences.v1.${source}`;

/** @param {unknown} value @param {ProductSource} source
 * @returns {CheckoutPreferences | null} */
function validate(value, source) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = /** @type {Record<string, unknown>} */ (value);
  const fields = ['version', 'source', 'shippingMethodId', 'couponCode'];
  if (Reflect.ownKeys(value).length !== fields.length
    || !fields.every((field) => Object.hasOwn(value, field))) return null;
  if (record.version !== 1 || record.source !== source
    || !shippingMethods.some((method) => method.id === record.shippingMethodId)
    || (record.couponCode !== null && !isCouponCode(record.couponCode))) return null;
  return Object.freeze({ ...(/** @type {CheckoutPreferences} */ (value)) });
}

/** @param {{
 * getStorage?: () => Pick<Storage, 'getItem' | 'setItem'> | null | undefined
 * }} [options] */
export default function createCheckoutPersistenceService({
  getStorage = () => window.localStorage,
} = {}) {
  /** @param {ProductSource} source @returns {CheckoutReadResult} */
  function read(source) {
    /** @param {Exclude<CheckoutReadResult['status'], 'success'>} status */
    const failure = (status) => Object.freeze({ status, data: null });
    if (!validSource(source)) return failure('invalid-data');
    let storage;
    try { storage = getStorage(); } catch { return failure('storage-unavailable'); }
    if (!storage) return failure('storage-unavailable');
    let raw;
    try { raw = storage.getItem(keyFor(source)); } catch { return failure('storage-error'); }
    if (raw === null) return failure('empty');
    try {
      if (typeof raw !== 'string') return failure('invalid-data');
      const data = validate(JSON.parse(raw), source);
      return data ? Object.freeze({ status: 'success', data }) : failure('invalid-data');
    } catch { return failure('invalid-data'); }
  }
  /** @param {ProductSource} source @param {CheckoutPreferences} value
   * @returns {CheckoutWriteResult} */
  function write(source, value) {
    let data;
    try { data = validSource(source) ? validate(value, source) : null; } catch {
      return Object.freeze({ status: 'invalid-data' });
    }
    if (!data) return Object.freeze({ status: 'invalid-data' });
    let storage;
    try { storage = getStorage(); } catch { return Object.freeze({ status: 'storage-unavailable' }); }
    if (!storage) return Object.freeze({ status: 'storage-unavailable' });
    try {
      storage.setItem(keyFor(source), JSON.stringify(data));
      return Object.freeze({ status: 'success' });
    } catch { return Object.freeze({ status: 'storage-error' }); }
  }
  return { read, write };
}
