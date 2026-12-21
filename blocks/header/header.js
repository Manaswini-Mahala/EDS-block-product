import { getProductDetailContext, registerCommerceLifecycle } from '../../scripts/controllers/product-discovery-context.js';
import { buildCartUrl, cartSourceForPath } from '../../scripts/utils/product-navigation.js';
import { decorateIcons, getMetadata } from '../../scripts/aem.js';
import { loadFragment } from '../fragment/fragment.js';
import readProductSource from '../../scripts/config/product-source.js';
import {
  getState, initialize, getProductSourceSelection, resolveProductSourceSelection,
} from '../../scripts/state/app-state.js';
import { isProductSource } from '../../scripts/config/product-sources.js';
import subscribeCommerceView from '../../scripts/controllers/commerce-subscriptions.js';
import { selectCommerceReadiness } from '../../scripts/selectors/commerce-selectors.js';
import { authState } from '../../scripts/state/auth-state.js';
import getAuthController from '../../scripts/controllers/auth-controller.js';
import { applicationEvents, APPLICATION_EVENTS } from '../../scripts/events/application-events.js';
import { accountNavigation as accountConfig } from '../../scripts/config/access-policy.js';
import { authRoutes } from '../../scripts/config/auth-forms.js';
import { buildAuthModeUrl, validateAuthDestination } from '../../scripts/utils/auth-navigation.js';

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
  const authoredSignIn = [...tools.querySelectorAll('a[href]')].find((link) => {
    const url = new URL(link.href, doc.location.href);
    return url.origin === doc.location.origin && url.pathname === authRoutes.login;
  });
  const account = doc.createElement('div');
  account.className = 'nav-account';
  const signIn = authoredSignIn || doc.createElement('a');
  if (authoredSignIn) authoredSignIn.replaceWith(account);
  else tools.append(account);
  signIn.classList.add('ds-button', 'ds-button-primary', 'nav-action');
  signIn.textContent = accountConfig.signIn;
  signIn.href = buildAuthModeUrl(
    'login',
    validateAuthDestination(`${doc.location.pathname}${doc.location.search}`, doc.location.href) ?? '/',
    doc.location.href,
  );
  const accountDrop = doc.createElement('div');
  accountDrop.className = 'nav-drop';
  const accountToggle = doc.createElement('button');
  accountToggle.type = 'button';
  accountToggle.className = 'nav-action ds-button ds-button-primary';
  accountToggle.setAttribute('aria-expanded', 'false');
  const accountLabel = doc.createElement('span');
  const profileIcon = doc.createElement('span');
  profileIcon.className = 'icon icon-user';
  profileIcon.setAttribute('aria-hidden', 'true');
  profileIcon.hidden = true;
  accountToggle.append(profileIcon, accountLabel);
  decorateIcons(accountToggle);
  function updateAccountToggle(label, authenticated = false) {
    accountLabel.textContent = label;
    accountLabel.classList.toggle('ds-visually-hidden', authenticated);
    profileIcon.hidden = !authenticated;
    accountToggle.setAttribute('aria-label', label);
    accountToggle.classList.toggle('nav-account-profile', authenticated);
    accountToggle.classList.toggle('ds-button-icon', authenticated);
    accountToggle.classList.toggle('ds-button-quiet', authenticated);
    accountToggle.classList.toggle('ds-button-primary', !authenticated);
  }
  const accountList = doc.createElement('ul');
  accountList.className = 'nav-account-destinations';
  accountList.id = `${nav.id}-account`;
  accountToggle.setAttribute('aria-controls', accountList.id);
  const customerName = doc.createElement('li');
  customerName.className = 'nav-account-name';
  accountList.append(customerName);
  const destinations = accountConfig.destinations.filter((item) => item.enabled).map((item) => {
    const row = doc.createElement('li');
    const link = doc.createElement('a');
    link.textContent = item.label;
    link.href = item.path;
    row.append(link);
    accountList.append(row);
    return row;
  });
  function accountAction(label) {
    const row = doc.createElement('li');
    const button = doc.createElement('button');
    button.type = 'button';
    button.textContent = label;
    row.append(button);
    accountList.append(row);
    return { row, button };
  }
  const signOut = accountAction(accountConfig.signOut);
  const retryAuth = accountAction(accountConfig.retry);
  accountDrop.append(accountToggle, accountList);
  const authAnnouncement = doc.createElement('span');
  authAnnouncement.className = 'ds-visually-hidden';
  authAnnouncement.setAttribute('role', 'status');
  account.append(signIn, accountDrop, authAnnouncement);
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
  let lastCartInputs;
  let lastAuthInputs;

  function closeDropdowns() {
    nav.querySelectorAll('.nav-drop > button').forEach((button) => {
      button.setAttribute('aria-expanded', 'false');
    });
  }

  function renderAuthentication() {
    if (!connected || !block.isConnected) return;
    const snapshot = authState.getSnapshot();
    const { status, customer, operation } = snapshot;
    const inputs = [status, snapshot.reason, customer?.fullName,
      operation.kind, operation.phase, operation.failure];
    if (lastAuthInputs?.every((value, index) => value === inputs[index])) return;
    lastAuthInputs = inputs;
    const focused = account.contains(doc.activeElement);
    const authenticated = status === 'authenticated';
    const pending = operation.phase === 'pending';
    account.dataset.authStatus = status;
    signIn.hidden = status !== 'anonymous';
    accountDrop.hidden = status === 'anonymous';
    let accountName = accountConfig.checking;
    if (authenticated) accountName = accountConfig.account;
    else if (status === 'unavailable') accountName = accountConfig.unavailable;
    updateAccountToggle(accountName, authenticated);
    accountToggle.disabled = status === 'unknown'
      && (pending || ['initial', 'logout'].includes(snapshot.reason));
    customerName.textContent = authenticated ? customer.fullName : '';
    customerName.hidden = !authenticated;
    destinations.forEach((row) => { row.hidden = !authenticated; });
    signOut.row.hidden = !authenticated;
    signOut.button.disabled = pending;
    retryAuth.row.hidden = !['unknown', 'unavailable'].includes(status) || pending;
    retryAuth.button.disabled = pending;
    if (!authenticated) accountToggle.setAttribute('aria-expanded', 'false');
    authAnnouncement.textContent = '';
    if (operation.kind === 'logout') {
      if (pending) authAnnouncement.textContent = 'Signing out...';
      else if (operation.phase === 'failed') {
        authAnnouncement.textContent = 'Sign out could not be confirmed. Check your session.';
      } else if (status === 'anonymous' && operation.phase === 'succeeded') {
        authAnnouncement.textContent = 'Signed out.';
      }
    }
    if (focused && status === 'anonymous') {
      if (desktop.matches || nav.getAttribute('aria-expanded') === 'true') signIn.focus();
      else toggle.focus();
    }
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
    const inputs = [snapshot?.status, snapshot?.cart, snapshot?.commerce, available, source];
    if (lastCartInputs?.every((value, index) => value === inputs[index])) return;
    lastCartInputs = inputs;
    if (available && source) cart.href = buildCartUrl(source.source);
    else cart.removeAttribute('href');
    const commerce = snapshot ? selectCommerceReadiness(snapshot) : null;
    const ready = available && snapshot?.status === 'ready'
      && commerce?.ready && commerce.mode !== 'blocked';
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
        let previousContext;
        const offContext = context.subscribe((snapshot) => {
          const inputs = [snapshot.appState.status, snapshot.route.status, snapshot.status];
          if (previousContext?.every((value, index) => value === inputs[index])) return;
          previousContext = inputs;
          renderCart(snapshot.appState, snapshot.route.status === 'selected'
            && snapshot.status !== 'loading-error');
        });
        const offCart = subscribeCommerceView((snapshot) => {
          const detail = context.getSnapshot();
          renderCart(snapshot, detail.route.status === 'selected' && detail.status !== 'loading-error');
        }, ['status', 'cart', 'commerce']);
        unsubscribe = () => { offCart(); offContext(); };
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
          unsubscribe = subscribeCommerceView((snapshot) => {
            renderCart(snapshot, Boolean(getProductSourceSelection()));
          }, ['status', 'cart', 'commerce']);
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
      unsubscribe = subscribeCommerceView(renderCart, ['status', 'cart', 'commerce']);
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
    lastCartInputs = undefined;
    lastAuthInputs = undefined;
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
      const expanded = nav.querySelector('.nav-drop > button[aria-expanded="true"]');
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
    win.addEventListener('pagehide', () => {
      closeDropdowns();
      customerName.textContent = '';
      updateAccountToggle(accountConfig.checking);
      lastAuthInputs = undefined;
    }, { signal });
    win.addEventListener('pageshow', (event) => {
      if (event.persisted) renderAuthentication();
    }, { signal });
    signOut.button.addEventListener('click', () => {
      getAuthController().logout().catch(() => {
        if (connected) authAnnouncement.textContent = 'Sign out could not be confirmed. Check your session.';
      });
    }, { signal });
    retryAuth.button.addEventListener('click', () => {
      getAuthController().restoreSession().catch(() => {
        if (connected) authAnnouncement.textContent = 'Authentication is unavailable. Try again later.';
      });
    }, { signal });
    [APPLICATION_EVENTS.AUTH_STATE_CHANGED, APPLICATION_EVENTS.AUTH_OPERATION_CHANGED]
      .forEach((name) => applicationEvents.subscribe(name, renderAuthentication, { signal }));
    observer = new win.MutationObserver(() => {
      if (!block.isConnected || !block.contains(wrapper)) disconnect();
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    setMenu(false);
    renderAuthentication();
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
