import createPaymentService, { PaymentServiceError } from '../../services/payment-service.js';
import { PAYMENT_ADMISSION_REJECTION_CODES } from '../../constants/payment-constants.js';
import createAccountService from '../../services/account-service.js';

/** @typedef {import('../../models/product-discovery').ProductDiscoveryState} AppState */
/** @typedef {import('../../models/product-discovery').ProductSourceSelection} SourceSelection */
/** @typedef {import('../../models/payment').PaymentState} PaymentState */
/** @typedef {import('../../models/payment').PaymentService} PaymentClient */
/** @typedef {import('../../models/payment').PaymentSubmissionInput} SubmissionInput */
/** @typedef {import('../../models/payment').PaymentSubmissionResult} Submission */
/** @typedef {import('../../models/customer-payment').CustomerOrderSnapshot} Order */
/** @typedef {import('../../models/payment').PaymentRequestOptions
 * & {service?: PaymentClient}} CommandOptions */

/** @param {{
 * getState: () => Pick<AppState, 'payment'>,
 * publishPayment: (payment: PaymentState) => AppState,
 * resolveSourceSelection: () => SourceSelection,
 * canSubmitItems?: (items: SubmissionInput['items']) => boolean,
 * canSubmitCart?:
 * (input: import('../../models/customer-payment').AccountCartPaymentInput) => boolean,
 * getCustomerAccess?: () => {customerId: string, epoch: number, isCurrent: () => boolean} | null,
 * onUnauthorized?: () => void
 * }} dependencies */
export default function createPaymentCommands({
  getState, publishPayment: publish, resolveSourceSelection, canSubmitItems = () => true,
  canSubmitCart = () => false,
  getCustomerAccess = () => null, onUnauthorized = () => {},
}) {
  /** @type {PaymentClient | undefined} */
  let paymentService;
  // Operation-prefixed keys preserve each cached promise's result type.
  /** @type {Map<string, Promise<Submission | Order | string | null>>} */
  const paymentRequests = new Map();
  let paymentGeneration = 0;
  let codSequence = 0;
  /** @type {object | null} */
  let paymentProjection = null;

  /** @param {Partial<PaymentState>} changes */
  function publishPayment(changes) {
    return publish(Object.freeze({
      ...getState().payment,
      ...changes,
      ...(changes.codVerification ? {
        codVerification: Object.freeze(changes.codVerification),
      } : {}),
    }));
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
    const current = getState().payment;
    const payment = Object.freeze({
      ...current,
      status: result.status,
      submissionId: result.submissionId,
      orderId: result.orderId,
      order: result.order ?? null,
      errorCode: null,
      ...(current.codVerification ? {
        codVerification: Object.freeze({
          status: 'idle',
          maskedMobile: current.codVerification.maskedMobile ?? null,
        }),
      } : {}),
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

  /** @template {Submission | Order | string | null} Result
   * @param {string} identity @param {() => Promise<Result>} start
   * @param {(result: Result) => unknown} apply
   * @param {{onStart?: () => unknown, onError?: (error: PaymentServiceError) => unknown,
   * projectsOrder?: boolean, isCurrent?: () => boolean}} [options] */
  function trackPaymentRequest(identity, start, apply, {
    onStart, onError, projectsOrder = true, isCurrent = () => true,
  } = {}) {
    const generation = paymentGeneration;
    const owner = {};
    if (projectsOrder) paymentProjection = owner;
    /** @type {Promise<Result>} */
    let request;
    const ownsPublication = () => isCurrent() && generation === paymentGeneration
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
      if (!isCurrent()) {
        throw new PaymentServiceError('PAYMENT_SUPERSEDED');
      }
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

  /** @param {CommandOptions} options */
  function customerRequest(options) {
    const principal = getCustomerAccess();
    if (!principal) return null;
    const generation = paymentGeneration;
    const canDispatch = () => principal.isCurrent()
      && (!options.canDispatch || options.canDispatch());
    return {
      principal,
      canDispatch,
      options: {
        customerId: principal.customerId,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.onDispatch ? { onDispatch: options.onDispatch } : {}),
        canDispatch: () => generation === paymentGeneration && canDispatch(),
        onUnauthorized() {
          if (generation === paymentGeneration && canDispatch()) onUnauthorized();
        },
      },
    };
  }

  /** @param {SubmissionInput
   * | import('../../models/customer-payment').AccountCartPaymentInput} input
   * @param {string} submissionId
   * @param {CommandOptions & {canSubmit?: () => boolean}} [options] */
  function submitPayment(input, submissionId, {
    service,
    signal,
    canSubmit, canDispatch, onDispatch,
  } = {}) {
    const customer = customerRequest({
      ...(signal ? { signal } : {}),
      ...(canDispatch ? { canDispatch } : {}),
      ...(onDispatch ? { onDispatch } : {}),
    });
    if (!customer) return Promise.reject(new PaymentServiceError('AUTHENTICATION_REQUIRED'));
    const selection = resolveSourceSelection();
    if (!selection.explicit) return Promise.reject(new PaymentServiceError('PAYMENT_DISABLED'));
    if (input.source !== selection.source) return Promise.reject(new PaymentServiceError('SOURCE_MISMATCH'));
    const account = 'cart' in input;
    const identity = `${customer.principal.customerId}:${customer.principal.epoch}:${selection.source}:${account ? 'cart-submit' : 'submit'}:${submissionId}`;
    if (paymentRequests.has(identity)) {
      return /** @type {Promise<Submission>} */ (paymentRequests.get(identity));
    }
    const allowed = () => ('cart' in input ? canSubmitCart(input) : canSubmitItems(input.items));
    if (account && (['processing', 'unknown'].includes(getState().payment.status)
      || [...paymentRequests.keys()].some((key) => /:(cart-submit|submit):/.test(key)))) {
      return Promise.reject(new PaymentServiceError('PAYMENT_UNRESOLVED'));
    }
    if (!allowed()) {
      return Promise.reject(new PaymentServiceError('PAYMENT_DISABLED'));
    }
    const client = paymentClient(service);
    const generation = paymentGeneration;
    const request = trackPaymentRequest(
      identity,
      () => {
        if (!allowed()) throw new PaymentServiceError('PAYMENT_DISABLED');
        if (canSubmit && (generation !== paymentGeneration || !canSubmit())) {
          throw new PaymentServiceError('PAYMENT_DISABLED');
        }
        const options = {
          ...customer.options,
          canDispatch: () => generation === paymentGeneration && customer.canDispatch()
            && allowed()
            && (!canSubmit || canSubmit()),
        };
        const submission = 'cart' in input
          ? client.submitCartOrder(input, submissionId, options)
          : client.submitOrder(input, submissionId, options);
        return submission.then((result) => (
          validatePaymentSubmission(result, submissionId, selection.source, true)
        ));
      },
      applySubmission,
      {
        isCurrent: customer.canDispatch,
        onStart: () => publishPayment({
          status: 'processing',
          method: input.payment.method,
          submissionId,
          orderId: null,
          order: null,
          errorCode: null,
        }),
        onError: (error) => {
          const status = error.uncertain ? 'unknown' : 'failed';
          return publishPayment({
            status: error.httpStatus > 0 && PAYMENT_ADMISSION_REJECTION_CODES.includes(error.code)
              ? 'idle' : status,
            submissionId,
            errorCode: error.code ?? 'PAYMENT_UNAVAILABLE',
          });
        },
      },
    );
    return request;
  }

  /** @param {string} submissionId
   * @param {CommandOptions & {expectedOrderId?: string,
   * mode?: 'legacy'|'account-cart'}} [options] */
  function checkPaymentSubmission(submissionId, {
    service,
    signal,
    expectedOrderId, canDispatch, mode = 'legacy',
  } = {}) {
    const customer = customerRequest({
      ...(signal ? { signal } : {}), ...(canDispatch ? { canDispatch } : {}),
    });
    if (!customer) return Promise.reject(new PaymentServiceError('AUTHENTICATION_REQUIRED'));
    const { source } = resolveSourceSelection();
    const identity = `${customer.principal.customerId}:${customer.principal.epoch}:${source}:${mode}:submission:${submissionId}`;
    if (paymentRequests.has(identity)) {
      return /** @type {Promise<Submission>} */ (paymentRequests.get(identity));
    }
    const client = paymentClient(service);
    return trackPaymentRequest(
      identity,
      () => (mode === 'account-cart'
        ? client.getCartSubmission(submissionId, customer.options)
        : client.getSubmission(submissionId, customer.options)).then((result) => (
        validatePaymentSubmission(result, submissionId, source, false, expectedOrderId)
      )),
      applySubmission,
      { isCurrent: customer.canDispatch },
    );
  }

  /** @param {string} orderId @param {CommandOptions} [options] */
  function loadCompletedOrder(orderId, {
    service,
    signal, canDispatch,
  } = {}) {
    const customer = customerRequest({
      ...(signal ? { signal } : {}), ...(canDispatch ? { canDispatch } : {}),
    });
    if (!customer) return Promise.reject(new PaymentServiceError('AUTHENTICATION_REQUIRED'));
    const { source } = resolveSourceSelection();
    const identity = `${customer.principal.customerId}:${customer.principal.epoch}:${source}:order:${orderId}`;
    if (paymentRequests.has(identity)) {
      return /** @type {Promise<Order>} */ (paymentRequests.get(identity));
    }
    const client = paymentClient(service);
    return trackPaymentRequest(
      identity,
      () => client.getOrder(orderId, customer.options).then((order) => {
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
      { isCurrent: customer.canDispatch },
    );
  }

  /** @param {CommandOptions} [options] */
  function loadUpiQr({
    service,
    signal, canDispatch,
  } = {}) {
    const customer = customerRequest({
      ...(signal ? { signal } : {}), ...(canDispatch ? { canDispatch } : {}),
    });
    if (!customer) return Promise.reject(new PaymentServiceError('AUTHENTICATION_REQUIRED'));
    const { source } = resolveSourceSelection();
    const identity = `${customer.principal.customerId}:${customer.principal.epoch}:${source}:upi-qr`;
    if (paymentRequests.has(identity)) {
      return /** @type {Promise<string>} */ (paymentRequests.get(identity));
    }
    const client = paymentClient(service);
    return trackPaymentRequest(
      identity,
      () => client.getUpiQr(customer.options),
      (upiQr) => publishPayment({ upiQr }),
      { projectsOrder: false, isCurrent: customer.canDispatch },
    );
  }

  /** @param {CommandOptions & {mode?: 'legacy'|'account-cart'}} [options] */
  function discoverPaymentSubmission(options = {}) {
    const customer = customerRequest(options);
    if (!customer) return Promise.reject(new PaymentServiceError('AUTHENTICATION_REQUIRED'));
    const { source } = resolveSourceSelection();
    const mode = options.mode ?? 'legacy';
    const identity = `${customer.principal.customerId}:${customer.principal.epoch}:${source}:${mode}:unresolved`;
    if (paymentRequests.has(identity)) {
      return /** @type {Promise<Submission | null>} */ (paymentRequests.get(identity));
    }
    return trackPaymentRequest(
      identity,
      () => {
        const service = paymentClient(options.service);
        return mode === 'account-cart' ? service.getCartUnresolved(source, customer.options)
          : service.getUnresolved(source, customer.options);
      },
      (result) => { if (result) applySubmission(result); },
      { isCurrent: customer.canDispatch },
    );
  }

  function resetPayment() {
    codSequence += 1;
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

  function clearCodVerification() {
    codSequence += 1;
    return publishPayment({ codVerification: null });
  }
  /** @param {CommandOptions} [options] */
  async function loadCodProfile(options = {}) {
    const customer = customerRequest(options);
    if (!customer) throw new PaymentServiceError('AUTHENTICATION_REQUIRED');
    codSequence += 1;
    const sequence = codSequence;
    publishPayment({ codVerification: { status: 'loading' } });
    try {
      const profile = await createAccountService().profile(customer.options);
      if (!customer.canDispatch() || sequence !== codSequence) {
        throw new PaymentServiceError('PAYMENT_SUPERSEDED');
      }
      const { mobile } = profile;
      return publishPayment({
        codVerification: {
          status: mobile ? 'idle' : 'missing',
          maskedMobile: mobile ? `${'*'.repeat(mobile.length - 4)}${mobile.slice(-4)}` : null,
        },
      });
    } catch (error) {
      if (customer.canDispatch() && sequence === codSequence) {
        publishPayment({ codVerification: { status: 'error', errorCode: 'COD_PROFILE_UNAVAILABLE' } });
      }
      throw error;
    }
  }
  /** @param {'send'|'resend'|'verify'} action @param {unknown} input
   * @param {CommandOptions & {intent?:string}} [options] */
  async function requestCodVerification(action, input, options = {}) {
    const customer = customerRequest(options);
    if (!customer) throw new PaymentServiceError('AUTHENTICATION_REQUIRED');
    codSequence += 1;
    const sequence = codSequence;
    const previous = getState().payment.codVerification;
    /** @type {import('../../models/payment').CodVerificationState} */
    const pending = {
      ...previous,
      ...(options.intent ? { intent: options.intent } : {}),
      status: action === 'verify' ? 'verifying' : 'sending',
      errorCode: null,
    };
    publishPayment({ codVerification: pending });
    try {
      const result = await paymentClient(options.service).codVerification(
        action,
        input,
        customer.options,
      );
      if (!customer.canDispatch() || sequence !== codSequence) {
        throw new PaymentServiceError('PAYMENT_SUPERSEDED');
      }
      publishPayment({
        codVerification: { ...pending, ...result, status: result.verified ? 'verified' : 'pending' },
      });
      return result;
    } catch (error) {
      if (customer.canDispatch() && sequence === codSequence) {
        publishPayment({
          codVerification: {
            ...pending,
            status: 'error',
            errorCode: error instanceof PaymentServiceError ? error.code : 'PAYMENT_UNAVAILABLE',
          },
        });
      }
      throw error;
    }
  }

  return {
    clearCodVerification,
    loadCodProfile,
    requestCodVerification,
    submitPayment,
    checkPaymentSubmission,
    discoverPaymentSubmission,
    loadCompletedOrder,
    loadUpiQr,
    resetPayment,
  };
}
