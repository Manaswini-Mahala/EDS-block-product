import createEventBus from './event-bus.js';
import { isProductSource } from '../config/product-sources.js';
import { shippingMethods } from '../config/checkout.js';
import { DISCOVERY_FILTER_KEYS as filterKeys } from '../constants/product-constants.js';
import {
  authStatuses, authOperations, authPhases, authReasons,
} from '../config/auth.js';
import { isReturnStatus } from '../config/returns.js';
import { isAccountId } from '../forms/customer-details-validation.js';

/** @typedef {import('./application-events.types').ApplicationEvents} ApplicationEvents */

export const APPLICATION_EVENTS = Object.freeze({
  FILTER_REQUESTED: 'discovery.filter.requested',
  COMPARISON_REQUESTED: 'discovery.comparison.requested',
  FILTER_STATUS_CHANGED: 'discovery.filter.status.changed',
  FILTERS_CHANGED: 'discovery.filters.changed',
  CART_CHANGED: 'cart.changed',
  SHIPPING_CHANGED: 'checkout.shipping.changed',
  PAYMENT_STATE_CHANGED: 'payment.state.changed',
  AUTH_STATE_CHANGED: 'auth.state.changed',
  AUTH_OPERATION_CHANGED: 'auth.operation.changed',
  AUTH_RECONCILIATION_REQUESTED: 'auth.reconciliation.requested',
  ACCOUNT_PROFILE_CHANGED: 'account.profile.changed',
  ACCOUNT_ADDRESSES_CHANGED: 'account.addresses.changed',
  RETURN_CREATED: 'return.created',
  RETURN_STATUS_CHANGED: 'return.status.changed',
});

/** @type {readonly import('../models/payment').PaymentStatus[]} */
const paymentStatuses = Object.freeze([
  'idle', 'processing', 'successful', 'failed', 'timed_out', 'unknown',
]);

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return value !== null && typeof value === 'object'
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

/** @param {Record<string, unknown>} value @param {readonly string[]} keys */
function exactKeys(value, keys) {
  const ownKeys = Reflect.ownKeys(value);
  return ownKeys.length === keys.length && keys.every((key) => (
    Object.getOwnPropertyDescriptor(value, key)?.enumerable === true
    && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value')
  ));
}

/** @param {unknown} value @returns {value is string} */
function isIdentifier(value) {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value);
}

/** @param {unknown} value @returns {value is ApplicationEvents['discovery.filter.requested']} */
function filterRequested(value) {
  return isRecord(value)
    && ((exactKeys(value, ['scopeId', 'action', 'triggerId']) && value.action === 'open'
      && isIdentifier(value.scopeId) && isIdentifier(value.triggerId))
    || (exactKeys(value, ['scopeId', 'action']) && value.action === 'status'
      && isIdentifier(value.scopeId)));
}

/** @param {unknown} value
 * @returns {value is ApplicationEvents['discovery.comparison.requested']} */
function comparisonRequested(value) {
  return isRecord(value) && exactKeys(value, ['scopeId', 'triggerId'])
    && isIdentifier(value.scopeId) && isIdentifier(value.triggerId);
}

/** @param {unknown} value
 * @returns {value is ApplicationEvents['discovery.filter.status.changed']} */
function filterStatusChanged(value) {
  return isRecord(value) && exactKeys(value, ['scopeId', 'count', 'available', 'dialogId'])
    && isIdentifier(value.scopeId) && isIdentifier(value.dialogId)
    && typeof value.count === 'number' && Number.isSafeInteger(value.count) && value.count >= 0
    && typeof value.available === 'boolean';
}

/** @param {unknown} value @returns {value is ApplicationEvents['discovery.filters.changed']} */
function filtersChanged(value) {
  return isRecord(value) && exactKeys(value, ['source', 'changedKeys'])
    && isProductSource(value.source) && Array.isArray(value.changedKeys)
    && value.changedKeys.length > 0 && value.changedKeys.length <= filterKeys.length
    && new Set(value.changedKeys).size === value.changedKeys.length
    && value.changedKeys.every((key) => filterKeys.some((field) => field === key));
}

/** @param {unknown} value @returns {value is ApplicationEvents['cart.changed']} */
function cartChanged(value) {
  return isRecord(value) && exactKeys(value, ['source']) && isProductSource(value.source);
}

/** @param {unknown} value @returns {value is ApplicationEvents['checkout.shipping.changed']} */
function shippingChanged(value) {
  return isRecord(value) && exactKeys(value, ['source', 'methodId'])
    && isProductSource(value.source)
    && shippingMethods.some((method) => method.id === value.methodId);
}

/** @param {unknown} value @returns {value is ApplicationEvents['payment.state.changed']} */
function paymentChanged(value) {
  return isRecord(value) && exactKeys(value, ['source', 'status'])
    && isProductSource(value.source) && paymentStatuses.some((status) => status === value.status);
}

/** @param {unknown} value @returns {value is ApplicationEvents['auth.state.changed']} */
function authStateChanged(value) {
  return isRecord(value) && exactKeys(value, ['revision', 'status', 'reason'])
    && Number.isSafeInteger(value.revision) && typeof value.revision === 'number' && value.revision > 0
    && typeof value.status === 'string' && authStatuses.includes(value.status)
    && typeof value.reason === 'string' && authReasons.includes(value.reason);
}

/** @param {unknown} value @returns {value is ApplicationEvents['auth.operation.changed']} */
function authOperationChanged(value) {
  return isRecord(value) && exactKeys(value, ['revision', 'operation', 'phase'])
    && Number.isSafeInteger(value.revision) && typeof value.revision === 'number' && value.revision > 0
    && typeof value.operation === 'string' && authOperations.includes(value.operation)
    && typeof value.phase === 'string' && value.phase !== 'idle' && authPhases.includes(value.phase);
}

/** @param {unknown} value
 * @returns {value is ApplicationEvents['auth.reconciliation.requested']} */
function authReconciliationRequested(value) {
  return isRecord(value) && exactKeys(value, ['reason']) && value.reason === 'payment';
}

/** @param {unknown} value @returns {value is {revision: number}} */
function accountChanged(value) {
  return isRecord(value) && exactKeys(value, ['revision'])
    && typeof value.revision === 'number' && Number.isSafeInteger(value.revision) && value.revision > 0;
}

/** @param {unknown} value @returns {value is ApplicationEvents['return.created']} */
function returnChanged(value) {
  return isRecord(value) && exactKeys(value, ['revision', 'returnId', 'orderId', 'status'])
    && typeof value.revision === 'number' && Number.isSafeInteger(value.revision) && value.revision > 0
    && isAccountId(value.returnId) && isAccountId(value.orderId) && isReturnStatus(value.status);
}

/** @type {import('./event-bus.types').EventValidators<ApplicationEvents>} */
export const applicationEventValidators = Object.freeze({
  [APPLICATION_EVENTS.RETURN_CREATED]: returnChanged,
  [APPLICATION_EVENTS.RETURN_STATUS_CHANGED]: returnChanged,
  [APPLICATION_EVENTS.ACCOUNT_PROFILE_CHANGED]: accountChanged,
  [APPLICATION_EVENTS.ACCOUNT_ADDRESSES_CHANGED]: accountChanged,
  [APPLICATION_EVENTS.AUTH_RECONCILIATION_REQUESTED]: authReconciliationRequested,
  [APPLICATION_EVENTS.FILTER_REQUESTED]: filterRequested,
  [APPLICATION_EVENTS.COMPARISON_REQUESTED]: comparisonRequested,
  [APPLICATION_EVENTS.FILTER_STATUS_CHANGED]: filterStatusChanged,
  [APPLICATION_EVENTS.FILTERS_CHANGED]: filtersChanged,
  [APPLICATION_EVENTS.CART_CHANGED]: cartChanged,
  [APPLICATION_EVENTS.SHIPPING_CHANGED]: shippingChanged,
  [APPLICATION_EVENTS.PAYMENT_STATE_CHANGED]: paymentChanged,
  [APPLICATION_EVENTS.AUTH_STATE_CHANGED]: authStateChanged,
  [APPLICATION_EVENTS.AUTH_OPERATION_CHANGED]: authOperationChanged,
});

export const applicationEvents = createEventBus({ validators: applicationEventValidators });
