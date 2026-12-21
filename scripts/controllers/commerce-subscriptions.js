import { getState, getProductSourceSelection, subscribe } from '../state/app-state.js';
import { applicationEvents, APPLICATION_EVENTS } from '../events/application-events.js';

/** @typedef {import('../models/product-discovery').ProductDiscoveryState} Snapshot */
/** @typedef {typeof APPLICATION_EVENTS.CART_CHANGED
 * | typeof APPLICATION_EVENTS.SHIPPING_CHANGED
 * | typeof APPLICATION_EVENTS.PAYMENT_STATE_CHANGED} CommerceEvent */

/**
 * Rendering dependencies only; never use this projection for checkout decisions.
 * @param {Snapshot} snapshot
 * @param {readonly (keyof Snapshot)[]} fields
 * @param {readonly CommerceEvent[]} events
 * @param {boolean} [includeEvents]
 */
export function commerceViewInputs(snapshot, fields, events, includeEvents = true) {
  return fields.flatMap(/** @returns {unknown[]} */ (key) => {
    if (!includeEvents && events.includes(APPLICATION_EVENTS.CART_CHANGED)
      && (key === 'cart' || key === 'savedForLater')) return [];
    if (key === 'checkout' && events.includes(APPLICATION_EVENTS.SHIPPING_CHANGED)) {
      const {
        shippingMethodId, appliedCoupon, coupon, persistence,
      } = snapshot.checkout;
      const other = [appliedCoupon, coupon, persistence.readStatus, persistence.writeStatus];
      return includeEvents ? [shippingMethodId, ...other] : other;
    }
    if (key === 'payment' && events.includes(APPLICATION_EVENTS.PAYMENT_STATE_CHANGED)) {
      const { status, ...other } = snapshot.payment;
      return includeEvents ? [status, ...Object.values(other)] : [];
    }
    return [snapshot[key]];
  });
}

/** @param {readonly unknown[] | undefined} previous @param {readonly unknown[]} next */
export function sameCommerceInputs(previous, next) {
  return previous?.length === next.length
    && previous.every((value, index) => value === next[index]);
}

export function reportCommerceSubscriberFailure() {
  try { console.error('Commerce view subscriber failed.'); } catch {
    // Diagnostics cannot interrupt another subscriber or cleanup.
  }
}

/**
 * Each consumer owns named events and initial/non-event snapshot dependencies.
 * @param {(snapshot: Snapshot) => void | Promise<void>} listener
 * @param {readonly (keyof Snapshot)[]} fields
 * @param {readonly CommerceEvent[]} [events]
 */
export default function subscribeCommerceView(
  listener,
  fields,
  events = [APPLICATION_EVENTS.CART_CHANGED],
) {
  /** @type {readonly unknown[] | undefined} */
  let previousOther;
  /** @type {readonly unknown[] | undefined} */
  let previousAll;
  /** @type {Snapshot | undefined} */
  let previousSnapshot;
  let active = true;
  /** @param {Snapshot} snapshot */
  function deliver(snapshot) {
    const inputs = commerceViewInputs(snapshot, fields, events);
    if (!active || sameCommerceInputs(previousAll, inputs)) return;
    previousAll = inputs;
    try {
      Promise.resolve(listener(snapshot)).catch(reportCommerceSubscriberFailure);
    } catch { reportCommerceSubscriberFailure(); }
  }
  const cleanups = events.map((name) => applicationEvents.subscribe(name, ({ source }) => {
    if (getProductSourceSelection()?.source === source) deliver(getState());
  }));
  const offState = subscribe((snapshot) => {
    const inputs = commerceViewInputs(snapshot, fields, events, false);
    const paymentOnly = events.includes(APPLICATION_EVENTS.PAYMENT_STATE_CHANGED)
      && previousSnapshot?.payment.status === snapshot.payment.status
      && previousSnapshot.payment !== snapshot.payment;
    previousSnapshot = snapshot;
    if (sameCommerceInputs(previousOther, inputs) && !paymentOnly) return;
    previousOther = inputs;
    deliver(snapshot);
  });
  return () => {
    if (!active) return;
    active = false;
    offState();
    cleanups.forEach((cleanup) => cleanup());
  };
}
