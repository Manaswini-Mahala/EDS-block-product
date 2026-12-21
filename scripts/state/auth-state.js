import {
  authStatuses, authOperations, authPhases, authReasons,
} from '../config/auth.js';
import { applicationEvents, APPLICATION_EVENTS } from '../events/application-events.js';

function reportFailure() {
  try { console.error('Authentication notification failed.'); } catch {
    // Diagnostics cannot interrupt committed state or other subscribers.
  }
}

/** @param {object | null} first @param {object | null} second */
function same(first, second) {
  return first === second || (first !== null && second !== null
    && Object.keys(first).length === Object.keys(second).length
    && Object.entries(first).every(([key, value]) => (
      Object.getOwnPropertyDescriptor(second, key)?.value === value
    )));
}

/** @param {{events?: Pick<typeof applicationEvents, 'publish'>}} [options]
 * @returns {import('../models/auth').AuthState} */
export default function createAuthState({ events = applicationEvents } = {}) {
  /** @type {import('../models/auth').AuthSnapshot} */
  let snapshot = Object.freeze({
    status: 'unknown',
    customer: null,
    session: null,
    revision: 0,
    reason: 'initial',
    operation: Object.freeze({ kind: null, phase: 'idle', failure: null }),
  });
  /** @type {Set<(value: import('../models/auth').AuthSnapshot) => void>} */
  const subscribers = new Set();
  let publishing = false;
  let identityEpoch = 0;

  /** @param {import('../models/auth').AuthSnapshot} current */
  function notifySubscribers(current) {
    [...subscribers].forEach((listener) => {
      if (snapshot === current && subscribers.has(listener)) listener(current);
    });
  }

  /** @param {import('../models/auth').AuthSnapshot} next
   * @param {'identity'|'operation'} changed */
  function commit(next, changed) {
    snapshot = Object.freeze({ ...next, revision: snapshot.revision + 1 });
    const committed = snapshot;
    queueMicrotask(() => {
      try {
        if (changed === 'identity') {
          events.publish(APPLICATION_EVENTS.AUTH_STATE_CHANGED, {
            revision: committed.revision, status: committed.status, reason: committed.reason,
          });
        } else if (committed.operation.kind && committed.operation.phase !== 'idle') {
          events.publish(APPLICATION_EVENTS.AUTH_OPERATION_CHANGED, {
            revision: committed.revision,
            operation: committed.operation.kind,
            phase: committed.operation.phase,
          });
        }
      } catch { reportFailure(); }
    });
    if (!publishing) {
      publishing = true;
      try {
        let current = snapshot;
        do {
          current = snapshot;
          notifySubscribers(current);
        } while (current !== snapshot);
      } finally { publishing = false; }
    }
    return snapshot;
  }

  /** @type {import('../models/auth').AuthState} */
  const store = {
    getSnapshot() { return snapshot; },
    getIdentityEpoch() { return identityEpoch; },
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('An authentication subscriber is required.');
      const notify = (/** @type {import('../models/auth').AuthSnapshot} */ value) => {
        try { Promise.resolve(listener(value)).catch(reportFailure); } catch { reportFailure(); }
      };
      subscribers.add(notify);
      notify(snapshot);
      return () => subscribers.delete(notify);
    },
    setIdentity(status, reason, value) {
      if (!authStatuses.includes(status) || !authReasons.includes(reason)
        || (status === 'authenticated' ? value?.authenticated !== true : value !== undefined)) {
        throw new TypeError('Invalid authentication state transition.');
      }
      const customer = value ? Object.freeze({
        customerId: value.customer.customerId,
        fullName: value.customer.fullName,
        email: value.customer.email,
        createdAt: value.customer.createdAt,
      }) : null;
      const session = value ? Object.freeze({
        rememberMe: value.session.rememberMe,
        createdAt: value.session.createdAt,
        lastSeenAt: value.session.lastSeenAt,
        idleExpiresAt: value.session.idleExpiresAt,
        absoluteExpiresAt: value.session.absoluteExpiresAt,
      }) : null;
      if (status === snapshot.status && same(customer, snapshot.customer)
        && same(session, snapshot.session)) return snapshot;
      if (status !== snapshot.status || customer?.customerId !== snapshot.customer?.customerId
        || session?.createdAt !== snapshot.session?.createdAt) {
        identityEpoch += 1;
      }
      return commit({
        ...snapshot, status, reason, customer, session,
      }, 'identity');
    },
    setOperation(kind, phase, failure) {
      if (!authOperations.includes(kind) || !authPhases.includes(phase)
        || (failure !== undefined && phase !== 'failed')) throw new TypeError('Invalid authentication operation.');
      const safeFailure = failure ? Object.freeze({
        code: failure.code,
        httpStatus: failure.httpStatus,
        uncertain: failure.uncertain,
        retryAfter: failure.retryAfter,
      }) : null;
      if (snapshot.operation.kind === kind && snapshot.operation.phase === phase
        && same(snapshot.operation.failure, safeFailure)) return snapshot;
      return commit({
        ...snapshot,
        operation: Object.freeze({ kind, phase, failure: safeFailure }),
      }, 'operation');
    },
  };
  return Object.freeze(store);
}

export const authState = createAuthState();

/** An operation guard, not a cached authorization authority.
 * @param {import('../models/auth').AuthState} [state] @param {() => number} [now] */
export function captureCustomerAccess(state = authState, now = Date.now) {
  const value = state.getSnapshot();
  if (value.status !== 'authenticated' || !value.customer || !value.session
    || Math.min(value.session.idleExpiresAt, value.session.absoluteExpiresAt) <= now()) return null;
  const { customerId } = value.customer;
  const epoch = state.getIdentityEpoch();
  return Object.freeze({
    customerId,
    epoch,
    isCurrent() {
      const current = state.getSnapshot();
      return state.getIdentityEpoch() === epoch && current.status === 'authenticated'
        && current.customer?.customerId === customerId && !!current.session
        && Math.min(current.session.idleExpiresAt, current.session.absoluteExpiresAt) > now();
    },
  });
}
