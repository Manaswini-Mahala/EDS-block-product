import { loadCSS } from '../aem.js';

const controllers = new WeakMap();
const stylesheet = new URL('../../styles/toast-notification.css', import.meta.url);
const DISMISS_TRANSITION_MS = 180;

function controllerFor(doc) {
  if (controllers.has(doc)) return controllers.get(doc);
  let active;
  const stylesReady = loadCSS(stylesheet.href).then(() => true, (error) => {
    // eslint-disable-next-line no-console
    console.error('Unable to load notification styles.', error);
    return false;
  });

  function remove(entry) {
    entry.cleanup();
    entry.node.remove();
    if (active === entry) active = null;
  }

  function dismiss(owner, immediate = false, restoreFocus = false) {
    const entry = active;
    if (!entry || entry.owner !== owner) return;
    entry.cleanup();
    if (restoreFocus && entry.node.contains(doc.activeElement)) {
      const target = entry.returnFocus?.();
      if (target?.isConnected && !target.disabled) target.focus({ preventScroll: true });
    }
    if (immediate) remove(entry);
    else {
      entry.node.dataset.leaving = 'true';
      entry.removeTimer = setTimeout(() => remove(entry), DISMISS_TRANSITION_MS);
    }
  }

  function show(owner, options, getPosition) {
    const {
      type = 'success', title, message, action, duration = 5000, returnFocus,
    } = options;
    if (!['success', 'error'].includes(type) || typeof title !== 'string'
      || typeof message !== 'string' || !Number.isFinite(duration) || duration < 0) {
      throw new TypeError('Invalid toast notification options.');
    }
    if (action) {
      const url = new URL(action.href, doc.baseURI);
      if (!['http:', 'https:'].includes(url.protocol) || typeof action.label !== 'string') {
        throw new TypeError('Invalid toast action link.');
      }
    }
    if (active) remove(active);
    const node = doc.createElement('aside');
    node.className = 'toast-notification';
    node.dataset.type = type;
    node.hidden = true;
    const icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.classList.add('toast-notification-icon');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '2');
    icon.setAttribute('stroke-linecap', 'round');
    icon.setAttribute('stroke-linejoin', 'round');
    icon.setAttribute('aria-hidden', 'true');
    const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', type === 'success'
      ? 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM7 12l3 3 7-7'
      : 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 7v6M12 17h.01');
    icon.append(path);
    const copy = doc.createElement('div');
    copy.className = 'toast-notification-copy';
    const announcement = doc.createElement('div');
    announcement.setAttribute('role', type === 'error' ? 'alert' : 'status');
    announcement.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');
    announcement.setAttribute('aria-atomic', 'true');
    const heading = doc.createElement('strong');
    heading.className = 'toast-notification-title';
    const text = doc.createElement('p');
    text.className = 'toast-notification-message';
    announcement.append(heading, text);
    copy.append(announcement);
    if (action) {
      const link = doc.createElement('a');
      link.className = 'toast-notification-action';
      link.href = action.href;
      link.textContent = action.label;
      copy.append(link);
    }
    const close = doc.createElement('button');
    close.type = 'button';
    close.className = 'toast-notification-close';
    close.textContent = '\u00d7';
    close.setAttribute('aria-label', 'Dismiss notification');
    node.append(icon, copy, close);
    doc.body.append(node);
    const entry = {
      owner,
      node,
      returnFocus,
      remaining: duration,
      started: 0,
      timer: null,
      removeTimer: null,
      hovered: false,
      focused: false,
    };
    active = entry;

    function position() {
      if (active !== entry) return;
      const { placement = 'top', offset = 0 } = getPosition?.() ?? {};
      node.dataset.placement = placement;
      node.style.setProperty('--toast-offset', `${offset}px`);
    }

    function resume() {
      if (active !== entry || entry.hovered || entry.focused || !duration
        || node.dataset.leaving === 'true' || node.hidden) return;
      clearTimeout(entry.timer);
      entry.started = Date.now();
      entry.timer = setTimeout(() => dismiss(owner), entry.remaining);
    }

    function pause() {
      if (!entry.timer) return;
      clearTimeout(entry.timer);
      entry.timer = null;
      entry.remaining = Math.max(0, entry.remaining - (Date.now() - entry.started));
    }

    function enter() { entry.hovered = true; pause(); }
    function leave() { entry.hovered = false; resume(); }
    function focusIn() { entry.focused = true; pause(); }
    function focusOut(event) {
      entry.focused = node.contains(event.relatedTarget);
      if (!entry.focused) resume();
    }
    function closeClick() { dismiss(owner, false, true); }
    const events = [
      ['pointerenter', enter], ['pointerleave', leave],
      ['focusin', focusIn], ['focusout', focusOut],
    ];
    events.forEach(([name, listener]) => node.addEventListener(name, listener));
    close.addEventListener('click', closeClick);
    doc.defaultView.addEventListener('resize', position);
    doc.addEventListener('scroll', position, { capture: true, passive: true });
    const observer = new doc.defaultView.MutationObserver(() => {
      if (!node.isConnected) remove(entry);
      else position();
    });
    observer.observe(doc.body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'],
    });
    entry.cleanup = () => {
      clearTimeout(entry.timer);
      clearTimeout(entry.removeTimer);
      events.forEach(([name, listener]) => node.removeEventListener(name, listener));
      close.removeEventListener('click', closeClick);
      doc.defaultView.removeEventListener('resize', position);
      doc.removeEventListener('scroll', position, true);
      observer.disconnect();
    };
    position();
    stylesReady.then((loaded) => {
      if (active !== entry || !node.isConnected) return;
      if (!loaded) {
        remove(entry);
        return;
      }
      node.hidden = false;
      heading.textContent = title;
      text.textContent = message;
      resume();
    });
  }

  const controller = { show, dismiss };
  controllers.set(doc, controller);
  return controller;
}

export default function createToastNotification(doc = document, { getPosition } = {}) {
  const controller = controllerFor(doc);
  const owner = {};
  return {
    show: (options) => controller.show(owner, options, getPosition),
    dismiss: () => controller.dismiss(owner),
    dispose: () => controller.dismiss(owner, true),
  };
}
