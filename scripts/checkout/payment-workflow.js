/** @typedef {import('../models/payment').PaymentSubmissionInput['payment']} Payment */
/** @typedef {import('../models/payment').PaymentWorkflowOwner} Owner */
/** @typedef {import('../models/payment').PaymentWorkflowOutcome} Outcome */
/** @typedef {import('../models/payment').PaymentRecoveryTicket} Ticket */
/** @typedef {import('../models/payment').PaymentSubmissionResult} Submission */
/** @typedef {import('../models/payment').PaymentCompletionOutcome} Completion */
/** @typedef {{payment: Payment, owners: Map<Owner, boolean>, retired: boolean,
 * promise: Promise<Outcome>}} Flight */

/** @param {unknown} error */
function errorCode(error) {
  return typeof error === 'object' && error !== null && 'code' in error
    && typeof error.code === 'string' ? error.code : null;
}
/** @param {unknown} error */
function uncertain(error) {
  return typeof error === 'object' && error !== null && 'uncertain' in error
    && error.uncertain === true;
}

/** @param {import('../models/payment').PaymentWorkflowDependencies} dependencies */
export default function createPaymentWorkflow({
  source, recovery, createSubmissionId, submitPayment, checkPaymentSubmission,
  clearPurchasedCartOnce, onRecoveryChange = () => {},
}) {
  /** @type {Flight|null} */
  let flight = null;
  /** @param {Submission} result @param {string} id */
  function consistent(result, id) {
    return result.submissionId === id && (result.status !== 'successful'
      || (!!result.order && result.orderId === result.order.orderId
        && result.order.source === source));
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
        if (current(entry) && owner.isCurrent()) return true;
      }
      return false;
    });
  }
  /** @param {import('../models/order').CompletedOrderSnapshot} order
   * @param {() => boolean} isCurrent @param {Ticket|null} ticket @returns {Completion} */
  function reconcile(order, isCurrent, ticket) {
    let cart = /** @type {Completion['cart']} */ ('pending');
    let marker = /** @type {Completion['recovery']} */ (ticket ? 'retained' : 'none');
    let cleanupCode;
    if (isCurrent() && (!ticket || recovery.owns(ticket))) {
      try {
        if (clearPurchasedCartOnce(order.orderId, order.lines)) cart = 'reconciled';
        else cleanupCode = 'CART_RECONCILIATION_FAILED';
      } catch {
        cleanupCode = 'CART_RECONCILIATION_FAILED';
      }
      if (ticket && cart === 'reconciled' && isCurrent()) {
        const acknowledged = recovery.acknowledge(ticket);
        if (!acknowledged.ticket) marker = 'cleared';
        else if (acknowledged.status === 'superseded' && !recovery.owns(ticket)) marker = 'superseded';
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
  /** @param {Flight} entry @returns {Promise<Outcome>} */
  async function execute(entry) {
    let saved = recovery.read();
    onRecoveryChange();
    if (!current(entry)) return { kind: 'retired' };
    if (saved.status === 'invalid-data') return { kind: 'recovery_failed', code: 'RECOVERY_INVALID' };
    let { ticket } = saved;
    if (ticket) {
      let existing;
      try {
        existing = await checkPaymentSubmission(ticket.submissionId);
      } catch (error) {
        if (!current(entry) || !recovery.owns(ticket)) return { kind: 'retired' };
        if (errorCode(error) !== 'NOT_FOUND') {
          if (!errorCode(error)) throw error;
          return { kind: 'recovery_failed', code: errorCode(error) ?? 'PAYMENT_UNAVAILABLE' };
        }
      }
      if (!current(entry) || !recovery.owns(ticket)) return { kind: 'retired' };
      if (existing && !consistent(existing, ticket.submissionId)) {
        return { kind: 'recovery_failed', code: 'INVALID_DATA' };
      }
      if (existing?.status === 'successful' && existing.order) {
        return {
          kind: 'successful',
          origin: 'recovered',
          submission: existing,
          ...reconcile(existing.order, () => current(entry), ticket),
        };
      }
      if (existing?.status === 'processing') return { kind: 'processing' };
      if (existing) {
        saved = recovery.acknowledge(ticket, {
          allowMemoryOnly: existing.status === 'failed' || existing.status === 'timed_out',
        });
        onRecoveryChange();
        if (saved.ticket) return { kind: 'recovery_failed', code: 'RECOVERY_RETAINED' };
        ticket = null;
        if (existing.status === 'unknown') {
          return { kind: 'review_required', code: 'RECOVERED_UNKNOWN' };
        }
      }
    }
    if (!authorized(entry)) return { kind: current(entry) ? 'blocked' : 'retired' };
    if (!ticket) {
      saved = recovery.remember(createSubmissionId());
      onRecoveryChange();
      if (!saved.ticket || saved.status === 'superseded' || saved.status === 'invalid-data') {
        return { kind: 'recovery_failed', code: 'RECOVERY_REPLACED' };
      }
      ticket = saved.ticket;
    }
    const submissionTicket = ticket;
    const canSubmit = () => authorized(entry) && recovery.owns(submissionTicket);
    if (!canSubmit()) return { kind: 'retired' };
    let result;
    try {
      result = await submitPayment(entry.payment, ticket.submissionId, { canSubmit });
    } catch (error) {
      if (!current(entry)) return { kind: 'retired' };
      if (!errorCode(error)) throw error;
      if (errorCode(error) === 'ORDER_CHANGED') {
        recovery.acknowledge(ticket);
        onRecoveryChange();
        return { kind: 'review_required', code: 'ORDER_CHANGED' };
      }
      return {
        kind: uncertain(error) ? 'unknown' : 'blocked',
        code: errorCode(error) ?? 'PAYMENT_UNAVAILABLE',
      };
    }
    if (result.status === 'order_changed') {
      if (current(entry)) recovery.acknowledge(ticket);
      onRecoveryChange();
      return { kind: 'review_required', code: 'ORDER_CHANGED' };
    }
    if (result.status === 'successful') {
      if (!result.order || !consistent(result, ticket.submissionId)) {
        return { kind: 'recovery_failed', code: 'INVALID_DATA' };
      }
      return {
        kind: 'successful',
        origin: 'submitted',
        submission: result,
        ...reconcile(result.order, () => current(entry), ticket),
      };
    }
    if (!consistent(result, ticket.submissionId)) {
      return { kind: 'recovery_failed', code: 'INVALID_DATA' };
    }
    if (!current(entry) || !recovery.owns(ticket)) return { kind: 'retired' };
    if (result.status === 'failed' || result.status === 'timed_out') {
      recovery.acknowledge(ticket, { allowMemoryOnly: true });
      onRecoveryChange();
    }
    return { kind: result.status };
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
    entry.promise = Promise.resolve().then(() => execute(entry)).then((outcome) => (
      Object.freeze(outcome)
    )).finally(() => {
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
    const coordinated = reconcile(order, isCurrent, null);
    /** @type {Completion} */
    const completed = ticket ? { ...coordinated, recovery: 'retained' } : coordinated;
    if (!ticket || completed.cart !== 'reconciled' || !isCurrent()) return completed;
    try {
      const submission = await checkPaymentSubmission(ticket.submissionId, {
        expectedOrderId: order.orderId,
      });
      if (isCurrent() && recovery.owns(ticket) && consistent(submission, ticket.submissionId)
        && submission.status === 'successful' && submission.orderId === order.orderId) {
        const acknowledged = recovery.acknowledge(ticket);
        onRecoveryChange();
        return Object.freeze({
          ...completed,
          recovery: !acknowledged.ticket ? 'cleared' : 'retained',
          storageStatus: acknowledged.status,
        });
      }
    } catch (error) {
      // Optional recovery cleanup must not invalidate an independently verified order.
      return Object.freeze({
        ...completed,
        recovery: 'retained',
        storageStatus: recovery.peek().status,
        cleanupCode: errorCode(error) ?? 'RECOVERY_UNAVAILABLE',
      });
    }
    return Object.freeze({
      ...completed,
      recovery: 'retained',
      storageStatus: recovery.peek().status,
    });
  }
  return {
    recoverOrSubmitPayment,
    reconcileCompletedOrder,
    getRecovery: () => recovery.peek(),
    refreshRecovery: () => { const result = recovery.read(); onRecoveryChange(); return result; },
    retire: () => { if (flight) flight.retired = true; },
  };
}
