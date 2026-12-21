import { captureCustomerAccess } from '../../state/auth-state.js';
import { selectCommerceReadiness, selectCartCapabilities } from '../../selectors/commerce-selectors.js';
import { cartIdentity } from '../../selectors/cart-selectors.js';
import { CommerceServiceError } from '../../services/commerce-service.js';
import { commerceMessages } from '../../config/commerce.js';

/** @typedef {import('../../models/commerce').CommerceInteractionResult} Result */
/** @param {{state: Pick<typeof import('../../state/app-state'),
 * 'getState' | 'getProductSourceSelection'>,
 * guest: import('../../models/commerce').GuestCommerceCommands,
 * account: () => import('../../models/commerce').CommerceController,
 * identity: import('../../models/auth').AuthState, now: () => number,
 * operationId: () => string}} settings
 * @returns {import('../../models/commerce').CommerceConsumerCommands} */
export default function createConsumerCommands({
  state, guest, account, identity, now, operationId,
}) {
  /** @param {Partial<Result>} [values] @returns {Result} */
  function result(values = {}) {
    return Object.freeze({
      mode: state.getState().commerce.mode,
      operationId: null,
      outcome: 'committed',
      refresh: 'not-needed',
      changed: false,
      durability: 'not-applicable',
      code: null,
      warnings: Object.freeze([]),
      ...values,
    });
  }
  function requireAccount() {
    const { owner } = state.getState().commerce;
    const access = captureCustomerAccess(identity, now);
    if (!owner || !access?.isCurrent() || owner.customerId !== access.customerId
      || owner.authEpoch !== access.epoch
      || owner.source !== state.getProductSourceSelection()?.source) {
      account().retire();
      throw new CommerceServiceError('COMMERCE_SUPERSEDED');
    }
  }
  /** @param {import('../../models/commerce').CommerceOperation} operation */
  function fromOperation(operation) {
    const { receipt } = operation;
    const code = operation.failure?.code
      ?? (receipt?.status === 409 ? receipt.body.code : null);
    return result({
      mode: 'account',
      operationId: operation.operationId,
      outcome: operation.outcome === 'pending' ? 'uncertain' : operation.outcome,
      refresh: operation.refresh,
      changed: operation.outcome === 'committed',
      code,
      warnings: Object.freeze(receipt?.body?.warnings.map((warning) => warning.code) ?? []),
    });
  }
  /** @param {() => Promise<Result> | Result} action */
  async function run(action) {
    try { return await action(); } catch (error) {
      if (error instanceof CommerceServiceError) {
        return result({
          outcome: error.uncertain ? 'uncertain' : 'rejected', code: error.code,
        });
      }
      if (error instanceof TypeError || error instanceof RangeError) {
        const code = error.message === commerceMessages.stockExceeded
          ? 'COMMERCE_STOCK_EXCEEDED' : 'COMMERCE_INPUT_INVALID';
        return result({ outcome: 'rejected', code });
      }
      console.error('COMMERCE_CONSUMER_UNEXPECTED_ERROR');
      throw error;
    }
  }
  /** @param {() => ReturnType<
   * import('../../models/commerce').GuestCommerceCommands['addToCart']>} local
   * @param {(id: string) => Promise<import('../../models/commerce').CommerceOperation>} remote */
  function mutate(local, remote) {
    return run(() => {
      const before = state.getState();
      if (before.commerce.mode === 'account') requireAccount();
      if (!selectCommerceReadiness(before).canMutate) {
        throw new CommerceServiceError('COMMERCE_NOT_READY');
      }
      if (before.commerce.mode === 'guest') {
        const after = local();
        const changed = after !== before;
        let durability = /** @type {Result['durability']} */ ('not-applicable');
        if (changed) {
          durability = after.commercePersistence.writeStatus === 'success'
            ? 'persisted' : 'session-only';
        }
        return result({
          changed,
          durability,
        });
      }
      return remote(operationId()).then(fromOperation);
    });
  }
  /** @param {string} productId @param {string | undefined} variantId */
  function cartEntry(productId, variantId) {
    const value = state.getState().cart.find((line) => (
      cartIdentity(line.productId, line.variantId) === cartIdentity(productId, variantId)
    ));
    if (!value || !('entryId' in value) || typeof value.entryId !== 'string') {
      throw new CommerceServiceError('COMMERCE_ENTRY_STALE');
    }
    return value;
  }
  /** @param {string} productId @param {string | undefined} variantId */
  function savedEntry(productId, variantId) {
    const value = state.getState().savedForLater.find((line) => (
      cartIdentity(line.productId, line.variantId) === cartIdentity(productId, variantId)
    ));
    if (!value || !('entryId' in value) || typeof value.entryId !== 'string') {
      throw new CommerceServiceError('COMMERCE_ENTRY_STALE');
    }
    return value;
  }
  /** @param {string} productId @param {string | undefined} variantId */
  function removable(productId, variantId) {
    const value = cartEntry(productId, variantId);
    if (!selectCartCapabilities(state.getState(), value).canRemove) {
      throw new CommerceServiceError('CART_QUANTITY_RESERVED');
    }
    return value.entryId;
  }
  /** @param {() => ReturnType<
   * import('../../models/commerce').GuestCommerceCommands['addToCart']>} action */
  function guestOnly(action) {
    return mutate(action, async () => {
      throw new CommerceServiceError('COMMERCE_GUEST_ACTION_UNAVAILABLE');
    });
  }
  return {
    addToCart(productId, quantity, variantId) {
      return mutate(
        () => guest.addToCart(productId, quantity, variantId),
        (id) => account().addCartEntry({ productId, quantity, variantId: variantId ?? null }, id),
      );
    },
    setCartQuantity(productId, quantity, variantId) {
      return mutate(() => guest.setCartQuantity(productId, quantity, variantId), (id) => {
        const line = cartEntry(productId, variantId);
        if (quantity < selectCartCapabilities(state.getState(), line).minimumQuantity) {
          throw new CommerceServiceError('CART_QUANTITY_RESERVED');
        }
        return account().updateCartEntry(line.entryId, { quantity }, id);
      });
    },
    removeFromCart(productId, variantId) {
      return mutate(
        () => guest.removeFromCart(productId, variantId),
        (id) => account().removeCartEntry(removable(productId, variantId), id),
      );
    },
    setWishlistSelected(productId, selected) {
      return run(() => {
        if (typeof selected !== 'boolean') throw new TypeError('Invalid selection.');
        if (state.getState().commerce.mode === 'guest' && selected) {
          const access = captureCustomerAccess(identity, now);
          throw new CommerceServiceError(access?.isCurrent()
            ? 'COMMERCE_ACCOUNT_DISABLED' : 'COMMERCE_WISHLIST_LOGIN_REQUIRED');
        }
        const metadata = state.getState().commerce.wishlistMetadata[productId];
        return mutate(() => guest.setWishlistSelected(productId, selected), (id) => {
          if (selected) return account().addWishlistEntry({ productId }, id);
          if (!metadata) throw new CommerceServiceError('COMMERCE_ENTRY_STALE');
          return account().removeWishlistEntry(metadata.entryId, id);
        });
      });
    },
    moveCartItemToSaved(productId, variantId) {
      return mutate(
        () => guest.moveCartItemToSaved(productId, variantId),
        (id) => account().saveCartEntry(removable(productId, variantId), id),
      );
    },
    restoreSavedItem(productId, variantId) {
      return mutate(
        () => guest.restoreSavedItem(productId, variantId),
        (id) => account().restoreSavedEntry(savedEntry(productId, variantId).entryId, id),
      );
    },
    removeSavedItem(productId, variantId) {
      return mutate(
        () => guest.removeSavedItem(productId, variantId),
        (id) => account().removeSavedEntry(savedEntry(productId, variantId).entryId, id),
      );
    },
    acknowledgeCartPriceChange(productId, price, variantId) {
      return guestOnly(() => guest.acknowledgeCartPriceChange(productId, price, variantId));
    },
    retryCommercePersistence(replaceUnreadable) {
      return guestOnly(() => guest.retryCommercePersistence(replaceUnreadable));
    },
    recoverCommerce() {
      return run(async () => {
        requireAccount();
        const operation = await account().recoverPendingOperation();
        if (!operation) throw new CommerceServiceError('COMMERCE_RECOVERY_MISMATCH');
        return fromOperation(operation);
      });
    },
    refreshCommerce() {
      return run(async () => {
        requireAccount();
        await account().refresh();
        return result({ mode: 'account', refresh: 'succeeded' });
      });
    },
    retryGuestMerge() {
      return run(() => {
        requireAccount();
        const { operation } = state.getState().commerce;
        if (operation?.command.kind !== 'merge' || operation.outcome !== 'rejected') {
          throw new CommerceServiceError('COMMERCE_NOT_READY');
        }
        return account().mergeGuestCart(operationId()).then(fromOperation);
      });
    },
  };
}
