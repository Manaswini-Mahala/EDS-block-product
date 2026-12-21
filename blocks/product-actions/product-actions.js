import { getState } from '../../scripts/state/app-state.js';
import { getCommerceController } from '../../scripts/controllers/commerce-controller.js';
import { selectCommerceReadiness } from '../../scripts/selectors/commerce-selectors.js';
import createCommerceInteraction, {
  commerceInteractionScope, commerceResultSuffix, commerceToastPosition,
} from '../../scripts/utils/commerce-interaction.js';
import createToastNotification from '../../scripts/utils/toast-notification.js';
import { commerceNotice } from '../../scripts/config/commerce.js';
import { UNKNOWN_STOCK_MESSAGE } from '../../scripts/constants/product-constants.js';
import {
  selectAddCapacity, selectProductCartQuantity, canPurchaseProduct,
} from '../../scripts/selectors/cart-selectors.js';
import {
  hasProductDemonstration, productDemonstrationDisclosure, productDetailMessage, watchProductDetail,
} from '../../scripts/utils/product-detail-block.js';

const instances = new WeakMap();
let sequence = 0;

export default function decorate(block) {
  const existing = instances.get(block);
  if (existing && block.contains(existing.content)) {
    existing.lifecycle.connect();
    return;
  }
  existing?.lifecycle.disconnect();
  const doc = block.ownerDocument;
  function element(tag, className, text) {
    const node = doc.createElement(tag);
    node.className = `product-actions-${className}`;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function policyIcon(kind) {
    const drawings = {
      truck: 'M2 5h12v12H2z M14 9h4l4 4v4h-8 M7 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4 M18 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
      shield: 'M12 2l9 4v6c0 5-5 8-9 10-4-2-9-5-9-10V6z',
      return: 'M3 10a9 9 0 1 1 2 8 M3 3v7h7',
    };
    const icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    Object.entries({
      viewBox: '0 0 24 24',
      width: '24',
      height: '24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.7',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
      focusable: 'false',
      class: 'product-actions-policy-icon',
      'data-icon': kind,
    }).forEach(([name, value]) => icon.setAttribute(name, value));
    const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', drawings[kind]);
    icon.append(path);
    return icon;
  }
  const authored = element('div', 'authored');
  authored.append(...block.childNodes);
  const status = element('p', 'status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  const retry = element('button', 'retry', 'Try again');
  retry.type = 'button';
  const content = element('form', 'content');
  content.noValidate = true;
  content.setAttribute('aria-label', 'Product actions');
  const quantity = element('fieldset', 'quantity');
  const controls = element('div', 'quantity-controls');
  const decrease = element('button', 'decrease', '-');
  const increase = element('button', 'increase', '+');
  [decrease, increase].forEach((button, index) => {
    button.type = 'button';
    button.title = index === 0 ? 'Decrease quantity' : 'Increase quantity';
    button.setAttribute('aria-label', button.title);
  });
  const input = element('input', 'input');
  input.classList.add('ds-control');
  input.type = 'number';
  input.min = '1';
  input.step = '1';
  input.required = true;
  input.value = '1';
  input.setAttribute('aria-label', 'Quantity');
  const capacity = element('p', 'capacity');
  const availability = element('p', 'availability');
  availability.setAttribute('role', 'status');
  availability.setAttribute('aria-atomic', 'true');
  const error = element('p', 'error');
  sequence += 1;
  capacity.id = `product-actions-capacity-${sequence}`;
  availability.id = `product-actions-availability-${sequence}`;
  error.id = `product-actions-error-${sequence}`;
  error.setAttribute('role', 'alert');
  error.setAttribute('aria-atomic', 'true');
  input.setAttribute('aria-describedby', `${availability.id} ${capacity.id} ${error.id}`);
  controls.append(decrease, input, increase);
  const quantityLabel = element('legend', 'label', 'Quantity');
  quantityLabel.classList.add('ds-label');
  quantity.append(quantityLabel, controls);
  const commands = element('div', 'commands');
  const add = element('button', 'add', 'Add to cart');
  add.type = 'submit';
  const wishlist = element('button', 'wishlist');
  wishlist.type = 'button';
  const variantNotice = element('p', 'variant-notice');
  variantNotice.setAttribute('role', 'status');
  variantNotice.setAttribute('aria-live', 'polite');
  const cart = element('p', 'cart');
  const feedback = element('p', 'feedback');
  feedback.setAttribute('role', 'status');
  feedback.setAttribute('aria-atomic', 'true');
  commands.append(add, wishlist);
  const policies = element('dl', 'policies');
  policies.setAttribute('aria-label', 'Supplied delivery and policies');
  const policyNotice = element('p', 'policy-notice');
  policyNotice.id = `product-actions-policy-notice-${sequence}`;
  policies.setAttribute('aria-describedby', policyNotice.id);
  content.append(
    quantity,
    availability,
    capacity,
    variantNotice,
    commands,
    cart,
    policies,
    policyNotice,
    error,
    feedback,
  );
  block.replaceChildren(authored, status, retry, content);
  let snapshot;
  let currentProduct;
  let remaining = 0;
  let edited = false;
  let interaction;
  let commandError = '';
  let owner;
  let mode;
  let toast;

  function quantityError() {
    const value = input.valueAsNumber;
    if (!Number.isSafeInteger(value) || value <= 0) return 'Enter a positive whole-number quantity.';
    if (value > remaining) return `You can add ${remaining} more to your cart.`;
    return '';
  }

  function capacityMessage(product) {
    if (!product) return '';
    if (product.availability === false || product.stock === 0) return 'Out of stock.';
    if (remaining === 0) return 'No more can be added to your cart.';
    if (product.stock === undefined) return UNKNOWN_STOCK_MESSAGE;
    return `${remaining} more available to add.`;
  }

  function updateControls() {
    const ready = snapshot?.status === 'ready';
    const active = getState();
    const commerce = selectCommerceReadiness(active);
    const visible = ready && commerce.ready && commerce.mode !== 'blocked';
    const inCart = visible
      ? selectProductCartQuantity(active.cart, snapshot.product.id) : null;
    const product = ready ? snapshot.product : null;
    variantNotice.textContent = ready && snapshot.selectionSummary
      ? `Selected ${snapshot.selectionSummary}` : '';
    variantNotice.hidden = !variantNotice.textContent;
    const purchasable = ready && snapshot.canPurchase;
    remaining = purchasable
      ? selectAddCapacity(snapshot.appState, product, snapshot.selectedSkuId ?? undefined) : 0;
    const adding = Boolean(interaction?.isPending('add'));
    const wishing = Boolean(interaction?.isPending('wishlist'));
    quantity.disabled = !ready || !commerce.canMutate || adding || remaining === 0;
    input.max = String(Math.max(1, remaining));
    const invalid = quantityError();
    input.setAttribute('aria-invalid', String(ready && remaining > 0 && Boolean(invalid)));
    decrease.disabled = !Number.isSafeInteger(input.valueAsNumber) || input.valueAsNumber <= 1;
    increase.disabled = Boolean(invalid) || input.valueAsNumber >= remaining;
    add.disabled = quantity.disabled || Boolean(invalid);
    add.setAttribute('aria-busy', String(adding));
    wishlist.disabled = !ready || !commerce.canMutate || wishing;
    wishlist.setAttribute('aria-busy', String(wishing));
    const selected = visible && active.wishlistIds.includes(product.id);
    wishlist.textContent = selected ? 'Remove from wishlist' : 'Add to wishlist';
    wishlist.setAttribute('aria-pressed', String(selected));
    cart.textContent = inCart === null ? '' : `In cart: ${inCart}`;
    capacity.textContent = ready && !canPurchaseProduct(product)
      ? 'Purchasing SKU configurations is not available yet.' : capacityMessage(product);
    error.textContent = commandError || (edited ? invalid : '');
  }

  function connectInteraction() {
    if (interaction) return;
    toast = createToastNotification(doc, { getPosition: () => commerceToastPosition(doc) });
    interaction = createCommerceInteraction({
      toast,
      isCurrent: () => block.isConnected && block.contains(content),
      getScope: () => commerceInteractionScope(getState()),
      changed: () => updateControls(),
    });
  }

  function render(next) {
    snapshot = next;
    const active = getState().commerce;
    if (owner !== active.owner || mode !== active.mode) {
      feedback.textContent = '';
      commandError = '';
      owner = active.owner;
      mode = active.mode;
    }
    block.dataset.productStatus = snapshot.status;
    block.setAttribute('aria-busy', String(snapshot.status === 'loading'));
    status.textContent = productDetailMessage(snapshot);
    retry.hidden = snapshot.status !== 'loading-error';
    content.hidden = snapshot.status !== 'ready';
    if (snapshot.status === 'ready' && snapshot.product !== currentProduct) {
      const sameProduct = currentProduct?.id === snapshot.product.id;
      currentProduct = snapshot.product;
      if (!sameProduct) {
        input.value = '1';
        edited = false;
        feedback.textContent = '';
      }
      const { product } = snapshot;
      if (product.availability === false || product.stock === 0) {
        availability.textContent = 'Out of stock';
        availability.dataset.availability = 'unavailable';
      } else if (product.stock !== undefined || product.availability === true) {
        availability.textContent = product.stock === undefined ? 'In stock'
          : `In stock (${product.stock} available)`;
        availability.dataset.availability = 'available';
      } else {
        availability.textContent = 'Availability not provided.';
        availability.dataset.availability = 'unknown';
      }
      policies.replaceChildren();
      [['Delivery', product.delivery?.text, 'truck'], ['Warranty', product.warranty, 'shield'],
        ['Return policy', product.returnPolicy, 'return']].forEach(([label, value, icon]) => {
        if (!value?.trim()) return;
        const row = element('div', 'policy');
        const definition = element('dd', 'policy-value');
        definition.append(policyIcon(icon), doc.createTextNode(value));
        const caption = element('dt', 'policy-label', label);
        caption.classList.add('ds-visually-hidden');
        row.append(caption, definition);
        policies.append(row);
      });
      policies.hidden = !policies.children.length;
      policyNotice.hidden = policies.hidden;
      const isDemonstration = hasProductDemonstration(product);
      const policyMessage = isDemonstration ? productDemonstrationDisclosure
        : 'Supplied policy information; not a verified store promise.';
      policyNotice.textContent = policies.hidden ? '' : policyMessage;
      if (isDemonstration && !policies.hidden) {
        policyNotice.dataset.productDisclosure = 'demonstration';
      } else delete policyNotice.dataset.productDisclosure;
    }
    updateControls();
  }

  function changeQuantity(event, difference) {
    if (!block.isConnected || quantity.disabled) return;
    const keyboard = event.detail === 0 && doc.activeElement === event.currentTarget;
    const value = input.valueAsNumber + difference;
    if (!Number.isSafeInteger(value) || value < 1 || value > remaining) return;
    input.value = String(value);
    edited = true;
    feedback.textContent = '';
    updateControls();
    if (keyboard && event.currentTarget.disabled) input.focus();
  }

  input.addEventListener('input', () => {
    commandError = '';
    edited = true;
    feedback.textContent = '';
    updateControls();
  });
  decrease.addEventListener('click', (event) => changeQuantity(event, -1));
  increase.addEventListener('click', (event) => changeQuantity(event, 1));
  content.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!block.isConnected || snapshot?.status !== 'ready') return;
    edited = true;
    updateControls();
    if (!snapshot.canPurchase) {
      error.textContent = !canPurchaseProduct(snapshot.product)
        ? 'Purchasing SKU configurations is not available yet.' : 'This configuration is unavailable.';
      return;
    }
    if (quantityError()) return;
    const value = input.valueAsNumber;
    const focused = doc.activeElement === add || doc.activeElement === input;
    edited = false;
    commandError = '';
    error.textContent = '';
    const { id, name } = snapshot.product;
    interaction.run(
      'add',
      () => getCommerceController(doc).addToCart(id, value, snapshot.selectedSkuId ?? undefined),
      {
        notice: commerceNotice('add', name),
        committed: (result) => {
          feedback.textContent = commerceNotice('add', name).message + commerceResultSuffix(result);
          if (focused && remaining < 1
            && [add, input, doc.body].includes(doc.activeElement)) wishlist.focus();
        },
        rejected: (message) => {
          feedback.textContent = ''; commandError = message; error.textContent = message;
        },
        returnFocus: () => (add.disabled ? wishlist : add),
      },
    );
  });
  wishlist.addEventListener('click', () => {
    if (!block.isConnected || snapshot?.status !== 'ready') return;
    commandError = '';
    error.textContent = '';
    feedback.textContent = '';
    const { id, name } = snapshot.product;
    const selected = !getState().wishlistIds.includes(id);
    const notice = commerceNotice(selected ? 'wishlist-add' : 'wishlist-remove', name);
    interaction.run('wishlist', () => getCommerceController(doc).setWishlistSelected(id, selected), {
      notice,
      committed: () => { feedback.textContent = notice.message; },
      rejected: (message) => {
        feedback.textContent = ''; commandError = message; error.textContent = message;
      },
      returnFocus: () => wishlist,
    });
  });
  const detail = watchProductDetail(block, render, () => {
    interaction?.dispose();
    toast?.dispose();
    interaction = null;
  }, { disclosure: policyNotice });
  const lifecycle = {
    connect() { connectInteraction(); detail.connect(); },
    disconnect() { detail.disconnect(); },
    retry() { return detail.retry(); },
  };
  retry.addEventListener('click', () => lifecycle.retry());
  instances.set(block, { content, lifecycle });
  lifecycle.connect();
}
