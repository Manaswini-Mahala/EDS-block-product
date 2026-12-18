import * as store from '../../scripts/state/app-state.js';
import {
  cartIdentity, cartPriceKey, selectCart, selectProductCartQuantity,
} from '../../scripts/selectors/cart-selectors.js';
import createCurrencyService from '../../scripts/services/currency-service.js';
import readProductSource from '../../scripts/config/product-source.js';
import { buildProductUrl, cartSourceForPath } from '../../scripts/utils/product-navigation.js';
import { getDiscoveryPricing, registerCommerceLifecycle } from '../../scripts/controllers/product-discovery-context.js';
import createToastNotification from '../../scripts/utils/toast-notification.js';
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
  content.append(toolbar, status, warning, retrySave, actionError, list, empty);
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
  const desktop = win.matchMedia(discoveryDesktopMedia);

  function money(amount) {
    return amount ? currency.formatMoney(amount, locale) : PRODUCT_PRICE_UNAVAILABLE_TEXT;
  }

  function run(action, notification, focusTarget) {
    if (!connected || !block.isConnected) return;
    const active = doc.activeElement;
    actionError.hidden = true;
    actionError.textContent = '';
    try {
      action();
      if (notification) toast.show({ ...notification, returnFocus: () => focusTarget });
      if (active && (!active.isConnected || active.disabled || active.closest('[hidden]'))) {
        const destination = focusTarget?.closest('[hidden]') ? heading : focusTarget;
        destination?.focus();
      }
    } catch (error) {
      actionError.textContent = error.message;
      actionError.hidden = false;
    }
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
    const removeDestination = saved ? 'your saved items' : 'your cart';
    const moveOutcome = saved ? 'moved back to your cart' : 'saved for later';
    remove.addEventListener('click', () => run(() => (saved ? store.removeSavedItem(id, variantId)
      : store.removeFromCart(id, variantId)), {
      type: 'neutral',
      title: 'Item removed',
      message: `${productName()} has been removed from ${removeDestination}.`,
    }, saved ? savedHeading : heading));
    move.addEventListener('click', () => run(
      () => (saved ? store.restoreSavedItem(id, variantId)
        : store.moveCartItemToSaved(id, variantId)),
      {
        title: saved ? 'Moved to cart' : 'Saved for later',
        message: `${productName()} has been ${moveOutcome}.`,
      },
      saved ? heading : savedHeading,
    ));
    acknowledge.addEventListener('click', () => run(
      () => store.acknowledgeCartPriceChange(id, entry.current.currentPriceMinor, variantId),
      null,
      input,
    ));
    function updateQuantity(value) {
      if (!connected || !block.isConnected) return;
      error.textContent = '';
      actionError.hidden = true;
      actionError.textContent = '';
      try {
        store.setCartQuantity(id, value, variantId);
        input.setAttribute('aria-invalid', 'false');
        const result = store.getState();
        const committed = result.cart.find((line) => (
          cartIdentity(line.productId, line.variantId) === cartIdentity(id, variantId)
        ));
        if (!committed) throw new Error('The updated cart item could not be found.');
        toast.show({
          key: `quantity:${cartIdentity(id, variantId)}`,
          title: 'Quantity updated',
          message: `${productName()} quantity updated to ${committed.quantity}.`,
          returnFocus: () => input,
        });
        if (doc.activeElement?.disabled) input.focus();
      } catch (failure) {
        input.setAttribute('aria-invalid', 'true');
        error.textContent = failure.message;
      }
    }
    input.addEventListener('change', () => updateQuantity(input.valueAsNumber));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        updateQuantity(input.valueAsNumber);
      }
    });
    decrease.addEventListener('click', () => updateQuantity(entry.current.quantity - 1));
    increase.addEventListener('click', () => updateQuantity(entry.current.quantity + 1));
    return entry;
  }

  function updateRow(line, saved) {
    const key = `${saved ? 'saved' : 'cart'}:${cartIdentity(line.productId, line.variantId)}`;
    if (!rows.has(key)) rows.set(key, createRow(line.productId, saved, line.variantId));
    const entry = rows.get(key);
    entry.current = line;
    const { product } = line;
    const group = product?.variantGroups?.[0];
    const option = group?.options.find((value) => (
      value.id === (line.variantId ?? group.defaultVariantId)
    ));
    const label = option ? ` - ${group.label}: ${option.label} (${option.sku})` : '';
    const name = `${product?.name ?? `Unavailable product (${line.productId})`}${label}`;
    entry.link.textContent = name;
    if (product) entry.link.href = buildProductUrl(line.productId, source);
    else entry.link.removeAttribute('href');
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
    const priceKey = cartPriceKey(line.productId, line.variantId);
    const amount = saved && snapshot?.status === 'ready' && Object.hasOwn(snapshot.amounts, priceKey)
      ? snapshot.amounts[priceKey] : line.unitPrice;
    entry.unit.textContent = money(amount);
    entry.total.textContent = money(line.lineTotal);
    let issueText = saved ? '' : line.issues.join(' ');
    if (saved && product?.stock === undefined) issueText = UNKNOWN_STOCK_MESSAGE;
    if (saved && (!product || product.availability === false || product.stock === 0)) {
      issueText = 'Currently unavailable.';
    }
    entry.issues.textContent = issueText;
    entry.issues.hidden = !entry.issues.textContent;
    entry.notice.hidden = !line.priceChanged;
    entry.acknowledge.hidden = !line.priceChanged;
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
    if (!saved) {
      if (doc.activeElement !== entry.input) entry.input.value = String(line.quantity);
      entry.decrease.disabled = line.quantity <= 1;
      entry.increase.disabled = !product || product.availability === false
        || selectProductCartQuantity(store.getState().cart, line.productId)
          >= (product.stock ?? Number.MAX_SAFE_INTEGER);
    } else entry.move.disabled = !product || product.availability === false || product.stock === 0;
    return entry.row;
  }

  function render(snapshot) {
    if (!connected || !block.isConnected) return;
    const ready = !configurationError && snapshot.status === 'ready';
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
    status.textContent = configurationError || message;
    status.hidden = !status.textContent;
    const persistence = snapshot.commercePersistence;
    const unreadable = ['invalid-data', 'storage-error', 'storage-unavailable'].includes(persistence.readStatus)
      && persistence.writeStatus !== 'success';
    const failed = unreadable || ['invalid-data', 'storage-error', 'storage-unavailable'].includes(persistence.writeStatus);
    warning.hidden = !failed;
    retrySave.hidden = !failed || !ready;
    warning.textContent = unreadable
      ? 'Saved data could not be read. Changes remain in this session. Replacing saved data will discard its previous contents.'
      : 'Changes could not be saved. They may be lost when you leave this page.';
    retrySave.textContent = unreadable ? 'Replace unreadable saved data' : 'Retry saving';
    retrySave.dataset.replace = String(unreadable);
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
  retrySave.addEventListener('click', () => run(() => store.retryCommercePersistence(
    retrySave.dataset.replace === 'true',
  ), null, heading));

  function disconnect() {
    connected = false;
    unsubscribe?.();
    unsubscribePrices?.();
    disposeLifecycle?.();
    observer?.disconnect();
    toast?.dispose();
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
    unsubscribe = store.subscribe(render);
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
