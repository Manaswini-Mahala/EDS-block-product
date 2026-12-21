import getAccountController from '../controllers/account-controller.js';
import getProtectedNavigation from '../controllers/protected-navigation.js';
import { authState, captureCustomerAccess } from '../state/auth-state.js';
import * as state from '../state/app-state.js';
import { customerContactValues } from './contact.js';

export const contactPrefillUnavailable = 'Your profile could not be loaded. You can enter contact details manually.';

/** @param {{
 * document: Document,
 * account?: import('../models/account').AccountController,
 * identity?: import('../models/auth').AuthState,
 * commerce?: Pick<typeof state, 'captureContactTarget' | 'populateContactDetails'>,
 * navigation?: Pick<ReturnType<typeof getProtectedNavigation>, 'canAccess' | 'subscribe'>,
 * onStatus?: (message: string) => void
 * }} options */
export default function connectContactPrefill({
  document: doc, account = getAccountController(doc), identity = authState,
  commerce = state, navigation = getProtectedNavigation(doc), onStatus = () => {},
}) {
  let disposed = false;
  let synchronizing = false;
  let requestedOwner = '';

  function synchronize() {
    if (disposed || synchronizing || !navigation.canAccess('customer-details')) return;
    const access = captureCustomerAccess(identity);
    const { customer } = identity.getSnapshot();
    if (!access || !customer) return;
    const target = commerce.captureContactTarget();
    if (!target.isCurrent()) return;
    synchronizing = true;
    try {
      const view = account.getSnapshot();
      const owned = view.owner?.customerId === access.customerId
        && view.owner.authEpoch === access.epoch;
      const profile = owned && view.profile.status === 'ready' && !view.profile.stale
        ? view.profileView : null;
      commerce.populateContactDetails(customerContactValues(customer, profile?.mobile), target);
      onStatus(owned && view.profile.status === 'error' ? contactPrefillUnavailable : '');
      const key = `${access.customerId}:${access.epoch}:${view.owner?.generation ?? ''}`;
      if (!profile && !view.pending.profile && requestedOwner !== key) {
        requestedOwner = key;
        account.loadProfile().catch(() => {
          if (!disposed && access.isCurrent() && target.isCurrent()) {
            onStatus(contactPrefillUnavailable);
          }
        });
      }
    } finally { synchronizing = false; }
  }
  const offIdentity = identity.subscribe(synchronize);
  const offNavigation = navigation.subscribe(synchronize);
  const offAccount = account.subscribe(synchronize);
  synchronize();
  return () => {
    disposed = true;
    offIdentity();
    offNavigation();
    offAccount();
  };
}
