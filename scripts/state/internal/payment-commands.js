import createPaymentService, { PaymentServiceError } from '../../services/payment-service.js';

/** @typedef {import('../../models/product-discovery').ProductDiscoveryState} AppState */
/** @typedef {import('../../models/product-discovery').ProductSourceSelection} SourceSelection */
/** @typedef {import('../../models/payment').PaymentState} PaymentState */
/** @typedef {import('../../models/payment').PaymentService} PaymentClient */
/** @typedef {import('../../models/payment').PaymentSubmissionInput} SubmissionInput */
/** @typedef {import('../../models/payment').PaymentSubmissionResult} Submission */
/** @typedef {import('../../models/order').CompletedOrderSnapshot} Order */
/** @typedef {{service?: PaymentClient, signal?: AbortSignal}} CommandOptions */

/** @param {{
 * getState: () => Pick<AppState, 'payment'>,
 * publishPayment: (payment: PaymentState) => AppState,
 * resolveSourceSelection: () => SourceSelection,
 * canSubmitItems?: (items: SubmissionInput['items']) => boolean
 * }} dependencies */
export default function createPaymentCommands({
  getState, publishPayment: publish, resolveSourceSelection, canSubmitItems = () => true,
}) {
  /** @type {PaymentClient | undefined} */
  let paymentService;
  // Operation-prefixed keys preserve each cached promise's result type.
  /** @type {Map<string, Promise<Submission | Order | string>>} */
  const paymentRequests = new Map();
  let paymentGeneration = 0;
  /** @type {object | null} */
  let paymentProjection = null;

  /** @param {Partial<PaymentState>} changes */
  function publishPayment(changes) {
    return publish(Object.freeze({ ...getState().payment, ...changes }));
  }

  /** @param {PaymentClient} [service] */
  function paymentClient(service) {
    if (service && paymentService && service !== paymentService) {
      throw new PaymentServiceError('PAYMENT_BUSY');
    }
    paymentService ??= service ?? createPaymentService();
    return paymentService;
  }

  /** @param {Submission} result */
  function applySubmission(result) {
    const payment = Object.freeze({
      ...getState().payment,
      status: result.status,
      submissionId: result.submissionId,
      orderId: result.orderId,
      order: result.order ?? null,
      errorCode: null,
    });
    publish(payment);
    return result;
  }

  /** @param {Submission} result @param {string} submissionId
   * @param {SourceSelection['source']} source @param {boolean} uncertain
   * @param {string} [expectedOrderId] */
  function validatePaymentSubmission(result, submissionId, source, uncertain, expectedOrderId) {
    if (result?.submissionId !== submissionId
      || (expectedOrderId !== undefined && result.orderId !== expectedOrderId)
      || (result.status === 'successful' && (!result.order
        || result.orderId !== result.order.orderId || result.order.source !== source))) {
      throw new PaymentServiceError('INVALID_DATA', uncertain);
    }
    return result;
  }

  /** @template {Submission | Order | string} Result
   * @param {string} identity @param {() => Promise<Result>} start
   * @param {(result: Result) => unknown} apply
   * @param {{onStart?: () => unknown, onError?: (error: PaymentServiceError) => unknown,
   * projectsOrder?: boolean}} [options] */
  function trackPaymentRequest(identity, start, apply, {
    onStart, onError, projectsOrder = true,
  } = {}) {
    const generation = paymentGeneration;
    const owner = {};
    if (projectsOrder) paymentProjection = owner;
    /** @type {Promise<Result>} */
    let request;
    const ownsPublication = () => generation === paymentGeneration
      && paymentRequests.get(identity) === request
      && (!projectsOrder || paymentProjection === owner);
    /** @type {((value: Result | PromiseLike<Result>) => void) | undefined} */
    let resolveRequest;
    /** @type {((reason: unknown) => void) | undefined} */
    let rejectRequest;
    /** @type {Promise<Result>} */
    const response = new Promise((resolve, reject) => {
      resolveRequest = resolve;
      rejectRequest = reject;
    });
    request = response.then((result) => {
      if (ownsPublication()) apply(result);
      return result;
    }, (error) => {
      if (ownsPublication()) onError?.(error);
      throw error;
    }).finally(() => {
      if (paymentRequests.get(identity) === request) paymentRequests.delete(identity);
    });
    paymentRequests.set(identity, request);
    // The Promise executor synchronously assigns both callbacks before dispatch.
    try {
      onStart?.();
      /** @type {NonNullable<typeof resolveRequest>} */ (resolveRequest)(start());
    } catch (error) {
      /** @type {NonNullable<typeof rejectRequest>} */ (rejectRequest)(error);
    }
    return request;
  }

  /** @param {SubmissionInput} input @param {string} submissionId
   * @param {CommandOptions & {canSubmit?: () => boolean}} [options] */
  function submitPayment(input, submissionId, {
    service,
    signal,
    canSubmit,
  } = {}) {
    const selection = resolveSourceSelection();
    if (!selection.explicit) return Promise.reject(new PaymentServiceError('PAYMENT_DISABLED'));
    if (input.source !== selection.source) return Promise.reject(new PaymentServiceError('SOURCE_MISMATCH'));
    const identity = `submit:${submissionId}`;
    if (paymentRequests.has(identity)) {
      return /** @type {Promise<Submission>} */ (paymentRequests.get(identity));
    }
    if (Array.isArray(input.items) && !canSubmitItems(input.items)) {
      return Promise.reject(new PaymentServiceError('PAYMENT_DISABLED'));
    }
    const client = paymentClient(service);
    const generation = paymentGeneration;
    const request = trackPaymentRequest(
      identity,
      () => {
        if (!canSubmitItems(input.items)) throw new PaymentServiceError('PAYMENT_DISABLED');
        if (canSubmit && (generation !== paymentGeneration || !canSubmit())) {
          throw new PaymentServiceError('PAYMENT_DISABLED');
        }
        return client.submitOrder(input, submissionId, signal ? { signal } : {}).then((result) => (
          validatePaymentSubmission(result, submissionId, selection.source, true)
        ));
      },
      applySubmission,
      {
        onStart: () => publishPayment({
          status: 'processing',
          method: input.payment.method,
          submissionId,
          orderId: null,
          order: null,
          errorCode: null,
        }),
        onError: (error) => publishPayment({
          status: error.uncertain ? 'unknown' : 'failed',
          submissionId,
          errorCode: error.code ?? 'PAYMENT_UNAVAILABLE',
        }),
      },
    );
    return request;
  }

  /** @param {string} submissionId
   * @param {CommandOptions & {expectedOrderId?: string}} [options] */
  function checkPaymentSubmission(submissionId, {
    service,
    signal,
    expectedOrderId,
  } = {}) {
    const identity = `submission:${submissionId}`;
    if (paymentRequests.has(identity)) {
      return /** @type {Promise<Submission>} */ (paymentRequests.get(identity));
    }
    const client = paymentClient(service);
    const { source } = resolveSourceSelection();
    return trackPaymentRequest(
      identity,
      () => client.getSubmission(submissionId, signal ? { signal } : {}).then((result) => (
        validatePaymentSubmission(result, submissionId, source, false, expectedOrderId)
      )),
      applySubmission,
    );
  }

  /** @param {string} orderId @param {CommandOptions} [options] */
  function loadCompletedOrder(orderId, {
    service,
    signal,
  } = {}) {
    const identity = `order:${orderId}`;
    if (paymentRequests.has(identity)) {
      return /** @type {Promise<Order>} */ (paymentRequests.get(identity));
    }
    const client = paymentClient(service);
    const { source } = resolveSourceSelection();
    return trackPaymentRequest(
      identity,
      () => client.getOrder(orderId, signal ? { signal } : {}).then((order) => {
        if (order?.orderId !== orderId || order.source !== source) {
          throw new PaymentServiceError('INVALID_DATA');
        }
        return order;
      }),
      (order) => {
        publishPayment({
          status: 'successful',
          method: order.paymentMethod,
          orderId,
          order,
          submissionId: null,
          errorCode: null,
        });
      },
    );
  }

  /** @param {CommandOptions} [options] */
  function loadUpiQr({
    service,
    signal,
  } = {}) {
    const identity = 'upi-qr';
    if (paymentRequests.has(identity)) {
      return /** @type {Promise<string>} */ (paymentRequests.get(identity));
    }
    const client = paymentClient(service);
    return trackPaymentRequest(
      identity,
      () => client.getUpiQr(signal ? { signal } : {}),
      (upiQr) => publishPayment({ upiQr }),
      { projectsOrder: false },
    );
  }

  function resetPayment() {
    paymentGeneration += 1;
    paymentProjection = null;
    paymentRequests.clear();
    return publish(Object.freeze({
      upiQr: getState().payment.upiQr,
      status: 'idle',
      method: null,
      submissionId: null,
      orderId: null,
      order: null,
      errorCode: null,
    }));
  }

  return {
    submitPayment, checkPaymentSubmission, loadCompletedOrder, loadUpiQr, resetPayment,
  };
}
