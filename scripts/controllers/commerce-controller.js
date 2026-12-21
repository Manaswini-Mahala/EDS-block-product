/* eslint-env es2021 */
import * as appState from '../state/app-state.js';
import { authState, captureCustomerAccess } from '../state/auth-state.js';
import createCommerceService, { CommerceServiceError } from '../services/commerce-service.js';
import {
  validateCartInput, validateQuantityInput, validateWishlistInput, validateCommerceId,
  validateCommandReceipt, CommerceValidationError,
} from '../services/commerce-validation.js';
import createCommerceCoordinationService from '../services/commerce-coordination-service.js';
import createCommerceRecoveryService from '../services/commerce-recovery-service.js';
import createOperationRecovery from './internal/commerce-operation-recovery.js';
import createConsumerCommands from './internal/commerce-consumer-commands.js';
import { deepFreeze } from '../services/product-service.js';
import { selectCommerceReadiness } from '../selectors/commerce-selectors.js';

/** @typedef {import('../models/commerce').CommerceScope} Scope */
/** @typedef {import('../models/commerce').CommerceOperation} Operation */
/** @typedef {import('../models/commerce').CommerceMutationCommand} Command */
/** @typedef {import('../models/commerce').CustomerCommerceSnapshot} Snapshot */
/** @typedef {import('../models/commerce').CustomerCommerceResult} Receipt */
/** @typedef {import('../models/commerce').CommerceRecoveryTicket} Ticket */
/** @type {WeakMap<Document, import('../models/commerce').CommerceController>} */
const sharedControllers = new WeakMap();
/** @typedef {{controller: AbortController, promise: Promise<Operation>,
 * refresh: Promise<Snapshot> | null, ticket: Ticket | null, dispatched: boolean,
 * confirmed: Operation | null}} Flight */
/** @param {unknown} error @returns {import('../models/commerce').CommerceFailure} */
function safeFailure(error) {
  if (error instanceof CommerceServiceError || error instanceof CommerceValidationError) {
    return Object.freeze({
      code: error.code,
      httpStatus: 'httpStatus' in error ? error.httpStatus : 0,
      uncertain: 'uncertain' in error ? error.uncertain : false,
      retryAfter: 'retryAfter' in error ? error.retryAfter : 0,
    });
  }
  console.error('COMMERCE_CONTROLLER_UNEXPECTED_ERROR');
  return Object.freeze({
    code: 'COMMERCE_UNEXPECTED_ERROR', httpStatus: 0, uncertain: true, retryAfter: 0,
  });
}
/** @template T @param {AbortController} controller @param {() => Promise<T>} action */
function cancellable(controller, action) {
  let abort = () => {};
  const cancelled = new Promise((/** @type {(value: never) => void} */ resolve, reject) => {
    abort = () => reject(new CommerceServiceError('COMMERCE_SUPERSEDED'));
    if (controller.signal.aborted) abort();
    else controller.signal.addEventListener('abort', abort, { once: true });
  });
  return Promise.race([cancelled, Promise.resolve().then(() => {
    if (controller.signal.aborted) throw new CommerceServiceError('COMMERCE_SUPERSEDED');
    return action();
  })]).finally(() => controller.signal.removeEventListener('abort', abort));
}
/** @param {{state?: Pick<typeof appState, 'getState' | 'getProductSourceSelection'>
 * & import('../models/commerce').CommerceStateCommands,
 * identity?: import('../models/auth').AuthState,
 * service?: import('../models/commerce').CustomerCommerceService, now?: () => number,
 * coordination?: import('../models/commerce').CommerceCoordinationService,
 * recovery?: import('../models/commerce').CommerceRecoveryService,
 * guestCommands?: import('../models/commerce').GuestCommerceCommands,
 * operationId?: () => string, onDispose?: () => void}} [settings]
 * @returns {import('../models/commerce').CommerceController} */
export default function createCommerceController({
  state = appState, identity = authState, service = createCommerceService(), now = Date.now,
  coordination = createCommerceCoordinationService(),
  recovery = createCommerceRecoveryService({ coordination }),
  guestCommands = appState, operationId: nextOperationId = () => globalThis.crypto.randomUUID(),
  onDispose = () => {},
} = {}) {
  /** @type {Scope | null} */
  let scope = null;
  let disposed = false;
  let writerConnected = false;
  let disconnectWriter = () => {};
  /** @type {import('../models/commerce').CommerceController} */
  let controller;
  let readVersion = 0;
  /** @type {{controller: AbortController, promise: Promise<Snapshot>} | null} */
  let readFlight = null;
  /** @type {Flight | null} */
  let flight = null;
  /** @type {{controller: AbortController, promise: Promise<Operation>} | null} */
  let preparation = null;
  /** @type {import('../models/commerce').CommerceWriterLease | null} */
  let guestLease = null;
  function releaseGuest() { guestLease?.release(); guestLease = null; }
  /** @param {Scope} owner */
  function current(owner) {
    const access = captureCustomerAccess(identity, now);
    const active = state.getState().commerce.owner;
    return !disposed && scope === owner && active?.generation === owner.generation
      && active.customerId === owner.customerId && active.authEpoch === owner.authEpoch
      && active.source === owner.source
      && state.getProductSourceSelection()?.source === owner.source
      && !!access?.isCurrent() && access.customerId === owner.customerId
      && access.epoch === owner.authEpoch;
  }
  function retire() {
    const owner = scope;
    scope = null;
    readVersion += 1;
    readFlight?.controller.abort();
    flight?.controller.abort();
    preparation?.controller.abort();
    readFlight = null;
    flight = null;
    preparation = null;
    releaseGuest();
    if (owner && state.getState().commerce.owner?.generation === owner.generation) {
      state.retireCommerce();
    }
  }
  /** @param {Scope} owner */
  function requireCurrent(owner) {
    if (!current(owner)) {
      if (scope === owner) retire();
      throw new CommerceServiceError('COMMERCE_SUPERSEDED');
    }
  }
  function capture() {
    if (!scope) throw new CommerceServiceError('COMMERCE_AUTHENTICATION_REQUIRED');
    requireCurrent(scope);
    return scope;
  }
  /** @param {Scope} owner @param {AbortController} abort
   * @param {() => boolean} owned @param {() => boolean} [onDispatch] */
  function requestOptions(owner, abort, owned, onDispatch) {
    return {
      customerId: owner.customerId,
      signal: abort.signal,
      canDispatch: () => current(owner) && owned() && !abort.signal.aborted,
      ...(onDispatch === undefined ? {} : { onDispatch }),
    };
  }
  /** @param {Scope} owner */
  function read(owner) {
    requireCurrent(owner);
    if (readFlight) return readFlight.promise;
    const version = readVersion;
    /** @type {{controller: AbortController, promise: Promise<Snapshot>}} */
    const entry = {
      controller: new AbortController(),
      promise: Promise.resolve().then(async () => {
        const owned = () => readFlight === entry && readVersion === version;
        try {
          requireCurrent(owner);
          if (!owned() || entry.controller.signal.aborted) throw new CommerceServiceError('COMMERCE_SUPERSEDED');
          state.setCommerceLoading(owner);
          const options = requestOptions(owner, entry.controller, owned);
          const snapshot = await cancellable(
            entry.controller,
            () => service.readSnapshot(owner.source, options),
          );
          requireCurrent(owner);
          if (!owned()) throw new CommerceServiceError('COMMERCE_SUPERSEDED');
          state.replaceAccountCommerce(owner, snapshot);
          requireCurrent(owner);
          return snapshot;
        } catch (error) {
          requireCurrent(owner);
          const failure = safeFailure(error);
          if (failure.httpStatus === 401 || failure.code === 'COMMERCE_IDENTITY_CHANGED') {
            retire();
            throw new CommerceServiceError('COMMERCE_SUPERSEDED');
          }
          if (owned()) state.setCommerceFailure(owner, failure);
          throw new CommerceServiceError(
            failure.code,
            failure.httpStatus,
            failure.uncertain,
            failure.retryAfter,
          );
        } finally { if (readFlight === entry) readFlight = null; }
      }),
    };
    readFlight = entry;
    return entry.promise;
  }
  /** @param {Scope} owner @param {Flight} entry @param {Operation} operation */
  function execute(owner, entry, operation) {
    const owned = () => flight === entry && !!entry.ticket && recovery.owns(entry.ticket)
      && (operation.command.kind === 'merge'
        || state.getState().commerce.backendRevision === operation.originalRevision);
    const onDispatch = () => {
      if (!current(owner) || !owned()) return false;
      entry.dispatched = true;
      return true;
    };
    const options = requestOptions(owner, entry.controller, owned, onDispatch);
    const { command, operationId } = operation;
    if (command.kind === 'merge') {
      return service.mergeGuestCart(owner.source, command.input, { ...options, operationId });
    }
    if (operation.originalRevision === null
      || state.getState().commerce.backendRevision !== operation.originalRevision) {
      throw new CommerceServiceError('COMMERCE_REVISION_INVALID');
    }
    const mutationOptions = { ...options, revision: operation.originalRevision, operationId };
    switch (command.kind) {
      case 'cart-add': return service.addCartEntry(owner.source, command.input, mutationOptions);
      case 'cart-update': return service.updateCartEntry(owner.source, command.entryId, command.input, mutationOptions);
      case 'wishlist-add': return service.addWishlistEntry(owner.source, command.input, mutationOptions);
      case 'cart-remove': return service.removeCartEntry(owner.source, command.entryId, mutationOptions);
      case 'wishlist-remove': return service.removeWishlistEntry(owner.source, command.entryId, mutationOptions);
      case 'save': return service.saveCartEntry(owner.source, command.entryId, mutationOptions);
      case 'restore': return service.restoreSavedEntry(owner.source, command.entryId, mutationOptions);
      case 'saved-remove': return service.removeSavedEntry(owner.source, command.entryId, mutationOptions);
      default: throw new CommerceServiceError('INVALID_REQUEST');
    }
  }
  const persistence = createOperationRecovery({
    state,
    recovery,
    service,
    now,
    acquireGuest: (source) => controller.acquireGuestWriter(source),
    hasLease: (source) => guestLease?.source === source && guestLease.isCurrent(),
  });
  /** @param {Scope} owner @param {Flight} entry @param {Operation} original
   * @param {boolean} recovering @param {Ticket['guest']} guest @param {Ticket} [replace] */
  async function run(owner, entry, original, recovering, guest, replace) {
    let operation = original;
    const live = () => current(owner) && flight === entry && !entry.controller.signal.aborted;
    const commit = () => {
      requireCurrent(owner);
      if (!live()) throw new CommerceServiceError('COMMERCE_SUPERSEDED');
      state.setCommerceOperation(owner, operation);
    };
    try {
      try {
        const receipt = await cancellable(entry.controller, async () => {
          requireCurrent(owner);
          entry.ticket = recovering ? recovery.read(owner)
            : await persistence.prepare(owner, original, live, guest, replace);
          if (!entry.ticket || !recovery.owns(entry.ticket)) {
            throw new CommerceServiceError('COMMERCE_RECOVERY_SUPERSEDED');
          }
          if (state.getState().commerce.recoveryStatus !== 'pending') {
            state.setCommerceRecoveryStatus(owner, 'pending');
          }
          return recovering ? service.getOperation(owner.source, original.operationId, {
            ...requestOptions(
              owner,
              entry.controller,
              () => live() && !!entry.ticket && recovery.owns(entry.ticket),
            ),
            kind: original.command.kind,
          }) : execute(owner, entry, original);
        });
        requireCurrent(owner);
        validateCommandReceipt(
          original.command,
          receipt,
          original.operationId,
          owner.source,
          original.originalRevision,
        );
        operation = deepFreeze({
          ...original,
          outcome: receipt.outcome,
          receipt,
          refresh: 'pending',
          failure: null,
        });
        commit();
      } catch (error) {
        requireCurrent(owner);
        const failure = safeFailure(error);
        if (failure.httpStatus === 401 || failure.code === 'COMMERCE_IDENTITY_CHANGED') {
          retire();
          throw new CommerceServiceError('COMMERCE_SUPERSEDED');
        }
        const uncertain = recovering || failure.uncertain || (entry.dispatched
          && (!(error instanceof CommerceServiceError)
            || failure.code === 'COMMERCE_RECOVERY_MISMATCH'
            || failure.code === 'IDEMPOTENCY_CONFLICT'));
        operation = entry.confirmed ? deepFreeze({
          ...entry.confirmed, refresh: 'failed', failure,
        }) : deepFreeze({
          ...original,
          outcome: uncertain ? 'uncertain' : 'rejected',
          failure: { ...failure, uncertain },
          refresh: 'not-needed',
        });
        commit();
        if (entry.confirmed) return operation;
        if (uncertain) return operation;
        if (entry.ticket && original.command.kind === 'merge') return operation;
        try {
          if (entry.ticket) await recovery.retire(entry.ticket, live);
          state.setCommerceRecoveryStatus(owner, entry.ticket ? 'clear' : 'unavailable');
        } catch (storageError) {
          requireCurrent(owner);
          state.setCommerceRecoveryStatus(owner, 'unavailable');
        }
        return operation;
      }
      try {
        if (!entry.ticket || !operation.receipt) throw new CommerceServiceError('COMMERCE_RECOVERY_INVALID');
        entry.ticket = await persistence.confirm(entry.ticket, operation.receipt, live);
      } catch (error) {
        requireCurrent(owner);
        operation = deepFreeze({ ...operation, refresh: 'failed', failure: safeFailure(error) });
        state.setCommerceRecoveryStatus(owner, 'unavailable');
        commit();
        return operation;
      }
      if (operation.command.kind === 'merge' && operation.outcome === 'committed') {
        try {
          await persistence.cleanup(owner, entry.ticket, live, (ticket) => {
            entry.ticket = ticket;
          });
          operation = deepFreeze({ ...operation, cleanup: 'succeeded' });
        } catch (error) {
          requireCurrent(owner);
          const failure = safeFailure(error);
          operation = deepFreeze({
            ...operation,
            cleanup: failure.code === 'GUEST_RECONCILIATION_REQUIRED'
              ? 'reconciliation-required' : 'failed',
            failure,
          });
        }
      }
      operation = deepFreeze({ ...operation, refresh: 'pending' });
      commit();
      entry.refresh = read(owner);
      try {
        await entry.refresh;
        operation = deepFreeze({ ...operation, refresh: 'succeeded' });
      } catch (error) {
        requireCurrent(owner);
        operation = deepFreeze({ ...operation, refresh: 'failed', failure: safeFailure(error) });
      }
      commit();
      if (entry.ticket && operation.refresh === 'succeeded'
        && (operation.command.kind !== 'merge' || operation.cleanup === 'succeeded')) {
        try {
          await recovery.retire(entry.ticket, live);
          state.setCommerceRecoveryStatus(owner, 'clear');
        } catch (error) {
          requireCurrent(owner);
          state.setCommerceRecoveryStatus(owner, 'unavailable');
          operation = deepFreeze({ ...operation, failure: safeFailure(error) });
          commit();
        }
      }
      return operation;
    } finally {
      if (flight === entry) {
        flight = null;
        if (original.command.kind === 'merge') releaseGuest();
      }
    }
  }
  /** @param {Command} command @param {string} id @param {boolean} [recovering]
   * @param {{guest: Ticket['guest'], replace?: Ticket}} [merge] */
  function admit(command, id, recovering = false, merge = undefined) {
    const owner = capture();
    if (flight || (preparation && !merge)) throw new CommerceServiceError('COMMERCE_OPERATION_IN_PROGRESS');
    const lifecycle = state.getState().commerce;
    const previous = lifecycle.operation;
    if (recovering) {
      if (!previous || previous.operationId !== id || previous.command.kind !== command.kind) {
        throw new CommerceServiceError('COMMERCE_RECOVERY_MISMATCH');
      }
      const ticket = recovery.read(owner);
      if (!ticket) throw new CommerceServiceError('COMMERCE_RECOVERY_SUPERSEDED');
      if (ticket.operationId !== id || ticket.originalRevision !== previous.originalRevision
        || JSON.stringify(ticket.command) !== JSON.stringify(previous.command)) {
        throw new CommerceServiceError('COMMERCE_RECOVERY_MISMATCH');
      }
    } else if ((!merge && !selectCommerceReadiness(state.getState()).canMutate)
      || lifecycle.backendRevision === null || previous?.operationId === id) {
      throw new CommerceServiceError('COMMERCE_NOT_READY');
    }
    const operationId = validateCommerceId(id);
    let revision = lifecycle.backendRevision;
    if (command.kind === 'merge') revision = null;
    else if (recovering && previous) revision = previous.originalRevision;
    readVersion += 1;
    readFlight?.controller.abort();
    readFlight = null;
    const operation = deepFreeze({
      operationId,
      command,
      originalRevision: revision,
      outcome: /** @type {const} */ ('pending'),
      refresh: /** @type {const} */ ('not-needed'),
      receipt: null,
      failure: null,
    });
    /** @type {Flight} */
    const entry = {
      controller: new AbortController(),
      promise: Promise.resolve(operation),
      refresh: null,
      ticket: null,
      dispatched: false,
      confirmed: recovering && previous?.outcome === 'committed' ? previous : null,
    };
    flight = entry;
    preparation = null;
    entry.promise = Promise.resolve().then(() => {
      const guest = merge?.guest ?? null;
      return run(owner, entry, operation, recovering, guest, merge?.replace);
    });
    state.setCommerceRecoveryStatus(owner, 'pending');
    state.setCommerceOperation(owner, operation);
    return entry.promise;
  }
  /** @param {() => Promise<Operation>} action */
  async function mutation(action) {
    try { return await action(); } catch (error) {
      if (error instanceof CommerceValidationError) throw new CommerceServiceError(error.code);
      throw error;
    }
  }
  const id = (/** @type {string} */ value) => validateCommerceId(value);
  const offIdentity = identity.subscribe(() => { if (scope && !current(scope)) retire(); });
  /** @type {import('../models/commerce').CommerceController} */
  controller = {
    ...createConsumerCommands({
      state,
      guest: guestCommands,
      account: () => controller,
      identity,
      now,
      operationId: nextOperationId,
    }),
    async activateAccount(source) {
      if (disposed) throw new CommerceServiceError('COMMERCE_SUPERSEDED');
      if (scope && current(scope) && scope.source === source) return controller.refresh();
      retire();
      scope = state.activateAccountCommerce(source);
      state.setCommerceRecoveryStatus(scope, 'checking');
      const ticket = recovery.read(scope);
      state.setCommerceRecoveryStatus(scope, ticket || recovery.fenced(source) ? 'pending' : 'clear');
      if (ticket) {
        state.setCommerceOperation(scope, deepFreeze({
          operationId: ticket.operationId,
          command: ticket.command,
          originalRevision: ticket.originalRevision,
          outcome: 'uncertain',
          refresh: 'not-needed',
          receipt: null,
          failure: null,
        }));
      }
      return read(scope);
    },
    activateGuest(source) {
      if (disposed) throw new CommerceServiceError('COMMERCE_SUPERSEDED');
      if (identity.getSnapshot().status !== 'anonymous') throw new CommerceServiceError('COMMERCE_ANONYMOUS_REQUIRED');
      if (recovery.fenced(source) || (writerConnected && !guestLease?.isCurrent())) {
        throw new CommerceServiceError('COMMERCE_RECOVERY_CONFLICT');
      }
      scope = null;
      state.activateGuestCommerce(source);
    },
    connectGuestWriter() {
      const off = state.installCommerceWriter((source) => {
        if (!guestLease?.isCurrent() || guestLease.source !== source) return false;
        if (!recovery.fenced(source)) return true;
        return !!scope && current(scope) && recovery.read(scope)?.command.kind === 'merge';
      });
      writerConnected = true;
      disconnectWriter = () => { releaseGuest(); off(); writerConnected = false; };
      return disconnectWriter;
    },
    async acquireGuestWriter(source) {
      if (guestLease?.source === source && guestLease.isCurrent()) return;
      releaseGuest();
      const owner = scope;
      const epoch = identity.getIdentityEpoch();
      const lease = await coordination.acquireGuest(source);
      if (disposed || scope !== owner || epoch !== identity.getIdentityEpoch()
        || (owner ? !current(owner) : identity.getSnapshot().status !== 'anonymous')) {
        lease.release();
        throw new CommerceServiceError('COMMERCE_SUPERSEDED');
      }
      guestLease = lease;
    },
    hasGuestCart() { return state.hasGuestCart(capture()); },
    mergeGuestCart(operationId) {
      return mutation(() => {
        const owner = capture();
        if (preparation || flight) throw new CommerceServiceError('COMMERCE_OPERATION_IN_PROGRESS');
        const operationIdValue = validateCommerceId(operationId);
        const abort = new AbortController();
        /** @type {{controller: AbortController, promise: Promise<Operation>}} */
        const entry = {
          controller: abort,
          promise: cancellable(abort, async () => {
            const live = () => current(owner) && preparation === entry && !abort.signal.aborted;
            const prepared = await persistence.prepareMerge(owner, live, abort.signal);
            requireCurrent(owner);
            return admit(prepared.command, operationIdValue, false, prepared);
          }).catch((error) => {
            requireCurrent(owner);
            state.setCommerceRecoveryStatus(owner, 'unavailable');
            const failure = safeFailure(error);
            throw new CommerceServiceError(failure.code, failure.httpStatus, failure.uncertain);
          }).finally(() => {
            if (preparation === entry) { preparation = null; releaseGuest(); }
          }),
        };
        preparation = entry;
        state.setCommerceRecoveryStatus(owner, 'checking');
        return entry.promise;
      });
    },
    recoverPendingOperation() {
      const owner = capture();
      const ticket = recovery.read(owner);
      if (!ticket) {
        if (recovery.fenced(owner.source)) {
          return Promise.reject(new CommerceServiceError('COMMERCE_RECOVERY_CONFLICT'));
        }
        if (state.getState().commerce.operation?.outcome === 'uncertain') {
          return Promise.reject(new CommerceServiceError('COMMERCE_RECOVERY_SUPERSEDED'));
        }
        state.setCommerceRecoveryStatus(owner, 'clear');
        return Promise.resolve(null);
      }
      if (flight || preparation) {
        return Promise.reject(new CommerceServiceError('COMMERCE_OPERATION_IN_PROGRESS'));
      }
      const previous = state.getState().commerce.operation;
      if (!previous || previous.operationId !== ticket.operationId) {
        state.setCommerceRecoveryStatus(owner, 'pending');
        state.setCommerceOperation(owner, deepFreeze({
          operationId: ticket.operationId,
          command: ticket.command,
          originalRevision: ticket.originalRevision,
          outcome: 'uncertain',
          refresh: 'not-needed',
          receipt: null,
          failure: null,
        }));
      }
      return controller.recoverOperation(ticket.operationId, { kind: ticket.command.kind });
    },
    refresh() {
      const owner = capture();
      const pending = flight;
      if (preparation) return preparation.promise.then(() => controller.refresh());
      return pending ? pending.promise.then(() => {
        requireCurrent(owner);
        return pending.refresh ?? read(owner);
      }) : read(owner).then(async (snapshot) => {
        const { operation } = state.getState().commerce;
        if (operation && operation.outcome !== 'uncertain' && operation.refresh === 'failed') {
          state.setCommerceOperation(owner, deepFreeze({ ...operation, refresh: 'succeeded' }));
          const ticket = recovery.read(owner);
          if (operation.receipt && ticket?.phase !== 'prepared'
            && ticket && (operation.command.kind !== 'merge' || operation.cleanup === 'succeeded')) {
            await recovery.retire(ticket, () => current(owner) && !flight);
            state.setCommerceRecoveryStatus(owner, 'clear');
          }
        }
        return snapshot;
      });
    },
    addCartEntry(input, operationId) {
      return mutation(() => admit({ kind: 'cart-add', input: validateCartInput(input) }, operationId));
    },
    updateCartEntry(entryId, input, operationId) {
      return mutation(() => admit({
        kind: 'cart-update',
        entryId: id(entryId),
        input: validateQuantityInput(input),
      }, operationId));
    },
    removeCartEntry(entryId, operationId) {
      return mutation(() => admit({ kind: 'cart-remove', entryId: id(entryId) }, operationId));
    },
    addWishlistEntry(input, operationId) {
      return mutation(() => admit({ kind: 'wishlist-add', input: validateWishlistInput(input) }, operationId));
    },
    removeWishlistEntry(entryId, operationId) {
      return mutation(() => admit({ kind: 'wishlist-remove', entryId: id(entryId) }, operationId));
    },
    saveCartEntry(entryId, operationId) {
      return mutation(() => admit({ kind: 'save', entryId: id(entryId) }, operationId));
    },
    restoreSavedEntry(entryId, operationId) {
      return mutation(() => admit({ kind: 'restore', entryId: id(entryId) }, operationId));
    },
    removeSavedEntry(entryId, operationId) {
      return mutation(() => admit({ kind: 'saved-remove', entryId: id(entryId) }, operationId));
    },
    recoverOperation(operationId, { kind }) {
      return mutation(() => {
        const { operation } = state.getState().commerce;
        if (!operation || operation.command.kind !== kind) throw new CommerceServiceError('COMMERCE_RECOVERY_MISMATCH');
        return admit(operation.command, id(operationId), true);
      });
    },
    retire,
    suspend: retire,
    dispose() {
      if (disposed) return;
      retire(); disposed = true; disconnectWriter(); offIdentity(); service.dispose(); onDispose();
    },
  };
  return Object.freeze(controller);
}

/** @param {Document} [doc] */
export function getCommerceController(doc = globalThis.document) {
  const existing = sharedControllers.get(doc);
  if (existing) return existing;
  /** @type {import('../models/commerce').CommerceController} */
  let controller;
  const hide = (/** @type {PageTransitionEvent} */ event) => {
    if (event.persisted) controller.retire();
    else controller.dispose();
  };
  controller = createCommerceController({
    onDispose: () => {
      if (sharedControllers.get(doc) === controller) sharedControllers.delete(doc);
      doc.defaultView?.removeEventListener('pagehide', hide);
    },
  });
  sharedControllers.set(doc, controller);
  doc.defaultView?.addEventListener('pagehide', hide);
  return controller;
}
