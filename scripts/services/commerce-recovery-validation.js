import { commercePolicy } from '../config/commerce.js';
import { isProductSource } from '../config/product-sources.js';
import { exactCustomerObject as exact, isAccountId } from '../forms/customer-details-validation.js';
import {
  validateCartInput, validateQuantityInput, validateWishlistInput, validateGuestCartMergeInput,
  CommerceValidationError,
} from './commerce-validation.js';
import { deepFreeze } from './product-service.js';
import { isRecord } from '../forms/validation.js';

const invalid = () => { throw new CommerceValidationError('COMMERCE_RECOVERY_INVALID'); };
/** @param {unknown} value */
function integer(value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) invalid();
}
/** @param {unknown} value @returns {import('../models/commerce').CommerceMutationCommand} */
function command(value) {
  if (!isRecord(value)) return invalid();
  switch (value.kind) {
    case 'merge':
      if (!exact(value, ['kind', 'input'])) return invalid();
      return { kind: value.kind, input: validateGuestCartMergeInput(value.input) };
    case 'cart-add':
      if (!exact(value, ['kind', 'input'])) return invalid();
      return { kind: value.kind, input: validateCartInput(value.input) };
    case 'cart-update':
      if (!exact(value, ['kind', 'input', 'entryId']) || !isAccountId(value.entryId)) return invalid();
      return {
        kind: value.kind, entryId: value.entryId, input: validateQuantityInput(value.input),
      };
    case 'wishlist-add':
      if (!exact(value, ['kind', 'input'])) return invalid();
      return { kind: value.kind, input: validateWishlistInput(value.input) };
    case 'cart-remove':
    case 'wishlist-remove':
    case 'save':
    case 'restore':
    case 'saved-remove':
      if (!exact(value, ['kind', 'entryId']) || !isAccountId(value.entryId)) return invalid();
      return { kind: value.kind, entryId: value.entryId };
    default: return invalid();
  }
}
/** @param {unknown} value @returns {import('../models/commerce').CommerceRecoveryTicket} */
export function validateRecoveryTicket(value) {
  if (!exact(value, ['customerId', 'source', 'operationId', 'originalRevision', 'command',
    'createdAt', 'phase', 'confirmedOutcome', 'guest'])
    || !isAccountId(value.customerId) || !isAccountId(value.operationId)
    || !isProductSource(value.source)) return invalid();
  integer(value.createdAt);
  const parsed = command(value.command);
  if (parsed.kind === 'merge' ? value.originalRevision !== null : value.originalRevision === null) {
    return invalid();
  }
  if (value.originalRevision !== null) integer(value.originalRevision);
  if (!['prepared', 'receipt-confirmed', 'cleanup-prepared', 'cleanup-confirmed'].includes(
    /** @type {string} */ (value.phase),
  ) || ![null, 'committed', 'rejected'].includes(
    /** @type {null | string} */ (value.confirmedOutcome),
  )) return invalid();
  if ((value.phase === 'prepared') !== (value.confirmedOutcome === null)) return invalid();
  let guest = null;
  if (parsed.kind === 'merge') {
    if (!exact(value.guest, ['cartFingerprint', 'cleanup'])
      || typeof value.guest.cartFingerprint !== 'string'
      || !/^[a-f0-9]{64}$/.test(value.guest.cartFingerprint)) return invalid();
    let cleanup = null;
    if (value.guest.cleanup !== null) {
      if (!exact(value.guest.cleanup, ['before', 'after'])
        || ![value.guest.cleanup.before, value.guest.cleanup.after].every(
          (item) => typeof item === 'string' && /^[a-f0-9]{64}$/.test(item),
        )) return invalid();
      cleanup = {
        before: String(value.guest.cleanup.before), after: String(value.guest.cleanup.after),
      };
    }
    if ((value.phase === 'cleanup-prepared' || value.phase === 'cleanup-confirmed')
      !== (cleanup !== null) || (cleanup && value.confirmedOutcome !== 'committed')) return invalid();
    guest = { cartFingerprint: value.guest.cartFingerprint, cleanup };
  } else if (value.guest !== null || String(value.phase).startsWith('cleanup-')) return invalid();
  const ticket = { ...value, command: parsed, guest };
  if (new TextEncoder().encode(JSON.stringify(ticket)).length
    > commercePolicy.maximumRecoveryTicketBytes) return invalid();
  return deepFreeze(/** @type {import('../models/commerce').CommerceRecoveryTicket} */ (ticket));
}
/** @param {string | null} raw
 * @returns {readonly import('../models/commerce').CommerceRecoveryTicket[]} */
export function decodeRecoveryRegistry(raw) {
  if (raw === null) return Object.freeze([]);
  if (raw.length > commercePolicy.maximumRecoveryRegistryBytes
    || new TextEncoder().encode(raw).length > commercePolicy.maximumRecoveryRegistryBytes) {
    return invalid();
  }
  let value;
  try { value = JSON.parse(raw); } catch { return invalid(); }
  if (!exact(value, ['version', 'tickets']) || value.version !== 1
    || !Array.isArray(value.tickets)
    || value.tickets.length > commercePolicy.maximumRecoveryTickets) {
    return invalid();
  }
  const tickets = value.tickets.map(validateRecoveryTicket);
  const owners = tickets.map((item) => `${item.source}:${item.customerId}`);
  const merges = tickets.filter((item) => item.command.kind === 'merge').map((item) => item.source);
  if (new Set(owners).size !== owners.length || new Set(merges).size !== merges.length
    || new Set(tickets.map((item) => item.operationId)).size !== tickets.length) return invalid();
  return Object.freeze(tickets);
}

/** Source-bound fingerprints; array order and JSON property order do not change meaning.
 * @param {import('../models/product').ProductSource} source @param {unknown} value */
export async function fingerprintGuest(source, value) {
  let visited = 0;
  /** @param {unknown} input @param {number} [depth] @returns {unknown} */
  function canonical(input, depth = 0) {
    visited += 1;
    if (depth > 32 || visited > commercePolicy.maximumRecoveryRegistryBytes
      || (typeof input === 'string' && input.length > commercePolicy.maximumRecoveryRegistryBytes)
      || (Array.isArray(input) && input.length > commercePolicy.maximumRecoveryRegistryBytes)) {
      throw new CommerceValidationError('COMMERCE_GUEST_DATA_TOO_LARGE');
    }
    if (Array.isArray(input)) {
      return input.map((item) => canonical(item, depth + 1)).sort((a, b) => {
        const first = JSON.stringify(a);
        const second = JSON.stringify(b);
        return first < second ? -1 : Number(first > second);
      });
    }
    if (input && typeof input === 'object') {
      const entries = Object.entries(input).sort(([a], [b]) => (a < b ? -1 : Number(a > b)));
      return Object.fromEntries(entries
        .map(([key, item]) => [key, canonical(item, depth + 1)]));
    }
    return input;
  }
  const data = new TextEncoder().encode(JSON.stringify([source, canonical(value)]));
  if (data.length > commercePolicy.maximumRecoveryRegistryBytes) {
    throw new CommerceValidationError('COMMERCE_GUEST_DATA_TOO_LARGE');
  }
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
