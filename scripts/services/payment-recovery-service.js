import {
  PAYMENT_UUID_V4_PATTERN as uuid, MAX_PAYMENT_RECOVERY_CHARACTERS,
} from '../constants/payment-constants.js';
import { isProductSource } from '../config/product-sources.js';
import { isRecord } from '../forms/validation.js';
import { cartIdentity } from '../selectors/cart-selectors.js';

/** @typedef {import('../models/payment').PaymentRecoverySnapshot} Snapshot */
/** @typedef {import('../models/payment').PaymentRecoveryTicket} Ticket */
/** @typedef {import('../models/payment').PaymentRecoveryStatus} Status */
/** @typedef {import('../models/commerce').CartItem} Line */

/** @param {unknown} lines @returns {lines is readonly Line[]} */
export function validPurchasedLines(lines) {
  return Array.isArray(lines) && lines.length > 0 && lines.length <= 100
    && lines.every((line) => isRecord(line)
      && Reflect.ownKeys(line).length === (line.variantId === undefined ? 2 : 3)
      && typeof line.productId === 'string' && line.productId.length > 0 && line.productId.length <= 200
      && line.productId === line.productId.trim() && !/\p{Cc}/u.test(line.productId)
      && Number.isSafeInteger(line.quantity) && typeof line.quantity === 'number' && line.quantity > 0
      && (line.variantId === undefined || (typeof line.variantId === 'string'
        && /^[A-Za-z0-9_-]{1,80}$/.test(line.variantId))))
    && new Set(lines.map((line) => (
      cartIdentity(line.productId, line.variantId)
    ))).size === lines.length;
}

/** @param {{source: import('../models/product').ProductSource, customerId: string,
 * isCurrent: () => boolean,
 * getStorage?: () => Pick<Storage, 'getItem'|'setItem'|'removeItem'> | null | undefined}} options
 * @returns {import('../models/payment').PaymentRecoveryService} */
export default function createPaymentRecoveryService({
  source, customerId, isCurrent, getStorage = () => window.localStorage,
}) {
  if (!isProductSource(source) || !uuid.test(customerId) || typeof isCurrent !== 'function') {
    throw new TypeError('Verified customer recovery scope is required.');
  }
  const key = `product-discovery.payment-submission.v2.${source}.${customerId}`;
  /** @type {Snapshot} */
  let snapshot = Object.freeze({ ticket: null, durable: false, status: 'empty' });
  /** @param {Ticket|null} ticket @param {boolean} durable @param {Status} status */
  function record(ticket, durable, status) {
    snapshot = Object.freeze({ ticket, durable, status });
    return snapshot;
  }
  function hidden() {
    return Object.freeze({ ticket: null, durable: false, status: /** @type {const} */ ('unauthorized') });
  }
  function stored() {
    try {
      const storage = getStorage();
      if (!storage) return { status: /** @type {const} */ ('storage-unavailable'), raw: null };
      const raw = storage.getItem(key);
      return { storage, raw, status: raw === null ? /** @type {const} */ ('empty') : /** @type {const} */ ('success') };
    } catch { return { status: /** @type {const} */ ('storage-error'), raw: null }; }
  }
  /** @param {string} raw @returns {Ticket|null} */
  function decode(raw) {
    if (raw.length > MAX_PAYMENT_RECOVERY_CHARACTERS) return null;
    /** @type {unknown} */
    let value;
    try { value = JSON.parse(raw); } catch { return null; }
    if (!isRecord(value) || (value.version !== 2 && value.version !== 3)
      || Reflect.ownKeys(value).length !== (value.version === 3 ? 7 : 5)
      || value.source !== source || value.customerId !== customerId
      || typeof value.submissionId !== 'string' || !uuid.test(value.submissionId)
      || (value.version === 3 && (value.mode !== 'account-cart'
        || value.purchasedLines !== null
        || (value.cartRevision !== null && (typeof value.cartRevision !== 'number'
          || !Number.isSafeInteger(value.cartRevision) || value.cartRevision < 0
          || value.cartRevision > Number.MAX_SAFE_INTEGER - 2))))
      || (value.purchasedLines !== null && !validPurchasedLines(value.purchasedLines))) return null;
    return Object.freeze({
      version: value.version === 3 ? 3 : 2,
      source,
      customerId,
      submissionId: value.submissionId,
      purchasedLines: value.purchasedLines === null ? null
        : Object.freeze(value.purchasedLines.map((line) => Object.freeze({ ...line }))),
      ...(value.version === 3 ? {
        mode: /** @type {const} */ ('account-cart'),
        cartRevision: /** @type {number|null} */ (value.cartRevision),
      } : {}),
    });
  }
  function read() {
    if (!isCurrent()) return hidden();
    const saved = stored();
    if (snapshot.ticket && !snapshot.durable) return record(snapshot.ticket, false, saved.status);
    if (saved.raw !== null) {
      const parsed = decode(saved.raw);
      if (!parsed) return record(null, false, 'invalid-data');
      const ticket = snapshot.ticket && JSON.stringify(snapshot.ticket) === JSON.stringify(parsed)
        ? snapshot.ticket : parsed;
      return record(ticket, true, 'success');
    }
    return record(snapshot.ticket, snapshot.durable, saved.status);
  }
  /** @param {Ticket} ticket */
  function owns(ticket) {
    if (!isCurrent() || snapshot.ticket !== ticket
      || ticket.customerId !== customerId) return false;
    const saved = stored();
    if (saved.raw !== null) {
      const parsed = decode(saved.raw);
      return !!parsed && JSON.stringify(parsed) === JSON.stringify(ticket);
    }
    if (['storage-error', 'storage-unavailable'].includes(saved.status)) {
      record(ticket, snapshot.durable, saved.status);
    }
    return true;
  }
  /** @param {string} id @param {readonly Line[] | null} [lines]
   * @param {{mode: 'legacy'|'account-cart', cartRevision?: number|null}} [scope] */
  function remember(id, lines = null, scope = { mode: 'legacy' }) {
    if (!isCurrent()) return hidden();
    if (!uuid.test(id) || (lines !== null && !validPurchasedLines(lines))) {
      throw new TypeError('Invalid payment recovery provenance.');
    }
    if (!['legacy', 'account-cart'].includes(scope.mode)
      || (scope.cartRevision !== undefined && scope.cartRevision !== null
        && (!Number.isSafeInteger(scope.cartRevision) || scope.cartRevision < 0
          || scope.cartRevision > Number.MAX_SAFE_INTEGER - 2))) {
      throw new TypeError('Invalid payment recovery scope.');
    }
    const saved = stored();
    if (snapshot.ticket || saved.raw !== null) return read();
    const ticket = Object.freeze({
      version: scope.mode === 'account-cart' ? /** @type {const} */ (3) : /** @type {const} */ (2),
      source,
      customerId,
      submissionId: id,
      purchasedLines: scope.mode === 'account-cart' || lines === null ? null
        : Object.freeze(lines.map((line) => Object.freeze({ ...line }))),
      ...(scope.mode === 'account-cart' ? {
        mode: scope.mode, cartRevision: scope.cartRevision ?? null,
      } : {}),
    });
    const raw = JSON.stringify(ticket);
    if (raw.length > MAX_PAYMENT_RECOVERY_CHARACTERS) {
      throw new TypeError('Payment recovery provenance exceeds its storage bound.');
    }
    record(ticket, false, saved.status);
    if (saved.storage) {
      try {
        saved.storage.setItem(key, raw);
        if (saved.storage.getItem(key) !== raw) return record(ticket, false, 'superseded');
        record(ticket, true, 'success');
      } catch { record(ticket, false, 'storage-error'); }
    }
    return snapshot;
  }
  /** @param {Ticket} ticket @param {{allowMemoryOnly?: boolean}} [options] */
  function acknowledge(ticket, { allowMemoryOnly = false } = {}) {
    if (!isCurrent()) return hidden();
    if (!owns(ticket)) return record(snapshot.ticket, snapshot.durable, 'superseded');
    const saved = stored();
    if ((!saved.storage && (snapshot.durable || !allowMemoryOnly))
      || (saved.status === 'storage-error' && !allowMemoryOnly)) {
      return record(ticket, snapshot.durable, saved.status);
    }
    try {
      if (saved.raw !== null) saved.storage?.removeItem(key);
      return record(null, false, saved.storage ? 'empty' : saved.status);
    } catch { return record(ticket, snapshot.durable, 'storage-error'); }
  }
  return {
    read, peek: () => (isCurrent() ? snapshot : hidden()), owns, remember, acknowledge,
  };
}
