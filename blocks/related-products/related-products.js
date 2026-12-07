import { getProductSourceSelection } from '../../scripts/state/app-state.js';
import { selectRelatedProducts } from '../../scripts/selectors/related-product-selectors.js';
import { getDiscoveryPricing } from '../../scripts/utils/product-discovery-context.js';
import { productDetailMessage, watchProductDetail } from '../../scripts/utils/product-detail-block.js';
import { buildProductUrl } from '../../scripts/utils/product-navigation.js';

const instances = new WeakMap();
let sequence = 0;

export default function decorate(block) {
  const existing = instances.get(block);
  if (existing && block.contains(existing.content)) {
    existing.connect();
    return;
  }
  existing?.lifecycle.disconnect();
  const doc = block.ownerDocument;
  const pricing = getDiscoveryPricing(doc);
  const locale = doc.documentElement.lang || undefined;
  function element(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const authored = element('div', 'related-products-authored');
  authored.append(...block.childNodes);
  let heading = authored.querySelector('h1, h2, h3, h4, h5, h6');
  if (!heading) {
    heading = element('h2', 'related-products-heading', 'Related Products');
    authored.prepend(heading);
  }
  sequence += 1;
  if (!heading.id) heading.id = `related-products-heading-${sequence}`;
  const headingTag = `h${Math.min(Number(heading.tagName.substring(1)) + 1, 6)}`;
  const status = element('p', 'related-products-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  const retry = element('button', 'related-products-retry', 'Try again');
  retry.type = 'button';
  const content = element('section', 'related-products-content');
  content.setAttribute('aria-labelledby', heading.id);
  const notice = element('p', 'related-products-price-notice');
  notice.setAttribute('role', 'status');
  notice.setAttribute('aria-atomic', 'true');
  const list = element('ul', 'related-products-list');
  const empty = element('p', 'related-products-empty', 'No related products found.');
  content.append(notice, list, empty);
  block.replaceChildren(authored, status, retry, content);
  let currentProduct;
  let catalogue;
  let rows = [];
  let listeners;
  let mediaListeners;

  function reconcileImage(row) {
    if (!row.image?.complete) return;
    const loaded = row.image.naturalWidth > 0;
    row.image.hidden = !loaded;
    row.fallback.hidden = loaded;
  }

  function bindImages() {
    mediaListeners?.abort();
    mediaListeners = new doc.defaultView.AbortController();
    rows.forEach((row) => {
      if (!row.image) return;
      const options = { signal: mediaListeners.signal };
      row.image.addEventListener('load', () => reconcileImage(row), options);
      row.image.addEventListener('error', () => reconcileImage(row), options);
      reconcileImage(row);
    });
  }

  function card(product, source) {
    const node = element('li', 'related-products-card');
    node.dataset.productId = product.id;
    const media = element('div', 'related-products-media');
    const fallback = element('span', 'related-products-image-fallback', 'Image unavailable');
    media.append(fallback);
    let image;
    if (product.image?.trim()) {
      image = element('img');
      image.alt = product.name;
      image.width = 480;
      image.height = 360;
      image.loading = 'lazy';
      image.decoding = 'async';
      image.src = product.image;
      media.append(image);
    }
    const body = element('div', 'related-products-card-content');
    const title = element(headingTag, 'related-products-name');
    const link = element('a', 'related-products-link', product.name);
    link.href = buildProductUrl(product.id, source);
    title.append(link);
    body.append(title);
    if (product.brand?.trim()) body.append(element('p', 'related-products-brand', product.brand));
    if (product.description?.trim()) {
      body.append(element('p', 'related-products-description', product.description));
    }
    const price = element('p', 'related-products-price');
    body.append(price);
    if (typeof product.availability === 'boolean') {
      const availability = element('p', 'related-products-availability', product.availability
        ? 'In stock' : 'Out of stock');
      availability.dataset.available = String(product.availability);
      body.append(availability);
    }
    node.append(media, body);
    return {
      node, product, price, image, fallback,
    };
  }

  function render(snapshot) {
    block.dataset.productStatus = snapshot.status;
    block.setAttribute('aria-busy', String(snapshot.status === 'loading'));
    status.textContent = productDetailMessage(snapshot);
    retry.hidden = snapshot.status !== 'loading-error';
    content.hidden = snapshot.status !== 'ready';
    if (snapshot.status !== 'ready') return;
    if (currentProduct !== snapshot.product || catalogue !== snapshot.appState.products) {
      currentProduct = snapshot.product;
      catalogue = snapshot.appState.products;
      const { source } = getProductSourceSelection();
      rows = selectRelatedProducts(currentProduct, catalogue)
        .map((product) => card(product, source));
      list.replaceChildren(...rows.map(({ node }) => node));
      list.hidden = !rows.length;
      empty.hidden = rows.length > 0;
      bindImages();
    }
    rows.forEach(({ product, price }) => {
      const formatted = pricing.formatPrice(product.id, locale);
      const unavailable = !Number.isFinite(product.price)
        || ['ready', 'error'].includes(snapshot.pricing.status);
      const text = formatted ?? (unavailable ? 'Price unavailable' : 'Loading price...');
      if (price.textContent !== text) price.textContent = text;
    });
    const { quote, targetCurrency } = snapshot.pricing;
    const text = rows.length && snapshot.pricing.status === 'ready' && quote.target !== targetCurrency
      ? `Prices shown in ${quote.target} instead of ${targetCurrency}.` : '';
    notice.hidden = !text;
    if (notice.textContent !== text) notice.textContent = text;
  }

  const lifecycle = watchProductDetail(block, render, () => {
    listeners?.abort();
    mediaListeners?.abort();
    listeners = null;
    mediaListeners = null;
  });
  function connect() {
    if (!listeners) {
      listeners = new doc.defaultView.AbortController();
      retry.addEventListener('click', () => {
        if (block.isConnected) lifecycle.retry();
      }, { signal: listeners.signal });
      bindImages();
    }
    lifecycle.connect();
  }
  instances.set(block, { content, lifecycle, connect });
  connect();
}
