import { getProductSourceSelection } from '../../scripts/state/app-state.js';
import { selectRelatedProducts } from '../../scripts/selectors/related-product-selectors.js';
import { getDiscoveryPricing } from '../../scripts/controllers/product-discovery-context.js';
import { productDetailMessage, watchProductDetail } from '../../scripts/utils/product-detail-block.js';
import { buildProductUrl } from '../../scripts/utils/product-navigation.js';
import {
  PRODUCT_PRICE_LOADING_TEXT, PRODUCT_PRICE_UNAVAILABLE_TEXT, PRODUCT_IMAGE_UNAVAILABLE_TEXT,
} from '../../scripts/constants/product-constants.js';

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
    heading = element('h2', 'related-products-heading', 'You May Also Like');
    authored.prepend(heading);
  }
  sequence += 1;
  if (!heading.id) heading.id = `related-products-heading-${sequence}`;
  const headingTag = `h${Math.min(Number(heading.tagName.substring(1)) + 1, 6)}`;
  const toolbar = element('div', 'related-products-toolbar');
  const controls = element('div', 'related-products-controls');
  controls.hidden = true;
  const previous = element('button', 'related-products-previous ds-button-icon');
  const next = element('button', 'related-products-next ds-button-icon');
  [previous, next].forEach((button, index) => {
    button.type = 'button';
    button.title = index ? 'Next products' : 'Previous products';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-controls', `related-products-list-${sequence}`);
  });
  controls.append(previous, next);
  heading.before(toolbar);
  toolbar.append(heading, controls);
  const status = element('p', 'related-products-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  const retry = element('button', 'related-products-retry', 'Try again');
  retry.type = 'button';
  const content = element('section', 'related-products-content');
  content.setAttribute('aria-labelledby', heading.id);
  content.setAttribute('aria-roledescription', 'carousel');
  const notice = element('p', 'related-products-price-notice');
  notice.setAttribute('role', 'status');
  notice.setAttribute('aria-atomic', 'true');
  const list = element('ul', 'related-products-list');
  list.id = `related-products-list-${sequence}`;
  list.setAttribute('role', 'list');
  const range = element('p', 'related-products-range ds-visually-hidden');
  range.setAttribute('role', 'status');
  range.setAttribute('aria-atomic', 'true');
  const empty = element('p', 'related-products-empty', 'No related products found.');
  content.append(notice, list, range, empty);
  block.replaceChildren(authored, status, retry, content);
  let currentProduct;
  let catalogue;
  let rows = [];
  let listeners;
  let mediaListeners;
  let resizeObserver;
  let scrollTimer;
  let position = 0;
  let pageSize = 1;
  let lastWidth = 0;

  function updateWindow(start) {
    const lastPage = Math.max(0, Math.floor((rows.length - 1) / pageSize) * pageSize);
    position = Math.min(lastPage, Math.max(0, Math.round(start / pageSize) * pageSize));
    const end = Math.min(position + pageSize, rows.length);
    controls.hidden = rows.length <= pageSize || block.dataset.productStatus !== 'ready';
    previous.disabled = position === 0;
    next.disabled = end === rows.length;
    rows.forEach(({ node, link }, index) => {
      const visible = index >= position && index < end;
      node.inert = !visible;
      link.tabIndex = visible ? 0 : -1;
    });
    const text = rows.length ? `Products ${position + 1}\u2013${end} of ${rows.length}` : '';
    if (range.textContent !== text) range.textContent = text;
  }

  function stride() {
    return rows.length > 1
      ? Math.abs(rows[1].node.getBoundingClientRect().left
        - rows[0].node.getBoundingClientRect().left) : list.clientWidth;
  }

  function scrollToPosition(animate = false) {
    const direction = doc.defaultView.getComputedStyle(list).direction === 'rtl' ? -1 : 1;
    list.scrollTo({ left: position * stride() * direction, behavior: animate ? 'auto' : 'instant' });
  }

  function reconcileLayout() {
    doc.defaultView.clearTimeout(scrollTimer);
    pageSize = doc.defaultView.matchMedia('(min-width: 600px)').matches ? 2 : 1;
    lastWidth = list.clientWidth;
    list.classList.toggle('related-products-odd', pageSize === 2
      && rows.length > pageSize && rows.length % pageSize === 1);
    const focused = rows.findIndex(({ node }) => node.contains(doc.activeElement));
    updateWindow(Math.floor((focused < 0 ? position : focused) / pageSize) * pageSize);
    scrollToPosition();
  }

  function reconcileScroll() {
    doc.defaultView.clearTimeout(scrollTimer);
    const distance = stride();
    if (distance > 0) updateWindow(Math.abs(list.scrollLeft) / distance);
  }

  function advance(direction) {
    if (!block.isConnected) return;
    updateWindow(position + direction * pageSize);
    scrollToPosition(true);
  }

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
    const fallback = element('span', 'related-products-image-fallback', PRODUCT_IMAGE_UNAVAILABLE_TEXT);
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
    if (Number.isFinite(product.rating)) {
      const rating = element('p', 'related-products-rating ds-rating');
      rating.setAttribute('role', 'img');
      rating.setAttribute('aria-label', `Rating: ${product.rating} out of 5`);
      const star = element('span', 'related-products-star ds-rating-star');
      star.setAttribute('aria-hidden', 'true');
      rating.append(star, doc.createTextNode(String(product.rating)));
      body.append(rating);
    }
    const price = element('p', 'related-products-price');
    body.append(price);
    node.append(media, body);
    return {
      node, link, product, price, image, fallback,
    };
  }

  function render(snapshot) {
    block.dataset.productStatus = snapshot.status;
    block.setAttribute('aria-busy', String(snapshot.status === 'loading'));
    status.textContent = productDetailMessage(snapshot);
    retry.hidden = snapshot.status !== 'loading-error';
    content.hidden = snapshot.status !== 'ready';
    if (snapshot.status !== 'ready') {
      controls.hidden = true;
      return;
    }
    if (currentProduct !== snapshot.product || catalogue !== snapshot.appState.products) {
      currentProduct = snapshot.product;
      catalogue = snapshot.appState.products;
      const { source } = getProductSourceSelection();
      rows = selectRelatedProducts(currentProduct, catalogue, 6)
        .map((product) => card(product, source));
      list.replaceChildren(...rows.map(({ node }) => node));
      list.hidden = !rows.length;
      empty.hidden = rows.length > 0;
      bindImages();
      position = 0;
      reconcileLayout();
    }
    updateWindow(position);
    rows.forEach(({ product, price }) => {
      const formatted = pricing.formatPrice(product.id, locale);
      const unavailable = !Number.isFinite(product.price)
        || ['ready', 'error'].includes(snapshot.pricing.status);
      const text = formatted
        ?? (unavailable ? PRODUCT_PRICE_UNAVAILABLE_TEXT : PRODUCT_PRICE_LOADING_TEXT);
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
    resizeObserver?.disconnect();
    doc.defaultView.clearTimeout(scrollTimer);
    listeners = null;
    mediaListeners = null;
  });
  function connect() {
    if (!listeners) {
      listeners = new doc.defaultView.AbortController();
      retry.addEventListener('click', () => {
        if (block.isConnected) lifecycle.retry();
      }, { signal: listeners.signal });
      const options = { signal: listeners.signal };
      previous.addEventListener('click', () => advance(-1), options);
      next.addEventListener('click', () => advance(1), options);
      doc.defaultView.addEventListener('resize', reconcileLayout, options);
      list.addEventListener('scroll', () => {
        doc.defaultView.clearTimeout(scrollTimer);
        scrollTimer = doc.defaultView.setTimeout(reconcileScroll, 100);
      }, options);
      resizeObserver = new doc.defaultView.ResizeObserver(() => {
        const size = doc.defaultView.matchMedia('(min-width: 600px)').matches ? 2 : 1;
        if (list.clientWidth !== lastWidth || size !== pageSize) reconcileLayout();
      });
      resizeObserver.observe(list);
      bindImages();
    }
    lifecycle.connect();
    reconcileLayout();
  }
  instances.set(block, { content, lifecycle, connect });
  connect();
}
