import { initialCommerceLifecycle } from '../../config/commerce.js';
import { isProductSource } from '../../config/product-sources.js';
import { validateCommerceSnapshot, validateGuestCartMergeInput } from '../../services/commerce-validation.js';
import { deepFreeze } from '../../services/product-service.js';
import { CommerceServiceError } from '../../services/commerce-service.js';

/** @typedef {import('../../models/product-discovery').ProductDiscoveryState} State */
/** @typedef {import('../../models/commerce').CommerceScope} Scope */
/** @param {{getState: () => State, publish: (changes: Partial<State>) => State,
 * getSource: () => import('../../models/product-discovery').ProductSourceSelection | null,
 * captureAccess: () => ReturnType<typeof import('../auth-state.js').captureCustomerAccess>,
 * isAnonymous: () => boolean,
 * canUseEstablishedSource?: () => boolean,
 * readGuest: (source: import('../../models/product').ProductSource) =>
 * import('../../models/services').CommerceReadResult,
 * writeGuest?: (source: import('../../models/product').ProductSource,
 * data: import('../../models/commerce').PersistedCommerce) =>
 * import('../../models/services').CommerceWriteResult}} dependencies
 * @returns {Omit<import('../../models/commerce').CommerceStateCommands,
 * 'installCommerceWriter'>} */
export default function createCommerceCommands({
  getState, publish, getSource, captureAccess, isAnonymous,
  canUseEstablishedSource = () => false, readGuest,
  writeGuest = () => { throw new CommerceServiceError('COMMERCE_RECOVERY_STORAGE_UNAVAILABLE'); },
}) {
  let generation = 0;
  /** @type {{source: import('../../models/product').ProductSource,
   * cart: State['cart'], wishlistIds: State['wishlistIds'], savedForLater: State['savedForLater'],
   * diagnostics: State['commercePersistence'],
   * baseline: string, baselineReadable: boolean, unsaved: boolean} | null} */
  let suspendedGuest = null;
  const fail = (/** @type {string} */ code) => { throw new CommerceServiceError(code); };
  /** @param {import('../../models/product').ProductSource} source */
  function suspendGuest(source) {
    const state = getState();
    if (state.commerce.mode !== 'guest' || suspendedGuest) return;
    if (state.commercePersistence.readStatus === 'idle' && !state.cart.length
      && !state.wishlistIds.length && !state.savedForLater.length) return;
    const baseline = readGuest(source);
    suspendedGuest = {
      source,
      cart: state.cart,
      wishlistIds: state.wishlistIds,
      savedForLater: state.savedForLater,
      diagnostics: state.commercePersistence,
      baseline: JSON.stringify(baseline),
      baselineReadable: ['success', 'empty'].includes(baseline.status),
      unsaved: JSON.stringify(state.cart) !== JSON.stringify(baseline.data?.cart ?? [])
        || JSON.stringify(state.wishlistIds) !== JSON.stringify(baseline.data?.wishlistIds ?? [])
        || JSON.stringify(state.savedForLater)
          !== JSON.stringify(baseline.data?.savedForLater ?? []),
    };
  }
  /** @param {import('../../models/product').ProductSource} source */
  function requireSource(source) {
    const selected = getSource();
    const established = selected && canUseEstablishedSource() && getState().status !== 'idle';
    if (!isProductSource(source) || !selected || (!selected.explicit && !established)
      || selected.source !== source) {
      fail('COMMERCE_SOURCE_MISMATCH');
    }
  }
  /** @param {Scope} scope */
  function requireScope(scope) {
    const { owner } = getState().commerce;
    const access = captureAccess();
    requireSource(scope.source);
    if (!owner || getState().commerce.mode !== 'account' || owner.generation !== scope.generation
      || owner.customerId !== scope.customerId || owner.authEpoch !== scope.authEpoch
      || owner.source !== scope.source || !access?.isCurrent()
      || access.customerId !== scope.customerId || access.epoch !== scope.authEpoch) {
      fail('COMMERCE_SUPERSEDED');
    }
  }
  /** @param {State} state @returns {import('../../models/commerce').CustomerCommerceSnapshot} */
  function currentSnapshot(state) {
    const { commerce } = state;
    if (commerce.source === null || commerce.backendRevision === null) {
      throw new CommerceServiceError('COMMERCE_NOT_READY');
    }
    return {
      source: commerce.source,
      revision: commerce.backendRevision,
      cart: state.cart.map((entry) => {
        if (!('entryId' in entry) || !('reservedQuantity' in entry)) {
          throw new CommerceServiceError('COMMERCE_STATE_INVALID');
        }
        return {
          entryId: entry.entryId,
          productId: entry.productId,
          variantId: entry.variantId ?? null,
          quantity: entry.quantity,
          reservedQuantity: entry.reservedQuantity,
        };
      }),
      wishlist: state.wishlistIds.map((productId) => {
        const metadata = Object.getOwnPropertyDescriptor(
          commerce.wishlistMetadata,
          productId,
        )?.value;
        if (!metadata) throw new CommerceServiceError('COMMERCE_STATE_INVALID');
        return { productId, entryId: metadata.entryId, addedAt: metadata.addedAt };
      }),
      savedForLater: state.savedForLater.map((entry) => {
        if (!('entryId' in entry)) throw new CommerceServiceError('COMMERCE_STATE_INVALID');
        return {
          entryId: entry.entryId, productId: entry.productId, variantId: entry.variantId ?? null,
        };
      }),
    };
  }
  /** @param {import('../../models/commerce').CustomerCommerceSnapshot} value */
  function content(value) {
    /** @param {{entryId: string}} a @param {{entryId: string}} b */
    function sort(a, b) {
      return a.entryId.localeCompare(b.entryId);
    }
    return JSON.stringify([
      value.source,
      [...value.cart].sort(sort).map((entry) => [
        entry.entryId, entry.productId, entry.variantId, entry.quantity, entry.reservedQuantity,
      ]),
      [...value.wishlist].sort(sort).map((entry) => [
        entry.entryId, entry.productId, entry.addedAt,
      ]),
      [...value.savedForLater].sort(sort).map((entry) => [
        entry.entryId, entry.productId, entry.variantId,
      ]),
    ]);
  }
  /** @type {Omit<import('../../models/commerce').CommerceStateCommands,
   * 'installCommerceWriter'>} */
  const commands = {
    hasGuestCart(scope) {
      requireScope(scope);
      return !!(suspendedGuest?.cart.length || readGuest(scope.source).data?.cart.length);
    },
    activateAccountCommerce(source) {
      requireSource(source);
      const access = captureAccess();
      if (!access?.isCurrent()) throw new CommerceServiceError('COMMERCE_AUTHENTICATION_REQUIRED');
      const state = getState();
      if (state.commerce.mode === 'account') fail('COMMERCE_ALREADY_ACTIVE');
      suspendGuest(source);
      generation += 1;
      const owner = Object.freeze({
        customerId: access.customerId, authEpoch: access.epoch, generation, source,
      });
      publish({
        cart: Object.freeze([]),
        wishlistIds: Object.freeze([]),
        savedForLater: Object.freeze([]),
        commerce: Object.freeze({
          ...initialCommerceLifecycle(),
          mode: 'account',
          status: 'loading',
          source,
          owner,
        }),
      });
      return owner;
    },
    activateGuestCommerce(source) {
      requireSource(source);
      if (!isAnonymous()) fail('COMMERCE_ANONYMOUS_REQUIRED');
      if (suspendedGuest && suspendedGuest.source !== source) {
        throw new CommerceServiceError('GUEST_RECONCILIATION_REQUIRED');
      }
      const latest = readGuest(source);
      if (!['success', 'empty'].includes(latest.status)
        || (suspendedGuest && (!suspendedGuest.baselineReadable
          || (suspendedGuest.unsaved && JSON.stringify(latest) !== suspendedGuest.baseline)))) {
        fail('GUEST_RECONCILIATION_REQUIRED');
      }
      const saved = suspendedGuest && JSON.stringify(latest) === suspendedGuest.baseline
        ? suspendedGuest : {
          cart: latest.data?.cart ?? [],
          wishlistIds: latest.data?.wishlistIds ?? [],
          savedForLater: latest.data?.savedForLater ?? [],
          diagnostics: Object.freeze({ readStatus: latest.status, writeStatus: 'idle' }),
        };
      suspendedGuest = null;
      generation += 1;
      publish({
        cart: saved.cart,
        wishlistIds: saved.wishlistIds,
        savedForLater: saved.savedForLater,
        commercePersistence: saved.diagnostics,
        commerce: Object.freeze({ ...initialCommerceLifecycle(), source, status: 'ready' }),
      });
    },
    retireCommerce() {
      if (getState().commerce.mode === 'guest') return;
      generation += 1;
      publish({
        cart: Object.freeze([]),
        wishlistIds: Object.freeze([]),
        savedForLater: Object.freeze([]),
        commerce: Object.freeze({
          ...initialCommerceLifecycle(),
          mode: 'blocked',
          status: 'unavailable',
          source: getState().commerce.source,
        }),
      });
    },
    blockCommerce(reason) {
      const selected = getSource();
      if (selected && (selected.explicit || getState().status !== 'idle')) {
        suspendGuest(selected.source);
      }
      generation += 1;
      publish({
        cart: Object.freeze([]),
        wishlistIds: Object.freeze([]),
        savedForLater: Object.freeze([]),
        commerce: Object.freeze({
          ...initialCommerceLifecycle(),
          mode: 'blocked',
          status: 'unavailable',
          source: selected?.source ?? null,
          blockReason: reason,
        }),
      });
    },
    setCommerceRecoveryStatus(scope, status) {
      requireScope(scope);
      publish({ commerce: Object.freeze({ ...getState().commerce, recoveryStatus: status }) });
    },
    readGuestCommerce(source) {
      requireSource(source);
      return readGuest(source);
    },
    writeGuestCommerce(source, data) {
      requireSource(source);
      return writeGuest(source, data);
    },
    prepareGuestMerge(scope) {
      requireScope(scope);
      const current = readGuest(scope.source);
      if (!['success', 'empty'].includes(current.status)
        || (suspendedGuest && (suspendedGuest.source !== scope.source
          || !suspendedGuest.baselineReadable
          || (suspendedGuest.unsaved && JSON.stringify(current) !== suspendedGuest.baseline)))) {
        throw new CommerceServiceError('GUEST_RECONCILIATION_REQUIRED');
      }
      const saved = suspendedGuest && JSON.stringify(current) === suspendedGuest.baseline
        ? suspendedGuest : current.data;
      const cart = saved?.cart ?? [];
      const input = validateGuestCartMergeInput({
        items: cart.map(({ productId, variantId, quantity }) => ({
          productId, variantId: variantId ?? null, quantity,
        })),
      });
      const payload = {
        version: /** @type {const} */ (3),
        source: scope.source,
        cart,
        wishlistIds: saved?.wishlistIds ?? [],
        savedForLater: saved?.savedForLater ?? [],
      };
      const written = writeGuest(scope.source, payload);
      requireScope(scope);
      if (written.status !== 'success') throw new CommerceServiceError('COMMERCE_GUEST_STORAGE_UNAVAILABLE');
      const verified = readGuest(scope.source);
      const received = verified.data?.cart.map(({ productId, variantId, quantity }) => ({
        productId, variantId: variantId ?? null, quantity,
      }));
      if (verified.status !== 'success' || JSON.stringify(received) !== JSON.stringify(input.items)) {
        throw new CommerceServiceError('GUEST_RECONCILIATION_REQUIRED');
      }
      suspendedGuest = null;
      return { input, cart: verified.data.cart };
    },
    setCommerceLoading(scope) {
      requireScope(scope);
      const { commerce } = getState();
      publish({
        commerce: Object.freeze({
          ...commerce,
          status: 'loading',
          stale: commerce.backendRevision !== null,
          failure: null,
        }),
      });
    },
    replaceAccountCommerce(scope, input) {
      requireScope(scope);
      const snapshot = validateCommerceSnapshot(input, scope.source);
      const state = getState();
      const revision = state.commerce.backendRevision;
      const inconsistent = revision !== null && snapshot.revision === revision
        && content(snapshot) !== content(currentSnapshot(state));
      if (revision !== null && (snapshot.revision < revision || inconsistent)) {
        fail('COMMERCE_REVISION_INVALID');
      }
      const metadata = Object.create(null);
      snapshot.wishlist.forEach(({ productId, entryId, addedAt }) => {
        Object.defineProperty(metadata, productId, {
          enumerable: true,
          value: Object.freeze({ entryId, addedAt }),
        });
      });
      const same = revision === snapshot.revision;
      const cart = same ? state.cart : snapshot.cart.map(({ variantId, ...entry }) => ({
        ...entry, ...(variantId === null ? {} : { variantId }), referenceUnitPriceMinor: null,
      }));
      const savedForLater = same ? state.savedForLater
        : snapshot.savedForLater.map(({ variantId, ...entry }) => ({
          ...entry, ...(variantId === null ? {} : { variantId }),
        }));
      requireScope(scope);
      publish(deepFreeze({
        cart,
        savedForLater,
        wishlistIds: same ? state.wishlistIds
          : snapshot.wishlist.map((entry) => entry.productId),
        commerce: {
          ...state.commerce,
          status: 'ready',
          stale: false,
          backendRevision: snapshot.revision,
          failure: null,
          wishlistMetadata: same ? state.commerce.wishlistMetadata : metadata,
        },
      }));
    },
    setCommerceFailure(scope, failure) {
      requireScope(scope);
      const { commerce } = getState();
      publish({
        commerce: deepFreeze({
          ...commerce,
          status: 'unavailable',
          stale: commerce.backendRevision !== null,
          failure: { ...failure },
        }),
      });
    },
    setCommerceOperation(scope, operation) {
      requireScope(scope);
      publish({ commerce: deepFreeze({ ...getState().commerce, operation }) });
    },
  };
  return Object.freeze(commands);
}
