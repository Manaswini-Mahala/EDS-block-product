import { CommerceServiceError } from '../../services/commerce-service.js';
import {
  validateCommandReceipt, validateGuestCartMergeInput,
} from '../../services/commerce-validation.js';
import { fingerprintGuest } from '../../services/commerce-recovery-validation.js';

/** @typedef {import('../../models/commerce').CommerceScope} Scope */
/** @typedef {import('../../models/commerce').CommerceRecoveryTicket} Ticket */
/** @typedef {import('../../models/commerce').CommerceOperation} Operation */
/** @param {{state: import('../../models/commerce').CommerceStateCommands,
 * recovery: import('../../models/commerce').CommerceRecoveryService,
 * service: import('../../models/commerce').CustomerCommerceService,
 * acquireGuest: (source: Scope['source']) => Promise<void>,
 * hasLease: (source: Scope['source']) => boolean, now: () => number}} dependencies */
export default function createOperationRecovery({
  state, recovery, service, acquireGuest, hasLease, now,
}) {
  /** @param {() => boolean} live @param {Ticket} [ticket] */
  function requireLive(live, ticket) {
    if (!live() || (ticket && !recovery.owns(ticket))) {
      throw new CommerceServiceError('COMMERCE_SUPERSEDED');
    }
  }
  return Object.freeze({
    /** @param {Scope} owner @param {Operation} operation @param {() => boolean} live
     * @param {Ticket['guest']} [guest] @param {Ticket} [replace] */
    prepare(owner, operation, live, guest = null, replace = undefined) {
      return recovery.prepare({
        customerId: owner.customerId,
        source: owner.source,
        operationId: operation.operationId,
        command: operation.command,
        originalRevision: operation.originalRevision,
        createdAt: now(),
        phase: 'prepared',
        confirmedOutcome: null,
        guest,
      }, live, replace);
    },
    /** @param {Ticket} ticket
     * @param {import('../../models/commerce').CustomerCommerceResult} receipt
     * @param {() => boolean} live */
    confirm(ticket, receipt, live) {
      requireLive(live, ticket);
      validateCommandReceipt(
        ticket.command,
        receipt,
        ticket.operationId,
        ticket.source,
        ticket.originalRevision,
      );
      if (ticket.guest?.cleanup && receipt.outcome !== 'committed') {
        throw new CommerceServiceError('COMMERCE_RECOVERY_MISMATCH');
      }
      return recovery.update(ticket, {
        phase: ticket.guest?.cleanup ? ticket.phase : 'receipt-confirmed',
        confirmedOutcome: receipt.outcome,
        guest: ticket.guest,
      }, live);
    },
    /** @param {Scope} owner @param {() => boolean} live @param {AbortSignal} signal */
    async prepareMerge(owner, live, signal) {
      requireLive(live);
      await acquireGuest(owner.source);
      requireLive(live);
      let replace = recovery.read(owner);
      if (replace) {
        const receipt = await service.getOperation(owner.source, replace.operationId, {
          customerId: owner.customerId, signal, canDispatch: live, kind: replace.command.kind,
        });
        requireLive(live, replace);
        validateCommandReceipt(
          replace.command,
          receipt,
          replace.operationId,
          owner.source,
          replace.originalRevision,
        );
        if (replace.command.kind !== 'merge' || receipt.outcome !== 'rejected') {
          throw new CommerceServiceError('COMMERCE_RECOVERY_CONFLICT');
        }
        replace = await recovery.update(replace, {
          phase: 'receipt-confirmed', confirmedOutcome: 'rejected', guest: replace.guest,
        }, live);
      } else if (recovery.fenced(owner.source)) {
        throw new CommerceServiceError('COMMERCE_RECOVERY_CONFLICT');
      }
      requireLive(live);
      const prepared = state.prepareGuestMerge(owner);
      const cartFingerprint = await fingerprintGuest(owner.source, prepared.cart);
      requireLive(live);
      return {
        command: { kind: /** @type {const} */ ('merge'), input: prepared.input },
        guest: { cartFingerprint, cleanup: null },
        ...(replace === null ? {} : { replace }),
      };
    },
    /** @param {Scope} owner @param {Ticket} original @param {() => boolean} live
     * @param {(ticket: Ticket) => void} onTicket */
    async cleanup(owner, original, live, onTicket) {
      let ticket = original;
      if (!ticket.guest || ticket.command.kind !== 'merge'
        || ticket.confirmedOutcome !== 'committed') {
        throw new CommerceServiceError('COMMERCE_RECOVERY_INVALID');
      }
      await acquireGuest(owner.source);
      const writable = () => live() && hasLease(owner.source);
      requireLive(writable, ticket);
      const saved = state.readGuestCommerce(owner.source);
      if (saved.status !== 'success') throw new CommerceServiceError('GUEST_RECONCILIATION_REQUIRED');
      const before = await fingerprintGuest(owner.source, saved.data);
      requireLive(writable, ticket);
      if (!saved.data.cart.length && ticket.guest.cleanup?.after === before) {
        const confirmed = await recovery.update(ticket, {
          phase: 'cleanup-confirmed', confirmedOutcome: 'committed', guest: ticket.guest,
        }, writable);
        onTicket(confirmed);
        return;
      }
      if (await fingerprintGuest(owner.source, saved.data.cart) !== ticket.guest.cartFingerprint) {
        throw new CommerceServiceError('GUEST_RECONCILIATION_REQUIRED');
      }
      const input = validateGuestCartMergeInput({
        items: saved.data.cart.map(
          ({ productId, variantId, quantity }) => ({
            productId, variantId: variantId ?? null, quantity,
          }),
        ),
      });
      const [currentIntent, submittedIntent] = await Promise.all([
        fingerprintGuest(owner.source, input.items),
        fingerprintGuest(owner.source, ticket.command.input.items),
      ]);
      if (currentIntent !== submittedIntent) {
        throw new CommerceServiceError('GUEST_RECONCILIATION_REQUIRED');
      }
      requireLive(writable, ticket);
      const next = { ...saved.data, cart: Object.freeze([]) };
      const after = await fingerprintGuest(owner.source, next);
      requireLive(writable, ticket);
      if (ticket.guest.cleanup
        && (ticket.guest.cleanup.before !== before || ticket.guest.cleanup.after !== after)) {
        throw new CommerceServiceError('GUEST_RECONCILIATION_REQUIRED');
      }
      ticket = await recovery.update(ticket, {
        phase: 'cleanup-prepared',
        confirmedOutcome: 'committed',
        guest: { ...ticket.guest, cleanup: { before, after } },
      }, writable);
      onTicket(ticket);
      const latest = state.readGuestCommerce(owner.source);
      if (latest.status !== 'success'
        || await fingerprintGuest(owner.source, latest.data) !== before) {
        throw new CommerceServiceError('GUEST_RECONCILIATION_REQUIRED');
      }
      requireLive(writable, ticket);
      const written = state.writeGuestCommerce(owner.source, {
        ...latest.data, cart: Object.freeze([]),
      });
      const verified = state.readGuestCommerce(owner.source);
      if (written.status !== 'success' || verified.status !== 'success'
        || await fingerprintGuest(owner.source, verified.data) !== after) {
        throw new CommerceServiceError('COMMERCE_GUEST_STORAGE_UNAVAILABLE');
      }
      requireLive(writable, ticket);
      onTicket(await recovery.update(ticket, {
        phase: 'cleanup-confirmed', confirmedOutcome: 'committed', guest: ticket.guest,
      }, writable));
    },
  });
}
