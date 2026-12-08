import {
  getState, initialize, setComparisonSelected, subscribe,
} from '../../scripts/state/app-state.js';
import { registerDiscovery } from '../../scripts/utils/product-discovery-context.js';

const instances = new WeakMap();
const catalogueUrl = new URL('../../data/products.json', import.meta.url);
const sectionNames = ['Summary', 'Performance', 'Display', 'Other Specifications'];
let instanceSequence = 0;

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

function specificationSection(key) {
  const normalized = key.trim().toLowerCase();
  if (['spec score', 'release date'].includes(normalized)) return 'Summary';
  if (['processor', 'cpu', 'ram', 'memory', 'storage'].includes(normalized)) return 'Performance';
  if (['display', 'screen', 'resolution'].includes(normalized)) return 'Display';
  return 'Other Specifications';
}

function attributes(products) {
  const rows = [
    {
      key: 'rating',
      label: 'Rating',
      section: 'Summary',
      value: (product) => (Number.isFinite(product.rating) ? `${product.rating} out of 5` : null),
    },
    {
      key: 'availability',
      label: 'Availability',
      section: 'Summary',
      value: (product) => (typeof product.availability === 'boolean' ? `${product.availability ? 'In stock' : 'Out of stock'}` : null),
    },
    {
      key: 'description',
      label: 'Description',
      section: 'Summary',
      value: (product) => product.description,
    },
  ];
  const keys = new Set(products.flatMap((product) => Object.keys(product.specifications || {})));
  keys.forEach((key) => {
    if (key.trim()) {
      rows.push({
        key: `spec:${key}`,
        label: key,
        section: specificationSection(key),
        value: (product) => specificationValue(product, key),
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
  const heading = element('h2', 'product-comparison-heading', 'Product Comparison');
  const headingTag = 'h3';
  const status = element('p', 'product-comparison-status');
  status.tabIndex = -1;
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  const feedback = element('p', 'product-comparison-feedback');
  feedback.setAttribute('role', 'status');
  const content = element('div', 'product-comparison-content');
  content.tabIndex = 0;
  content.setAttribute('role', 'region');
  content.setAttribute('aria-label', 'Selected product comparison');
  block.replaceChildren(heading, status, authored, feedback, content);
  instanceSequence += 1;
  const idPrefix = `product-comparison-${instanceSequence}`;
  let pricing;
  let unsubscribePricing;
  const locale = block.ownerDocument.documentElement.lang || undefined;
  const formatter = (id) => pricing?.formatPrice(id, locale)
    ?? (pricing?.getSnapshot().status === 'error' ? 'Price unavailable' : 'Loading price...');
  let warning = '';
  let lastProducts;
  let lastIds;
  let lastFormatter;
  let renderRevision = 0;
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
    const price = element('p', 'product-comparison-price', Number.isFinite(product.price)
      ? formatter(product.id) : 'Not available');
    price.dataset.attribute = 'price';
    node.append(
      media,
      element(headingTag, 'product-comparison-name', product.name),
      element('p', 'product-comparison-brand', displayValue(product.brand)),
      price,
      remove,
    );
    return node;
  }

  function renderProducts(products) {
    const rows = attributes(products);
    const table = element('table', 'product-comparison-table');
    table.style.setProperty('--comparison-products', String(products.length));
    table.append(element('caption', 'product-comparison-sr-only', 'Selected products and their attributes'));
    const header = element('thead');
    const headerRow = element('tr');
    const productHeaders = products.map((product, index) => {
      const cell = element('th');
      cell.scope = 'col';
      cell.id = `${idPrefix}-product-${index}`;
      cell.dataset.productId = product.id;
      const productIdentity = identity(product);
      const name = productIdentity.querySelector('.product-comparison-name');
      name.id = `${idPrefix}-name-${index}`;
      cell.setAttribute('aria-labelledby', name.id);
      cell.append(productIdentity);
      headerRow.append(cell);
      return cell.id;
    });
    header.append(headerRow);
    table.append(header);
    sectionNames.forEach((section, sectionIndex) => {
      const sectionRows = rows.filter((row) => row.section === section);
      if (!sectionRows.length) return;
      const body = element('tbody');
      body.dataset.section = section;
      const sectionLine = element('tr', 'product-comparison-section');
      const sectionCell = element('th');
      sectionCell.scope = 'rowgroup';
      sectionCell.colSpan = products.length;
      sectionCell.id = `${idPrefix}-section-${sectionIndex}`;
      sectionCell.append(element('span', 'product-comparison-sticky-label', section));
      sectionLine.append(sectionCell);
      body.append(sectionLine);
      sectionRows.forEach((row, rowIndex) => {
        const labelLine = element('tr', 'product-comparison-label');
        labelLine.dataset.label = row.key;
        const labelCell = element('th');
        labelCell.scope = 'row';
        labelCell.colSpan = products.length;
        labelCell.id = `${idPrefix}-label-${sectionIndex}-${rowIndex}`;
        labelCell.append(element('span', 'product-comparison-sticky-label', row.label));
        labelLine.append(labelCell);
        const values = element('tr', 'product-comparison-values');
        values.dataset.attribute = row.key;
        products.forEach((product, index) => {
          const cell = element('td', '', displayValue(row.value(product)));
          cell.dataset.productId = product.id;
          cell.setAttribute('headers', `${productHeaders[index]} ${sectionCell.id} ${labelCell.id}`);
          values.append(cell);
        });
        body.append(labelLine, values);
      });
      table.append(body);
    });
    return table;
  }

  function render(snapshot) {
    renderRevision += 1;
    const requestRevision = renderRevision;
    const pricingSnapshot = pricing?.getSnapshot();
    if (requestRevision !== renderRevision) return;
    const ready = snapshot.status === 'ready';
    block.setAttribute('aria-busy', String(['idle', 'loading'].includes(snapshot.status)));
    const products = ready ? snapshot.comparisonIds.map(
      (id) => snapshot.products.find((product) => product.id === id),
    ).filter(Boolean) : [];
    const message = snapshot.comparisonIds.length
      ? `Select up to ${snapshot.comparisonLimit} products using Compare in the Product Listing.`
      : 'Select products to compare their features and specifications.';
    let loadingMessage = '';
    if (snapshot.status === 'error') {
      loadingMessage = 'Comparison is unavailable until products can be loaded. Use the Product Listing to retry.';
    } else if (!ready) {
      loadingMessage = 'Loading products for comparison...';
    }
    if (status.textContent !== message) status.textContent = message;
    feedback.textContent = [loadingMessage, warning].filter(Boolean).join(' ');
    if (lastProducts === snapshot.products && lastIds === snapshot.comparisonIds
      && lastFormatter === pricingSnapshot) return;
    const focused = document.activeElement;
    const focusedId = content.contains(focused) ? focused.dataset.removeId : null;
    const previous = [...content.querySelectorAll('[data-remove-id]')].map((button) => button.dataset.removeId);
    const previousIndex = previous.indexOf(focusedId);
    const table = products.length ? renderProducts(products) : null;
    const currentPricing = pricing?.getSnapshot();
    if (requestRevision !== renderRevision || currentPricing !== pricingSnapshot) return;
    content.replaceChildren(...(table ? [table] : []));
    lastProducts = snapshot.products;
    lastIds = snapshot.comparisonIds;
    lastFormatter = pricingSnapshot;
    if (focusedId) {
      const buttons = [...content.querySelectorAll('[data-remove-id]')];
      const next = buttons.find((button) => button.dataset.removeId === focusedId)
        || buttons[Math.min(previousIndex, buttons.length - 1)] || status;
      next.focus();
    }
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
      },
    });
    unsubscribe = subscribe(render);
    if (getState().status === 'idle') initialize().catch(() => {});
  }
  instances.set(block, {
    connect,
    current: () => authored.parentElement === block,
    dispose: () => disposeContext?.(),
  });
  connect();
}
