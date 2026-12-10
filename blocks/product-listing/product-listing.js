import {
  addToCart, getState, getProductSourceSelection, initialize,
  setComparisonSelected, setSort, subscribe,
} from '../../scripts/state/app-state.js';
import { selectAddCapacity } from '../../scripts/selectors/cart-selectors.js';
import { selectProducts } from '../../scripts/selectors/product-selectors.js';
import { createPriceFormatter, registerDiscovery } from '../../scripts/utils/product-discovery-context.js';
import { buildProductUrl } from '../../scripts/utils/product-navigation.js';

const instances = new WeakMap();
const catalogueUrl = new URL('../../data/products.json', import.meta.url);
const sortOptions = [
  ['price-asc', 'Price: low to high'],
  ['price-desc', 'Price: high to low'],
  ['name-asc', 'Name: A to Z'],
  ['name-desc', 'Name: Z to A'],
  ['rating-desc', 'Highest rated'],
];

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

function productRow(product, headingTag, onComparison, onAdd) {
  const row = element('li', 'product-listing-item');
  row.dataset.productId = product.id;
  const media = element('div', 'product-listing-media');
  const fallback = element('span', 'product-listing-image-fallback', 'Image unavailable');
  media.append(fallback);
  if (product.image?.trim()) {
    const image = element('img');
    image.alt = product.name;
    image.loading = 'lazy';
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
    ? 'Loading price...' : 'Price unavailable');
  content.append(price);
  if (Number.isFinite(product.rating)) {
    content.append(element('p', 'product-listing-rating', `Rating: ${product.rating} out of 5`));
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
  const checkbox = element('input');
  checkbox.type = 'checkbox';
  checkbox.setAttribute('aria-label', `Compare ${product.name}`);
  checkbox.addEventListener('change', () => onComparison(product.id, checkbox));
  label.append(checkbox, element('span', '', 'Compare'));
  content.append(label);
  const add = element('button', 'product-listing-add ds-button ds-button-primary', 'Add to cart');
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
  const locale = block.ownerDocument.documentElement.lang || undefined;
  function updatePrices() {
    rows.forEach(({ price, product }, id) => {
      price.textContent = !Number.isFinite(product.price) ? 'Price unavailable'
        : pricing?.formatPrice(id, locale)
          ?? (pricing?.getSnapshot().status === 'error' ? 'Price unavailable' : 'Loading price...');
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
  const sort = element('select');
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
  const desktop = window.matchMedia('(min-width: 900px)');
  let pairedFilter = null;

  function responsiveActions() {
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
    pairedFilter?.dispatchEvent(new CustomEvent('discovery-filter-request', {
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
  block.dataset.view = 'grid';
  block.replaceChildren(...[
    authored, toolbar, status, feedback, retry, list, pagination, mobileActions,
  ]);
  let previousIds = [];
  let currentPage = 1;
  let previousCriteria = '';
  let previousPagination = '';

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

  function onAdd(id, button, link) {
    try {
      const focused = document.activeElement === button;
      const result = addToCart(id, 1);
      feedback.textContent = result.commercePersistence.writeStatus === 'success'
        ? 'Added to cart.' : 'Added to cart. Changes are available in this session only.';
      if (focused && button.disabled) link.focus();
    } catch (error) {
      feedback.textContent = error.message;
    }
  }

  function render(snapshot) {
    sort.value = snapshot.sort;
    sort.disabled = snapshot.status !== 'ready';
    retry.hidden = snapshot.status !== 'error';
    block.setAttribute('aria-busy', String(['idle', 'loading'].includes(snapshot.status)));
    const products = snapshot.status === 'ready' ? selectProducts(snapshot) : [];
    const criteria = JSON.stringify([
      snapshot.searchQuery, snapshot.selectedCategories, snapshot.selectedBrands,
      snapshot.minPrice, snapshot.maxPrice, snapshot.sort,
    ]);
    if (criteria !== previousCriteria) currentPage = 1;
    previousCriteria = criteria;
    const pageCount = Math.ceil(products.length / pageSize);
    currentPage = Math.max(1, Math.min(currentPage, pageCount));
    const offset = (currentPage - 1) * pageSize;
    const pageProducts = products.slice(offset, offset + pageSize);
    const ids = pageProducts.map((product) => product.id);
    if (ids.length !== previousIds.length || ids.some((id, index) => id !== previousIds[index])
      || pageProducts.some((product) => rows.get(product.id)?.product !== product)) {
      const active = document.activeElement;
      const focusedId = block.contains(active)
        ? active.closest('.product-listing-item')?.dataset.productId : null;
      pageProducts.forEach((product) => {
        if (rows.get(product.id)?.product !== product) {
          rows.set(product.id, productRow(product, headingTag, onComparison, onAdd));
        }
      });
      list.replaceChildren(...ids.map((id) => rows.get(id).row));
      list.scrollLeft = 0;
      if (focusedId) {
        if (ids.includes(focusedId)) {
          if (active.isConnected) active.focus();
          else rows.get(focusedId).row.querySelector(active.matches('input') ? 'input' : 'a').focus();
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
    const total = `${products.length} ${products.length === 1 ? 'product' : 'products'}`;
    const range = products.length ? `${offset + 1}-${offset + ids.length} of ${total}` : `0 of ${total}`;
    count.textContent = snapshot.status === 'ready' ? range : '';
    renderPagination(pageCount, () => render(getState()));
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
    unsubscribe = subscribe(render);
    disposeContext = registerDiscovery(block, {
      role: 'listing',
      group,
      formatter,
      onContext: (context) => {
        if (pairedFilter !== context.filter) {
          pairedFilter?.removeEventListener('discovery-filter-status', filterStatus);
          pairedFilter = context.filter;
          pairedFilter?.addEventListener('discovery-filter-status', filterStatus);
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
        pairedFilter?.removeEventListener('discovery-filter-status', filterStatus);
        pairedFilter = null;
        responsiveActions();
        desktop.removeEventListener('change', responsiveActions);
        unsubscribe?.();
        unsubscribe = null;
        unsubscribePricing?.();
        unsubscribePricing = null;
        pricing = null;
      },
    });
    desktop.addEventListener('change', responsiveActions);
    start();
  }
  instances.set(block, {
    connect,
    current: () => authored.parentElement === block,
    dispose: () => disposeContext?.(),
  });
  connect();
}
