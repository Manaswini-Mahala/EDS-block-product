/* eslint-env es2021 */
/* eslint-disable no-await-in-loop */
import paymentConfig from '../config/payment.js';

/** @typedef {import('../models/payment').PaymentOperation} Operation */
/** @typedef {import('../models/payment').PaymentInputs} Inputs */
/** @typedef {import('../models/payment').PaymentResults} Results */

export class PaymentServiceError extends Error {
  constructor(code = 'PAYMENT_UNAVAILABLE', uncertain = false) {
    super('Payment request could not be completed.');
    this.name = 'PaymentServiceError';
    this.code = code;
    this.uncertain = uncertain;
    this.httpStatus = 0;
  }
}

/** @param {unknown} condition @returns {asserts condition} */
function requireValid(condition) {
  if (!condition) throw new PaymentServiceError('INVALID_DATA');
}

/** @param {unknown} value @param {readonly string[]} keys
 * @param {readonly string[]} optionalKeys
 * @returns {asserts value is Record<string, any>} */
function exact(value, keys, optionalKeys = []) {
  requireValid(value !== null && typeof value === 'object' && !Array.isArray(value));
  requireValid(keys.every((key) => Object.hasOwn(value, key)));
  requireValid(Object.keys(value).every((key) => keys.includes(key) || optionalKeys.includes(key)));
  requireValid(Object.keys(value).length <= keys.length + optionalKeys.length);
}

/** @param {unknown} value */
const identifier = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value)
  && !['__proto__', 'constructor', 'prototype'].includes(value);
/** @param {unknown} value */
const timestamp = (value) => Number.isSafeInteger(value) && Number(value) >= 0;
/** @param {unknown} value */
const source = (value) => value === 'local' || value === 'dummyjson';

/** @param {Record<string, any>} first @param {Record<string, any>} second */
function equalMoney(first, second) {
  return first.currency === second.currency && first.fractionDigits === second.fractionDigits
    && first.minorUnits === second.minorUnits;
}

/** @param {unknown} value */
function validateMoney(value) {
  exact(value, ['currency', 'fractionDigits', 'minorUnits']);
  requireValid(['USD', 'INR', 'EUR', 'GBP'].includes(value.currency)
    && value.fractionDigits === 2 && timestamp(value.minorUnits));
}

/** @param {unknown} value @returns {import('../models/payment').PaymentAttempt} */
function validateAttempt(value) {
  exact(value, ['attemptId', 'kind', 'checkoutId', 'source', 'quoteId', 'money', 'status',
    'version', 'createdAt', 'updatedAt', 'quoteExpiresAt', 'quoteExpired', 'localTimeoutReason',
    'providerOrderStatus', 'paymentVerified', 'reconciliationRequired', 'retryAllowed',
    'nextReconciliationAt', 'successfulAttemptId', 'paymentAuthorization', 'provider']);
  validateMoney(value.money);
  requireValid(identifier(value.attemptId) && identifier(value.checkoutId)
    && identifier(value.quoteId) && source(value.source)
    && ['razorpay-test', 'card-simulated', 'upi-simulated', 'cod-simulated'].includes(value.kind)
    && ['Pending', 'Processing', 'Successful', 'Failed', 'Cancelled', 'Timed out'].includes(value.status)
    && timestamp(value.version) && Number(value.version) > 0);
  requireValid(['createdAt', 'updatedAt', 'quoteExpiresAt', 'nextReconciliationAt'].every((key) => timestamp(value[key]))
    && Number(value.updatedAt) >= Number(value.createdAt)
    && ['quoteExpired', 'paymentVerified', 'reconciliationRequired', 'retryAllowed'].every((key) => typeof value[key] === 'boolean'));
  requireValid(value.localTimeoutReason === null || (value.status === 'Timed out'
    && ['QUOTE_EXPIRED', 'CREATE_OUTCOME_UNKNOWN', 'RECONCILIATION_UNRESOLVED',
      'RESUMPTION_OUTCOME_UNKNOWN', 'UPI_SIMULATED_TIMEOUT', 'MOCKAPI_SIMULATED_TIMEOUT',
      'MOCKAPI_OUTCOME_UNKNOWN'].includes(value.localTimeoutReason)));
  requireValid(value.providerOrderStatus === null || value.providerOrderStatus === 'paid');
  requireValid(value.successfulAttemptId === null || identifier(value.successfulAttemptId));
  if (value.kind !== 'razorpay-test') {
    requireValid((value.kind !== 'upi-simulated' || value.money.currency === 'INR')
      && (value.kind !== 'cod-simulated' || value.localTimeoutReason === null)
      && !value.paymentVerified
      && value.providerOrderStatus === null && value.provider === null
      && value.paymentAuthorization === null
      && (value.status !== 'Successful' || (value.successfulAttemptId === value.attemptId
        && !value.reconciliationRequired && !value.retryAllowed)));
  } else {
    requireValid(value.localTimeoutReason !== 'UPI_SIMULATED_TIMEOUT'
      && value.paymentVerified === (value.providerOrderStatus === 'paid')
      && value.paymentVerified === (value.successfulAttemptId !== null)
      && (value.status !== 'Successful' || (value.paymentVerified && value.successfulAttemptId === value.attemptId)));
  }
  requireValid(!value.retryAllowed || (!value.paymentVerified && !value.quoteExpired
    && value.successfulAttemptId === null));
  if (value.provider !== null) {
    exact(value.provider, ['orderId', 'keyId']);
    requireValid(typeof value.provider.orderId === 'string'
      && typeof value.provider.keyId === 'string'
      && /^order_[A-Za-z0-9]+$/.test(value.provider.orderId)
      && /^rzp_test_[A-Za-z0-9]+$/.test(value.provider.keyId));
  }
  if (value.paymentAuthorization !== null) {
    exact(value.paymentAuthorization, ['authorizationId', 'freshQuoteId', 'expiresAt', 'status']);
    requireValid(identifier(value.paymentAuthorization.authorizationId)
      && identifier(value.paymentAuthorization.freshQuoteId)
      && timestamp(value.paymentAuthorization.expiresAt)
      && ['checking', 'ready', 'unknown', 'expired', 'consumed'].includes(value.paymentAuthorization.status));
  }
  return /** @type {import('../models/payment').PaymentAttempt} */ (/** @type {unknown} */ (value));
}

/** @param {unknown} value @param {string} checkoutId @param {number|null} completedAt */
function validateCompletedOrder(value, checkoutId, completedAt) {
  exact(value, ['checkoutId', 'orderReference', 'source', 'completedAt', 'lines',
    'canonicalTotals', 'displayedTotals', 'shippingMethodId', 'couponCode',
    'paymentMethod', 'paymentVerified']);
  requireValid(value.checkoutId === checkoutId
    && value.orderReference === `ORD-${checkoutId.toUpperCase()}`
    && source(value.source)
    && typeof value.completedAt === 'string'
    && Number.isSafeInteger(Date.parse(value.completedAt))
    && new Date(value.completedAt).toISOString() === value.completedAt
    && (completedAt === null || Date.parse(value.completedAt) === completedAt)
    && ['standard', 'express', 'same-day'].includes(value.shippingMethodId)
    && (value.couponCode === null || (typeof value.couponCode === 'string'
      && /^[A-Z0-9_-]{1,40}$/.test(value.couponCode)))
    && ['razorpay-test', 'card-simulated', 'upi-simulated', 'cod-simulated'].includes(value.paymentMethod)
    && typeof value.paymentVerified === 'boolean'
    && (value.paymentMethod === 'razorpay-test'
      ? value.paymentVerified : !value.paymentVerified));
  /** @param {Record<string, any>} totals */
  const validateTotals = (totals) => {
    exact(totals, ['subtotal', 'discount', 'tax', 'shipping', 'total']);
    Object.values(totals).forEach(validateMoney);
  };
  validateTotals(value.canonicalTotals);
  validateTotals(value.displayedTotals);
  requireValid(Object.values(value.canonicalTotals).every((money) => money.currency === 'USD')
    && Object.values(value.displayedTotals).every((money) => (
      money.currency === value.displayedTotals.total.currency
    )));
  const ids = new Set();
  requireValid(Array.isArray(value.lines) && value.lines.length <= 100);
  value.lines.forEach((line) => {
    exact(line, ['productId', 'name', 'quantity', 'unitPrice', 'lineTotal'], ['image']);
    if (Object.hasOwn(line, 'image') && line.image !== null
      && (typeof line.image !== 'string' || !/^https?:\/\//.test(line.image))) {
      requireValid(false);
    }
    validateMoney(line.unitPrice);
    validateMoney(line.lineTotal);
    requireValid(timestamp(line.quantity) && Number(line.quantity) > 0);
    const lineMinorUnits = BigInt(line.unitPrice.minorUnits) * BigInt(line.quantity);
    requireValid(typeof line.productId === 'string' && line.productId.trim() === line.productId
      && line.productId.length > 0 && line.productId.length <= 200 && !ids.has(line.productId)
      && typeof line.name === 'string' && line.name.trim() === line.name
      && line.name.length > 0 && line.name.length <= 500
      && line.unitPrice.currency === value.displayedTotals.total.currency
      && lineMinorUnits <= BigInt(Number.MAX_SAFE_INTEGER)
      && line.lineTotal.currency === line.unitPrice.currency
      && line.lineTotal.fractionDigits === line.unitPrice.fractionDigits
      && line.lineTotal.minorUnits === Number(lineMinorUnits));
    ids.add(line.productId);
  });
  requireValid(ids.size > 0);
}

/** @param {unknown} value @param {(entry: unknown) => unknown} validate @param {number} limit */
function collection(value, validate, limit) {
  requireValid(Array.isArray(value) && value.length <= limit);
  Array.from(value).forEach(validate);
}

/** @param {unknown} value @returns {import('../models/payment').PaymentCheckout} */
function validateCheckout(value) {
  requireValid(value !== null && typeof value === 'object' && !Array.isArray(value));
  const keys = ['checkoutId', 'lifecycle', 'version', 'predecessorId', 'createdAt', 'completedAt',
    'canComplete', 'canClose', 'replacementAvailable', 'paymentBlocked', 'manualReviewRequired', 'attempts'];
  const hasCompletedOrder = Object.hasOwn(value, 'completedOrder');
  if (hasCompletedOrder) keys.push('completedOrder');
  exact(value, keys);
  requireValid(identifier(value.checkoutId) && ['open', 'completed', 'closed', 'replaced'].includes(value.lifecycle)
    && timestamp(value.version) && timestamp(value.createdAt)
    && (value.predecessorId === null || identifier(value.predecessorId))
    && (value.completedAt === null || timestamp(value.completedAt))
    && typeof value.canComplete === 'boolean' && typeof value.canClose === 'boolean'
    && ['replacementAvailable', 'paymentBlocked', 'manualReviewRequired'].every((key) => typeof value[key] === 'boolean')
    && (!value.replacementAvailable || value.lifecycle === 'open')
    && (!value.manualReviewRequired || value.paymentBlocked)
    && !(value.canComplete && value.canClose)
    && (value.lifecycle === 'open' || (!value.canComplete && !value.canClose)));
  if (hasCompletedOrder) {
    requireValid(value.lifecycle === 'completed' || value.completedOrder === null);
    if (value.completedOrder !== null) {
      validateCompletedOrder(value.completedOrder, value.checkoutId, value.completedAt);
    }
  }
  const ids = new Set();
  /** @type {import('../models/payment').PaymentAttempt[]} */
  const attempts = [];
  collection(value.attempts, (entry) => {
    const attempt = validateAttempt(entry);
    requireValid(attempt.checkoutId === value.checkoutId && !ids.has(attempt.attemptId));
    ids.add(attempt.attemptId);
    attempts.push(attempt);
  }, 100);
  if (value.completedOrder) {
    const successful = attempts.find((attempt) => attempt.status === 'Successful'
      && attempt.successfulAttemptId === attempt.attemptId
      && attempt.kind === value.completedOrder.paymentMethod);
    requireValid(successful && successful.source === value.completedOrder.source
      && successful.paymentVerified === value.completedOrder.paymentVerified);
  }
  return /** @type {import('../models/payment').PaymentCheckout} */ (
    /** @type {unknown} */ (value));
}

/** @param {unknown} value @returns {import('../models/payment').PaymentRecovery} */
function validateRecovery(value) {
  exact(value, ['checkoutId', 'checkout', 'singleUserLocalTest', 'attempts']);
  requireValid(value.singleUserLocalTest === true
    && (value.checkoutId === null || identifier(value.checkoutId)));
  if (value.checkout !== null) {
    const checkout = validateCheckout(value.checkout);
    requireValid(checkout.checkoutId === value.checkoutId && checkout.lifecycle === 'open');
  } else requireValid(value.checkoutId === null);
  const ids = new Set();
  collection(value.attempts, (entry) => {
    const attempt = validateAttempt(entry);
    requireValid(!ids.has(attempt.attemptId));
    ids.add(attempt.attemptId);
  }, 100);
  return /** @type {import('../models/payment').PaymentRecovery} */ (
    /** @type {unknown} */ (value));
}

/** @param {Operation} operation @param {unknown} value */
function validateResult(operation, value) {
  if (operation === 'quote') {
    exact(value, ['quoteId', 'checkoutId', 'source', 'revision', 'money', 'breakdown', 'expiresAt']);
    requireValid(identifier(value.quoteId) && identifier(value.checkoutId) && source(value.source)
      && typeof value.revision === 'string' && /^[a-f0-9]{64}$/.test(value.revision)
      && timestamp(value.expiresAt));
    validateMoney(value.money);
    exact(value.breakdown, ['subtotal', 'discount', 'tax', 'shipping', 'total']);
    Object.values(value.breakdown).forEach((amount) => {
      validateMoney(amount);
      requireValid(/** @type {Record<string, unknown>} */ (amount).currency
        === /** @type {Record<string, unknown>} */ (value.money).currency);
    });
    requireValid(equalMoney(value.breakdown.total, value.money));
  } else if (operation === 'getUpiQr') {
    exact(value, ['imageDataUrl']);
    requireValid(typeof value.imageDataUrl === 'string'
      && value.imageDataUrl.length <= 44000
      && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(value.imageDataUrl));
  } else if (operation === 'history') {
    exact(value, ['checkouts', 'nextCursor']);
    requireValid(value.nextCursor === null
      || (timestamp(value.nextCursor) && Number(value.nextCursor) > 0));
    const ids = new Set();
    collection(value.checkouts, (entry) => {
      const checkout = validateCheckout(entry);
      requireValid(!ids.has(checkout.checkoutId));
      ids.add(checkout.checkoutId);
    }, 50);
  } else if (operation.endsWith('Checkout')) validateCheckout(value);
  else validateAttempt(value);
}

/** @template Value @param {Value} value @returns {Readonly<Value>} */
export function freezePaymentData(value) {
  if (value && typeof value === 'object') Object.values(value).forEach(freezePaymentData);
  return Object.freeze(value);
}

const keyed = ['createAttempt', 'resumeAttempt', 'createCheckout'];
const reads = ['getAttempt', 'getCheckout', 'history', 'getUpiQr'];

/** @param {Operation} operation @param {Record<string, any>} input */
function describe(operation, input) {
  let path;
  let body = { ...input };
  if (operation === 'quote') {
    exact(input, ['checkoutId', 'source', 'items', 'shippingMethodId', 'couponCode']);
    requireValid(identifier(input.checkoutId) && source(input.source)
      && ['standard', 'express', 'same-day'].includes(input.shippingMethodId)
      && (input.couponCode === null || (typeof input.couponCode === 'string'
        && /^[A-Z0-9_-]{1,40}$/.test(input.couponCode))));
    collection(input.items, (item) => {
      exact(item, ['productId', 'quantity']);
      requireValid(typeof item.productId === 'string' && item.productId.length > 0
        && item.productId.length <= 200 && item.productId.trim() === item.productId
        && Number.isSafeInteger(item.quantity) && Number(item.quantity) > 0);
    }, 100);
    const { items } = /** @type {{items: {productId: string}[]}} */ (input);
    requireValid(items.length > 0
      && new Set(items.map((item) => item.productId)).size === items.length);
    path = '/v1/quotes';
  } else if (operation === 'createAttempt' || operation === 'resumeAttempt') {
    const simulated = operation === 'createAttempt'
      && ['card-simulated', 'upi-simulated', 'cod-simulated'].includes(input.kind);
    exact(input, operation === 'createAttempt'
      ? ['quoteId', 'expectedMoney', ...(simulated ? ['kind', input.kind === 'cod-simulated'
        ? 'cod' : input.kind === 'card-simulated' ? 'card' : 'upi'] : [])]
      : ['attemptId', 'quoteId', 'expectedMoney']);
    validateMoney(input.expectedMoney);
    requireValid(identifier(input.quoteId));
    if (input.kind === 'card-simulated') {
      exact(input.card, ['outcome']);
      requireValid(['success', 'failure', 'timeout'].includes(input.card.outcome));
    } else if (input.kind === 'cod-simulated') {
      exact(input.cod, ['contactCheck']);
      requireValid(['pass', 'fail'].includes(input.cod.contactCheck));
    } else if (simulated) {
      exact(input.upi, ['option', 'id', 'outcome']);
      requireValid(input.expectedMoney.currency === 'INR'
        && ['qr', 'id'].includes(input.upi.option)
        && ['success', 'failure', 'timeout'].includes(input.upi.outcome)
        && (input.upi.option === 'qr' ? input.upi.id === null : typeof input.upi.id === 'string'
          && /^[A-Za-z0-9][A-Za-z0-9._-]{1,63}@[A-Za-z][A-Za-z0-9]{1,31}$/.test(input.upi.id)));
    }
    path = operation === 'createAttempt' ? '/v1/attempts' : `/v1/attempts/${input.attemptId}/resume`;
  } else if (operation === 'getUpiQr') {
    exact(input, []);
    path = '/v1/upi/qr';
  } else if (operation === 'history') {
    exact(input, input.before === undefined ? [] : ['before']);
    requireValid(input.before === undefined || (timestamp(input.before) && input.before > 0));
    path = `/v1/checkouts${input.before === undefined ? '' : `?before=${input.before}`}`;
  } else if (operation === 'createCheckout') {
    exact(input, input.replacement === undefined ? ['previousCheckoutId'] : ['previousCheckoutId', 'replacement']);
    requireValid(identifier(input.previousCheckoutId));
    if (input.replacement !== undefined) {
      exact(input.replacement, ['quoteId', 'expectedMoney', 'expectedVersion', 'acknowledged']);
      validateMoney(input.replacement.expectedMoney);
      requireValid(identifier(input.replacement.quoteId)
        && timestamp(input.replacement.expectedVersion)
        && input.replacement.acknowledged === true);
    }
    path = '/v1/checkouts';
  } else if (operation.endsWith('Checkout')) {
    exact(input, ['checkoutId']);
    requireValid(identifier(input.checkoutId));
    const suffix = operation === 'getCheckout' ? '' : `/${operation === 'completeCheckout' ? 'complete' : 'close'}`;
    path = `/v1/checkouts/${input.checkoutId}${suffix}`;
    body = {};
  } else {
    exact(input, operation === 'verifyAttempt' ? ['attemptId', 'orderId', 'paymentId', 'signature'] : ['attemptId']);
    const suffixes = /** @type {Record<string, string>} */ ({
      getAttempt: '', verifyAttempt: '/verify', cancelAttempt: '/cancel', reconcileAttempt: '/reconcile',
    });
    const suffix = suffixes[operation];
    requireValid(suffix !== undefined);
    path = `/v1/attempts/${input.attemptId}${suffix}`;
  }
  if ('attemptId' in input) {
    requireValid(typeof input.attemptId === 'string'
      && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.attemptId));
    delete body.attemptId;
  }
  if (operation === 'verifyAttempt') {
    requireValid(typeof input.orderId === 'string' && typeof input.paymentId === 'string'
    && typeof input.signature === 'string' && /^order_[A-Za-z0-9]+$/.test(input.orderId)
    && /^pay_[A-Za-z0-9]+$/.test(input.paymentId) && /^[a-f0-9]{64}$/.test(input.signature));
  }
  return { path, body: reads.includes(operation) ? undefined : JSON.stringify(body) };
}

/** @param {{fetchImpl?: typeof fetch, configuration?: typeof paymentConfig,
 * origin?: () => string, now?: () => number}} [settings]
 * @returns {import('../models/payment').PaymentService} */
export default function createPaymentService({
  fetchImpl = (...args) => fetch(...args), configuration = paymentConfig,
  origin = () => globalThis.location?.origin, now = Date.now,
} = {}) {
  let token = '';
  let expiresAt = 0;
  let generation = 0;
  let disposed = false;
  let mutation = '';
  /** @type {Promise<{expiresAt: number, recovery: import('../models/payment').PaymentRecovery,
   * recoveryRequired: boolean}> | null} */
  let bootstrap = null;
  /** @type {Map<string, Promise<any>>} */
  const pending = new Map();
  /** @type {Map<string, {payload: string, key: string, uncertain: boolean}>} */
  const intents = new Map();
  const controllers = new Set();

  function available() {
    requireValid(configuration.backendOrigin === paymentConfig.backendOrigin
      && configuration.allowedOrigins.every((entry) => paymentConfig.allowedOrigins.includes(entry))
      && Number.isSafeInteger(configuration.timeoutMs)
      && configuration.timeoutMs > 0 && configuration.timeoutMs <= 45000
      && Number.isSafeInteger(configuration.maximumBytes)
      && configuration.maximumBytes > 0 && configuration.maximumBytes <= 1048576);
    if (disposed || !configuration.allowedOrigins.includes(origin())) throw new PaymentServiceError('PAYMENT_DISABLED');
  }

  /** @param {string} path @param {string | undefined} body @param {string} capability
   * @param {string | undefined} key @param {AbortSignal | undefined} signal */
  async function send(path, body, capability, key, signal) {
    available();
    const controller = new AbortController();
    controllers.add(controller);
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    let timer;
    const stopped = new Promise((resolve, reject) => {
      controller.signal.addEventListener('abort', () => {
        reject(new PaymentServiceError('REQUEST_ABORTED', body !== undefined));
      }, { once: true });
      timer = setTimeout(abort, configuration.timeoutMs);
    });
    if (signal?.aborted) abort();
    try {
      return await Promise.race([stopped, (async () => {
        const headers = {
          'X-EDS-Payment': '1',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(capability ? { Authorization: `Bearer ${capability}` } : {}),
          ...(key ? { 'Idempotency-Key': key } : {}),
        };
        const url = configuration.backendOrigin + path;
        const response = await fetchImpl(url, {
          method: body === undefined ? 'GET' : 'POST',
          headers,
          ...(body === undefined ? {} : { body }),
          credentials: 'omit',
          redirect: 'error',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          signal: controller.signal,
        });
        requireValid(!response.redirected && (!response.url || response.url === url)
          && response.headers.get('content-type')?.split(';')[0].trim() === 'application/json'
          && Number(response.headers.get('content-length') ?? 0) <= configuration.maximumBytes);
        const reader = response.body?.getReader();
        requireValid(reader);
        const decoder = new TextDecoder('utf-8', { fatal: true });
        let text = '';
        let bytes = 0;
        try {
          let chunk = await reader.read();
          while (!chunk.done) {
            bytes += chunk.value.byteLength;
            requireValid(bytes <= configuration.maximumBytes);
            text += decoder.decode(chunk.value, { stream: true });
            chunk = await reader.read();
          }
          text += decoder.decode();
        } finally { reader.cancel().catch(() => {}); }
        const data = JSON.parse(text);
        if (!response.ok) {
          exact(data, ['code']);
          requireValid(typeof data.code === 'string' && /^[A-Z][A-Z0-9_]{0,60}$/.test(data.code));
          const uncertain = response.status >= 500 && body !== undefined;
          const failure = new PaymentServiceError(data.code, uncertain);
          failure.httpStatus = response.status;
          throw failure;
        }
        return data;
      })()]);
    } catch (error) {
      if (error instanceof PaymentServiceError) {
        if (error.code === 'INVALID_DATA' && body !== undefined) error.uncertain = true;
        throw error;
      }
      throw new PaymentServiceError('PAYMENT_UNAVAILABLE', body !== undefined);
    } finally {
      clearTimeout(timer);
      controller.abort();
      controllers.delete(controller);
      signal?.removeEventListener('abort', abort);
    }
  }

  function initialize() {
    if (bootstrap) return bootstrap;
    const revision = generation;
    bootstrap = Promise.resolve().then(async () => {
      const data = await send('/v1/session', '{}', '', undefined, undefined);
      exact(data, ['token', 'expiresAt', 'checkoutId', 'checkout', 'singleUserLocalTest', 'attempts']);
      requireValid(typeof data.token === 'string' && /^[a-f0-9]{64}$/.test(data.token)
        && timestamp(data.expiresAt) && Number(data.expiresAt) > now());
      const { token: capability, expiresAt: expiry, ...rest } = data;
      const recovery = validateRecovery(rest);
      requireValid(revision === generation);
      token = capability;
      expiresAt = Number(expiry);
      return freezePaymentData({
        expiresAt,
        recovery,
        recoveryRequired: [...intents.values()].some((entry) => entry.uncertain),
      });
    }).finally(() => { bootstrap = null; });
    return bootstrap;
  }

  /** @template {Operation} Name @param {Name} operation @param {Inputs[Name]} input
   * @param {import('../models/payment').PaymentRequestOptions} [options]
  * @returns {Promise<{data: Results[Name], expiresAt: number, recoveryRequired: boolean}>} */
  function execute(operation, input, { operationId, signal } = {}) {
    let description;
    let intent;
    let requestInput;
    try {
      available();
      if (signal?.aborted) throw new PaymentServiceError('REQUEST_ABORTED');
      requestInput = JSON.parse(JSON.stringify(input));
      description = describe(operation, requestInput);
      if (keyed.includes(operation)) {
        requireValid(identifier(operationId));
        const identity = `${operation}:${operationId}`;
        const payload = JSON.stringify(requestInput);
        intent = intents.get(identity);
        if (intent && intent.payload !== payload) throw new PaymentServiceError('IDEMPOTENCY_CONFLICT');
        if (intent && !intent.uncertain && [...intents.values()].some((entry) => entry.uncertain)) {
          throw new PaymentServiceError('RECOVERY_REQUIRED');
        }
        if (!intent) {
          if (intents.size >= 128) throw new PaymentServiceError('RECOVERY_REQUIRED');
          if ([...intents.values()].some((entry) => entry.uncertain)) throw new PaymentServiceError('RECOVERY_REQUIRED');
          intent = { payload, key: crypto.randomUUID(), uncertain: false };
          intents.set(identity, intent);
        }
      }
    } catch (error) {
      return Promise.reject(error instanceof PaymentServiceError ? error : new PaymentServiceError('INVALID_DATA'));
    }
    const { path, body } = description;
    const identity = `${operation}:${operationId ?? ''}:${JSON.stringify(requestInput)}`;
    const existing = pending.get(identity);
    if (existing) return existing;
    if (body !== undefined && mutation) return Promise.reject(new PaymentServiceError('PAYMENT_BUSY'));
    if (body !== undefined) mutation = identity;
    const reserved = intent;
    const request = Promise.resolve().then(async () => {
      if (!token || expiresAt <= now()) await initialize();
      let data;
      try { data = await send(path, body, token, reserved?.key, signal); } catch (error) {
        if (!(error instanceof PaymentServiceError) || error.httpStatus !== 401
          || !['SESSION_EXPIRED', 'SESSION_REQUIRED'].includes(error.code)) throw error;
        await initialize();
        data = await send(path, body, token, reserved?.key, signal);
      }
      validateResult(operation, data);
      const record = /** @type {Record<string, any>} */ (data);
      const supplied = /** @type {Record<string, any>} */ (requestInput);
      requireValid(!supplied.checkoutId || record.checkoutId === supplied.checkoutId);
      requireValid(!supplied.source || record.source === supplied.source);
      if (operation === 'completeCheckout') requireValid(record.lifecycle === 'completed');
      if (operation === 'closeCheckout') requireValid(record.lifecycle === 'closed');
      if (operation === 'createCheckout') {
        requireValid(record.predecessorId === supplied.previousCheckoutId);
      }
      if (operation !== 'resumeAttempt' && supplied.attemptId) {
        requireValid(record.attemptId === supplied.attemptId);
      }
      if (operation === 'createAttempt') {
        requireValid(record.quoteId === supplied.quoteId
        && equalMoney(record.money, supplied.expectedMoney)
        && record.kind === (supplied.kind ?? 'razorpay-test'));
      }
      if (operation === 'resumeAttempt') {
        const authorization = record.paymentAuthorization;
        requireValid(equalMoney(record.money, supplied.expectedMoney)
        && (record.paymentVerified || authorization?.freshQuoteId === supplied.quoteId));
      }
      if (reserved) reserved.uncertain = false;
      return freezePaymentData({
        data,
        expiresAt,
        recoveryRequired: [...intents.values()].some((entry) => entry.uncertain),
      });
    }).catch((error) => {
      const failure = error instanceof PaymentServiceError ? error : new PaymentServiceError();
      if (body !== undefined && failure.code === 'INVALID_DATA') failure.uncertain = true;
      if (reserved && failure.uncertain) reserved.uncertain = true;
      throw failure;
    }).finally(() => {
      pending.delete(identity);
      if (mutation === identity) mutation = '';
    });
    pending.set(identity, request);
    return request;
  }

  return {
    initialize,
    execute,
    dispose() {
      disposed = true; generation += 1; token = ''; expiresAt = 0;
      controllers.forEach((controller) => controller.abort());
      intents.clear();
    },
  };
}
