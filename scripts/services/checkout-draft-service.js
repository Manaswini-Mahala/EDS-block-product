import { draftFieldTypes, draftLifetimeMs } from '../config/checkout.js';
import { isRecord } from '../forms/validation.js';

const MAX_DRAFT_FIELD_LENGTH = 4096;
const MAX_CHECKOUT_DRAFT_BYTES = 65536;

/** @typedef {import('../models/checkout').CheckoutDraft} CheckoutDraft */
/** @typedef {import('../models/checkout').CheckoutDraftBranch} DraftBranch */

/** @param {string} source */
const keyFor = (source, version = 3) => `product-discovery.checkout-draft.v${version}.${source}`;
/** @param {unknown} source @returns {source is 'local'|'dummyjson'} */
const validSource = (source) => source === 'local' || source === 'dummyjson';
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

/** @param {unknown} value @param {'local'|'dummyjson'} source
 * @param {number} now @returns {CheckoutDraft} */
function validate(value, source, now, version = 3) {
  const keys = ['version', 'source', 'createdAt', 'expiresAt', 'contact', 'deliveryAddress'];
  if (version >= 2) keys.push('billingAddress', 'billingSameAsDelivery');
  if (version >= 3) keys.push('checkoutId');
  if (!isRecord(value)
    || !exactKeys(value, keys)
    || value.version !== version || value.source !== source
    || (version >= 2 && typeof value.billingSameAsDelivery !== 'boolean')
    || (version >= 3 && value.checkoutId !== null
      && (typeof value.checkoutId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(value.checkoutId)))
    || typeof value.createdAt !== 'number' || typeof value.expiresAt !== 'number'
    || !Number.isSafeInteger(value.createdAt) || value.createdAt < 0 || value.createdAt > now
    || value.expiresAt !== value.createdAt + draftLifetimeMs) throw new TypeError('Invalid draft.');
  return Object.freeze({
    version: /** @type {const} */ (3),
    source,
    checkoutId: version >= 3 ? /** @type {string|null} */ (value.checkoutId) : null,
    createdAt: value.createdAt,
    expiresAt: value.expiresAt,
    contact: readBranch(value.contact, draftFieldTypes.contact),
    deliveryAddress: readBranch(value.deliveryAddress, draftFieldTypes.deliveryAddress),
    billingAddress: version < 2 ? null
      : readBranch(value.billingAddress, draftFieldTypes.billingAddress),
    billingSameAsDelivery: version < 2 ? true
      : /** @type {boolean} */ (value.billingSameAsDelivery),
  });
}

export default function createCheckoutDraftService({
  getStorage = () => window.sessionStorage, now = () => Date.now(),
} = {}) {
  /** @param {'local'|'dummyjson'} source */
  function clear(source) {
    if (!validSource(source)) return { status: 'invalid-data' };
    try {
      const storage = getStorage();
      if (!storage) return { status: 'storage-unavailable' };
      storage.removeItem(keyFor(source));
      storage.removeItem(keyFor(source, 2));
      storage.removeItem(keyFor(source, 1));
      return { status: 'success' };
    } catch { return { status: 'storage-error' }; }
  }
  /** @param {'local'|'dummyjson'} source */
  function read(source) {
    if (!validSource(source)) return { status: 'invalid-data', data: null };
    let raw;
    let version = 3;
    try {
      const storage = getStorage();
      if (!storage) return { status: 'storage-unavailable', data: null };
      raw = storage.getItem(keyFor(source));
      if (raw === null) {
        version = 2;
        raw = storage.getItem(keyFor(source, version));
      }
      if (raw === null && version === 2) {
        version = 1;
        raw = storage.getItem(keyFor(source, version));
      }
    } catch { return { status: 'storage-error', data: null }; }
    if (raw === null) return { status: 'empty', data: null };
    let data;
    try {
      if (new TextEncoder().encode(raw).length > MAX_CHECKOUT_DRAFT_BYTES) throw new TypeError('Invalid draft.');
      data = validate(JSON.parse(raw), source, now(), version);
    } catch {
      const removal = clear(source);
      return { status: removal.status === 'success' ? 'invalid-data' : removal.status, data: null };
    }
    if (data.expiresAt <= now()) {
      const removal = clear(source);
      return { status: removal.status === 'success' ? 'expired' : removal.status, data: null };
    }
    return { status: 'success', data };
  }
  /** @param {'local'|'dummyjson'} source @param {CheckoutDraft} value */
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
