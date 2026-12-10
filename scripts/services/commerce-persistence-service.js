/** @typedef {import('../models/commerce').PersistedCommerce} PersistedCommerce */
/** @typedef {PersistedCommerce['source']} CommerceSource */
/** @typedef {Pick<Storage, 'getItem' | 'setItem'>} CommerceStorage */

const storageKeys = Object.freeze({
  local: 'product-discovery.commerce.v2.local',
  dummyjson: 'product-discovery.commerce.v2.dummyjson',
});

/** @param {unknown} value @returns {value is CommerceSource} */
function isSource(value) {
  return value === 'local' || value === 'dummyjson';
}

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
 * @param {boolean} [legacy] @returns {PersistedCommerce | null} */
function validate(value, source, legacy = false) {
  const fields = ['version', 'source', 'cart', 'wishlistIds'];
  if (!legacy) fields.push('savedForLaterIds');
  if (!hasFields(value, fields)) return null;
  const {
    version, source: payloadSource, cart, wishlistIds,
  } = value;
  const savedForLaterIds = legacy ? [] : value.savedForLaterIds;
  if (version !== (legacy ? 1 : 2) || payloadSource !== source || !isList(cart)
    || !isList(wishlistIds) || !isList(savedForLaterIds)) {
    return null;
  }
  const cartIds = new Set();
  const wishlist = new Set();
  /** @type {import('../models/commerce').CartEntry[]} */
  const entries = [];
  if (!Array.prototype.every.call(cart, (entry) => {
    const entryFields = legacy ? ['productId', 'quantity']
      : ['productId', 'quantity', 'referenceUnitPriceMinor'];
    if (!hasFields(entry, entryFields)) return false;
    const { productId, quantity } = entry;
    const referenceUnitPriceMinor = legacy ? null : entry.referenceUnitPriceMinor;
    if (!isId(productId) || typeof quantity !== 'number' || !Number.isSafeInteger(quantity)
      || quantity <= 0 || cartIds.has(productId)) return false;
    if (referenceUnitPriceMinor !== null && (typeof referenceUnitPriceMinor !== 'number'
      || !Number.isSafeInteger(referenceUnitPriceMinor)
      || referenceUnitPriceMinor < 0)) return false;
    cartIds.add(productId);
    entries.push(Object.freeze({ productId, quantity, referenceUnitPriceMinor }));
    return true;
  })) return null;
  if (!Array.prototype.every.call(wishlistIds, (id) => {
    if (!isId(id) || wishlist.has(id)) return false;
    wishlist.add(id);
    return true;
  })) return null;
  const saved = new Set();
  if (!Array.prototype.every.call(savedForLaterIds, (id) => {
    if (!isId(id) || saved.has(id) || cartIds.has(id)) return false;
    saved.add(id);
    return true;
  })) return null;
  return Object.freeze({
    version: 2,
    source,
    cart: Object.freeze(entries),
    wishlistIds: Object.freeze([...wishlist]),
    savedForLaterIds: Object.freeze([...saved]),
  });
}

/**
 * @param {object} [options]
 * @param {() => CommerceStorage | null | undefined} [options.getStorage]
 * @returns {import('../models/services').CommercePersistenceServiceContract}
 */
export default function createCommercePersistenceService({
  getStorage = () => window.localStorage,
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
    let legacy = false;
    try {
      raw = storage.getItem(storageKeys[source]);
      if (raw === null) {
        legacy = true;
        raw = storage.getItem(storageKeys[source].replace('.v2.', '.v1.'));
      }
    } catch {
      return Object.freeze({ status: 'storage-error', data: null });
    }
    if (raw === null) return Object.freeze({ status: 'empty', data: null });
    try {
      if (typeof raw !== 'string') return Object.freeze({ status: 'invalid-data', data: null });
      const data = validate(JSON.parse(raw), source, legacy);
      return data ? Object.freeze({ status: 'success', data, ...(legacy ? { migrated: true } : {}) })
        : Object.freeze({ status: 'invalid-data', data: null });
    } catch {
      return Object.freeze({ status: 'invalid-data', data: null });
    }
  }

  /**
   * @param {CommerceSource} source
   * @param {PersistedCommerce} value
   * @returns {import('../models/services').CommerceWriteResult}
   */
  function write(source, value) {
    if (!isSource(source)) return Object.freeze({ status: 'invalid-data' });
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
      storage.setItem(storageKeys[source], serialized);
      return Object.freeze({ status: 'success' });
    } catch {
      return Object.freeze({ status: 'storage-error' });
    }
  }

  return { read, write };
}
