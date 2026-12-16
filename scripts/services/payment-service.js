import { resolvePaymentConfig } from '../config/payment.js';
import { cartIdentity } from '../selectors/cart-selectors.js';

/* eslint-disable no-await-in-loop */

/** @typedef {import('../models/payment').PaymentSubmissionInput} PaymentSubmissionInput */
/** @typedef {import('../models/payment').PaymentSubmissionResult} PaymentSubmissionResult */
/** @typedef {import('../models/payment').PaymentRequestOptions} PaymentRequestOptions */
/** @typedef {{method?: 'GET'|'POST', body?: unknown, submissionId?: string,
 * signal?: AbortSignal}} SendOptions */

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** @param {unknown} value */
const source = (value) => value === 'local' || value === 'dummyjson';
/** @param {unknown} value */
const integer = (value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export class PaymentServiceError extends Error {
  /** @param {string} [code] @param {boolean} [uncertain] @param {number} [httpStatus] */
  constructor(code = 'PAYMENT_UNAVAILABLE', uncertain = false, httpStatus = 0) {
    super('Payment request could not be completed.');
    this.name = 'PaymentServiceError';
    this.code = code;
    this.uncertain = uncertain;
    this.httpStatus = httpStatus;
  }
}

/** @param {unknown} value @param {readonly string[]} keys */
function exact(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

/** @template Value @param {Value} value @returns {Readonly<Value>} */
function freeze(value) {
  if (value && typeof value === 'object') Object.values(value).forEach(freeze);
  return Object.freeze(value);
}

/** @param {Record<string, any>} value */
function validMoney(value) {
  return exact(value, ['currency', 'fractionDigits', 'minorUnits'])
    && ['USD', 'INR', 'EUR', 'GBP'].includes(value.currency)
    && value.fractionDigits === 2 && integer(value.minorUnits);
}

/** @param {Record<string, any>} value */
function validTotals(value) {
  const keys = ['subtotal', 'discount', 'tax', 'shipping', 'total'];
  return exact(value, keys) && keys.every((key) => validMoney(value[key])
    && value[key].currency === value.total.currency);
}

/** @param {Record<string, any>} value */
function validOrder(value) {
  const keys = ['orderId', 'orderReference', 'source', 'completedAt', 'lines', 'canonicalTotals',
    'displayedTotals', 'shippingMethodId', 'couponCode', 'paymentMethod', 'outcome'];
  if (!exact(value, keys) || !uuid.test(value.orderId)
    || value.orderReference !== `ORD-${value.orderId.replaceAll('-', '')
      .slice(0, 12).toUpperCase()}`
    || !source(value.source) || typeof value.completedAt !== 'string'
    || !Number.isSafeInteger(Date.parse(value.completedAt))
    || new Date(value.completedAt).toISOString() !== value.completedAt
    || !Array.isArray(value.lines) || !value.lines.length
    || !validTotals(value.canonicalTotals) || !validTotals(value.displayedTotals)
    || !['standard', 'express', 'same-day'].includes(value.shippingMethodId)
    || (value.couponCode !== null && (typeof value.couponCode !== 'string'
      || !/^[A-Z0-9_-]{1,40}$/.test(value.couponCode)))
    || !['card', 'upi', 'cod'].includes(value.paymentMethod)
    || value.outcome !== (value.paymentMethod === 'cod' ? 'accepted' : 'simulated')) return false;
  return value.lines.every((line) => exact(line, ['productId', 'name', 'image', 'quantity', 'unitPrice', 'lineTotal',
    ...(Object.hasOwn(line ?? {}, 'variantId') ? ['variantId'] : []),
    ...(Object.hasOwn(line ?? {}, 'variantLabel') ? ['variantLabel', 'sku'] : [])])
    && (line.variantId === undefined || (typeof line.variantId === 'string'
      && /^[A-Za-z0-9_-]{1,80}$/.test(line.variantId)))
    && (line.variantLabel === undefined || (typeof line.variantLabel === 'string'
      && line.variantLabel.length > 0 && typeof line.sku === 'string' && line.sku.length > 0))
    && typeof line.productId === 'string' && line.productId.length > 0
    && typeof line.name === 'string' && line.name.length > 0
    && (line.image === null || (typeof line.image === 'string' && line.image.length <= 2048))
    && Number.isSafeInteger(line.quantity) && line.quantity > 0
    && validMoney(line.unitPrice) && validMoney(line.lineTotal));
}

/** @param {Record<string, any>} value */
function validSubmission(value) {
  const hasOrder = !!value?.order;
  if (!exact(value, hasOrder
    ? ['submissionId', 'status', 'orderId', 'updatedAt', 'order']
    : ['submissionId', 'status', 'orderId', 'updatedAt'])
    || !uuid.test(value.submissionId)
    || !['processing', 'successful', 'failed', 'timed_out', 'unknown'].includes(value.status)
    || (value.orderId !== null && !uuid.test(value.orderId))
    || !integer(value.updatedAt)) return false;
  if (value.status === 'successful') return value.orderId === value.order?.orderId && validOrder(value.order);
  return value.orderId === null && !hasOrder;
}

/** @param {PaymentSubmissionInput} input @param {string} submissionId */
function validateInput(input, submissionId) {
  if (typeof submissionId !== 'string' || !uuid.test(submissionId)
    || !exact(input, ['source', 'items', 'shippingMethodId', 'couponCode', 'expectedMoney', 'payment'])
    || !source(input.source) || !Array.isArray(input.items) || !input.items.length
    || !['standard', 'express', 'same-day'].includes(input.shippingMethodId)
    || (input.couponCode !== null && (typeof input.couponCode !== 'string'
      || !/^[A-Z0-9_-]{1,40}$/.test(input.couponCode))) || !validMoney(input.expectedMoney)) {
    throw new PaymentServiceError('INVALID_DATA');
  }
  const validItems = input.items.every((item) => exact(item, ['productId', 'quantity',
    ...(Object.hasOwn(item ?? {}, 'variantId') ? ['variantId'] : [])])
    && (item.variantId === undefined || (typeof item.variantId === 'string'
      && /^[A-Za-z0-9_-]{1,80}$/.test(item.variantId)))
    && typeof item.productId === 'string' && !!item.productId.trim()
    && item.productId.trim() === item.productId
    && Number.isSafeInteger(item.quantity) && item.quantity > 0);
  if (!validItems) throw new PaymentServiceError('INVALID_DATA');
  const itemIds = input.items.map((item) => cartIdentity(item.productId, item.variantId));
  if (new Set(itemIds).size !== itemIds.length) {
    throw new PaymentServiceError('INVALID_DATA');
  }
  const { payment } = input;
  if (!payment || typeof payment !== 'object' || Array.isArray(payment)) {
    throw new PaymentServiceError('INVALID_DATA');
  }
  if (payment.method === 'card') {
    if (!exact(payment, ['method', 'outcome']) || !['success', 'failure', 'timeout'].includes(payment.outcome)) {
      throw new PaymentServiceError('INVALID_DATA');
    }
  } else if (payment.method === 'upi') {
    if (!exact(payment, ['method', 'option', 'outcome']) || !['qr', 'id'].includes(payment.option)
      || !['success', 'failure', 'timeout'].includes(payment.outcome)) {
      throw new PaymentServiceError('INVALID_DATA');
    }
    if (input.expectedMoney.currency !== 'INR') throw new PaymentServiceError('UPI_INR_REQUIRED');
  } else if (payment.method === 'cod') {
    if (!exact(payment, ['method', 'outcome']) || !['success', 'failure'].includes(payment.outcome)) {
      throw new PaymentServiceError('INVALID_DATA');
    }
  } else throw new PaymentServiceError('INVALID_DATA');
}

/** @param {{fetchImpl?: typeof fetch,
 * configuration?: typeof import('../config/payment').default,
 * origin?: () => string}} [settings] */
export default function createPaymentService({
  fetchImpl = fetch, configuration, origin = () => window.location.origin,
} = {}) {
  const controllers = new Set();
  let disposed = false;

  function available() {
    if (disposed) throw new PaymentServiceError('PAYMENT_DISABLED');
    const currentOrigin = origin();
    const selected = configuration ?? resolvePaymentConfig(currentOrigin);
    if (!selected || !selected.allowedOrigins.includes(currentOrigin)) {
      throw new PaymentServiceError('PAYMENT_DISABLED');
    }
    return selected;
  }

  /** @param {string} path @param {SendOptions} [options] */
  async function send(path, {
    method = 'GET', body, submissionId, signal,
  } = {}) {
    const selected = available();
    const controller = new AbortController();
    controllers.add(controller);
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, selected.timeoutMs);
    try {
      const url = selected.backendOrigin + path;
      const response = await fetchImpl(url, {
        method,
        headers: {
          'X-EDS-Payment': '1',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(submissionId ? { 'Idempotency-Key': submissionId } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      });
      const contentType = response.headers.get('content-type')?.split(';')[0].trim();
      const contentLength = Number(response.headers.get('content-length') ?? 0);
      if (response.redirected || (response.url && response.url !== url)
        || contentType !== 'application/json' || contentLength > selected.maximumBytes) {
        throw new PaymentServiceError('INVALID_DATA', method === 'POST');
      }
      const reader = response.body?.getReader();
      if (!reader) throw new PaymentServiceError('INVALID_DATA', method === 'POST');
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let text = '';
      let bytes = 0;
      try {
        let chunk = await reader.read();
        while (!chunk.done) {
          bytes += chunk.value.byteLength;
          if (bytes > selected.maximumBytes) {
            throw new PaymentServiceError('INVALID_DATA', method === 'POST');
          }
          text += decoder.decode(chunk.value, { stream: true });
          chunk = await reader.read();
        }
        text += decoder.decode();
      } finally { reader.cancel().catch(() => {}); }
      let data;
      try { data = JSON.parse(text); } catch { throw new PaymentServiceError('INVALID_DATA', method === 'POST'); }
      if (!response.ok) {
        const code = exact(data, ['code']) && typeof data.code === 'string'
          && /^[A-Z][A-Z0-9_]{0,60}$/.test(data.code) ? data.code : 'INVALID_DATA';
        throw new PaymentServiceError(code, method === 'POST' && response.status >= 500, response.status);
      }
      return data;
    } catch (error) {
      if (error instanceof PaymentServiceError) throw error;
      throw new PaymentServiceError(
        controller.signal.aborted ? 'REQUEST_TIMEOUT' : 'PAYMENT_UNAVAILABLE',
        method === 'POST',
      );
    } finally {
      clearTimeout(timer);
      controller.abort();
      controllers.delete(controller);
      signal?.removeEventListener('abort', abort);
    }
  }

  /** @param {PaymentSubmissionInput} input @param {string} submissionId
   * @param {PaymentRequestOptions} [options] @returns {Promise<PaymentSubmissionResult>} */
  async function submitOrder(input, submissionId, options = {}) {
    validateInput(input, submissionId);
    const result = await send('/v1/orders', {
      method: 'POST',
      body: input,
      submissionId,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (!validSubmission(result) || result.submissionId !== submissionId) {
      throw new PaymentServiceError('INVALID_DATA', true);
    }
    return /** @type {PaymentSubmissionResult} */ (freeze(result));
  }

  /** @param {string} submissionId @param {PaymentRequestOptions} [options]
   * @returns {Promise<PaymentSubmissionResult>} */
  async function getSubmission(submissionId, options = {}) {
    if (typeof submissionId !== 'string' || !uuid.test(submissionId)) throw new PaymentServiceError('INVALID_DATA');
    const result = await send(`/v1/submissions/${submissionId}`, options.signal
      ? { signal: options.signal } : {});
    if (!validSubmission(result) || result.submissionId !== submissionId) throw new PaymentServiceError('INVALID_DATA');
    return /** @type {PaymentSubmissionResult} */ (freeze(result));
  }

  /** @param {string} orderId @param {PaymentRequestOptions} [options]
   * @returns {Promise<import('../models/order').CompletedOrderSnapshot>} */
  async function getOrder(orderId, options = {}) {
    if (typeof orderId !== 'string' || !uuid.test(orderId)) throw new PaymentServiceError('INVALID_DATA');
    const order = await send(`/v1/orders/${orderId}`, options.signal ? { signal: options.signal } : {});
    if (!validOrder(order) || order.orderId !== orderId) throw new PaymentServiceError('INVALID_DATA');
    return /** @type {import('../models/order').CompletedOrderSnapshot} */ (freeze(order));
  }

  /** @param {PaymentRequestOptions} [options] @returns {Promise<string>} */
  async function getUpiQr(options = {}) {
    const result = await send('/v1/upi/qr', options.signal ? { signal: options.signal } : {});
    if (!exact(result, ['imageDataUrl']) || typeof result.imageDataUrl !== 'string'
      || result.imageDataUrl.length > 44000
      || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(result.imageDataUrl)) {
      throw new PaymentServiceError('INVALID_DATA');
    }
    return result.imageDataUrl;
  }

  return Object.freeze({
    submitOrder,
    getSubmission,
    getOrder,
    getUpiQr,
    dispose() { disposed = true; controllers.forEach((controller) => controller.abort()); },
  });
}
