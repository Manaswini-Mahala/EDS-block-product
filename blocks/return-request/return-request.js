import getReturnController from '../../scripts/controllers/return-controller.js';
import {
  returnLabels as labels, returnLimits, returnSteps, readReturnRoute, readReturnSettings,
  returnHistoryUrl, returnPaths,
} from '../../scripts/config/returns.js';
import { selectReturnNavigation, selectReturnedProducts } from '../../scripts/selectors/return-selectors.js';
import { createReturnView, connectReturnView, replaceReturnContent } from '../../scripts/utils/return-view.js';

/** @type {WeakMap<HTMLElement, {content:HTMLElement,destroy():void}>} */
const instances = new WeakMap();
let sequence = 0;
/** @param {HTMLElement} block
 * @param {{controller?:import('../../scripts/models/returns').ReturnController}} [dependencies] */
export default function decorate(block, dependencies = {}) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) return previous;
  previous?.destroy();
  const doc = block.ownerDocument;
  const view = doc.defaultView;
  if (!view) throw new TypeError('Return Request requires a window.');
  const win = view;
  let settings;
  const route = readReturnRoute(doc.location.href);
  try {
    settings = readReturnSettings(block, 'request');
    if (!route || route.path !== returnPaths.request) throw new TypeError(labels.configuration);
  } catch {
    block.textContent = labels.configuration; block.setAttribute('role', 'alert'); return undefined;
  }
  const routeId = route?.id ?? null;
  const controller = dependencies.controller ?? getReturnController(doc);
  const ui = createReturnView(doc);
  const lifetime = new win.AbortController();
  const heading = ui.node('h1', '', settings.heading);
  const progress = ui.node('ol', 'return-request-progress');
  progress.setAttribute('aria-label', 'Return request progress');
  const notice = ui.node('p', 'return-view-note', labels.simulation);
  const outcome = ui.node('section', 'return-request-outcome');
  outcome.setAttribute('aria-live', 'polite');
  const status = ui.node('p', 'return-request-status');
  status.setAttribute('role', 'status');
  const error = ui.node('p', 'return-view-warning'); error.setAttribute('role', 'alert');
  const form = ui.node('form', 'return-request-form');
  const panel = ui.node('div', 'return-request-panel');
  const stepHeading = ui.node('h2', 'ds-focus'); stepHeading.tabIndex = -1;
  const content = ui.node('div', 'return-request-content');
  panel.append(stepHeading, content);
  const actions = ui.node('div', 'return-request-actions');
  const back = ui.button(labels.back, 'back');
  const next = ui.button(labels.continue, 'next', true);
  const submit = ui.button(labels.submit, 'submit', true);
  actions.append(ui.link('Cancel', returnHistoryUrl()), back, next, submit);
  form.append(panel, actions);
  const retry = ui.button(labels.retry, 'retry');
  block.replaceChildren(
    heading,
    ui.node('p', 'return-view-note', settings.description),
    progress,
    notice,
    status,
    error,
    outcome,
    retry,
    form,
  );
  let destroyed = false;
  let pending = false;
  let ownerKey = '';
  let panelKey = '';
  let pageKey = '';
  let pageVersion = 0;
  let selectedFromRoute = '';
  let localError = '';
  let previousStep = '';
  const invalidFields = new Set();
  /** @type {Map<string,import('../../scripts/models/returns').ReturnEligibility|null>} */
  const presentations = new Map();
  const presentationErrors = new Set();
  /** @type {ReturnType<typeof connectReturnView>|undefined} */
  let connection;
  /** @param {string} label @param {HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement} field */
  function fieldLabel(label, field) {
    const element = ui.node('label', 'return-request-field');
    field.id = `return-field-${sequence += 1}`;
    element.htmlFor = field.id;
    const title = ui.node('span', 'return-view-icon-heading', label);
    if (field.dataset.kind === 'reason' || field.dataset.kind === 'quantity') {
      title.prepend(ui.icon(field.dataset.kind));
    }
    element.append(title, field); return element;
  }
  /** @param {import('../../scripts/models/returns').ReturnSnapshot} snapshot */
  function orders(snapshot) {
    const fragment = doc.createDocumentFragment();
    const { data } = snapshot.eligibleOrders;
    data?.orders.forEach((order) => {
      const card = ui.button(order.orderReference, 'order');
      card.className = 'return-request-order ds-focus'; card.dataset.id = order.orderId;
      card.setAttribute('aria-label', `Select order ${order.orderReference}`);
      card.setAttribute('aria-pressed', String(snapshot.draft.orderId === order.orderId));
      card.replaceChildren(
        ui.meta(ui.node('strong', 'return-view-reference', order.orderReference), 'reference'),
        ui.node('span', 'return-view-badge', 'Delivered'),
        ui.meta(ui.time(order.deliveredAt), 'date'),
        ui.meta(`${order.remainingQuantity} ${order.remainingQuantity === 1 ? 'item' : 'items'} remaining`, 'quantity'),
      );
      const deadline = ui.node('span', '', 'Eligible until ');
      deadline.append(ui.time(order.eligibleUntil));
      card.append(ui.meta(deadline, 'date'));
      const historical = snapshot.selectedOrder.data?.orderId === order.orderId
        ? snapshot.selectedOrder.data : presentations.get(order.orderId);
      if (historical) {
        historical.products.forEach((product) => card.append(
          ui.product(product, product.lineId, product.purchasedQuantity),
        ));
      } else {
        card.append(ui.node(
          'span',
          'return-view-note',
          presentationErrors.has(order.orderId)
            ? labels.productsUnavailable : labels.productsLoading,
        ));
      }
      fragment.append(card);
      if (!historical && !presentations.has(order.orderId)) {
        presentations.set(order.orderId, null);
        const version = pageVersion;
        controller.readOrder(order.orderId).then((value) => {
          if (!connection?.current(snapshot.owner) || version !== pageVersion) return;
          if (value) presentations.set(order.orderId, value);
          render(controller.getSnapshot(), true);
        }).catch(() => {
          if (!connection?.current(snapshot.owner) || version !== pageVersion) return;
          presentationErrors.add(order.orderId); render(controller.getSnapshot(), true);
        });
      }
    });
    if (data?.orders.length) {
      const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
      const pagination = ui.node('nav', 'return-request-pagination');
      pagination.setAttribute('aria-label', 'Eligible order pagination');
      const before = ui.button(labels.previous, 'previous');
      const after = ui.button(labels.next, 'following');
      before.disabled = data.page <= 1;
      after.disabled = data.page >= pages || data.page >= returnLimits.maximumPage;
      pagination.append(before, ui.node('span', '', `Page ${data.page} of ${pages}`), after);
      if (pages > 1) fragment.append(pagination);
    }
    return fragment;
  }
  /** @param {import('../../scripts/models/returns').ReturnSnapshot} snapshot */
  function products(snapshot) {
    const fragment = doc.createDocumentFragment();
    snapshot.selectedOrder.data?.products.forEach((product) => {
      const selected = snapshot.draft.items.find((item) => item.lineId === product.lineId);
      const row = ui.product(product, product.lineId, product.purchasedQuantity);
      const check = ui.node('input'); check.type = 'checkbox';
      check.dataset.control = `select:${product.lineId}`; check.dataset.line = product.lineId;
      check.dataset.kind = 'select'; check.checked = !!selected;
      check.disabled = !product.remainingQuantity || !snapshot.selectedOrder.data?.eligible;
      row.prepend(fieldLabel(`Return ${product.name}`, check));
      const quantity = ui.node('input', 'ds-control'); quantity.type = 'number';
      quantity.min = '1'; quantity.max = String(product.remainingQuantity); quantity.step = '1';
      quantity.value = String(selected?.quantity ?? 1); quantity.disabled = !selected;
      quantity.dataset.control = `quantity:${product.lineId}`; quantity.dataset.line = product.lineId;
      quantity.dataset.kind = 'quantity'; quantity.required = true;
      row.append(fieldLabel(`Return quantity (${product.remainingQuantity} remaining)`, quantity));
      fragment.append(row);
    });
    return fragment;
  }
  /** @param {import('../../scripts/models/returns').ReturnSnapshot} snapshot */
  function details(snapshot) {
    const fragment = doc.createDocumentFragment();
    selectReturnedProducts(snapshot).forEach((item) => {
      const section = ui.node('section', 'return-request-item-details');
      section.append(ui.product(item.product ?? undefined, item.lineId, item.quantity));
      const reason = ui.node('select', 'ds-control');
      reason.required = true; reason.dataset.line = item.lineId; reason.dataset.kind = 'reason';
      reason.dataset.control = `reason:${item.lineId}`;
      const placeholder = ui.node('option', '', 'Select a return reason');
      placeholder.value = ''; placeholder.disabled = true; placeholder.selected = !item.reason;
      reason.append(placeholder);
      snapshot.selectedOrder.data?.reasons.forEach((value) => {
        const option = ui.node('option', '', ui.reason(value)); option.value = value;
        option.selected = value === item.reason;
        reason.append(option);
      });
      section.append(fieldLabel('Return reason', reason));
      if (item.reason) {
        const comment = ui.node('textarea', 'ds-control');
        comment.maxLength = returnLimits.maximumCommentLength; comment.value = item.comment ?? '';
        comment.dataset.line = item.lineId; comment.dataset.kind = 'comment';
        comment.dataset.control = `comment:${item.lineId}`;
        section.append(fieldLabel(labels.comment, comment));
      }
      fragment.append(section);
    });
    const attachments = ui.node('section', 'return-request-attachments');
    attachments.append(
      ui.node('h3', '', 'Attachment descriptors'),
      ui.node('p', 'return-view-note', labels.attachments),
    );
    snapshot.draft.attachments.forEach((attachment, index) => {
      const remove = ui.button('Remove descriptor', 'remove-attachment');
      remove.dataset.index = String(index);
      attachments.append(ui.node('p', '', `${attachment.name} (${attachment.kind}, simulated)`), remove);
    });
    if (snapshot.draft.attachments.length < returnLimits.maximumAttachments) {
      const name = ui.node('input', 'ds-control'); name.type = 'text'; name.maxLength = 100;
      name.dataset.control = 'attachment-name';
      const kind = ui.node('select', 'ds-control'); kind.dataset.control = 'attachment-kind';
      ['image', 'document'].forEach((value) => {
        const option = ui.node('option', '', ui.reason(value)); option.value = value; kind.append(option);
      });
      attachments.append(
        fieldLabel('Descriptor name', name),
        fieldLabel('Descriptor kind', kind),
        ui.button('Add simulated descriptor', 'attachment'),
      );
    }
    fragment.append(attachments); return fragment;
  }
  /** @param {import('../../scripts/models/returns').ReturnSnapshot} snapshot */
  function review(snapshot) {
    const fragment = doc.createDocumentFragment();
    const layout = ui.node('div', 'return-request-review');
    const items = ui.node('section', 'return-request-review-items');
    items.append(ui.meta(
      ui.node('strong', 'return-view-reference', snapshot.selectedOrder.data?.orderReference ?? ''),
      'reference',
    ));
    selectReturnedProducts(snapshot).forEach((item) => {
      const row = ui.product(item.product ?? undefined, item.lineId, item.quantity);
      row.append(ui.meta(ui.reason(item.reason), 'reason'));
      if (item.comment) row.append(ui.node('p', '', item.comment));
      items.append(row);
    });
    snapshot.draft.attachments.forEach((item) => items.append(
      ui.node('p', 'return-view-note', `${item.name} (${item.kind}, simulated)`),
    ));
    layout.append(items);
    if (snapshot.preview.data) {
      layout.append(ui.refund(snapshot.preview.data.estimatedRefund, labels.estimated));
    }
    fragment.append(layout);
    const confirmation = ui.node('input'); confirmation.type = 'checkbox'; confirmation.required = true;
    confirmation.checked = snapshot.draft.confirmed;
    confirmation.dataset.kind = 'confirm'; confirmation.dataset.control = 'confirm';
    fragment.append(fieldLabel(labels.confirm, confirmation)); return fragment;
  }
  /** @param {import('../../scripts/models/returns').ReturnSnapshot} snapshot
   * @param {boolean} active */
  function render(snapshot, active) {
    if (destroyed) return;
    const owner = active ? snapshot.owner : null;
    const key = owner ? `${owner.customerId}:${owner.epoch}` : '';
    if (key !== ownerKey) {
      ownerKey = key; pageVersion += 1; presentations.clear(); presentationErrors.clear();
      panelKey = ''; pageKey = ''; localError = ''; pending = false;
      invalidFields.clear();
    }
    const data = owner ? snapshot.eligibleOrders.data : null;
    const queryKey = JSON.stringify([data?.page, data?.orders.map((order) => order.orderId)]);
    if (pageKey !== queryKey) {
      pageKey = queryKey; pageVersion += 1; presentations.clear(); presentationErrors.clear();
    }
    const navigation = selectReturnNavigation(snapshot);
    if (previousStep !== snapshot.draft.step) invalidFields.clear();
    error.textContent = owner ? localError : ''; error.hidden = !error.textContent;
    status.textContent = !owner ? labels.signedOut : '';
    if (owner && snapshot.submission.status === 'submitting') status.textContent = labels.submitting;
    else if (owner && (snapshot.eligibleOrders.status === 'loading'
      || snapshot.selectedOrder.status === 'loading' || snapshot.preview.status === 'loading')) {
      status.textContent = labels.loading;
    } else if (owner && snapshot.selectedOrder.data && !snapshot.selectedOrder.data.eligible) {
      status.textContent = `Order is not eligible: ${ui.reason(snapshot.selectedOrder.data.reason ?? '')}`;
    } else if (owner && snapshot.draft.step === 'select_order' && data?.orders.length === 0) {
      status.textContent = labels.emptyOrders;
    }
    status.hidden = !status.textContent;
    retry.hidden = !owner || !(snapshot.eligibleOrders.status === 'error'
      || snapshot.selectedOrder.status === 'error' || snapshot.preview.status === 'error'
      || presentationErrors.size);
    if (!retry.hidden) {
      error.textContent = localError || labels.unavailable; error.hidden = false;
    }
    retry.disabled = pending;
    outcome.replaceChildren();
    const unresolved = owner && snapshot.recovery.status !== 'clear';
    outcome.dataset.status = unresolved ? 'recovery' : snapshot.submission.status;
    if (unresolved) {
      outcome.append(
        ui.node('h2', '', 'Submission recovery'),
        ui.node('p', '', snapshot.recovery.error ? labels.recoveryFailed : labels.recovery),
        ui.button(labels.recover, 'recover'),
      );
    } else if (owner && snapshot.submission.status === 'completed' && snapshot.details.data) {
      const marker = ui.node('span', 'return-request-success-marker');
      marker.append(ui.icon('success'));
      outcome.append(
        marker,
        ui.node('h2', '', labels.success),
        ui.meta(ui.node('strong', 'return-view-reference', snapshot.details.data.returnReference), 'reference'),
        ui.badge(snapshot.details.data.status),
        ui.meta(ui.time(snapshot.details.data.requestedAt), 'date'),
        ui.meta(`Quantity: ${snapshot.details.data.items.reduce((sum, item) => sum + item.quantity, 0)}`, 'quantity'),
        ui.meta(`${labels.estimated}: ${ui.money(
          snapshot.details.data.estimatedRefund,
          snapshot.details.data.estimatedRefund.totalMinor,
        )}`, 'refund'),
        ui.link(labels.historyLink, returnHistoryUrl(snapshot.details.data.returnId)),
        ui.button('Start another return', 'new'),
      );
    } else if (owner && snapshot.submission.status === 'error') {
      outcome.append(ui.node('p', 'return-view-warning', labels.failed));
    }
    outcome.hidden = !outcome.childNodes.length;
    outcome.querySelectorAll('button').forEach((button) => { button.disabled = pending; });
    form.hidden = !owner || unresolved || snapshot.submission.status === 'completed';
    progress.hidden = !owner;
    if (!owner) { content.replaceChildren(); progress.replaceChildren(); return; }
    const step = returnSteps.indexOf(snapshot.draft.step);
    progress.replaceChildren(...returnSteps.map((value, index) => {
      const item = ui.node('li', '', labels[value]); item.dataset.complete = String(index < step);
      if (index === step) item.setAttribute('aria-current', 'step');
      item.prepend(ui.node('span', '', String(index + 1))); return item;
    }));
    stepHeading.textContent = labels[snapshot.draft.step];
    const signature = JSON.stringify([snapshot.draft, snapshot.selectedOrder, snapshot.preview,
      data, [...presentations], [...presentationErrors], pending, navigation.locked]);
    if (panelKey !== signature) {
      panelKey = signature;
      let body;
      if (snapshot.draft.step === 'select_order') body = orders(snapshot);
      else if (snapshot.draft.step === 'select_products') body = products(snapshot);
      else if (snapshot.draft.step === 'return_details') body = details(snapshot);
      else if (snapshot.draft.step === 'refund_summary') {
        body = snapshot.preview.data
          ? ui.refund(snapshot.preview.data.estimatedRefund, labels.estimated)
          : ui.node('p', '', labels.unavailable);
      } else body = review(snapshot);
      replaceReturnContent(content, [body]);
      Array.from(content.querySelectorAll('input,select,textarea,button')).forEach((element) => {
        if (element instanceof win.HTMLInputElement || element instanceof win.HTMLSelectElement
          || element instanceof win.HTMLTextAreaElement
          || element instanceof win.HTMLButtonElement) {
          element.disabled = element.disabled || pending || navigation.locked;
        }
      });
    }
    back.hidden = snapshot.draft.step === 'select_order'; back.disabled = pending || !navigation.canBack;
    next.hidden = snapshot.draft.step === 'review_submit';
    next.disabled = pending || invalidFields.size > 0 || !navigation.canNext;
    submit.hidden = snapshot.draft.step !== 'review_submit';
    submit.disabled = pending || invalidFields.size > 0 || !navigation.canSubmit;
    form.setAttribute('aria-busy', String(pending || snapshot.submission.status === 'submitting'));
    if (previousStep && previousStep !== snapshot.draft.step && !form.hidden) stepHeading.focus();
    previousStep = snapshot.draft.step;
    if (routeId && selectedFromRoute !== key && !snapshot.draft.orderId && !navigation.locked) {
      selectedFromRoute = key;
      queueMicrotask(() => {
        const latest = controller.getSnapshot();
        if (connection?.current(owner) && !latest.draft.orderId
          && !selectReturnNavigation(latest).locked) {
          perform(() => controller.selectOrder(routeId));
        }
      });
    }
  }
  /** @param {()=>void|Promise<unknown>} operation */
  async function perform(operation) {
    if (pending || !connection?.current(controller.getSnapshot().owner)) return;
    const { owner } = controller.getSnapshot();
    pending = true; localError = ''; render(controller.getSnapshot(), true);
    try { await operation(); } catch {
      if (connection?.current(owner)) localError = labels.invalid;
    } finally {
      if (connection?.current(owner)) { pending = false; render(controller.getSnapshot(), true); }
    }
  }
  block.addEventListener('click', (event) => {
    if (!(event.target instanceof win.Element)) return;
    const target = event.target.closest('button[data-action]');
    if (!(target instanceof win.HTMLButtonElement) || target.disabled) return;
    const snapshot = controller.getSnapshot();
    const { action } = target.dataset;
    if (action === 'next' || action === 'submit') {
      if (form.reportValidity && !form.reportValidity()) return;
      perform(() => (action === 'submit' ? controller.submit() : controller.next()));
    } else if (action === 'back') perform(() => controller.back());
    else if (action === 'order') perform(() => controller.selectOrder(target.dataset.id ?? null));
    else if (action === 'recover') perform(() => controller.recover());
    else if (action === 'new') perform(() => controller.startNew());
    else if (action === 'previous' || action === 'following') {
      const page = snapshot.eligibleOrders.data;
      if (page) {
        perform(() => controller.loadEligibleOrders({
          page: page.page + (action === 'previous' ? -1 : 1), pageSize: page.pageSize,
        }));
      }
    } else if (action === 'retry') {
      pageVersion += 1; presentations.clear(); presentationErrors.clear();
      perform(() => {
        if (snapshot.preview.status === 'error') return controller.preview();
        if (snapshot.selectedOrder.status === 'error') return controller.refreshOrder();
        return controller.loadEligibleOrders();
      });
    } else if (action === 'remove-attachment') {
      perform(() => controller.setAttachments(snapshot.draft.attachments
        .filter((item, index) => index !== Number(target.dataset.index))));
    } else if (action === 'attachment') {
      const name = content.querySelector('input[data-control="attachment-name"]');
      const kind = content.querySelector('select[data-control="attachment-kind"]');
      if (name instanceof win.HTMLInputElement && kind instanceof win.HTMLSelectElement
        && (kind.value === 'image' || kind.value === 'document')) {
        /** @type {import('../../scripts/models/returns').ReturnAttachment} */
        const descriptor = { name: name.value, kind: kind.value, simulated: true };
        perform(() => controller.setAttachments([...snapshot.draft.attachments,
          descriptor]));
      }
    }
  }, { signal: lifetime.signal });
  content.addEventListener('change', (event) => {
    const field = event.target;
    if (!(field instanceof win.HTMLInputElement || field instanceof win.HTMLSelectElement
      || field instanceof win.HTMLTextAreaElement)) return;
    const snapshot = controller.getSnapshot();
    const line = field.dataset.line ?? '';
    if (field.disabled || pending || !connection?.current(snapshot.owner)) return;
    const item = snapshot.draft.items.find((value) => value.lineId === line);
    try {
      field.setCustomValidity?.(''); localError = '';
      invalidFields.delete(field.dataset.control ?? '');
      if (field.dataset.kind === 'select' && field instanceof win.HTMLInputElement) {
        invalidFields.delete(`quantity:${line}`);
        controller.setQuantity(line, field.checked ? 1 : 0);
      } else if (field.dataset.kind === 'quantity') {
        const quantity = Number(field.value);
        if (quantity === 0) throw new TypeError(labels.invalid);
        controller.setQuantity(line, quantity);
      } else if (field.dataset.kind === 'reason') controller.setDetails(line, field.value, item?.comment);
      else if (field.dataset.kind === 'comment') {
        controller.setDetails(line, item?.reason ?? '', field.value);
      } else if (field.dataset.kind === 'confirm' && field instanceof win.HTMLInputElement) {
        controller.confirm(field.checked);
      }
      render(controller.getSnapshot(), true);
    } catch {
      field.setCustomValidity?.(labels.invalid); localError = labels.invalid;
      invalidFields.add(field.dataset.control ?? '');
      error.textContent = localError; error.hidden = false;
      next.disabled = true; submit.disabled = true;
    }
  }, { signal: lifetime.signal });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    (controller.getSnapshot().draft.step === 'review_submit' ? submit : next).click();
  }, { signal: lifetime.signal });
  function destroy() {
    if (destroyed) return;
    destroyed = true; lifetime.abort(); connection?.dispose();
    presentations.clear(); presentationErrors.clear(); localError = ''; panelKey = '';
    invalidFields.clear();
    if (block.contains(heading)) block.replaceChildren();
    instances.delete(block);
  }
  connection = connectReturnView(block, heading, controller, render, destroy);
  const instance = { content: heading, destroy }; instances.set(block, instance); return instance;
}
