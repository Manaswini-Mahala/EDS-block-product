import { validPurchasedLines } from '../services/payment-recovery-service.js';
import { cartIdentity } from '../selectors/cart-selectors.js';
import { PAYMENT_ADMISSION_REJECTION_CODES } from '../constants/payment-constants.js';

/** @typedef {import('../models/payment').PaymentSubmissionInput['payment']} Payment */
/** @typedef {import('../models/payment').PaymentWorkflowOwner} Owner */
/** @typedef {import('../models/payment').PaymentWorkflowOutcome} Outcome */
/** @typedef {import('../models/payment').PaymentRecoveryTicket} Ticket */
/** @typedef {import('../models/payment').PaymentSubmissionResult} Submission */
/** @typedef {import('../models/payment').PaymentCompletionOutcome} Completion */
/** @typedef {import('../models/commerce').CartItem} Line */
/** @typedef {{payment: Payment, owners: Map<Owner, boolean>, retired: boolean,
 * promise: Promise<Outcome>}} Flight */

/** @param {unknown} error */
function errorCode(error) {
  return typeof error === 'object' && error !== null && 'code' in error
    && typeof error.code === 'string' ? error.code : null;
}
/** @param {unknown} error */
function uncertain(error) {
  return typeof error === 'object' && error !== null && 'uncertain' in error && error.uncertain === true;
}
/** @param {readonly Line[]} original @param {readonly Line[]} purchased */
function matchingLines(original, purchased) {
  const proof = original.map(({ productId, variantId, quantity }) => ({
    productId, quantity, ...(variantId === undefined ? {} : { variantId }),
  }));
  if (!validPurchasedLines(proof) || original.length !== purchased.length) return false;
  const quantities = new Map(original.map((line) => [
    cartIdentity(line.productId, line.variantId), line.quantity,
  ]));
  return purchased.every((line) => (
    quantities.get(cartIdentity(line.productId, line.variantId)) === line.quantity
  ));
}

/** @param {import('../models/payment').PaymentWorkflowDependencies} dependencies */
export default function createPaymentWorkflow({
  source, recovery, createSubmissionId, submitPayment, checkPaymentSubmission,
  discoverPaymentSubmission, clearPurchasedCartOnce, onRecoveryChange = () => {},
  mode = 'legacy', refreshAccountCart,
}) {
  /** @type {Flight|null} */
  let flight = null;
  /** @param {Submission} result @param {string} id */
  function consistent(result, id) {
    return result.submissionId === id && (result.status !== 'successful'
      || (result.orderId === result.order.orderId && result.order.source === source));
  }
  /** @param {Flight} entry */
  function current(entry) {
    return flight === entry && !entry.retired
      && [...entry.owners.keys()].some((owner) => owner.isCurrent());
  }
  /** @param {Flight} entry */
  function authorized(entry) {
    if (!current(entry)) return false;
    return [...entry.owners].some(([owner, allowed]) => {
      if (owner.isCurrent() && (allowed || owner.authorizeSubmission())) {
        entry.owners.set(owner, true);
        return current(entry) && owner.isCurrent();
      }
      return false;
    });
  }
  /** @param {import('../models/order').CompletedOrderSnapshot} order
   * @param {() => boolean} isCurrent @param {Ticket|null} ticket
   * @param {boolean} [acknowledge] @returns {Completion} */
  function reconcileLegacy(order, isCurrent, ticket, acknowledge = false) {
    let cart = /** @type {Completion['cart']} */ ('pending');
    let marker = /** @type {Completion['recovery']} */ (ticket ? 'retained' : 'none');
    let cleanupCode = 'CART_PROVENANCE_UNAVAILABLE';
    if (isCurrent() && ticket && ticket.source === order.source && recovery.owns(ticket)
      && ticket.purchasedLines && matchingLines(ticket.purchasedLines, order.lines)) {
      try {
        if (clearPurchasedCartOnce(order.orderId, ticket.purchasedLines)) {
          cart = 'reconciled';
          cleanupCode = '';
        } else cleanupCode = 'CART_RECONCILIATION_FAILED';
      } catch { cleanupCode = 'CART_RECONCILIATION_FAILED'; }
      // Retain original provenance until Confirmation verifies the submission/order binding.
      if (acknowledge && cart === 'reconciled' && isCurrent() && recovery.owns(ticket)) {
        const saved = recovery.acknowledge(ticket);
        if (!saved.ticket) marker = 'cleared';
      }
    } else if (ticket && !recovery.owns(ticket)) marker = 'superseded';
    onRecoveryChange();
    return Object.freeze({
      order,
      cart,
      recovery: marker,
      storageStatus: recovery.peek().status,
      ...(cleanupCode ? { cleanupCode } : {}),
    });
  }
  /** @param {import('../models/order').CompletedOrderSnapshot} order
   * @param {() => boolean} isCurrent @param {Ticket|null} ticket
   * @param {boolean} [acknowledge] @param {Submission} [submission]
   * @returns {Promise<Completion>} */
  async function reconcile(order, isCurrent, ticket, acknowledge, submission) {
    const account = submission?.cart?.mode === 'account-cart';
    if (!account && ticket?.mode !== 'account-cart') {
      return reconcileLegacy(order, isCurrent, ticket, acknowledge);
    }
    const pending = () => Object.freeze({
      order,
      cart: /** @type {const} */ ('pending'),
      recovery: /** @type {const} */ ('retained'),
      storageStatus: recovery.peek().status,
      cleanupCode: 'ACCOUNT_CART_REFRESH_REQUIRED',
    });
    if (!account || submission.cart?.mode !== 'account-cart'
      || submission.cart.status !== 'reconciled' || !isCurrent()
      || !ticket || !recovery.owns(ticket) || !refreshAccountCart
      || (ticket.cartRevision !== null && ticket.cartRevision !== undefined
        && ticket.cartRevision !== submission.cart.admittedRevision)) return pending();
    try {
      await refreshAccountCart(isCurrent);
    } catch {
      return pending();
    }
    if (!isCurrent() || !recovery.owns(ticket)) return pending();
    const saved = acknowledge ? recovery.acknowledge(ticket) : recovery.peek();
    onRecoveryChange();
    return Object.freeze({
      order,
      cart: 'reconciled',
      recovery: saved.ticket ? 'retained' : 'cleared',
      storageStatus: saved.status,
    });
  }
  /** @param {Ticket} ticket @param {() => boolean} isCurrent
   * @returns {Promise<{submission?: Submission, outcome?: Outcome}>} */
  async function lookup(ticket, isCurrent) {
    try {
      const result = await checkPaymentSubmission(ticket.submissionId, {
        mode: ticket.mode ?? 'legacy',
      });
      if (!isCurrent() || !recovery.owns(ticket)) return { outcome: { kind: 'retired' } };
      if (!consistent(result, ticket.submissionId)) return { outcome: { kind: 'recovery_failed', code: 'INVALID_DATA' } };
      if (ticket.mode === 'account-cart' && (result.cart?.mode !== 'account-cart'
        || (ticket.cartRevision !== null && ticket.cartRevision !== undefined
          && ticket.cartRevision !== result.cart.admittedRevision))) {
        return { outcome: { kind: 'recovery_failed', code: 'INVALID_DATA' } };
      }
      if (ticket.mode !== 'account-cart' && result.cart?.mode === 'account-cart') {
        return { outcome: { kind: 'recovery_failed', code: 'INVALID_DATA' } };
      }
      return { submission: result };
    } catch (error) {
      if (!isCurrent() || !recovery.owns(ticket)) return { outcome: { kind: 'retired' } };
      if (!errorCode(error)) throw error;
      return { outcome: { kind: 'recovery_failed', code: errorCode(error) ?? 'PAYMENT_UNAVAILABLE' } };
    }
  }
  /** @param {() => boolean} isCurrent @returns {Promise<Outcome|null>} */
  async function discover(isCurrent) {
    try {
      const result = await discoverPaymentSubmission();
      if (!isCurrent()) return { kind: 'retired' };
      if (result === null) return null;
      if (result.status !== 'processing' && result.status !== 'unknown') return { kind: 'recovery_failed', code: 'INVALID_DATA' };
      recovery.remember(result.submissionId, null, {
        mode: result.cart?.mode === 'account-cart' ? 'account-cart' : 'legacy',
      });
      onRecoveryChange();
      return { kind: result.status };
    } catch (error) {
      if (!isCurrent()) return { kind: 'retired' };
      if (!errorCode(error)) throw error;
      return { kind: 'recovery_failed', code: errorCode(error) ?? 'PAYMENT_UNAVAILABLE' };
    }
  }
  /** @param {Submission} result @param {Ticket} ticket @param {() => boolean} isCurrent
   * @returns {Promise<Outcome>} */
  async function recovered(result, ticket, isCurrent) {
    if (result.status === 'successful') {
      return {
        kind: 'successful',
        origin: 'recovered',
        submission: result,
        ...await reconcile(result.order, isCurrent, ticket, false, result),
      };
    }
    if (['failed', 'timed_out'].includes(result.status) && isCurrent()) {
      if (result.cart?.mode === 'account-cart') {
        if (result.cart.status !== 'released' || !refreshAccountCart) {
          return { kind: 'recovery_failed', code: 'ACCOUNT_CART_REFRESH_REQUIRED' };
        }
        try { await refreshAccountCart(isCurrent); } catch {
          return { kind: 'recovery_failed', code: 'ACCOUNT_CART_REFRESH_REQUIRED' };
        }
        if (!isCurrent() || !recovery.owns(ticket)) return { kind: 'retired' };
      } else if (ticket.mode === 'account-cart') {
        return { kind: 'recovery_failed', code: 'INVALID_DATA' };
      }
      recovery.acknowledge(ticket, { allowMemoryOnly: true });
      onRecoveryChange();
    }
    return { kind: result.status };
  }
  /** @param {Ticket} ticket */
  function releaseRejectedAdmission(ticket) {
    const saved = recovery.acknowledge(ticket);
    onRecoveryChange();
    return !saved.ticket;
  }
  /** @param {Flight} entry @returns {Promise<Outcome>} */
  async function execute(entry) {
    const saved = recovery.read();
    onRecoveryChange();
    if (!current(entry)) return { kind: 'retired' };
    if (saved.status === 'invalid-data') return { kind: 'recovery_failed', code: 'RECOVERY_INVALID' };
    if (saved.ticket) {
      const checked = await lookup(saved.ticket, () => current(entry));
      if (checked.outcome) return checked.outcome;
      if (checked.submission) {
        return recovered(checked.submission, saved.ticket, () => current(entry));
      }
      return { kind: 'recovery_failed', code: 'NOT_FOUND' };
    }
    const discovered = await discover(() => current(entry));
    if (discovered) return discovered;
    if (!authorized(entry)) return { kind: current(entry) ? 'blocked' : 'retired', code: 'PAYMENT_DISABLED' };
    const id = createSubmissionId();
    /** @type {Ticket|null} */
    let ticket = null;
    /** @type {readonly Line[]|null} */
    let purchasedLines = null;
    let storageRequired = false;
    /** @type {number|undefined} */
    let cartRevision;
    const canSubmit = () => authorized(entry) && (!ticket || recovery.owns(ticket));
    try {
      const result = await submitPayment(entry.payment, id, {
        canSubmit,
        onPrepared(lines, revision) {
          if (!validPurchasedLines(lines)) throw new TypeError('Invalid original purchased lines.');
          purchasedLines = Object.freeze(lines.map((line) => Object.freeze({ ...line })));
          cartRevision = revision;
        },
        onDispatch() {
          if (!canSubmit() || !purchasedLines) return false;
          if (mode === 'account-cart' && (cartRevision === undefined
            || !Number.isSafeInteger(cartRevision) || cartRevision < 0)) return false;
          const marker = recovery.remember(id, purchasedLines, {
            mode, ...(cartRevision === undefined ? {} : { cartRevision }),
          });
          ticket = marker.ticket;
          if (ticket?.submissionId === id && !marker.durable) {
            storageRequired = true;
            recovery.acknowledge(ticket, { allowMemoryOnly: true });
            ticket = null;
            return false;
          }
          return !!ticket && ticket.submissionId === id && marker.durable
            && marker.status === 'success' && canSubmit();
        },
      });
      if (!current(entry)) return { kind: 'retired' };
      if (result.status === 'order_changed') {
        if (ticket && !releaseRejectedAdmission(ticket)) return { kind: 'recovery_failed', code: 'RECOVERY_RETAINED' };
        return { kind: 'review_required', code: 'ORDER_CHANGED' };
      }
      if (!ticket || !recovery.owns(ticket) || !consistent(result, id)) {
        return { kind: 'recovery_failed', code: 'INVALID_DATA' };
      }
      if (mode === 'account-cart' && (result.cart?.mode !== 'account-cart'
        || result.cart.admittedRevision !== cartRevision)) {
        return { kind: 'recovery_failed', code: 'INVALID_DATA' };
      }
      if (result.status === 'successful') {
        return {
          kind: 'successful',
          origin: 'submitted',
          submission: result,
          ...await reconcile(result.order, () => current(entry), ticket, false, result),
        };
      }
      return recovered(result, ticket, () => current(entry));
    } catch (error) {
      if (!current(entry)) return { kind: 'retired' };
      const code = errorCode(error);
      if (!code) throw error;
      if (storageRequired && !uncertain(error)) return { kind: 'blocked', code: 'RECOVERY_STORAGE_REQUIRED' };
      if (code === 'PAYMENT_UNRESOLVED' && ticket) {
        if (!releaseRejectedAdmission(ticket)) return { kind: 'recovery_failed', code: 'RECOVERY_RETAINED' };
        return await discover(() => current(entry)) ?? { kind: 'blocked', code: 'PAYMENT_UNRESOLVED' };
      }
      const rejected = typeof error === 'object' && error !== null && 'httpStatus' in error
        && typeof error.httpStatus === 'number' && error.httpStatus > 0
        && PAYMENT_ADMISSION_REJECTION_CODES.includes(code);
      if (rejected && ticket && !releaseRejectedAdmission(ticket)) {
        return { kind: 'recovery_failed', code: 'RECOVERY_RETAINED' };
      }
      if (code === 'ORDER_CHANGED') return { kind: 'review_required', code };
      return { kind: !rejected && uncertain(error) ? 'unknown' : 'blocked', code };
    }
  }
  /** @param {Payment} payment @param {Owner} owner @returns {Promise<Outcome>} */
  function recoverOrSubmitPayment(payment, owner) {
    if (flight && !current(flight)) { flight.retired = true; flight = null; }
    if (flight) {
      const choice = flight.payment;
      if (choice.method !== payment.method || choice.outcome !== payment.outcome
        || ('option' in choice ? choice.option : null) !== ('option' in payment ? payment.option : null)) {
        return Promise.resolve({ kind: 'blocked', code: 'PAYMENT_BUSY' });
      }
      flight.owners.set(owner, false);
      return flight.promise;
    }
    /** @type {Flight} */
    const entry = {
      payment: Object.freeze({ ...payment }),
      owners: new Map([[owner, false]]),
      retired: false,
      promise: Promise.resolve({ kind: 'retired' }),
    };
    flight = entry;
    entry.promise = Promise.resolve().then(() => execute(entry))
      .then((outcome) => Object.freeze(outcome)).finally(() => {
        if (flight === entry) flight = null;
        onRecoveryChange();
      });
    return entry.promise;
  }
  /** @param {import('../models/order').CompletedOrderSnapshot} order
   * @param {() => boolean} isCurrent @returns {Promise<Completion>} */
  async function reconcileCompletedOrder(order, isCurrent) {
    if (order.source !== source) throw new TypeError('Order source mismatch.');
    const { ticket } = recovery.read();
    if (!ticket || (!ticket.purchasedLines && ticket.mode !== 'account-cart') || !isCurrent()) {
      return reconcile(order, isCurrent, null);
    }
    const checked = await lookup(ticket, isCurrent);
    if (checked.submission?.status === 'successful' && checked.submission.orderId === order.orderId
      && matchingLines(checked.submission.order.lines, order.lines)) {
      return reconcile(order, isCurrent, ticket, true, checked.submission);
    }
    return Object.freeze({
      order,
      cart: 'pending',
      recovery: 'retained',
      storageStatus: recovery.peek().status,
      cleanupCode: checked.outcome && 'code' in checked.outcome
        ? checked.outcome.code ?? 'CART_PROVENANCE_UNAVAILABLE' : 'CART_PROVENANCE_UNAVAILABLE',
    });
  }
  /** @param {Pick<Owner, 'isCurrent'>} owner @returns {Promise<Outcome>} */
  async function checkPendingPayment(owner) {
    const saved = recovery.read();
    onRecoveryChange();
    if (!owner.isCurrent()) return { kind: 'retired' };
    if (saved.status === 'invalid-data') return { kind: 'recovery_failed', code: 'RECOVERY_INVALID' };
    if (!saved.ticket) return await discover(owner.isCurrent) ?? { kind: 'blocked', code: 'NO_SAVED_SUBMISSION' };
    const checked = await lookup(saved.ticket, owner.isCurrent);
    if (checked.outcome) return checked.outcome;
    return checked.submission ? recovered(checked.submission, saved.ticket, owner.isCurrent)
      : { kind: 'recovery_failed', code: 'NOT_FOUND' };
  }
  return {
    checkPendingPayment,
    recoverOrSubmitPayment,
    reconcileCompletedOrder,
    getRecovery: () => recovery.peek(),
    refreshRecovery: () => { const value = recovery.read(); onRecoveryChange(); return value; },
    retire: () => { if (flight) flight.retired = true; },
  };
}
