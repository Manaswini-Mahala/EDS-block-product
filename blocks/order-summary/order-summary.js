import * as store from '../../scripts/state/app-state.js';
import getOrderContext, { resolveCommerceRoute, registerCheckoutSection } from '../../scripts/controllers/order-context.js';
import createCurrencyService from '../../scripts/services/currency-service.js';
import checkoutConfig from '../../scripts/config/checkout.js';
import { buildCartUrl } from '../../scripts/utils/product-navigation.js';
import { cartIdentity } from '../../scripts/selectors/cart-selectors.js';
import createToastNotification from '../../scripts/utils/toast-notification.js';
import { discoveryDesktopMedia } from '../../scripts/config/product-discovery.js';
import { PRODUCT_IMAGE_UNAVAILABLE_TEXT } from '../../scripts/constants/product-constants.js';

const instances = new WeakMap();
const currency = createCurrencyService();
let sequence = 0;

export default function decorate(block) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) { previous.connect(); return; }
  previous?.disconnect();
  const doc = block.ownerDocument;
  const win = doc.defaultView;
  const locale = doc.documentElement.lang || undefined;
  const route = resolveCommerceRoute(doc);
  const checkout = route.status === 'selected' && route.step === 'checkout';
  const payment = route.status === 'selected' && route.step === 'payment';
  const compact = checkout || payment;
  const rows = new Map();
  function element(tag, name, text) {
    const node = doc.createElement(tag);
    node.className = `order-summary-${name}`;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(name, text, primary = false) {
    const node = element('button', name, text);
    node.type = 'button';
    node.classList.add('ds-button', primary ? 'ds-button-primary' : 'ds-button-outline');
    return node;
  }
  sequence += 1;
  const content = element('aside', 'content');
  const heading = element('h2', 'heading', 'Order Summary');
  heading.id = `order-summary-heading-${sequence}`;
  content.setAttribute('aria-labelledby', heading.id);
  block.classList.toggle('compact', compact);
  block.classList.toggle('payment-summary', payment);
  const products = element('ul', 'products');
  function renderProducts(order) {
    const ids = new Set(order.cart.lines.map((line) => (
      cartIdentity(line.productId, line.variantId)
    )));
    rows.forEach((view, id) => {
      if (!ids.has(id)) { view.row.remove(); rows.delete(id); }
    });
    order.cart.lines.forEach((line) => {
      const identity = cartIdentity(line.productId, line.variantId);
      let view = rows.get(identity);
      if (!view) {
        const row = element('li', 'product');
        const media = element('div', 'product-media');
        const fallback = element('span', 'image-fallback', PRODUCT_IMAGE_UNAVAILABLE_TEXT);
        media.append(fallback);
        const details = element('div', 'product-details');
        const name = element('strong', 'product-name');
        const description = element('p', 'product-description');
        const quantity = element('span', 'quantity');
        const amount = element('span', 'line-total');
        const metadata = element('div', 'product-metadata');
        metadata.append(quantity, amount);
        details.append(name, description, metadata);
        row.append(media, details);
        view = {
          row, media, fallback, name, description, quantity, amount, imageUrl: null,
        };
        rows.set(identity, view);
      }
      const { product } = line;
      view.name.textContent = product?.name ?? `Unavailable product (${line.productId})`;
      const group = product?.variantGroups?.[0];
      const option = group?.options.find((value) => (
        value.id === (line.variantId ?? group.defaultVariantId)
      ));
      if (option) view.name.textContent += ` - ${option.label} (${option.sku})`;
      const specifications = Object.entries(product?.specifications ?? {}).slice(0, 2)
        .map(([key, value]) => `${key}: ${value}`).join('. ');
      view.description.textContent = specifications || product?.subtitle?.trim()
        || [product?.brand, product?.category].filter(Boolean).join(' / ')
        || product?.description?.trim() || '';
      view.description.hidden = !view.description.textContent;
      view.quantity.textContent = `Qty ${line.quantity}`;
      view.amount.textContent = line.lineTotal ? currency.formatMoney(line.lineTotal, locale) : '--';
      const imageUrl = product?.image || '';
      if (view.imageUrl !== imageUrl) {
        view.imageUrl = imageUrl;
        view.media.querySelector('img')?.remove();
        view.fallback.hidden = false;
        if (imageUrl) {
          const image = element('img', 'product-image');
          image.width = 80; image.height = 80;
          image.alt = view.name.textContent;
          image.loading = 'lazy';
          const current = view;
          image.addEventListener('load', () => {
            if (current.imageUrl === imageUrl) current.fallback.hidden = true;
          }, { once: true });
          image.addEventListener('error', () => {
            image.remove();
            if (current.imageUrl === imageUrl) current.fallback.hidden = false;
          }, { once: true });
          image.src = imageUrl;
          view.media.append(image);
        }
      }
      products.append(view.row);
    });
  }
  const breakdown = element('dl', 'breakdown');
  const amounts = new Map();
  const labels = new Map();
  ['subtotal', 'discount', 'shipping', 'tax'].forEach((name) => {
    const row = element('div', 'row');
    const label = element('dt', 'label', name[0].toUpperCase() + name.slice(1));
    const amount = element('dd', name, '--');
    labels.set(name, label);
    amounts.set(name, amount);
    row.append(label, amount);
    breakdown.append(row);
  });
  const total = element('div', 'payable');
  const totalAmount = element('strong', 'total', '--');
  total.append(element('span', 'total-label', 'Total Payable'), totalAmount);
  const form = element('form', 'coupon-form');
  const couponLabel = element('label', 'coupon-label', 'Coupon code');
  const input = element('input', 'coupon-input');
  input.id = `order-summary-coupon-${sequence}`;
  input.classList.add('ds-control');
  input.maxLength = 64;
  input.autocomplete = 'off';
  input.spellcheck = false;
  couponLabel.htmlFor = input.id;
  couponLabel.classList.add('ds-label');
  const apply = button('apply', 'Apply', true);
  apply.type = 'submit';
  const controls = element('div', 'coupon-controls');
  controls.append(input, apply);
  const couponStatus = element('p', 'coupon-status');
  couponStatus.id = `order-summary-coupon-status-${sequence}`;
  couponStatus.setAttribute('role', 'status');
  input.setAttribute('aria-describedby', couponStatus.id);
  const remove = button('remove-coupon', 'Remove coupon');
  form.append(couponLabel, controls, couponStatus, remove);
  const warning = element('p', 'warning');
  warning.setAttribute('role', 'status');
  const retry = button('retry-save', 'Retry saving preferences');
  const issues = element('ul', 'issues');
  issues.id = `order-summary-issues-${sequence}`;
  const proceed = button('proceed', checkout ? 'Proceed to Payment' : 'Proceed to Checkout', true);
  proceed.classList.add('ds-button-command');
  proceed.disabled = true;
  proceed.setAttribute('aria-describedby', issues.id);
  const actionStatus = element('p', 'action-status');
  actionStatus.setAttribute('role', 'status');
  actionStatus.setAttribute('aria-live', 'polite');
  const draftWarning = element('p', 'draft-warning');
  draftWarning.setAttribute('role', 'status');
  const retryDraft = button('retry-draft', 'Retry saving checkout details');
  const clearDetails = button('clear-details', 'Clear checkout details');
  if (checkout) {
    const couponInformation = element('div', 'coupon-information');
    couponInformation.append(couponStatus, remove);
    proceed.setAttribute('aria-describedby', issues.id);
    content.append(heading, products, breakdown, total, couponInformation);
    const cartLink = element('a', 'cart-link', 'Return to Cart');
    cartLink.href = buildCartUrl(route.source);
    content.append(warning, retry, draftWarning, retryDraft, clearDetails, issues);
    content.append(actionStatus, proceed, cartLink);
  } else if (payment) {
    content.append(heading, products, breakdown, total, couponStatus, issues);
    const cartLink = element('a', 'cart-link', 'Return to Cart');
    cartLink.href = buildCartUrl(route.source);
    content.append(cartLink);
  } else content.append(heading, breakdown, total, form, warning, retry, issues, proceed);
  if (!compact) content.append(actionStatus);
  block.append(content);
  let connected = false;
  let off;
  let observer;
  let replaceUnreadable = false;
  let registration;
  let resizeObserver;
  let layoutSection;
  let toast;
  let couponAction = 0;
  function layout() {
    if (!compact || !connected) return;
    const section = block.closest('.section');
    const roles = payment ? ['payment', 'delivery-address[data-address-type="billing"]', 'order-summary']
      : ['contact-information', 'delivery-address', 'shipping-method', 'order-summary'];
    const valid = section && roles.every((role) => {
      const matches = doc.querySelectorAll(`main .${role}`);
      return matches.length === 1 && matches[0].parentElement?.parentElement === section;
    });
    if (layoutSection && layoutSection !== section) layoutSection.classList.remove('checkout-layout');
    layoutSection = section;
    section?.classList.toggle('checkout-layout', Boolean(valid));
    section?.classList.toggle('payment-layout', Boolean(valid) && payment);
    const header = doc.querySelector('header .nav-wrapper');
    const clearance = (header?.getBoundingClientRect().height ?? 0) + 16;
    section?.style.setProperty('--checkout-sticky-top', `${clearance}px`);
    const bounds = content.getBoundingClientRect();
    block.parentElement?.classList.toggle('checkout-summary-fits', Boolean(valid)
      && bounds.width > 0 && bounds.height > 0
      && bounds.height <= win.innerHeight - clearance - 16);
  }
  function showError(error) {
    if (connected && block.isConnected) {
      couponStatus.textContent = error.message;
      couponStatus.hidden = false;
      couponStatus.dataset.tone = 'error';
      input.setAttribute('aria-invalid', 'true');
    }
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!connected || !block.isConnected) return;
    couponAction += 1;
    const action = couponAction;
    const previousCode = store.getState().checkout.appliedCoupon?.definition.code;
    const requestedCode = input.value.trim().toUpperCase();
    try {
      Promise.resolve(store.applyCoupon(input.value)).then(() => {
        if (!connected || !block.isConnected || action !== couponAction) return;
        const { appliedCoupon, coupon } = store.getState().checkout;
        const code = appliedCoupon?.definition.code;
        if (coupon.status !== 'valid' || code !== requestedCode || code === previousCode) return;
        toast.show({
          key: 'coupon',
          title: previousCode ? 'Coupon replaced' : 'Coupon applied',
          message: previousCode
            ? `${code} has replaced ${previousCode}.` : `${code} has been applied.`,
          returnFocus: () => input,
        });
      }).catch((error) => {
        if (action === couponAction) showError(error);
      });
    } catch (error) {
      showError(error);
    }
  });
  remove.addEventListener('click', () => {
    if (!connected || !block.isConnected) return;
    couponAction += 1;
    const code = store.getState().checkout.appliedCoupon?.definition.code;
    try {
      store.removeCoupon(); input.value = '';
      if (code && !store.getState().checkout.appliedCoupon) {
        toast.show({
          key: 'coupon',
          type: 'neutral',
          title: 'Coupon removed',
          message: `${code} has been removed.`,
          returnFocus: () => (checkout ? proceed : input),
        });
      }
      if (!checkout) input.focus();
    } catch (error) { showError(error); }
  });
  retry.addEventListener('click', () => {
    if (!connected || !block.isConnected) return;
    try { store.retryCheckoutPersistence(replaceUnreadable); } catch (error) { showError(error); }
  });
  proceed.addEventListener('click', () => {
    if (connected && block.isConnected) {
      if (checkout) getOrderContext(doc).proceedToPayment();
      else if (!payment) getOrderContext(doc).proceedToCheckout();
    }
  });
  retryDraft.addEventListener('click', () => {
    if (connected && block.isConnected) store.retryCheckoutDraft();
  });
  clearDetails.addEventListener('click', () => {
    if (connected && block.isConnected) store.clearCheckoutDetails();
  });
  function render(snapshot) {
    if (!connected || !block.isConnected) return;
    const { appState, order } = snapshot;
    if (!order) {
      content.setAttribute('aria-busy', 'false');
      form.hidden = true;
      warning.textContent = snapshot.route.message || 'This checkout step is not available yet.';
      retry.hidden = true;
      return;
    }
    const preferences = appState.checkout;
    const ready = appState.status === 'ready';
    const pending = preferences.coupon.status === 'pending';
    content.setAttribute('aria-busy', String(!ready || pending || snapshot.checking));
    proceed.disabled = !order.canProceed || snapshot.checking
      || (checkout && (!snapshot.checkout.validationReady || !snapshot.paymentEntry.draftReady));
    proceed.textContent = checkout ? 'Proceed to Payment' : 'Proceed to Checkout';
    if (snapshot.checking) proceed.textContent = 'Checking checkout...';
    actionStatus.textContent = snapshot.navigationMessage || '';
    block.dataset.merchandiseEligible = String(order.merchandiseEligible);
    block.dataset.calculationValid = String(order.calculationValid);
    block.dataset.persistenceReady = String(order.persistenceReady);
    if (compact) {
      const count = order.calculation.itemCount ?? 0;
      heading.textContent = `Order Summary (${count} ${count === 1 ? 'item' : 'items'})`;
      renderProducts(order);
      labels.get('shipping').textContent = order.calculation.shipping?.name ?? 'Shipping';
      labels.get('tax').textContent = `Tax (${checkoutConfig.taxBasisPoints / 100}%)`;
    }
    if (checkout) {
      block.dataset.validationReady = String(snapshot.checkout.validationReady);
      block.dataset.navigationAllowed = String(!proceed.disabled);
      block.dataset.validationStatus = snapshot.validationStatus;
      if (!snapshot.checkout.validationReady && snapshot.validationStatus !== 'idle') {
        actionStatus.textContent = 'Complete the required checkout details to continue.';
      }
      const draft = appState.checkoutDraft;
      const readFailed = ['storage-error', 'storage-unavailable'].includes(draft.readStatus)
        && draft.writeStatus !== 'success';
      const draftFailed = !['idle', 'success'].includes(draft.writeStatus)
        || readFailed;
      retryDraft.hidden = !draftFailed;
      retryDraft.textContent = readFailed
        ? 'Retry loading checkout details' : 'Retry saving checkout details';
      draftWarning.hidden = !draftFailed
        && !['expired', 'partial', 'invalid-data'].includes(draft.readStatus);
      const draftMessages = {
        expired: 'Saved checkout details expired. Current entries remain here.',
        partial: 'Some saved details could not be restored. Review your details.',
      };
      draftWarning.textContent = draftFailed
        ? 'Checkout details could not be saved in this tab. Current details remain available here.'
        : draftMessages[draft.readStatus]
          || 'Saved checkout details could not be restored. Please enter your details again.';
      if (readFailed) {
        draftWarning.textContent = 'Saved checkout details could not be read. Continue entering details or retry.';
      }
      labels.get('shipping').textContent = order.calculation.shipping?.name ?? 'Shipping';
      labels.get('tax').textContent = `Tax (${checkoutConfig.taxBasisPoints / 100}%)`;
    }
    form.hidden = false;
    input.disabled = !ready;
    apply.disabled = !ready || pending || !appState.cart.length;
    const appliedCode = preferences.appliedCoupon?.definition.code;
    remove.hidden = !appliedCode;
    remove.disabled = !ready;
    remove.setAttribute('aria-label', `Remove coupon ${appliedCode ?? ''}`.trim());
    if (doc.activeElement !== input) input.value = preferences.coupon.code ?? appliedCode ?? '';
    let couponMessage = ['valid', 'none'].includes(preferences.coupon.status)
      ? '' : preferences.coupon.message;
    const minimum = preferences.coupon.minimumSubtotalMinor;
    if (minimum !== undefined && snapshot.pricing?.status === 'ready') {
      const threshold = currency.convertMoney({
        currency: 'USD', fractionDigits: 2, minorUnits: minimum,
      }, snapshot.pricing.quote);
      couponMessage += ` Minimum merchandise subtotal: ${currency.formatMoney(threshold, locale)}.`;
    }
    couponStatus.textContent = couponMessage;
    couponStatus.hidden = !couponMessage;
    couponStatus.dataset.tone = ['invalid', 'error'].includes(preferences.coupon.status)
      ? 'error' : 'info';
    input.setAttribute('aria-invalid', String(['invalid', 'error'].includes(preferences.coupon.status)));
    const count = order.calculation.itemCount ?? 0;
    labels.get('subtotal').textContent = `Subtotal (${count} ${checkout && count === 1 ? 'item' : 'items'})`;
    amounts.forEach((node, name) => {
      const amount = order.display?.[name];
      const prefix = name === 'discount' && amount?.minorUnits > 0 ? '-' : '';
      node.textContent = amount ? prefix + currency.formatMoney(amount, locale) : '--';
      if (compact && name === 'shipping' && amount && order.calculation.shipping?.priceMinor === 0) {
        node.textContent = 'Free';
      }
    });
    totalAmount.textContent = order.display ? currency.formatMoney(order.display.total, locale) : '--';
    const diagnostics = preferences.persistence;
    replaceUnreadable = !['empty', 'success', 'idle'].includes(diagnostics.readStatus)
      && diagnostics.writeStatus !== 'success';
    const failed = replaceUnreadable || !['idle', 'success'].includes(diagnostics.writeStatus);
    warning.hidden = !failed;
    retry.hidden = !failed || !ready;
    warning.textContent = replaceUnreadable
      ? 'Checkout preferences could not be read. Replacing them discards the previous preferences. Current selections remain in this session.'
      : 'Checkout preferences could not be saved. They may be lost when you leave this page.';
    retry.textContent = replaceUnreadable ? 'Replace unreadable preferences' : 'Retry saving preferences';
    let reasons = [...order.reasons];
    if (checkout) reasons = snapshot.attempted ? snapshot.checkout.reasons : order.reasons;
    issues.replaceChildren(...reasons.map((message) => element('li', 'issue', message)));
    if (doc.activeElement === apply && apply.disabled) input.focus();
    layout();
  }
  function disconnect() {
    connected = false;
    couponAction += 1;
    toast?.dispose();
    off?.();
    observer?.disconnect();
    registration?.dispose();
    resizeObserver?.disconnect();
    win.removeEventListener('resize', layout);
    layoutSection?.classList.remove('checkout-layout');
  }
  function connect() {
    if (connected) return;
    connected = true;
    toast = createToastNotification(doc, {
      getPosition: () => {
        const desktop = win.matchMedia(discoveryDesktopMedia).matches;
        return {
          placement: desktop ? 'top' : 'bottom',
          offset: desktop
            ? Math.max(0, doc.querySelector('header')?.getBoundingClientRect().bottom ?? 0) : 0,
        };
      },
    });
    registration = registerCheckoutSection(block, 'summary');
    registration.update('ready');
    if (compact && win.ResizeObserver) {
      resizeObserver = new win.ResizeObserver(layout);
      resizeObserver.observe(content);
      const header = doc.querySelector('header');
      if (header) resizeObserver.observe(header);
      win.addEventListener('resize', layout);
    }
    off = getOrderContext(doc).subscribe(render);
    observer = new win.MutationObserver(() => {
      if (!block.isConnected || !block.contains(content)) disconnect();
    });
    observer.observe(doc.body, { childList: true, subtree: true });
  }
  instances.set(block, { content, connect, disconnect });
  connect();
}
