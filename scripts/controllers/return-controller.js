import { authState, captureCustomerAccess } from '../state/auth-state.js';
import createReturnState from '../state/return-state.js';
import createReturnService, { ReturnServiceError } from '../services/return-service.js';
import createReturnRecoveryService from '../services/return-recovery-service.js';
import { validReturnAttachment, validReturnComment, validReturnDetails } from '../services/return-validation.js';
import { selectReturnNavigation, selectReturnStepValidity } from '../selectors/return-selectors.js';
import { returnSteps, returnLimits, validateReturnPage } from '../config/returns.js';
import { applicationEvents, APPLICATION_EVENTS } from '../events/application-events.js';
import { isAccountId } from '../forms/customer-details-validation.js';
import getProtectedNavigation from './protected-navigation.js';
import getAuthController, { connectAuthLifecycle } from './auth-controller.js';

/** @type {WeakMap<Document, import('../models/returns').ReturnController>} */
const controllers = new WeakMap();
/** @param {import('../models/returns').ReturnControllerOptions} settings
 * @returns {import('../models/returns').ReturnController} */
export function createReturnController({
  identity, service, navigation, state = createReturnState(), authentication,
  events = applicationEvents,
  recovery = (customerId, current) => createReturnRecoveryService({ customerId, current }),
  uuid = () => crypto.randomUUID(), now = Date.now, document: doc,
}) {
  let active = true; let disposed = false; let consumers = 0; let generation = 0;
  let draftVersion = 0;
  /** @type {number|null} */
  let rejectedEpoch = null;
  const versions = {
    eligibleOrders: 0, selectedOrder: 0, preview: 0, history: 0, details: 0,
  };
  /** @type {Partial<Record<import('../models/returns').ReturnDomain, AbortController>>} */
  const aborts = {};
  /** @type {Partial<Record<import('../models/returns').ReturnDomain, Promise<void>>>} */
  const reads = {};
  /** @type {Map<string, import('../models/returns').ReturnDetails>} */
  const observed = new Map();
  /** @type {Set<AbortController>} */
  const presentationAborts = new Set();
  /** @type {import('../models/returns').ReturnRecovery|undefined} */
  let journal;
  /** @type {AbortController|undefined} */
  let submitAbort;
  /** @type {Promise<import('../models/returns').ReturnDetails|null>|undefined} */
  let submission;
  /** @type {Promise<void>|undefined} */
  let recoveryRead;
  let eligiblePage = validateReturnPage(); let historyPage = validateReturnPage();
  let offIdentity = () => {}; let offNavigation = () => {}; let offCreated = () => {};
  let offStatus = () => {};
  /** @type {AbortController|undefined} */
  let lifecycle;
  /** @param {unknown} error @param {boolean} [uncertain] @returns
  * {import('../models/returns').ReturnFailure} */
  function failure(error, uncertain = false) {
    if (error instanceof ReturnServiceError) {
      return {
        code: error.code,
        httpStatus: error.httpStatus,
        uncertain: error.uncertain
          || uncertain,
        retryAfter: error.retryAfter,
      };
    }
    console.error('RETURN_UNEXPECTED_ERROR');
    return {
      code: 'RETURN_UNAVAILABLE', httpStatus: 0, uncertain, retryAfter: 0,
    };
  }
  function access() {
    return active && consumers > 0 && !disposed && navigation.canAccess() && identity
      .getIdentityEpoch() !== rejectedEpoch
      ? captureCustomerAccess(identity, now) : null;
  }
  /** @param {import('../models/returns').ReturnDomain} domain */
  function cancelRead(domain) {
    versions[domain] += 1; aborts[domain]?.abort(); delete reads[domain];
  }
  function retire() {
    generation += 1; draftVersion += 1;
    /** @type {import('../models/returns').ReturnDomain[]} */
    const domains = ['eligibleOrders', 'selectedOrder', 'preview', 'history', 'details'];
    domains.forEach(cancelRead);
    presentationAborts.forEach((abort) => abort.abort()); presentationAborts.clear();
    submitAbort?.abort(); submission = undefined; recoveryRead = undefined;
    journal = undefined; observed.clear();
    state.setOwner(null);
  }
  /** @param {unknown} error @param {number} epoch */
  function invalidSession(error, epoch) {
    if (!(error instanceof ReturnServiceError) || (error.httpStatus !== 401 && error.code !== 'CUSTOMER_SUPERSEDED')) return false;
    rejectedEpoch = epoch; retire();
    authentication?.restoreSession().catch(() => { console.error('RETURN_SESSION_RECONCILIATION_FAILED'); });
    return true;
  }
  function synchronize() {
    const principal = access();
    const { owner } = state.getSnapshot();
    if (!principal) { if (owner) retire(); return; }
    if (owner?.customerId === principal.customerId && owner.epoch === principal.epoch) return;
    retire();
    state.setOwner({ customerId: principal.customerId, epoch: principal.epoch });
    const version = generation;
    journal = recovery(principal.customerId, () => !!access() && generation === version
      && principal.isCurrent());
    try {
      const ticket = journal.read();
      let status = /** @type {'clear'|'pending'|'known'} */ ('clear');
      if (ticket) status = ticket.returnId ? 'known' : 'pending';
      state.setRecovery({ status, ticket, error: null });
      if (ticket) {
        state.setSubmission({
          status: 'uncertain', key: ticket.key, returnId: ticket.returnId, error: null,
        });
      }
    } catch (error) {
      state.setRecovery({ status: 'blocked', ticket: null, error: failure(error) });
    }
  }
  /** @param {AbortController} abort @param {()=>boolean} [extra] */
  function options(abort, extra = () => true) {
    const principal = access();
    if (!principal) throw new ReturnServiceError('RETURN_AUTHENTICATION_REQUIRED');
    const version = generation;
    return {
      customerId: principal.customerId,
      signal: abort.signal,
      canDispatch: () => !!access() && !abort.signal.aborted && generation === version
        && principal.isCurrent() && extra(),
    };
  }
  /** @param {'RETURN_CREATED'|'RETURN_STATUS_CHANGED'} name @param
  * {import('../models/returns').ReturnDetails} details */
  function announce(name, details) {
    const { owner } = state.getSnapshot();
    const version = generation;
    const { revision } = state.getSnapshot();
    queueMicrotask(() => {
      if (!owner || generation !== version || !access() || state.getSnapshot()
        .owner?.customerId !== owner.customerId) return;
      try {
        events.publish(APPLICATION_EVENTS[name], {
          revision, returnId: details.returnId, orderId: details.orderId, status: details.status,
        });
      } catch { console.error('RETURN_EVENT_FAILED'); }
    });
  }
  /** @param {import('../models/returns').ReturnDetails} details @param {boolean} [created] */
  function observe(details, created = false) {
    if (!validReturnDetails(details)) throw new ReturnServiceError('RETURN_RESPONSE_INVALID', 200, created);
    const prior = observed.get(details.returnId);
    if (prior && (details.events.length < prior.events.length
      || !prior.events.every((event, index) => event.status === details.events[index]?.status
        && event.recordedAt === details.events[index]?.recordedAt))) {
      throw new ReturnServiceError('RETURN_RESPONSE_SUPERSEDED');
    }
    observed.delete(details.returnId);
    observed.set(details.returnId, details);
    if (observed.size > returnLimits.maximumPageSize) {
      const oldest = observed.keys().next().value;
      if (oldest) observed.delete(oldest);
    }
    if (created) announce('RETURN_CREATED', details);
    else if (prior && prior.status !== details.status) announce('RETURN_STATUS_CHANGED', details);
  }
  /** @template {import('../models/returns').ReturnDomain} Domain @param {Domain} domain
   * @param {(request: import('../models/returns').ReturnRequestOptions) =>
   * Promise<import('../models/returns').ReturnResources[Domain]>} execute
   * @param {boolean} [force] */
  async function read(domain, execute, force = false) {
    synchronize();
    if (!access()) return undefined;
    if (reads[domain] && !force) return reads[domain];
    cancelRead(domain);
    const version = versions[domain];
    const abort = new AbortController(); aborts[domain] = abort;
    const request = options(abort, () => versions[domain] === version);
    const epoch = identity.getIdentityEpoch();
    const promise = Promise.resolve().then(async () => {
      try {
        if (!request.canDispatch()) return;
        const value = await execute(request);
        if (!request.canDispatch()) return;
        state.setResource(domain, { data: value, status: 'ready', error: null });
      } catch (error) {
        if (!request.canDispatch() || invalidSession(error, epoch)) return;
        state.setResource(domain, { data: null, status: 'error', error: failure(error) });
      } finally { if (versions[domain] === version) delete reads[domain]; }
    });
    reads[domain] = promise;
    state.setResource(domain, { data: null, status: 'loading', error: null });
    return promise;
  }
  function editable() {
    synchronize();
    if (!access()) throw new ReturnServiceError('RETURN_AUTHENTICATION_REQUIRED');
    if (selectReturnNavigation(state.getSnapshot()).locked) throw new ReturnServiceError('RETURN_DRAFT_LOCKED');
  }
  /** @template Data @param {(request:import('../models/returns').ReturnRequestOptions) =>
   * Promise<Data>} execute @returns {Promise<Data|null>} */
  async function readPresentation(execute) {
    synchronize();
    if (!access()) return null;
    const abort = new AbortController();
    presentationAborts.add(abort);
    const request = options(abort);
    const epoch = identity.getIdentityEpoch();
    try {
      const result = await execute(request);
      return request.canDispatch() ? result : null;
    } catch (error) {
      if (!request.canDispatch() || invalidSession(error, epoch)) return null;
      throw error;
    } finally { presentationAborts.delete(abort); }
  }
  /** @param {Partial<import('../models/returns').ReturnDraft>} patch */
  function edit(patch) {
    editable();
    const snapshot = state.getSnapshot();
    if (Object.entries(patch).every(([key, value]) => JSON.stringify(value)
      === JSON.stringify(Object.getOwnPropertyDescriptor(snapshot.draft, key)?.value))) return;
    draftVersion += 1; cancelRead('preview');
    const step = patch.step ?? (returnSteps.indexOf(snapshot.draft.step) > 2
      ? 'return_details' : snapshot.draft.step);
    state.setDraft({
      ...snapshot.draft, ...patch, step, confirmed: false,
    });
  }
  async function refreshSelection() {
    const id = state.getSnapshot().draft.orderId;
    if (!id) return;
    const version = generation;
    cancelRead('preview');
    const { draft } = state.getSnapshot();
    state.setDraft({ ...draft, confirmed: false });
    if (generation !== version || state.getSnapshot().draft.orderId !== id) return;
    await read('selectedOrder', (request) => service.eligibleOrder(id, request), true);
  }
  /** @type {import('../models/returns').ReturnController} */
  const controller = {
    getSnapshot() { synchronize(); return state.getSnapshot(); },
    subscribe: (listener) => state.subscribe(listener),
    acquire() {
      if (disposed) throw new ReturnServiceError('RETURN_DISPOSED');
      consumers += 1;
      if (consumers === 1) {
        offIdentity = identity.subscribe(synchronize);
        offNavigation = navigation.subscribe?.(synchronize) ?? (() => {});
        const refresh = () => {
          if (!access()) return;
          cancelRead('eligibleOrders'); cancelRead('history');
          controller.loadEligibleOrders(); controller.loadHistory();
          if (state.getSnapshot().submission.status !== 'submitting') refreshSelection();
        };
        offCreated = events.subscribe(APPLICATION_EVENTS.RETURN_CREATED, refresh);
        offStatus = events.subscribe(APPLICATION_EVENTS.RETURN_STATUS_CHANGED, (event) => {
          refresh();
          const snapshot = state.getSnapshot();
          if (access() && snapshot.selectedReturnId === event.returnId
            && snapshot.details.data?.status !== event.status) {
            controller.selectReturn(event.returnId);
          }
        });
        if (doc?.defaultView) {
          lifecycle = new AbortController();
          doc.defaultView.addEventListener('pagehide', () => controller.suspend(), { signal: lifecycle.signal });
          doc.defaultView.addEventListener('pageshow', (event) => { if (event.persisted) controller.resume(); }, { signal: lifecycle.signal });
        }
        synchronize(); controller.loadEligibleOrders(); controller.loadHistory();
        if (state.getSnapshot().recovery.ticket) controller.recover();
      }
      let released = false;
      return () => {
        if (released) return;
        released = true; consumers -= 1;
        if (!consumers) {
          offIdentity(); offNavigation(); offCreated(); offStatus();
          lifecycle?.abort(); retire();
        }
      };
    },
    async loadEligibleOrders(page = eligiblePage) {
      const next = validateReturnPage(page); const changed = JSON.stringify(next) !== JSON
        .stringify(eligiblePage);
      eligiblePage = next;
      return read('eligibleOrders', (request) => service.eligibleOrders(next, request), changed);
    },
    async selectOrder(id) {
      editable();
      if (id !== null && !isAccountId(id)) throw new TypeError('Invalid return order.');
      const snapshot = state.getSnapshot();
      const version = generation;
      if (id === snapshot.draft.orderId && snapshot.selectedOrder.status === 'ready') return undefined;
      if (id === snapshot.draft.orderId && snapshot.selectedOrder.status === 'loading') return reads.selectedOrder;
      cancelRead('selectedOrder'); edit({
        orderId: id, items: [], attachments: [], step: 'select_order',
      });
      if (generation !== version || state.getSnapshot().draft.orderId !== id) return undefined;
      state.setResource('selectedOrder', { data: null, status: 'idle', error: null });
      if (generation !== version || state.getSnapshot().draft.orderId !== id) return undefined;
      if (id) return read('selectedOrder', (request) => service.eligibleOrder(id, request));
      return undefined;
    },
    refreshOrder: refreshSelection,
    setQuantity(lineId, quantity) {
      editable();
      const snapshot = state.getSnapshot();
      const product = snapshot.selectedOrder.data?.products.find((item) => item.lineId === lineId);
      if (!product || snapshot.selectedOrder.status !== 'ready' || !snapshot.selectedOrder.data?.eligible
        || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > product.remainingQuantity) throw new TypeError('Invalid return quantity.');
      const old = snapshot.draft.items.find((item) => item.lineId === lineId);
      const items = snapshot.draft.items.filter((item) => item.lineId !== lineId);
      if (quantity) {
        items.push({
          lineId, quantity, reason: old?.reason ?? '', comment: old?.comment ?? null,
        });
      }
      items.sort((a, b) => a.lineId.localeCompare(b.lineId)); edit({ items });
    },
    setDetails(lineId, reason, comment = null) {
      editable();
      const snapshot = state.getSnapshot();
      if (!snapshot.draft.items.some((item) => item.lineId === lineId) || !snapshot
        .selectedOrder.data?.reasons.includes(reason)
        || !validReturnComment(comment)) throw new TypeError('Invalid return details.');
      edit({
        items: snapshot.draft.items.map((item) => (item.lineId === lineId ? {
          ...item,
          reason,
          comment,
        } : item)),
      });
    },
    setAttachments(attachments) {
      if (!Array.isArray(attachments) || attachments.length > returnLimits.maximumAttachments
        || !attachments.every(validReturnAttachment)) {
        throw new TypeError('Only simulated attachment descriptors are accepted.');
      }
      edit({ attachments });
    },
    async preview() {
      editable();
      const snapshot = state.getSnapshot();
      if (!selectReturnStepValidity(snapshot).return_details) throw new ReturnServiceError('RETURN_SELECTION_INVALID');
      const version = draftVersion;
      const input = { orderId: snapshot.draft.orderId ?? '', items: snapshot.draft.items.map(({ lineId, quantity }) => ({ lineId, quantity })) };
      return read('preview', (request) => service.preview(input, { ...request, canDispatch: () => request.canDispatch() && draftVersion === version }));
    },
    async next() {
      editable();
      const snapshot = state.getSnapshot();
      const version = generation;
      const selection = draftVersion;
      if (snapshot.draft.step === 'return_details' && selectReturnStepValidity(snapshot).return_details) {
        await controller.preview();
      }
      const current = state.getSnapshot();
      if (generation !== version || draftVersion !== selection
        || current.draft.step !== snapshot.draft.step) return;
      if (!selectReturnNavigation(current).canNext || (current.draft.step === 'return_details'
        && current.preview.status !== 'ready')) throw new ReturnServiceError('RETURN_STEP_INVALID');
      const next = returnSteps[returnSteps.indexOf(current.draft.step) + 1];
      if (next !== 'select_products' && next !== 'return_details' && next !== 'refund_summary' && next !== 'review_submit') {
        throw new ReturnServiceError('RETURN_STEP_INVALID');
      }
      state.setDraft({ ...current.draft, step: next, confirmed: false }, false);
    },
    back() {
      editable();
      const snapshot = state.getSnapshot();
      if (!selectReturnNavigation(snapshot).canBack) throw new ReturnServiceError('RETURN_STEP_INVALID');
      const step = returnSteps[returnSteps.indexOf(snapshot.draft.step) - 1];
      if (step !== 'select_order' && step !== 'select_products' && step !== 'return_details' && step !== 'refund_summary') throw new ReturnServiceError('RETURN_STEP_INVALID');
      state.setDraft({ ...snapshot.draft, step, confirmed: false }, false);
    },
    confirm(value) {
      editable();
      if (typeof value !== 'boolean') throw new TypeError('Explicit return confirmation is required.');
      const snapshot = state.getSnapshot();
      if (snapshot.draft.step !== 'review_submit' || !selectReturnStepValidity(snapshot).refund_summary) throw new ReturnServiceError('RETURN_STEP_INVALID');
      state.setDraft({ ...snapshot.draft, confirmed: value }, false);
    },
    startNew() {
      synchronize();
      const snapshot = state.getSnapshot();
      const version = generation;
      if (!access() || snapshot.recovery.status !== 'clear'
        || snapshot.submission.status === 'submitting' || snapshot.submission.status === 'uncertain') {
        throw new ReturnServiceError('RETURN_SUBMISSION_BLOCKED');
      }
      draftVersion += 1; cancelRead('selectedOrder'); cancelRead('preview');
      state.setDraft({
        orderId: null, items: [], attachments: [], step: 'select_order', confirmed: false,
      });
      if (generation !== version) return;
      state.setResource('selectedOrder', { data: null, status: 'idle', error: null });
      if (generation !== version) return;
      state.setSubmission({
        status: 'idle', key: null, returnId: null, error: null,
      });
    },
    async submit() {
      synchronize();
      if (submission) return submission;
      if (recoveryRead) throw new ReturnServiceError('RETURN_SUBMISSION_BLOCKED');
      const snapshot = state.getSnapshot();
      if (!access() || !journal || !selectReturnNavigation(snapshot).canSubmit) throw new ReturnServiceError('RETURN_SUBMISSION_BLOCKED');
      const key = snapshot.submission.key ?? uuid();
      if (!isAccountId(key)) throw new TypeError('A UUID return submission key is required.');
      const input = { orderId: snapshot.draft.orderId ?? '', items: snapshot.draft.items, attachments: snapshot.draft.attachments };
      const version = generation; const epoch = identity.getIdentityEpoch();
      const abort = new AbortController(); submitAbort = abort;
      const request = options(abort); const original = journal;
      let dispatched = false; let prepared = false;
      const promise = Promise.resolve().then(async () => {
        try {
          return await original.exclusive(async () => {
            if (!request.canDispatch()) return null;
            const ticket = original.prepare(key); prepared = true;
            state.setRecovery({ status: 'pending', ticket, error: null });
            if (!request.canDispatch()) return null;
            try {
              const details = await service.submit(input, key, {
                ...request,
                onDispatch: () => {
                  if (!request.canDispatch()) return false;
                  dispatched = true; return true;
                },
              });
              if (!request.canDispatch()) return null;
              observe(details, true);
              state.setSubmittedReturn(details, key);
              if (!request.canDispatch()) return null;
              try {
                original.record(details.returnId); original.acknowledge(key);
                state.setRecovery({ status: 'clear', ticket: null, error: null });
              } catch (error) {
                if (!request.canDispatch()) return null;
                state.setRecovery({ status: 'blocked', ticket: { ...ticket, returnId: details.returnId }, error: failure(error) });
              }
              if (!request.canDispatch()) return null;
              controller.loadHistory(); controller.loadEligibleOrders();
              return details;
            } catch (error) {
              if (!request.canDispatch()) return null;
              const uncertain = error instanceof ReturnServiceError ? error.uncertain : dispatched;
              if (!uncertain) {
                original.acknowledge(key);
                state.setRecovery({ status: 'clear', ticket: null, error: null });
              }
              throw error;
            }
          });
        } catch (error) {
          if (generation !== version || !access() || invalidSession(error, epoch)) return null;
          const uncertain = (error instanceof ReturnServiceError ? error.uncertain : dispatched)
            || (prepared && state.getSnapshot().recovery.status !== 'clear');
          const safe = failure(error, uncertain);
          state.setSubmission({
            status: uncertain ? 'uncertain' : 'error', key, returnId: null, error: safe,
          });
          if (generation !== version || !access()) return null;
          if (uncertain) state.setRecovery({ status: 'blocked', ticket: state.getSnapshot().recovery.ticket, error: safe });
          return null;
        } finally { if (generation === version) submission = undefined; }
      });
      submission = promise;
      state.setSubmission({
        status: 'submitting', key, returnId: null, error: null,
      });
      return promise;
    },
    async loadHistory(page = historyPage) {
      const next = validateReturnPage(page); const changed = JSON.stringify(next) !== JSON
        .stringify(historyPage);
      historyPage = next;
      return read('history', (request) => service.history(next, request), changed);
    },
    async selectReturn(id) {
      synchronize();
      if (!access()) return;
      if (id !== null && !isAccountId(id)) throw new TypeError('Invalid return identity.');
      const version = generation;
      cancelRead('details'); state.setSelectedReturn(id);
      if (generation !== version || state.getSnapshot().selectedReturnId !== id) return;
      if (id) {
        await read('details', async (request) => {
          const details = await service.detail(id, request);
          if (request.canDispatch()) observe(details);
          return details;
        });
      }
    },
    readOrder(id) {
      if (!isAccountId(id)) throw new TypeError('Invalid historical order.');
      return readPresentation((request) => service.eligibleOrder(id, request));
    },
    readReturn(id) {
      if (!isAccountId(id)) throw new TypeError('Invalid historical return.');
      return readPresentation(async (request) => {
        const result = await service.detail(id, request);
        if (request.canDispatch()) observe(result);
        return result;
      });
    },
    recover() {
      synchronize();
      if (recoveryRead) return recoveryRead;
      const original = journal;
      if (!access() || !original || submission) return Promise.resolve();
      const version = generation;
      /** @type {Promise<void>} */
      const promise = Promise.resolve().then(async () => {
        try {
          await original.exclusive(async () => {
            const ticket = original.read();
            if (!ticket) {
              if (state.getSnapshot().recovery.status !== 'clear') {
                throw new ReturnServiceError('RETURN_RECOVERY_EVIDENCE_REQUIRED');
              }
              return;
            }
            const abort = new AbortController(); submitAbort = abort;
            const request = options(abort);
            const details = await service.submission(ticket.key, request);
            if (!request.canDispatch()) return;
            const latest = original.read();
            if (!latest || latest.key !== ticket.key || latest.returnId !== ticket.returnId
              || (ticket.returnId !== null && ticket.returnId !== details.returnId)) {
              throw new ReturnServiceError('RETURN_RECOVERY_SUPERSEDED');
            }
            observe(details, !observed.has(details.returnId));
            state.setSubmittedReturn(details, ticket.key);
            if (!request.canDispatch()) return;
            original.acknowledge(ticket.key);
            state.setRecovery({ status: 'clear', ticket: null, error: null });
            if (!request.canDispatch()) return;
            controller.loadHistory(); controller.loadEligibleOrders();
          });
        } catch (error) {
          if (generation !== version || !access()
            || invalidSession(error, identity.getIdentityEpoch())) return;
          state.setRecovery({
            status: 'blocked', ticket: state.getSnapshot().recovery.ticket, error: failure(error),
          });
        }
      }).finally(() => { if (recoveryRead === promise) recoveryRead = undefined; });
      recoveryRead = promise;
      return promise;
    },
    suspend() { active = false; retire(); },
    resume() {
      active = true; synchronize(); controller.loadEligibleOrders(); controller.loadHistory();
      if (state.getSnapshot().recovery.ticket) controller.recover();
    },
    dispose() {
      if (disposed) return;
      disposed = true; offIdentity(); offNavigation(); offCreated(); offStatus();
      lifecycle?.abort(); retire(); service.dispose();
    },
  };
  return Object.freeze(controller);
}
/** @param {Document} [doc] */
export default function getReturnController(doc = document) {
  let controller = controllers.get(doc);
  if (!controller) {
    const authentication = getAuthController();
    connectAuthLifecycle(authentication, doc);
    controller = createReturnController({
      identity: authState,
      service: createReturnService({ origin: () => doc.location.origin }),
      navigation: getProtectedNavigation(doc),
      authentication,
      document: doc,
    });
    controllers.set(doc, controller);
  }
  return controller;
}
