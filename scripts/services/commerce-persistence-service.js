/** @typedef {import('../models/commerce').PersistedCommerce} PersistedCommerce */
/** @typedef {PersistedCommerce['source']} CommerceSource */
/** @typedef {Pick<Storage, 'getItem' | 'setItem'>} CommerceStorage */

const storageKeys = Object.freeze({
  local: 'product-discovery.commerce.v1.local',
  dummyjson: 'product-discovery.commerce.v1.dummyjson',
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

/** @param {unknown} value @param {CommerceSource} source @returns {PersistedCommerce | null} */
function validate(value, source) {
  if (!hasFields(value, ['version', 'source', 'cart', 'wishlistIds'])) return null;
  const {
    version, source: payloadSource, cart, wishlistIds,
  } = value;
  if (version !== 1 || payloadSource !== source || !isList(cart) || !isList(wishlistIds)) {
    return null;
  }
  const cartIds = new Set();
  const wishlist = new Set();
  /** @type {import('../models/commerce').CartEntry[]} */
  const entries = [];
  if (!Array.prototype.every.call(cart, (entry) => {
    if (!hasFields(entry, ['productId', 'quantity'])) return false;
    const { productId, quantity } = entry;
    if (!isId(productId) || typeof quantity !== 'number' || !Number.isSafeInteger(quantity)
      || quantity <= 0 || cartIds.has(productId)) return false;
    cartIds.add(productId);
    entries.push(Object.freeze({ productId, quantity }));
    return true;
  })) return null;
  if (!Array.prototype.every.call(wishlistIds, (id) => {
    if (!isId(id) || wishlist.has(id)) return false;
    wishlist.add(id);
    return true;
  })) return null;
  return Object.freeze({
    version: 1,
    source,
    cart: Object.freeze(entries),
    wishlistIds: Object.freeze([...wishlist]),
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
    try {
      raw = storage.getItem(storageKeys[source]);
    } catch {
      return Object.freeze({ status: 'storage-error', data: null });
    }
    if (raw === null) return Object.freeze({ status: 'empty', data: null });
    try {
      if (typeof raw !== 'string') return Object.freeze({ status: 'invalid-data', data: null });
      const data = validate(JSON.parse(raw), source);
      return data ? Object.freeze({ status: 'success', data })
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
