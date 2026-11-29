import {
  applyFilters, clearFilters, getState, initialize, subscribe,
} from '../../scripts/state/app-state.js';
import { registerDiscovery } from '../../scripts/utils/product-discovery-context.js';

const instances = new WeakMap();
let sequence = 0;
const configKeys = [
  'search placeholder', 'category label', 'brand label', 'price label',
  'visible filters', 'discovery group', 'layout',
];

function node(tag, className, text) {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (text !== undefined) result.textContent = text;
  return result;
}

function readConfig(block) {
  const config = {};
  [...block.children].forEach((row) => {
    if (row.children.length !== 2) return;
    const key = row.children[0].textContent.trim().toLowerCase();
    if (!configKeys.includes(key)) return;
    config[key] = row.children[1].textContent.trim();
    row.remove();
  });
  return config;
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
  const config = readConfig(block);
  const visible = new Set((config['visible filters'] ?? 'category,brand,price')
    .toLowerCase().split(',').map((value) => value.trim()));
  const authored = node('div', 'advanced-search-filter-authored');
  authored.append(...block.childNodes);
  const searchLabel = node('label', 'advanced-search-filter-search', 'Search products');
  const search = node('input');
  search.type = 'search';
  search.placeholder = config['search placeholder'] || 'Search products';
  searchLabel.append(search);
  const active = node('div', 'advanced-search-filter-active');
  active.setAttribute('role', 'group');
  active.setAttribute('aria-label', 'Active filters');
  const activeStatus = node('p', 'advanced-search-filter-sr-only');
  activeStatus.setAttribute('role', 'status');
  const clear = node('button', 'advanced-search-filter-clear', 'Clear all filters');
  clear.type = 'button';
  const panel = node('details', 'advanced-search-filter-panel');
  panel.open = true;
  panel.append(node('summary', '', 'Filter options'));
  const controls = node('fieldset', 'advanced-search-filter-controls');
  controls.append(node('legend', 'advanced-search-filter-sr-only', 'Product filters'));
  const groups = {};
  ['category', 'brand'].forEach((key) => {
    const fieldset = node('fieldset', 'advanced-search-filter-group');
    fieldset.hidden = !visible.has(key);
    fieldset.disabled = !visible.has(key);
    fieldset.append(node('legend', '', config[`${key} label`]
      || (key === 'category' ? 'Categories' : 'Brands')));
    const options = node('div', 'advanced-search-filter-options');
    fieldset.append(options);
    controls.append(fieldset);
    groups[key] = { fieldset, options, inputs: [] };
  });
  const price = node('fieldset', 'advanced-search-filter-group');
  price.hidden = !visible.has('price');
  price.disabled = !visible.has('price');
  const priceLegend = node('legend', '', config['price label'] || 'Price range');
  const priceInputs = {};
  sequence += 1;
  const errorId = `advanced-search-filter-price-error-${sequence}`;
  ['minPrice', 'maxPrice'].forEach((key) => {
    const label = node('label', '', key === 'minPrice' ? 'Minimum price (USD)' : 'Maximum price (USD)');
    const input = node('input');
    input.type = 'number';
    input.min = '0';
    input.step = 'any';
    input.inputMode = 'decimal';
    input.setAttribute('aria-describedby', errorId);
    label.append(input);
    priceInputs[key] = input;
    price.append(label);
  });
  const priceError = node('p', 'advanced-search-filter-error');
  priceError.id = errorId;
  priceError.setAttribute('role', 'status');
  price.prepend(priceLegend);
  price.append(priceError);
  controls.append(price);
  panel.append(controls);
  const status = node('p', 'advanced-search-filter-status');
  status.setAttribute('role', 'status');
  block.replaceChildren(authored, searchLabel, active, activeStatus, clear, panel, status);
  let pricing;
  let unsubscribePricing;
  const locale = block.ownerDocument.documentElement.lang || undefined;
  let warning = '';
  let catalogue;
  let writingSearch = false;
  let searchTimer = null;
  let appliedSearch = getState().searchQuery;
  let writingPrice = false;
  const chips = new Map();
  let chipKeys = [];
  const desktop = window.matchMedia('(min-width: 900px)');

  function cancelSearch() {
    clearTimeout(searchTimer);
    searchTimer = null;
  }

  function responsivePanel() {
    panel.open = desktop.matches;
  }

  function resetPriceDraft() {
    priceError.textContent = '';
    Object.values(priceInputs).forEach((input) => input.removeAttribute('aria-invalid'));
  }

  function updateOptions(snapshot) {
    if (catalogue === snapshot.products) return;
    catalogue = snapshot.products;
    ['category', 'brand'].forEach((key) => {
      const values = new Map();
      catalogue.forEach((product) => {
        const value = product[key]?.trim();
        if (value && !values.has(value.toLowerCase())) values.set(value.toLowerCase(), value);
      });
      groups[key].inputs = [...values.values()].sort((first, second) => first.localeCompare(second))
        .map((value) => {
          const label = node('label');
          const input = node('input');
          input.type = 'checkbox';
          input.value = value;
          input.addEventListener('change', () => {
            const field = key === 'category' ? 'selectedCategories' : 'selectedBrands';
            const selected = getState()[field].filter(
              (item) => item.toLowerCase() !== value.toLowerCase(),
            );
            applyFilters({ [field]: input.checked ? [...selected, value] : selected });
          });
          label.append(input, node('span', '', value));
          return input;
        });
      const labels = groups[key].inputs.map((input) => input.parentElement);
      groups[key].options.replaceChildren(...labels);
      if (!values.size) groups[key].options.append(node('p', '', 'No options available.'));
    });
  }

  function removeFilter(changes) {
    if ('searchQuery' in changes) cancelSearch();
    resetPriceDraft();
    applyFilters(changes);
  }

  function renderActive(snapshot) {
    const items = [];
    if (snapshot.searchQuery) {
      items.push(['search', `Search: ${snapshot.searchQuery}`, () => removeFilter({ searchQuery: '' })]);
    }
    ['category', 'brand'].forEach((key) => {
      const field = key === 'category' ? 'selectedCategories' : 'selectedBrands';
      if (!visible.has(key)) return;
      snapshot[field].forEach((value) => {
        items.push([`${key}:${value}`, `${key === 'category' ? 'Category' : 'Brand'}: ${value}`,
          () => removeFilter({ [field]: getState()[field].filter((item) => item !== value) })]);
      });
    });
    if (visible.has('price')) {
      ['minPrice', 'maxPrice'].forEach((key) => {
        if (snapshot[key] === null) return;
        const value = pricing?.formatUsd(snapshot[key], locale) ?? String(snapshot[key]);
        const label = `${key === 'minPrice' ? 'Minimum' : 'Maximum'} (USD): ${value}`;
        items.push([key, label, () => removeFilter({ [key]: null })]);
      });
    }
    const focused = document.activeElement;
    const focusedIndex = [...active.children].indexOf(focused);
    items.forEach(([key, text, remove]) => {
      if (!chips.has(key)) {
        const button = node('button');
        button.type = 'button';
        button.dataset.filterKey = key;
        button.addEventListener('click', remove);
        const icon = node('span', 'advanced-search-filter-remove', 'x');
        icon.setAttribute('aria-hidden', 'true');
        button.append(node('span'), icon);
        chips.set(key, button);
      }
      const button = chips.get(key);
      button.firstElementChild.textContent = text;
      button.setAttribute('aria-label', `Remove ${text}`);
      button.title = `Remove ${text}`;
      button.disabled = Boolean(warning);
    });
    const keys = items.map(([key]) => key);
    if (keys.length !== chipKeys.length || keys.some((key, index) => key !== chipKeys[index])) {
      active.replaceChildren(...keys.map((key) => chips.get(key)));
      if (focusedIndex >= 0) {
        const next = keys.includes(focused.dataset.filterKey) ? focused
          : active.children[Math.min(focusedIndex, keys.length - 1)] || search;
        next.focus();
      }
      chipKeys = keys;
    }
    [...chips.keys()].forEach((key) => { if (!keys.includes(key)) chips.delete(key); });
    active.hidden = !items.length;
    const message = `${items.length} active filters.`;
    if (activeStatus.textContent !== message) activeStatus.textContent = message;
  }

  function render(snapshot) {
    if (snapshot.searchQuery !== appliedSearch && !writingSearch) cancelSearch();
    appliedSearch = snapshot.searchQuery;
    if (!warning) {
      const disabled = {};
      if (!visible.has('category') && snapshot.selectedCategories.length) disabled.selectedCategories = [];
      if (!visible.has('brand') && snapshot.selectedBrands.length) disabled.selectedBrands = [];
      if (!visible.has('price') && (snapshot.minPrice !== null || snapshot.maxPrice !== null)) {
        disabled.minPrice = null;
        disabled.maxPrice = null;
      }
      if (Object.keys(disabled).length) {
        resetPriceDraft();
        applyFilters(disabled);
        return;
      }
    }
    const ready = snapshot.status === 'ready' && !warning;
    if (!ready) cancelSearch();
    search.disabled = !ready;
    controls.disabled = !ready;
    clear.disabled = !ready;
    if (!writingSearch && searchTimer === null) search.value = snapshot.searchQuery;
    updateOptions(snapshot);
    renderActive(snapshot);
    ['category', 'brand'].forEach((key) => {
      const field = key === 'category' ? 'selectedCategories' : 'selectedBrands';
      groups[key].inputs.forEach((input) => {
        input.checked = snapshot[field].some(
          (value) => value.toLowerCase() === input.value.toLowerCase(),
        );
      });
    });
    if (!writingPrice && !priceError.textContent) {
      Object.entries(priceInputs).forEach(([key, input]) => { input.value = snapshot[key] ?? ''; });
    }
    priceLegend.textContent = `${config['price label'] || 'Price range'} (USD)`;
    if (warning) status.textContent = warning;
    else if (snapshot.status === 'error') status.textContent = 'Filters are unavailable until products can be loaded. Use the listing to retry.';
    else if (!ready) status.textContent = 'Loading filters...';
    else status.textContent = '';
  }

  search.addEventListener('input', () => {
    cancelSearch();
    const { value } = search;
    searchTimer = setTimeout(() => {
      searchTimer = null;
      if (!block.isConnected || search.disabled) return;
      writingSearch = true;
      try {
        applyFilters({ searchQuery: value });
      } finally {
        writingSearch = false;
      }
    }, 300);
  });
  Object.values(priceInputs).forEach((input) => input.addEventListener('input', () => {
    const criteria = {};
    Object.entries(priceInputs).forEach(([key, control]) => {
      criteria[key] = control.value === '' ? null : Number(control.value);
    });
    writingPrice = true;
    try {
      if (Object.values(priceInputs).some((control) => control.validity.badInput)) {
        throw new TypeError('Invalid price');
      }
      applyFilters(criteria);
      resetPriceDraft();
    } catch {
      priceError.textContent = 'Enter non-negative prices with minimum no greater than maximum.';
      Object.values(priceInputs).forEach((control) => control.setAttribute('aria-invalid', 'true'));
    } finally {
      writingPrice = false;
    }
  }));
  clear.addEventListener('click', () => {
    cancelSearch();
    resetPriceDraft();
    clearFilters();
    render(getState());
  });
  let unsubscribe;
  let disposeContext;
  function connect() {
    if (unsubscribe) return;
    disposeContext = registerDiscovery(block, {
      role: 'filter',
      group: config['discovery group'],
      sidebar: config.layout?.toLowerCase() === 'sidebar',
      onContext: (context) => {
        if (pricing !== context.pricing) {
          unsubscribePricing?.();
          pricing = context.pricing;
          unsubscribePricing = pricing.subscribe(() => render(getState()));
        }
        warning = context.warning;
        render(getState());
      },
      onDisconnect: () => {
        cancelSearch();
        unsubscribe?.();
        unsubscribe = null;
        unsubscribePricing?.();
        unsubscribePricing = null;
        pricing = null;
        desktop.removeEventListener('change', responsivePanel);
      },
    });
    unsubscribe = subscribe(render);
    responsivePanel();
    desktop.addEventListener('change', responsivePanel);
    if (getState().status === 'idle') initialize().catch(() => {});
  }
  instances.set(block, {
    connect,
    current: () => authored.parentElement === block,
    dispose: () => disposeContext?.(),
  });
  connect();
}
