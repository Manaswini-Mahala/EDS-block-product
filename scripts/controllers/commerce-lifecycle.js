/* eslint-env es2021 */
import * as appState from '../state/app-state.js';
import { authState, captureCustomerAccess } from '../state/auth-state.js';
import getAuthController, { connectAuthLifecycle } from './auth-controller.js';
import createCommerceController, { getCommerceController } from './commerce-controller.js';
import { commerceLifecycleEnabled } from '../config/commerce.js';
import { CommerceServiceError } from '../services/commerce-service.js';

/** @param {{enabled?: boolean, state?: typeof appState,
 * identity?: import('../models/auth').AuthState,
 * controller?: import('../models/commerce').CommerceController,
 * authentication?: ReturnType<typeof getAuthController>, doc?: Document,
 * now?: () => number, operationId?: () => string}} [settings] */
export default function createCommerceLifecycle({
  enabled = commerceLifecycleEnabled, state = appState, identity = authState,
  controller: suppliedController, authentication, doc = globalThis.document,
  now = Date.now, operationId = () => globalThis.crypto.randomUUID(),
} = {}) {
  let started = false;
  let disposed = false;
  let generation = 0;
  let key = '';
  let work = Promise.resolve();
  /** @type {import('../models/commerce').CommerceController | undefined} */
  let controller;
  let offIdentity = () => {};
  let offState = () => {};
  let offWriter = () => {};
  let offAuthentication = () => {};
  let offPage = () => {};
  let retired = false;

  /** @param {string} reason */
  function block(reason) {
    if (!controller) return;
    generation += 1;
    key = '';
    if (!retired) { controller.retire(); retired = true; }
    const { commerce } = state.getState();
    if (commerce.mode !== 'blocked' || commerce.blockReason !== reason) state.blockCommerce(reason);
  }
  function reconcile() {
    if (!enabled || !started || disposed || !controller) return work;
    const snapshot = identity.getSnapshot();
    const access = captureCustomerAccess(identity, now);
    if (!access && snapshot.status !== 'anonymous') {
      block(snapshot.status === 'unavailable' ? 'authentication-unavailable' : 'authentication-unresolved');
      return work;
    }
    const selection = state.getProductSourceSelection();
    if (!selection || (!selection.explicit && state.getState().status === 'idle')) {
      block('source-unresolved');
      return work;
    }
    const { source } = selection;
    const nextKey = `${access?.customerId ?? 'anonymous'}:${identity.getIdentityEpoch()}:${source}`;
    if (key === nextKey) return work;
    if (!retired) controller.retire();
    retired = false;
    key = nextKey;
    generation += 1;
    const version = generation;
    const commerce = controller;
    const live = () => !disposed && version === generation && key === nextKey
      && (access ? access.isCurrent() : identity.getSnapshot().status === 'anonymous');
    work = Promise.resolve().then(async () => {
      if (!live()) return;
      if (!access) {
        await commerce.acquireGuestWriter(source);
        if (live()) commerce.activateGuest(source);
        return;
      }
      await commerce.activateAccount(source);
      if (!live()) return;
      const recovered = await commerce.recoverPendingOperation();
      if (!live() || recovered) return;
      if (commerce.hasGuestCart()) await commerce.mergeGuestCart(operationId());
    }).catch((error) => {
      if (!live()) return;
      const code = error instanceof CommerceServiceError ? error.code : 'COMMERCE_LIFECYCLE_UNAVAILABLE';
      console.error(code);
      const { owner } = state.getState().commerce;
      if (owner && access?.isCurrent()) {
        state.setCommerceFailure(owner, {
          code, httpStatus: 0, uncertain: false, retryAfter: 0,
        });
      } else {
        commerce.retire();
        retired = true;
        const active = state.getState().commerce;
        if (active.mode !== 'blocked' || active.blockReason !== code) state.blockCommerce(code);
      }
    });
    return work;
  }
  return Object.freeze({
    start() {
      if (!enabled || disposed) return Promise.resolve();
      if (started) return work;
      started = true;
      const shared = state === appState && identity === authState
        && now === Date.now && doc?.defaultView;
      controller = suppliedController ?? (shared ? getCommerceController(doc)
        : createCommerceController({ state, identity, now }));
      offWriter = controller.connectGuestWriter();
      if (doc?.defaultView) {
        offAuthentication = connectAuthLifecycle(authentication ?? getAuthController(), doc);
        const hide = () => block('authentication-unresolved');
        const show = (/** @type {PageTransitionEvent} */ event) => {
          if (event.persisted) reconcile();
        };
        doc.defaultView.addEventListener('pagehide', hide);
        doc.defaultView.addEventListener('pageshow', show);
        offPage = () => {
          doc.defaultView?.removeEventListener('pagehide', hide);
          doc.defaultView?.removeEventListener('pageshow', show);
        };
      }
      offIdentity = identity.subscribe(reconcile);
      offState = state.subscribe(reconcile);
      return reconcile();
    },
    reconcile() {
      if (enabled && started && !disposed && state.getState().commerce.mode === 'blocked') {
        key = '';
      }
      return reconcile();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation += 1;
      offIdentity();
      offState();
      controller?.dispose();
      offWriter();
      if (started) state.blockCommerce('lifecycle-disposed');
      offPage();
      offAuthentication();
    },
  });
}
