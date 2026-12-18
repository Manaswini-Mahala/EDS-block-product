import { getProductDetailContext, registerCommerceLifecycle } from '../../scripts/controllers/product-discovery-context.js';
import { buildCartUrl, cartSourceForPath } from '../../scripts/utils/product-navigation.js';
import { decorateIcons, getMetadata } from '../../scripts/aem.js';
import { loadFragment } from '../fragment/fragment.js';
import readProductSource from '../../scripts/config/product-source.js';
import {
  getState, subscribe, initialize, getProductSourceSelection, resolveProductSourceSelection,
} from '../../scripts/state/app-state.js';
import { isProductSource } from '../../scripts/config/product-sources.js';

const CART_BADGE_DISPLAY_LIMIT = 99n;
const instances = new WeakMap();
let sequence = 0;

async function buildHeader(block) {
  const doc = block.ownerDocument;
  const win = doc.defaultView;
  let fragment;
  try {
    const metadata = getMetadata('nav');
    const path = metadata ? new URL(metadata, doc.location.href).pathname : '/nav';
    fragment = await loadFragment(path);
  } catch {
    fragment = null;
  }
  block.dataset.navStatus = fragment ? 'ready' : 'unavailable';
  const nav = doc.createElement('nav');
  sequence += 1;
  nav.id = sequence === 1 ? 'nav' : `nav-${sequence}`;
  nav.setAttribute('aria-label', 'Main navigation');
  if (fragment) nav.append(...fragment.children);
  ['brand', 'sections', 'tools'].forEach((name, index) => {
    if (!nav.children[index]) nav.append(doc.createElement('div'));
    nav.children[index].classList.add(`nav-${name}`);
  });
  const brand = nav.querySelector('.nav-brand');
  brand.querySelectorAll('a.button').forEach((link) => {
    link.classList.remove('button', 'primary', 'secondary', 'accent');
    link.closest('.button-wrapper, .button-container')?.classList.remove('button-wrapper', 'button-container');
  });
  const sections = nav.querySelector('.nav-sections');
  sections.querySelectorAll('.default-content-wrapper > ul > li').forEach((item, index) => {
    const list = item.querySelector(':scope > ul');
    if (!list) return;
    item.classList.add('nav-drop');
    const button = doc.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-expanded', 'false');
    if (!list.id) list.id = `${nav.id}-submenu-${index + 1}`;
    button.setAttribute('aria-controls', list.id);
    const labels = [...item.childNodes].filter((child) => child !== list);
    const linked = labels.some((child) => child.nodeType === 1
      && (child.matches('a') || child.querySelector('a')));
    if (linked) {
      button.classList.add('nav-drop-toggle');
      button.setAttribute('aria-label', `Toggle ${labels.map((child) => child.textContent).join('').trim()} submenu`);
      list.before(button);
    } else {
      button.append(...labels);
      item.prepend(button);
    }
  });
  sections.querySelectorAll('a[href]').forEach((link) => {
    const url = new URL(link.href, doc.location.href);
    if (url.origin === doc.location.origin && url.pathname === doc.location.pathname
      && !url.hash && !link.hasAttribute('aria-current')) link.setAttribute('aria-current', 'page');
  });
  const tools = nav.querySelector('.nav-tools');
  tools.querySelectorAll('a.button').forEach((link) => {
    link.classList.remove('button', 'primary', 'secondary', 'accent');
    link.classList.add('ds-button', 'ds-button-primary', 'nav-action');
  });
  tools.querySelectorAll('a:has(.icon)').forEach((link) => {
    link.classList.add('ds-button', 'ds-button-icon');
    if (!link.hasAttribute('aria-label')) {
      const label = link.textContent.trim();
      if (label) link.setAttribute('aria-label', label);
    }
    [...link.childNodes].filter((child) => child.nodeType === 3).forEach((child) => {
      const label = doc.createElement('span');
      label.className = 'ds-visually-hidden';
      label.textContent = child.textContent;
      child.replaceWith(label);
    });
  });
  const authoredCart = [...tools.querySelectorAll('a[href]')].find((link) => {
    const url = new URL(link.href, doc.location.href);
    return url.origin === doc.location.origin && Boolean(cartSourceForPath(url.pathname));
  });
  const cart = authoredCart || doc.createElement('a');
  cart.href = '/cart';
  cart.classList.remove('ds-button-primary', 'nav-action');
  cart.classList.add('nav-cart', 'ds-button', 'ds-button-icon');
  cart.setAttribute('aria-label', 'Shopping cart, quantity unavailable');
  const icon = doc.createElement('span');
  icon.className = 'icon icon-cart';
  icon.setAttribute('aria-hidden', 'true');
  const badge = doc.createElement('span');
  badge.className = 'nav-cart-count';
  badge.setAttribute('aria-hidden', 'true');
  badge.hidden = true;
  cart.replaceChildren(icon, badge);
  if (!authoredCart) tools.querySelector('.nav-action')?.before(cart);
  if (!tools.contains(cart)) tools.append(cart);
  decorateIcons(cart);
  const announcement = doc.createElement('span');
  announcement.className = 'nav-cart-status ds-visually-hidden';
  announcement.setAttribute('role', 'status');
  announcement.setAttribute('aria-atomic', 'true');
  tools.append(announcement);
  const hamburger = doc.createElement('div');
  hamburger.className = 'nav-hamburger';
  const toggle = doc.createElement('button');
  toggle.type = 'button';
  toggle.className = 'ds-focus';
  toggle.setAttribute('aria-controls', nav.id);
  const hamburgerIcon = doc.createElement('span');
  hamburgerIcon.className = 'nav-hamburger-icon';
  hamburgerIcon.setAttribute('aria-hidden', 'true');
  toggle.append(hamburgerIcon);
  hamburger.append(toggle);
  nav.prepend(hamburger);
  nav.querySelectorAll('a, button').forEach((control) => control.classList.add('ds-focus'));
  const wrapper = doc.createElement('div');
  wrapper.className = 'nav-wrapper';
  wrapper.append(nav);
  block.replaceChildren(wrapper);

  const desktop = win.matchMedia('(min-width: 900px)');
  let connected = false;
  let controller;
  let observer;
  let unsubscribe;
  let disposeCommerce;
  let savedOverflow;
  let lastQuantity;

  function closeDropdowns() {
    sections.querySelectorAll('.nav-drop > button').forEach((button) => {
      button.setAttribute('aria-expanded', 'false');
    });
  }

  function setMenu(open) {
    const expanded = open && !desktop.matches;
    if (expanded && savedOverflow === undefined) {
      savedOverflow = doc.body.style.overflowY;
      doc.body.style.overflowY = 'hidden';
    } else if (!expanded && savedOverflow !== undefined) {
      doc.body.style.overflowY = savedOverflow;
      savedOverflow = undefined;
    }
    if (desktop.matches) nav.removeAttribute('aria-expanded');
    else nav.setAttribute('aria-expanded', String(expanded));
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.setAttribute('aria-label', expanded ? 'Close navigation' : 'Open navigation');
    closeDropdowns();
  }

  function renderCart(snapshot, available = true) {
    if (!connected || !block.isConnected || !block.contains(wrapper)) return;
    const source = getProductSourceSelection();
    if (available && source) cart.href = buildCartUrl(source.source);
    else cart.removeAttribute('href');
    const ready = available && snapshot?.status === 'ready';
    let status = 'unavailable';
    if (available && snapshot?.status === 'loading') status = 'loading';
    if (ready) status = 'ready';
    cart.dataset.cartStatus = status;
    if (!ready) {
      badge.hidden = true;
      cart.setAttribute('aria-label', cart.dataset.cartStatus === 'loading'
        ? 'Shopping cart, loading quantity' : 'Shopping cart, quantity unavailable');
      announcement.textContent = '';
      lastQuantity = undefined;
      return;
    }
    const total = snapshot.cart.reduce((sum, entry) => sum + win.BigInt(entry.quantity), 0n);
    const quantity = total.toString();
    const label = `Shopping cart, ${quantity} ${total === 1n ? 'item' : 'items'}`;
    badge.textContent = total > CART_BADGE_DISPLAY_LIMIT ? '99+' : quantity;
    badge.hidden = false;
    cart.setAttribute('aria-label', label);
    if (lastQuantity !== undefined && lastQuantity !== quantity) announcement.textContent = label;
    lastQuantity = quantity;
  }

  function connectCart() {
    try {
      if (doc.location.pathname === '/product') {
        const context = getProductDetailContext(doc);
        unsubscribe = context.subscribe((snapshot) => {
          renderCart(snapshot.appState, snapshot.route.status === 'selected'
            && snapshot.status !== 'loading-error');
        });
        return;
      }
      const metadata = readProductSource(doc);
      let selection = getProductSourceSelection();
      const cartSource = cartSourceForPath(doc.location.pathname);
      if (cartSource && (metadata.count !== 1 || metadata.value !== cartSource)) {
        renderCart(null, false);
        return;
      }
      if (!selection) {
        if (!cartSource && metadata.count === 0) {
          unsubscribe = subscribe((snapshot) => {
            renderCart(snapshot, Boolean(getProductSourceSelection()));
          });
          return;
        }
        if (metadata.count !== 1 || !isProductSource(metadata.value)) {
          renderCart(null, false);
          return;
        }
        selection = resolveProductSourceSelection();
        if (!selection?.explicit || selection.source !== metadata.value) {
          renderCart(null, false);
          return;
        }
      }
      if (cartSource && (!selection.explicit || selection.source !== cartSource)) {
        renderCart(null, false);
        return;
      }
      unsubscribe = subscribe(renderCart);
      if (getState().status === 'idle' && selection.explicit) initialize().catch(() => {});
    } catch {
      renderCart(null, false);
    }
  }

  function disconnect() {
    if (!connected) return;
    connected = false;
    unsubscribe?.();
    disposeCommerce?.();
    unsubscribe = null;
    controller.abort();
    observer.disconnect();
    setMenu(false);
  }

  function connect() {
    if (connected || !block.isConnected) return;
    connected = true;
    controller = new win.AbortController();
    const { signal } = controller;
    nav.addEventListener('click', (event) => {
      if (!(event.target instanceof win.Element)) return;
      if (event.target.closest('.nav-hamburger')) {
        setMenu(nav.getAttribute('aria-expanded') !== 'true');
        return;
      }
      const dropdown = event.target.closest('.nav-drop > button');
      if (dropdown) {
        const expanded = dropdown.getAttribute('aria-expanded') === 'true';
        if (desktop.matches) closeDropdowns();
        dropdown.setAttribute('aria-expanded', String(!expanded));
      } else if (event.target.closest('a[href]')) setMenu(false);
    }, { signal });
    nav.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      const expanded = sections.querySelector('.nav-drop > button[aria-expanded="true"]');
      if (desktop.matches && expanded) {
        closeDropdowns();
        expanded.focus();
      } else if (!desktop.matches && nav.getAttribute('aria-expanded') === 'true') {
        setMenu(false);
        toggle.focus();
      }
    }, { signal });
    nav.addEventListener('focusout', (event) => {
      if (!nav.contains(event.relatedTarget)) setMenu(false);
    }, { signal });
    desktop.addEventListener('change', () => setMenu(false), { signal });
    observer = new win.MutationObserver(() => {
      if (!block.isConnected || !block.contains(wrapper)) disconnect();
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    setMenu(false);
    disposeCommerce = registerCommerceLifecycle(doc);
    connectCart();
  }

  return { wrapper, connect, disconnect };
}

export default function decorate(block) {
  const existing = instances.get(block);
  if (existing?.wrapper && block.contains(existing.wrapper)) {
    existing.connect();
    return Promise.resolve();
  }
  if (existing?.pending) return existing.pending;
  existing?.disconnect?.();
  const instance = {};
  instances.set(block, instance);
  instance.pending = buildHeader(block).then((header) => {
    Object.assign(instance, header, { pending: null });
    header.connect();
  });
  return instance.pending;
}
