import createCurrencyService from '../services/currency-service.js';
import { returnLabels, returnReasonLabel } from '../config/returns.js';

/** @param {Document} doc */
export function createReturnView(doc) {
  const currency = createCurrencyService();
  const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  /** @template {keyof HTMLElementTagNameMap} Tag
   * @param {Tag} tag @param {string} [className] @param {string} [text] */
  function node(tag, className = '', text = '') {
    const element = doc.createElement(tag);
    element.className = className; element.textContent = text;
    return element;
  }
  /** @param {string} name */
  function icon(name) {
    const element = node('span', `return-view-icon return-view-icon-${name}`);
    element.setAttribute('aria-hidden', 'true'); return element;
  }
  /** @param {string|HTMLElement} content @param {string} name */
  function meta(content, name) {
    const element = node('div', `return-view-meta return-view-meta-${name}`);
    const text = typeof content === 'string' ? node('span', '', content) : content;
    element.append(icon(name), text); return element;
  }
  /** @param {string} label @param {string} action @param {boolean} [primary] */
  function button(label, action, primary = false) {
    const element = node('button', `ds-button ds-button-${primary ? 'primary' : 'outline'}`, label);
    element.type = 'button'; element.dataset.action = action; return element;
  }
  /** @param {string} label @param {string} href */
  function link(label, href) {
    const element = node('a', 'ds-button ds-button-outline', label);
    element.href = href; return element;
  }
  /** @param {number} value */
  function time(value) {
    const element = node('time', '', dates.format(new Date(value)));
    element.dateTime = new Date(value).toISOString(); return element;
  }
  /** @param {import('../models/returns').RefundBreakdown} value @param {number} amount */
  const money = (value, amount) => currency.formatMoney({
    currency: value.currency, fractionDigits: value.fractionDigits, minorUnits: amount,
  });
  /** @param {import('../models/returns').RefundBreakdown} value @param {string} title */
  function refund(value, title) {
    const section = node('section', 'return-view-refund');
    const heading = node('h3', 'return-view-icon-heading', title);
    heading.prepend(icon('refund')); section.append(heading);
    const rows = /** @type {const} */ ([
      ['Merchandise subtotal', 'subtotalMinor'], ['Allocated discount', 'discountMinor'],
      ['Applicable tax', 'taxMinor'], ['Merchandise including tax', 'merchandiseTotalMinor'],
      ['Refundable total', 'totalMinor'],
    ]);
    const list = node('dl', 'return-view-amounts');
    rows.forEach(([label, key]) => {
      list.append(node('dt', key === 'totalMinor' ? 'return-view-total' : '', label), node(
        'dd',
        key === 'totalMinor' ? 'return-view-total' : '',
        (key === 'discountMinor' ? '- ' : '') + money(value, value[key]),
      ));
    });
    section.append(list, node('p', 'return-view-note', returnLabels.shipping));
    if (value.paymentCollection === 'not_evidenced') {
      section.append(node('p', 'return-view-warning', returnLabels.uncollected));
    }
    return section;
  }
  /** @param {import('../models/returns').EligibleReturnProduct|undefined} value
   * @param {string} identity @param {number} quantity */
  function product(value, identity, quantity) {
    const row = node('article', 'return-view-product');
    if (value?.image) {
      const image = node('img');
      image.src = value.image; image.alt = value.name; image.loading = 'lazy';
      image.referrerPolicy = 'no-referrer'; image.width = 64; image.height = 64;
      image.addEventListener('error', () => { image.remove(); }, { once: true });
      row.append(image);
    } else row.append(node('span', 'return-view-image', value?.name.slice(0, 1) ?? '?'));
    const info = node('div', 'return-view-product-info');
    info.append(node('strong', '', value?.name ?? `Historical line ${identity}`));
    if (value?.variantId) info.append(node('span', '', `Variant: ${value.variantId}`));
    info.append(meta(`Quantity: ${quantity}`, 'quantity'));
    row.append(info); return row;
  }
  /** @param {import('../models/returns').ReturnDetails} details */
  function tracking(details) {
    const section = node('section', 'return-view-tracking');
    const heading = node('h3', 'return-view-icon-heading', returnLabels.tracking);
    heading.prepend(icon('tracking')); section.append(heading);
    const list = node('ol', 'return-view-timeline');
    details.events.forEach((event) => {
      const item = node('li');
      item.dataset.status = event.status;
      if (event.status === details.status) item.setAttribute('aria-current', 'step');
      item.append(node('strong', '', returnLabels[event.status]), time(event.recordedAt));
      list.append(item);
    });
    section.append(list); return section;
  }
  /** @param {import('../models/returns').ReturnStatus} status */
  function badge(status) {
    const element = node('span', 'return-view-badge', returnLabels[status]);
    element.dataset.status = status; return element;
  }
  return {
    node,
    icon,
    meta,
    button,
    link,
    time,
    money,
    refund,
    product,
    tracking,
    badge,
    reason: returnReasonLabel,
  };
}

/** @param {HTMLElement} parent @param {Node[]} children */
export function replaceReturnContent(parent, children) {
  const doc = parent.ownerDocument;
  const win = doc.defaultView;
  const focused = doc.activeElement;
  const key = focused && parent.contains(focused) ? focused.getAttribute('data-control') : null;
  const text = win && (focused instanceof win.HTMLTextAreaElement
    || (focused instanceof win.HTMLInputElement && ['text', 'search'].includes(focused.type)));
  const start = text ? focused.selectionStart : null;
  const end = text ? focused.selectionEnd : null;
  parent.replaceChildren(...children);
  if (!key) return;
  const next = Array.from(parent.querySelectorAll('[data-control]'))
    .find((element) => element.getAttribute('data-control') === key);
  if (win && next instanceof win.HTMLElement) {
    next.focus();
    if (start !== null && end !== null && (next instanceof win.HTMLTextAreaElement
      || (next instanceof win.HTMLInputElement && next.type === 'text'))) {
      next.setSelectionRange?.(start, end);
    }
  }
}

/** @param {HTMLElement} block @param {HTMLElement} content
 * @param {import('../models/returns').ReturnController} controller
 * @param {(snapshot:import('../models/returns').ReturnSnapshot,active:boolean)=>void} render
 * @param {()=>void} detach */
export function connectReturnView(block, content, controller, render, detach) {
  const doc = block.ownerDocument;
  const win = doc.defaultView;
  if (!win) throw new TypeError('Returns require a document window.');
  const lifetime = new win.AbortController();
  let active = true;
  let disposed = false;
  const off = controller.subscribe((snapshot) => render(snapshot, active));
  const release = controller.acquire();
  win.addEventListener('pagehide', () => {
    active = false; controller.suspend(); render(controller.getSnapshot(), active);
  }, { signal: lifetime.signal });
  win.addEventListener('pageshow', () => {
    active = true; controller.resume(); render(controller.getSnapshot(), active);
  }, { signal: lifetime.signal });
  const observer = new win.MutationObserver(() => {
    if (!block.isConnected || !block.contains(content)) detach();
  });
  observer.observe(doc.body, { childList: true, subtree: true });
  return {
    /** @param {import('../models/returns').ReturnSnapshot['owner']} owner */
    current(owner) {
      const now = controller.getSnapshot().owner;
      return active && !disposed && block.isConnected && !!owner
        && now?.customerId === owner.customerId && now.epoch === owner.epoch;
    },
    dispose() {
      if (disposed) return;
      disposed = true; lifetime.abort(); observer.disconnect(); off(); release();
    },
  };
}
