import { readProductRoute } from '../utils/product-navigation.js';
import { canPurchaseProduct } from '../selectors/cart-selectors.js';
import {
  resolveDefaultVariantSelections, resolveSelectedSku, resolveEffectiveProduct,
  findMatchingSkus, selectCompatibleVariantOptions, selectSkuAvailability,
  updateVariantSelections, variantSelectionSummary,
} from '../selectors/product-variant-selectors.js';

/** @typedef {import('../models/product-detail').ProductDetailSnapshot} ProductDetailSnapshot */
/** @typedef {import('../models/product-discovery').ProductDiscoveryState} ProductDiscoveryState */
/** @typedef {import('../models/product').Product} Product */
/** @typedef {import('../models/product-detail').ProductDetailVariantState} VariantState */
/** @typedef {VariantState & {readonly product: Product | null}} VariantView */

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
  /** @type {Product | null} */
  let selectionProduct = null;
  let selectionsInitialized = false;
  let configurationLost = false;
  /** @type {VariantView | null} */
  let projected = null;
  /** @type {Product | null} */
  let projectedProduct = null;
  /** @type {Readonly<Record<string, string>> | null} */
  let projectedSelections = null;
  /** @type {Product | null} */
  let effectiveCatalogue = null;
  /** @type {Product | null} */
  let effectiveProduct = null;
  /** @type {string | null} */
  let effectiveSkuId = null;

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

  /** @param {Product} product @returns {VariantView | null} */
  function projectVariants(product) {
    const groups = product.variants?.groups ?? product.variantGroups ?? Object.freeze([]);
    if (selectionProduct !== product) {
      if (!selectionsInitialized) {
        const token = route.status === 'selected' ? route.skuId : undefined;
        const requested = token === undefined ? undefined
          : findMatchingSkus(product).find((sku) => sku.id === token);
        if (token !== undefined && !requested) return null;
        selectedVariants = requested?.selections ?? resolveDefaultVariantSelections(product);
        selectionsInitialized = true;
      } else {
        const removed = projected?.selectedSkuId
          && !findMatchingSkus(product).some((sku) => sku.id === projected?.selectedSkuId);
        if (removed) configurationLost = true;
        const retained = removed ? {} : Object.fromEntries(
          Object.entries(selectedVariants).filter(([id, value]) => (
            groups.some((group) => group.id === id
              && group.options.some((option) => option.id === value))
          )),
        );
        if (Object.keys(retained).length !== Object.keys(selectedVariants).length) {
          selectedVariants = Object.freeze(retained);
          variantRevision += 1;
        }
      }
      selectionProduct = product;
    }
    if (projected && projectedProduct === product
      && projectedSelections === selectedVariants) return projected;
    const sku = resolveSelectedSku(product, selectedVariants);
    const available = sku ? selectSkuAvailability(product, sku.id).available : false;
    /** @type {VariantState['variantStatus']} */
    let variantStatus = 'none';
    if (sku) variantStatus = available ? 'resolved' : 'sold-out';
    else if (groups.length || configurationLost) {
      variantStatus = findMatchingSkus(product, selectedVariants).length
        ? 'incomplete' : 'nonexistent';
    }
    let resolved = groups.length || configurationLost ? null : product;
    if (sku) {
      if (effectiveCatalogue !== product || effectiveSkuId !== sku.id) {
        effectiveProduct = resolveEffectiveProduct(product, sku.id);
        effectiveCatalogue = product;
        effectiveSkuId = sku.id;
      }
      resolved = effectiveProduct;
    }
    const defaults = resolveDefaultVariantSelections(product);
    projected = Object.freeze({
      catalogueProduct: product,
      product: resolved,
      variantGroups: groups,
      variantSelections: selectedVariants,
      variantOptions: selectCompatibleVariantOptions(product, selectedVariants),
      variantStatus,
      selectedSkuId: sku?.id ?? null,
      selectionSummary: variantSelectionSummary(product, selectedVariants),
      defaultVariantSelected: !groups.length || (sku !== null
        && groups.every((group) => selectedVariants[group.id] === defaults[group.id])),
      canPurchase: canPurchaseProduct(product)
        && (variantStatus === 'none' || variantStatus === 'resolved'),
    });
    projectedProduct = product;
    projectedSelections = selectedVariants;
    return projected;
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
    const variants = projectVariants(product);
    if (!variants) {
      return Object.freeze({
        ...common, route, status: 'invalid-configuration', product: null, error: null,
      });
    }
    if (variants.product === null) {
      return Object.freeze({
        ...common,
        ...variants,
        route,
        status: 'configuration-required',
        product: null,
        variantRevision,
        error: null,
      });
    }
    return Object.freeze({
      ...common,
      ...variants,
      route,
      status: 'ready',
      product: variants.product,
      variantRevision,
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
    if (current.status !== 'ready' && current.status !== 'configuration-required') {
      throw new Error('Product variants are not ready.');
    }
    const next = updateVariantSelections(
      current.catalogueProduct,
      selectedVariants,
      groupId,
      optionId,
    );
    if (Object.keys(next).length === Object.keys(selectedVariants).length
      && Object.entries(next).every(([id, value]) => (
        selectedVariants[id] === value
      ))) return current;
    selectedVariants = next;
    configurationLost = false;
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
