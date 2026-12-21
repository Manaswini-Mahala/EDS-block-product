import getOrderController from '../../scripts/controllers/order-controller.js';
import {
  readOrderSettings, deliveryStatuses, isDeliveryStatus, orderLabels, orderPolicy,
} from '../../scripts/config/orders.js';
import createCurrencyService from '../../scripts/services/currency-service.js';

/** @type {WeakMap<HTMLElement, {content: HTMLElement, destroy(): void}>} */
const instances = new WeakMap();
let sequence = 0;
/** @param {HTMLElement} block
 * @param {{controller?: import('../../scripts/models/order-history').OrderController}}
 * [dependencies] */
export default function decorate(block, dependencies = {}) {
  const previousInstance = instances.get(block);
  if (previousInstance && block.contains(previousInstance.content)) return previousInstance;
  previousInstance?.destroy();
  const doc = block.ownerDocument;
  const view = doc.defaultView;
  if (!view) throw new TypeError('Order History requires a window.');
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
  let active = true;
  let destroyed = false;
  let lastList = '';
  /** @type {string | null} */
  let previousSelection = null;
  let scroll = 0;
  /** @template {keyof HTMLElementTagNameMap} Tag
   * @param {Tag} tag @param {string} [className] @param {string} [text] */
  const node = (tag, className = '', text = '') => {
    const element = doc.createElement(tag);
    element.className = className; element.textContent = text; return element;
  };
  const heading = node('h1', '', labels.heading);
  const description = node('p', 'order-history-description', labels.description);
  const controls = node('div', 'order-history-controls');
  /** @param {string} text @param {'search'|'date'} type @param {HTMLElement} [parent] */
  function input(text, type, parent = controls) {
    const label = node('label', 'order-history-field');
    label.append(node('span', 'ds-visually-hidden', text));
    const field = doc.createElement('input');
    field.type = type; field.className = 'ds-control'; field.id = `order-filter-${sequence += 1}`;
    label.htmlFor = field.id;
    field.title = text;
    label.append(field); parent.append(label); return field;
  }
  const search = input(labels.search, 'search');
  search.placeholder = labels.searchPlaceholder; search.maxLength = 100;
  search.parentElement?.classList.add('order-history-search');
  /** @param {string} text @param {readonly {value: string, label: string}[]} choices */
  function select(text, choices) {
    const label = node('label', 'order-history-field');
    label.append(node('span', '', text));
    const field = doc.createElement('select'); field.className = 'ds-control';
    field.id = `order-filter-${sequence += 1}`; label.htmlFor = field.id;
    choices.forEach((choice) => {
      const option = doc.createElement('option'); option.value = choice.value;
      option.textContent = choice.label; field.append(option);
    });
    label.append(field); controls.append(label); return field;
  }
  const statusFilter = select(labels.status, [{ value: 'all', label: labels.all },
    ...deliveryStatuses.map((value) => ({ value, label: labels[value] }))]);
  const range = node('fieldset', 'order-history-date-range');
  const rangeFields = node('div', 'order-history-date-fields');
  const timezone = node('p', 'ds-visually-hidden', labels.dateTimezone);
  timezone.id = `order-date-timezone-${sequence += 1}`;
  range.setAttribute('aria-describedby', timezone.id);
  const from = input(labels.from, 'date', rangeFields);
  const separator = node('span', '', '-'); separator.setAttribute('aria-hidden', 'true');
  rangeFields.append(separator);
  const to = input(labels.to, 'date', rangeFields);
  from.setAttribute('aria-describedby', timezone.id);
  to.setAttribute('aria-describedby', timezone.id);
  range.append(node('legend', '', labels.dateRange), rangeFields, timezone);
  controls.append(range);
  const sort = select(labels.sort, [{ value: 'recent', label: labels.recent }, { value: 'oldest', label: labels.oldest }]);
  const count = node('p', 'order-history-count');
  const summary = node('div', 'order-history-summary');
  const sortLabel = sort.parentElement;
  if (sortLabel) {
    sortLabel.classList.add('order-history-sort');
    summary.append(count, sortLabel);
  } else summary.append(count);
  const status = node('p', 'order-history-status'); status.setAttribute('role', 'status');
  const retry = doc.createElement('button'); retry.type = 'button';
  retry.className = 'ds-button ds-button-outline'; retry.textContent = labels.retry;
  const list = node('div', 'order-history-list');
  const pagination = node('nav', 'order-history-pagination');
  pagination.setAttribute('aria-label', labels.pagination);
  const previous = doc.createElement('button'); previous.type = 'button';
  previous.className = 'ds-button ds-button-outline'; previous.textContent = labels.previous;
  const page = node('span');
  const next = doc.createElement('button'); next.type = 'button'; next.className = previous.className;
  next.textContent = labels.next;
  pagination.append(previous, page, next);
  const header = node('div', 'order-history-header');
  const results = node('div', 'order-history-results');
  header.append(heading, description, controls, summary);
  results.append(status, retry, list, pagination);
  block.replaceChildren(header, results);
  /** @param {Partial<import('../../scripts/models/order-history').OrderQuery>} patch */
  function change(patch) {
    try { controller.setQuery(patch); from.setCustomValidity(''); to.setCustomValidity(''); } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      to.setCustomValidity(labels.invalidDates); to.reportValidity();
    }
  }
  search.addEventListener('input', () => { change({ search: search.value }); }, { signal: lifetime.signal });
  from.addEventListener('change', () => { change({ from: from.value, to: to.value }); }, { signal: lifetime.signal });
  to.addEventListener('change', () => { change({ from: from.value, to: to.value }); }, { signal: lifetime.signal });
  sort.addEventListener('change', () => {
    if (sort.value === 'recent' || sort.value === 'oldest') change({ sort: sort.value });
  }, { signal: lifetime.signal });
  statusFilter.addEventListener('change', () => {
    const statusValue = statusFilter.value;
    if (statusValue === 'all' || isDeliveryStatus(statusValue)) {
      change({ status: statusValue });
    }
  }, { signal: lifetime.signal });
  retry.addEventListener('click', () => { controller.load(); }, { signal: lifetime.signal });
  previous.addEventListener('click', () => { change({ page: controller.getSnapshot().query.page - 1 }); }, { signal: lifetime.signal });
  next.addEventListener('click', () => { change({ page: controller.getSnapshot().query.page + 1 }); }, { signal: lifetime.signal });
  /** @param {import('../../scripts/models/order-history').OrderView} snapshot */
  function render(snapshot) {
    if (destroyed) return;
    const authorized = active && !!snapshot.owner;
    search.value = authorized ? snapshot.query.search : '';
    from.value = authorized ? snapshot.query.from : '';
    to.value = authorized ? snapshot.query.to : '';
    sort.value = snapshot.query.sort; statusFilter.value = snapshot.query.status;
    [search, from, to, sort, statusFilter].forEach((field) => { field.disabled = !authorized; });
    const data = authorized ? snapshot.list : null;
    count.textContent = data ? labels.count.replace('{count}', String(data.total)) : '';
    let message = labels.signedOut;
    if (authorized) {
      message = '';
      if (snapshot.status === 'loading') message = labels.loading;
      else if (snapshot.status === 'error') message = labels.error;
      else if (data && !data.orders.length) {
        const filtered = snapshot.query.search.trim() || snapshot.query.status !== 'all'
          || snapshot.query.from || snapshot.query.to || snapshot.query.page > 1;
        message = filtered ? labels.noResults : labels.empty;
      }
    }
    status.textContent = message;
    status.hidden = !status.textContent;
    retry.hidden = !authorized || snapshot.status !== 'error';
    pagination.hidden = !data
      || (data.total <= snapshot.query.pageSize && snapshot.query.page === 1);
    const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
    page.textContent = labels.page.replace('{page}', String(snapshot.query.page))
      .replace('{pages}', String(pages));
    previous.disabled = snapshot.query.page <= 1;
    next.disabled = snapshot.query.page >= pages || snapshot.query.page >= orderPolicy.maximumPage;
    const key = JSON.stringify(data);
    if (key !== lastList) {
      lastList = key; list.replaceChildren();
      data?.orders.forEach((order) => {
        const card = doc.createElement('button'); card.type = 'button';
        card.className = 'order-history-card ds-focus'; card.dataset.orderId = order.orderId;
        const images = node('span', 'order-history-thumbnails');
        order.thumbnails.forEach((item) => {
          if (item.image) {
            const image = doc.createElement('img'); image.src = item.image; image.alt = item.name;
            image.loading = 'lazy'; image.width = 44; image.height = 44;
            image.addEventListener('error', () => { image.remove(); }, { once: true });
            images.append(image);
          } else images.append(node('span', 'order-history-image-missing', item.name.slice(0, 1)));
        });
        if (order.lineCount > order.thumbnails.length) images.append(node('span', 'order-history-extra', `+${order.lineCount - order.thumbnails.length}`));
        const info = node('span', 'order-history-info');
        info.append(
          node('strong', '', order.orderReference),
          node('span', '', dates.format(new Date(order.completedAt))),
          node('span', '', `${order.itemCount} ${order.itemCount === 1 ? 'item' : 'items'} | ${currency.formatMoney(order.total)}`),
        );
        const badges = node('span', 'order-history-badges');
        if (order.returns?.coverage === 'full') {
          badges.append(node('span', 'order-history-payment order-history-returned', labels.returned));
        } else if (order.paymentStatus === 'due_on_delivery') {
          badges.append(node('span', 'order-history-payment', labels.due));
        } else if (order.paymentStatus === 'simulated_paid') {
          const paid = node('span', 'order-history-payment order-history-paid');
          paid.title = labels.paid;
          const icon = node('span', 'order-history-status-icon');
          icon.setAttribute('aria-hidden', 'true');
          paid.append(icon, node('span', '', labels.paidBadge)); badges.append(paid);
        }
        const delivery = node('span', 'order-history-delivery');
        delivery.dataset.status = order.deliveryStatus;
        if (order.deliveryStatus === 'confirmed') {
          const icon = node('span', 'order-history-status-icon');
          icon.setAttribute('aria-hidden', 'true'); delivery.append(icon);
        }
        delivery.append(node('span', '', labels[order.deliveryStatus])); badges.append(delivery);
        const arrow = node('span', 'order-history-chevron'); arrow.setAttribute('aria-hidden', 'true');
        card.append(images, info, arrow, badges);
        card.addEventListener('click', () => {
          scroll = win.scrollY; controller.select(order.orderId);
        }, { signal: lifetime.signal });
        list.append(card);
      });
    }
    Array.from(list.querySelectorAll('button')).forEach((card) => {
      card.setAttribute('aria-pressed', String(card.dataset.orderId === snapshot.selectedId));
    });
    const prior = previousSelection; previousSelection = snapshot.selectedId;
    if (authorized && prior && !snapshot.selectedId) {
      const card = Array.from(list.querySelectorAll('button')).find((item) => item.dataset.orderId === prior);
      const { owner } = snapshot;
      queueMicrotask(() => {
        if (!destroyed && active && controller.getSnapshot().owner === owner
          && !controller.getSnapshot().selectedId) {
          card?.focus(); win.scrollTo?.({ top: scroll });
        }
      });
    }
  }
  const off = controller.subscribe(render);
  const release = controller.acquire();
  win.addEventListener('pagehide', () => { active = false; controller.suspend(); render(controller.getSnapshot()); }, { signal: lifetime.signal });
  win.addEventListener('pageshow', () => { active = true; controller.resume(); render(controller.getSnapshot()); }, { signal: lifetime.signal });
  const observer = new win.MutationObserver(() => { if (!block.isConnected) destroy(); });
  observer.observe(doc, { childList: true, subtree: true });
  function destroy() {
    if (destroyed) return;
    destroyed = true; lifetime.abort(); observer.disconnect(); off(); release();
    if (block.contains(heading)) block.replaceChildren();
    instances.delete(block);
  }
  const instance = { content: heading, destroy }; instances.set(block, instance); return instance;
}
