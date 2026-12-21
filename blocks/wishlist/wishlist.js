/* eslint-env es2021 */
import * as appState from '../../scripts/state/app-state.js';
import { authState, captureCustomerAccess } from '../../scripts/state/auth-state.js';
import getProtectedNavigation from '../../scripts/controllers/protected-navigation.js';
import { getCommerceController } from '../../scripts/controllers/commerce-controller.js';
import { getDiscoveryPricing } from '../../scripts/services/product-pricing-service.js';
import createProductCard from '../../components/product-card/product-card.js';
import createCurrencyService from '../../scripts/services/currency-service.js';
import readProductSource from '../../scripts/config/product-source.js';
import { isProductSource } from '../../scripts/config/product-sources.js';
import { wishlistAuthoring, wishlistLabels, wishlistSorts } from '../../scripts/config/wishlist.js';
import { commerceMessages, commerceNotice } from '../../scripts/config/commerce.js';
import {
  PRODUCT_PRICE_LOADING_TEXT, PRODUCT_PRICE_UNAVAILABLE_TEXT,
} from '../../scripts/constants/product-constants.js';
import { selectWishlist } from '../../scripts/selectors/wishlist-selectors.js';
import { selectCommerceInteractionStatus } from '../../scripts/selectors/commerce-selectors.js';
import createCommerceInteraction, { commerceInteractionScope, commerceToastPosition } from '../../scripts/utils/commerce-interaction.js';
import { buildWishlistShare, shareWishlist } from '../../scripts/utils/wishlist-sharing.js';

const instances = new WeakMap();
const currency = createCurrencyService();
let sequence = 0;
/** @typedef {Parameters<typeof createCommerceInteraction>[0]['toast']
 * & {dispose: () => void}} Notification */

/** @param {HTMLElement} block */
function configuration(block) {
  /** @type {Record<keyof typeof wishlistLabels, string>} */
  const labels = { ...wishlistLabels };
  let columns = 4;
  const seen = new Set();
  Array.from(block.children).forEach((row) => {
    const cells = Array.from(row.children);
    const key = cells[0]?.textContent.trim().toLowerCase();
    const value = cells[1]?.textContent.trim();
    if (cells.length !== 2 || !key || value === undefined || seen.has(key)) {
      throw new Error(wishlistLabels.authoring);
    }
    seen.add(key);
    if (key === 'columns') {
      if (!/^[1-4]$/.test(value)) throw new Error(wishlistLabels.authoring);
      columns = Number(value);
    } else if (key === 'schema version') {
      if (value !== '1') throw new Error(wishlistLabels.authoring);
    } else if (key !== 'heading' && key !== 'description') {
      const entry = Object.entries(wishlistAuthoring).find(([name]) => name === key);
      if (!entry || !value || value.length > 1000) {
        throw new Error(wishlistLabels.authoring);
      }
      labels[entry[1]] = value;
    }
  });
  return { labels, columns };
}

/** @param {HTMLElement} block
 * @param {{state?: typeof appState, identity?: import('../../scripts/models/auth').AuthState,
 * controller?: ReturnType<typeof getCommerceController>,
 * navigation?: ReturnType<typeof getProtectedNavigation>,
 * pricing?: import('../../scripts/models/product-discovery').ProductPricingServiceContract,
 * notification?: Notification,
 * share?: typeof shareWishlist}} [dependencies] */
export default function decorate(block, dependencies = {}) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) return previous;
  previous?.destroy();
  const doc = block.ownerDocument;
  const win = doc.defaultView;
  if (!win) throw new Error('Wishlist requires a browser window.');
  const browser = win.navigator;
  let config;
  /** @type {import('../../scripts/models/product').ProductSource} */
  let source;
  const store = dependencies.state ?? appState;
  try {
    config = configuration(block);
    const metadata = readProductSource(doc);
    const selectedSource = store.resolveProductSourceSelection();
    if (metadata.count !== 1 || !isProductSource(metadata.value)
      || !selectedSource?.explicit || selectedSource.source !== metadata.value) {
      throw new Error('Wishlist requires an explicit matching product source.');
    }
    source = selectedSource.source;
  } catch {
    // eslint-disable-next-line no-console
    console.error('WISHLIST_CONFIGURATION_INVALID');
    block.replaceChildren();
    const error = doc.createElement('p');
    error.setAttribute('role', 'alert');
    error.textContent = wishlistLabels.authoring;
    block.append(error);
    return undefined;
  }
  const { labels } = config;
  const identity = dependencies.identity ?? authState;
  const navigation = dependencies.navigation ?? getProtectedNavigation(doc);
  const controller = dependencies.controller ?? getCommerceController(doc);
  const pricing = dependencies.pricing ?? getDiscoveryPricing(doc);
  const performShare = dependencies.share ?? shareWishlist;
  const lifetime = new win.AbortController();
  let active = true;
  let destroyed = false;
  let sharePending = false;
  let cataloguePending = false;
  /** @type {readonly unknown[]} */
  let lastScope = [];
  /** @type {ReturnType<typeof createCommerceInteraction> | undefined} */
  let interaction;
  /** @type {{notification?: Notification}} */
  let { notification } = dependencies;
  /** @type {Map<string, {element: HTMLElement,
   * product: import('../../scripts/models/product').Product | null,
   * view?: ReturnType<typeof createProductCard>, remove?: HTMLButtonElement}>} */
  const cards = new Map();

  /** @param {string} tag @param {string} className @param {string} [text] */
  function node(tag, className, text = '') {
    const element = doc.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  }
  /** @param {string} text @param {string} action */
  function button(text, action) {
    const element = doc.createElement('button');
    element.type = 'button';
    element.className = 'ds-button ds-button-outline';
    element.textContent = text;
    element.dataset.action = action;
    return element;
  }
  const content = node('div', 'wishlist-page-content');
  content.style.setProperty('--wishlist-columns', String(config.columns));
  const share = button(labels.share, 'share');
  share.classList.add('wishlist-share-button');
  share.textContent = '';
  share.setAttribute('aria-label', labels.share);
  share.title = labels.share;
  const shareIcon = node('span', 'wishlist-share-icon');
  shareIcon.setAttribute('aria-hidden', 'true');
  share.append(shareIcon);
  const controls = node('div', 'wishlist-controls');
  const searchLabel = doc.createElement('label');
  searchLabel.className = 'wishlist-search';
  const search = doc.createElement('input');
  search.type = 'search';
  search.placeholder = labels.placeholder;
  search.id = `wishlist-search-${sequence += 1}`;
  searchLabel.htmlFor = search.id;
  searchLabel.append(node('span', 'wishlist-field-label', labels.search), search);
  const sortLabel = doc.createElement('label');
  sortLabel.className = 'wishlist-sort';
  const sort = doc.createElement('select');
  sort.className = 'ds-control';
  sort.id = `wishlist-sort-${sequence}`;
  sortLabel.htmlFor = sort.id;
  wishlistSorts.forEach((value) => {
    const option = doc.createElement('option');
    option.value = value;
    option.textContent = labels[value];
    option.selected = value === 'recent';
    sort.append(option);
  });
  sortLabel.append(node('span', 'wishlist-field-label', labels.sort), sort);
  const tools = node('div', 'wishlist-tools');
  tools.append(sortLabel, share);
  controls.append(searchLabel, tools);
  const status = node('p', 'wishlist-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const feedback = node('p', 'wishlist-feedback');
  feedback.setAttribute('aria-live', 'off');
  feedback.hidden = true;
  const recovery = node('div', 'wishlist-recovery');
  const retry = button(labels.retry, 'retry');
  const recover = button(commerceMessages.recover, 'recover');
  const refresh = button(commerceMessages.refresh, 'refresh');
  const merge = button(commerceMessages.retryMerge, 'merge');
  recovery.append(retry, recover, refresh, merge);
  const grid = node('div', 'wishlist-grid');
  content.append(controls, status, feedback, recovery, grid);
  block.replaceChildren(content);
  const notificationReady = notification ? Promise.resolve() : import(
    new URL('../../scripts/utils/toast-notification.js', import.meta.url).href
  ).then((module) => {
    if (typeof module.default !== 'function') throw new TypeError('Invalid notification module.');
    const component = module.default(doc, { getPosition: () => commerceToastPosition(doc) });
    if (typeof component.show !== 'function' || typeof component.dispose !== 'function') {
      throw new TypeError('Invalid notification component.');
    }
    notification = component;
    if (destroyed) notification?.dispose();
  }).catch(() => {
    // eslint-disable-next-line no-console
    console.error('WISHLIST_NOTIFICATION_UNAVAILABLE');
    if (current()) {
      feedback.textContent = labels.notificationUnavailable;
      feedback.setAttribute('aria-live', 'polite');
      feedback.hidden = false;
    }
  });

  /** @param {Parameters<Notification['show']>[0]} options */
  function notify(options) {
    const before = scope();
    feedback.textContent = options.type === 'error' ? options.message : '';
    feedback.hidden = !feedback.textContent;
    notificationReady.then(() => {
      if (!current() || !sameScope(before)) return;
      if (notification) notification.show(options);
      else {
        feedback.textContent = labels.notificationUnavailable;
        feedback.setAttribute('aria-live', 'polite');
        feedback.hidden = false;
      }
    }).catch(() => {
      // eslint-disable-next-line no-console
      console.error('WISHLIST_NOTIFICATION_FAILED');
      if (current() && sameScope(before)) {
        feedback.textContent = labels.notificationUnavailable;
        feedback.setAttribute('aria-live', 'polite');
        feedback.hidden = false;
      }
    });
  }

  function principal() {
    if (!active || destroyed || !block.isConnected || !navigation.canAccess()
      || store.getProductSourceSelection()?.source !== source) return null;
    const access = captureCustomerAccess(identity);
    return access?.isCurrent() ? access : null;
  }
  function selection() {
    const state = store.getState();
    return selectWishlist(
      state,
      pricing.getSnapshot(),
      state.commerce.source === source ? principal() : null,
      search.value,
      sort.value,
    );
  }
  function current() { return selection().authorized; }
  function scope() {
    const access = principal();
    return [...commerceInteractionScope(store.getState()), access?.customerId, access?.epoch];
  }
  /** @param {readonly unknown[]} before */
  function sameScope(before) {
    const next = scope();
    return before.length === next.length && before.every((value, index) => value === next[index]);
  }
  function clearCards() {
    cards.forEach((card) => card.view?.disconnect());
    cards.clear();
    grid.replaceChildren();
  }
  function resetInteraction() {
    interaction?.dispose();
    notification?.dispose();
    feedback.textContent = '';
    feedback.hidden = true;
    search.value = '';
    sharePending = false;
    clearCards();
    interaction = createCommerceInteraction({
      isCurrent: current,
      getScope: scope,
      changed: render,
      toast: { show: notify },
    });
  }
  /** @param {string} id @param {'add'|'remove'} kind @param {HTMLButtonElement} control */
  function mutate(id, kind, control) {
    const item = selection().all.find((entry) => entry.id === id);
    if (!item || !(kind === 'add' ? item.canAdd : item.canRemove)) { render(); return; }
    interaction?.run(`${kind}:${id}`, () => (kind === 'add'
      ? controller.addToCart(id, 1, item.variantId) : controller.setWishlistSelected(id, false)), {
      notice: commerceNotice(kind === 'add' ? 'add' : 'wishlist-remove', item.product?.name ?? ''),
      returnFocus: () => (control.isConnected ? control : search),
      committed() {
        if (kind === 'remove' && !control.isConnected && doc.activeElement === doc.body) {
          search.focus();
        }
      },
    });
  }
  /** @param {ReturnType<typeof selectWishlist>['rows'][number]} item */
  function createCard(item) {
    if (!item.product) {
      const element = node('article', 'wishlist-unavailable product-card-view');
      const remove = button(labels.remove, 'remove');
      remove.setAttribute('aria-label', labels.remove);
      remove.addEventListener('click', () => mutate(item.id, 'remove', remove), { signal: lifetime.signal });
      element.append(
        node('h2', 'wishlist-unavailable-title', labels.missingTitle),
        node('p', 'wishlist-unavailable-description', labels.missing),
        remove,
      );
      return { element, product: null, remove };
    }
    const view = createProductCard(item.product, {
      document: doc,
      source,
      presentation: 'wishlist',
      rootTag: 'article',
      headingTag: 'h2',
      priceText: priceText(item.money),
      addLabel: labels.add,
      removeLabel: labels.remove,
      onAdd: (id, control) => mutate(id, 'add', control),
      onRemove: (id, control) => mutate(id, 'remove', control),
    });
    view.connect();
    return { element: view.element, product: item.product, view };
  }
  /** @param {import('../../scripts/models/currency').Money | null} money */
  function priceText(money) {
    if (money) return currency.formatMoney(money);
    return pricing.getSnapshot().status === 'loading'
      ? PRODUCT_PRICE_LOADING_TEXT : PRODUCT_PRICE_UNAVAILABLE_TEXT;
  }
  function render() {
    if (destroyed) return;
    const nextScope = scope();
    if (!sameScope(lastScope)) {
      lastScope = nextScope;
      resetInteraction();
    }
    const selected = selection();
    const state = store.getState();
    const lifecycle = selectCommerceInteractionStatus(state);
    const catalogueFailed = state.status === 'error' || state.catalogueRefresh.status === 'error';
    const pricesFailed = pricing.getSnapshot().status === 'error';
    const message = Object.entries(commerceMessages).find(([key]) => key === lifecycle.status)?.[1];
    let text = '';
    if (!selected.authorized) {
      text = labels.checking;
      if (state.commerce.mode === 'blocked') text = commerceMessages.blocked;
      else if (principal() && state.commerce.mode === 'guest') text = commerceMessages.accountDisabled;
    } else if (catalogueFailed) text = labels.unavailable;
    else if (state.status !== 'ready' || state.catalogueRefresh.status === 'loading') {
      text = labels.loading;
    } else if (message) text = message;
    else if (!selected.readiness.canMutate) text = commerceMessages.unresolved;
    else if (!selected.total) text = labels.empty;
    else if (!selected.rows.length) text = labels.noResults;
    else if (pricesFailed) text = labels.pricesUnavailable;
    status.textContent = text;
    status.hidden = !status.textContent;
    controls.hidden = !selected.authorized;
    retry.hidden = !selected.authorized || (!catalogueFailed && !pricesFailed);
    retry.disabled = cataloguePending;
    recover.hidden = !selected.authorized || !lifecycle.canRecover;
    refresh.hidden = !selected.authorized || !lifecycle.canRefresh;
    merge.hidden = !selected.authorized || !lifecycle.canRetryMerge;
    [recover, refresh, merge].forEach((control) => {
      control.disabled = !!interaction?.isPending('recovery');
      control.setAttribute('aria-busy', String(control.disabled));
    });
    recovery.hidden = Array.from(recovery.children).every((control) => control.hasAttribute('hidden'));
    share.disabled = sharePending || !selected.authorized || !selected.readiness.canMutate
      || !selected.all.some((item) => item.product);
    share.setAttribute('aria-busy', String(sharePending));
    if (!selected.authorized) {
      clearCards();
      feedback.textContent = '';
      feedback.hidden = true;
      return;
    }
    const visible = new Set(selected.rows.map((item) => item.id));
    cards.forEach((card, id) => {
      if (!visible.has(id)) { card.view?.disconnect(); card.element.remove(); cards.delete(id); }
    });
    selected.rows.forEach((item, index) => {
      let card = cards.get(item.id);
      if (!card || card.product !== item.product) {
        card?.view?.disconnect();
        card?.element.remove();
        card = createCard(item);
        cards.set(item.id, card);
      }
      const addPending = !!interaction?.isPending(`add:${item.id}`);
      const removePending = !!interaction?.isPending(`remove:${item.id}`);
      card.view?.update({
        priceText: priceText(item.money),
        addDisabled: !item.canAdd || addPending || removePending,
        addBusy: addPending,
        removeDisabled: !item.canRemove || addPending || removePending,
        removeBusy: removePending,
      });
      if (card.remove) {
        card.remove.disabled = !item.canRemove || removePending;
        card.remove.setAttribute('aria-busy', String(removePending));
      }
      if (grid.children[index] !== card.element) {
        grid.insertBefore(card.element, grid.children[index] ?? null);
      }
    });
  }
  async function shareItems() {
    const selected = selection();
    if (sharePending || !selected.authorized || !selected.readiness.canMutate) return;
    const before = scope();
    const data = buildWishlistShare(selected.all, source, doc.location.origin, labels.share);
    if (!data) return;
    sharePending = true;
    feedback.textContent = '';
    render();
    try {
      const outcome = await performShare(data, {
        navigator: browser,
        isCurrent: () => current() && sameScope(before),
      });
      if (!current() || !sameScope(before)) return;
      if (outcome === 'shared' || outcome === 'copied') {
        notify({ title: labels.share, message: labels[outcome], returnFocus: () => share });
      }
    } catch {
      if (current() && sameScope(before)) {
        notify({
          type: 'error', title: labels.share, message: labels.shareFailed, returnFocus: () => share,
        });
      }
    } finally {
      if (sameScope(before)) { sharePending = false; render(); }
    }
  }
  async function loadCatalogue() {
    if (cataloguePending || destroyed) return;
    cataloguePending = true;
    render();
    try {
      if (store.getState().status === 'ready') {
        if (store.getState().catalogueRefresh.status === 'error') await store.refreshProducts();
      } else await store.initialize();
      pricing.refresh({ refreshRates: true });
    } catch {
      // Catalogue failures are also published by App State; never log response contents.
      // eslint-disable-next-line no-console
      console.error('WISHLIST_CATALOGUE_LOAD_FAILED');
      if (current()) { feedback.textContent = labels.unavailable; feedback.hidden = false; }
    } finally {
      cataloguePending = false;
      render();
    }
  }
  search.addEventListener('input', render, { signal: lifetime.signal });
  sort.addEventListener('change', render, { signal: lifetime.signal });
  share.addEventListener('click', shareItems, { signal: lifetime.signal });
  retry.addEventListener('click', loadCatalogue, { signal: lifetime.signal });
  recover.addEventListener('click', () => {
    interaction?.run('recovery', () => controller.recoverCommerce());
  }, { signal: lifetime.signal });
  refresh.addEventListener('click', () => {
    interaction?.run('recovery', () => controller.refreshCommerce());
  }, { signal: lifetime.signal });
  merge.addEventListener('click', () => {
    interaction?.run('recovery', () => controller.retryGuestMerge());
  }, { signal: lifetime.signal });
  win.addEventListener('pagehide', () => { active = false; render(); }, { signal: lifetime.signal });
  win.addEventListener('pageshow', () => { active = true; render(); }, { signal: lifetime.signal });
  const unsubscribers = [
    store.subscribe(render),
    identity.subscribe(render),
    navigation.subscribe(render),
    pricing.subscribe(render),
  ];
  const observer = new win.MutationObserver(() => {
    if (!block.isConnected || !block.contains(content)) destroy();
  });
  observer.observe(doc.body, { childList: true, subtree: true });
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    active = false;
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    observer.disconnect();
    lifetime.abort();
    interaction?.dispose();
    notification?.dispose();
    clearCards();
    content.remove();
    instances.delete(block);
  }
  const instance = { content, destroy };
  instances.set(block, instance);
  render();
  if (store.getState().status !== 'ready') loadCatalogue();
  return instance;
}
