import getReturnController from '../../scripts/controllers/return-controller.js';
import {
  returnLabels as labels, returnLimits, readReturnRoute, readReturnSettings, returnRequestUrl,
  returnPaths,
} from '../../scripts/config/returns.js';
import { createReturnView, connectReturnView, replaceReturnContent } from '../../scripts/utils/return-view.js';

/** @type {WeakMap<HTMLElement, {content:HTMLElement,destroy():void}>} */
const instances = new WeakMap();
/** @param {HTMLElement} block
 * @param {{controller?:import('../../scripts/models/returns').ReturnController}} [dependencies] */
export default function decorate(block, dependencies = {}) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) return previous;
  previous?.destroy();
  const doc = block.ownerDocument;
  const view = doc.defaultView;
  if (!view) throw new TypeError('Return History requires a window.');
  const win = view;
  let settings;
  const route = readReturnRoute(doc.location.href);
  try {
    settings = readReturnSettings(block, 'history');
    if (!route || route.path !== returnPaths.history) throw new TypeError(labels.configuration);
  } catch {
    block.textContent = labels.configuration; block.setAttribute('role', 'alert'); return undefined;
  }
  const routeId = route?.id ?? null;
  const controller = dependencies.controller ?? getReturnController(doc);
  const ui = createReturnView(doc);
  const lifetime = new win.AbortController();
  const header = ui.node('div', 'return-history-header');
  header.append(
    ui.node('h1', '', settings.heading),
    ui.link(labels.requestReturn, returnRequestUrl()),
  );
  const status = ui.node('p', 'return-view-note'); status.setAttribute('role', 'status');
  const error = ui.node('p', 'return-view-warning'); error.setAttribute('role', 'alert');
  const retry = ui.button(labels.retry, 'retry');
  const layout = ui.node('div', 'return-history-layout');
  const list = ui.node('div', 'return-history-list');
  const detail = ui.node('section', 'return-history-detail');
  detail.setAttribute('aria-label', labels.details);
  layout.append(list, detail);
  block.replaceChildren(
    header,
    ui.node('p', 'return-view-note', settings.description),
    status,
    error,
    retry,
    layout,
  );
  let destroyed = false;
  let ownerKey = '';
  let pageKey = '';
  let pageVersion = 0;
  let listKey = '';
  let detailKey = '';
  let selectedFromRoute = '';
  let previousSelection = '';
  let busy = false;
  let localError = '';
  /** @type {Map<string,import('../../scripts/models/returns').ReturnDetails|null>} */
  const requests = new Map();
  /** @type {Map<string,import('../../scripts/models/returns').ReturnEligibility|null>} */
  const orders = new Map();
  const failed = new Set();
  /** @type {ReturnType<typeof connectReturnView>|undefined} */
  let connection;
  /** @param {string} id @param {import('../../scripts/models/returns').ReturnSnapshot} snapshot */
  function hydrateOrder(id, snapshot) {
    if (orders.has(id)) return;
    orders.set(id, null);
    const version = pageVersion;
    controller.readOrder(id).then((value) => {
      if (!connection?.current(snapshot.owner) || version !== pageVersion) return;
      if (value) orders.set(id, value);
      render(controller.getSnapshot(), true);
    }).catch(() => {
      if (!connection?.current(snapshot.owner) || version !== pageVersion) return;
      failed.add(id); render(controller.getSnapshot(), true);
    });
  }
  /** @param {import('../../scripts/models/returns').ReturnSnapshot} snapshot */
  function history(snapshot) {
    const fragment = doc.createDocumentFragment();
    const { data } = snapshot.history;
    data?.returns.forEach((entry) => {
      const card = ui.node('article', 'return-history-card');
      const select = ui.button(labels.viewDetails, 'select');
      select.classList.add('return-history-select');
      select.prepend(ui.icon('details'));
      select.dataset.id = entry.returnId; select.dataset.control = entry.returnId;
      select.setAttribute('aria-pressed', String(snapshot.selectedReturnId === entry.returnId));
      const cardHeader = ui.node('div', 'return-history-card-header');
      cardHeader.append(
        ui.meta(ui.node('strong', 'return-view-reference', entry.returnReference), 'reference'),
        ui.badge(entry.status),
      );
      const metadata = ui.node('div', 'return-history-metadata');
      metadata.append(ui.meta(ui.time(entry.requestedAt), 'date'));
      card.append(cardHeader, metadata);
      const value = snapshot.details.data?.returnId === entry.returnId
        ? snapshot.details.data : requests.get(entry.returnId);
      if (value) {
        card.append(ui.meta(`Original order: ${value.orderReference}`, 'reference'));
        hydrateOrder(value.orderId, snapshot);
        const order = orders.get(value.orderId);
        value.items.forEach((item) => {
          const row = ui.product(
            order?.products.find((product) => product.lineId === item.lineId),
            item.lineId,
            item.quantity,
          );
          row.classList.add('return-history-product-row');
          const quantity = row.querySelector('.return-view-meta-quantity');
          quantity?.remove();
          const identity = ui.node('div', 'return-history-product-identity');
          identity.append(...Array.from(row.childNodes));
          row.append(identity);
          if (quantity) row.append(quantity);
          const refund = ui.meta(ui.node('strong', '', `${labels.estimated}: ${ui.money(item.refund, item.refund.totalMinor)}`), 'refund');
          row.append(refund); card.append(row);
        });
        if (value.items.length > 1) {
          const total = ui.meta(ui.node('strong', '', `${labels.estimated} (total): ${ui.money(entry.estimatedRefund, entry.estimatedRefund.totalMinor)}`), 'refund');
          total.classList.add('return-history-total-refund'); card.append(total);
        }
        if (!order) {
          card.append(ui.node(
            'p',
            'return-view-note',
            failed.has(value.orderId) ? labels.productsUnavailable : labels.productsLoading,
          ));
        }
      } else {
        const summary = ui.node('div', 'return-history-product-summary');
        summary.append(
          ui.meta(`Quantity: ${entry.quantity}`, 'quantity'),
          ui.meta(ui.node('strong', '', `${labels.estimated}: ${ui.money(entry.estimatedRefund, entry.estimatedRefund.totalMinor)}`), 'refund'),
        );
        card.append(summary);
        card.append(ui.node(
          'p',
          'return-view-note',
          failed.has(entry.returnId) ? labels.productsUnavailable : labels.productsLoading,
        ));
        if (!requests.has(entry.returnId)) {
          requests.set(entry.returnId, null);
          const version = pageVersion;
          controller.readReturn(entry.returnId).then((valueRead) => {
            if (!connection?.current(snapshot.owner) || version !== pageVersion) return;
            if (valueRead) requests.set(entry.returnId, valueRead);
            render(controller.getSnapshot(), true);
          }).catch(() => {
            if (!connection?.current(snapshot.owner) || version !== pageVersion) return;
            failed.add(entry.returnId); render(controller.getSnapshot(), true);
          });
        }
      }
      card.append(select); fragment.append(card);
    });
    if (data?.returns.length) {
      const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
      const pagination = ui.node('nav', 'return-history-pagination');
      pagination.setAttribute('aria-label', 'Return history pagination');
      const before = ui.button(labels.previous, 'previous');
      const after = ui.button(labels.next, 'following');
      before.disabled = busy || data.page <= 1;
      after.disabled = busy || data.page >= pages || data.page >= returnLimits.maximumPage;
      pagination.append(before, ui.node('span', '', `Page ${data.page} of ${pages}`), after);
      if (pages > 1) fragment.append(pagination);
    }
    return fragment;
  }
  /** @param {import('../../scripts/models/returns').ReturnDetails} value
   * @param {import('../../scripts/models/returns').ReturnSnapshot} snapshot */
  function selected(value, snapshot) {
    const fragment = doc.createDocumentFragment();
    hydrateOrder(value.orderId, snapshot);
    const order = orders.get(value.orderId);
    fragment.append(
      ui.meta(ui.node('strong', 'return-view-reference', value.returnReference), 'reference'),
      ui.meta(`Original order: ${value.orderReference}`, 'reference'),
      ui.badge(value.status),
      ui.meta(ui.time(value.requestedAt), 'date'),
    );
    if (value.status === 'rejected') {
      fragment.append(ui.node('p', 'return-view-warning', labels.rejectedMessage));
    }
    value.items.forEach((item) => {
      const row = ui.product(
        order?.products.find((product) => product.lineId === item.lineId),
        item.lineId,
        item.quantity,
      );
      const explanation = ui.node('div');
      explanation.append(ui.meta(ui.reason(item.reason), 'reason'));
      if (item.comment) explanation.append(ui.node('p', '', item.comment));
      row.append(explanation); fragment.append(row);
    });
    if (!order) {
      fragment.append(ui.node(
        'p',
        'return-view-note',
        failed.has(value.orderId) ? labels.productsUnavailable : labels.productsLoading,
      ));
    }
    value.attachments.forEach((item) => fragment.append(
      ui.node('p', 'return-view-note', `${item.name} (${item.kind}, simulated)`),
    ));
    fragment.append(ui.refund(value.estimatedRefund, labels.estimated));
    if (value.approvedRefund) {
      fragment.append(ui.refund(value.approvedRefund, labels.approvedRefund));
    } else fragment.append(ui.node('p', '', `${labels.approvedRefund}: Not approved`));
    if (value.simulatedCompletedRefund) {
      fragment.append(ui.refund(value.simulatedCompletedRefund, labels.completedRefund));
    } else fragment.append(ui.node('p', '', `${labels.completedRefund}: Not completed`));
    fragment.append(ui.tracking(value), ui.node('p', 'return-view-note', labels.simulation));
    return fragment;
  }
  /** @param {import('../../scripts/models/returns').ReturnSnapshot} snapshot
   * @param {boolean} active */
  function render(snapshot, active) {
    if (destroyed) return;
    const owner = active ? snapshot.owner : null;
    const key = owner ? `${owner.customerId}:${owner.epoch}` : '';
    if (key !== ownerKey) {
      ownerKey = key; pageVersion += 1; requests.clear(); orders.clear(); failed.clear();
      listKey = ''; detailKey = ''; pageKey = ''; localError = ''; busy = false;
    }
    const data = owner ? snapshot.history.data : null;
    const signature = JSON.stringify([data?.page, data?.returns]);
    if (pageKey !== signature) {
      pageKey = signature; pageVersion += 1; requests.clear(); orders.clear(); failed.clear();
    }
    const id = owner ? snapshot.selectedReturnId ?? '' : '';
    layout.dataset.selected = String(!!id); detail.hidden = !id;
    status.textContent = '';
    if (!owner) status.textContent = labels.signedOut;
    else if (snapshot.history.status === 'loading') status.textContent = labels.loading;
    else if (data?.returns.length === 0) status.textContent = labels.emptyHistory;
    status.hidden = !status.textContent;
    error.textContent = owner ? localError : ''; error.hidden = !error.textContent;
    retry.hidden = !owner || !(snapshot.history.status === 'error'
      || snapshot.details.status === 'error' || failed.size);
    retry.disabled = busy;
    if (!retry.hidden) { error.textContent = labels.unavailable; error.hidden = false; }
    if (!owner) { list.replaceChildren(); detail.replaceChildren(); previousSelection = ''; return; }
    const listSignature = JSON.stringify([data, [...requests], [...orders], [...failed], id, busy]);
    if (listKey !== listSignature) {
      listKey = listSignature; replaceReturnContent(list, [history(snapshot)]);
    }
    const value = id && snapshot.details.data?.returnId === id ? snapshot.details.data : null;
    const detailSignature = JSON.stringify([id, snapshot.details, [...orders], [...failed]]);
    if (detailKey !== detailSignature) {
      detailKey = detailSignature;
      const close = ui.button('', 'close'); close.dataset.control = 'close-detail';
      close.classList.add('return-history-back');
      close.setAttribute('aria-label', labels.backHistory); close.title = labels.backHistory;
      close.append(ui.icon('back'));
      const title = ui.node('h2', 'ds-focus', labels.details); title.tabIndex = -1;
      const detailHeader = ui.node('div', 'return-history-detail-header');
      detailHeader.append(title, close);
      replaceReturnContent(detail, [detailHeader,
        value ? selected(value, snapshot) : ui.node('p', '', snapshot.details.status === 'loading'
          ? labels.loading : labels.unavailable)]);
      detail.setAttribute('aria-busy', String(snapshot.details.status === 'loading'));
    }
    if (previousSelection !== id) {
      if (id) detail.querySelector('h2')?.focus();
      else {
        const card = Array.from(list.querySelectorAll('button[data-id]'))
          .find((element) => element.getAttribute('data-id') === previousSelection);
        if (card instanceof win.HTMLButtonElement) card.focus();
      }
      previousSelection = id;
    }
    if (routeId && selectedFromRoute !== key && !id) {
      selectedFromRoute = key;
      queueMicrotask(() => {
        if (connection?.current(owner) && !controller.getSnapshot().selectedReturnId) {
          perform(() => controller.selectReturn(routeId));
        }
      });
    }
  }
  /** @param {()=>void|Promise<unknown>} operation */
  async function perform(operation) {
    if (busy || !connection?.current(controller.getSnapshot().owner)) return;
    const { owner } = controller.getSnapshot();
    busy = true; localError = ''; render(controller.getSnapshot(), true);
    try { await operation(); } catch {
      if (connection?.current(owner)) localError = labels.unavailable;
    } finally {
      if (connection?.current(owner)) { busy = false; render(controller.getSnapshot(), true); }
    }
  }
  block.addEventListener('click', (event) => {
    if (!(event.target instanceof win.Element)) return;
    const target = event.target.closest('button[data-action]');
    if (!(target instanceof win.HTMLButtonElement) || target.disabled) return;
    const snapshot = controller.getSnapshot();
    if (target.dataset.action === 'select') {
      perform(() => controller.selectReturn(target.dataset.id ?? null));
    } else if (target.dataset.action === 'close') perform(() => controller.selectReturn(null));
    else if (target.dataset.action === 'retry') {
      pageVersion += 1; requests.clear(); orders.clear(); failed.clear();
      perform(async () => {
        await controller.loadHistory();
        if (connection?.current(snapshot.owner) && snapshot.selectedReturnId) {
          await controller.selectReturn(snapshot.selectedReturnId);
        }
      });
    } else if (['previous', 'following'].includes(target.dataset.action ?? '')) {
      const page = snapshot.history.data;
      if (page) {
        perform(() => controller.loadHistory({
          page: page.page + (target.dataset.action === 'previous' ? -1 : 1), pageSize: page.pageSize,
        }));
      }
    }
  }, { signal: lifetime.signal });
  function destroy() {
    if (destroyed) return;
    destroyed = true; lifetime.abort(); connection?.dispose();
    requests.clear(); orders.clear(); failed.clear(); localError = ''; listKey = ''; detailKey = '';
    if (block.contains(header)) block.replaceChildren();
    instances.delete(block);
  }
  connection = connectReturnView(block, header, controller, render, destroy);
  const instance = { content: header, destroy }; instances.set(block, instance); return instance;
}
