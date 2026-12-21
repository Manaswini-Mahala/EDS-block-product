/* eslint no-console: ["error", { "allow": ["error"] }] */
import getAuthController, { connectAuthLifecycle } from './auth-controller.js';
import { authState } from '../state/auth-state.js';
import * as commerce from '../state/app-state.js';
import readProductSource from '../config/product-source.js';
import { resolveAccessPolicy } from '../config/access-policy.js';
import { validateAuthDestination, buildAuthModeUrl } from '../utils/auth-navigation.js';
import { buildCartUrl } from '../utils/product-navigation.js';

/** @type {WeakMap<Document, ReturnType<typeof createProtectedNavigationController>>} */
const instances = new WeakMap();

/** @param {Document} doc @param {import('../models/navigation').NavigationOptions} [options] */
export function createProtectedNavigationController(doc, {
  state = authState, controller = getAuthController(), now = Date.now,
  checkout = {
    prepare(customerId) {
      const next = commerce.initializeCheckoutDraft(customerId);
      return !['invalid-data', 'storage-error', 'storage-unavailable'].includes(next.checkoutDraft.readStatus)
        && !['storage-error', 'storage-unavailable'].includes(next.checkoutDraft.writeStatus);
    },
    suspend: () => { commerce.suspendCheckoutDraft(); },
    clear() {
      const next = commerce.clearCustomerCheckoutData();
      commerce.resetPayment();
      return next.checkoutDraft.writeStatus === 'success';
    },
  },
  navigate = (destination, replace) => {
    if (replace) doc.defaultView?.location.replace(destination);
    else doc.defaultView?.location.assign(destination);
  },
} = {}) {
  const policy = resolveAccessPolicy(doc.location.href, readProductSource(doc));
  /** @type {Set<(decision: import('../models/navigation').AccessDecision) => void>} */
  const listeners = new Set();
  /** @type {Promise<import('../models/navigation').AccessDecision> | null} */
  let verification = null;
  let verifying = false;
  let verified = false;
  let verificationFailed = false;
  let disposed = false;
  let privacyFailed = false;
  let owner = '';
  let epoch = 0;
  let verificationGeneration = 0;
  let expiredSession = '';
  let attemptedExpiry = '';
  let initialized = false;
  const lifecycle = new AbortController();
  /** @type {import('../models/auth').AuthSnapshot | undefined} */
  let previous;
  let lastDecision = '';

  function authenticated() {
    const value = state.getSnapshot();
    return value.status === 'authenticated' && !!value.customer && !!value.session
      && Math.min(value.session.idleExpiresAt, value.session.absoluteExpiresAt) > now();
  }
  /** @param {'page'|'checkout'|'payment'|'customer-details'} [action] */
  function canAccess(action = 'page') {
    if (action === 'page' && policy.kind === 'public') return true;
    if (disposed || policy.kind === 'invalid' || verifying || !verified
      || privacyFailed || verificationFailed || !authenticated()) return false;
    return (action !== 'customer-details' && !['checkout', 'payment', 'order-confirmation'].includes(policy.step ?? ''))
      || owner === state.getSnapshot().customer?.customerId;
  }
  /** @returns {import('../models/navigation').AccessDecision} */
  function getSnapshot() {
    if (policy.kind === 'invalid') return { kind: 'invalid', reason: 'configuration', epoch };
    if (policy.kind === 'public') return { kind: 'public', reason: 'authentication', epoch };
    if (privacyFailed) return { kind: 'unavailable', reason: 'privacy', epoch };
    if (canAccess()) return { kind: 'allowed', reason: 'authentication', epoch };
    const value = state.getSnapshot();
    if (value.status === 'anonymous' && !verifying) return { kind: 'signin-required', reason: 'authentication', epoch };
    if (verificationFailed || value.status === 'unavailable' || (value.status === 'authenticated' && !authenticated())) {
      return { kind: 'unavailable', reason: 'authentication', epoch };
    }
    return { kind: 'checking', reason: 'authentication', epoch };
  }
  function notify() {
    const decision = getSnapshot();
    const key = JSON.stringify([decision, verifying, verified, privacyFailed]);
    if (key === lastDecision) return;
    lastDecision = key;
    [...listeners].forEach((listener) => {
      try { listener(decision); } catch { console.error('Protected navigation notification failed.'); }
    });
  }
  function prepare() {
    if (!authenticated() || !policy.source
      || !['checkout', 'payment', 'order-confirmation'].includes(policy.step ?? '')) return;
    const customerId = state.getSnapshot().customer?.customerId;
    if (!customerId) return;
    if (owner && owner !== customerId) privacyFailed = !checkout.clear();
    if (policy.step === 'order-confirmation') { owner = customerId; return; }
    if (!privacyFailed) {
      if (checkout.prepare(customerId)) owner = customerId;
      else { privacyFailed = true; checkout.suspend(); }
    }
  }
  /** @returns {Promise<import('../models/navigation').AccessDecision>} */
  function verify(initial = false) {
    if (verification) return verification;
    if (disposed) return Promise.reject(new Error('Protected navigation is disconnected.'));
    connectAuthLifecycle(controller, doc);
    epoch += 1;
    verifying = true;
    verified = false;
    verificationFailed = false;
    checkout.suspend();
    notify();
    verificationGeneration += 1;
    const current = verificationGeneration;
    const request = Promise.resolve().then(async () => {
      if (privacyFailed) privacyFailed = !checkout.clear();
      if (initial) await controller.initialize();
      else await controller.restoreSession();
      if (!disposed && current === verificationGeneration) { prepare(); verified = true; }
    }).catch(() => {
      if (!disposed && current === verificationGeneration) verificationFailed = true;
      console.error('Protected session verification unavailable.');
    }).then(() => {
      if (verification === request) {
        verification = null;
        verifying = false;
        notify();
      }
      return getSnapshot();
    });
    verification = request;
    return request;
  }
  const offState = state.subscribe((value) => {
    if (previous?.status === value.status && previous.customer === value.customer
      && previous.session === value.session) return;
    if (previous?.session && previous.customer) {
      expiredSession = `${previous.customer.customerId}:${previous.session.idleExpiresAt}:${previous.session.absoluteExpiresAt}`;
    }
    const lost = value.status !== 'authenticated';
    if (previous?.customer && value.customer
      && previous.customer.customerId !== value.customer.customerId) epoch += 1;
    if (lost) {
      if (previous?.status === 'authenticated') epoch += 1;
      checkout.suspend();
      verified = false;
    }
    try {
      if (value.status === 'anonymous'
        || (value.status === 'authenticated' && owner && owner !== value.customer?.customerId)) {
        privacyFailed = !checkout.clear();
        owner = '';
      }
      if (!verifying && !lost) {
        prepare();
        verified = initialized || policy.kind === 'public';
        verificationFailed = false;
      }
    } catch {
      privacyFailed = true;
      checkout.suspend();
      console.error('Checkout ownership verification failed.');
    }
    previous = value;
    notify();
    if (initialized && value.status === 'unknown' && value.reason === 'expired'
      && policy.kind === 'protected' && attemptedExpiry !== expiredSession) {
      attemptedExpiry = expiredSession;
      queueMicrotask(() => { if (!disposed && !verifying) verify(); });
    }
  });
  function returnFromBackground() {
    if (policy.kind === 'protected' || policy.step === 'order-confirmation') verify();
  }
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'visible') returnFromBackground();
  }, { signal: lifecycle.signal });
  doc.defaultView?.addEventListener('pagehide', () => {
    epoch += 1;
    verificationGeneration += 1;
    verifying = true;
    verified = false;
    checkout.suspend();
    notify();
  }, { signal: lifecycle.signal });
  doc.defaultView?.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      verifying = false;
      returnFromBackground();
    }
  }, { signal: lifecycle.signal });

  return Object.freeze({
    policy,
    getSnapshot,
    canAccess,
    verify,
    getEpoch: () => epoch,
    initialize() {
      if (initialized) return verification ?? Promise.resolve(getSnapshot());
      initialized = true;
      return policy.kind === 'protected' ? verify(true) : Promise.resolve(getSnapshot());
    },
    /** @param {(decision: import('../models/navigation').AccessDecision) => void} listener */
    subscribe(listener) {
      listeners.add(listener);
      listener(getSnapshot());
      return () => { listeners.delete(listener); };
    },
    login(replace = true) {
      const destination = validateAuthDestination(`${doc.location.pathname}${doc.location.search}`, doc.location.href);
      navigate(buildAuthModeUrl('login', destination ?? '/', doc.location.href), replace);
    },
    /** @param {string} destination */
    async navigate(destination) {
      const safe = validateAuthDestination(destination, doc.location.href);
      if (!safe) throw new TypeError('Invalid protected destination.');
      await verify();
      if (disposed) return false;
      if (verified && !verificationFailed && authenticated() && !privacyFailed) {
        navigate(safe, false);
        return true;
      }
      if (state.getSnapshot().status === 'anonymous') {
        navigate(buildAuthModeUrl('login', safe, doc.location.href), false);
        return true;
      }
      return false;
    },
    leaveCheckout() {
      if (policy.source) navigate(buildCartUrl(policy.source), true);
    },
    isConfirmedLogout() {
      const value = state.getSnapshot();
      return value.status === 'anonymous' && value.reason === 'logout';
    },
    dispose() {
      disposed = true;
      epoch += 1;
      verificationGeneration += 1;
      lifecycle.abort();
      offState();
      listeners.clear();
    },
  });
}

/** @param {Document} [doc] */
export default function getProtectedNavigation(doc = document) {
  let instance = instances.get(doc);
  if (!instance) {
    instance = createProtectedNavigationController(doc);
    instances.set(doc, instance);
  }
  return instance;
}
