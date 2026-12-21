import { authState, captureCustomerAccess } from '../state/auth-state.js';
import getProtectedNavigation from './protected-navigation.js';
import { getCommerceController } from './commerce-controller.js';
import * as appState from '../state/app-state.js';
import { getDiscoveryPricing } from '../services/product-pricing-service.js';
import createOrderService, { OrderServiceError } from '../services/order-service.js';
import { validateOrderQuery, orderPolicy } from '../config/orders.js';
import { selectBuyAgain } from '../selectors/order-history-selectors.js';
import { isAccountId } from '../forms/customer-details-validation.js';
import { selectCommerceReadiness } from '../selectors/commerce-selectors.js';
import getAuthController from './auth-controller.js';
import { applicationEvents, APPLICATION_EVENTS } from '../events/application-events.js';

/** @typedef {import('../models/order-history').OrderView} View */
/** @type {WeakMap<Document, import('../models/order-history').OrderController>} */
const controllers = new WeakMap();
/** @param {import('../models/order-history').OrderControllerOptions} options
 * @returns {import('../models/order-history').OrderController} */
export function createOrderController({
  identity, service, navigation, commerce, state, pricing, authentication,
  events = applicationEvents,
}) {
  /** @type {View} */
  let snapshot = Object.freeze({
    owner: null,
    query: validateOrderQuery(),
    list: null,
    status: 'idle',
    error: null,
    selectedId: null,
    detail: null,
    detailStatus: 'idle',
    detailError: null,
    buying: false,
  });
  /** @type {Set<(value: View) => void>} */
  const listeners = new Set();
  let consumers = 0;
  let active = true;
  let disposed = false;
  let generation = 0;
  let listVersion = 0;
  let detailVersion = 0;
  /** @type {AbortController | undefined} */
  let listAbort;
  /** @type {AbortController | undefined} */
  let detailAbort;
  /** @type {Promise<void> | undefined} */
  let listRead;
  /** @type {Promise<void> | undefined} */
  let detailRead;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let searchTimer;
  let offIdentity = () => {};
  let offNavigation = () => {};
  let offCommerce = () => {};
  let offPricing = () => {};
  let offReturnsCreated = () => {};
  let offReturnsStatus = () => {};
  /** @type {number | null} */
  let rejectedEpoch = null;
  /** @param {Partial<View>} patch */
  function publish(patch) {
    snapshot = Object.freeze({ ...snapshot, ...patch });
    [...listeners].forEach((listener) => {
      if (!listeners.has(listener)) return;
      try { listener(snapshot); } catch { console.error('ORDER_SUBSCRIBER_FAILED'); }
    });
  }
  function retire() {
    generation += 1; listVersion += 1; detailVersion += 1;
    clearTimeout(searchTimer); listAbort?.abort(); detailAbort?.abort();
    listRead = undefined; detailRead = undefined;
    publish({
      owner: null,
      query: validateOrderQuery(),
      list: null,
      status: 'idle',
      error: null,
      selectedId: null,
      detail: null,
      detailStatus: 'idle',
      detailError: null,
      buying: false,
    });
  }
  function access() {
    return active && consumers > 0 && !disposed && navigation.canAccess()
      && identity.getIdentityEpoch() !== rejectedEpoch
      ? captureCustomerAccess(identity) : null;
  }
  function reconcile() {
    const current = access();
    const { owner } = snapshot;
    if (!current) { if (owner) retire(); return; }
    if (owner?.customerId !== current.customerId || owner.epoch !== current.epoch) {
      retire();
      publish({ owner: { customerId: current.customerId, epoch: current.epoch } });
      load();
    }
  }
  /** @param {unknown} error */
  function failure(error) {
    if (error instanceof OrderServiceError) return error.code;
    console.error('ORDER_UNEXPECTED_ERROR');
    return 'ORDER_UNAVAILABLE';
  }
  /** @param {unknown} error @param {number} epoch */
  function invalidSession(error, epoch) {
    if (!(error instanceof OrderServiceError)
      || (error.httpStatus !== 401 && error.code !== 'CUSTOMER_SUPERSEDED')) return false;
    rejectedEpoch = epoch;
    retire();
    authentication?.restoreSession().catch(() => { console.error('ORDER_SESSION_RECONCILIATION_FAILED'); });
    return true;
  }
  /** @param {NonNullable<ReturnType<typeof access>>} principal @param {number} version
   * @param {AbortController} abort */
  function options(principal, version, abort) {
    return {
      customerId: principal.customerId,
      includeReturns: true,
      signal: abort.signal,
      canDispatch: () => active && !disposed && consumers > 0 && generation === version
        && principal.isCurrent() && navigation.canAccess(),
    };
  }
  async function load() {
    const principal = access();
    if (!principal || listRead || (listAbort && !listAbort.signal.aborted
      && snapshot.status === 'loading')) return listRead;
    clearTimeout(searchTimer);
    listVersion += 1;
    const version = listVersion;
    const abort = new AbortController(); listAbort = abort;
    const request = options(principal, generation, abort);
    publish({ status: 'loading', error: null, list: null });
    const { query } = snapshot;
    const promise = (async () => {
      try {
        const list = await service.list(query, request);
        if (request.canDispatch() && !abort.signal.aborted && listVersion === version) {
          publish({ list, status: 'ready' });
        }
      } catch (error) {
        if (request.canDispatch() && !abort.signal.aborted && listVersion === version) {
          if (invalidSession(error, principal.epoch)) return;
          publish({ status: 'error', error: failure(error), list: null });
        }
      } finally { if (listVersion === version) listRead = undefined; }
    })();
    listRead = promise;
    return promise;
  }
  /** @param {string | null} id */
  async function select(id) {
    if (id !== null && !isAccountId(id)) throw new TypeError('Invalid order selection.');
    if (!access()) return undefined;
    if (id === snapshot.selectedId && (snapshot.detailStatus === 'ready'
      || snapshot.detailStatus === 'loading' || detailRead)) return detailRead;
    detailVersion += 1; detailAbort?.abort(); detailRead = undefined;
    publish({
      selectedId: id, detail: null, detailStatus: id ? 'loading' : 'idle', detailError: null,
    });
    if (!id) return undefined;
    const principal = access();
    if (!principal) return undefined;
    const version = detailVersion;
    const abort = new AbortController(); detailAbort = abort;
    const request = options(principal, generation, abort);
    const promise = (async () => {
      try {
        const detail = await service.detail(id, request);
        if (request.canDispatch() && !abort.signal.aborted && detailVersion === version) {
          publish({ detail, detailStatus: 'ready' });
        }
      } catch (error) {
        if (request.canDispatch() && !abort.signal.aborted && detailVersion === version) {
          if (invalidSession(error, principal.epoch)) return;
          publish({ detailStatus: 'error', detailError: failure(error), detail: null });
        }
      } finally { if (detailVersion === version) detailRead = undefined; }
    })();
    detailRead = promise;
    return promise;
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener); listener(snapshot);
      return () => { listeners.delete(listener); };
    },
    acquire() {
      consumers += 1;
      if (consumers === 1) {
        const refreshReturns = () => {
          if (!access()) return;
          listVersion += 1; listAbort?.abort(); listRead = undefined;
          load();
          const id = snapshot.selectedId;
          if (id) {
            detailVersion += 1; detailAbort?.abort(); detailRead = undefined;
            publish({ detailStatus: 'idle' });
            select(id);
          }
        };
        offReturnsCreated = events.subscribe(APPLICATION_EVENTS.RETURN_CREATED, refreshReturns);
        offReturnsStatus = events.subscribe(
          APPLICATION_EVENTS.RETURN_STATUS_CHANGED,
          refreshReturns,
        );
        offIdentity = identity.subscribe(reconcile);
        offNavigation = navigation.subscribe?.(reconcile) ?? (() => {});
        offCommerce = state.subscribe?.(() => { publish({}); }) ?? (() => {});
        offPricing = pricing.subscribe?.(() => { publish({}); }) ?? (() => {});
        state.initialize?.().then(() => { if (!disposed && consumers) pricing.refresh?.(); })
          .catch(() => { console.error('ORDER_CATALOGUE_INITIALIZATION_FAILED'); });
        reconcile();
      }
      let released = false;
      return () => {
        if (released) return;
        released = true; consumers -= 1;
        if (!consumers) {
          offIdentity(); offNavigation(); offCommerce(); offPricing();
          offReturnsCreated(); offReturnsStatus(); retire();
        }
      };
    },
    setQuery(patch) {
      const query = validateOrderQuery({
        ...snapshot.query,
        ...patch,
        ...(!Object.hasOwn(patch, 'page') ? { page: 1 } : {}),
      });
      if (JSON.stringify(query) === JSON.stringify(snapshot.query)) return;
      listVersion += 1; listAbort?.abort(); listRead = undefined;
      clearTimeout(searchTimer);
      select(null);
      publish({
        query, list: null, status: 'loading', error: null,
      });
      if (Object.hasOwn(patch, 'search')) {
        searchTimer = setTimeout(() => { load(); }, orderPolicy.searchDelayMs);
      } else load();
    },
    load,
    select,
    retryDetail: () => select(snapshot.selectedId),
    canBuyAgain() {
      const principal = access();
      const order = snapshot.detail?.order;
      const current = state.getState();
      return !!principal && !!order && !snapshot.buying && current.commerce.mode === 'account'
        && current.commerce.owner?.customerId === principal.customerId
        && current.commerce.owner.authEpoch === principal.epoch
        && current.commerce.source === order.source
        && current.status === 'ready' && current.catalogueRefresh.status === 'ready'
        && pricing.getSnapshot().status === 'ready' && selectCommerceReadiness(current).canMutate;
    },
    async buyAgain() {
      const principal = access();
      const { detail } = snapshot;
      if (!principal || !detail || snapshot.buying) return null;
      const version = generation;
      const { source } = detail.order;
      const current = () => active && consumers > 0 && !disposed && generation === version
        && principal.isCurrent() && snapshot.detail === detail && navigation.canAccess()
        && state.getState().commerce.source === source;
      publish({ buying: true });
      let added = 0; let stopped = false; let refreshFailed = false;
      const unavailable = [];
      try {
        for (const line of detail.order.lines) {
          if (!current()) {
            return {
              added, unavailable, stopped: true, refreshFailed, retired: true,
            };
          }
          const latestState = state.getState();
          const latestPricing = pricing.getSnapshot();
          const row = selectBuyAgain(detail.order, latestState, latestPricing, principal)
            .find((candidate) => candidate.line === line);
          if (row?.eligible) {
            const result = await commerce.addToCart(line.productId, line.quantity, line.variantId);
            if (!current()) {
              return {
                added, unavailable, stopped: true, refreshFailed, retired: true,
              };
            }
            if (result.outcome !== 'committed') { stopped = true; break; }
            added += line.quantity;
            if (result.refresh === 'failed') { refreshFailed = true; stopped = true; break; }
          } else unavailable.push(line.name);
        }
        return {
          added, unavailable: Object.freeze(unavailable), stopped, refreshFailed, retired: false,
        };
      } catch {
        console.error('ORDER_BUY_AGAIN_FAILED');
        return {
          added, unavailable, stopped: true, refreshFailed, retired: !current(),
        };
      } finally { if (generation === version) publish({ buying: false }); }
    },
    suspend() { active = false; retire(); },
    resume() { active = true; reconcile(); },
    dispose() {
      if (disposed) return;
      disposed = true; offIdentity(); offNavigation(); offCommerce(); offPricing();
      offReturnsCreated(); offReturnsStatus();
      retire(); listeners.clear(); service.dispose();
    },
  };
}
/** @param {Document} [doc] */
export default function getOrderController(doc = document) {
  let controller = controllers.get(doc);
  if (!controller) {
    controller = createOrderController({
      identity: authState,
      service: createOrderService({ origin: () => doc.location.origin }),
      navigation: getProtectedNavigation(doc),
      commerce: getCommerceController(doc),
      state: appState,
      pricing: getDiscoveryPricing(doc),
      authentication: getAuthController(),
    });
    controllers.set(doc, controller);
  }
  return controller;
}
