import { productDetailMessage, watchProductDetail } from '../../scripts/utils/product-detail-block.js';
import { PRODUCT_IMAGE_UNAVAILABLE_TEXT } from '../../scripts/constants/product-constants.js';

const instances = new WeakMap();
let sequence = 0;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export default function decorate(block) {
  const existing = instances.get(block);
  if (existing && block.contains(existing.content)) {
    existing.closeViewer();
    existing.bindEvents();
    existing.lifecycle.connect();
    return;
  }
  existing?.lifecycle.disconnect();
  const authored = element('div', 'product-image-gallery-authored');
  authored.append(...block.childNodes);
  const status = element('p', 'product-image-gallery-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  const retry = element('button', 'product-image-gallery-retry', 'Try again');
  retry.type = 'button';
  const content = element('div', 'product-image-gallery-content');
  content.setAttribute('role', 'region');
  content.setAttribute('aria-label', 'Product images');
  const doc = block.ownerDocument;
  const dialog = element('dialog', 'product-image-gallery-viewer');
  sequence += 1;
  dialog.id = `product-image-gallery-viewer-${sequence}`;
  const heading = element('h2', 'ds-visually-hidden');
  heading.id = `${dialog.id}-title`;
  dialog.setAttribute('aria-labelledby', heading.id);
  const close = element('button', 'product-image-gallery-close ds-button-icon');
  close.type = 'button';
  close.title = 'Close enlarged image';
  close.setAttribute('aria-label', close.title);
  const viewerStage = element('div', 'product-image-gallery-viewer-stage');
  dialog.append(heading, close, viewerStage);
  block.replaceChildren(authored, status, retry, content, dialog);
  let currentProduct;
  let images = [];
  let selected = 0;
  let mainImage;
  let fallback;
  let counter;
  let previous;
  let next;
  let expand;
  let thumbnails = [];
  let dots = [];
  let events;
  let viewerEvents;
  let scrollLock;
  let viewerActive = false;
  let returnFocus;
  let thumbnailStrip;
  let thumbnailResizeObserver;

  function revealThumbnail(button) {
    if (!thumbnailStrip?.isConnected || !button) return;
    const vertical = doc.defaultView.matchMedia('(min-width: 900px)').matches;
    const viewport = thumbnailStrip.getBoundingClientRect();
    const target = button.getBoundingClientRect();
    const padding = parseFloat(doc.defaultView.getComputedStyle(thumbnailStrip).paddingTop);
    const horizontal = target.left < viewport.left + padding
      ? target.left - viewport.left - padding
      : Math.max(0, target.right - viewport.right + padding);
    const top = target.top < viewport.top + padding
      ? target.top - viewport.top - padding
      : Math.max(0, target.bottom - viewport.bottom + padding);
    thumbnailStrip.scrollBy({
      left: vertical ? 0 : horizontal,
      top: vertical ? top : 0,
      behavior: 'instant',
    });
  }

  function observeThumbnails() {
    thumbnailResizeObserver?.disconnect();
    if (thumbnailStrip && !thumbnailStrip.hidden) {
      thumbnailResizeObserver?.observe(thumbnailStrip);
    }
  }

  function closeViewer() {
    if (!viewerActive) return;
    viewerActive = false;
    if (dialog.open) dialog.close();
    viewerEvents?.abort();
    viewerEvents = null;
    viewerStage.replaceChildren();
    doc.documentElement.style.overflow = scrollLock;
    scrollLock = undefined;
    if (returnFocus?.isConnected && !returnFocus.disabled
      && returnFocus.getClientRects().length) returnFocus.focus({ preventScroll: true });
    returnFocus = null;
  }

  function openViewer() {
    if (!block.isConnected || !expand || expand.disabled || mainImage.hidden
      || dialog.open || doc.querySelector('dialog:modal')) return;
    heading.textContent = `Enlarged image of ${currentProduct.name}`;
    const image = element('img', 'product-image-gallery-viewer-image');
    image.alt = mainImage.alt;
    image.width = 800;
    image.height = 600;
    image.decoding = 'async';
    image.hidden = true;
    const message = element('p', 'product-image-gallery-placeholder', 'Loading image...');
    message.setAttribute('role', 'status');
    viewerEvents = new doc.defaultView.AbortController();
    const { signal } = viewerEvents;
    image.addEventListener('load', () => {
      image.hidden = false;
      message.hidden = true;
    }, { signal });
    image.addEventListener('error', () => {
      message.textContent = PRODUCT_IMAGE_UNAVAILABLE_TEXT;
    }, { signal });
    viewerStage.replaceChildren(image, message);
    returnFocus = expand;
    scrollLock = doc.documentElement.style.overflow;
    dialog.showModal();
    viewerActive = true;
    doc.documentElement.style.overflow = 'hidden';
    close.focus({ preventScroll: true });
    image.src = mainImage.src;
  }

  function settleMainImage() {
    if (!mainImage?.complete || !expand) return;
    const loaded = mainImage.naturalWidth > 0;
    mainImage.hidden = !loaded;
    fallback.hidden = loaded;
    if (!loaded) fallback.textContent = PRODUCT_IMAGE_UNAVAILABLE_TEXT;
    expand.disabled = !loaded;
    content.setAttribute('aria-busy', 'false');
  }

  function thumbnailFallback(image) {
    const button = image.closest('.product-image-gallery-thumbnail');
    if (!button) return;
    image.remove();
    button.append(element('span', '', String(Number(button.dataset.imageIndex) + 1)));
  }

  function select(index, focus = false) {
    selected = index;
    const activeImage = element('img', 'product-image-gallery-main-image');
    activeImage.alt = images.length > 1
      ? `${currentProduct.name} - image ${selected + 1} of ${images.length}` : currentProduct.name;
    activeImage.width = 800;
    activeImage.height = 600;
    activeImage.decoding = 'async';
    activeImage.loading = 'eager';
    activeImage.fetchPriority = selected === 0 ? 'high' : 'auto';
    activeImage.hidden = true;
    fallback.textContent = 'Loading image...';
    fallback.hidden = false;
    expand.disabled = true;
    content.setAttribute('aria-busy', 'true');
    mainImage.replaceWith(activeImage);
    mainImage = activeImage;
    activeImage.src = images[selected];
    settleMainImage();
    counter.textContent = `Image ${selected + 1} of ${images.length}`;
    previous.disabled = selected === 0;
    next.disabled = selected === images.length - 1;
    thumbnails.forEach((thumbnail, position) => {
      thumbnail.setAttribute('aria-pressed', String(position === selected));
    });
    dots.forEach((dot, position) => dot.setAttribute('aria-pressed', String(position === selected)));
    if (focus) thumbnails[selected].focus({ preventScroll: true });
    revealThumbnail(thumbnails[selected]);
  }

  function navigate(event, index, button) {
    const keyboard = event.detail === 0 && block.ownerDocument.activeElement === button;
    select(index);
    if (keyboard && button.disabled) thumbnails[selected].focus();
  }

  function renderProduct(product) {
    closeViewer();
    thumbnailResizeObserver?.disconnect();
    thumbnailStrip = null;
    currentProduct = product;
    images = [...new Set([product.image, ...(product.images || [])].filter((url) => url?.trim()))];
    selected = 0;
    thumbnails = [];
    dots = [];
    mainImage = null;
    expand = null;
    content.replaceChildren();
    content.setAttribute('aria-busy', 'false');
    if (!images.length) {
      const emptyStage = element('div', 'product-image-gallery-stage');
      emptyStage.append(element('p', 'product-image-gallery-placeholder', PRODUCT_IMAGE_UNAVAILABLE_TEXT));
      content.append(emptyStage);
      return;
    }
    const figure = element('figure', 'product-image-gallery-stage');
    const layout = element('div', 'product-image-gallery-layout');
    mainImage = element('img');
    fallback = element('p', 'product-image-gallery-placeholder');
    fallback.setAttribute('role', 'status');
    expand = element('button', 'product-image-gallery-expand ds-button-icon');
    expand.type = 'button';
    expand.title = 'Expand image';
    expand.setAttribute('aria-label', expand.title);
    expand.setAttribute('aria-haspopup', 'dialog');
    expand.setAttribute('aria-controls', dialog.id);
    figure.append(mainImage, fallback);
    const navigation = element('div', 'product-image-gallery-navigation');
    previous = element('button', 'product-image-gallery-previous ds-button-icon');
    next = element('button', 'product-image-gallery-next ds-button-icon');
    [previous, next].forEach((button, index) => {
      const label = index === 0 ? 'Previous image' : 'Next image';
      button.type = 'button';
      button.title = label;
      button.setAttribute('aria-label', label);
    });
    counter = element('p', 'product-image-gallery-counter');
    counter.setAttribute('role', 'status');
    navigation.append(previous, next);
    navigation.hidden = images.length < 2;
    const indicators = element('div', 'product-image-gallery-dots');
    indicators.setAttribute('role', 'group');
    indicators.setAttribute('aria-label', 'Choose image position');
    indicators.hidden = images.length < 2;
    const strip = element('div', 'product-image-gallery-thumbnails');
    thumbnailStrip = strip;
    strip.setAttribute('role', 'group');
    strip.setAttribute('aria-label', 'Choose product image');
    strip.hidden = images.length < 2;
    figure.append(navigation, expand);
    layout.append(figure, strip);
    content.append(layout, indicators, counter);
    select(0);
    if (images.length > 1) {
      images.forEach((url, index) => {
        const button = element('button', 'product-image-gallery-thumbnail');
        button.type = 'button';
        button.title = `Image ${index + 1}`;
        button.setAttribute('aria-label', `Show ${product.name} image ${index + 1}`);
        button.setAttribute('aria-pressed', String(index === selected));
        button.dataset.imageIndex = String(index);
        const image = element('img');
        image.alt = '';
        image.width = 72;
        image.height = 72;
        image.loading = 'lazy';
        image.src = url;
        button.append(image);
        thumbnails.push(button);
        strip.append(button);
        const dot = element('button', 'product-image-gallery-dot');
        dot.type = 'button';
        dot.title = `Show image ${index + 1} of ${images.length}`;
        dot.setAttribute('aria-label', dot.title);
        dot.setAttribute('aria-pressed', String(index === selected));
        dot.dataset.imageIndex = String(index);
        dots.push(dot);
        indicators.append(dot);
      });
    }
    observeThumbnails();
  }

  function render(snapshot) {
    block.dataset.productStatus = snapshot.status;
    block.setAttribute('aria-busy', String(snapshot.status === 'loading'));
    status.textContent = productDetailMessage(snapshot);
    retry.hidden = snapshot.status !== 'loading-error';
    content.hidden = snapshot.status !== 'ready';
    if (snapshot.status !== 'ready') {
      closeViewer();
      currentProduct = null;
      mainImage = null;
      expand = null;
      thumbnails = [];
      thumbnailResizeObserver?.disconnect();
      thumbnailStrip = null;
      content.replaceChildren();
      return;
    }
    if (snapshot.product !== currentProduct) renderProduct(snapshot.product);
  }

  const lifecycle = watchProductDetail(block, render, () => {
    closeViewer();
    thumbnailResizeObserver?.disconnect();
    events?.abort();
  });

  function bindEvents() {
    if (events && !events.signal.aborted) return;
    events = new doc.defaultView.AbortController();
    const { signal } = events;
    if (doc.defaultView.ResizeObserver) {
      thumbnailResizeObserver = new doc.defaultView.ResizeObserver(() => {
        revealThumbnail(thumbnails[selected]);
      });
    } else {
      doc.defaultView.addEventListener('resize', () => {
        revealThumbnail(thumbnails[selected]);
      }, { signal });
    }
    content.addEventListener('focusin', (event) => {
      const button = event.target.closest('.product-image-gallery-thumbnail');
      if (button) revealThumbnail(button);
    }, { signal });
    retry.addEventListener('click', () => lifecycle.retry(), { signal });
    close.addEventListener('click', closeViewer, { signal });
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeViewer();
    }, { signal });
    dialog.addEventListener('close', () => {
      if (!dialog.open) closeViewer();
    }, { signal });
    content.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button || button.disabled || !content.contains(button)) return;
      if (button === expand) openViewer();
      else if (button === previous) navigate(event, Math.max(0, selected - 1), button);
      else if (button === next) navigate(event, Math.min(images.length - 1, selected + 1), button);
      else if (button.dataset.imageIndex !== undefined) select(Number(button.dataset.imageIndex));
    }, { signal });
    content.addEventListener('keydown', (event) => {
      const button = event.target.closest('.product-image-gallery-thumbnail');
      if (!button) return;
      const index = Number(button.dataset.imageIndex);
      const destinations = {
        ArrowLeft: Math.max(0, index - 1),
        ArrowUp: Math.max(0, index - 1),
        ArrowRight: Math.min(images.length - 1, index + 1),
        ArrowDown: Math.min(images.length - 1, index + 1),
        Home: 0,
        End: images.length - 1,
      };
      if (!Object.prototype.hasOwnProperty.call(destinations, event.key)) return;
      event.preventDefault();
      select(destinations[event.key], true);
    }, { signal });
    content.addEventListener('load', (event) => {
      if (event.target === mainImage) settleMainImage();
    }, { capture: true, signal });
    content.addEventListener('error', (event) => {
      if (event.target === mainImage) settleMainImage();
      else if (event.target.matches('.product-image-gallery-thumbnail img')) {
        thumbnailFallback(event.target);
      }
    }, { capture: true, signal });
    settleMainImage();
    thumbnails.forEach((button) => {
      const image = button.querySelector('img');
      if (image?.complete && !image.naturalWidth) thumbnailFallback(image);
    });
    observeThumbnails();
  }

  instances.set(block, {
    content, lifecycle, closeViewer, bindEvents,
  });
  bindEvents();
  lifecycle.connect();
}
