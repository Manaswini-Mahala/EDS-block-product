import { isCouponCode, validateCouponConfiguration } from '../config/coupons.js';
import { resolvePaymentConfig } from '../config/payment.js';
import { customerPaths } from '../config/customer-http.js';
import { isProductSource } from '../config/product-sources.js';
import { cartIdentity } from '../selectors/cart-selectors.js';
import { isRecord } from '../forms/validation.js';
import createCustomerHttpService, { CustomerHttpError } from './customer-http-service.js';
import { isDeliveryAddress } from '../forms/customer-details-validation.js';
import {
  PAYMENT_UUID_V4_PATTERN as uuid, MAX_UPI_QR_DATA_URL_LENGTH,
  MAX_PAYMENT_REQUEST_BYTES, MAX_ORDER_SNAPSHOT_BYTES, PAYMENT_ERROR_CODES,
  MAX_CART_PAYMENT_REQUEST_BYTES,
} from '../constants/payment-constants.js';

/** @typedef {import('../models/customer-payment').CustomerPaymentInput} Input */
/** @typedef {import('../models/customer-payment').CustomerPaymentResult} Result */
/** @typedef {import('../models/customer-payment').CustomerOrderSnapshot} Order */
/** @typedef {import('../models/customer-payment').CartPaymentProvenance} Provenance */
/** @typedef {import('../models/payment').PaymentRequestOptions} Options */

export class PaymentServiceError extends Error {
  /** @param {string} [code] @param {boolean} [uncertain] @param {number} [httpStatus]
   * @param {number} [retryAfter] */
  constructor(code = 'PAYMENT_UNAVAILABLE', uncertain = false, httpStatus = 0, retryAfter = 0) {
    super('Payment request could not be completed.');
    this.name = 'PaymentServiceError';
    this.code = code;
    this.uncertain = uncertain;
    this.httpStatus = httpStatus;
    this.retryAfter = retryAfter;
  }
}

/** @param {unknown} value @param {readonly string[]} keys
 * @returns {value is Record<string, unknown>} */
function exact(value, keys) {
  return isRecord(value) && Reflect.ownKeys(value).length === keys.length
    && keys.every((key) => Object.hasOwn(value, key));
}
/** @param {unknown} value @returns {value is number} */
const integer = (value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
/** @param {unknown} value @returns {value is import('../models/payment').CodVerification} */
export function validCodVerification(value) {
  return exact(value, ['challengeId', 'maskedMobile', 'expiresAt', 'resendAt', 'verified'])
    && typeof value.challengeId === 'string' && uuid.test(value.challengeId)
    && typeof value.maskedMobile === 'string' && /^\*+[0-9]{4}$/.test(value.maskedMobile)
    && integer(value.expiresAt) && integer(value.resendAt) && value.expiresAt > value.resendAt
    && typeof value.verified === 'boolean';
}
/** @param {unknown} value @param {number} maximum @param {boolean} [empty]
 * @returns {value is string} */
const text = (value, maximum, empty = false) => typeof value === 'string'
  && value === value.trim() && (empty || value.length > 0) && value.length <= maximum
  && !/\p{Cc}/u.test(value);
/** @template Value @param {Value} value @returns {Readonly<Value>} */
function freeze(value) {
  if (value && typeof value === 'object') Object.values(value).forEach(freeze);
  return Object.freeze(value);
}
/** @param {unknown} value @returns {value is import('../models/currency').Money} */
function validMoney(value) {
  return exact(value, ['currency', 'fractionDigits', 'minorUnits'])
    && typeof value.currency === 'string' && ['USD', 'INR', 'EUR', 'GBP'].includes(value.currency)
    && value.fractionDigits === 2 && integer(value.minorUnits);
}
/** @param {unknown} value @returns {value is import('../models/order').OrderTotals} */
function validTotals(value) {
  const keys = ['subtotal', 'discount', 'tax', 'shipping', 'total'];
  if (!exact(value, keys) || !validMoney(value.total)) return false;
  const { total } = value;
  if (!keys.every((key) => validMoney(value[key]) && value[key].currency === total.currency)
    || !validMoney(value.subtotal) || !validMoney(value.discount)
    || !validMoney(value.tax) || !validMoney(value.shipping)) return false;
  const expected = value.subtotal.minorUnits - value.discount.minorUnits
    + value.tax.minorUnits + value.shipping.minorUnits;
  return value.discount.minorUnits <= value.subtotal.minorUnits
    && Number.isSafeInteger(expected) && total.minorUnits === expected;
}
/** @param {unknown} value @returns {value is import('../models/customer-payment').Fulfillment} */
export function validFulfillment(value) {
  if (!exact(value, ['recipientName', 'email', 'mobile', 'deliveryAddress'])
    || !text(value.recipientName, 100) || !text(value.email, 254)
    || value.email !== value.email.toLowerCase() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email)
    || value.email.split('@')[0].length > 64 || !text(value.mobile, 25)
    || !/^\+?[0-9][0-9 ()-]{5,24}$/.test(value.mobile)
    || !isDeliveryAddress(value.deliveryAddress)) return false;
  return true;
}
/** @param {unknown} value @returns {value is import('../models/currency').ExchangeRate} */
function validRate(value) {
  return exact(value, ['base', 'target', 'rate', 'asOf', 'provider', 'fetchedAt', 'expiresAt'])
    && validMoney({ currency: value.base, fractionDigits: 2, minorUnits: 0 })
    && validMoney({ currency: value.target, fractionDigits: 2, minorUnits: 0 })
    && typeof value.rate === 'number' && Number.isFinite(value.rate) && value.rate > 0
    && typeof value.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.asOf)
    && text(value.provider, 80) && integer(value.fetchedAt) && integer(value.expiresAt)
    && value.expiresAt >= value.fetchedAt;
}
/** @param {unknown} value @returns {value is Order} */
export function validCustomerOrder(value) {
  const keys = ['version', 'orderId', 'orderReference', 'source', 'completedAt', 'lines',
    'canonicalTotals', 'displayedTotals', 'shippingMethodId', 'couponCode', 'paymentMethod',
    'outcome', 'fulfillment', 'paymentStatus', 'pricingEvidence'];
  if (!exact(value, keys) || value.version !== 1 || typeof value.orderId !== 'string'
    || !uuid.test(value.orderId) || value.orderReference !== `ORD-${value.orderId.replaceAll('-', '').slice(0, 12).toUpperCase()}`
    || !isProductSource(value.source) || typeof value.completedAt !== 'string'
    || !Number.isSafeInteger(Date.parse(value.completedAt))
    || new Date(value.completedAt).toISOString() !== value.completedAt
    || !Array.isArray(value.lines) || !value.lines.length || value.lines.length > 100
    || !validTotals(value.canonicalTotals) || !validTotals(value.displayedTotals)
    || value.canonicalTotals.total.currency !== 'USD' || value.displayedTotals.total.minorUnits <= 0
    || !['standard', 'express', 'same-day'].includes(String(value.shippingMethodId))
    || (value.couponCode !== null && !isCouponCode(value.couponCode))
    || !validFulfillment(value.fulfillment)) return false;
  const { canonicalTotals, displayedTotals } = value;
  if (!value.lines.every((line) => exact(line, ['productId', 'name', 'image', 'quantity',
    'unitPrice', 'lineTotal', 'canonicalUnitPrice', 'canonicalLineTotal',
    ...(Object.hasOwn(line ?? {}, 'variantId') ? ['variantId'] : []),
    ...(Object.hasOwn(line ?? {}, 'variantLabel') || Object.hasOwn(line ?? {}, 'sku')
      ? ['variantLabel', 'sku'] : [])])
    && text(line.productId, 200) && text(line.name, 500)
    && (line.image === null || (text(line.image, 2048) && /^https?:\/\//.test(line.image)))
    && integer(line.quantity) && line.quantity > 0
    && (line.variantId === undefined || text(line.variantId, 160))
    && (line.variantLabel === undefined || (text(line.variantLabel, 500) && text(line.sku, 200)))
    && validMoney(line.unitPrice) && validMoney(line.lineTotal)
    && validMoney(line.canonicalUnitPrice) && validMoney(line.canonicalLineTotal)
    && line.canonicalUnitPrice.currency === 'USD' && line.canonicalLineTotal.currency === 'USD'
    && line.canonicalLineTotal.minorUnits === line.canonicalUnitPrice.minorUnits * line.quantity
    && line.unitPrice.currency === displayedTotals.total.currency
    && line.lineTotal.currency === displayedTotals.total.currency)) return false;
  const identities = value.lines.map((line) => cartIdentity(line.productId, line.variantId));
  const canonicalSubtotal = value.lines.reduce((sum, line) => (
    sum + line.canonicalLineTotal.minorUnits
  ), 0);
  const displayedSubtotal = value.lines.reduce((sum, line) => sum + line.lineTotal.minorUnits, 0);
  if (new Set(identities).size !== value.lines.length
    || canonicalSubtotal !== canonicalTotals.subtotal.minorUnits
    || displayedSubtotal !== displayedTotals.subtotal.minorUnits
    || new TextEncoder().encode(JSON.stringify(value)).length > MAX_ORDER_SNAPSHOT_BYTES
    || !exact(value.pricingEvidence, ['ruleRevision', 'coupon', 'fx', 'rate'])) return false;
  const evidence = value.pricingEvidence;
  const { fx } = evidence;
  if (!integer(evidence.ruleRevision) || evidence.ruleRevision < 1 || !validRate(evidence.rate)
    || !exact(fx, ['base', 'target', 'rate', 'asOf'])
    || !Object.keys(fx).every((key) => (
      fx[key] === Object.getOwnPropertyDescriptor(evidence.rate, key)?.value
    )) || evidence.rate.base !== 'USD' || evidence.rate.target !== displayedTotals.total.currency) return false;
  if (evidence.coupon === null) {
    if (value.couponCode !== null) return false;
  } else {
    try {
      const configuration = validateCouponConfiguration({ version: 1, coupons: [evidence.coupon] });
      const [coupon] = configuration.coupons;
      if (coupon.code !== value.couponCode) return false;
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      return false;
    }
  }
  return value.paymentMethod === 'cod'
    ? value.outcome === 'accepted' && value.paymentStatus === 'due_on_delivery'
    : ['card', 'upi'].includes(String(value.paymentMethod)) && value.outcome === 'simulated'
      && value.paymentStatus === 'simulated_paid'
      && (value.paymentMethod !== 'upi' || displayedTotals.total.currency === 'INR');
}
/** @param {unknown} value @returns {value is Result} */
function validSubmission(value) {
  if (!isRecord(value)) return false;
  const successful = value.status === 'successful';
  return exact(value, ['submissionId', 'status', 'orderId', 'updatedAt', ...(successful ? ['order'] : [])])
    && typeof value.submissionId === 'string' && uuid.test(value.submissionId) && integer(value.updatedAt)
    && (successful ? validCustomerOrder(value.order) && value.orderId === value.order.orderId
      : ['processing', 'failed', 'timed_out', 'unknown'].includes(String(value.status)) && value.orderId === null);
}
/** @param {Input} input @param {string} id @param {number} [maximumBytes] */
function validateInput(input, id, maximumBytes = MAX_PAYMENT_REQUEST_BYTES) {
  if (!uuid.test(id) || !exact(input, ['source', 'items', 'shippingMethodId', 'couponCode',
    'expectedMoney', 'payment', 'fulfillment']) || !isProductSource(input.source)
    || !Array.isArray(input.items) || !input.items.length || input.items.length > 100
    || !['standard', 'express', 'same-day'].includes(input.shippingMethodId)
    || (input.couponCode !== null && !isCouponCode(input.couponCode))
    || !validMoney(input.expectedMoney) || !validFulfillment(input.fulfillment)
    || !input.items.every((item) => exact(item, ['productId', 'quantity',
      ...(Object.hasOwn(item ?? {}, 'variantId') ? ['variantId'] : [])])
      && text(item.productId, 200) && integer(item.quantity) && item.quantity > 0
      && (item.variantId === undefined || (text(item.variantId, 80) && /^[A-Za-z0-9_-]+$/.test(item.variantId))))
    || new Set(input.items.map((item) => (
      cartIdentity(item.productId, item.variantId)
    ))).size !== input.items.length) {
    throw new PaymentServiceError('INVALID_DATA');
  }
  const { payment } = input;
  if (!exact(payment, ['method', 'outcome', ...(payment?.method === 'upi' ? ['option'] : [])])
    || !['card', 'upi', 'cod'].includes(payment.method)
    || !['success', 'failure', ...(payment.method === 'cod' ? [] : ['timeout'])].includes(payment.outcome)
    || (payment.method === 'upi' && !['qr', 'id'].includes(payment.option))) throw new PaymentServiceError('INVALID_DATA');
  if (payment.method === 'upi' && input.expectedMoney.currency !== 'INR') {
    throw new PaymentServiceError('UPI_INR_REQUIRED');
  }
  if (new TextEncoder().encode(JSON.stringify(input)).length > maximumBytes) {
    throw new PaymentServiceError('INVALID_DATA');
  }
}

/** @param {import('../models/customer-payment').AccountCartPaymentInput} input
 * @param {string} id */
function validateCartPaymentInput(input, id) {
  if (!exact(input, ['version', 'source', 'cart', 'shippingMethodId', 'couponCode',
    'expectedMoney', 'payment', 'fulfillment']) || input.version !== 2
    || !exact(input.cart, ['revision', 'entries']) || !integer(input.cart.revision)
    || input.cart.revision > Number.MAX_SAFE_INTEGER - 2
    || !Array.isArray(input.cart.entries) || !input.cart.entries.length
    || input.cart.entries.length > 100
    || !input.cart.entries.every((entry) => exact(entry, ['entryId', 'productId', 'variantId', 'quantity'])
      && typeof entry.entryId === 'string' && uuid.test(entry.entryId)
      && text(entry.productId, 100) && integer(entry.quantity)
      && entry.quantity > 0 && entry.quantity <= 1000
      && (entry.variantId === null || (text(entry.variantId, 80)
        && /^[A-Za-z0-9_-]+$/.test(entry.variantId))))
    || new Set(input.cart.entries.map((entry) => entry.entryId)).size !== input.cart.entries.length
    || new TextEncoder().encode(JSON.stringify(input)).length > MAX_CART_PAYMENT_REQUEST_BYTES) {
    throw new PaymentServiceError('INVALID_DATA');
  }
  const { version, cart, ...financial } = input;
  validateInput({
    ...financial,
    items: cart.entries.map(({ productId, variantId, quantity }) => ({
      productId, quantity, ...(variantId === null ? {} : { variantId }),
    })),
  }, id, MAX_CART_PAYMENT_REQUEST_BYTES);
}

/** @param {unknown} value @param {boolean} [uncertain]
 * @returns {Result} */
function cartPaymentResult(value, uncertain = false) {
  if (!exact(value, ['payment', 'cart']) || !validSubmission(value.payment)
    || !isRecord(value.cart)) throw new PaymentServiceError('INVALID_DATA', uncertain);
  const { payment, cart } = value;
  if (cart.mode === 'legacy') {
    if (!exact(cart, ['mode', 'status']) || cart.status !== 'not-applicable') {
      throw new PaymentServiceError('INVALID_DATA', uncertain);
    }
  } else if (!exact(cart, ['mode', 'status', 'admittedRevision', 'reservationRevision', 'resolvedRevision'])
    || cart.mode !== 'account-cart' || !integer(cart.admittedRevision)
    || !integer(cart.reservationRevision) || cart.reservationRevision !== cart.admittedRevision + 1
    || (['processing', 'unknown'].includes(payment.status)
      ? cart.status !== 'reserved' || cart.resolvedRevision !== null
      : !integer(cart.resolvedRevision) || cart.resolvedRevision <= cart.reservationRevision
        || cart.status !== (payment.status === 'successful' ? 'reconciled' : 'released'))) {
    throw new PaymentServiceError('INVALID_DATA', uncertain);
  }
  const provenance = /** @type {Provenance} */ (cart);
  return freeze({ ...payment, cart: provenance });
}

/** @param {{fetchImpl?: typeof fetch, configuration?: typeof import('../config/payment').default,
 * origin?: () => string, canDispatch?: () => boolean}} [settings]
 * @returns {import('../models/payment').PaymentService} */
export default function createPaymentService({
  fetchImpl = (...args) => fetch(...args), configuration, origin = () => window.location.origin,
  canDispatch = () => false,
} = {}) {
  const transport = createCustomerHttpService({
    fetchImpl, origin, configuration: () => configuration ?? resolvePaymentConfig(origin()),
  });
  /** @param {string} path @param {Options} options
   * @param {unknown} [body]
   * @param {string} [id] */
  async function send(path, options, body, id) {
    const guard = options.canDispatch ?? canDispatch;
    let invalidOwner = false;
    try {
      if (!guard() || typeof options.customerId !== 'string' || !uuid.test(options.customerId)) {
        throw new PaymentServiceError('AUTHENTICATION_REQUIRED');
      }
      const response = await transport.request(
        path,
        body ? 'POST' : 'GET',
        body,
        {
          ...options,
          canDispatch: guard,
          canUseResponse(owner) {
            if (owner === options.customerId) return guard();
            invalidOwner = owner !== null && !uuid.test(owner);
            if (!invalidOwner && guard()) options.onUnauthorized?.();
            return false;
          },
        },
        id,
      );
      if (!guard()) throw new PaymentServiceError('PAYMENT_SUPERSEDED', !!body);
      if (!response.ok) {
        if (response.status === 401) options.onUnauthorized?.();
        const code = exact(response.data, ['code']) && typeof response.data.code === 'string'
          && PAYMENT_ERROR_CODES.includes(response.data.code) ? response.data.code : 'INVALID_DATA';
        throw new PaymentServiceError(
          code,
          response.dispatchedMutation && (response.status === 401 || response.status >= 500),
          response.status,
          response.retryAfter,
        );
      }
      if (response.status !== 200) throw new PaymentServiceError('INVALID_DATA', !!body);
      return response.data;
    } catch (error) {
      if (!(error instanceof CustomerHttpError)) throw error;
      if (invalidOwner) throw new PaymentServiceError('INVALID_DATA', error.uncertain, error.httpStatus);
      const codes = {
        CUSTOMER_DISABLED: 'PAYMENT_DISABLED',
        CUSTOMER_CONFIGURATION_INVALID: 'PAYMENT_CONFIGURATION_INVALID',
        CUSTOMER_TIMEOUT: 'REQUEST_TIMEOUT',
        CUSTOMER_CANCELLED: 'PAYMENT_CANCELLED',
        CUSTOMER_SUPERSEDED: 'PAYMENT_SUPERSEDED',
        CUSTOMER_RESPONSE_INVALID: 'INVALID_DATA',
      };
      throw new PaymentServiceError(Object.getOwnPropertyDescriptor(codes, error.code)?.value
        ?? 'PAYMENT_UNAVAILABLE', error.uncertain, error.httpStatus);
    }
  }
  /** @type {import('../models/payment').PaymentService} */
  const service = {
    async codVerification(action, input, options = {}) {
      if (!['send', 'resend', 'verify'].includes(action)
        || (action === 'verify' ? !exact(input, ['challengeId', 'code'])
          || typeof input.challengeId !== 'string' || !uuid.test(input.challengeId)
          || typeof input.code !== 'string' || !/^[0-9]{6}$/.test(input.code)
          : !exact(input, ['mode', 'input']) || !['legacy', 'account-cart'].includes(String(input.mode))
          || !isRecord(input.input) || !isRecord(input.input.payment) || input.input.payment.method !== 'cod')) {
        throw new PaymentServiceError('INVALID_DATA');
      }
      const result = await send(`/v1/customer/cod-verification/${action}`, {
        ...options, maximumRequestBytes: MAX_CART_PAYMENT_REQUEST_BYTES,
      }, input);
      if (!validCodVerification(result) || result.verified !== (action === 'verify')
        || (action === 'verify' && isRecord(input) && result.challengeId !== input.challengeId)) {
        throw new PaymentServiceError('INVALID_DATA');
      }
      return freeze(result);
    },
    async submitCartOrder(input, id, options = {}) {
      if (!(configuration ?? resolvePaymentConfig(origin()))?.accountCartEnabled) {
        throw new PaymentServiceError('PAYMENT_DISABLED');
      }
      validateCartPaymentInput(input, id);
      const value = await send(customerPaths.cartOrders, options, input, id);
      const result = cartPaymentResult(value, true);
      if (result.submissionId !== id || result.cart?.mode !== 'account-cart'
        || result.cart.admittedRevision !== input.cart.revision
        || (result.status === 'successful' && result.order.source !== input.source)) {
        throw new PaymentServiceError('INVALID_DATA', true);
      }
      return result;
    },
    async getCartSubmission(id, options = {}) {
      if (!uuid.test(id)) throw new PaymentServiceError('INVALID_DATA');
      const result = cartPaymentResult(await send(`${customerPaths.cartSubmissions}/${id}`, options));
      if (result.submissionId !== id) throw new PaymentServiceError('INVALID_DATA');
      return result;
    },
    async getCartUnresolved(source, options = {}) {
      if (!isProductSource(source)) throw new PaymentServiceError('INVALID_DATA');
      const value = await send(`${customerPaths.cartSubmissions}?source=${source}`, options);
      if (!exact(value, ['submission'])) throw new PaymentServiceError('INVALID_DATA');
      if (value.submission === null) return null;
      const result = cartPaymentResult(value.submission);
      if (!['processing', 'unknown'].includes(result.status)) throw new PaymentServiceError('INVALID_DATA');
      return result;
    },
    async submitOrder(input, id, options = {}) {
      validateInput(input, id);
      const result = await send(customerPaths.orders, options, input, id);
      if (!validSubmission(result) || result.submissionId !== id) throw new PaymentServiceError('INVALID_DATA', true);
      return freeze(result);
    },
    async getSubmission(id, options = {}) {
      if (!uuid.test(id)) throw new PaymentServiceError('INVALID_DATA');
      const result = await send(`${customerPaths.submissions}/${id}`, options);
      if (!validSubmission(result) || result.submissionId !== id) throw new PaymentServiceError('INVALID_DATA');
      return freeze(result);
    },
    async getUnresolved(source, options = {}) {
      if (!isProductSource(source)) throw new PaymentServiceError('INVALID_DATA');
      const result = await send(`${customerPaths.submissions}?source=${source}`, options);
      if (!exact(result, ['submission']) || (result.submission !== null
        && (!validSubmission(result.submission) || !['processing', 'unknown'].includes(result.submission.status)))) {
        throw new PaymentServiceError('INVALID_DATA');
      }
      return result.submission === null ? null : freeze(result.submission);
    },
    async getOrder(id, options = {}) {
      if (!uuid.test(id)) throw new PaymentServiceError('INVALID_DATA');
      const order = await send(`${customerPaths.orders}/${id}`, options);
      if (!validCustomerOrder(order) || order.orderId !== id) throw new PaymentServiceError('INVALID_DATA');
      return freeze(order);
    },
    async getUpiQr(options = {}) {
      const result = await send(customerPaths.upiQr, options);
      if (!exact(result, ['imageDataUrl']) || typeof result.imageDataUrl !== 'string'
        || result.imageDataUrl.length > MAX_UPI_QR_DATA_URL_LENGTH
        || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(result.imageDataUrl)) {
        throw new PaymentServiceError('INVALID_DATA');
      }
      return result.imageDataUrl;
    },
    dispose: transport.dispose,
  };
  return Object.freeze(service);
}
