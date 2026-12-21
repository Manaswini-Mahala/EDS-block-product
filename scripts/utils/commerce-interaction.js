import { commerceMessages, commerceFailureMessage } from '../config/commerce.js';
import { discoveryDesktopMedia } from '../config/product-discovery.js';

/** @typedef {import('../models/commerce').CommerceInteractionResult} Result */
/** @param {Pick<import('../models/product-discovery').ProductDiscoveryState, 'commerce'>} state */
export function commerceInteractionScope(state) {
  return [state.commerce.mode, state.commerce.owner, state.commerce.source];
}

/** @param {Result} result */
export function commerceResultSuffix(result) {
  if (result.refresh === 'failed') return commerceMessages.refreshSuffix;
  return result.durability === 'session-only' ? commerceMessages.sessionOnly : '';
}

/** @param {Document} doc */
export function commerceToastPosition(doc) {
  const desktop = doc.defaultView?.matchMedia(discoveryDesktopMedia).matches;
  return {
    placement: desktop ? 'top' : 'bottom',
    offset: desktop ? Math.max(0, doc.querySelector('header')?.getBoundingClientRect().bottom ?? 0) : 0,
  };
}

/** @param {{isCurrent: () => boolean,
 * getScope: () => readonly unknown[], changed: () => void,
 * toast: {show: (options: {title: string, message: string, type?: string, key?: string,
 * duration?: number, action?: {label: string, href: string},
 * returnFocus?: (() => HTMLElement | null | undefined) | undefined}) => void}}} settings */
export default function createCommerceInteraction({
  isCurrent, getScope, changed, toast,
}) {
  /** @type {Map<string, readonly unknown[]>} */
  const pending = new Map();
  let disposed = false;
  /** @param {readonly unknown[]} scope */
  function current(scope) {
    const next = getScope();
    return !disposed && isCurrent() && scope.length === next.length
      && scope.every((value, index) => value === next[index]);
  }
  /** @param {string} key */
  function isPending(key) {
    const scope = pending.get(key);
    return !!scope && current(scope);
  }
  return {
    isPending,
    /** @param {string} key @param {() => Promise<Result>} action
     * @param {{notice?: {title: string, message: string, type?: string, key?: string,
     * action?: {label: string, href: string}},
     * returnFocus?: () => HTMLElement | null | undefined,
     * committed?: (result: Result) => void, rejected?: (message: string) => void}} [options] */
    async run(key, action, {
      notice, returnFocus, committed, rejected,
    } = {}) {
      if (disposed || !isCurrent() || isPending(key)) return undefined;
      const scope = getScope();
      pending.set(key, scope);
      try {
        changed();
        const result = await action();
        if (!current(scope) || pending.get(key) !== scope) return undefined;
        if (result.outcome === 'committed') {
          committed?.(result);
          if (notice) {
            const suffix = commerceResultSuffix(result);
            toast.show({ ...notice, message: notice.message + suffix, returnFocus });
          }
        } else {
          const message = result.outcome === 'uncertain'
            ? commerceMessages.uncertain : commerceFailureMessage(result.code);
          rejected?.(message);
          toast.show({
            type: result.code === 'COMMERCE_WISHLIST_LOGIN_REQUIRED' ? 'neutral' : 'error',
            title: commerceMessages.actionFailed,
            message,
            returnFocus,
            duration: result.outcome === 'uncertain' ? 0 : 8000,
          });
        }
        return result;
      } catch (error) {
        console.error('COMMERCE_INTERACTION_UNEXPECTED_ERROR');
        if (current(scope)) {
          rejected?.(commerceMessages.unavailable);
          toast.show({
            type: 'error',
            title: commerceMessages.actionFailed,
            message: commerceMessages.unavailable,
            returnFocus,
          });
        }
        return undefined;
      } finally {
        if (pending.get(key) === scope) {
          pending.delete(key);
          if (!disposed && isCurrent()) changed();
        }
      }
    },
    dispose() {
      disposed = true;
      pending.clear();
    },
  };
}
