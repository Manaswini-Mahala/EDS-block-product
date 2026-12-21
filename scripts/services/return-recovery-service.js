import { isAccountId, exactCustomerObject as exact } from '../forms/customer-details-validation.js';
import { ReturnServiceError } from './return-service.js';

/** @param {{customerId:string, current:()=>boolean,
 * getStorage?:()=>Pick<Storage,'getItem'|'setItem'|'removeItem'>,
 * locks?:Pick<LockManager,'request'>}} settings @returns
 * {import('../models/returns').ReturnRecovery} */
export default function createReturnRecoveryService({
  customerId, current, getStorage = () => window.localStorage, locks = globalThis.navigator?.locks,
}) {
  if (!isAccountId(customerId)) throw new TypeError('Verified return recovery owner required.');
  const name = `product-discovery.return-submission.v1.${customerId}`;
  const assertCurrent = () => { if (!current()) throw new ReturnServiceError('CUSTOMER_SUPERSEDED'); };
  /** @returns {import('../models/returns').ReturnRecoveryTicket|null} */
  function read() {
    assertCurrent();
    let raw;
    try { raw = getStorage().getItem(name); } catch { throw new ReturnServiceError('RETURN_STORAGE_UNAVAILABLE'); }
    if (raw === null) return null;
    if (raw.length > 256) throw new ReturnServiceError('RETURN_RECOVERY_INVALID');
    let value;
    try { value = JSON.parse(raw); } catch { throw new ReturnServiceError('RETURN_RECOVERY_INVALID'); }
    if (!exact(value, ['version', 'key', 'returnId']) || value.version !== 1 || !isAccountId(value.key)
      || !(value.returnId === null || isAccountId(value.returnId))) throw new ReturnServiceError('RETURN_RECOVERY_INVALID');
    return Object.freeze({ version: 1, key: value.key, returnId: value.returnId });
  }
  /** @param {import('../models/returns').ReturnRecoveryTicket} ticket */
  function write(ticket) {
    assertCurrent();
    const raw = JSON.stringify(ticket);
    try {
      const storage = getStorage(); storage.setItem(name, raw);
      if (storage.getItem(name) !== raw) throw new ReturnServiceError('RETURN_RECOVERY_SUPERSEDED');
    } catch (error) {
      if (error instanceof ReturnServiceError) throw error;
      throw new ReturnServiceError('RETURN_STORAGE_UNAVAILABLE');
    }
    assertCurrent();
  }
  /** @type {import('../models/returns').ReturnRecovery} */
  const service = {
    read,
    prepare(key) {
      if (!isAccountId(key)) throw new TypeError('Invalid return idempotency key.');
      if (read()) throw new ReturnServiceError('RETURN_RECOVERY_REQUIRED');
      const ticket = { version: /** @type {const} */ (1), key, returnId: null };
      write(ticket); return Object.freeze(ticket);
    },
    record(returnId) {
      if (!isAccountId(returnId)) throw new TypeError('Invalid return recovery identity.');
      const ticket = read();
      if (!ticket) throw new ReturnServiceError('RETURN_RECOVERY_REQUIRED');
      write({ ...ticket, returnId });
    },
    acknowledge(key) {
      const ticket = read();
      if (!ticket || ticket.key !== key) throw new ReturnServiceError('RETURN_RECOVERY_SUPERSEDED');
      try { getStorage().removeItem(name); } catch { throw new ReturnServiceError('RETURN_STORAGE_UNAVAILABLE'); }
      if (read()) throw new ReturnServiceError('RETURN_RECOVERY_SUPERSEDED');
    },
    async exclusive(work) {
      assertCurrent();
      if (!locks) throw new ReturnServiceError('RETURN_COORDINATION_UNAVAILABLE');
      return locks.request(name, { mode: 'exclusive', ifAvailable: true }, async (lock) => {
        if (!lock) throw new ReturnServiceError('RETURN_SUBMISSION_BUSY');
        assertCurrent(); return work();
      });
    },
  };
  return Object.freeze(service);
}
