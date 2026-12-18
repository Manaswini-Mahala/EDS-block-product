/* eslint no-use-before-define: ["error", { "functions": false }] */
import {
  addToCart, getState, getProductSourceSelection, initialize,
  setComparisonSelected, setSort, subscribe,
} from '../../scripts/state/app-state.js';
import { selectAddCapacity } from '../../scripts/selectors/cart-selectors.js';
import { selectProducts } from '../../scripts/selectors/product-selectors.js';
import { createPriceFormatter, registerDiscovery } from '../../scripts/controllers/product-discovery-context.js';
import { buildCartUrl, buildProductUrl } from '../../scripts/utils/product-navigation.js';
import { discoveryDesktopMedia } from '../../scripts/config/product-discovery.js';
import createToastNotification from '../../scripts/utils/toast-notification.js';
import {
  PRODUCT_SORT_OPTIONS as sortOptions, PRODUCT_PRICE_LOADING_TEXT, PRODUCT_PRICE_UNAVAILABLE_TEXT,
  PRODUCT_IMAGE_UNAVAILABLE_TEXT, DISCOVERY_FILTER_REQUEST_EVENT, DISCOVERY_FILTER_STATUS_EVENT,
  DISCOVERY_COMPARISON_REQUEST_EVENT,
} from '../../scripts/constants/product-constants.js';

const instances = new WeakMap();
const MOBILE_BATCH_SIZE = 8;
const ADDED_FEEDBACK_MS = 2000;
const catalogueUrl = new URL('../../data/products.json', import.meta.url);

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function priceFormatter(block) {
  let currency = '';
  let group = 'default';
  let pageSize = 6;
  let headingText = '';
  let descriptionText = '';
  [...block.children].forEach((row) => {
    if (row.children.length === 2) {
      const key = row.children[0].textContent.trim().toLowerCase();
      if (key === 'heading' || key === 'description') {
        const value = row.children[1].textContent.trim();
        if (key === 'heading') headingText = value;
        else descriptionText = value;
        row.remove();
        return;
      }
    }
    if (row.children.length === 2
      && row.children[0].textContent.trim().toLowerCase() === 'products per page') {
      const value = row.children[1].textContent.trim();
      const parsed = Number(value);
      pageSize = /^\d+$/.test(value) && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 6;
      row.remove();
      return;
    }
    if (row.children.length === 2
      && row.children[0].textContent.trim().toLowerCase() === 'discovery group') {
      group = row.children[1].textContent.trim() || 'default';
      row.remove();
      return;
    }
    if (row.children.length === 2
      && row.children[0].textContent.trim().toLowerCase() === 'currency') {
      currency = row.children[1].textContent.trim().toUpperCase();
      row.remove();
    }
  });
  return {
    formatter: createPriceFormatter(currency), group, pageSize, headingText, descriptionText,
  };
}

function productRow(product, headingTag, onComparison, onAdd, eager = false) {
  const row = element('li', 'product-listing-item');
  row.dataset.productId = product.id;
  const media = element('div', 'product-listing-media');
  const fallback = element('span', 'product-listing-image-fallback', PRODUCT_IMAGE_UNAVAILABLE_TEXT);
  media.append(fallback);
  if (product.image?.trim()) {
    const image = element('img');
    image.alt = product.name;
    image.loading = eager ? 'eager' : 'lazy';
    image.width = 480;
    image.height = 360;
    image.addEventListener('load', () => { fallback.hidden = true; });
    image.addEventListener('error', () => {
      image.remove();
      fallback.hidden = false;
    }, { once: true });
    image.src = new URL(product.image, catalogueUrl).href;
    media.append(image);
  }
  const content = element('div', 'product-listing-content');
  const details = [product.brand, product.category].filter((value) => value?.trim());
  if (details.length) content.append(element('p', 'product-listing-meta', details.join(' / ')));
  const name = element(headingTag, 'product-listing-name');
  const link = element('a', 'product-listing-link', product.name);
  link.href = buildProductUrl(product.id, getProductSourceSelection().source);
  name.append(link);
  content.append(name);
  const price = element('p', 'product-listing-price', Number.isFinite(product.price)
    ? PRODUCT_PRICE_LOADING_TEXT : PRODUCT_PRICE_UNAVAILABLE_TEXT);
  content.append(price);
  if (Number.isFinite(product.rating)) {
    const rating = element('p', 'product-listing-rating ds-rating');
    rating.setAttribute('role', 'img');
    rating.setAttribute('aria-label', `Rating: ${product.rating} out of 5`);
    const star = element('span', 'product-listing-star ds-rating-star');
    star.setAttribute('aria-hidden', 'true');
    rating.append(star, document.createTextNode(String(product.rating)));
    content.append(rating);
  }
  if (product.description?.trim()) {
    content.append(element('p', 'product-listing-description', product.description));
  }
  if (typeof product.availability === 'boolean') {
    const availability = element('p', 'product-listing-availability', product.availability
      ? 'In stock' : 'Out of stock');
    availability.dataset.available = String(product.availability);
    content.append(availability);
  }
  const label = element('label', 'product-listing-compare');
  const checkbox = element('input', 'ds-checkbox');
  checkbox.type = 'checkbox';
  checkbox.setAttribute('aria-label', `Compare ${product.name}`);
  checkbox.addEventListener('change', () => onComparison(product.id, checkbox));
  label.append(checkbox, element('span', '', 'Compare'));
  content.append(label);
  const add = element('button', 'product-listing-add ds-button ds-button-primary');
  const addLabel = element('span', 'product-listing-add-label', 'Add to cart');
  const addedLabel = element('span', 'product-listing-add-success', 'Added');
  addedLabel.hidden = true;
  addedLabel.setAttribute('aria-hidden', 'true');
  add.append(addLabel, addedLabel);
  add.type = 'button';
  add.setAttribute('aria-label', `Add ${product.name} to cart`);
  add.addEventListener('click', () => onAdd(product.id, add, link));
  content.append(add);
  row.append(media, content);
  return {
    row, checkbox, price, product, add,
  };
}

export default function decorate(block) {
  const instance = instances.get(block);
  if (instance) {
    if (instance.current()) {
      instance.connect();
      return;
    }
    instance.dispose();
  }
  const {
    formatter, group, pageSize, headingText, descriptionText,
  } = priceFormatter(block);
  let pricing;
  let unsubscribePricing;
  const rows = new Map();
  const addedTimers = new Map();
  let toast;
  const locale = block.ownerDocument.documentElement.lang || undefined;
  function updatePrices() {
    rows.forEach(({ price, product }, id) => {
      price.textContent = !Number.isFinite(product.price) ? PRODUCT_PRICE_UNAVAILABLE_TEXT
        : pricing?.formatPrice(id, locale)
          ?? (pricing?.getSnapshot().status === 'error'
            ? PRODUCT_PRICE_UNAVAILABLE_TEXT : PRODUCT_PRICE_LOADING_TEXT);
    });
  }
  block.style.setProperty('--listing-page-size', pageSize);
  const authored = element('div', 'product-listing-authored');
  if (headingText) authored.append(element('h2', 'product-listing-heading', headingText));
  if (descriptionText) authored.append(element('p', 'product-listing-intro', descriptionText));
  authored.append(...block.childNodes);
  const heading = authored.querySelector('h1, h2, h3, h4, h5, h6');
  const headingTag = heading ? `h${Math.min(Number(heading.tagName.substring(1)) + 1, 6)}` : 'h3';
  const toolbar = element('div', 'product-listing-toolbar');
  const count = element('p', 'product-listing-count');
  const sortLabel = element('label', 'product-listing-sort', 'Sort by');
  const sort = element('select', 'ds-control');
  sort.setAttribute('aria-label', 'Sort products');
  sortOptions.forEach(([value, text]) => {
    const option = element('option', '', text);
    option.value = value;
    sort.append(option);
  });
  const sortControl = element('span', 'product-listing-sort-control');
  sortControl.append(sort);
  sortLabel.append(sortControl);
  const views = element('div', 'product-listing-views');
  views.setAttribute('role', 'group');
  views.setAttribute('aria-label', 'Product display');
  const viewButtons = ['grid', 'list'].map((view) => {
    const button = element('button', '', view === 'grid' ? 'Grid' : 'List');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(view === 'grid'));
    button.addEventListener('click', () => {
      block.dataset.view = view;
      viewButtons.forEach((control) => {
        control.setAttribute('aria-pressed', String(control === button));
      });
    });
    views.append(button);
    return button;
  });
  toolbar.append(count, sortLabel, views);
  const mobileActions = element('div', 'product-listing-mobile-actions');
  mobileActions.hidden = true;
  const filterAction = element('button', 'product-listing-filter-action', 'Filter');
  filterAction.type = 'button';
  filterAction.disabled = true;
  filterAction.setAttribute('aria-haspopup', 'dialog');
  mobileActions.append(filterAction);
  const desktop = window.matchMedia(discoveryDesktopMedia);
  let pairedFilter = null;
  let pairedComparison = null;
  const comparisonAction = element('button', 'product-listing-comparison-action ds-button ds-button-outline');
  comparisonAction.type = 'button';
  comparisonAction.hidden = true;
  comparisonAction.setAttribute('aria-haspopup', 'dialog');
  comparisonAction.addEventListener('click', () => {
    pairedComparison?.dispatchEvent(new CustomEvent(DISCOVERY_COMPARISON_REQUEST_EVENT, {
      detail: { listing: block, trigger: comparisonAction },
    }));
  });
  toolbar.append(comparisonAction);

  function comparisonPresentation(snapshot = getState()) {
    const selected = snapshot.comparisonIds.length;
    comparisonAction.hidden = desktop.matches || !pairedComparison || !selected;
    comparisonAction.textContent = `Compare (${selected}/${snapshot.comparisonLimit})`;
    comparisonAction.setAttribute('aria-label', `Open product comparison, ${selected} of ${snapshot.comparisonLimit} selected`);
    const dialog = pairedComparison?.querySelector('.product-comparison-dialog');
    if (dialog) comparisonAction.setAttribute('aria-controls', dialog.id);
    else comparisonAction.removeAttribute('aria-controls');
  }

  function responsiveActions() {
    comparisonPresentation();
    const mobile = !desktop.matches && Boolean(pairedFilter);
    mobileActions.hidden = !mobile;
    if (mobile) mobileActions.prepend(sortLabel);
    else toolbar.insertBefore(sortLabel, views);
    sortLabel.firstChild.textContent = mobile ? 'Sort' : 'Sort by';
  }

  function filterStatus(event) {
    const { count: selected, available, dialogId } = event.detail;
    filterAction.textContent = selected ? `Filter (${selected})` : 'Filter';
    filterAction.disabled = !available;
    filterAction.setAttribute('aria-controls', dialogId);
  }

  function requestFilter(action) {
    pairedFilter?.dispatchEvent(new CustomEvent(DISCOVERY_FILTER_REQUEST_EVENT, {
      detail: { listing: block, trigger: filterAction, action },
    }));
  }
  filterAction.addEventListener('click', () => requestFilter('open'));
  const status = element('p', 'product-listing-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  const feedback = element('p', 'product-listing-feedback');
  feedback.setAttribute('role', 'status');
  const retry = element('button', 'product-listing-retry', 'Retry');
  retry.type = 'button';
  retry.hidden = true;
  const list = element('ul', 'product-listing-products');
  list.setAttribute('aria-label', 'Products');
  list.tabIndex = 0;
  const pagination = element('nav', 'product-listing-pagination');
  pagination.setAttribute('aria-label', 'Product pages');
  pagination.hidden = true;
  const progress = element('div', 'product-listing-progress');
  progress.hidden = true;
  const sentinel = element('div', 'product-listing-sentinel');
  sentinel.setAttribute('aria-hidden', 'true');
  const loadMore = element('button', 'product-listing-load-more ds-button ds-button-outline', 'Load more products');
  loadMore.type = 'button';
  const end = element('p', 'product-listing-end', 'You have reached the end of the products.');
  const batchStatus = element('p', 'product-listing-batch-status ds-visually-hidden');
  batchStatus.setAttribute('role', 'status');
  batchStatus.setAttribute('aria-live', 'polite');
  batchStatus.setAttribute('aria-atomic', 'true');
  progress.append(sentinel, loadMore, end);
  block.dataset.view = 'grid';
  block.replaceChildren(...[
    authored, toolbar, status, feedback, retry, list, pagination, progress,
    batchStatus, mobileActions,
  ]);
  let previousIds = [];
  let currentPage = 1;
  let previousCriteria = '';
  let previousPagination = '';
  let visibleCount = MOBILE_BATCH_SIZE;
  let matchingProducts = [];
  let progressiveObserver;
  let loadingBatch = false;
  let connected = false;

  function stopProgressiveLoading() {
    progressiveObserver?.disconnect();
    progressiveObserver = null;
  }

  function loadNextBatch() {
    if (!connected || !block.isConnected || desktop.matches || loadingBatch
      || getState().status !== 'ready' || visibleCount >= matchingProducts.length) return;
    loadingBatch = true;
    const previousCount = previousIds.length;
    try {
      visibleCount += MOBILE_BATCH_SIZE;
      render(getState());
      batchStatus.textContent = `${previousIds.length - previousCount} more products available. `
        + `${previousIds.length} of ${matchingProducts.length} shown.`;
    } finally {
      loadingBatch = false;
    }
  }

  function updateProgress(snapshot) {
    const mobile = !desktop.matches;
    const ready = snapshot.status === 'ready';
    const hasMore = visibleCount < matchingProducts.length;
    progress.hidden = !mobile || !ready || !matchingProducts.length;
    sentinel.hidden = !hasMore;
    end.hidden = hasMore;
    loadMore.hidden = !hasMore || typeof window.IntersectionObserver === 'function';
    if (!connected || !mobile || !ready || !hasMore) {
      stopProgressiveLoading();
      return;
    }
    if (typeof window.IntersectionObserver !== 'function') return;
    if (!progressiveObserver) {
      const observer = new window.IntersectionObserver((entries) => {
        if (progressiveObserver !== observer
          || !entries.some((entry) => entry.target === sentinel && entry.isIntersecting)) return;
        observer.unobserve(sentinel);
        loadNextBatch();
      }, { rootMargin: '0px 0px 400px 0px', threshold: 0 });
      progressiveObserver = observer;
    }
    progressiveObserver.observe(sentinel);
  }

  function responsiveListing() {
    stopProgressiveLoading();
    visibleCount = MOBILE_BATCH_SIZE;
    currentPage = 1;
    previousPagination = '';
    batchStatus.textContent = '';
    responsiveActions();
    render(getState());
  }

  loadMore.addEventListener('click', loadNextBatch);

  function renderPagination(pageCount, onPageChange) {
    const signature = `${currentPage}:${pageCount}`;
    if (signature === previousPagination) return;
    previousPagination = signature;
    const active = document.activeElement;
    const focusedAction = pagination.contains(active) ? active.dataset.action : null;
    const focusedPage = pagination.contains(active) ? active.dataset.page : null;
    pagination.hidden = pageCount <= 1;
    pagination.replaceChildren();
    function pageButton(text, page, action) {
      const button = element('button', '', text);
      button.type = 'button';
      button.dataset.action = action;
      button.dataset.page = String(page);
      if (action === 'page') {
        button.setAttribute('aria-label', `Page ${page}`);
        if (page === currentPage) button.setAttribute('aria-current', 'page');
      } else {
        button.disabled = page < 1 || page > pageCount;
      }
      button.addEventListener('click', () => {
        if (page === currentPage) return;
        currentPage = page;
        onPageChange();
      });
      pagination.append(button);
    }
    pageButton('Previous', currentPage - 1, 'previous');
    const pages = Array.from({ length: Math.min(pageCount, 5) }, (unused, index) => {
      const startPage = Math.max(1, Math.min(currentPage - 2, pageCount - 4));
      return startPage + index;
    });
    const visiblePages = [...new Set([1, ...pages, pageCount])].filter((page) => page > 0);
    visiblePages.forEach((page, index) => {
      if (index && page - visiblePages[index - 1] > 1) {
        const ellipsis = element('span', '', '...');
        ellipsis.setAttribute('aria-hidden', 'true');
        pagination.append(ellipsis);
      }
      pageButton(String(page), page, 'page');
    });
    pageButton('Next', currentPage + 1, 'next');
    if (focusedAction) {
      const replacement = focusedAction === 'page'
        ? pagination.querySelector(`[data-action="page"][data-page="${focusedPage}"]`)
        : pagination.querySelector(`[data-action="${focusedAction}"]`);
      if (pagination.hidden) sort.focus();
      else if (replacement && !replacement.disabled) replacement.focus();
      else pagination.querySelector('[aria-current="page"]').focus();
    }
  }

  function onComparison(id, checkbox) {
    feedback.textContent = '';
    try {
      setComparisonSelected(id, checkbox.checked);
    } catch (error) {
      checkbox.checked = getState().comparisonIds.includes(id);
      feedback.textContent = error.message;
    }
  }

  function restoreAddButton(button) {
    clearTimeout(addedTimers.get(button));
    addedTimers.delete(button);
    delete button.dataset.added;
    button.querySelector('.product-listing-add-success').hidden = true;
  }

  function onAdd(id, button, link) {
    let result;
    const focused = document.activeElement === button;
    try {
      result = addToCart(id, 1);
    } catch (error) {
      restoreAddButton(button);
      toast.show({
        type: 'error', title: 'Unable to add to cart', message: error.message, duration: 8000,
      });
      return;
    }
    const { product } = rows.get(id);
    let message = `${product.name} has been added to your cart.`;
    if (result.commercePersistence.writeStatus !== 'success') {
      message += ' Changes are available in this session only.';
    }
    toast.show({
      title: 'Added to cart',
      message,
      action: { label: 'View Cart', href: buildCartUrl(getProductSourceSelection().source) },
      returnFocus: () => (button.disabled ? link : button),
    });
    clearTimeout(addedTimers.get(button));
    button.dataset.added = 'true';
    button.querySelector('.product-listing-add-success').hidden = false;
    addedTimers.set(button, setTimeout(() => restoreAddButton(button), ADDED_FEEDBACK_MS));
    if (focused && button.disabled) link.focus();
  }

  function toastPosition() {
    if (desktop.matches) {
      const header = block.ownerDocument.querySelector('header');
      return { placement: 'top', offset: Math.max(0, header?.getBoundingClientRect().bottom ?? 0) };
    }
    const comparisonBar = pairedComparison?.querySelector('.product-comparison-bar');
    const filterHeight = mobileActions.hidden ? 0 : mobileActions.getBoundingClientRect().height;
    const comparisonHeight = !comparisonBar || comparisonBar.hidden ? 0
      : comparisonBar.getBoundingClientRect().height;
    return { placement: 'bottom', offset: filterHeight + comparisonHeight };
  }

  function render(snapshot) {
    sort.value = snapshot.sort;
    sort.disabled = snapshot.status !== 'ready';
    retry.hidden = snapshot.status !== 'error';
    block.setAttribute('aria-busy', String(['idle', 'loading'].includes(snapshot.status)));
    const products = snapshot.status === 'ready' ? selectProducts(snapshot) : [];
    matchingProducts = products;
    const normalizeSelections = (values) => [...new Set(values.map(
      (value) => value.trim().toLowerCase(),
    ))].sort();
    const criteria = JSON.stringify([
      snapshot.searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean),
      normalizeSelections(snapshot.selectedCategories),
      normalizeSelections(snapshot.selectedBrands),
      snapshot.selectedAvailability.length === 1 ? snapshot.selectedAvailability[0] : null,
      snapshot.minPrice, snapshot.maxPrice, snapshot.sort,
    ]);
    if (criteria !== previousCriteria) {
      currentPage = 1;
      visibleCount = MOBILE_BATCH_SIZE;
      batchStatus.textContent = '';
      stopProgressiveLoading();
    }
    previousCriteria = criteria;
    const pageCount = Math.ceil(products.length / pageSize);
    currentPage = Math.max(1, Math.min(currentPage, pageCount));
    const mobile = !desktop.matches;
    const offset = mobile ? 0 : (currentPage - 1) * pageSize;
    const pageProducts = products.slice(offset, offset + (mobile ? visibleCount : pageSize));
    const ids = pageProducts.map((product) => product.id);
    if (ids.length !== previousIds.length || ids.some((id, index) => id !== previousIds[index])
      || pageProducts.some((product) => rows.get(product.id)?.product !== product)) {
      const active = document.activeElement;
      const focusedId = block.contains(active)
        ? active.closest('.product-listing-item')?.dataset.productId : null;
      pageProducts.forEach((product, index) => {
        if (rows.get(product.id)?.product !== product) {
          const row = productRow(product, headingTag, onComparison, onAdd, mobile && index < 2);
          rows.set(product.id, row);
        }
      });
      const visibleRows = ids.map((id) => rows.get(id).row);
      if (mobile) {
        const visibleSet = new Set(visibleRows);
        [...list.children].forEach((row) => {
          if (!visibleSet.has(row)) row.remove();
        });
        visibleRows.forEach((row, index) => {
          if (!list.children[index]) list.append(row);
          else if (list.children[index] !== row) list.insertBefore(row, list.children[index]);
        });
      } else {
        list.replaceChildren(...visibleRows);
        list.scrollLeft = 0;
      }
      if (focusedId) {
        if (ids.includes(focusedId)) {
          if (active.isConnected && !mobile) active.focus();
          else if (!active.isConnected) {
            rows.get(focusedId).row.querySelector(active.matches('input') ? 'input' : 'a').focus();
          }
        } else sort.focus();
      }
      previousIds = ids;
    }
    rows.forEach(({ checkbox, add, product }, id) => {
      add.disabled = snapshot.status !== 'ready' || selectAddCapacity(snapshot, product) < 1;
      checkbox.checked = snapshot.comparisonIds.includes(id);
      checkbox.disabled = snapshot.status !== 'ready' || (!checkbox.checked
        && snapshot.comparisonIds.length >= snapshot.comparisonLimit);
    });
    comparisonPresentation(snapshot);
    const total = `${products.length} ${products.length === 1 ? 'product' : 'products'}`;
    const range = products.length ? `${offset + 1}-${offset + ids.length} of ${total}` : `0 of ${total}`;
    count.textContent = snapshot.status === 'ready' ? range : '';
    if (mobile) pagination.hidden = true;
    else renderPagination(pageCount, () => render(getState()));
    updateProgress(snapshot);
    if (snapshot.status === 'error') {
      status.textContent = 'Products could not be loaded. Please try again.';
    } else if (snapshot.status !== 'ready') {
      status.textContent = 'Loading products...';
    } else if (!snapshot.products.length) {
      status.textContent = 'No products are available yet.';
    } else if (!products.length) {
      status.textContent = 'No products match your filters.';
    } else {
      status.textContent = `${range}. ${snapshot.comparisonIds.length} of ${snapshot.comparisonLimit} selected for comparison.`;
    }
    updatePrices();
  }

  function start() {
    initialize().catch(() => {});
  }

  sort.addEventListener('change', () => setSort(sort.value));
  retry.addEventListener('click', start);
  let unsubscribe = null;
  let disposeContext;
  function connect() {
    if (unsubscribe) return;
    connected = true;
    toast = createToastNotification(block.ownerDocument, { getPosition: toastPosition });
    unsubscribe = subscribe(render);
    disposeContext = registerDiscovery(block, {
      role: 'listing',
      group,
      formatter,
      onContext: (context) => {
        pairedComparison = context.comparison;
        if (pairedFilter !== context.filter) {
          pairedFilter?.removeEventListener(DISCOVERY_FILTER_STATUS_EVENT, filterStatus);
          pairedFilter = context.filter;
          pairedFilter?.addEventListener(DISCOVERY_FILTER_STATUS_EVENT, filterStatus);
        }
        responsiveActions();
        requestFilter('status');
        feedback.textContent = context.warning;
        if (pricing === context.pricing) return;
        unsubscribePricing?.();
        pricing = context.pricing;
        unsubscribePricing = pricing.subscribe(updatePrices);
      },
      onDisconnect: () => {
        connected = false;
        toast.dispose();
        addedTimers.forEach((timer, button) => restoreAddButton(button));
        stopProgressiveLoading();
        pairedFilter?.removeEventListener(DISCOVERY_FILTER_STATUS_EVENT, filterStatus);
        pairedFilter = null;
        pairedComparison = null;
        responsiveActions();
        desktop.removeEventListener('change', responsiveListing);
        unsubscribe?.();
        unsubscribe = null;
        unsubscribePricing?.();
        unsubscribePricing = null;
        pricing = null;
      },
    });
    desktop.addEventListener('change', responsiveListing);
    start();
  }
  instances.set(block, {
    connect,
    current: () => authored.parentElement === block,
    dispose: () => disposeContext?.(),
  });
  connect();
}
