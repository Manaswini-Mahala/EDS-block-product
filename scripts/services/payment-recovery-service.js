import { PAYMENT_UUID_V4_PATTERN as uuidPattern } from '../constants/payment-constants.js';
import { isProductSource } from '../config/product-sources.js';

/** @typedef {import('../models/payment').PaymentRecoverySnapshot} Snapshot */
/** @typedef {import('../models/payment').PaymentRecoveryTicket} Ticket */
/** @typedef {import('../models/payment').PaymentRecoveryStatus} Status */

/** @param {{source: import('../models/product-discovery').ProductSource,
 * getStorage?: () => Pick<Storage, 'getItem'|'setItem'|'removeItem'> | null | undefined}} options
 * @returns {import('../models/payment').PaymentRecoveryService} */
export default function createPaymentRecoveryService({
  source, getStorage = () => window.localStorage,
}) {
  if (!isProductSource(source)) throw new TypeError('Invalid payment source.');
  const key = `product-discovery.payment-submission.v1.${source}`;
  /** @type {Snapshot} */
  let snapshot = Object.freeze({ ticket: null, durable: false, status: 'empty' });

  /** @param {Ticket|null} ticket @param {boolean} durable @param {Status} status */
  function record(ticket, durable, status) {
    snapshot = Object.freeze({ ticket, durable, status });
    return snapshot;
  }
  function stored() {
    try {
      const storage = getStorage();
      if (!storage) return { status: /** @type {const} */ ('storage-unavailable'), raw: null };
      const raw = storage.getItem(key);
      /** @type {Status} */
      const status = raw === null ? 'empty' : 'success';
      return { storage, raw, status };
    } catch {
      return { status: /** @type {const} */ ('storage-error'), raw: null };
    }
  }
  function read() {
    const saved = stored();
    if (snapshot.ticket && !snapshot.durable) {
      return record(snapshot.ticket, false, saved.status);
    }
    if (saved.raw !== null) {
      if (!uuidPattern.test(saved.raw)) return record(null, false, 'invalid-data');
      const ticket = snapshot.ticket?.submissionId === saved.raw
        ? snapshot.ticket : Object.freeze({ source, submissionId: saved.raw });
      return record(ticket, true, 'success');
    }
    return record(snapshot.ticket, snapshot.durable, saved.status);
  }
  /** @param {Ticket} ticket */
  function owns(ticket) {
    if (snapshot.ticket !== ticket) return false;
    if (!snapshot.durable) return true;
    const saved = stored();
    if (saved.raw !== null && saved.raw !== ticket.submissionId) return false;
    if (saved.status === 'storage-error' || saved.status === 'storage-unavailable') {
      record(ticket, snapshot.durable, saved.status);
    }
    return true;
  }
  /** @param {string} id */
  function remember(id) {
    if (!uuidPattern.test(id)) throw new TypeError('Invalid payment submission ID.');
    const saved = stored();
    if (snapshot.ticket || saved.raw !== null) {
      if (saved.raw !== null && !uuidPattern.test(saved.raw)) {
        return record(snapshot.ticket, snapshot.durable, 'invalid-data');
      }
      return record(snapshot.ticket, snapshot.durable, 'superseded');
    }
    const ticket = Object.freeze({ source, submissionId: id });
    record(ticket, false, saved.status);
    if (saved.storage) {
      try {
        saved.storage.setItem(key, id);
        if (snapshot.ticket === ticket) record(ticket, true, 'success');
      } catch {
        if (snapshot.ticket === ticket) record(ticket, false, 'storage-error');
      }
    }
    return snapshot;
  }
  /** @param {Ticket} ticket @param {{allowMemoryOnly?: boolean}} [options] */
  function acknowledge(ticket, { allowMemoryOnly = false } = {}) {
    if (!owns(ticket)) return record(snapshot.ticket, snapshot.durable, 'superseded');
    const saved = stored();
    if (saved.raw !== null && saved.raw !== ticket.submissionId) {
      return record(ticket, snapshot.durable, 'superseded');
    }
    if ((saved.status === 'storage-error' && (snapshot.durable || !allowMemoryOnly))
      || (saved.status === 'storage-unavailable' && snapshot.durable)) {
      return record(ticket, snapshot.durable, saved.status);
    }
    try {
      if (saved.raw === ticket.submissionId) saved.storage?.removeItem(key);
      if (snapshot.ticket === ticket) return record(null, false, saved.storage ? 'empty' : saved.status);
    } catch {
      return record(ticket, snapshot.durable, 'storage-error');
    }
    return snapshot;
  }
  return {
    read, peek: () => snapshot, owns, remember, acknowledge,
  };
}
