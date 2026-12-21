import { freezeAccountData } from '../services/account-service.js';
import { isAccountId, isAccountTimestamp, exactCustomerObject as exact } from '../forms/customer-details-validation.js';
import { returnSteps, returnLimits } from '../config/returns.js';
import {
  validReturnAttachment, validReturnComment, validReturnEligibility,
  validEligibleReturnList, validReturnPreview, validReturnHistory, validReturnDetails,
} from '../services/return-validation.js';

const emptyResource = () => ({ data: null, status: /** @type {const} */ ('idle'), error: null });
/** @param {import('../models/returns').ReturnSnapshot['owner']} owner @param {number} revision
 * @returns {import('../models/returns').ReturnSnapshot} */
const empty = (owner, revision) => freezeAccountData({
  owner,
  revision,
  eligibleOrders: emptyResource(),
  selectedOrder: emptyResource(),
  preview: emptyResource(),
  history: emptyResource(),
  details: emptyResource(),
  selectedReturnId: null,
  draft: {
    orderId: null, items: [], attachments: [], step: 'select_order', confirmed: false,
  },
  submission: {
    status: 'idle', key: null, returnId: null, error: null,
  },
  recovery: { status: 'clear', ticket: null, error: null },
});
const validators = {
  eligibleOrders: validEligibleReturnList,
  selectedOrder: validReturnEligibility,
  preview: validReturnPreview,
  history: validReturnHistory,
  details: validReturnDetails,
};
/** @returns {import('../models/returns').ReturnState} */
export default function createReturnState() {
  let snapshot = empty(null, 0);
  /** @type {Set<(value: import('../models/returns').ReturnSnapshot) => void>} */
  const subscribers = new Set();
  let notifying = false;
  /** @param {import('../models/returns').ReturnSnapshot} current */
  function notifySubscribers(current) {
    [...subscribers].forEach((listener) => {
      if (snapshot !== current || !subscribers.has(listener)) return;
      try { listener(current); } catch { console.error('RETURN_SUBSCRIBER_FAILED'); }
    });
  }
  /** @param {import('../models/returns').ReturnSnapshot} next */
  function commit(next) {
    if (JSON.stringify(snapshot) === JSON.stringify(next)) return;
    snapshot = freezeAccountData(structuredClone({ ...next, revision: snapshot.revision + 1 }));
    if (notifying) return;
    notifying = true;
    try {
      let current = snapshot;
      do {
        current = snapshot;
        notifySubscribers(current);
      } while (current !== snapshot);
    } finally { notifying = false; }
  }
  /** @type {import('../models/returns').ReturnState} */
  const state = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('A return subscriber is required.');
      const notify = (/** @type {import('../models/returns').ReturnSnapshot} */ value) => {
        try { Promise.resolve(listener(value)).catch(() => { console.error('RETURN_SUBSCRIBER_FAILED'); }); } catch { console.error('RETURN_SUBSCRIBER_FAILED'); }
      };
      subscribers.add(notify); notify(snapshot);
      return () => { subscribers.delete(notify); };
    },
    setOwner(owner) {
      if (owner && (!exact(owner, ['customerId', 'epoch']) || !isAccountId(owner.customerId) || !isAccountTimestamp(owner.epoch))) {
        throw new TypeError('Invalid return ownership.');
      }
      if (JSON.stringify(owner) !== JSON.stringify(snapshot.owner)) {
        commit(empty(
          owner,
          snapshot.revision,
        ));
      }
    },
    setResource(domain, resource) {
      if (!snapshot.owner || !exact(resource, ['data', 'status', 'error'])
        || !['idle', 'loading', 'ready', 'error'].includes(resource.status)
        || (resource.data !== null && !validators[domain](resource.data))
        || (resource.status === 'ready' && resource.data === null)) throw new TypeError('Invalid return resource.');
      commit({ ...snapshot, [domain]: resource });
    },
    setDraft(draft, invalidatePreview = true) {
      if (!snapshot.owner || !exact(draft, ['orderId', 'items', 'attachments', 'step', 'confirmed'])
        || !(draft.orderId === null || isAccountId(draft.orderId)) || !returnSteps.includes(
        draft.step,
      )
        || typeof draft.confirmed !== 'boolean' || !Array.isArray(draft.items) || draft.items.length > returnLimits.maximumItems
        || !Array.isArray(draft.attachments) || draft.attachments.length > returnLimits
        .maximumAttachments
        || !draft.attachments.every(validReturnAttachment)
        || !draft.items.every((item) => exact(item, ['lineId', 'quantity', 'reason', 'comment']) && typeof item.lineId === 'string'
          && item.lineId.startsWith(`${draft.orderId}:`) && isAccountTimestamp(item.quantity) && item.quantity > 0
          && typeof item.reason === 'string' && validReturnComment(item.comment))
        || new Set(draft.items.map((item) => item.lineId)).size !== draft.items.length) throw new TypeError('Invalid return draft.');
      const selectionFields = /** @type {const} */ (['orderId', 'items', 'attachments']);
      const selectionChanged = selectionFields.some((key) => (
        JSON.stringify(draft[key]) !== JSON.stringify(snapshot.draft[key])
      ));
      commit({
        ...snapshot,
        draft,
        ...(invalidatePreview ? { preview: emptyResource() } : {}),
        ...(invalidatePreview && selectionChanged ? {
          submission: {
            status: 'idle', key: null, returnId: null, error: null,
          },
        } : {}),
      });
    },
    setSelectedReturn(id) {
      if (!snapshot.owner || (id !== null && !isAccountId(id))) throw new TypeError('Invalid return selection.');
      commit({ ...snapshot, selectedReturnId: id, details: emptyResource() });
    },
    setReturnDetails(details) {
      if (!snapshot.owner || !validReturnDetails(details)) throw new TypeError('Invalid return details.');
      commit({
        ...snapshot,
        selectedReturnId: details.returnId,
        details: { data: details, status: 'ready', error: null },
      });
    },
    setSubmittedReturn(details, key) {
      if (!snapshot.owner || !validReturnDetails(details) || !isAccountId(key)) {
        throw new TypeError('Invalid submitted return.');
      }
      commit({
        ...snapshot,
        selectedReturnId: details.returnId,
        details: { data: details, status: 'ready', error: null },
        submission: {
          status: 'completed', key, returnId: details.returnId, error: null,
        },
      });
    },
    setSubmission(value) {
      if (!snapshot.owner || !exact(value, ['status', 'key', 'returnId', 'error'])
        || !['idle', 'submitting', 'uncertain', 'completed', 'error'].includes(value.status)
        || !(value.key === null || isAccountId(value.key)) || !(value.returnId === null
          || isAccountId(value.returnId))) {
        throw new TypeError('Invalid return submission.');
      }
      commit({ ...snapshot, submission: value });
    },
    setRecovery(value) {
      if (!snapshot.owner || !exact(value, ['status', 'ticket', 'error'])
        || !['clear', 'pending', 'known', 'blocked'].includes(value.status)
        || (value.ticket !== null && (!exact(value.ticket, ['version', 'key', 'returnId']) || value.ticket.version !== 1
          || !isAccountId(value.ticket.key) || !(value.ticket.returnId === null
            || isAccountId(value.ticket.returnId))))) {
        throw new TypeError('Invalid return recovery.');
      }
      commit({ ...snapshot, recovery: value });
    },
  };
  return Object.freeze(state);
}
