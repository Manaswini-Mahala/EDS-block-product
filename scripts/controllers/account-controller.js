import getAuthController, { connectAuthLifecycle } from './auth-controller.js';
import { authState, captureCustomerAccess } from '../state/auth-state.js';
import { accountState } from '../state/account-state.js';
import createAccountService, { AccountServiceError } from '../services/account-service.js';
import { isAccountProfile, isSavedAddressList } from '../forms/customer-details-validation.js';

/** @typedef {import('../models/account').AccountDomain} Domain */
/** @typedef {import('../models/account').AccountRequestOptions} Options */
/** @typedef {import('../models/account').MutationResult} Result */
/** @typedef {{controller: AbortController, promise: Promise<unknown>,
 * failure: AccountServiceError | null}} Read */
/** @typedef {{controller: AbortController, promise: Promise<Result>, dispatched: boolean,
 * refresh: Promise<unknown> | null}} Mutation */
const report = () => { console.error('Account notification failed.'); };
/** @param {unknown} error */
function safeFailure(error) {
  if (error instanceof AccountServiceError) return error;
  if (error instanceof Error && error.name === 'AuthServiceError') {
    return new AccountServiceError('ACCOUNT_SESSION_RECONCILIATION_FAILED');
  }
  console.error('ACCOUNT_UNEXPECTED_ERROR');
  return new AccountServiceError('ACCOUNT_UNEXPECTED_ERROR');
}
/** @param {Result['outcome']} outcome @param {Result['refresh']} refresh
 * @param {import('../models/account').AccountFailure | null} [error] @returns {Result} */
const receipt = (outcome, refresh, error = null) => Object.freeze({
  outcome,
  refresh,
  failure: error ? Object.freeze({
    code: error.code,
    httpStatus: error.httpStatus,
    uncertain: error.uncertain,
    retryAfter: error.retryAfter,
  }) : null,
});
/** @template T @param {AbortController} controller @param {() => Promise<T>} execute */
function cancellable(controller, execute) {
  let abort = () => {};
  const cancelled = new Promise(
    (/** @type {(value: never) => void} */ resolve, reject) => {
      abort = () => reject(new AccountServiceError('ACCOUNT_SUPERSEDED'));
      if (controller.signal.aborted) abort();
      else controller.signal.addEventListener('abort', abort, { once: true });
    },
  );
  return Promise.race([cancelled, Promise.resolve().then(() => {
    if (controller.signal.aborted) throw new AccountServiceError('ACCOUNT_SUPERSEDED');
    return execute();
  })]).finally(() => controller.signal.removeEventListener('abort', abort));
}

/** @param {{state?: import('../models/account').AccountState,
 * identity?: import('../models/auth').AuthState,
 * authentication?: ReturnType<typeof getAuthController>,
 * service?: import('../models/account').AccountService, now?: () => number}} [options]
 * @returns {import('../models/account').AccountController} */
export function createAccountController({
  state = accountState, identity = authState, authentication = getAuthController(),
  service = createAccountService(), now = Date.now,
} = {}) {
  let active = true;
  let disposed = false;
  let generation = 0;
  const versions = { profile: 0, addresses: 0 };
  /** @type {Partial<Record<Domain, Read>>} */
  const reads = {};
  /** @type {Partial<Record<Domain, Mutation>>} */
  const mutations = {};
  /** @type {Set<(value: import('../models/account').AccountView) => void>} */
  const subscribers = new Set();
  let lastView = '';
  let notifying = false;

  function retire() {
    generation += 1;
    const domains = /** @type {Domain[]} */ (['profile', 'addresses']);
    domains.forEach((domain) => {
      versions[domain] += 1;
      reads[domain]?.controller.abort();
      mutations[domain]?.controller.abort();
      delete reads[domain];
      delete mutations[domain];
    });
    state.setOwner(null);
  }
  function synchronize() {
    const access = active && !disposed ? captureCustomerAccess(identity, now) : null;
    const { owner } = state.getSnapshot();
    if (!access) { if (owner) retire(); return; }
    if (owner?.customerId !== access.customerId || owner.authEpoch !== access.epoch) {
      retire();
      state.setOwner({ customerId: access.customerId, authEpoch: access.epoch, generation });
    }
  }
  function capture() {
    synchronize();
    const access = active && !disposed ? captureCustomerAccess(identity, now) : null;
    if (!access) throw new AccountServiceError('ACCOUNT_AUTHENTICATION_REQUIRED');
    const epoch = generation;
    return {
      access, current: () => active && !disposed && generation === epoch && access.isCurrent(),
    };
  }
  function view() {
    synchronize();
    const snapshot = state.getSnapshot();
    const { customer } = identity.getSnapshot();
    return Object.freeze({
      ...snapshot,
      profileView: snapshot.owner && customer
      && snapshot.profile.status === 'ready' && !snapshot.profile.stale && snapshot.profile.data
        ? Object.freeze({ ...customer, ...snapshot.profile.data }) : null,
      addressesView: snapshot.owner && snapshot.addresses.status === 'ready' && !snapshot.addresses.stale
        ? snapshot.addresses.data : null,
    });
  }
  function notify() {
    if (notifying) return;
    notifying = true;
    try {
      let current = view();
      let key = JSON.stringify(current);
      while (key !== lastView) {
        lastView = key;
        const delivered = current;
        [...subscribers].forEach((listener) => {
          if (subscribers.has(listener)) listener(delivered);
        });
        current = view();
        key = JSON.stringify(current);
      }
    } finally { notifying = false; }
  }
  const offIdentity = identity.subscribe(() => { synchronize(); notify(); });
  const offState = state.subscribe(notify);
  /** @param {import('../models/account').AccountFailure} error */
  async function reconcile(error) {
    if (error.httpStatus === 401 || error.code === 'ACCOUNT_IDENTITY_CHANGED') {
      await authentication.reconcileSession();
    }
  }
  /** @param {Domain} domain */
  function read(domain) {
    const prior = reads[domain];
    if (prior) return prior.promise;
    const owner = capture();
    const version = versions[domain];
    /** @type {Read} */
    const entry = { controller: new AbortController(), promise: Promise.resolve(), failure: null };
    reads[domain] = entry;
    const current = () => owner.current()
      && versions[domain] === version && reads[domain] === entry;
    const options = {
      customerId: owner.access.customerId, signal: entry.controller.signal, canDispatch: current,
    };
    entry.promise = cancellable(entry.controller, async () => {
      try {
        state.setLoading(domain);
        if (domain === 'profile') {
          const value = await service.profile(options);
          if (!current()) throw new AccountServiceError('ACCOUNT_SUPERSEDED');
          const canonical = identity.getSnapshot().customer;
          if (canonical?.fullName !== value.fullName || canonical?.email !== value.email
            || canonical?.createdAt !== value.createdAt) await authentication.restoreSession();
          if (!current()) throw new AccountServiceError('ACCOUNT_SUPERSEDED');
          if (identity.getSnapshot().customer?.email !== value.email) {
            throw new AccountServiceError('ACCOUNT_IDENTITY_CHANGED');
          }
          state.setProfile({ mobile: value.mobile, dateOfBirth: value.dateOfBirth });
          return value;
        }
        const values = await service.addresses(options);
        if (!current()) throw new AccountServiceError('ACCOUNT_SUPERSEDED');
        state.setAddresses(values);
        return values;
      } catch (error) {
        const failure = safeFailure(error);
        entry.failure = failure;
        if (current()) {
          state.setFailure(domain, failure);
          try { await reconcile(failure); } catch { console.error('ACCOUNT_SESSION_RECONCILIATION_FAILED'); }
        }
        throw failure;
      } finally { if (reads[domain] === entry) delete reads[domain]; }
    }).catch((error) => { throw entry.failure ?? error; });
    return entry.promise;
  }
  /** @param {Domain} domain */
  function load(domain) {
    const owner = capture();
    const mutation = mutations[domain];
    if (!mutation) return read(domain);
    return mutation.promise.then(() => {
      if (!owner.current()) throw new AccountServiceError('ACCOUNT_SUPERSEDED');
      return mutation.refresh ?? read(domain);
    });
  }
  /** @param {Domain} domain @param {(options: Options) => Promise<unknown>} execute */
  async function mutate(domain, execute) {
    if (mutations[domain]) {
      return receipt(
        'rejected',
        'not-needed',
        new AccountServiceError('ACCOUNT_OPERATION_IN_PROGRESS'),
      );
    }
    let owner;
    try { owner = capture(); } catch (error) { return receipt('rejected', 'not-needed', safeFailure(error)); }
    versions[domain] += 1;
    reads[domain]?.controller.abort();
    delete reads[domain];
    const version = versions[domain];
    /** @type {Mutation} */
    const entry = {
      controller: new AbortController(),
      promise: Promise.resolve(receipt('rejected', 'not-needed')),
      dispatched: false,
      refresh: null,
    };
    mutations[domain] = entry;
    const current = () => owner.current()
      && versions[domain] === version && mutations[domain] === entry;
    const options = {
      customerId: owner.access.customerId,
      signal: entry.controller.signal,
      canDispatch: current,
      onDispatch() { if (!current()) return false; entry.dispatched = true; return true; },
    };
    entry.promise = Promise.resolve().then(async () => {
      let outcome = /** @type {Result['outcome']} */ ('rejected');
      let failure = /** @type {import('../models/account').AccountFailure | null} */ (null);
      let result = receipt(outcome, 'not-needed');
      try {
        state.setMutation(domain, null, true);
        state.setLoading(domain);
        try {
          await cancellable(entry.controller, () => execute(options));
          outcome = 'committed';
        } catch (error) {
          const caught = safeFailure(error);
          failure = caught;
          outcome = failure.uncertain || (entry.dispatched && !owner.current()) ? 'uncertain' : 'rejected';
          if (current()) {
            try {
              await cancellable(entry.controller, () => reconcile(caught));
            } catch (reconcileError) {
              if (!(reconcileError instanceof AccountServiceError)
                || reconcileError.code !== 'ACCOUNT_SUPERSEDED') {
                console.error('ACCOUNT_SESSION_RECONCILIATION_FAILED');
              }
            }
          }
        }
        if (!current()) {
          result = receipt(outcome, 'retired', failure);
          return result;
        }
        if (outcome === 'rejected') {
          if (failure) state.setFailure(domain, failure);
          result = receipt(outcome, 'not-needed', failure);
          return result;
        }
        state.setMutation(domain, receipt(outcome, 'pending', failure), true);
        entry.refresh = domain === 'profile'
          ? cancellable(entry.controller, async () => {
            await authentication.restoreSession();
            return read(domain);
          })
          : read(domain);
        try {
          await entry.refresh;
          result = receipt(outcome, current() ? 'succeeded' : 'retired', failure);
          return result;
        } catch (error) {
          const unavailable = identity.getSnapshot().status === 'unavailable';
          const refreshFailure = unavailable
            ? new AccountServiceError('ACCOUNT_SESSION_RECONCILIATION_FAILED') : safeFailure(error);
          if (current()) state.setFailure(domain, refreshFailure);
          result = receipt(outcome, current() || unavailable ? 'failed' : 'retired', refreshFailure);
          return result;
        }
      } finally {
        if (mutations[domain] === entry) {
          delete mutations[domain];
          state.setMutation(domain, result, false);
        }
      }
    });
    return entry.promise;
  }
  /** @type {import('../models/account').AccountController} */
  const controller = {
    getSnapshot: view,
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('An account subscriber is required.');
      const notifyListener = (/** @type {import('../models/account').AccountView} */ value) => {
        try { Promise.resolve(listener(value)).catch(report); } catch { report(); }
      };
      subscribers.add(notifyListener);
      notifyListener(view());
      return () => subscribers.delete(notifyListener);
    },
    async loadProfile() {
      const result = await load('profile');
      if (!isAccountProfile(result, now())) throw new AccountServiceError('ACCOUNT_RESPONSE_INVALID');
      const projection = view().profileView;
      if (!projection) throw new AccountServiceError('ACCOUNT_SUPERSEDED');
      return projection;
    },
    async loadAddresses() {
      const result = await load('addresses');
      if (!isSavedAddressList(result)) throw new AccountServiceError('ACCOUNT_RESPONSE_INVALID');
      return result;
    },
    updateProfile: (input) => mutate('profile', (options) => service.updateProfile(input, options)),
    createAddress: (input) => mutate('addresses', (options) => service.createAddress(input, options)),
    updateAddress: (addressId, input) => mutate(
      'addresses',
      (options) => service.updateAddress(addressId, input, options),
    ),
    deleteAddress: (addressId) => mutate('addresses', (options) => service.deleteAddress(addressId, options)),
    setDefault: (addressId) => mutate('addresses', (options) => service.setDefault(addressId, options)),
    suspend() { active = false; retire(); },
    resume() { if (!disposed) { active = true; synchronize(); } },
    dispose() {
      if (disposed) return;
      active = false; disposed = true;
      retire(); offIdentity(); offState(); subscribers.clear(); service.dispose();
    },
  };
  return Object.freeze(controller);
}
/** @type {import('../models/account').AccountController | undefined} */
let shared;
/** @type {WeakMap<Document, {
 * controller: import('../models/account').AccountController, dispose: () => void}>} */
const lifecycles = new WeakMap();
/** @param {import('../models/account').AccountController} controller @param {Document} doc */
export function connectAccountLifecycle(controller, doc) {
  const existing = lifecycles.get(doc);
  if (existing) {
    if (existing.controller !== controller) throw new TypeError('Account lifecycle already has an owner.');
    return existing.dispose;
  }
  if (!doc.defaultView) throw new TypeError('Account lifecycle requires a document window.');
  const events = new AbortController();
  doc.defaultView.addEventListener('pagehide', () => controller.suspend(), { signal: events.signal });
  doc.defaultView.addEventListener('pageshow', () => controller.resume(), { signal: events.signal });
  const dispose = () => {
    events.abort(); controller.dispose(); lifecycles.delete(doc);
    if (shared === controller) shared = undefined;
  };
  lifecycles.set(doc, { controller, dispose });
  return dispose;
}
/** @param {Document} [doc] */
export default function getAccountController(doc = document) {
  shared ??= createAccountController();
  connectAuthLifecycle(getAuthController(), doc);
  connectAccountLifecycle(shared, doc);
  return shared;
}
