/* eslint-env es2021 */
import customerHttp from './customer-http.js';

export const commercePolicy = Object.freeze({
  maximumRecoveryTickets: 8,
  maximumRecoveryTicketBytes: 40960,
  maximumRecoveryRegistryBytes: 262144,
  maximumCartEntries: 100,
  maximumQuantity: 1000,
  maximumCartQuantity: 10000,
  maximumWishlistEntries: 200,
  maximumSavedEntries: 100,
  maximumMergeEntries: 100,
  maximumProductIdLength: 100,
  maximumMutationBytes: 16384,
  maximumMergeBytes: 32768,
  maximumResponseBytes: 131072,
  maximumReceiptBytes: 65536,
});

const developmentOrigin = globalThis.location?.origin;
export const commerceLifecycleEnabled = developmentOrigin === 'http://localhost:3000'
  || developmentOrigin === 'http://localhost:4191';
export const commerceRecoveryKey = 'product-discovery.commerce-recovery.v1';

export const commerceMessages = Object.freeze({
  loginRequired: 'Please log in to add items to your wishlist.',
  accountDisabled: 'Account wishlist is not available yet. Your wishlist has not changed.',
  actionFailed: 'Unable to update your items',
  unavailable: 'Commerce is unavailable. Please try again when access is restored.',
  inputInvalid: 'Check this item\'s quantity and availability.',
  stockExceeded: 'Cart quantity exceeds product stock.',
  busy: 'Another commerce operation or tab is busy. Please wait and try again.',
  unresolved: 'An earlier operation needs recovery before another change can be made.',
  storage: 'Recovery storage is unavailable. No new account operation can be admitted.',
  reserved: 'Reserved quantities cannot be removed or saved for later. Keep at least the reserved quantity.',
  staleEntry: 'This item has changed. Refresh your items before trying again.',
  guestOnly: 'This browser-only action is not available for account items.',
  loading: 'Loading your account items...',
  blocked: 'Commerce access is not verified. Your items cannot be changed.',
  pending: 'Updating your items...',
  uncertain: 'The outcome is not confirmed. Recover the original operation; do not submit it again.',
  rejectedMerge: 'Your guest Cart was not merged. Review the conflict before explicitly trying again.',
  cleanup: 'The merge committed, but guest Cart reconciliation still needs attention.',
  refreshFailed: 'The operation committed, but your account items could not be refreshed.',
  sessionOnly: ' Changes are available in this session only.',
  refreshSuffix: ' Your account items need a refresh before another change.',
  recover: 'Recover operation',
  refresh: 'Refresh account items',
  retryMerge: 'Try guest Cart merge again',
  wishlistAdded: 'Added to wishlist.',
  wishlistRemoved: 'Removed from wishlist.',
});

/** @param {string | null} code */
export function commerceFailureMessage(code) {
  if (code === 'COMMERCE_WISHLIST_LOGIN_REQUIRED') return commerceMessages.loginRequired;
  if (code === 'COMMERCE_ACCOUNT_DISABLED') return commerceMessages.accountDisabled;
  if (code === 'COMMERCE_INPUT_INVALID') return commerceMessages.inputInvalid;
  if (code === 'COMMERCE_STOCK_EXCEEDED' || code === 'INSUFFICIENT_STOCK') return commerceMessages.stockExceeded;
  if (code === 'CART_QUANTITY_RESERVED') return commerceMessages.reserved;
  if (code === 'COMMERCE_ENTRY_STALE') return commerceMessages.staleEntry;
  if (code === 'COMMERCE_GUEST_ACTION_UNAVAILABLE') return commerceMessages.guestOnly;
  if (code?.includes('STORAGE')) return commerceMessages.storage;
  if (code?.startsWith('COMMERCE_RECOVERY_') || code === 'COMMERCE_NOT_READY') {
    return commerceMessages.unresolved;
  }
  if (code?.startsWith('COMMERCE_COORDINATION_') || code === 'COMMERCE_OPERATION_IN_PROGRESS') {
    return commerceMessages.busy;
  }
  if (code === 'COMMERCE_CONFLICT' || code === 'COMMERCE_REVISION_CONFLICT') {
    return commerceMessages.inputInvalid;
  }
  return commerceMessages.unavailable;
}

/** @param {'add' | 'quantity' | 'remove-cart' | 'remove-saved' | 'save' | 'restore'
 * | 'wishlist-add' | 'wishlist-remove'} kind @param {string} name @param {number} [quantity] */
export function commerceNotice(kind, name, quantity) {
  switch (kind) {
    case 'add': return { title: 'Added to cart', message: `${name} has been added to your cart.` };
    case 'quantity': return { title: 'Quantity updated', message: `${name} quantity updated to ${quantity}.` };
    case 'remove-cart': return { type: 'neutral', title: 'Item removed', message: `${name} has been removed from your cart.` };
    case 'remove-saved': return { type: 'neutral', title: 'Item removed', message: `${name} has been removed from your saved items.` };
    case 'save': return { title: 'Saved for later', message: `${name} has been saved for later.` };
    case 'restore': return { title: 'Moved to cart', message: `${name} has been moved back to your cart.` };
    case 'wishlist-add': return { title: commerceMessages.wishlistAdded, message: commerceMessages.wishlistAdded };
    case 'wishlist-remove': return { title: commerceMessages.wishlistRemoved, message: commerceMessages.wishlistRemoved };
    default: throw new TypeError('Invalid commerce notice.');
  }
}

/** @returns {import('../models/commerce').CommerceLifecycle} */
export function initialCommerceLifecycle() {
  return Object.freeze({
    mode: 'guest',
    status: 'idle',
    source: null,
    owner: null,
    backendRevision: null,
    stale: false,
    wishlistMetadata: Object.freeze(Object.create(null)),
    operation: null,
    failure: null,
    recoveryStatus: 'clear',
    blockReason: null,
  });
}
/** @type {readonly import('../models/commerce').CustomerCommerceKind[]} */
export const commerceKinds = Object.freeze([
  'cart-add', 'cart-update', 'cart-remove', 'wishlist-add', 'wishlist-remove',
  'save', 'restore', 'saved-remove', 'merge',
]);
export const commerceConflictCodes = Object.freeze([
  'MERCHANDISE_UNAVAILABLE', 'QUANTITY_LIMIT', 'STOCK_INSUFFICIENT',
  'ENTRY_LIMIT', 'CART_QUANTITY_RESERVED',
]);
export const commerceErrorCodes = Object.freeze([
  'INVALID_REQUEST', 'INVALID_JSON', 'INVALID_SESSION', 'FORBIDDEN', 'NOT_FOUND',
  'METHOD_NOT_ALLOWED', 'REQUEST_TOO_LARGE', 'JSON_REQUIRED', 'RATE_LIMITED',
  'IDEMPOTENCY_CONFLICT', 'COMMERCE_PRECONDITION_REQUIRED', 'INTERNAL_ERROR',
  'COMMERCE_CATALOGUE_UNAVAILABLE', 'COMMERCE_CLOCK_UNAVAILABLE',
  'COMMERCE_CAPACITY_UNAVAILABLE', 'COMMERCE_STORAGE_UNAVAILABLE',
  'COMMERCE_STORAGE_INVALID', 'COMMERCE_RESPONSE_TOO_LARGE',
  'CUSTOMER_STORAGE_UNAVAILABLE', 'SESSION_STORAGE_UNAVAILABLE', 'SESSION_CLOCK_UNAVAILABLE',
  'AUTH_CONTEXT_UNAVAILABLE', 'AUTH_CONTEXT_CAPACITY', 'AUTH_CHALLENGE_CAPACITY',
  'AUTH_REQUEST_CAPACITY', 'AUTH_LIMITER_UNAVAILABLE', 'AUTH_LIMITER_CAPACITY',
  'STORAGE_LIMIT_REACHED', 'STORAGE_UNAVAILABLE', 'STORAGE_STATE_UNAVAILABLE',
  'STORAGE_CONFIGURATION_UNSUPPORTED', 'STORAGE_CONFIGURATION_IMMUTABLE',
]);
export const commerceRetryableCodes = Object.freeze([
  'RATE_LIMITED', 'COMMERCE_CATALOGUE_UNAVAILABLE', 'COMMERCE_CAPACITY_UNAVAILABLE',
  'COMMERCE_STORAGE_UNAVAILABLE', 'CUSTOMER_STORAGE_UNAVAILABLE', 'SESSION_STORAGE_UNAVAILABLE',
  'AUTH_CONTEXT_CAPACITY', 'AUTH_CHALLENGE_CAPACITY', 'AUTH_REQUEST_CAPACITY',
  'AUTH_LIMITER_UNAVAILABLE', 'AUTH_LIMITER_CAPACITY', 'STORAGE_LIMIT_REACHED', 'STORAGE_UNAVAILABLE',
  'COMMERCE_TIMEOUT', 'COMMERCE_UNAVAILABLE',
]);

/** @param {string} origin */
export function resolveCommerceConfig(origin) {
  return customerHttp.allowedOrigins.includes(origin) ? customerHttp : null;
}
export default customerHttp;
