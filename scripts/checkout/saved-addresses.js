import getAccountController from '../controllers/account-controller.js';
import * as state from '../state/app-state.js';
import { resolveDeliveryAddressValues } from './address.js';

/** @typedef {import('../models/account').SavedAddress} SavedAddress */
/** @typedef {import('../models/checkout').CheckoutAddressSelectionView} SelectionView */

export const checkoutAddressLabels = Object.freeze({
  selection: 'Delivery address',
  saved: 'Use a saved address',
  manual: 'Enter manually',
  loading: 'Loading saved addresses...',
  resolving: 'Checking saved address location...',
  empty: 'No saved addresses. Enter your delivery address below.',
  unavailable: 'Saved addresses are unavailable. You can enter your delivery address manually.',
  geography: 'This saved address could not be applied. Your delivery details have been kept.',
  preserved: 'Your delivery details have been kept.',
  applied: 'Saved address applied. Changes here do not change your address book.',
  replace: 'Replace your current delivery address with the selected saved address?',
  retry: 'Retry saved addresses',
});

/** @template T @param {Promise<T>} request @param {AbortSignal} signal */
async function selectionWait(request, signal) {
  let abort = () => {};
  /** @type {Promise<never>} */
  const retired = new Promise((resolve, reject) => {
    abort = () => reject(new DOMException('Address selection retired.', 'AbortError'));
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
  try { return await Promise.race([request, retired]); } finally { signal.removeEventListener('abort', abort); }
}

/** @param {{
 * schema: import('../models/forms').FormSchema,
 * account?: import('../models/account').AccountController,
 * commerce?: Pick<typeof state,
 * 'captureDeliveryAddressTarget' | 'replaceDeliveryAddressDetails' | 'getState'>,
 * resolve?: typeof resolveDeliveryAddressValues,
 * onChange?: (view: SelectionView) => void
 * }} options */
export function createCheckoutAddressSelection({
  schema, account = getAccountController(), commerce = state,
  resolve = resolveDeliveryAddressValues, onChange = () => {},
}) {
  const { owner } = account.getSnapshot();
  let disposed = false;
  let automaticAttempted = false;
  let generation = 0;
  /** @type {AbortController | null} */
  let request = null;
  /** @type {string | null} */
  let selectedAddressId = null;
  /** @type {SelectionView['status']} */
  let status = 'idle';
  let message = '';

  function currentOwner() {
    const next = account.getSnapshot().owner;
    return !disposed && !!owner && next?.customerId === owner.customerId
      && next.authEpoch === owner.authEpoch && next.generation === owner.generation;
  }
  function notify() {
    const view = account.getSnapshot();
    const live = currentOwner();
    const addresses = live ? view.addressesView : null;
    if (!addresses?.some((address) => address.addressId === selectedAddressId)) {
      selectedAddressId = null;
    }
    onChange(Object.freeze({
      status: live ? status : 'retired',
      addresses: addresses ?? Object.freeze([]),
      selectedAddressId: live ? selectedAddressId : null,
      disabled: !live || !addresses || view.pending.addresses || status === 'loading'
        || status === 'resolving',
      message: live ? message : '',
    }));
  }
  function cancel() {
    generation += 1;
    request?.abort();
    request = null;
  }
  function begin() {
    cancel();
    const controller = new AbortController();
    request = controller;
    const revision = generation;
    return {
      signal: controller.signal,
      current: () => currentOwner() && revision === generation && !controller.signal.aborted,
    };
  }
  const offAccount = account.subscribe((view) => {
    if (!currentOwner()) { cancel(); selectedAddressId = null; }
    if (view.addresses.status === 'error' && status !== 'loading' && status !== 'resolving') {
      status = 'error';
      message = checkoutAddressLabels.unavailable;
    }
    notify();
  });

  /** @param {SavedAddress} address @param {ReturnType<typeof begin>} flight
   * @param {import('../models/checkout').CheckoutAddressTarget} target
   * @param {boolean} defaultOnly */
  async function apply(address, flight, target, defaultOnly) {
    status = 'resolving';
    message = checkoutAddressLabels.resolving;
    notify();
    const resolving = resolve(address.deliveryAddress, schema, { signal: flight.signal });
    const values = await selectionWait(resolving, flight.signal);
    if (!flight.current()) return 'retired';
    const latest = account.getSnapshot();
    const authoritative = latest.addressesView?.find(
      (item) => item.addressId === address.addressId,
    );
    if (latest.pending.addresses || !authoritative || authoritative !== address
      || (defaultOnly && !authoritative.isDefault)) return 'preserved';
    const outcome = commerce.replaceDeliveryAddressDetails(values, target, defaultOnly);
    if (outcome === 'applied') selectedAddressId = address.addressId;
    return outcome;
  }

  async function load() {
    const populate = !automaticAttempted;
    automaticAttempted = true;
    const flight = begin();
    const target = commerce.captureDeliveryAddressTarget();
    status = 'loading';
    message = checkoutAddressLabels.loading;
    notify();
    try {
      await selectionWait(account.loadAddresses(), flight.signal);
      if (!flight.current()) return 'retired';
      const addresses = account.getSnapshot().addressesView;
      const address = addresses?.find((item) => item.isDefault);
      let outcome = 'preserved';
      if (populate && target.canPopulateDefault && address) {
        outcome = await apply(address, flight, target, true);
      }
      if (!flight.current()) return 'retired';
      status = 'ready';
      message = addresses?.length ? '' : checkoutAddressLabels.empty;
      if (outcome === 'applied') message = checkoutAddressLabels.applied;
      notify();
      return outcome;
    } catch (error) {
      if (!flight.current()) return 'retired';
      status = 'error';
      message = error instanceof DOMException && error.name === 'AbortError'
        ? checkoutAddressLabels.preserved : checkoutAddressLabels.unavailable;
      notify();
      return 'failed';
    }
  }

  /** Explicit selection is authorized by the view's replacement confirmation.
   * @param {string} addressId */
  async function select(addressId) {
    const view = account.getSnapshot();
    const address = view.addressesView?.find((item) => item.addressId === addressId);
    if (!currentOwner() || !address || view.pending.addresses) {
      status = 'error';
      message = checkoutAddressLabels.unavailable;
      notify();
      return 'preserved';
    }
    const flight = begin();
    const target = commerce.captureDeliveryAddressTarget();
    try {
      const outcome = await apply(address, flight, target, false);
      if (!flight.current()) return 'retired';
      status = 'ready';
      message = outcome === 'applied' ? checkoutAddressLabels.applied : checkoutAddressLabels.preserved;
      notify();
      return outcome;
    } catch (error) {
      if (!flight.current()) return 'retired';
      status = 'error';
      message = checkoutAddressLabels.geography;
      notify();
      return 'failed';
    }
  }

  function enterManually() {
    cancel();
    automaticAttempted = true;
    selectedAddressId = null;
    status = 'ready';
    message = checkoutAddressLabels.preserved;
    notify();
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    cancel();
    selectedAddressId = null;
    offAccount();
  }
  return Object.freeze({
    load, select, enterManually, dispose,
  });
}
