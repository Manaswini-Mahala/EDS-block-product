import * as store from '../../scripts/state/app-state.js';
import getOrderContext, { resolveCommerceRoute } from '../../scripts/controllers/order-context.js';
import createCurrencyService from '../../scripts/services/currency-service.js';
import { buildHomepageUrl } from '../../scripts/utils/product-navigation.js';
import checkoutConfig, { shippingMethods } from '../../scripts/config/checkout.js';
import { countries } from '../../scripts/config/countries.js';
import { states, cities } from '../../scripts/config/address-geography.js';

const instances = new WeakMap();
const currency = createCurrencyService();

export default function decorate(block) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) { previous.connect(); return; }
  previous?.disconnect();
  const doc = block.ownerDocument;
  const win = doc.defaultView;
  const route = resolveCommerceRoute(doc);
  const content = doc.createElement('section');
  content.className = 'order-confirmation-content';
  const heading = doc.createElement('h1');
  heading.className = 'order-confirmation-heading';
  heading.textContent = 'Order Confirmation';
  const status = doc.createElement('p');
  status.className = 'order-confirmation-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.tabIndex = -1;
  const details = doc.createElement('div');
  details.className = 'order-confirmation-details';
  const shopping = doc.createElement('a');
  shopping.className = 'order-confirmation-shopping ds-button ds-button-primary';
  shopping.textContent = 'Continue Shopping';
  shopping.hidden = true;
  content.append(heading, status, details, shopping);
  block.replaceChildren(content);
  let connected = false;
  let generation = 0;
  let observer;
  let hide;

  function isCurrent(current) {
    return connected && current === generation && block.isConnected && block.contains(content);
  }

  function unavailable(message) {
    heading.textContent = 'Order Confirmation';
    status.textContent = message;
    status.dataset.state = 'unavailable';
    details.replaceChildren();
    shopping.hidden = true;
  }

  function add(tag, className, value) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function money(value) {
    return currency.formatMoney(value, doc.documentElement.lang || undefined);
  }

  function icon(name) {
    const image = doc.createElement('img');
    image.src = `/icons/${name}.svg`;
    image.alt = '';
    image.width = 24;
    image.height = 24;
    image.className = 'order-confirmation-icon';
    return image;
  }

  function formatDate(value) {
    return new Intl.DateTimeFormat(doc.documentElement.lang || undefined, {
      dateStyle: 'medium', timeStyle: 'short',
    }).format(new Date(value));
  }

  function estimateDelivery(completedAt, shippingMethodId) {
    const method = shippingMethods.find((entry) => entry.id === shippingMethodId);
    if (!method) return 'Estimate unavailable';
    if (method.id === 'same-day') return `Estimate: ${new Intl.DateTimeFormat(doc.documentElement.lang || undefined, { dateStyle: 'medium' }).format(new Date(completedAt))}`;
    const start = method.id === 'express' ? 1 : 3;
    const end = method.id === 'express' ? 2 : 5;
    const date = new Date(completedAt);
    const startDate = new Date(date);
    const endDate = new Date(date);
    startDate.setDate(startDate.getDate() + start);
    endDate.setDate(endDate.getDate() + end);
    const formatter = new Intl.DateTimeFormat(doc.documentElement.lang || undefined, { month: 'short', day: 'numeric' });
    return `Estimated ${formatter.format(startDate)} - ${formatter.format(endDate)} (estimate)`;
  }

  function humanLocation(deliveryDetails) {
    const country = countries.find((entry) => entry.id === deliveryDetails?.country)?.name;
    const state = states.find((entry) => entry.id === deliveryDetails?.state)?.name
      ?? (typeof deliveryDetails?.state === 'string' ? deliveryDetails.state : undefined);
    const city = cities.find((entry) => entry.id === deliveryDetails?.city)?.name
      ?? (typeof deliveryDetails?.city === 'string' ? deliveryDetails.city : undefined);
    return { country: country ?? deliveryDetails?.country ?? '', state: state ?? deliveryDetails?.state ?? '', city: city ?? deliveryDetails?.city ?? '' };
  }

  function render(snapshot, deliveryDetails, contactDetails, cartUpdated) {
    const current = generation;
    const order = snapshot.completedOrder;
    const { appState } = snapshot;
    const statusCopy = {
      cod: 'Order accepted. Payment is due on delivery.',
      card: 'Card Test Mode simulation successful. No money was transferred.',
      upi: 'UPI simulation successful. No money was transferred.',
    }[order.paymentMethod];
    const paymentName = {
      card: 'Credit / Debit Card (Test Mode)',
      upi: 'UPI (Test Mode)',
      cod: 'Cash on Delivery',
    }[order.paymentMethod];
    const statusName = {
      card: 'Simulation successful',
      upi: 'Simulation successful',
      cod: 'Payment due on delivery',
    }[order.paymentMethod];

    heading.hidden = true;
    status.dataset.state = 'confirmed';
    status.textContent = statusCopy;
    status.classList.add('ds-visually-hidden');
    status.hidden = false;

    const success = add('div', 'order-confirmation-success');
    const successMark = add('div', 'order-confirmation-success-mark');
    successMark.setAttribute('aria-hidden', 'true');
    const check = icon('check');
    check.classList.add('order-confirmation-check');
    successMark.append(check);
    ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'].forEach((name) => {
      successMark.append(add('span', `order-confirmation-confetti order-confirmation-confetti-${name}`));
    });
    success.append(
      successMark,
      add('h2', 'order-confirmation-success-heading', 'Order Confirmed!'),
      add('p', 'order-confirmation-success-copy', statusCopy),
    );

    const summary = add('article', 'order-confirmation-summary-card');
    const summaryTitle = add('div', 'order-confirmation-summary-title');
    const packageIcon = icon('package');
    packageIcon.classList.add('order-confirmation-package-icon');
    const summaryCopy = add('div', 'order-confirmation-summary-copy');
    summaryCopy.append(
      add('h2', 'order-confirmation-summary-heading', 'Order Confirmation'),
      add('p', 'order-confirmation-reference', `Order reference: ${order.orderReference}`),
    );
    const copy = add('button', 'order-confirmation-copy', '');
    copy.type = 'button';
    copy.setAttribute('aria-label', 'Copy order ID');
    copy.append(icon('copy'));
    const copyFeedback = add('span', 'order-confirmation-copy-feedback');
    copyFeedback.setAttribute('role', 'status');
    copyFeedback.setAttribute('aria-live', 'polite');
    copy.append(copyFeedback);
    copy.addEventListener('click', async () => {
      try {
        await win.navigator.clipboard.writeText(order.orderReference);
        if (isCurrent(current) && content.contains(copyFeedback)) copyFeedback.textContent = 'Copied';
      } catch {
        if (isCurrent(current) && content.contains(copyFeedback)) copyFeedback.textContent = 'Copy unavailable';
      }
    });
    summaryTitle.append(packageIcon, summaryCopy, copy);

    const completionTime = add('time', 'order-confirmation-completed', formatDate(order.completedAt));
    completionTime.dateTime = order.completedAt;
    const badge = add('span', 'order-confirmation-payment-badge', statusName);
    summary.append(summaryTitle, completionTime, badge);

    const layout = add('div', 'order-confirmation-layout');
    const left = add('article', 'order-confirmation-card order-confirmation-order-card');
    left.id = 'order-confirmation-details';
    const orderHeading = add('div', 'order-confirmation-card-heading');
    orderHeading.append(icon('cart'), add('h2', 'order-confirmation-section-heading', 'Order Details'));
    left.append(orderHeading);

    const itemCount = order.lines.reduce((count, line) => count + line.quantity, 0);
    const items = add('ul', 'order-confirmation-items');
    order.lines.forEach((line) => {
      const product = appState?.products
        ?.find((entry) => entry.id === line.productId);
      const presentationImage = line.image
        ?? product?.image ?? product?.thumbnail ?? '/icons/laptop.svg';
      let specifications = product?.specifications
        ? Object.entries(product.specifications).slice(0, 3)
          .map(([, value]) => value).filter(Boolean)
          .join(' / ')
        : product?.subtitle ?? product?.description ?? 'Store product';
      if (line.variantLabel) specifications = `${line.variantLabel} / SKU: ${line.sku}`;
      const item = add('li', 'order-confirmation-item');
      const image = doc.createElement('img');
      image.className = 'order-confirmation-item-image';
      image.src = presentationImage;
      image.alt = `${line.name} product image`;
      image.addEventListener('error', () => {
        if (!isCurrent(current) || !content.contains(image)) return;
        if (image.src.endsWith('/icons/laptop.svg')) return;
        image.src = '/icons/laptop.svg';
        image.alt = '';
      });
      image.width = 76;
      image.height = 76;
      const copyColumn = add('div', 'order-confirmation-item-copy');
      copyColumn.append(
        add('h3', 'order-confirmation-item-name', line.name),
        add('p', 'order-confirmation-item-spec', specifications),
      );
      const unit = add(
        'p',
        'order-confirmation-item-unit',
        `Qty: ${line.quantity} × ${money(line.unitPrice)}`,
      );
      item.append(
        image,
        copyColumn,
        unit,
        add('strong', 'order-confirmation-item-total', money(line.lineTotal)),
      );
      items.append(item);
    });
    left.append(items);

    const totals = add('dl', 'order-confirmation-totals');
    const subtotalLabel = `Subtotal (${itemCount} ${itemCount === 1 ? 'item' : 'items'})`;
    const shippingLabel = order.displayedTotals.shipping.minorUnits === 0
      ? 'Free' : money(order.displayedTotals.shipping);
    const taxLabel = `Tax (${checkoutConfig.taxBasisPoints / 100}%)`;
    const discountLabel = order.couponCode ? `Discount (${order.couponCode})` : 'Discount';
    const totalLabel = order.paymentMethod === 'cod' ? 'Order Total' : 'Simulated Total';
    const financialRows = [
      [subtotalLabel, money(order.displayedTotals.subtotal)],
      ['Shipping', shippingLabel],
      [discountLabel, money(order.displayedTotals.discount)],
      [taxLabel, money(order.displayedTotals.tax)],
      [totalLabel, money(order.displayedTotals.total)],
    ];
    financialRows.forEach(([label, value], index) => {
      totals.append(
        add('dt', index === 4 ? 'order-confirmation-total-label' : '', label),
        add('dd', index === 4 ? 'order-confirmation-total' : '', value),
      );
    });
    left.append(totals);

    const right = add('aside', 'order-confirmation-right-column');
    const deliveryCard = add('article', 'order-confirmation-card order-confirmation-delivery-card');
    const deliveryHeading = add('div', 'order-confirmation-card-heading');
    deliveryHeading.append(icon('truck'), add('h2', 'order-confirmation-section-heading', 'Delivery Information'));
    deliveryCard.append(deliveryHeading);

    const location = humanLocation(deliveryDetails);
    const ship = add('section', 'order-confirmation-delivery-section');
    ship.append(add('div', 'order-confirmation-delivery-label', 'Ship to'), icon('location'));
    const shipAddress = add('address', 'order-confirmation-delivery-address');
    shipAddress.append(add('strong', '', contactDetails?.fullName || 'Delivery recipient'));
    ['addressLine1', 'addressLine2'].forEach((field) => {
      if (deliveryDetails?.[field]) {
        shipAddress.append(doc.createElement('br'), doc.createTextNode(deliveryDetails[field]));
      }
    });
    const localityText = [location.city, location.state, deliveryDetails?.postalCode].filter(Boolean).join(', ');
    shipAddress.append(
      doc.createElement('br'),
      doc.createTextNode(localityText),
      doc.createElement('br'),
      doc.createTextNode(location.country),
    );
    ship.append(shipAddress);

    const estimate = add('section', 'order-confirmation-delivery-section');
    estimate.append(add('div', 'order-confirmation-delivery-label', 'Estimated Delivery'), icon('calendar'));
    estimate.append(add('p', 'order-confirmation-delivery-value', estimateDelivery(order.completedAt, order.shippingMethodId)));

    const payment = add('section', 'order-confirmation-delivery-section');
    payment.append(add('div', 'order-confirmation-delivery-label', 'Payment Method'), icon('credit-card'));
    payment.append(add('p', 'order-confirmation-delivery-value', paymentName));
    deliveryCard.append(ship, estimate, payment);

    const next = add('article', 'order-confirmation-card order-confirmation-next-card');
    const nextHeading = add('div', 'order-confirmation-card-heading');
    nextHeading.append(icon('package'), add('h2', 'order-confirmation-section-heading', 'What\'s Next?'));
    next.append(
      nextHeading,
      add('p', 'order-confirmation-next-copy', 'Your order details are saved. Track this confirmation from the Order Details section below.'),
    );

    const actions = add('div', 'order-confirmation-actions');
    const view = add('button', 'order-confirmation-view ds-button ds-button-outline', 'View Order Details');
    view.type = 'button';
    view.addEventListener('click', () => left.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    shopping.textContent = 'Continue Shopping';
    shopping.append(icon('arrow-right'));
    actions.append(view, shopping);

    layout.append(left, right);
    right.append(deliveryCard, next, actions);
    details.replaceChildren(success, summary, layout);
    shopping.href = buildHomepageUrl(route.source);
    shopping.hidden = false;

    if (!deliveryDetails) {
      deliveryCard.append(add('p', 'order-confirmation-delivery-status', 'Delivery details are unavailable or no longer associated with this order.'));
    }
    if (!cartUpdated) {
      success.append(add('p', 'order-confirmation-cart-warning', 'Your order is confirmed, but the saved cart could not be updated.'));
    }
  }

  async function load(current) {
    if (!isCurrent(current)) return;
    if (route.status !== 'selected' || route.step !== 'order-confirmation'
      || !route.orderId) {
      unavailable('This order reference is missing or invalid. Return to Payment and try again.');
      return;
    }
    content.setAttribute('aria-busy', 'true');
    status.dataset.state = 'loading';
    status.textContent = 'Checking your order...';
    try {
      const context = getOrderContext(doc);
      const order = await context.getCompletedOrder(route.orderId);
      if (!isCurrent(current)) return;
      if (!order || order.orderId !== route.orderId || order.source !== route.source) {
        unavailable('This order is completed, but its historical order details are unavailable.');
        return;
      }
      const completed = await context.reconcileCompletedOrder(order, () => isCurrent(current));
      const cartUpdated = completed.cart === 'reconciled';
      if (!isCurrent(current)) return;
      let catalogueState = store.getState();
      if (order.lines.some((line) => !line.image
        && !catalogueState.products.some((product) => product.id === line.productId))) {
        await store.refreshProducts();
        catalogueState = store.getState();
      }
      if (!isCurrent(current)) return;
      render(
        { completedOrder: order, appState: catalogueState },
        store.getConfirmedDeliveryDetails(order.orderId),
        store.getConfirmedContactDetails(order.orderId),
        cartUpdated,
      );
    } catch {
      if (isCurrent(current)) {
        unavailable('This order could not be verified. No order confirmation is shown.');
      }
    } finally {
      if (isCurrent(current)) content.setAttribute('aria-busy', 'false');
    }
  }

  function loadOnReturn(event) {
    if (!event.persisted || !connected) return;
    generation += 1;
    load(generation);
  }
  function disconnect() {
    if (!connected) return;
    connected = false;
    generation += 1;
    observer?.disconnect();
    win.removeEventListener('pagehide', hide);
    win.removeEventListener('pageshow', loadOnReturn);
  }
  function connect() {
    if (connected) return;
    connected = true;
    generation += 1;
    load(generation);
    observer = new win.MutationObserver(() => {
      if (!block.isConnected || !block.contains(content)) disconnect();
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    hide = (event) => { if (!event.persisted) disconnect(); };
    win.addEventListener('pagehide', hide);
    win.addEventListener('pageshow', loadOnReturn);
  }
  instances.set(block, { content, connect, disconnect });
  connect();
}
