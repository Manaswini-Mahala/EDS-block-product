import { getProductDetailContext } from '../controllers/product-discovery-context.js';

const documents = new WeakMap();
const messages = {
  loading: 'Loading product...',
  'missing-id': 'No product selected.',
  'invalid-id': 'This product link is invalid.',
  'not-found': 'Product not found.',
  'loading-error': 'Product could not be loaded.',
  'invalid-configuration': 'The requested product configuration is not available.',
};

export const productDemonstrationDisclosure = 'Demonstration configurations and supplementary details are not manufacturer-verified. Confirm specifications and policies with the seller.';

export function hasProductDemonstration(product) {
  return product.pdpContentProvenance?.kind === 'demonstration'
    || (product.variants?.groups ?? product.variantGroups)
      ?.some((group) => group.provenance === 'demonstration') === true;
}

export function productSpecificationLabel(key) {
  const acronyms = ['ram', 'sku', 'cpu', 'gpu', 'ssd', 'hdd', 'usb'];
  return key.replace(/_+/g, ' ').replace(/\b[a-z]+\b/gi, (word) => (
    acronyms.includes(word.toLowerCase()) ? word.toUpperCase()
      : word[0].toUpperCase() + word.slice(1)
  ));
}

function restoreTitle(entry) {
  if (!entry.heading) return;
  const { anchor, host } = entry.heading;
  if (anchor.parentNode) anchor.before(entry.title);
  host.remove();
  anchor.remove();
  entry.heading = null;
}

function synchronizePresentation(registration) {
  const entries = [...registration.entries.values()];
  entries.forEach((entry) => {
    const { block, title } = entry;
    if (!title) return;
    const section = block.closest('.section');
    const galleryHosts = section
      ? [...section.children].filter((host) => host.classList.contains('product-image-gallery-wrapper')
        && host.querySelector('.product-image-gallery')) : [];
    const informationHosts = section
      ? [...section.children].filter((host) => host.classList.contains('product-information-wrapper'))
      : [];
    const eligible = !registration.desktop.matches && entry.ready && galleryHosts.length === 1
      && informationHosts.length === 1 && block.parentElement === informationHosts[0];
    if (!eligible || (entry.heading && entry.heading.host.parentElement !== section)) {
      restoreTitle(entry);
    }
    if (!eligible || entry.heading) return;
    const anchor = block.ownerDocument.createComment('Product title position');
    title.before(anchor);
    const host = block.ownerDocument.createElement('div');
    host.className = 'product-detail-heading-wrapper';
    galleryHosts[0].before(host);
    host.append(title);
    entry.heading = { anchor, host };
  });
  const candidates = entries.filter((entry) => entry.ready
    && entry.disclosure?.dataset.productDisclosure === 'demonstration');
  candidates.forEach((entry) => {
    const scope = entry.block.closest('.section') || entry.block;
    const peers = candidates.filter((peer) => (peer.block.closest('.section') || peer.block) === scope);
    const preferred = peers.find((peer) => peer.block.classList.contains('product-information'))
      || peers[0];
    entry.disclosure.hidden = entry !== preferred;
  });
}

export function productDetailMessage(snapshot) {
  if (snapshot.status === 'configuration-required') {
    if (!snapshot.variantGroups.length) {
      return 'This configuration is no longer available. Reload the product page to review current options.';
    }
    return snapshot.variantStatus === 'nonexistent'
      ? 'This configuration is not offered. Choose different options.'
      : 'Choose an option for each group to see this configuration.';
  }
  return messages[snapshot.status] || '';
}

export function watchProductDetail(block, render, onDisconnect, { title, disclosure } = {}) {
  const doc = block.ownerDocument;
  const context = getProductDetailContext(doc);
  let active = false;
  let unsubscribe;
  let registration;
  const entry = {
    block, title, disclosure, ready: false, heading: null,
  };

  function disconnect() {
    if (!active) return;
    active = false;
    unsubscribe?.();
    unsubscribe = null;
    restoreTitle(entry);
    registration.entries.delete(disconnect);
    synchronizePresentation(registration);
    if (!registration.entries.size) {
      registration.observer.disconnect();
      registration.desktop.removeEventListener('change', registration.refresh);
      documents.delete(doc);
    }
    onDisconnect?.();
  }

  function connect() {
    if (active) return;
    active = true;
    if (!documents.has(doc)) {
      const entries = new Map();
      const desktop = doc.defaultView.matchMedia('(min-width: 900px)');
      const refresh = () => {
        [...entries].forEach(([dispose, item]) => {
          if (!item.block.isConnected) dispose();
        });
        if (entries.size) synchronizePresentation(documents.get(doc));
      };
      const observer = new doc.defaultView.MutationObserver(refresh);
      observer.observe(doc.documentElement, { childList: true, subtree: true });
      desktop.addEventListener('change', refresh);
      documents.set(doc, {
        entries, observer, desktop, refresh,
      });
    }
    registration = documents.get(doc);
    registration.entries.set(disconnect, entry);
    const off = context.subscribe((snapshot) => {
      if (active) {
        entry.ready = snapshot.status === 'ready';
        render(snapshot);
        synchronizePresentation(registration);
      }
    });
    if (active) unsubscribe = off;
    else off();
  }

  return { connect, disconnect, retry: () => context.retry() };
}
