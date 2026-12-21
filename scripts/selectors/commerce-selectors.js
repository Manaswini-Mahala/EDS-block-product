/** @param {{commerce?: import('../models/commerce').CommerceLifecycle,
 * payment?: {status: string}}} state */
export function selectCommerceReadiness(state) {
  const { commerce } = state;
  const ready = !commerce || (commerce.status === 'ready' && !commerce.stale);
  const operation = commerce?.operation;
  const pending = operation?.outcome === 'pending' || operation?.refresh === 'pending';
  const uncertain = operation?.outcome === 'uncertain';
  const paymentPending = commerce?.mode === 'account'
    && ['processing', 'unknown'].includes(state.payment?.status ?? '');
  return Object.freeze({
    mode: commerce?.mode ?? 'guest',
    ready,
    pending,
    uncertain,
    canMutate: ready && commerce?.mode !== 'blocked' && !pending && !uncertain && !paymentPending
      && operation?.refresh !== 'failed' && (!commerce || commerce.recoveryStatus === 'clear')
      && (!operation?.cleanup || operation.cleanup === 'succeeded'),
    canUseLegacyCheckout: (!commerce || commerce.mode === 'guest') && ready,
  });
}

/** @param {{commerce?: import('../models/commerce').CommerceLifecycle,
 * cart: readonly (import('../models/commerce').CartEntry
 * | import('../models/commerce').AccountCartEntry)[],
 * payment?: {status: string}}} state @param {boolean} [enabled] */
export function selectAccountCartCheckout(state, enabled = false) {
  return enabled && state.commerce?.mode === 'account' && !!state.commerce.owner
    && state.commerce.backendRevision !== null && selectCommerceReadiness(state).canMutate
    && state.cart.length > 0 && state.cart.every((entry) => (
    'entryId' in entry && typeof entry.entryId === 'string'
      && 'reservedQuantity' in entry && entry.reservedQuantity === 0
  ));
}
/** @param {{commerce?: import('../models/commerce').CommerceLifecycle}} state
 * @param {string} productId */
export function selectWishlistMetadata(state, productId) {
  return Object.getOwnPropertyDescriptor(state.commerce?.wishlistMetadata ?? {}, productId)?.value
    ?? null;
}

/** @param {{commerce: import('../models/commerce').CommerceLifecycle}} state */
export function selectCommerceInteractionStatus(state) {
  const { commerce } = state;
  const { operation } = commerce;
  const account = commerce.mode === 'account';
  const pending = operation?.outcome === 'pending' || operation?.refresh === 'pending';
  let status = '';
  if (commerce.mode === 'blocked') status = 'blocked';
  else if (account && pending) status = 'pending';
  else if (account && operation?.outcome === 'uncertain') status = 'uncertain';
  else if (account && operation?.command.kind === 'merge'
    && operation.outcome === 'rejected' && commerce.recoveryStatus !== 'clear') status = 'rejectedMerge';
  else if (account && operation?.cleanup && operation.cleanup !== 'succeeded') status = 'cleanup';
  else if (account && operation?.outcome === 'committed'
    && operation.refresh === 'failed') status = 'refreshFailed';
  else if (account && commerce.recoveryStatus !== 'clear') status = 'unresolved';
  else if (account && commerce.status !== 'ready') status = 'loading';
  return Object.freeze({
    status,
    canRecover: account && !pending && !!operation
      && (operation.outcome === 'uncertain' || commerce.recoveryStatus !== 'clear'),
    canRefresh: account && !pending && operation?.outcome !== 'uncertain'
      && (commerce.stale || commerce.status === 'unavailable' || operation?.refresh === 'failed'),
    canRetryMerge: account && !pending && operation?.command.kind === 'merge'
      && operation.outcome === 'rejected',
  });
}
/** @param {{commerce?: import('../models/commerce').CommerceLifecycle}} state
 * @param {import('../models/commerce').CartEntry
 * | import('../models/commerce').AccountCartEntry} entry */
export function selectCartCapabilities(state, entry) {
  const readiness = selectCommerceReadiness(state);
  const reservedQuantity = 'reservedQuantity' in entry ? entry.reservedQuantity : 0;
  return Object.freeze({
    entryId: 'entryId' in entry ? entry.entryId : null,
    reservedQuantity,
    unreservedQuantity: entry.quantity - reservedQuantity,
    minimumQuantity: Math.max(1, reservedQuantity),
    canChangeQuantity: readiness.canMutate,
    canRemove: readiness.canMutate && reservedQuantity === 0,
    canSave: readiness.canMutate && reservedQuantity === 0,
  });
}
