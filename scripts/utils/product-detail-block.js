import { getProductDetailContext } from './product-discovery-context.js';

const documents = new WeakMap();
const messages = {
  loading: 'Loading product...',
  'missing-id': 'No product selected.',
  'invalid-id': 'This product link is invalid.',
  'not-found': 'Product not found.',
  'loading-error': 'Product could not be loaded.',
};

export function productDetailMessage(snapshot) {
  return messages[snapshot.status] || '';
}

export function watchProductDetail(block, render, onDisconnect) {
  const doc = block.ownerDocument;
  const context = getProductDetailContext(doc);
  let active = false;
  let unsubscribe;
  let registration;

  function disconnect() {
    if (!active) return;
    active = false;
    unsubscribe?.();
    unsubscribe = null;
    registration.entries.delete(disconnect);
    if (!registration.entries.size) {
      registration.observer.disconnect();
      documents.delete(doc);
    }
    onDisconnect?.();
  }

  function connect() {
    if (active) return;
    active = true;
    if (!documents.has(doc)) {
      const entries = new Map();
      const observer = new doc.defaultView.MutationObserver(() => {
        [...entries].forEach(([dispose, element]) => {
          if (!element.isConnected) dispose();
        });
      });
      observer.observe(doc.documentElement, { childList: true, subtree: true });
      documents.set(doc, { entries, observer });
    }
    registration = documents.get(doc);
    registration.entries.set(disconnect, block);
    const off = context.subscribe((snapshot) => {
      if (active) render(snapshot);
    });
    if (active) unsubscribe = off;
    else off();
  }

  return { connect, disconnect, retry: () => context.retry() };
}
