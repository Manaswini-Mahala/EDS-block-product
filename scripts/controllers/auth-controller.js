import authConfig from '../config/auth.js';
import createAuthService, { AuthServiceError } from '../services/auth-service.js';
import { authState } from '../state/auth-state.js';
import { MAX_TIMER_DELAY_MS } from '../constants/runtime-constants.js';
import { applicationEvents, APPLICATION_EVENTS } from '../events/application-events.js';

/** @param {{state?: import('../models/auth').AuthState,
 * service?: import('../models/auth').AuthService,
 * now?: () => number, configuration?: import('../models/auth').AuthConfiguration}} [options] */
export function createAuthController({
  state = authState, service = createAuthService(), now = Date.now, configuration = authConfig,
} = {}) {
  /** @type {{kind: import('../models/auth').AuthOperation, controller: AbortController,
   * generation: number, promise: Promise<unknown>} | null} */
  let flight = null;
  /** @type {Promise<import('../models/auth').AuthSnapshot> | null} */
  let restoration = null;
  /** @type {Promise<void> | null} */
  let initialization = null;
  /** @type {Promise<void> | null} */
  let logoutRequest = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let expiryTimer;
  let generation = 0;
  let active = true;
  let disposed = false;
  let lastAttempt = -Infinity;
  let offReconciliation = () => {};
  /** @type {Map<import('../models/auth').AuthOperation, number>} */
  const retryDeadlines = new Map();

  function armExpiry() {
    clearTimeout(expiryTimer);
    expiryTimer = undefined;
    const current = state.getSnapshot();
    if (!active || current.status !== 'authenticated' || !current.session) return;
    const delay = Math.max(0, Math.min(
      MAX_TIMER_DELAY_MS,
      Math.min(current.session.idleExpiresAt, current.session.absoluteExpiresAt) - now(),
    ));
    expiryTimer = setTimeout(() => {
      if (active && !flight && state.getSnapshot().customer === current.customer
        && state.getSnapshot().session === current.session) state.setIdentity('unknown', 'expired');
    }, delay);
  }

  /** @template Value @param {import('../models/auth').AuthOperation} kind
   * @param {(options: import('../models/auth').AuthRequestOptions,
   * assertCurrent: () => void) => Promise<Value>} execute
   * @returns {Promise<Value>} */
  function run(kind, execute) {
    if (!active || disposed) return Promise.reject(new AuthServiceError('AUTH_CANCELLED'));
    if (flight || (logoutRequest && kind !== 'logout')) {
      return Promise.reject(new AuthServiceError('AUTH_OPERATION_IN_PROGRESS'));
    }
    const retryAt = retryDeadlines.get(kind) ?? 0;
    if (now() < retryAt) {
      return Promise.reject(new AuthServiceError('RATE_LIMITED', 429, false, Math.ceil((retryAt - now()) / 1000)));
    }
    generation += 1;
    const entry = {
      kind,
      controller: new AbortController(),
      generation,
      /** @type {Promise<unknown>} */
      promise: Promise.resolve(),
    };
    flight = entry;
    const current = () => (
      active && !disposed && flight === entry && generation === entry.generation
    );
    const assertCurrent = () => {
      if (!current()) throw new AuthServiceError('AUTH_SUPERSEDED');
    };
    const promise = Promise.resolve().then(async () => {
      try {
        assertCurrent();
        state.setOperation(kind, 'pending');
        assertCurrent();
        const executionOptions = { signal: entry.controller.signal, canDispatch: current };
        const result = await execute(executionOptions, assertCurrent);
        assertCurrent();
        state.setOperation(kind, 'succeeded');
        return result;
      } catch (error) {
        const failure = error instanceof AuthServiceError ? error
          : new AuthServiceError('AUTH_UNEXPECTED_ERROR', 0, kind !== 'restore');
        if (current()) {
          retryDeadlines.set(kind, Math.max(retryAt, now() + failure.retryAfter * 1000));
          if (kind === 'restore') state.setIdentity('unavailable', 'unavailable');
          else if (failure.uncertain && ['login', 'rotate', 'logout', 'reset'].includes(kind)) {
            state.setIdentity('unknown', 'unavailable');
          }
          state.setOperation(kind, 'failed', failure);
        }
        throw failure;
      } finally {
        if (flight === entry) flight = null;
        armExpiry();
      }
    });
    entry.promise = promise;
    return promise;
  }

  /** @param {import('../models/auth').AuthReason} reason
   * @param {import('../models/auth').AuthRequestOptions} options
   * @param {() => void} assertCurrent */
  async function confirm(reason, options, assertCurrent) {
    lastAttempt = now();
    let value;
    try { value = await service.restoreSession(options); } catch (error) {
      assertCurrent();
      if (!(error instanceof AuthServiceError) || error.code !== 'INVALID_SESSION'
        || error.httpStatus !== 401) throw error;
      state.setIdentity('anonymous', reason);
      return null;
    }
    assertCurrent();
    state.setIdentity('authenticated', reason, value);
    return value;
  }

  /** @param {import('../models/auth').AuthSessionResponse} issued
   * @param {'login'|'rotation'} reason @param {import('../models/auth').AuthRequestOptions} options
   * @param {() => void} assertCurrent */
  async function confirmWrite(issued, reason, options, assertCurrent) {
    let verified;
    try { verified = await confirm(reason, options, assertCurrent); } catch (error) {
      if (error instanceof AuthServiceError && error.code !== 'AUTH_SUPERSEDED') {
        throw new AuthServiceError(error.code, error.httpStatus, true, error.retryAfter);
      }
      throw error;
    }
    if (!verified) throw new AuthServiceError('AUTH_SESSION_NOT_CONFIRMED', 401, true);
    if (verified.customer.customerId !== issued.customer.customerId) {
      throw new AuthServiceError('AUTH_SESSION_CHANGED', 409);
    }
    return verified;
  }

  function restoreSession() {
    if (restoration) return restoration;
    const request = run('restore', async (options, assertCurrent) => {
      await confirm('restored', options, assertCurrent);
      return state.getSnapshot();
    });
    restoration = request;
    request.then(() => {
      if (restoration === request) restoration = null;
    }, () => {
      if (restoration === request) restoration = null;
    });
    return request;
  }

  const controller = Object.freeze({
    initialize() {
      initialization ??= restoreSession().then(() => {});
      return initialization;
    },
    restoreSession,
    reconcileSession() {
      state.setIdentity('unknown', 'expired');
      return restoreSession();
    },
    /** @param {import('../models/auth').AuthRegistration} input */
    register(input) { return run('register', (options) => service.register(input, options)); },
    /** @param {import('../models/auth').AuthCredentials} input */
    login(input) {
      return run('login', async (options, assertCurrent) => {
        let issued;
        try { issued = await service.login(input, options); } catch (error) {
          assertCurrent();
          if (error instanceof AuthServiceError && error.code === 'SESSION_ALREADY_ACTIVE') {
            await confirm('restored', options, assertCurrent);
          }
          throw error;
        }
        assertCurrent();
        return confirmWrite(issued, 'login', options, assertCurrent);
      });
    },
    rotateSession() {
      return run('rotate', async (options, assertCurrent) => {
        let issued;
        try { issued = await service.rotateSession(options); } catch (error) {
          assertCurrent();
          if (error instanceof AuthServiceError && error.code === 'INVALID_SESSION') {
            await confirm('restored', options, assertCurrent);
          }
          throw error;
        }
        assertCurrent();
        return confirmWrite(issued, 'rotation', options, assertCurrent);
      });
    },
    logout() {
      if (logoutRequest) return logoutRequest;
      const predecessor = flight;
      const request = Promise.resolve().then(async () => {
        if (predecessor) {
          try { await predecessor.promise; } catch (error) {
            if (!(error instanceof AuthServiceError)) throw error;
          }
        }
        await run('logout', async (options, assertCurrent) => {
          await service.logout(options);
          assertCurrent();
          try {
            const value = await confirm('logout', options, assertCurrent);
            if (value) throw new AuthServiceError('AUTH_SESSION_CHANGED', 409);
          } catch (error) {
            if (error instanceof AuthServiceError && error.code !== 'AUTH_SESSION_CHANGED'
              && error.code !== 'AUTH_SUPERSEDED') {
              throw new AuthServiceError(error.code, error.httpStatus, true, error.retryAfter);
            }
            throw error;
          }
        });
      });
      logoutRequest = request;
      generation += 1;
      state.setIdentity('unknown', 'logout');
      if (predecessor?.kind === 'restore') predecessor.controller.abort();
      request.then(() => { logoutRequest = null; }, () => { logoutRequest = null; });
      return request;
    },
    /** @param {{email: string}} input */
    requestPasswordReset(input) { return run('forgot', (options) => service.requestPasswordReset(input, options)); },
    /** @param {import('../models/auth').AuthReset} input */
    resetPassword(input) {
      return run('reset', async (options, assertCurrent) => {
        const result = await service.resetPassword(input, options);
        assertCurrent();
        try { await confirm('reset', options, assertCurrent); } catch (error) {
          assertCurrent();
          if (!(error instanceof AuthServiceError)) throw error;
          state.setIdentity('unavailable', 'unavailable');
        }
        return result;
      });
    },
    suspend() {
      active = false;
      generation += 1;
      clearTimeout(expiryTimer);
      flight?.controller.abort();
      state.setIdentity('unknown', 'initial');
    },
    /** @returns {Promise<void>} */
    resume(force = false) {
      if (disposed) return Promise.reject(new AuthServiceError('AUTH_CANCELLED'));
      const wasInactive = !active;
      active = true;
      if (flight) {
        if (!flight.controller.signal.aborted) return flight.promise.then(() => {});
        return flight.promise.then(() => controller.resume(), (error) => {
          if (!(error instanceof AuthServiceError)) throw error;
          return controller.resume();
        });
      }
      if (!(force && wasInactive) && state.getSnapshot().status !== 'unknown'
        && now() - lastAttempt < configuration.restorationIntervalMs) return Promise.resolve();
      return restoreSession().then(() => {});
    },
    dispose() {
      if (disposed) return;
      controller.suspend();
      disposed = true;
      offReconciliation();
      service.dispose();
    },
  });
  offReconciliation = applicationEvents
    .subscribe(APPLICATION_EVENTS.AUTH_RECONCILIATION_REQUESTED, () => {
      if (!active || disposed) return;
      controller.reconcileSession().catch(() => {
      // eslint-disable-next-line no-console
        console.error('Customer session reconciliation unavailable.');
      });
    });
  return controller;
}

/** @type {ReturnType<typeof createAuthController> | undefined} */
let sharedController;
export default function getAuthController() {
  sharedController ??= createAuthController();
  return sharedController;
}

/** @type {WeakMap<Document, {controller: ReturnType<typeof createAuthController>,
 * dispose: () => void}>} */
const lifecycles = new WeakMap();

/** @param {ReturnType<typeof createAuthController>} controller @param {Document} doc */
export function connectAuthLifecycle(controller, doc) {
  const existing = lifecycles.get(doc);
  if (existing) {
    if (existing.controller !== controller) throw new TypeError('Authentication lifecycle already has an owner.');
    return existing.dispose;
  }
  if (!doc.defaultView) throw new TypeError('Authentication requires a document window.');
  const listeners = new AbortController();
  const resume = (force = false) => {
    controller.resume(force).catch(() => { console.error('Authentication restoration unavailable.'); });
  };
  doc.defaultView.addEventListener('pagehide', () => controller.suspend(), { signal: listeners.signal });
  doc.defaultView.addEventListener('pageshow', (event) => {
    if (event.persisted) resume(true);
  }, { signal: listeners.signal });
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'visible') resume();
  }, { signal: listeners.signal });
  const dispose = () => {
    if (listeners.signal.aborted) return;
    listeners.abort();
    controller.dispose();
    lifecycles.delete(doc);
  };
  lifecycles.set(doc, { controller, dispose });
  return dispose;
}

/** @param {Document} [doc] */
export function initializeAuthentication(doc = document) {
  const controller = getAuthController();
  connectAuthLifecycle(controller, doc);
  return controller.initialize();
}
