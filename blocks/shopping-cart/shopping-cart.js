import * as store from '../../scripts/state/app-state.js';
import subscribeCommerceView from '../../scripts/controllers/commerce-subscriptions.js';
import {
  cartIdentity, selectCart, selectCartUnitPrice, selectAddCapacity, canPurchaseProduct,
  resolveCartSku,
} from '../../scripts/selectors/cart-selectors.js';
import createCurrencyService from '../../scripts/services/currency-service.js';
import readProductSource from '../../scripts/config/product-source.js';
import { buildProductUrl, cartSourceForPath } from '../../scripts/utils/product-navigation.js';
import { getDiscoveryPricing, registerCommerceLifecycle } from '../../scripts/controllers/product-discovery-context.js';
import createToastNotification from '../../scripts/utils/toast-notification.js';
import { getCommerceController } from '../../scripts/controllers/commerce-controller.js';
import createCommerceInteraction, { commerceInteractionScope } from '../../scripts/utils/commerce-interaction.js';
import { selectCommerceInteractionStatus } from '../../scripts/selectors/commerce-selectors.js';
import { commerceMessages, commerceNotice } from '../../scripts/config/commerce.js';
import { discoveryDesktopMedia } from '../../scripts/config/product-discovery.js';
import {
  PRODUCT_PRICE_UNAVAILABLE_TEXT, PRODUCT_IMAGE_UNAVAILABLE_TEXT, UNKNOWN_STOCK_MESSAGE,
} from '../../scripts/constants/product-constants.js';
import { isProductSource } from '../../scripts/config/product-sources.js';

const instances = new WeakMap();
const currency = createCurrencyService();
let sequence = 0;

export default function decorate(block) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) {
    previous.connect();
    return;
  }
  previous?.disconnect();
  const doc = block.ownerDocument;
  const win = doc.defaultView;
  const locale = doc.documentElement.lang || undefined;
  function element(tag, suffix, text) {
    const node = doc.createElement(tag);
    node.className = `shopping-cart-${suffix}`;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(label, action, primary = false) {
    const node = element('button', action, label);
    node.type = 'button';
    node.classList.add('ds-button', primary ? 'ds-button-primary' : 'ds-button-outline');
    return node;
  }
  const authored = element('div', 'authored');
  let continueLink;
  [...block.children].forEach((row) => {
    if (row.children.length !== 2 || row.children[0].textContent.trim().toLowerCase() !== 'continue shopping') return;
    const link = row.children[1].querySelector('a[href]');
    if (link) {
      let url;
      try { url = new URL(link.getAttribute('href'), doc.location.href); } catch { url = null; }
      if (url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
        continueLink = link;
        continueLink.href = url.href;
      }
    }
    row.remove();
  });
  authored.append(...block.childNodes);
  const content = element('div', 'content');
  const toolbar = element('div', 'toolbar');
  const heading = element('h2', 'heading', 'Your cart');
  heading.tabIndex = -1;
  const refresh = button('Refresh', 'refresh');
  toolbar.append(heading, refresh);
  const recoveryControls = element('div', 'recovery-controls');
  const recover = button(commerceMessages.recover, 'recover');
  const refreshAccount = button(commerceMessages.refresh, 'refresh-account');
  const retryMerge = button(commerceMessages.retryMerge, 'retry-merge');
  recoveryControls.append(recover, refreshAccount, retryMerge);
  recoveryControls.hidden = true;
  const status = element('p', 'status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  const warning = element('p', 'warning');
  const retrySave = button('Retry saving', 'retry-save');
  const actionError = element('p', 'action-error');
  actionError.setAttribute('role', 'alert');
  actionError.hidden = true;
  const list = element('ul', 'items');
  list.setAttribute('aria-label', 'Cart products');
  const empty = element('p', 'empty', 'Your cart is empty.');
  if (continueLink) {
    continueLink.classList.add('ds-button', 'ds-button-primary', 'shopping-cart-continue');
  }
  const savedSection = element('section', 'saved');
  const savedHeading = element('h2', 'saved-heading', 'Saved for later');
  savedHeading.tabIndex = -1;
  const savedList = element('ul', 'saved-items');
  savedList.setAttribute('aria-label', 'Saved products');
  savedSection.append(savedHeading, savedList);
  content.append(toolbar, status, recoveryControls, warning, retrySave, actionError, list, empty);
  if (continueLink) content.append(continueLink);
  content.append(savedSection);
  block.replaceChildren(authored, content);
  const rows = new Map();
  let source;
  let connected = false;
  let unsubscribe;
  let unsubscribePrices;
  let disposeLifecycle;
  let observer;
  let pricing;
  let configurationError = '';
  let toast;
  let interaction;
  const desktop = win.matchMedia(discoveryDesktopMedia);

  function money(amount) {
    return amount ? currency.formatMoney(amount, locale) : PRODUCT_PRICE_UNAVAILABLE_TEXT;
  }

  function run(key, action, notification, focusTarget) {
    if (!connected || !block.isConnected) return;
    const active = doc.activeElement;
    actionError.hidden = true;
    actionError.textContent = '';
    const scope = commerceInteractionScope(store.getState());
    interaction.run(key, action, {
      notice: notification,
      returnFocus: () => focusTarget,
      committed: () => {
        const restoreFocus = () => {
          if (!connected || !block.isConnected
          || !scope.every((value, index) => (
            value === commerceInteractionScope(store.getState())[index]
          ))
          || (doc.activeElement !== active && doc.activeElement !== doc.body)) return;
          if (active && (!active.isConnected || active.disabled || active.closest('[hidden]'))) {
            const destination = focusTarget?.closest('[hidden]') ? heading : focusTarget;
            destination?.focus();
          }
        };
        restoreFocus();
        queueMicrotask(restoreFocus);
      },
      rejected: (message) => { actionError.textContent = message; actionError.hidden = false; },
    });
  }

  function createRow(id, saved, variantId) {
    const row = element('li', 'item');
    row.dataset.productId = id;
    const media = element('div', 'media');
    const fallback = element('span', 'image-fallback', PRODUCT_IMAGE_UNAVAILABLE_TEXT);
    media.append(fallback);
    const details = element('div', 'details');
    const name = element('h3', 'name');
    const link = element('a', 'product-link');
    name.append(link);
    const description = element('p', 'description');
    const prices = element('dl', 'prices');
    const unit = element('dd', 'unit-price');
    const total = element('dd', 'line-total');
    prices.append(element('dt', 'price-label', 'Unit price'), unit);
    if (!saved) prices.append(element('dt', 'price-label', 'Line total'), total);
    const issues = element('p', 'issues');
    const error = element('p', 'quantity-error');
    error.setAttribute('role', 'alert');
    sequence += 1;
    issues.id = `shopping-cart-issues-${sequence}`;
    error.id = `shopping-cart-error-${sequence}`;
    const notice = element('p', 'price-notice');
    const acknowledge = button('Acknowledge price change', 'acknowledge');
    const controls = element('div', 'controls');
    const decrease = button('-', 'decrease');
    const increase = button('+', 'increase');
    const input = element('input', 'quantity');
    input.type = 'number';
    input.min = '1';
    input.step = '1';
    input.required = true;
    input.setAttribute('aria-describedby', `${issues.id} ${error.id}`);
    controls.append(decrease, input, increase);
    const commands = element('div', 'commands');
    const remove = button('Remove', 'remove');
    const move = button(saved ? 'Move to cart' : 'Save for later', saved ? 'restore' : 'save', saved);
    commands.append(move, remove);
    details.append(name, description, prices, issues, notice, acknowledge);
    if (!saved) details.append(controls, error);
    details.append(commands);
    row.append(media, details);
    const entry = {
      row,
      link,
      description,
      media,
      fallback,
      unit,
      total,
      issues,
      notice,
      acknowledge,
      input,
      decrease,
      increase,
      remove,
      move,
      error,
      current: null,
      imageUrl: null,
    };
    function productName() {
      return entry.current.product?.name ?? entry.link.textContent;
    }
    const key = `${saved ? 'saved' : 'cart'}:${cartIdentity(id, variantId)}`;
    remove.addEventListener('click', () => run(
      key,
      () => (saved ? getCommerceController(doc).removeSavedItem(id, variantId)
        : getCommerceController(doc).removeFromCart(id, variantId)),
      commerceNotice(saved ? 'remove-saved' : 'remove-cart', productName()),
      saved ? savedHeading : heading,
    ));
    move.addEventListener('click', () => run(
      key,
      () => (saved ? getCommerceController(doc).restoreSavedItem(id, variantId)
        : getCommerceController(doc).moveCartItemToSaved(id, variantId)),
      commerceNotice(saved ? 'restore' : 'save', productName()),
      saved ? heading : savedHeading,
    ));
    const acknowledgePrice = () => {
      const price = entry.current.currentPriceMinor;
      return getCommerceController(doc).acknowledgeCartPriceChange(id, price, variantId);
    };
    acknowledge.addEventListener('click', () => run(key, acknowledgePrice, null, input));
    function updateQuantity(value) {
      if (!connected || !block.isConnected) return;
      error.textContent = '';
      actionError.hidden = true;
      actionError.textContent = '';
      interaction.run(key, () => getCommerceController(doc).setCartQuantity(id, value, variantId), {
        notice: { ...commerceNotice('quantity', productName(), value), key },
        returnFocus: () => input,
        committed: () => {
          input.setAttribute('aria-invalid', 'false');
          if (doc.activeElement === entry.increase || doc.activeElement === entry.decrease) {
            input.focus();
          }
        },
        rejected: (message) => {
          input.setAttribute('aria-invalid', 'true');
          error.textContent = message;
        },
      });
    }
    input.addEventListener('change', () => updateQuantity(input.valueAsNumber));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        updateQuantity(input.valueAsNumber);
      }
    });
    function changeQuantity(delta) {
      const line = store.getState().cart.find((value) => (
        cartIdentity(value.productId, value.variantId) === cartIdentity(id, variantId)
      ));
      if (!line) {
        input.setAttribute('aria-invalid', 'true');
        error.textContent = 'This cart item is no longer available. Refresh your cart.';
        return;
      }
      updateQuantity(line.quantity + delta);
    }
    decrease.addEventListener('click', () => changeQuantity(-1));
    increase.addEventListener('click', () => changeQuantity(1));
    return entry;
  }

  function updateRow(line, saved) {
    const key = `${saved ? 'saved' : 'cart'}:${cartIdentity(line.productId, line.variantId)}`;
    if (!rows.has(key)) rows.set(key, createRow(line.productId, saved, line.variantId));
    const entry = rows.get(key);
    entry.current = line;
    const { product } = line;
    const label = line.selectionSummary ? ` - ${line.selectionSummary} (${product.sku})` : '';
    const name = `${product?.name ?? `Unavailable product (${line.productId})`}${label}`;
    entry.link.textContent = name;
    if (product) {
      entry.link.href = buildProductUrl(
        line.productId,
        source,
        resolveCartSku(product, line.variantId)?.id,
      );
    } else entry.link.removeAttribute('href');
    entry.description.textContent = product?.description ?? '';
    const url = product?.image || '';
    if (entry.imageUrl !== url) {
      entry.imageUrl = url;
      entry.media.querySelector('img')?.remove();
      entry.fallback.hidden = false;
      if (url) {
        const image = element('img', 'image');
        image.width = 160;
        image.height = 120;
        image.alt = name;
        image.loading = 'lazy';
        image.addEventListener('load', () => { entry.fallback.hidden = true; }, { once: true });
        image.addEventListener('error', () => { image.remove(); entry.fallback.hidden = false; }, { once: true });
        image.src = url;
        entry.media.append(image);
      }
    }
    const snapshot = pricing?.getSnapshot();
    const amount = saved && product
      ? selectCartUnitPrice(snapshot, line.productId, line.variantId) : line.unitPrice;
    entry.unit.textContent = money(amount);
    entry.total.textContent = money(line.lineTotal);
    let issueText = saved ? '' : line.issues.join(' ');
    if (saved && product?.stock === undefined) issueText = UNKNOWN_STOCK_MESSAGE;
    if (saved && (!product || product.availability === false || product.stock === 0)) {
      issueText = 'Currently unavailable.';
    }
    if (saved && product && !canPurchaseProduct(product)) {
      issueText = 'Purchasing SKU configurations is not available yet.';
    }
    entry.issues.textContent = issueText;
    entry.issues.hidden = !entry.issues.textContent;
    entry.notice.hidden = !line.priceChanged;
    entry.acknowledge.hidden = !line.priceChanged || store.getState().commerce.mode !== 'guest';
    if (line.priceChanged) {
      const original = money({ currency: 'USD', fractionDigits: 2, minorUnits: line.referenceUnitPriceMinor });
      const current = money({ currency: 'USD', fractionDigits: 2, minorUnits: line.currentPriceMinor });
      entry.notice.textContent = `Catalogue price changed from ${original} to ${current} (USD). Current prices are shown.`;
    }
    entry.input.setAttribute('aria-label', `Quantity for ${name}`);
    entry.decrease.setAttribute('aria-label', `Decrease quantity for ${name}`);
    entry.increase.setAttribute('aria-label', `Increase quantity for ${name}`);
    entry.remove.setAttribute('aria-label', `Remove ${name}${saved ? ' from saved items' : ' from cart'}`);
    entry.move.setAttribute('aria-label', `${saved ? 'Move to cart:' : 'Save for later:'} ${name}`);
    const pending = Boolean(interaction?.isPending(key));
    entry.row.setAttribute('aria-busy', String(pending));
    entry.remove.disabled = pending || !line.canRemove;
    entry.move.disabled = pending || (saved ? !line.canRestore : !line.canSave);
    entry.acknowledge.disabled = pending || !line.canChangeQuantity;
    if (!saved) {
      if (doc.activeElement !== entry.input) entry.input.value = String(line.quantity);
      entry.input.min = String(line.minimumQuantity);
      entry.input.disabled = pending || !line.canChangeQuantity;
      entry.decrease.disabled = pending || !line.canChangeQuantity
        || line.quantity <= line.minimumQuantity;
      entry.increase.disabled = pending || !line.canChangeQuantity
        || !product || !canPurchaseProduct(product)
        || selectAddCapacity(store.getState(), product, line.variantId) === 0;
    }
    return entry.row;
  }

  function render(snapshot) {
    if (!connected || !block.isConnected) return;
    const ready = !configurationError && snapshot.status === 'ready';
    const lifecycle = selectCommerceInteractionStatus(snapshot);
    block.setAttribute('aria-busy', String(!configurationError && ['idle', 'loading'].includes(snapshot.status)));
    const view = selectCart(snapshot, pricing?.getSnapshot());
    block.dataset.checkoutEligible = String(ready && view.canCheckout);
    refresh.disabled = Boolean(configurationError) || snapshot.catalogueRefresh.status === 'loading';
    let message = '';
    if (snapshot.catalogueRefresh.status === 'error') {
      message = 'The catalogue could not be verified. Last known prices are shown; '
        + 'checkout is unavailable until you retry.';
    }
    if (snapshot.catalogueRefresh.status === 'loading') message = 'Verifying current prices and stock...';
    if (!ready) message = 'Loading your cart...';
    if (snapshot.status === 'error') message = 'Products could not be loaded. Please retry.';
    if (lifecycle.status) message = commerceMessages[lifecycle.status];
    status.textContent = configurationError || message;
    status.hidden = !status.textContent;
    const persistence = snapshot.commercePersistence;
    const unreadable = ['invalid-data', 'storage-error', 'storage-unavailable'].includes(persistence.readStatus)
      && persistence.writeStatus !== 'success';
    const failed = snapshot.commerce.mode === 'guest'
      && (unreadable || ['invalid-data', 'storage-error', 'storage-unavailable'].includes(persistence.writeStatus));
    warning.hidden = !failed;
    retrySave.hidden = !failed || !ready;
    warning.textContent = unreadable
      ? 'Saved data could not be read. Changes remain in this session. Replacing saved data will discard its previous contents.'
      : 'Changes could not be saved. They may be lost when you leave this page.';
    retrySave.disabled = Boolean(interaction?.isPending('persistence'));
    retrySave.textContent = unreadable ? 'Replace unreadable saved data' : 'Retry saving';
    retrySave.dataset.replace = String(unreadable);
    recover.hidden = !lifecycle.canRecover;
    refreshAccount.hidden = !lifecycle.canRefresh;
    retryMerge.hidden = !lifecycle.canRetryMerge;
    const recovering = Boolean(interaction?.isPending('recovery'));
    [recover, refreshAccount, retryMerge].forEach((control) => {
      control.disabled = recovering;
      control.setAttribute('aria-busy', String(recovering));
    });
    recoveryControls.hidden = !lifecycle.canRecover
      && !lifecycle.canRefresh && !lifecycle.canRetryMerge;
    empty.hidden = !ready || view.lines.length > 0;
    if (continueLink) continueLink.hidden = !ready;
    savedSection.hidden = !ready || view.saved.length === 0;
    const activeKeys = new Set();
    const activeRows = ready ? view.lines.map((line) => {
      activeKeys.add(`cart:${cartIdentity(line.productId, line.variantId)}`);
      return updateRow(line, false);
    }) : [];
    const savedRows = ready ? view.saved.map((line) => {
      activeKeys.add(`saved:${cartIdentity(line.productId, line.variantId)}`);
      return updateRow(line, true);
    }) : [];
    function reconcile(container, elements) {
      [...container.children].forEach((child) => {
        if (!elements.includes(child)) child.remove();
      });
      elements.forEach((child, index) => {
        if (container.children[index] !== child) {
          container.insertBefore(child, container.children[index] ?? null);
        }
      });
    }
    reconcile(list, activeRows);
    reconcile(savedList, savedRows);
    rows.forEach((entry, key) => { if (!activeKeys.has(key)) rows.delete(key); });
  }

  function refreshCatalogue() {
    if (!connected || configurationError) return;
    store.refreshProducts().catch(() => {});
  }
  refresh.addEventListener('click', refreshCatalogue);
  retrySave.addEventListener('click', () => run('persistence', () => getCommerceController(doc).retryCommercePersistence(
    retrySave.dataset.replace === 'true',
  ), null, heading));
  recover.addEventListener('click', () => run(
    'recovery',
    () => getCommerceController(doc).recoverCommerce(),
    null,
    heading,
  ));
  refreshAccount.addEventListener('click', () => run(
    'recovery',
    () => getCommerceController(doc).refreshCommerce(),
    null,
    heading,
  ));
  retryMerge.addEventListener('click', () => run(
    'recovery',
    () => getCommerceController(doc).retryGuestMerge(),
    null,
    heading,
  ));

  function disconnect() {
    connected = false;
    unsubscribe?.();
    unsubscribePrices?.();
    disposeLifecycle?.();
    observer?.disconnect();
    toast?.dispose();
    interaction?.dispose();
  }
  function connect() {
    if (connected) return;
    connected = true;
    toast = createToastNotification(doc, {
      getPosition: () => ({
        placement: desktop.matches ? 'top' : 'bottom',
        offset: desktop.matches
          ? Math.max(0, doc.querySelector('header')?.getBoundingClientRect().bottom ?? 0) : 0,
      }),
    });
    interaction = createCommerceInteraction({
      toast,
      isCurrent: () => connected && block.isConnected,
      getScope: () => commerceInteractionScope(store.getState()),
      changed: () => render(store.getState()),
    });
    try {
      const metadata = readProductSource(doc);
      const expected = cartSourceForPath(doc.location.pathname);
      if (metadata.count !== 1 || !isProductSource(metadata.value)
        || (expected && metadata.value !== expected)) throw new Error('Cart source metadata is missing, invalid or does not match this route.');
      const selection = store.resolveProductSourceSelection();
      if (!selection?.explicit || selection.source !== metadata.value) throw new Error('Cart source does not match the selected catalogue.');
      source = selection.source;
    } catch (error) { configurationError = error.message; }
    pricing = getDiscoveryPricing(block);
    unsubscribe = subscribeCommerceView(render, [
      'status', 'cart', 'savedForLater', 'products', 'catalogueRefresh', 'commercePersistence', 'commerce',
    ]);
    unsubscribePrices = pricing.subscribe(() => render(store.getState()));
    if (!configurationError) {
      disposeLifecycle = registerCommerceLifecycle(doc);
      refreshCatalogue();
    }
    observer = new win.MutationObserver(() => {
      if (!block.isConnected || !block.contains(content)) disconnect();
    });
    observer.observe(doc.body, { childList: true, subtree: true });
  }
  instances.set(block, { content, connect, disconnect });
  connect();
}
