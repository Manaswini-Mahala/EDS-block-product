/* eslint no-use-before-define: ["error", { "functions": false }] */
import { authState, captureCustomerAccess } from '../../scripts/state/auth-state.js';
import getAuthController, { initializeAuthentication } from '../../scripts/controllers/auth-controller.js';
import loadNavigation, {
  accountNavigationLabels as labels, accountLayoutDesktopMedia,
} from '../../scripts/config/account-navigation.js';
import {
  buildAuthModeUrl, validateAuthDestination,
} from '../../scripts/utils/auth-navigation.js';
import { returnPaths } from '../../scripts/config/returns.js';

/** @type {WeakMap<HTMLElement, {content: HTMLElement, destroy: () => void}>} */
const instances = new WeakMap();
let sequence = 0;
/** @param {HTMLElement} block */
export function readAccountNavigationSettings(block) {
  /** @type {{heading: string, logout: string}} */
  const settings = { heading: labels.heading, logout: labels.logout };
  const seen = new Set();
  Array.from(block.children).forEach((row) => {
    const cells = Array.from(row.children);
    const key = cells[0]?.textContent?.trim().toLowerCase();
    const value = cells[1]?.textContent?.trim();
    if (cells.length !== 2 || !['heading', 'logout label'].includes(key ?? '')
      || seen.has(key) || !value || value.length > 200) throw new TypeError(labels.configuration);
    seen.add(key);
    if (key === 'heading') settings.heading = value;
    else settings.logout = value;
  });
  return settings;
}
/** @param {HTMLElement} block
 * @param {{state?: import('../../scripts/models/auth').AuthState,
 * controller?: ReturnType<typeof getAuthController>, loader?: typeof loadNavigation,
 * initialize?: () => Promise<void>,
 * media?: Pick<MediaQueryList,
 * 'matches'|'addEventListener'|'removeEventListener'>}} [dependencies] */
export default function decorate(block, dependencies = {}) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) return previous;
  previous?.destroy();
  const doc = block.ownerDocument;
  const win = doc.defaultView;
  if (!win) throw new TypeError('Account navigation requires a document window.');
  /** @type {ReturnType<typeof readAccountNavigationSettings>} */
  let settings;
  try { settings = readAccountNavigationSettings(block); } catch {
    const error = doc.createElement('p');
    error.setAttribute('role', 'alert');
    error.textContent = labels.configuration;
    block.replaceChildren(error);
    return undefined;
  }
  const state = dependencies.state ?? authState;
  const controller = dependencies.controller ?? getAuthController();
  const loader = dependencies.loader ?? loadNavigation;
  const media = dependencies.media ?? win.matchMedia?.(accountLayoutDesktopMedia);
  const lifetime = new AbortController();
  let destroyed = false;
  let generation = 0;
  let loading = false;
  let failed = false;
  let active = true;
  let lastLinks = '';
  let expanded = false;
  /** @type {number | undefined} */
  let lastEpoch;
  /** @type {Awaited<ReturnType<typeof loadNavigation>> | null} */
  let items = null;
  /** @param {keyof HTMLElementTagNameMap} tag @param {string} [className] */
  function element(tag, className = '') {
    const node = doc.createElement(tag);
    node.className = className;
    return node;
  }
  const content = element('aside', 'account-navigation-card');
  const heading = element('h2');
  heading.textContent = settings.heading;
  const identity = element('div', 'account-navigation-identity');
  const avatar = element('span', 'account-navigation-avatar');
  avatar.setAttribute('aria-hidden', 'true');
  const details = element('div');
  const name = element('strong');
  name.className = 'account-navigation-name';
  const email = element('span', 'account-navigation-email');
  const greeting = element('span', 'account-navigation-greeting');
  const accountLabel = element('span', 'account-navigation-mobile-label');
  accountLabel.textContent = settings.heading;
  details.append(name, email, greeting, accountLabel);
  identity.append(avatar, details);
  const status = element('p', 'account-navigation-status');
  status.setAttribute('role', 'status');
  const nav = element('nav');
  nav.setAttribute('aria-label', settings.heading);
  const links = element('ul', 'account-navigation-links');
  nav.append(links);
  const panel = element('div', 'account-navigation-panel');
  panel.id = `account-navigation-panel-${sequence += 1}`;
  const trigger = doc.createElement('button');
  trigger.type = 'button';
  trigger.className = 'account-navigation-trigger ds-focus';
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-controls', panel.id);
  const triggerIcon = element('span', 'account-navigation-icon');
  triggerIcon.setAttribute('aria-hidden', 'true');
  const triggerLabel = element('span', 'account-navigation-trigger-label');
  const chevron = element('span', 'account-navigation-icon account-navigation-chevron');
  chevron.setAttribute('aria-hidden', 'true');
  trigger.append(triggerIcon, triggerLabel, chevron);
  const retry = doc.createElement('button');
  retry.type = 'button';
  retry.className = 'ds-button ds-button-outline';
  retry.textContent = labels.retry;
  const signin = doc.createElement('a');
  signin.className = 'ds-button ds-button-primary';
  signin.textContent = labels.signin;
  const currentPath = doc.location.pathname + doc.location.search;
  const destination = validateAuthDestination(currentPath, doc.location.href);
  signin.href = buildAuthModeUrl(
    'login',
    destination?.startsWith('/account/') ? destination : '/account/profile',
    doc.location.href,
  );
  const logout = doc.createElement('button');
  logout.type = 'button';
  logout.className = 'account-navigation-logout ds-button ds-button-quiet';
  const logoutIcon = element('span', 'account-navigation-icon account-navigation-icon-logout');
  logoutIcon.setAttribute('aria-hidden', 'true');
  logout.append(logoutIcon, doc.createTextNode(settings.logout));
  panel.append(nav, retry, signin, logout);
  content.append(heading, identity, status, trigger, panel);
  block.replaceChildren(content);
  function applyDisclosure() {
    const verified = active && !!captureCustomerAccess(state);
    const mobile = media?.matches === false;
    if (!verified || !mobile) expanded = false;
    trigger.hidden = !verified || !mobile;
    trigger.setAttribute('aria-expanded', String(expanded));
    panel.hidden = verified && mobile && !expanded;
  }
  function render() {
    if (destroyed) return;
    const snapshot = state.getSnapshot();
    const access = active ? captureCustomerAccess(state) : null;
    const customer = access ? snapshot.customer : null;
    if (lastEpoch !== access?.epoch) expanded = false;
    lastEpoch = access?.epoch;
    identity.hidden = !customer;
    name.textContent = customer?.fullName ?? '';
    greeting.textContent = customer ? labels.greeting.replace('{name}', customer.fullName) : '';
    email.textContent = customer?.email ?? '';
    avatar.textContent = customer
      ? customer.fullName.trim().split(/\s+/).filter((word, index, words) => (
        index === 0 || index === words.length - 1
      )).map((word) => Array.from(word)[0])
        .join('')
        .toUpperCase() : '';
    nav.hidden = !customer || !items;
    const selected = items?.find((item) => item.path === doc.location.pathname
      || (item.id === 'returns' && doc.location.pathname === returnPaths.request));
    triggerLabel.textContent = selected?.label ?? settings.heading;
    triggerIcon.className = `account-navigation-icon account-navigation-icon-${selected?.icon ?? 'user'}`;
    const key = JSON.stringify([access?.epoch, customer ? items : null, doc.location.pathname]);
    if (lastLinks !== key) {
      links.replaceChildren(...(customer ? items ?? [] : []).map((item) => {
        const row = element('li');
        const link = doc.createElement('a');
        link.href = item.path;
        link.className = 'ds-focus';
        const icon = element('span', `account-navigation-icon account-navigation-icon-${item.icon}`);
        icon.setAttribute('aria-hidden', 'true');
        link.append(icon, doc.createTextNode(item.label));
        if (selected?.id === item.id) link.setAttribute('aria-current', 'page');
        row.append(link);
        return row;
      }));
    }
    lastLinks = key;
    logout.hidden = !customer;
    logout.disabled = snapshot.operation.phase === 'pending';
    signin.hidden = snapshot.status !== 'anonymous';
    retry.hidden = snapshot.status !== 'unavailable' && (!customer || !failed);
    retry.textContent = snapshot.status === 'unavailable' ? labels.retrySession : labels.retry;
    retry.disabled = loading || snapshot.operation.phase === 'pending';
    let message = '';
    if (!customer && snapshot.status !== 'anonymous') {
      message = snapshot.status === 'unavailable'
        ? labels.unavailable : labels.checking;
    } else if (customer && snapshot.operation.kind === 'logout'
      && snapshot.operation.phase === 'failed') message = labels.logoutFailed;
    else if (customer && loading) message = labels.loading;
    else if (customer && failed) message = labels.configuration;
    else if (customer && items?.length === 0) message = labels.empty;
    status.textContent = message;
    status.hidden = !message;
    applyDisclosure();
  }
  function load() {
    if (loading || destroyed) return;
    loading = true;
    failed = false;
    generation += 1;
    const current = generation;
    render();
    Promise.resolve().then(() => loader(doc.location.href)).then((value) => {
      if (!destroyed && current === generation) items = value;
    }).catch(() => {
      if (!destroyed && current === generation) { failed = true; items = null; }
    })
      .finally(() => {
        if (!destroyed && current === generation) { loading = false; render(); }
      });
  }
  const off = state.subscribe(render);
  trigger.addEventListener('click', () => {
    if (!active || !captureCustomerAccess(state) || media?.matches !== false) return;
    expanded = !expanded;
    applyDisclosure();
  }, { signal: lifetime.signal });
  content.addEventListener('keydown', (event) => {
    if (!('key' in event) || event.key !== 'Escape' || !expanded) return;
    event.preventDefault();
    expanded = false;
    applyDisclosure();
    trigger.focus();
  }, { signal: lifetime.signal });
  nav.addEventListener('click', (event) => {
    if (!(event.target instanceof win.Element) || !event.target.closest('a')) return;
    expanded = false;
    applyDisclosure();
  }, { signal: lifetime.signal });
  function mediaChanged() {
    const focused = doc.activeElement;
    expanded = false;
    render();
    if (panel.hidden && focused && panel.contains(focused)) trigger.focus();
    else if (focused === trigger && trigger.hidden) {
      const activeLink = Array.from(links.querySelectorAll('a'))
        .find((link) => link.hasAttribute('aria-current'));
      (activeLink ?? links.querySelector('a') ?? (!logout.hidden ? logout : null))?.focus();
    }
  }
  media?.addEventListener('change', mediaChanged);
  retry.addEventListener('click', () => {
    if (state.getSnapshot().status !== 'unavailable') { load(); return; }
    controller.restoreSession().catch(() => {
      if (!destroyed) { status.textContent = labels.unavailable; status.hidden = false; }
    });
  }, { signal: lifetime.signal });
  logout.addEventListener('click', () => {
    if (logout.disabled || !captureCustomerAccess(state)) return;
    expanded = false;
    applyDisclosure();
    controller.logout().catch(() => {
      if (!destroyed) { render(); status.textContent = labels.logoutFailed; status.hidden = false; }
    });
  }, { signal: lifetime.signal });
  win.addEventListener('pagehide', () => {
    active = false; render();
  }, { signal: lifetime.signal });
  win.addEventListener('pageshow', () => { active = true; render(); }, { signal: lifetime.signal });
  const observer = new win.MutationObserver(() => {
    if (!block.isConnected || !block.contains(content)) destroy();
  });
  observer.observe(doc.body, { childList: true, subtree: true });
  function destroy() {
    if (destroyed) return;
    destroyed = true; generation += 1; lifetime.abort(); observer.disconnect(); off();
    media?.removeEventListener('change', mediaChanged);
    greeting.textContent = '';
    name.textContent = ''; email.textContent = ''; avatar.textContent = ''; links.replaceChildren();
    content.remove(); instances.delete(block);
  }
  const instance = { content, destroy };
  instances.set(block, instance);
  load();
  (dependencies.initialize ?? (() => initializeAuthentication(doc)))().catch(() => {
    if (!destroyed) { status.textContent = labels.unavailable; status.hidden = false; }
  });
  return instance;
}
