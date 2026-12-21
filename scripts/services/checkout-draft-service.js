import { draftFieldTypes, draftLifetimeMs } from '../config/checkout.js';
import { isRecord } from '../forms/validation.js';
import { isProductSource as validSource } from '../config/product-sources.js';

const MAX_DRAFT_FIELD_LENGTH = 4096;
const MAX_CHECKOUT_DRAFT_BYTES = 65536;

/** @typedef {import('../models/checkout').CheckoutDraft} CheckoutDraft */
/** @typedef {import('../models/checkout').CheckoutDraftBranch} DraftBranch */
/** @typedef {import('../models/product').ProductSource} ProductSource */

/** @param {string} source */
const keyFor = (source, version = 4) => `product-discovery.checkout-draft.v${version}.${source}`;
const ownerPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** @param {Record<string, unknown>} value @param {string[]} keys */
const exactKeys = (value, keys) => isRecord(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

/** @param {unknown} value @param {Record<string, string>} allowed @returns {DraftBranch|null} */
function readBranch(value, allowed) {
  if (value === null) return null;
  if (!isRecord(value) || !exactKeys(value, ['fieldTypes', 'values'])
    || !isRecord(value.fieldTypes) || !isRecord(value.values)) throw new TypeError('Invalid draft.');
  const { fieldTypes, values } = value;
  const ids = Object.keys(values);
  if (Object.keys(fieldTypes).length !== ids.length) throw new TypeError('Invalid draft.');
  /** @type {Record<string, import('../models/forms').FieldType>} */
  const types = {};
  /** @type {Record<string, string|boolean>} */
  const entries = {};
  ids.forEach((id) => {
    const type = fieldTypes[id];
    const entry = values[id];
    if (!Object.hasOwn(allowed, id) || allowed[id] !== type
      || (type === 'checkbox' ? typeof entry !== 'boolean'
        : typeof entry !== 'string' || entry.length > MAX_DRAFT_FIELD_LENGTH)) throw new TypeError('Invalid draft.');
    types[id] = /** @type {import('../models/forms').FieldType} */ (type);
    entries[id] = /** @type {string|boolean} */ (entry);
  });
  return Object.freeze({
    fieldTypes: Object.freeze(types), values: Object.freeze(entries),
  });
}

/** @param {unknown} value @param {ProductSource} source
 * @param {number} now @returns {CheckoutDraft} */
function validate(value, source, now) {
  const keys = ['version', 'source', 'ownerCustomerId', 'createdAt', 'expiresAt', 'contact',
    'deliveryAddress', 'billingAddress', 'billingSameAsDelivery', 'checkoutId'];
  if (!isRecord(value)
    || !exactKeys(value, keys)
    || value.version !== 4 || value.source !== source
    || typeof value.ownerCustomerId !== 'string' || !ownerPattern.test(value.ownerCustomerId)
    || typeof value.billingSameAsDelivery !== 'boolean'
    || (value.checkoutId !== null
      && (typeof value.checkoutId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(value.checkoutId)))
    || typeof value.createdAt !== 'number' || typeof value.expiresAt !== 'number'
    || !Number.isSafeInteger(value.createdAt) || value.createdAt < 0 || value.createdAt > now
    || value.expiresAt !== value.createdAt + draftLifetimeMs) throw new TypeError('Invalid draft.');
  return Object.freeze({
    version: /** @type {const} */ (4),
    ownerCustomerId: value.ownerCustomerId,
    source,
    checkoutId: /** @type {string|null} */ (value.checkoutId),
    createdAt: value.createdAt,
    expiresAt: value.expiresAt,
    contact: readBranch(value.contact, draftFieldTypes.contact),
    deliveryAddress: readBranch(value.deliveryAddress, draftFieldTypes.deliveryAddress),
    billingAddress: readBranch(value.billingAddress, draftFieldTypes.billingAddress),
    billingSameAsDelivery: value.billingSameAsDelivery,
  });
}

export default function createCheckoutDraftService({
  getStorage = () => window.sessionStorage, now = () => Date.now(),
} = {}) {
  /** @param {ProductSource} source */
  function clear(source) {
    if (!validSource(source)) return { status: 'invalid-data' };
    try {
      const storage = getStorage();
      if (!storage) return { status: 'storage-unavailable' };
      [4, 3, 2, 1].forEach((version) => storage.removeItem(keyFor(source, version)));
      return { status: 'success' };
    } catch { return { status: 'storage-error' }; }
  }
  /** @param {ProductSource} source @param {string} ownerCustomerId */
  function read(source, ownerCustomerId) {
    if (!validSource(source) || !ownerPattern.test(ownerCustomerId)) return { status: 'invalid-data', data: null };
    let raw;
    let version = 4;
    try {
      const storage = getStorage();
      if (!storage) return { status: 'storage-unavailable', data: null };
      raw = storage.getItem(keyFor(source, version));
      while (raw === null && version > 1) {
        version -= 1;
        raw = storage.getItem(keyFor(source, version));
      }
    } catch { return { status: 'storage-error', data: null }; }
    if (raw === null) return { status: 'empty', data: null };
    if (version !== 4) {
      const removal = clear(source);
      return { status: removal.status === 'success' ? 'ownership-mismatch' : removal.status, data: null };
    }
    let data;
    try {
      if (new TextEncoder().encode(raw).length > MAX_CHECKOUT_DRAFT_BYTES) throw new TypeError('Invalid draft.');
      data = validate(JSON.parse(raw), source, now());
    } catch {
      const removal = clear(source);
      return { status: removal.status === 'success' ? 'invalid-data' : removal.status, data: null };
    }
    if (data.ownerCustomerId !== ownerCustomerId) {
      const removal = clear(source);
      return { status: removal.status === 'success' ? 'ownership-mismatch' : removal.status, data: null };
    }
    if (data.expiresAt <= now()) {
      const removal = clear(source);
      return { status: removal.status === 'success' ? 'expired' : removal.status, data: null };
    }
    return { status: 'success', data };
  }
  /** @param {ProductSource} source @param {CheckoutDraft} value */
  function write(source, value) {
    let serialized;
    try {
      const data = validate(value, source, now());
      if (!validSource(source) || data.expiresAt <= now()) return { status: 'expired' };
      serialized = JSON.stringify(data);
      if (new TextEncoder().encode(serialized).length > MAX_CHECKOUT_DRAFT_BYTES) return { status: 'invalid-data' };
    } catch { return { status: 'invalid-data' }; }
    try {
      const storage = getStorage();
      if (!storage) return { status: 'storage-unavailable' };
      storage.setItem(keyFor(source), serialized);
      return { status: 'success' };
    } catch { return { status: 'storage-error' }; }
  }
  return { read, write, clear };
}
