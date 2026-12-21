import * as store from '../state/app-state.js';
import { getDiscoveryPricing } from '../services/product-pricing-service.js';
import createProductDetailContext from './product-detail-context.js';
import readProductSource from '../config/product-source.js';
import { cartSourceForPath } from '../utils/product-navigation.js';

const sections = new WeakMap();
const detailContexts = new WeakMap();
const commerceLifecycles = new WeakMap();
const registrations = new Set();
const blocks = new WeakMap();
let observer;
let scopeSequence = 0;

function reportCallbackFailure() {
  try { console.error('Discovery Context callback failed.'); } catch {
    // Diagnostics must not interrupt notifications or cleanup.
  }
}

function notifyCallback(options, name, ...args) {
  try {
    Promise.resolve(options[name]?.(...args)).catch(reportCallbackFailure);
  } catch {
    reportCallbackFailure();
  }
}

export function registerCommerceLifecycle(doc) {
  if (!commerceLifecycles.has(doc)) {
    const resume = (event) => {
      if (event.type === 'pageshow' && !event.persisted) return;
      if (event.type === 'visibilitychange' && doc.visibilityState !== 'visible') return;
      const expected = cartSourceForPath(doc.location.pathname);
      const metadata = readProductSource(doc);
      const selection = store.getProductSourceSelection();
      if (expected && (metadata.count !== 1 || metadata.value !== expected
        || !selection?.explicit || selection.source !== expected)) return;
      if (event.type === 'pageshow' && store.getState().commerce.mode === 'guest') {
        store.resumeCommerce();
      }
      if (expected) store.refreshProducts().catch(() => {});
    };
    doc.addEventListener('visibilitychange', resume);
    doc.defaultView.addEventListener('pageshow', resume);
    commerceLifecycles.set(doc, { count: 0, resume });
  }
  const entry = commerceLifecycles.get(doc);
  entry.count += 1;
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    entry.count -= 1;
    if (entry.count) return;
    doc.removeEventListener('visibilitychange', entry.resume);
    doc.defaultView.removeEventListener('pageshow', entry.resume);
    commerceLifecycles.delete(doc);
  };
}

export function createPriceFormatter(currency = '') {
  const locale = document.documentElement.lang || undefined;
  try {
    return new Intl.NumberFormat(locale, currency ? { style: 'currency', currency } : {});
  } catch {
    return new Intl.NumberFormat(locale);
  }
}

export { getDiscoveryPricing };

function contextFor(section, group) {
  if (!sections.has(section)) sections.set(section, new Map());
  const groups = sections.get(section);
  if (!groups.has(group)) {
    groups.set(group, {
      entries: new Set(), section, pricing: getDiscoveryPricing(section),
    });
  }
  return groups.get(group);
}

export function getProductDetailContext(doc = document) {
  if (!detailContexts.has(doc)) {
    detailContexts.set(doc, createProductDetailContext({
      store,
      pricing: getDiscoveryPricing(doc),
      url: doc.location.href,
      readSource: () => readProductSource(doc),
    }));
  }
  return detailContexts.get(doc);
}

function restoreLayout(context) {
  if (!context.layout) return;
  const { container, positions } = context.layout;
  positions.forEach(({ host, anchor }) => {
    if (container.parentElement && host.parentElement === container) {
      if (container.parentElement === context.section && anchor.parentNode === context.section) {
        anchor.replaceWith(host);
      } else {
        container.before(host);
      }
    }
    anchor.remove();
  });
  if (container.parentElement) container.remove();
  context.layout = null;
}

function updateLayout(context, snapshot) {
  const { filter, listing, sidebar } = snapshot;
  if (context.layout?.filter === filter && context.layout?.listing === listing && sidebar
    && filter.parentElement?.parentElement === context.layout.container
    && listing.parentElement?.parentElement === context.layout.container) return;
  restoreLayout(context);
  if (!sidebar) return;
  const hosts = [filter, listing].map((block) => block.parentElement);
  const names = ['advanced-search-filter-wrapper', 'product-listing-wrapper'];
  const eligible = hosts.every((host, index) => host?.parentElement === context.section
    && host.classList.contains(names[index]) && host.children.length === 1
    && host.firstElementChild === [filter, listing][index]
    && [...host.childNodes].every((child) => child.nodeType === 1 || !child.textContent.trim()));
  if (!eligible || hosts[0] === hosts[1]) return;
  const container = document.createElement('div');
  container.className = 'product-discovery-pair';
  const positions = hosts.map((host) => {
    const anchor = document.createComment('discovery block position');
    host.before(anchor);
    return { host, anchor };
  });
  const first = [...context.section.children].find((child) => hosts.includes(child));
  first.before(container);
  container.append(...hosts);
  context.layout = {
    container, positions, filter, listing,
  };
}

function notify(context) {
  scopeSequence += 1;
  const scopeId = `discovery-${scopeSequence}`;
  context.scopeId = scopeId;
  const entries = [...context.entries];
  const listings = entries.filter((entry) => entry.options.role === 'listing');
  const filters = entries.filter((entry) => entry.options.role === 'filter');
  const comparisons = entries.filter((entry) => entry.options.role === 'comparison');
  const ambiguous = listings.length > 1 || filters.length > 1;
  const paired = listings.length === 1 && filters.length === 1;
  const snapshot = {
    scopeId,
    pricing: context.pricing,
    listingFormatter: listings.length === 1 ? listings[0].options.formatter : null,
    listingWarning: listings.length > 1
      ? 'Use one Product Listing per Discovery group in this section.' : '',
    formatter: paired ? listings[0].options.formatter : null,
    listing: paired ? listings[0].block : null,
    comparisonListing: listings.length === 1 ? listings[0].block : null,
    comparison: comparisons[0]?.block ?? null,
    filter: paired ? filters[0].block : null,
    sidebar: paired && filters[0].options.sidebar === true,
    warning: ambiguous && filters.length
      ? 'Use one Filter and one Product Listing per Discovery group in this section.' : '',
  };
  updateLayout(context, snapshot);
  entries.forEach((entry) => {
    if (context.scopeId === scopeId && context.entries.has(entry)) {
      notifyCallback(entry.options, 'onContext', snapshot);
    }
  });
}

function detach(entry) {
  entry.context.entries.delete(entry);
  notify(entry.context);
}

function monitor() {
  if (observer) return;
  observer = new MutationObserver(() => {
    [...registrations].forEach((entry) => {
      if (!entry.block.isConnected) {
        entry.dispose();
        return;
      }
      const section = entry.block.closest('.section') || entry.block.ownerDocument;
      if (section !== entry.section) {
        detach(entry);
        entry.section = section;
        entry.context = contextFor(section, entry.options.group);
        entry.context.entries.add(entry);
        notify(entry.context);
      }
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

export function registerDiscovery(block, options) {
  blocks.get(block)?.dispose();
  const section = block.closest('.section') || block.ownerDocument;
  const normalized = { ...options, group: options.group?.trim() || 'default' };
  const context = contextFor(section, normalized.group);
  const entry = {
    block, section, options: normalized, context,
  };
  entry.dispose = () => {
    if (!registrations.delete(entry)) return;
    if (blocks.get(block) === entry) blocks.delete(block);
    try {
      detach(entry);
    } finally {
      notifyCallback(options, 'onDisconnect');
      if (!registrations.size) {
        observer?.disconnect();
        observer = null;
      }
    }
  };
  blocks.set(block, entry);
  registrations.add(entry);
  context.entries.add(entry);
  notify(context);
  monitor();
  return entry.dispose;
}
