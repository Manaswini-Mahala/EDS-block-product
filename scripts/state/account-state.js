import { applicationEvents, APPLICATION_EVENTS } from '../events/application-events.js';
import {
  exactCustomerObject, isAccountId, isAccountTimestamp, isProfileMobile, isDateOfBirth,
  isSavedAddressList,
} from '../forms/customer-details-validation.js';

/** @param {unknown} first @param {unknown} second */
const same = (first, second) => JSON.stringify(first) === JSON.stringify(second);
const report = () => { console.error('Account notification failed.'); };
/** @returns {import('../models/account').AccountResource<never>} */
const emptyResource = () => Object.freeze({
  data: null, status: 'idle', stale: false, failure: null,
});
/** @param {import('../models/account').AccountOwner | null} owner @param {number} revision
 * @returns {import('../models/account').AccountSnapshot} */
const empty = (owner, revision) => Object.freeze({
  owner,
  revision,
  profile: emptyResource(),
  addresses: emptyResource(),
  pending: Object.freeze({ profile: false, addresses: false }),
  mutations: Object.freeze({ profile: null, addresses: null }),
});
/** @param {import('../models/account').AccountFailure} value */
const failure = (value) => Object.freeze({
  code: value.code,
  httpStatus: value.httpStatus,
  uncertain: value.uncertain,
  retryAfter: value.retryAfter,
});

/** @param {{events?: Pick<typeof applicationEvents, 'publish'>, now?: () => number}} [options]
 * @returns {import('../models/account').AccountState} */
export default function createAccountState({ events = applicationEvents, now = Date.now } = {}) {
  let snapshot = empty(null, 0);
  /** @type {Set<(value: import('../models/account').AccountSnapshot) => void>} */
  const subscribers = new Set();
  let notifying = false;
  /** @param {import('../models/account').AccountSnapshot} next
   * @param {'profile'|'addresses'} [changed] */
  function commit(next, changed) {
    if (same(snapshot, next)) return;
    snapshot = Object.freeze({ ...next, revision: snapshot.revision + 1 });
    const current = snapshot;
    if (changed && current.owner) {
      queueMicrotask(() => {
        if (snapshot.owner !== current.owner) return;
        try {
          events.publish(changed === 'profile' ? APPLICATION_EVENTS.ACCOUNT_PROFILE_CHANGED
            : APPLICATION_EVENTS.ACCOUNT_ADDRESSES_CHANGED, { revision: current.revision });
        } catch { report(); }
      });
    }
    if (notifying) return;
    notifying = true;
    try {
      /** @type {import('../models/account').AccountSnapshot | undefined} */
      let delivered;
      const notify = (/** @type {import('../models/account').AccountSnapshot} */ value) => {
        [...subscribers].forEach((listener) => {
          if (snapshot === value && subscribers.has(listener)) listener(value);
        });
      };
      do {
        const currentSnapshot = snapshot;
        delivered = currentSnapshot;
        notify(currentSnapshot);
      } while (delivered !== snapshot);
    } finally { notifying = false; }
  }
  /** @type {import('../models/account').AccountState} */
  const state = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('An account subscriber is required.');
      const notify = (/** @type {import('../models/account').AccountSnapshot} */ value) => {
        try { Promise.resolve(listener(value)).catch(report); } catch { report(); }
      };
      subscribers.add(notify);
      notify(snapshot);
      return () => subscribers.delete(notify);
    },
    setOwner(owner) {
      if (owner && (!isAccountId(owner.customerId) || !isAccountTimestamp(owner.authEpoch)
        || !isAccountTimestamp(owner.generation))) throw new TypeError('Invalid account ownership.');
      if (same(snapshot.owner, owner)) return;
      commit(empty(owner ? Object.freeze({
        customerId: owner.customerId,
        authEpoch: owner.authEpoch,
        generation: owner.generation,
      }) : null, snapshot.revision));
    },
    setLoading(domain) {
      commit({
        ...snapshot,
        [domain]: Object.freeze({
          ...snapshot[domain], status: 'loading', stale: snapshot[domain].data !== null, failure: null,
        }),
      });
    },
    setFailure(domain, value) {
      commit({
        ...snapshot,
        [domain]: Object.freeze({
          ...snapshot[domain], status: 'error', stale: snapshot[domain].data !== null, failure: failure(value),
        }),
      });
    },
    setProfile(value) {
      if (!snapshot.owner || !exactCustomerObject(value, ['mobile', 'dateOfBirth'])
        || !isProfileMobile(value.mobile) || !isDateOfBirth(value.dateOfBirth, now())) {
        throw new TypeError('Invalid account profile.');
      }
      const data = Object.freeze({ mobile: value.mobile, dateOfBirth: value.dateOfBirth });
      commit(
        {
          ...snapshot,
          profile: Object.freeze({
            data, status: 'ready', stale: false, failure: null,
          }),
        },
        same(snapshot.profile.data, data) ? undefined : 'profile',
      );
    },
    setAddresses(value) {
      if (!snapshot.owner || !isSavedAddressList(value)) throw new TypeError('Invalid saved addresses.');
      const data = value.map((address) => Object.freeze({
        ...address, deliveryAddress: Object.freeze({ ...address.deliveryAddress }),
      }));
      Object.freeze(data);
      commit(
        {
          ...snapshot,
          addresses: Object.freeze({
            data, status: 'ready', stale: false, failure: null,
          }),
        },
        same(snapshot.addresses.data, data) ? undefined : 'addresses',
      );
    },
    setMutation(domain, value, pending) {
      const result = value ? Object.freeze({
        outcome: value.outcome,
        refresh: value.refresh,
        failure: value.failure ? failure(value.failure) : null,
      }) : null;
      commit({
        ...snapshot,
        pending: Object.freeze({ ...snapshot.pending, [domain]: pending }),
        mutations: Object.freeze({ ...snapshot.mutations, [domain]: result }),
      });
    },
  };
  return Object.freeze(state);
}
export const accountState = createAccountState();
