/* eslint-env es2021 */
import { commerceRecoveryKey, commercePolicy } from '../config/commerce.js';
import { CommerceServiceError } from './commerce-service.js';
import { decodeRecoveryRegistry, validateRecoveryTicket } from './commerce-recovery-validation.js';
import { CommerceValidationError } from './commerce-validation.js';
import createCommerceCoordinationService from './commerce-coordination-service.js';

/** @typedef {import('../models/commerce').CommerceRecoveryTicket} Ticket */
/** @param {{getStorage?: () => Pick<Storage, 'getItem'|'setItem'> | undefined,
 * coordination?: import('../models/commerce').CommerceCoordinationService}} [options]
 * @returns {import('../models/commerce').CommerceRecoveryService} */
export default function createCommerceRecoveryService({
  getStorage = () => globalThis.localStorage, coordination = createCommerceCoordinationService(),
} = {}) {
  function storage() {
    try {
      const value = getStorage();
      if (value) return value;
    } catch { throw new CommerceServiceError('COMMERCE_RECOVERY_STORAGE_UNAVAILABLE'); }
    throw new CommerceServiceError('COMMERCE_RECOVERY_STORAGE_UNAVAILABLE');
  }
  function registry() {
    let raw;
    try { raw = storage().getItem(commerceRecoveryKey); } catch {
      throw new CommerceServiceError('COMMERCE_RECOVERY_STORAGE_UNAVAILABLE');
    }
    try { return decodeRecoveryRegistry(raw); } catch (error) {
      if (!(error instanceof CommerceValidationError)) throw error;
      throw new CommerceServiceError('COMMERCE_RECOVERY_INVALID');
    }
  }
  /** @param {Ticket} a @param {Ticket} b */
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  /** @param {readonly Ticket[]} tickets */
  function save(tickets) {
    const raw = JSON.stringify({ version: 1, tickets });
    if (raw.length > commercePolicy.maximumRecoveryRegistryBytes
      || new TextEncoder().encode(raw).length > commercePolicy.maximumRecoveryRegistryBytes) {
      throw new CommerceServiceError('COMMERCE_RECOVERY_CAPACITY');
    }
    decodeRecoveryRegistry(raw);
    try {
      const target = storage();
      target.setItem(commerceRecoveryKey, raw);
      if (target.getItem(commerceRecoveryKey) !== raw) {
        throw new CommerceServiceError('COMMERCE_RECOVERY_SUPERSEDED');
      }
    } catch (error) {
      if (error instanceof CommerceServiceError) throw error;
      throw new CommerceServiceError('COMMERCE_RECOVERY_STORAGE_UNAVAILABLE');
    }
  }
  /** @param {() => boolean} current */
  function requireCurrent(current) {
    if (!current()) throw new CommerceServiceError('COMMERCE_SUPERSEDED');
  }
  /** @param {Ticket} ticket @param {readonly Ticket[]} tickets */
  function position(ticket, tickets) {
    const index = tickets.findIndex((item) => item.operationId === ticket.operationId);
    if (index < 0 || !same(ticket, tickets[index])) {
      throw new CommerceServiceError('COMMERCE_RECOVERY_SUPERSEDED');
    }
    return index;
  }
  /** @type {import('../models/commerce').CommerceRecoveryService} */
  const service = {
    read(owner) {
      return registry().find((ticket) => ticket.customerId === owner.customerId
        && ticket.source === owner.source) ?? null;
    },
    fenced(source) {
      return registry().some((ticket) => ticket.source === source && ticket.command.kind === 'merge');
    },
    owns(ticket) {
      return registry().some((item) => same(ticket, item));
    },
    prepare(input, current, replace) {
      return coordination.updateRegistry(() => {
        requireCurrent(current);
        const ticket = validateRecoveryTicket(input);
        const tickets = [...registry()];
        const index = tickets.findIndex((item) => item.customerId === ticket.customerId
          && item.source === ticket.source);
        if (replace) {
          const existing = position(replace, tickets);
          if (existing !== index || replace.command.kind !== 'merge'
            || replace.confirmedOutcome !== 'rejected') {
            throw new CommerceServiceError('COMMERCE_RECOVERY_CONFLICT');
          }
          tickets.splice(existing, 1);
        } else if (index >= 0) throw new CommerceServiceError('COMMERCE_RECOVERY_CONFLICT');
        if (tickets.length >= commercePolicy.maximumRecoveryTickets
          || (ticket.command.kind === 'merge' && tickets.some((item) => item.command.kind === 'merge' && item.source === ticket.source))) {
          throw new CommerceServiceError('COMMERCE_RECOVERY_CAPACITY');
        }
        requireCurrent(current);
        save([...tickets, ticket]);
        requireCurrent(current);
        return ticket;
      });
    },
    update(ticket, changes, current) {
      return coordination.updateRegistry(() => {
        requireCurrent(current);
        const tickets = [...registry()];
        const index = position(ticket, tickets);
        const next = validateRecoveryTicket({ ...ticket, ...changes });
        tickets[index] = next;
        requireCurrent(current);
        save(tickets);
        requireCurrent(current);
        return next;
      });
    },
    retire(ticket, current) {
      return coordination.updateRegistry(() => {
        requireCurrent(current);
        const tickets = [...registry()];
        tickets.splice(position(ticket, tickets), 1);
        requireCurrent(current);
        save(tickets);
        requireCurrent(current);
      });
    },
  };
  return Object.freeze(service);
}
