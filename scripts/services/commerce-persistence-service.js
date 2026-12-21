import { isProductSource as isSource } from '../config/product-sources.js';

/** @typedef {import('../models/commerce').PersistedCommerce} PersistedCommerce */
/** @typedef {PersistedCommerce['source']} CommerceSource */
/** @typedef {Pick<Storage, 'getItem' | 'setItem'>} CommerceStorage */

/** @param {CommerceSource} source */
const keyFor = (source, version = 3) => `product-discovery.commerce.v${version}.${source}`;

/** @param {unknown} value @param {string[]} fields @returns {value is Record<string, unknown>} */
function hasFields(value, fields) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Reflect.ownKeys(value);
  return keys.length === fields.length && fields.every(
    (field) => Object.prototype.propertyIsEnumerable.call(value, field),
  );
}

/** @param {unknown} value @returns {value is unknown[]} */
function isList(value) {
  if (!Array.isArray(value) || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(value, index)) return false;
  }
  return true;
}

/** @param {unknown} value @returns {value is string} */
function isId(value) {
  return typeof value === 'string' && value.length > 0 && value === value.trim();
}

/** @param {unknown} value @param {CommerceSource} source
 * @param {1 | 2 | 3} [expectedVersion] @returns {PersistedCommerce | null} */
function validate(value, source, expectedVersion = 3) {
  const fields = ['version', 'source', 'cart', 'wishlistIds'];
  if (expectedVersion === 2) fields.push('savedForLaterIds');
  if (expectedVersion === 3) fields.push('savedForLater');
  if (!hasFields(value, fields)) return null;
  const {
    version, source: payloadSource, cart, wishlistIds,
  } = value;
  /** @type {unknown} */
  let savedForLater = [];
  if (expectedVersion === 2) savedForLater = value.savedForLaterIds;
  if (expectedVersion === 3) savedForLater = value.savedForLater;
  if (version !== expectedVersion || payloadSource !== source || !isList(cart)
    || !isList(wishlistIds) || !isList(savedForLater)) {
    return null;
  }
  const cartIdentities = new Set();
  const wishlist = new Set();
  /** @type {import('../models/commerce').CartEntry[]} */
  const entries = [];
  if (!Array.prototype.every.call(cart, (entry) => {
    const entryFields = ['productId', 'quantity'];
    if (expectedVersion !== 1) entryFields.push('referenceUnitPriceMinor');
    if (expectedVersion === 3 && Object.hasOwn(entry ?? {}, 'variantId')) {
      entryFields.push('variantId');
    }
    if (!hasFields(entry, entryFields)) return false;
    const { productId, quantity } = entry;
    const referenceUnitPriceMinor = expectedVersion === 1 ? null : entry.referenceUnitPriceMinor;
    const variantId = expectedVersion === 3 ? entry.variantId : undefined;
    const identity = JSON.stringify([productId, variantId ?? null]);
    if (!isId(productId) || typeof quantity !== 'number' || !Number.isSafeInteger(quantity)
      || quantity <= 0 || (variantId !== undefined && !isId(variantId))
      || cartIdentities.has(identity)) return false;
    if (referenceUnitPriceMinor !== null && (typeof referenceUnitPriceMinor !== 'number'
      || !Number.isSafeInteger(referenceUnitPriceMinor)
      || referenceUnitPriceMinor < 0)) return false;
    cartIdentities.add(identity);
    entries.push(Object.freeze({
      productId,
      quantity,
      referenceUnitPriceMinor,
      ...(variantId === undefined ? {} : { variantId }),
    }));
    return true;
  })) return null;
  if (!Array.prototype.every.call(wishlistIds, (id) => {
    if (!isId(id) || wishlist.has(id)) return false;
    wishlist.add(id);
    return true;
  })) return null;
  const saved = new Set();
  /** @type {import('../models/commerce').SavedForLaterEntry[]} */
  const savedEntries = [];
  if (!Array.prototype.every.call(savedForLater, (rawEntry) => {
    const entry = expectedVersion === 2 && typeof rawEntry === 'string'
      ? { productId: rawEntry } : rawEntry;
    const entryFields = expectedVersion === 3 && Object.hasOwn(entry ?? {}, 'variantId')
      ? ['productId', 'variantId'] : ['productId'];
    if (!hasFields(entry, entryFields)) return false;
    const { productId, variantId } = entry;
    const identity = JSON.stringify([productId, variantId ?? null]);
    if (!isId(productId) || (variantId !== undefined && !isId(variantId))
      || saved.has(identity) || cartIdentities.has(identity)) return false;
    saved.add(identity);
    savedEntries.push(Object.freeze({
      productId, ...(variantId === undefined ? {} : { variantId }),
    }));
    return true;
  })) return null;
  return Object.freeze({
    version: 3,
    source,
    cart: Object.freeze(entries),
    wishlistIds: Object.freeze([...wishlist]),
    savedForLater: Object.freeze(savedEntries),
  });
}

/**
 * @param {object} [options]
 * @param {() => CommerceStorage | null | undefined} [options.getStorage]
 * @param {(source: CommerceSource) => boolean} [options.canWrite]
 * @returns {import('../models/services').CommercePersistenceServiceContract}
 */
export default function createCommercePersistenceService({
  getStorage = () => window.localStorage,
  canWrite = () => true,
} = {}) {
  /** @param {CommerceSource} source @returns {import('../models/services').CommerceReadResult} */
  function read(source) {
    if (!isSource(source)) return Object.freeze({ status: 'invalid-data', data: null });
    let storage;
    try {
      storage = getStorage();
    } catch {
      return Object.freeze({ status: 'storage-unavailable', data: null });
    }
    if (!storage) return Object.freeze({ status: 'storage-unavailable', data: null });
    let raw;
    /** @type {1 | 2 | 3} */
    let version = 3;
    try {
      raw = storage.getItem(keyFor(source));
      if (raw === null) {
        version = 2;
        raw = storage.getItem(keyFor(source, 2));
      }
      if (raw === null) {
        version = 1;
        raw = storage.getItem(keyFor(source, 1));
      }
    } catch {
      return Object.freeze({ status: 'storage-error', data: null });
    }
    if (raw === null) return Object.freeze({ status: 'empty', data: null });
    try {
      if (typeof raw !== 'string') return Object.freeze({ status: 'invalid-data', data: null });
      const data = validate(JSON.parse(raw), source, version);
      return data ? Object.freeze({ status: 'success', data, ...(version !== 3 ? { migrated: true } : {}) })
        : Object.freeze({ status: 'invalid-data', data: null });
    } catch {
      return Object.freeze({ status: 'invalid-data', data: null });
    }
  }

  /**
   * @param {CommerceSource} source
   * @param {unknown} value
   * @returns {import('../models/services').CommerceWriteResult}
   */
  function write(source, value) {
    if (!isSource(source)) return Object.freeze({ status: 'invalid-data' });
    if (!canWrite(source)) return Object.freeze({ status: 'coordination-unavailable' });
    let serialized;
    try {
      const data = validate(value, source);
      if (!data) return Object.freeze({ status: 'invalid-data' });
      serialized = JSON.stringify(data);
    } catch {
      return Object.freeze({ status: 'invalid-data' });
    }
    let storage;
    try {
      storage = getStorage();
    } catch {
      return Object.freeze({ status: 'storage-unavailable' });
    }
    if (!storage) return Object.freeze({ status: 'storage-unavailable' });
    try {
      storage.setItem(keyFor(source), serialized);
      return Object.freeze({ status: 'success' });
    } catch {
      return Object.freeze({ status: 'storage-error' });
    }
  }

  return { read, write };
}
