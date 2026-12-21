import { exactCustomerObject as exact, isAccountId, isAccountTimestamp } from '../forms/customer-details-validation.js';
import { returnLimits, isReturnStatus } from '../config/returns.js';

/** @param {unknown} value @returns {value is number} */
const integer = (value) => isAccountTimestamp(value);
/** @param {unknown} value @returns {value is number} */
const timestamp = (value) => integer(value) && Number.isFinite(new Date(value).getTime());
/** @param {unknown} value @returns {value is string} */
const identifier = (value) => typeof value === 'string' && /^[a-z][a-z0-9_]{0,99}$/.test(value);
/** @param {unknown} value @returns {value is import('../models/currency').Money['currency']} */
const currency = (value) => ['USD', 'INR', 'EUR', 'GBP'].some((code) => code === value);
/** @param {unknown} value @returns {value is
* import('../models/returns').RefundBreakdown['paymentCollection']} */
const collection = (value) => value === 'simulated_paid' || value === 'not_evidenced';
/** @param {unknown} value @param {number} maximum @returns {value is string} */
const text = (value, maximum) => typeof value === 'string' && value.length > 0 && value.length <= maximum && !/\p{Cc}/u.test(value);
/** @param {unknown} value @returns {value is string|null} */
const variant = (value) => value === null || text(value, 160);
/** @param {unknown} value @returns {value is string|null} */
export const validReturnComment = (value) => value === null || (typeof value === 'string'
  && value.length <= returnLimits.maximumCommentLength && Array.from(value).every((character) => {
  const code = character.charCodeAt(0);
  return code !== 127 && (code >= 32 || code === 9 || code === 10 || code === 13);
}));
/** @param {string} id @param {unknown} value */
const lineId = (id, value) => typeof value === 'string' && new RegExp(`^${id}:(0|[1-9][0-9]?)$`).test(value);
/** @param {unknown} value @returns {value is import('../models/returns').ReturnAttachment} */
export function validReturnAttachment(value) {
  return exact(value, ['name', 'kind', 'simulated']) && text(value.name, 100)
    && value.name.trim().length > 0 && !/[/\\]/.test(value.name)
    && (value.kind === 'image' || value.kind === 'document') && value.simulated === true;
}
/** @param {unknown} value @returns {value is import('../models/returns').RefundBreakdown} */
export function validRefundBreakdown(value) {
  if (!exact(value, ['currency', 'fractionDigits', 'subtotalMinor', 'discountMinor', 'taxMinor', 'shippingMinor',
    'merchandiseTotalMinor', 'totalMinor', 'paymentCollection', 'simulated']) || !currency(value.currency)
    || value.fractionDigits !== 2 || value.shippingMinor !== 0 || value.simulated !== true
      || !collection(value.paymentCollection)
    || !integer(value.subtotalMinor) || !integer(value.discountMinor) || !integer(value.taxMinor)
    || !integer(value.merchandiseTotalMinor) || !integer(value.totalMinor)
    || value.discountMinor > value.subtotalMinor) return false;
  return BigInt(value.subtotalMinor) - BigInt(value.discountMinor) + BigInt(value
    .taxMinor) === BigInt(value.merchandiseTotalMinor)
    && value.totalMinor === (value.paymentCollection === 'simulated_paid' ? value.merchandiseTotalMinor : 0);
}
/** @param {unknown} actual @param {unknown} expected */
function sameRefund(actual, expected) {
  return validRefundBreakdown(actual) && validRefundBreakdown(expected)
    && Object.entries(expected).every(([key, value]) => (
      Object.getOwnPropertyDescriptor(actual, key)?.value === value
    ));
}
/** @param {unknown} value @returns {value is import('../models/returns').ReturnedItem} */
function validReturnedItem(value) {
  if (!exact(value, ['lineId', 'quantity', 'reason', 'comment', 'productId', 'variantId', 'ranges', 'refund'])
    || typeof value.lineId !== 'string' || !integer(value.quantity) || value.quantity < 1
    || !(value.reason === '' || identifier(value.reason)) || !validReturnComment(value.comment)
    || !text(value.productId, 200) || !variant(value.variantId) || !validRefundBreakdown(value
    .refund)
    || !Array.isArray(value.ranges) || !value.ranges.length || value.ranges
    .length > returnLimits.maximumRequestsPerOrder + 1) return false;
  let last = 0;
  let quantity = 0n;
  return value.ranges.every((range) => {
    if (!exact(range, ['start', 'end']) || !integer(range.start) || !integer(range.end)
      || range.start < last || range.end <= range.start) return false;
    last = range.end; quantity += BigInt(range.end) - BigInt(range.start);
    return true;
  }) && quantity === BigInt(value.quantity);
}
/** @param {Record<string, unknown>} value */
function validRefundSelection(value) {
  const refund = value.estimatedRefund;
  const { items } = value;
  if (!isAccountId(value.orderId) || !timestamp(value.deliveredAt) || !timestamp(value
    .eligibleUntil)
    || value.eligibleUntil < value.deliveredAt || !validRefundBreakdown(refund)
    || !Array.isArray(items) || !items.length || items.length > returnLimits.maximumItems
    || !items.every(validReturnedItem)
    || !items.every((item) => lineId(String(value.orderId), item.lineId)
      && item.refund.currency === refund.currency && item.refund.paymentCollection === refund
      .paymentCollection)
    || new Set(items.map((item) => item.lineId)).size !== items.length) return false;
  const keys = /** @type {const} */ (['subtotalMinor', 'discountMinor', 'taxMinor', 'merchandiseTotalMinor', 'totalMinor']);
  return keys.every((key) => items.reduce(
    (sum, item) => sum + BigInt(item.refund[key]),
    0n,
  ) === BigInt(refund[key]));
}
/** @param {unknown} value @returns {value is import('../models/returns').ReturnPreview} */
export function validReturnPreview(value) {
  return exact(value, ['orderId', 'items', 'estimatedRefund', 'deliveredAt', 'eligibleUntil']) && validRefundSelection(value);
}
/** @param {unknown} value @returns {value is import('../models/returns').ReturnRequestSummary} */
export function validReturnRequestSummary(value) {
  return exact(value, ['returnId', 'returnReference', 'status', 'requestedAt']) && isAccountId(value.returnId)
    && value.returnReference === `RET-${value.returnId.replaceAll('-', '').toUpperCase()}`
    && isReturnStatus(value.status) && timestamp(value.requestedAt);
}
/** @type {Readonly<Record<import('../models/returns').ReturnStatus, readonly
* import('../models/returns').ReturnStatus[]>>} */
const transitions = Object.freeze({
  requested: ['approved', 'rejected'],
  approved: ['pickup_scheduled', 'rejected'],
  pickup_scheduled: ['item_received', 'rejected'],
  item_received: ['refund_processing'],
  refund_processing: ['completed'],
  completed: [],
  rejected: [],
});
/** @param {unknown} value @returns {value is import('../models/returns').ReturnDetails} */
export function validReturnDetails(value) {
  if (!exact(value, ['returnId', 'returnReference', 'orderId', 'orderReference', 'policyRevision', 'requestedAt',
    'deliveredAt', 'eligibleUntil', 'items', 'attachments', 'estimatedRefund', 'status', 'approvedRefund',
    'simulatedCompletedRefund', 'events']) || !validRefundSelection(value)
    || !validReturnRequestSummary({
      returnId: value.returnId,
      returnReference: value.returnReference,
      status: value.status,
      requestedAt: value.requestedAt,
    }) || !isAccountId(value.orderId)
    || value.orderReference !== `ORD-${value.orderId.replaceAll('-', '').slice(0, 12).toUpperCase()}`
    || !integer(value.policyRevision) || value.policyRevision < 1 || !timestamp(value.requestedAt)
    || !timestamp(value.deliveredAt) || !timestamp(value.eligibleUntil)
    || value.requestedAt < value.deliveredAt || value.requestedAt > value.eligibleUntil
    || !Array.isArray(value.items) || !value.items.every((item) => identifier(item.reason))
    || !Array.isArray(value.attachments) || value.attachments.length > returnLimits
    .maximumAttachments
    || !value.attachments.every(validReturnAttachment) || !Array.isArray(value.events)
    || !value.events.length || value.events.length > 7) return false;
  let last = value.requestedAt;
  /** @type {import('../models/returns').ReturnStatus | null} */
  let previous = null;
  let approved = false; let completed = false;
  if (!value.events.every((event, index) => {
    if (!exact(event, ['status', 'recordedAt']) || !isReturnStatus(event.status) || !timestamp(event.recordedAt)
      || event.recordedAt < last || (index === 0 && (event.status !== 'requested' || event.recordedAt !== value.requestedAt))
      || (previous !== null && !transitions[previous].includes(event.status))) return false;
    last = event.recordedAt; previous = event.status;
    approved ||= event.status === 'approved'; completed ||= event.status === 'completed';
    return true;
  }) || previous !== value.status) return false;
  return (approved ? sameRefund(value.approvedRefund, value.estimatedRefund)
    : value.approvedRefund === null)
    && (completed ? sameRefund(value.simulatedCompletedRefund, value.estimatedRefund)
      : value.simulatedCompletedRefund === null);
}
/** @param {unknown} value @returns {value is import('../models/returns').ReturnSubmission} */
export function validReturnSubmission(value) {
  return exact(value, ['idempotencyKey', 'return']) && isAccountId(value.idempotencyKey)
    && value.idempotencyKey === value.idempotencyKey.toLowerCase()
    && validReturnDetails(value.return);
}
/** @param {unknown} value @returns {value is import('../models/returns').ReturnEligibility} */
export function validReturnEligibility(value) {
  if (!exact(value, ['orderId', 'orderReference', 'eligible', 'reason', 'deliveredAt', 'eligibleUntil', 'products',
    'paymentCollection', 'currency', 'reasons']) || !isAccountId(value.orderId)
    || value.orderReference !== `ORD-${value.orderId.replaceAll('-', '').slice(0, 12).toUpperCase()}`
    || typeof value.eligible !== 'boolean' || (value.eligible ? value.reason !== null : !identifier(value.reason))
    || !currency(value.currency) || !(value.paymentCollection === null || collection(value
    .paymentCollection))
    || !((value.deliveredAt === null && value.eligibleUntil === null)
      || (timestamp(value.deliveredAt) && timestamp(value.eligibleUntil) && value
        .eligibleUntil >= value.deliveredAt))
    || (value.eligible && (value.deliveredAt === null || value.paymentCollection === null))
    || !Array.isArray(value.products) || !value.products.length || value.products
    .length > returnLimits.maximumItems
    || !Array.isArray(value.reasons) || !value.reasons.length || value.reasons.length > 100
    || !value.reasons.every(identifier) || new Set(value.reasons).size !== value.reasons
    .length) return false;
  return value.products.every((product, index) => exact(product, ['lineId', 'productId', 'variantId', 'name', 'image',
    'purchasedQuantity', 'reservedQuantity', 'remainingQuantity']) && product.lineId === `${value.orderId}:${index}`
    && text(product.productId, 200) && variant(product.variantId) && text(product.name, 500)
    && (product.image === null || (text(product.image, 2048) && /^https?:\/\//.test(product.image)))
    && integer(product.purchasedQuantity) && product.purchasedQuantity > 0 && integer(product
    .reservedQuantity)
    && integer(product.remainingQuantity) && product.reservedQuantity <= product.purchasedQuantity
    && product.remainingQuantity === product.purchasedQuantity - product.reservedQuantity)
    && new Set(value.products.map((product) => JSON.stringify([product.productId, product
      .variantId]))).size === value.products.length
    && (!value.eligible || value.products.some((product) => product.remainingQuantity > 0));
}
/** @param {unknown} value @returns {value is import('../models/returns').EligibleReturnSummary} */
function validEligibleSummary(value) {
  return exact(value, ['orderId', 'orderReference', 'deliveredAt', 'eligibleUntil', 'currency', 'paymentCollection', 'remainingQuantity'])
    && isAccountId(value.orderId) && value.orderReference === `ORD-${value.orderId.replaceAll('-', '').slice(0, 12).toUpperCase()}`
    && timestamp(value.deliveredAt) && timestamp(value.eligibleUntil) && value
    .eligibleUntil >= value.deliveredAt
    && currency(value.currency) && collection(value.paymentCollection) && integer(value
    .remainingQuantity) && value.remainingQuantity > 0;
}
/** @param {unknown} value @returns {value is import('../models/returns').ReturnHistorySummary} */
function validHistorySummary(value) {
  return exact(value, ['returnId', 'returnReference', 'orderId', 'requestedAt', 'status', 'estimatedRefund',
    'approvedRefund', 'simulatedCompletedRefund', 'quantity'])
    && validReturnRequestSummary({
      returnId: value.returnId,
      returnReference: value.returnReference,
      status: value.status,
      requestedAt: value.requestedAt,
    })
    && isAccountId(value.orderId) && integer(value.quantity) && value.quantity > 0
      && validRefundBreakdown(value.estimatedRefund)
    && (value.approvedRefund === null || sameRefund(value.approvedRefund, value.estimatedRefund))
    && (value.status === 'requested' ? value.approvedRefund === null : value.status === 'rejected' || value.approvedRefund !== null)
    && (value.status === 'completed' ? value.simulatedCompletedRefund !== null && value.approvedRefund !== null
      && sameRefund(value.simulatedCompletedRefund, value.estimatedRefund)
      : value.simulatedCompletedRefund === null);
}
/** @param {Record<string, unknown>} value @param {unknown} rows */
function validPage(value, rows) {
  return integer(value.total) && integer(value.page) && value.page > 0 && value
    .page <= returnLimits.maximumPage
    && integer(value.pageSize) && value.pageSize > 0 && value.pageSize <= returnLimits
    .maximumPageSize
    && Array.isArray(rows) && rows.length === Math.min(value.pageSize, Math.max(0, value
    .total - (value.page - 1) * value.pageSize));
}
/** @param {unknown} value @returns {value is import('../models/returns').EligibleReturnList} */
export function validEligibleReturnList(value) {
  return exact(value, ['orders', 'total', 'page', 'pageSize']) && validPage(value, value.orders)
    && Array.isArray(value.orders) && value.orders.every(validEligibleSummary)
    && new Set(value.orders.map((order) => order.orderId)).size === value.orders.length;
}
/** @param {unknown} value @returns {value is import('../models/returns').ReturnHistory} */
export function validReturnHistory(value) {
  return exact(value, ['returns', 'total', 'page', 'pageSize']) && validPage(value, value.returns)
    && Array.isArray(value.returns) && value.returns.every(validHistorySummary)
    && new Set(value.returns.map((item) => item.returnId)).size === value.returns.length;
}
/** @param {unknown} value @returns {value is import('../models/returns').OrderReturnSummary} */
export function validOrderReturnSummary(value) {
  return exact(value, ['eligible', 'reason', 'eligibleUntil', 'coverage', 'completedQuantity', 'pendingQuantity', 'requests'])
    && typeof value.eligible === 'boolean' && (value.eligible ? value.reason === null : identifier(value.reason))
    && (value.eligibleUntil === null || timestamp(value.eligibleUntil)) && (!value.eligible
      || value.eligibleUntil !== null)
    && ['none', 'partial', 'full'].includes(String(value.coverage)) && integer(value.completedQuantity) && integer(value.pendingQuantity)
    && (value.coverage === 'none' ? value.completedQuantity === 0 : value.completedQuantity > 0)
    && (value.coverage !== 'full' || value.pendingQuantity === 0)
    && Array.isArray(value.requests) && value.requests.length <= returnLimits
    .maximumRequestsPerOrder && value.requests.every(validReturnRequestSummary)
    && new Set(value.requests.map((request) => request.returnId)).size === value.requests.length
    && (value.requests.some((request) => request.status === 'completed') === (value.completedQuantity > 0))
    && (value.requests.some((request) => request.status !== 'completed' && request.status !== 'rejected') === (value.pendingQuantity > 0));
}
/** @param {unknown} value @returns {value is import('../models/returns').OrderReturnInfo} */
export function validOrderReturnInfo(value) {
  return exact(value, ['eligibility', 'coverage', 'completedQuantity', 'pendingQuantity', 'requests']) && validReturnEligibility(value.eligibility)
    && validOrderReturnSummary({
      eligible: value.eligibility.eligible,
      reason: value.eligibility.reason,
      eligibleUntil: value.eligibility.eligibleUntil,
      coverage: value.coverage,
      completedQuantity: value.completedQuantity,
      pendingQuantity: value.pendingQuantity,
      requests: value.requests,
    });
}
/** @param {unknown} input @param {boolean} [preview] @returns
* {import('../models/returns').ReturnInput} */
export function validateReturnInput(input, preview = false) {
  if (!exact(input, ['orderId', 'items', ...(!preview ? ['attachments'] : [])]) || !isAccountId(input.orderId)
    || !Array.isArray(input.items) || !input.items.length || input.items.length > returnLimits.maximumItems) throw new TypeError('Invalid return request.');
  const items = input.items.map((item) => {
    if (!exact(item, ['lineId', 'quantity', ...(!preview ? ['reason', 'comment'] : [])]) || !lineId(String(input.orderId), item.lineId)
      || !integer(item.quantity) || item.quantity < 1 || (!preview && (!identifier(item
      .reason) || !validReturnComment(item.comment)))) {
      throw new TypeError('Invalid returned item.');
    }
    return {
      lineId: String(item.lineId),
      quantity: item.quantity,
      reason: preview ? '' : String(item.reason),
      comment: typeof item.comment === 'string' ? item.comment.trim() : null,
    };
  }).sort((a, b) => a.lineId.localeCompare(b.lineId));
  const attachments = preview ? [] : input.attachments;
  if (new Set(items.map((item) => item.lineId)).size !== items.length || !Array.isArray(attachments)
    || attachments.length > returnLimits.maximumAttachments || !attachments.every(
    validReturnAttachment,
  )) {
    throw new TypeError('Invalid return selection or attachments.');
  }
  return {
    orderId: input.orderId,
    items,
    attachments: attachments.map((attachment) => ({
      name: attachment.name.trim(), kind: attachment.kind, simulated: true,
    })),
  };
}
