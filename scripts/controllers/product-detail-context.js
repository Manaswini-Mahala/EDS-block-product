import { readProductRoute } from '../utils/product-navigation.js';
import { resolveProductVariant } from '../selectors/product-variant-selectors.js';

/** @typedef {import('../models/product-detail').ProductDetailSnapshot} ProductDetailSnapshot */
/** @typedef {import('../models/product-discovery').ProductDiscoveryState} ProductDiscoveryState */

/**
 * @param {object} options
 * @param {{ getState: () => ProductDiscoveryState,
 * subscribe: (listener: (state: ProductDiscoveryState) => void) => () => void,
 * initialize: () => Promise<ProductDiscoveryState>,
 * getProductSourceSelection:
 * () => import('../models/product-discovery').ProductSourceSelection | null,
 * resolveProductSourceSelection:
 * () => import('../models/product-discovery').ProductSourceSelection | null }} options.store
 * @param {import('../models/product-discovery').ProductPricingServiceContract} options.pricing
 * @param {() => import('../config/product-source').ProductSourceMetadata} options.readSource
 * @param {unknown} [options.url]
 * @returns {import('../models/product-detail').ProductDetailContext}
 */
export default function createProductDetailContext({
  store, pricing, readSource, url = window.location.href,
}) {
  const route = readProductRoute(url);
  const invalidSource = Object.freeze({
    code: 'INVALID_DATA',
    message: 'Product page source must be explicit and match the product link.',
    status: null,
  });
  let metadataValid = route.status !== 'selected';
  let invalidSelection = false;
  if (route.status === 'selected') {
    try {
      const { count, value } = readSource();
      metadataValid = count === 1 && value === route.source;
    } catch {
      metadataValid = false;
    }
  }
  /** @type {Set<(value: ProductDetailSnapshot) => void>} */
  const listeners = new Set();
  /** @type {(() => void) | null} */
  let unsubscribeState = null;
  /** @type {(() => void) | null} */
  let unsubscribePricing = null;
  let connected = false;
  let generation = 0;
  let publishing = false;
  /** @type {Readonly<Record<string, string>>} */
  let selectedVariants = Object.freeze({});
  let variantRevision = 0;

  /**
   * @param {ProductDiscoveryState} appState
   * @returns {import('../models/services').ServiceFailure | null}
   */
  function sourceFailure(appState) {
    if (route.status !== 'selected') return null;
    if (!metadataValid || invalidSelection) return invalidSource;
    const selection = store.getProductSourceSelection();
    if (selection && (!selection.explicit || selection.source !== route.source)) {
      return invalidSource;
    }
    if (appState.status === 'ready' && !selection) return invalidSource;
    return null;
  }

  /** @returns {ProductDetailSnapshot} */
  function resolve() {
    const appState = store.getState();
    const common = {
      appState,
      pricing: pricing.getSnapshot(),
      variantRevision,
    };
    if (route.status === 'missing') {
      return Object.freeze({
        ...common, route, status: 'missing-id', product: null, error: null,
      });
    }
    if (route.status === 'invalid') {
      return Object.freeze({
        ...common, route, status: 'invalid-id', product: null, error: null,
      });
    }
    const sourceError = sourceFailure(appState);
    if (sourceError) {
      return Object.freeze({
        ...common, route, status: 'loading-error', product: null, error: sourceError,
      });
    }
    if (appState.status === 'error' && appState.error) {
      return Object.freeze({
        ...common, route, status: 'loading-error', product: null, error: appState.error,
      });
    }
    if (appState.status !== 'ready') {
      return Object.freeze({
        ...common, route, status: 'loading', product: null, error: null,
      });
    }
    const product = appState.products.find((value) => value.id === route.productId);
    if (!product) {
      return Object.freeze({
        ...common, route, status: 'not-found', product: null, error: null,
      });
    }
    const resolved = resolveProductVariant(product, selectedVariants);
    return Object.freeze({
      ...common,
      route,
      status: 'ready',
      product: resolved.product,
      variantSelections: resolved.selectedVariantIds,
      defaultVariantSelected: resolved.isDefault,
      error: null,
    });
  }

  let snapshot = resolve();

  /** @param {ProductDetailSnapshot} value */
  function notify(value) {
    [...listeners].forEach((listener) => {
      if (snapshot === value && listeners.has(listener)) listener(value);
    });
  }

  function refresh() {
    const next = resolve();
    if (next.appState === snapshot.appState && next.pricing === snapshot.pricing
      && next.status === snapshot.status && next.error === snapshot.error
      && next.variantRevision === snapshot.variantRevision) return;
    snapshot = next;
    if (publishing) return;
    publishing = true;
    try {
      let current = snapshot;
      do {
        current = snapshot;
        notify(current);
      } while (current !== snapshot);
    } finally {
      publishing = false;
    }
  }

  function getSnapshot() {
    refresh();
    return snapshot;
  }

  function prepareSource() {
    if (route.status !== 'selected') return true;
    if (sourceFailure(store.getState())) return false;
    try {
      const selection = store.resolveProductSourceSelection();
      invalidSelection = !selection || !selection.explicit || selection.source !== route.source;
    } catch {
      invalidSelection = true;
    }
    if (invalidSelection) refresh();
    return !invalidSelection;
  }

  async function retry() {
    if (route.status === 'selected' && prepareSource()) {
      try {
        await store.initialize();
      } catch {
        return getSnapshot();
      }
    }
    return getSnapshot();
  }

  /** @param {string} groupId @param {string} optionId */
  function selectVariant(groupId, optionId) {
    const current = getSnapshot();
    if (current.status !== 'ready') throw new Error('Product variants are not ready.');
    const group = current.appState.products.find((product) => product.id === route.productId)
      ?.variantGroups?.find((entry) => entry.id === groupId);
    if (!group || !group.options.some((option) => option.id === optionId)) {
      throw new RangeError('Unknown product variant.');
    }
    if (selectedVariants[groupId] === optionId
      || (!selectedVariants[groupId] && group.defaultVariantId === optionId)) return current;
    const next = /** @type {Record<string, string>} */ ({ ...selectedVariants });
    if (group.defaultVariantId === optionId) delete next[groupId];
    else next[groupId] = optionId;
    selectedVariants = Object.freeze(next);
    variantRevision += 1;
    refresh();
    return getSnapshot();
  }

  function disconnect() {
    connected = false;
    generation += 1;
    unsubscribeState?.();
    unsubscribePricing?.();
    unsubscribeState = null;
    unsubscribePricing = null;
  }

  function connect() {
    if (!prepareSource()) return;
    connected = true;
    generation += 1;
    const token = generation;
    const update = () => {
      if (connected && generation === token) refresh();
    };
    const offPricing = pricing.subscribe(update);
    if (connected && generation === token) unsubscribePricing = offPricing;
    else offPricing();
    if (!connected || generation !== token) return;
    const offState = store.subscribe(update);
    if (connected && generation === token) unsubscribeState = offState;
    else offState();
    if (connected && generation === token && route.status === 'selected'
      && store.getState().status === 'idle') retry();
  }

  /** @param {(value: ProductDetailSnapshot) => void} listener */
  function subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('A subscriber must be a function.');
    const initial = getSnapshot();
    /** @param {ProductDetailSnapshot} value */
    const subscriber = (value) => {
      try {
        listener(value);
        return true;
      } catch {
        return false;
      }
    };
    listeners.add(subscriber);
    subscriber(initial);
    if (!connected && listeners.size) connect();
    return () => {
      if (listeners.delete(subscriber) && !listeners.size) disconnect();
    };
  }

  return {
    getSnapshot,
    subscribe,
    retry,
    selectVariant,
  };
}
