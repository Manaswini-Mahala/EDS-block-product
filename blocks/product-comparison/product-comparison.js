import {
  getState, initialize, setComparisonSelected, subscribe,
} from '../../scripts/state/app-state.js';
import { registerDiscovery } from '../../scripts/utils/product-discovery-context.js';

const instances = new WeakMap();
const catalogueUrl = new URL('../../data/products.json', import.meta.url);

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function specificationValue(product, key) {
  return Object.prototype.hasOwnProperty.call(product.specifications || {}, key)
    ? product.specifications[key] : null;
}

function attributes(products, formatter) {
  const rows = [
    { key: 'price', label: 'Price', value: (product) => (Number.isFinite(product.price) ? formatter(product.id) : null) },
    { key: 'rating', label: 'Rating', value: (product) => (Number.isFinite(product.rating) ? `${product.rating} out of 5` : null) },
    { key: 'availability', label: 'Availability', value: (product) => (typeof product.availability === 'boolean' ? `${product.availability ? 'In stock' : 'Out of stock'}` : null) },
    { key: 'description', label: 'Description', value: (product) => product.description },
  ];
  const keys = new Set(products.flatMap((product) => Object.keys(product.specifications || {})));
  keys.forEach((key) => {
    if (key.trim()) {
      rows.push({
        key: `spec:${key}`, label: key, value: (product) => specificationValue(product, key),
      });
    }
  });
  return rows.filter((row) => products.some((product) => row.value(product)?.trim()));
}

function displayValue(value) {
  return value?.trim() ? value : 'Not available';
}

export default function decorate(block) {
  const existing = instances.get(block);
  if (existing) {
    if (existing.current()) {
      existing.connect();
      return;
    }
    existing.dispose();
  }
  let group = 'default';
  [...block.children].forEach((row) => {
    if (row.children.length !== 2
      || row.children[0].textContent.trim().toLowerCase() !== 'discovery group') return;
    group = row.children[1].textContent.trim() || 'default';
    row.remove();
  });
  const authored = element('div', 'product-comparison-authored');
  authored.append(...block.childNodes);
  const heading = authored.querySelector('h1, h2, h3, h4, h5, h6');
  const headingTag = heading ? `h${Math.min(Number(heading.tagName.substring(1)) + 1, 6)}` : 'h3';
  const status = element('p', 'product-comparison-status');
  status.tabIndex = -1;
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  const feedback = element('p', 'product-comparison-feedback');
  feedback.setAttribute('role', 'status');
  const content = element('div', 'product-comparison-content');
  content.tabIndex = -1;
  content.setAttribute('role', 'region');
  content.setAttribute('aria-label', 'Selected product comparison');
  block.replaceChildren(authored, status, feedback, content);
  const desktop = window.matchMedia('(min-width: 900px)');
  let pricing;
  let unsubscribePricing;
  const locale = block.ownerDocument.documentElement.lang || undefined;
  const formatter = (id) => pricing?.formatPrice(id, locale)
    ?? (pricing?.getSnapshot().status === 'error' ? 'Price unavailable' : 'Loading price...');
  let warning = '';
  let lastProducts;
  let lastIds;
  let lastFormatter;
  let lastDesktop;
  let unsubscribe;
  let disposeContext;

  function removeProduct(id) {
    try {
      setComparisonSelected(id, false);
    } catch (error) {
      feedback.textContent = error.message;
    }
  }

  function identity(product) {
    const node = element('div', 'product-comparison-identity');
    node.dataset.productId = product.id;
    const media = element('div', 'product-comparison-media');
    const fallback = element('span', 'product-comparison-image-fallback', 'Image unavailable');
    media.append(fallback);
    if (product.image?.trim()) {
      const image = element('img');
      image.alt = product.name;
      image.width = 480;
      image.height = 360;
      image.loading = 'lazy';
      image.addEventListener('load', () => { fallback.hidden = true; });
      image.addEventListener('error', () => { image.remove(); }, { once: true });
      image.src = new URL(product.image, catalogueUrl).href;
      media.append(image);
    }
    const remove = element('button', 'product-comparison-remove', 'Remove');
    remove.type = 'button';
    remove.dataset.removeId = product.id;
    remove.setAttribute('aria-label', `Remove ${product.name} from comparison`);
    remove.title = `Remove ${product.name} from comparison`;
    remove.addEventListener('click', () => removeProduct(product.id));
    node.append(
      media,
      element(headingTag, 'product-comparison-name', product.name),
      element('p', 'product-comparison-brand', displayValue(product.brand)),
      remove,
    );
    return node;
  }

  function renderProducts(products) {
    const rows = attributes(products, formatter);
    if (desktop.matches) {
      const table = element('table', 'product-comparison-table');
      table.append(element('caption', 'product-comparison-sr-only', 'Selected products and their attributes'));
      const header = element('thead');
      const headerRow = element('tr');
      const label = element('th', '', 'Product');
      label.scope = 'col';
      headerRow.append(label);
      products.forEach((product) => {
        const cell = element('th');
        cell.scope = 'col';
        cell.append(identity(product));
        headerRow.append(cell);
      });
      header.append(headerRow);
      const body = element('tbody');
      rows.forEach((row) => {
        const line = element('tr');
        line.dataset.attribute = row.key;
        const labelCell = element('th', '', row.label);
        labelCell.scope = 'row';
        line.append(labelCell);
        products.forEach((product) => line.append(element('td', '', displayValue(row.value(product)))));
        body.append(line);
      });
      table.append(header, body);
      content.append(table);
    } else {
      products.forEach((product) => {
        const article = element('article', 'product-comparison-product');
        article.setAttribute('aria-label', product.name);
        article.append(identity(product));
        const list = element('dl', 'product-comparison-attributes');
        rows.forEach((row) => {
          const pair = element('div');
          pair.dataset.attribute = row.key;
          pair.append(element('dt', '', row.label), element('dd', '', displayValue(row.value(product))));
          list.append(pair);
        });
        article.append(list);
        content.append(article);
      });
    }
  }

  function render(snapshot) {
    const ready = snapshot.status === 'ready';
    block.setAttribute('aria-busy', String(['idle', 'loading'].includes(snapshot.status)));
    const products = ready ? snapshot.comparisonIds.map(
      (id) => snapshot.products.find((product) => product.id === id),
    ).filter(Boolean) : [];
    let message = `${products.length} of ${snapshot.comparisonLimit} products selected for comparison.`;
    if (snapshot.status === 'error') {
      message = 'Comparison is unavailable until products can be loaded. Use the Product Listing to retry.';
    } else if (!ready) {
      message = 'Loading products for comparison...';
    } else if (!products.length) {
      message = `Select up to ${snapshot.comparisonLimit} products using Compare in the Product Listing.`;
    } else if (products.length === 1) {
      message = '1 product selected. Select another product to compare their attributes.';
    }
    if (status.textContent !== message) status.textContent = message;
    feedback.textContent = warning;
    if (lastProducts === snapshot.products && lastIds === snapshot.comparisonIds
      && lastFormatter === pricing?.getSnapshot() && lastDesktop === desktop.matches) return;
    const focused = document.activeElement;
    const focusedId = content.contains(focused) ? focused.dataset.removeId : null;
    const previous = [...content.querySelectorAll('[data-remove-id]')].map((button) => button.dataset.removeId);
    const previousIndex = previous.indexOf(focusedId);
    content.replaceChildren();
    if (products.length) renderProducts(products);
    if (focusedId) {
      const buttons = [...content.querySelectorAll('[data-remove-id]')];
      const next = buttons.find((button) => button.dataset.removeId === focusedId)
        || buttons[Math.min(previousIndex, buttons.length - 1)] || status;
      next.focus();
    }
    lastProducts = snapshot.products;
    lastIds = snapshot.comparisonIds;
    lastFormatter = pricing?.getSnapshot();
    lastDesktop = desktop.matches;
  }

  function responsiveRender() {
    render(getState());
  }

  function connect() {
    if (unsubscribe) return;
    disposeContext = registerDiscovery(block, {
      role: 'comparison',
      group,
      onContext: (context) => {
        warning = context.listingWarning;
        if (pricing !== context.pricing) {
          unsubscribePricing?.();
          pricing = context.pricing;
          unsubscribePricing = pricing.subscribe(() => render(getState()));
        }
        render(getState());
      },
      onDisconnect: () => {
        unsubscribe?.();
        unsubscribe = null;
        unsubscribePricing?.();
        unsubscribePricing = null;
        pricing = null;
        desktop.removeEventListener('change', responsiveRender);
      },
    });
    unsubscribe = subscribe(render);
    desktop.addEventListener('change', responsiveRender);
    if (getState().status === 'idle') initialize().catch(() => {});
  }
  instances.set(block, {
    connect,
    current: () => authored.parentElement === block,
    dispose: () => disposeContext?.(),
  });
  connect();
}
