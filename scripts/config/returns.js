import { isAccountId } from '../forms/customer-details-validation.js';

export const returnPaths = Object.freeze({
  history: '/account/returns', request: '/account/return-request',
});

/** @type {readonly import('../models/returns').ReturnStep[]} */
export const returnSteps = Object.freeze([
  'select_order', 'select_products', 'return_details', 'refund_summary', 'review_submit',
]);
export const returnStatuses = Object.freeze([
  'requested', 'approved', 'pickup_scheduled', 'item_received', 'refund_processing', 'completed', 'rejected',
]);
export const returnLabels = Object.freeze({
  select_order: 'Select Order',
  select_products: 'Select Products',
  return_details: 'Return Details',
  refund_summary: 'Refund Summary',
  review_submit: 'Review and Submit',
  requested: 'Requested',
  approved: 'Approved',
  pickup_scheduled: 'Pickup Scheduled',
  item_received: 'Item Received',
  refund_processing: 'Refund Processing',
  completed: 'Completed',
  rejected: 'Rejected',
  recovery: 'The previous submission outcome is unresolved. Do not submit another request.',
  simulation: 'Returns, attachments and refunds are simulated. No money is moved.',
  uncollected: 'Payment collection is not evidenced. No monetary refund is available.',
  heading: 'Return Request',
  historyHeading: 'Returns & Refunds',
  description: 'Return eligible delivered items and track simulated refunds.',
  configuration: 'Return block configuration or destination is invalid.',
  signedOut: 'Sign in to view your returns.',
  loading: 'Loading your returns...',
  unavailable: 'Return information is unavailable. Please retry.',
  invalid: 'Check the selected items, quantities and required reasons.',
  retry: 'Retry',
  previous: 'Previous',
  next: 'Next',
  back: 'Back',
  continue: 'Continue',
  submit: 'Submit Return Request',
  submitting: 'Submitting your return request...',
  success: 'Return request submitted',
  failed: 'The request was not accepted. Review the current eligibility before retrying.',
  recover: 'Check submission outcome',
  recoveryFailed: 'The original submission is still unresolved. No new request was submitted.',
  emptyOrders: 'No delivered orders have remaining return eligibility.',
  emptyHistory: 'You have no return requests yet.',
  productsLoading: 'Loading historical products...',
  productsUnavailable: 'Historical product information is unavailable. Please retry.',
  requestReturn: 'Request Return',
  historyLink: 'View Return History',
  details: 'Return Details',
  viewDetails: 'View Return Details',
  backHistory: 'Back to Returns',
  confirm: 'I confirm the selected items, reasons and simulated refund shown above.',
  shipping: 'Shipping charges are excluded from refunds.',
  attachments: 'Simulated attachments only. Enter a descriptor; no file is uploaded or stored.',
  comment: 'Additional details (optional)',
  estimated: 'Estimated refund',
  approvedRefund: 'Approved refund',
  completedRefund: 'Simulated completed refund',
  tracking: 'Return tracking',
  rejectedMessage: 'This return was rejected. Its reserved eligibility has been released.',
  pendingCoverage: 'Pending return items',
  partialCoverage: 'Completed partial return',
  fullCoverage: 'Completed full return',
  noCoverage: 'No completed returns',
});
export const returnCoverageLabels = Object.freeze({
  none: returnLabels.noCoverage,
  partial: returnLabels.partialCoverage,
  full: returnLabels.fullCoverage,
});

/** @param {string} input */
export function readReturnRoute(input) {
  const url = new URL(input);
  if (url.hash || (url.pathname !== returnPaths.history
    && url.pathname !== returnPaths.request)) return null;
  const key = url.pathname === returnPaths.request ? 'orderId' : 'returnId';
  let count = 0;
  let invalid = false;
  url.searchParams.forEach((value, name) => {
    count += 1;
    if (name !== key || !isAccountId(value)) invalid = true;
  });
  if (invalid || count > 1) return null;
  return { path: url.pathname, id: url.searchParams.get(key) };
}
/** @param {string|null} [id] */
export function returnRequestUrl(id = null) {
  if (id !== null && !isAccountId(id)) throw new TypeError('Invalid return order.');
  return returnPaths.request + (id ? `?orderId=${id}` : '');
}
/** @param {string|null} [id] */
export function returnHistoryUrl(id = null) {
  if (id !== null && !isAccountId(id)) throw new TypeError('Invalid return identity.');
  return returnPaths.history + (id ? `?returnId=${id}` : '');
}
/** @param {string} reason */
export const returnReasonLabel = (reason) => reason.replaceAll('_', ' ')
  .replace(/^[a-z]/, (letter) => letter.toUpperCase());
/** @param {HTMLElement} block @param {'request'|'history'} kind */
export function readReturnSettings(block, kind) {
  /** @type {{heading:string,description:string}} */
  const settings = {
    heading: kind === 'request' ? returnLabels.heading : returnLabels.historyHeading,
    description: returnLabels.description,
  };
  const seen = new Set();
  Array.from(block.children).forEach((row) => {
    const cells = Array.from(row.children);
    const key = cells[0]?.textContent?.trim().toLowerCase();
    const value = cells[1]?.textContent?.trim();
    if (cells.length !== 2 || (key !== 'heading' && key !== 'description') || seen.has(key)
      || !value || value.length > 200) throw new TypeError(returnLabels.configuration);
    seen.add(key); settings[key] = value;
  });
  return settings;
}
export const returnLimits = Object.freeze({
  maximumRequestBytes: 65536,
  maximumResponseBytes: 262144,
  maximumItems: 100,
  maximumCommentLength: 1000,
  maximumAttachments: 5,
  maximumRequestsPerOrder: 100,
  maximumPage: 100000,
  maximumPageSize: 20,
});
/** @param {unknown} value @returns {value is import('../models/returns').ReturnStatus} */
export const isReturnStatus = (value) => returnStatuses.some((status) => status === value);
/** @param {Partial<import('../models/returns').ReturnPage>} [input]
 * @returns {import('../models/returns').ReturnPage} */
export function validateReturnPage(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Reflect.ownKeys(input).some((key) => key !== 'page' && key !== 'pageSize')) {
    throw new TypeError('Invalid return pagination.');
  }
  const { page = 1, pageSize = 10 } = input;
  if (!Number.isSafeInteger(page) || page < 1 || page > returnLimits.maximumPage
    || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > returnLimits.maximumPageSize) {
    throw new TypeError('Invalid return pagination.');
  }
  return Object.freeze({ page, pageSize });
}
/** Return query admission does not relax other customer routes. @param {string} path */
export function isReturnRequestPath(path) {
  if (path.length > 2048) return false;
  if (!/^\/v1\/customer\/returns(?:\/eligible-orders)?\?/.test(path)) return false;
  const params = new URL(path, 'https://example.test').searchParams;
  const input = {};
  let valid = true;
  params.forEach((value, key) => {
    if (!['page', 'pageSize'].includes(key) || params.getAll(key).length !== 1 || !/^[1-9][0-9]*$/.test(value)) { valid = false; return; }
    Object.defineProperty(input, key, { value: Number(value), enumerable: true });
  });
  if (!valid) return false;
  try { validateReturnPage(input); return true; } catch { return false; }
}
