import { getState, getProductSourceSelection, subscribe } from '../state/app-state.js';
import { applicationEvents, APPLICATION_EVENTS } from '../events/application-events.js';
import { DISCOVERY_FILTER_KEYS } from '../constants/product-constants.js';

/** @typedef {import('../models/product-discovery').ProductDiscoveryState} Snapshot */

function reportFailure() {
  try { console.error('Discovery view subscriber failed.'); } catch {
    // Diagnostics cannot take ownership away from another subscriber.
  }
}

/**
 * Each view owns a named subscription plus non-filter snapshot dependencies.
 * @param {(snapshot: Snapshot) => void | Promise<void>} listener
 * @param {readonly (keyof Snapshot)[]} fields Non-filter inputs used by the view.
 */
export default function subscribeDiscoveryView(listener, fields) {
  /** @type {readonly unknown[] | undefined} */
  let previousOther;
  /** @type {readonly unknown[] | undefined} */
  let previousAll;
  let active = true;
  /** @param {Snapshot} snapshot */
  function deliver(snapshot) {
    const inputs = [...DISCOVERY_FILTER_KEYS, ...fields].map((key) => snapshot[key]);
    if (!active || previousAll?.every((value, index) => value === inputs[index])) return;
    previousAll = inputs;
    try { Promise.resolve(listener(snapshot)).catch(reportFailure); } catch { reportFailure(); }
  }
  const offEvent = applicationEvents.subscribe(APPLICATION_EVENTS.FILTERS_CHANGED, ({ source }) => {
    if (getProductSourceSelection()?.source === source) deliver(getState());
  });
  const offState = subscribe((snapshot) => {
    const inputs = fields.map((key) => snapshot[key]);
    if (previousOther?.every((value, index) => value === inputs[index])) return;
    previousOther = inputs;
    deliver(snapshot);
  });
  return () => {
    if (!active) return;
    active = false;
    offEvent();
    offState();
  };
}
