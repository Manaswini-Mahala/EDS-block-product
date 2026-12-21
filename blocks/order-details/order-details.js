import getOrderController from '../../scripts/controllers/order-controller.js';
import { readOrderSettings, orderLabels } from '../../scripts/config/orders.js';
import createCurrencyService from '../../scripts/services/currency-service.js';
import { commerceToastPosition } from '../../scripts/utils/commerce-interaction.js';

/** @typedef {Parameters<import('../../scripts/utils/commerce-interaction').default>[0]['toast']
 * & {dispose(): void}} Notification */
/** @type {WeakMap<HTMLElement, {content: HTMLElement, destroy(): void}>} */
const instances = new WeakMap();
/** @param {HTMLElement} block
 * @param {{controller?: import('../../scripts/models/order-history').OrderController,
 * notification?: Notification}} [dependencies] */
export default function decorate(block, dependencies = {}) {
  const previousInstance = instances.get(block);
  if (previousInstance && block.contains(previousInstance.content)) return previousInstance;
  previousInstance?.destroy();
  const doc = block.ownerDocument;
  const view = doc.defaultView;
  if (!view) throw new TypeError('Order Details requires a window.');
  const win = view;
  /** @type {ReturnType<typeof readOrderSettings>} */
  let labels;
  try { labels = readOrderSettings(block); } catch {
    block.textContent = orderLabels.configuration; block.setAttribute('role', 'alert'); return undefined;
  }
  const controller = dependencies.controller ?? getOrderController(doc);
  const currency = createCurrencyService();
  const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const lifetime = new win.AbortController();
  let active = true; let destroyed = false;
  /** @type {{notification?: Notification}} */
  let { notification } = dependencies;
  let lastDetail = '';
  /** @type {string | null} */
  let lastSelection = null;
  /** @template {keyof HTMLElementTagNameMap} Tag
   * @param {Tag} tag @param {string} [className] @param {string} [text] */
  const node = (tag, className = '', text = '') => {
    const element = doc.createElement(tag);
    element.className = className; element.textContent = text; return element;
  };
  const header = node('div', 'order-details-header');
  const heading = node('h2', 'ds-focus', labels.details); heading.tabIndex = -1;
  /** @param {string} text @param {string} className @param {() => void} action */
  function button(text, className, action) {
    const element = doc.createElement('button'); element.type = 'button';
    element.className = `ds-button ds-button-outline ${className}`; element.textContent = text;
    element.addEventListener('click', action, { signal: lifetime.signal }); return element;
  }
  const close = button(labels.close, 'order-details-close', () => { controller.select(null); });
  close.textContent = ''; close.setAttribute('aria-label', labels.close); close.title = labels.close;
  const closeIcon = node('span', 'order-details-close-icon');
  closeIcon.setAttribute('aria-hidden', 'true'); close.append(closeIcon);
  const back = button(labels.back, 'order-details-back', () => { controller.select(null); });
  const buy = button(labels.buy, 'order-details-buy', () => { buyAgain(); });
  const cartIcon = node('span', 'order-details-cart-icon');
  cartIcon.setAttribute('aria-hidden', 'true'); buy.prepend(cartIcon);
  header.append(heading, buy, close);
  const status = node('p', 'order-details-status'); status.setAttribute('role', 'status');
  const retry = button(labels.retry, '', () => { controller.retryDetail(); });
  const feedback = node('p', 'order-details-feedback'); feedback.setAttribute('aria-live', 'off'); feedback.hidden = true;
  const content = node('div', 'order-details-content');
  block.replaceChildren(back, header, status, retry, feedback, content);
  /** @param {import('../../scripts/models/order-history').OrderView} before */
  function current(before) {
    const now = controller.getSnapshot();
    return active && !destroyed && block.isConnected && !!before.owner
      && now.owner?.customerId === before.owner.customerId && now.owner.epoch === before.owner.epoch
      && now.selectedId === before.selectedId;
  }
  async function buyAgain() {
    const before = controller.getSnapshot();
    if (!current(before) || buy.disabled) return;
    const result = await controller.buyAgain();
    if (!result || result.retired || !current(before)) return;
    const messages = [];
    if (result.added) messages.push(labels.buySuccess.replace('{count}', String(result.added)));
    if (result.unavailable.length) messages.push(labels.buyUnavailable + result.unavailable.join(', '));
    if (result.refreshFailed) messages.push(labels.buyRefresh);
    else if (result.stopped) messages.push(labels.buyStopped);
    if (!messages.length) messages.push(labels.buyError);
    const message = messages.join(' ');
    const partial = result.stopped || result.unavailable.length > 0 || !result.added;
    feedback.textContent = partial ? message : ''; feedback.hidden = !partial;
    try {
      if (!notification) {
        const module = await import(new URL('../../scripts/utils/toast-notification.js', import.meta.url).href);
        if (!current(before)) return;
        if (typeof module.default !== 'function') throw new TypeError('Invalid notification module.');
        const component = module.default(doc, { getPosition: () => commerceToastPosition(doc) });
        if (typeof component.show !== 'function' || typeof component.dispose !== 'function') {
          throw new TypeError('Invalid notification component.');
        }
        notification = component;
      }
      if (current(before) && notification) {
        notification.show({ title: labels.buy, message, type: partial ? 'neutral' : 'success' });
      }
    } catch {
      console.error('ORDER_NOTIFICATION_UNAVAILABLE');
      if (current(before)) {
        feedback.textContent = message; feedback.hidden = false; feedback.setAttribute('aria-live', 'polite');
      }
    }
  }
  /** @param {import('../../scripts/models/order-history').OrderView} snapshot */
  function render(snapshot) {
    if (destroyed) return;
    const previousSelection = lastSelection;
    const selected = active && !!snapshot.owner && !!snapshot.selectedId;
    block.hidden = !selected; block.dataset.selected = String(selected);
    buy.disabled = !selected || snapshot.buying || !controller.canBuyAgain();
    buy.setAttribute('aria-busy', String(snapshot.buying));
    let message = '';
    if (snapshot.detailStatus === 'loading') message = labels.loading;
    else if (snapshot.detailStatus === 'error') message = labels.error;
    status.textContent = message;
    status.hidden = !selected || !status.textContent;
    retry.hidden = !selected || snapshot.detailStatus !== 'error';
    const detail = selected ? snapshot.detail : null;
    const key = JSON.stringify(detail);
    if (lastDetail !== key) {
      lastDetail = key; content.replaceChildren(); feedback.textContent = ''; feedback.hidden = true;
      if (detail) {
        const { order, delivery } = detail;
        content.append(
          node('h3', '', order.orderReference),
          node('p', 'order-details-date', dates.format(new Date(order.completedAt))),
        );
        const tracking = node('section', 'order-details-tracking');
        tracking.append(node('h3', '', labels.tracking));
        const timeline = node('ol', 'order-details-timeline');
        const milestones = /** @type {const} */ (['confirmed', 'processing', 'out_for_delivery', 'delivered']);
        const progress = milestones.findIndex((value) => value === delivery.status);
        milestones.forEach((value, index) => {
          const event = delivery.events.find((entry) => entry.status === value);
          const item = node('li', '', labels[value]);
          const marker = node('span', 'order-details-marker');
          const icon = node(
            'span',
            `order-details-milestone-icon milestone-${value.replaceAll('_', '-')}`,
          );
          marker.setAttribute('aria-hidden', 'true'); marker.append(icon); item.prepend(marker);
          item.dataset.reached = String(!!event || (progress >= 0 && index <= progress));
          if (value === delivery.status) item.setAttribute('aria-current', 'step');
          if (event) {
            const time = node('time', '', dates.format(new Date(event.recordedAt)));
            time.dateTime = new Date(event.recordedAt).toISOString(); item.append(time);
          }
          timeline.append(item);
        });
        tracking.append(timeline);
        if (delivery.status === 'cancelled' || delivery.status === 'returned') {
          tracking.prepend(node('p', 'order-details-terminal-status', labels[delivery.status]));
          const event = [...delivery.events].reverse()
            .find((entry) => entry.status === delivery.status);
          if (event) tracking.append(node('time', '', dates.format(new Date(event.recordedAt))));
        }
        const quantity = order.lines.reduce((sum, line) => sum + line.quantity, 0);
        content.append(tracking, node('h3', '', `${labels.items} (${quantity})`));
        order.lines.forEach((line) => {
          const row = node('article', 'order-details-item');
          if (line.image) {
            const image = doc.createElement('img'); image.src = line.image; image.alt = line.name;
            image.width = 64; image.height = 64; image.loading = 'lazy';
            image.addEventListener('error', () => { image.remove(); }, { once: true }); row.append(image);
          }
          const info = node('div', 'order-details-item-info'); info.append(node('strong', '', line.name));
          if (line.variantLabel) info.append(node('span', '', line.variantLabel));
          info.append(node('span', '', `${currency.formatMoney(line.unitPrice)} each`));
          row.append(
            info,
            node('span', 'order-details-quantity', `Qty: ${line.quantity}`),
            node('strong', 'order-details-line-total', currency.formatMoney(line.lineTotal)),
          );
          content.append(row);
        });
        const information = node('div', 'order-details-information');
        const address = order.fulfillment.deliveryAddress;
        const deliveryInfo = node('section', 'order-details-delivery-info');
        const addressLines = node('div', 'order-details-address');
        const recipient = node('p', 'order-details-recipient');
        recipient.append(node('strong', '', order.fulfillment.recipientName));
        addressLines.append(recipient);
        [
          address.line1, address.line2,
          [address.city, address.region].filter(Boolean).join(', '),
          [address.postalCode, address.countryCode].filter(Boolean).join(', '),
        ].filter(Boolean).forEach((line) => { addressLines.append(node('p', '', line)); });
        deliveryInfo.append(node('h3', '', labels.delivery), addressLines);
        const payment = node('section', 'order-details-payment-info');
        const paymentContent = node('div', 'order-details-payment-content');
        const fullyReturned = detail.returns?.coverage === 'full';
        let paymentLabel = order.paymentStatus === 'due_on_delivery' ? labels.due : labels.paidBadge;
        if (fullyReturned) paymentLabel = labels.returned;
        const paymentStatus = node(
          'span',
          'order-details-payment-status',
          paymentLabel,
        );
        paymentStatus.dataset.paid = String(!fullyReturned && order.paymentStatus === 'simulated_paid');
        if (!fullyReturned && order.paymentStatus === 'simulated_paid') paymentStatus.title = labels.paid;
        paymentContent.append(node('p', '', labels[order.paymentMethod]), paymentStatus);
        payment.append(node('h3', '', labels.payment), paymentContent);
        information.append(deliveryInfo, payment);
        const total = node('div', 'order-details-total');
        total.append(node('strong', '', labels.total), node('strong', '', currency.formatMoney(order.displayedTotals.total)));
        content.append(information, total);
      }
    }
    if (snapshot.selectedId !== lastSelection) {
      lastSelection = snapshot.selectedId;
      if (selected) {
        const separate = win.getComputedStyle
          ? win.getComputedStyle(back).display !== 'none'
          : win.matchMedia?.('(max-width: 899px)').matches;
        if (separate) back.focus(); else heading.focus();
      }
    }
    if (!selected) {
      feedback.textContent = ''; feedback.hidden = true;
      if (previousSelection) { notification?.dispose(); notification = undefined; }
    }
  }
  const off = controller.subscribe(render); const release = controller.acquire();
  win.addEventListener('pagehide', () => { active = false; controller.suspend(); render(controller.getSnapshot()); }, { signal: lifetime.signal });
  win.addEventListener('pageshow', () => { active = true; controller.resume(); render(controller.getSnapshot()); }, { signal: lifetime.signal });
  const observer = new win.MutationObserver(() => { if (!block.isConnected) destroy(); });
  observer.observe(doc, { childList: true, subtree: true });
  function destroy() {
    if (destroyed) return;
    destroyed = true; lifetime.abort(); observer.disconnect(); off(); release();
    notification?.dispose();
    if (block.contains(header)) block.replaceChildren();
    block.hidden = true; block.dataset.selected = 'false';
    instances.delete(block);
  }
  const instance = { content: header, destroy }; instances.set(block, instance); return instance;
}
