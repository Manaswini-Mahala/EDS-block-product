/* eslint-env es2021 */
import { isProductSource } from '../config/product-sources.js';
import {
  commercePolicy as policy, commerceKinds, commerceConflictCodes,
} from '../config/commerce.js';
import {
  exactCustomerObject as exact, isAccountId,
} from '../forms/customer-details-validation.js';
import { isVariantIdentifier } from '../selectors/product-variant-selectors.js';
import { cartIdentity } from '../selectors/cart-selectors.js';
import { deepFreeze } from './product-service.js';

export class CommerceValidationError extends Error {
  /** @param {string} code */
  constructor(code) {
    super('Commerce data is invalid.');
    this.code = code;
  }
}
/** @param {unknown} condition @param {string} [code] @returns {asserts condition} */
function requireContract(condition, code = 'COMMERCE_RESPONSE_INVALID') {
  if (!condition) throw new CommerceValidationError(code);
}
/** @param {unknown} value @param {number} [minimum] @param {number} [maximum]
 * @param {string} [code] */
function integer(value, minimum = 0, maximum = Number.MAX_SAFE_INTEGER, code = 'COMMERCE_RESPONSE_INVALID') {
  requireContract(typeof value === 'number' && Number.isSafeInteger(value)
    && value >= minimum && value <= maximum, code);
  return value;
}
/** @param {unknown} value @param {string} [code] */
export function validateCommerceId(value, code = 'INVALID_REQUEST') {
  requireContract(typeof value === 'string' && isAccountId(value.toLowerCase()), code);
  return value.toLowerCase();
}
/** @param {unknown} value @param {string} [code] */
function productId(value, code) {
  requireContract(typeof value === 'string' && value.length > 0
    && value.length <= policy.maximumProductIdLength && value === value.trim()
    && !value.split('').some((character) => (
      character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
    )), code);
  return value;
}
/** @param {Record<string, unknown>} value @param {string} [code] */
function reference(value, code) {
  requireContract(value.variantId === null || isVariantIdentifier(value.variantId), code);
  return { productId: productId(value.productId, code), variantId: value.variantId };
}
/** @template T @param {unknown} value @param {number} maximum
 * @param {(value: unknown) => T} parse @param {string} [code] @returns {T[]} */
function list(value, maximum, parse, code) {
  requireContract(Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype
    && value.length <= maximum && Reflect.ownKeys(value).length === value.length + 1
    && Array.from({ length: value.length }, (_, index) => (
      Object.getOwnPropertyDescriptor(value, String(index))
    )).every((descriptor) => descriptor?.enumerable && Object.hasOwn(descriptor, 'value')), code);
  return value.map(parse);
}
/** @param {import('../models/commerce').CustomerMerchandiseReference} value */
const identity = (value) => cartIdentity(value.productId, value.variantId ?? undefined);
/** @template T @param {readonly T[]} values @param {(value: T) => string} key */
function unique(values, key) {
  requireContract(new Set(values.map(key)).size === values.length);
}
/** @param {unknown} value */
export function validateCartInput(value) {
  requireContract(exact(value, ['productId', 'variantId', 'quantity']), 'INVALID_REQUEST');
  return deepFreeze({
    ...reference(value, 'INVALID_REQUEST'),
    quantity: integer(value.quantity, 1, Number.MAX_SAFE_INTEGER, 'INVALID_REQUEST'),
  });
}
/** @param {unknown} value */
export function validateQuantityInput(value) {
  requireContract(exact(value, ['quantity']), 'INVALID_REQUEST');
  return Object.freeze({
    quantity: integer(value.quantity, 1, Number.MAX_SAFE_INTEGER, 'INVALID_REQUEST'),
  });
}
/** @param {unknown} value */
export function validateWishlistInput(value) {
  requireContract(exact(value, ['productId']), 'INVALID_REQUEST');
  return Object.freeze({ productId: productId(value.productId, 'INVALID_REQUEST') });
}
/** @param {unknown} value */
export function validateGuestCartMergeInput(value) {
  requireContract(exact(value, ['items']), 'INVALID_REQUEST');
  const items = list(value.items, policy.maximumMergeEntries, validateCartInput, 'INVALID_REQUEST');
  requireContract(items.length > 0, 'INVALID_REQUEST');
  return deepFreeze({ items });
}
/** @param {unknown} value @param {boolean} [snapshot]
 * @returns {import('../models/commerce').CustomerCartReceiptEntry} */
function cartEntry(value, snapshot = false) {
  requireContract(exact(value, [
    'entryId', 'productId', 'variantId', 'quantity',
    ...(snapshot || (value !== null && typeof value === 'object'
      && Object.hasOwn(value, 'reservedQuantity')) ? ['reservedQuantity'] : []),
  ]));
  requireContract(isAccountId(value.entryId));
  const quantity = integer(value.quantity, 1, policy.maximumQuantity);
  return {
    entryId: value.entryId,
    ...reference(value),
    quantity,
    ...(Object.hasOwn(value, 'reservedQuantity')
      ? { reservedQuantity: integer(value.reservedQuantity, 0, quantity) } : {}),
  };
}
/** @param {unknown} value */
function wishlistEntry(value) {
  requireContract(exact(value, ['entryId', 'productId', 'addedAt']) && isAccountId(value.entryId));
  return {
    entryId: value.entryId,
    productId: productId(value.productId),
    addedAt: integer(value.addedAt),
  };
}
/** @param {unknown} value */
function savedEntry(value) {
  requireContract(exact(value, ['entryId', 'productId', 'variantId']) && isAccountId(value.entryId));
  return { entryId: value.entryId, ...reference(value) };
}
/** @param {unknown} value @param {import('../models/product').ProductSource} source
 * @returns {import('../models/commerce').CustomerCommerceSnapshot} */
export function validateCommerceSnapshot(value, source) {
  requireContract(isProductSource(source)
    && exact(value, ['source', 'revision', 'cart', 'wishlist', 'savedForLater'])
    && value.source === source);
  const cart = list(value.cart, policy.maximumCartEntries, (entry) => {
    const parsed = cartEntry(entry, true);
    requireContract(parsed.reservedQuantity !== undefined);
    return { ...parsed, reservedQuantity: parsed.reservedQuantity };
  });
  const wishlist = list(value.wishlist, policy.maximumWishlistEntries, wishlistEntry);
  const savedForLater = list(value.savedForLater, policy.maximumSavedEntries, savedEntry);
  unique(cart, (entry) => entry.entryId);
  unique(cart, identity);
  unique(wishlist, (entry) => entry.entryId);
  unique(wishlist, (entry) => entry.productId);
  unique(savedForLater, (entry) => entry.entryId);
  unique(savedForLater, identity);
  const cartIdentities = new Set(cart.map(identity));
  requireContract(savedForLater.every((entry) => !cartIdentities.has(identity(entry)))
    && cart.reduce((sum, entry) => sum + entry.quantity, 0) <= policy.maximumCartQuantity);
  return deepFreeze({
    source, revision: integer(value.revision), cart, wishlist, savedForLater,
  });
}
/** @param {unknown} value @param {import('../models/product').ProductSource} source */
export function readCommerceRevisionTag(value, source) {
  requireContract(isProductSource(source) && typeof value === 'string');
  const match = new RegExp(`^"commerce-${source}-(0|[1-9][0-9]*)"$`).exec(value);
  requireContract(match !== null);
  return integer(Number(match[1]));
}
/** @param {unknown} value @returns {import('../models/commerce').CustomerCommerceKind} */
function kind(value) {
  const result = commerceKinds.find((candidate) => candidate === value);
  requireContract(result !== undefined);
  return result;
}
/** @param {unknown} value */
function warning(value) {
  requireContract(exact(value, ['productId', 'variantId', 'code'])
    && value.code === 'STOCK_UNVERIFIED');
  return { ...reference(value), code: /** @type {const} */ ('STOCK_UNVERIFIED') };
}
/** @param {unknown} value */
function receiptItem(value) {
  requireContract(exact(value, [
    'productId', 'variantId', 'addedQuantity', 'previousQuantity', 'resultingQuantity',
  ]));
  const addedQuantity = integer(value.addedQuantity, 1, policy.maximumQuantity);
  const previousQuantity = integer(value.previousQuantity, 0, policy.maximumQuantity);
  const resultingQuantity = integer(value.resultingQuantity, 1, policy.maximumQuantity);
  requireContract(addedQuantity + previousQuantity === resultingQuantity);
  return {
    ...reference(value), addedQuantity, previousQuantity, resultingQuantity,
  };
}
/** @param {unknown} value @returns {import('../models/commerce').CustomerCommerceConflict} */
function conflict(value) {
  const reserved = value !== null && typeof value === 'object'
    && Object.hasOwn(value, 'reservedQuantity');
  requireContract(exact(value, [
    'productId', 'variantId', 'code', 'requestedQuantity', 'existingQuantity',
    'proposedQuantity', 'availableQuantity', ...(reserved ? ['reservedQuantity'] : []),
  ]) && commerceConflictCodes.some((code) => code === value.code));
  const held = value.code === 'CART_QUANTITY_RESERVED';
  requireContract(reserved === held);
  const existingQuantity = integer(value.existingQuantity, 0, policy.maximumQuantity);
  const proposed = value.proposedQuantity;
  const maximumProposed = BigInt(Number.MAX_SAFE_INTEGER) * BigInt(policy.maximumMergeEntries)
    + BigInt(policy.maximumQuantity);
  requireContract(typeof proposed === 'string' && proposed.length <= String(maximumProposed).length
    && /^(0|[1-9][0-9]*)$/.test(proposed) && BigInt(proposed) <= maximumProposed);
  const { code } = value;
  requireContract(code === 'MERCHANDISE_UNAVAILABLE' || code === 'QUANTITY_LIMIT'
    || code === 'STOCK_INSUFFICIENT' || code === 'ENTRY_LIMIT' || code === 'CART_QUANTITY_RESERVED');
  return {
    ...reference(value),
    code,
    existingQuantity,
    proposedQuantity: proposed,
    requestedQuantity: integer(value.requestedQuantity, held ? 0 : 1),
    availableQuantity: value.availableQuantity === null ? null : integer(value.availableQuantity),
    ...(held ? { reservedQuantity: integer(value.reservedQuantity, 1, existingQuantity) } : {}),
  };
}
/** @param {unknown} value @param {string} operationId @param {number} revision
 * @returns {import('../models/commerce').CustomerRejectedReceipt} */
function rejectedReceipt(value, operationId, revision) {
  requireContract(exact(value, ['code', 'operationId', 'revision', 'conflicts', 'warnings'])
    && (value.code === 'COMMERCE_CONFLICT' || value.code === 'COMMERCE_REVISION_CONFLICT')
    && value.operationId === operationId && value.revision === revision);
  const conflicts = list(value.conflicts, policy.maximumMergeEntries, conflict);
  const warnings = list(value.warnings, policy.maximumMergeEntries, warning);
  requireContract(value.code === 'COMMERCE_REVISION_CONFLICT'
    ? conflicts.length === 0 && warnings.length === 0 : conflicts.length > 0);
  unique(warnings, identity);
  return {
    code: value.code, operationId, revision, conflicts, warnings,
  };
}
/** @param {unknown} value @param {string} operationId @param {number} revision
 * @param {200 | 201} status
 * @param {import('../models/commerce').CustomerCommerceKind} [expectedKind]
 * @returns {import('../models/commerce').CustomerCommittedReceipt} */
function committedReceipt(value, operationId, revision, status, expectedKind) {
  requireContract(exact(value, ['operation', 'entry', 'items', 'warnings'])
    && exact(value.operation, ['operationId', 'kind', 'outcome', 'revision'])
    && value.operation.operationId === operationId && value.operation.outcome === 'committed'
    && value.operation.revision === revision);
  const operationKind = kind(value.operation.kind);
  requireContract(expectedKind === undefined || expectedKind === operationKind);
  requireContract(!['cart-remove', 'wishlist-remove', 'saved-remove'].includes(operationKind)
    && (status !== 201 || operationKind === 'cart-add' || operationKind === 'wishlist-add'));
  let entry = null;
  if (operationKind === 'wishlist-add') entry = wishlistEntry(value.entry);
  else if (operationKind === 'save') entry = savedEntry(value.entry);
  else if (operationKind !== 'merge') entry = cartEntry(value.entry);
  requireContract(operationKind !== 'merge' || value.entry === null);
  const items = list(value.items, policy.maximumMergeEntries, receiptItem);
  const warnings = list(value.warnings, policy.maximumMergeEntries, warning);
  unique(items, identity);
  unique(warnings, identity);
  requireContract(warnings.every((item) => (
    items.some((added) => identity(added) === identity(item))
  )));
  if (operationKind === 'merge') requireContract(items.length > 0);
  else if (operationKind === 'cart-add' || operationKind === 'restore') {
    requireContract(items.length === 1);
  } else if (operationKind === 'cart-update') requireContract(items.length <= 1);
  else requireContract(items.length === 0 && warnings.length === 0);
  if (entry && 'quantity' in entry && items.length) {
    requireContract(items.length === 1 && identity(items[0]) === identity(entry)
      && items[0].resultingQuantity === entry.quantity);
  }
  return {
    operation: {
      operationId, kind: operationKind, outcome: 'committed', revision,
    },
    entry,
    items,
    warnings,
  };
}
/** @param {unknown} value @param {string} operationId
 * @param {import('../models/commerce').CustomerCommerceKind} [expectedKind]
 * @returns {import('../models/commerce').CustomerCommerceReceipt} */
export function validateCommerceReceipt(value, operationId, expectedKind) {
  requireContract(isAccountId(operationId) && exact(value, ['status', 'revision', 'body']));
  requireContract(expectedKind === undefined || commerceKinds.includes(expectedKind));
  const revision = integer(value.revision);
  requireContract(new TextEncoder().encode(JSON.stringify(value)).length
    <= policy.maximumReceiptBytes);
  if (value.status === 204) {
    requireContract(value.body === null && (expectedKind === undefined
      || ['cart-remove', 'wishlist-remove', 'saved-remove'].includes(expectedKind)));
    return deepFreeze({ status: 204, revision, body: null });
  }

  if (value.status === 409) {
    return deepFreeze({
      status: 409, revision, body: rejectedReceipt(value.body, operationId, revision),
    });
  }
  requireContract(value.status === 200 || value.status === 201);
  return deepFreeze({
    status: value.status,
    revision,
    body: committedReceipt(value.body, operationId, revision, value.status, expectedKind),
  });
}

/** @param {import('../models/commerce').CommerceMutationCommand} command
   * @param {import('../models/commerce').CustomerCommerceResult} receipt
   * @param {string} operationId @param {import('../models/product').ProductSource} source
   * @param {number | null} revision */
export function validateCommandReceipt(command, receipt, operationId, source, revision) {
  requireContract(
    receipt.operationId === operationId && receipt.source === source,
    'COMMERCE_RECOVERY_MISMATCH',
  );
  if (receipt.status === 409) {
    requireContract(command.kind === 'merge'
      || receipt.body.code === 'COMMERCE_REVISION_CONFLICT'
      || receipt.revision === revision, 'COMMERCE_RECOVERY_MISMATCH');
    return receipt;
  }
  requireContract(
    command.kind === 'merge' || (revision !== null
      && receipt.revision >= revision && receipt.revision <= revision + 1),
    'COMMERCE_RECOVERY_MISMATCH',
  );
  if (receipt.status === 204) {
    requireContract(
      ['cart-remove', 'wishlist-remove', 'saved-remove'].includes(command.kind),
      'COMMERCE_RECOVERY_MISMATCH',
    );
    requireContract(
      revision !== null && receipt.revision === revision + 1,
      'COMMERCE_RECOVERY_MISMATCH',
    );
    return receipt;
  }
  requireContract(receipt.body.operation.kind === command.kind
      && receipt.body.operation.operationId === operationId
      && receipt.body.operation.revision === receipt.revision, 'COMMERCE_RECOVERY_MISMATCH');
  const { entry, items } = receipt.body;
  if (command.kind === 'cart-add' || command.kind === 'wishlist-add') {
    requireContract(entry?.productId === command.input.productId, 'COMMERCE_RECOVERY_MISMATCH');
  }
  if (command.kind === 'cart-add') {
    requireContract(
      items[0]?.addedQuantity === command.input.quantity
        && entry && 'variantId' in entry
        && (entry.variantId === null || entry.variantId === command.input.variantId),
      'COMMERCE_RECOVERY_MISMATCH',
    );
  }
  if (command.kind === 'cart-update') {
    requireContract(entry?.entryId === command.entryId && entry && 'quantity' in entry
        && entry.quantity === command.input.quantity, 'COMMERCE_RECOVERY_MISMATCH');
  }
  if (command.kind === 'restore') {
    requireContract(items.length === 1 && items[0].addedQuantity === 1, 'COMMERCE_RECOVERY_MISMATCH');
  }
  if (command.kind !== 'merge') return receipt;
  requireContract(receipt.status === 200 && items.length > 0, 'COMMERCE_RECOVERY_MISMATCH');
  const productIds = new Set(command.input.items.map((item) => item.productId));
  requireContract(items.every((item) => productIds.has(item.productId)), 'COMMERCE_RECOVERY_MISMATCH');
  productIds.forEach((requestedProductId) => {
    const original = command.input.items.filter((item) => item.productId === requestedProductId);
    const added = items.filter((item) => item.productId === requestedProductId);
    requireContract(original.reduce((sum, item) => sum + item.quantity, 0)
        === added.reduce((sum, item) => sum + item.addedQuantity, 0), 'COMMERCE_RECOVERY_MISMATCH');
    const explicit = added.filter((item) => item.variantId !== null);
    explicit.forEach((item) => {
      requireContract(
        item.addedQuantity === original.filter((input) => input.variantId === item.variantId)
          .reduce((sum, input) => sum + input.quantity, 0),
        'COMMERCE_RECOVERY_MISMATCH',
      );
    });
    const defaults = original.filter((input) => !explicit.some(
      (item) => item.variantId === input.variantId,
    ));
    const unmatched = new Set(defaults.filter((item) => item.variantId !== null)
      .map((item) => item.variantId));
    requireContract(unmatched.size <= 1
        && (added.find((item) => item.variantId === null)?.addedQuantity ?? 0)
          === defaults.reduce((sum, item) => sum + item.quantity, 0), 'COMMERCE_RECOVERY_MISMATCH');
  });
  return receipt;
}
