import {
  applyFilters, clearFilters, getState, initialize, subscribe,
} from '../../scripts/state/app-state.js';
import { registerDiscovery } from '../../scripts/controllers/product-discovery-context.js';
import productDiscoveryConfig, { discoveryDesktopMedia } from '../../scripts/config/product-discovery.js';
import {
  DISCOVERY_FILTER_REQUEST_EVENT, DISCOVERY_FILTER_STATUS_EVENT,
} from '../../scripts/constants/product-constants.js';
import createDiscoveryDialog from '../../scripts/utils/product-discovery-dialog.js';
import { selectAvailability } from '../../scripts/selectors/product-selectors.js';

const instances = new WeakMap();
let sequence = 0;
let activeOptionsDialog;
const configKeys = [
  'search placeholder', 'category label', 'brand label', 'price label',
  'visible filters', 'discovery group', 'layout',
];
const choiceGroups = {
  category: { field: 'selectedCategories', label: 'Categories', chip: 'Category' },
  brand: { field: 'selectedBrands', label: 'Brands', chip: 'Brand' },
  availability: { field: 'selectedAvailability', label: 'Availability', chip: 'Availability' },
};
const availabilityLabels = { 'in-stock': 'In stock', 'out-of-stock': 'Out of stock' };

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
  visible.add('availability');
  const authored = node('div', 'advanced-search-filter-authored');
  authored.append(...block.childNodes);
  const searchLabel = node('label', 'advanced-search-filter-search ds-label', 'Search products');
  const search = node('input', 'ds-control');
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
  const applied = node('section', 'advanced-search-filter-applied');
  applied.setAttribute('aria-label', 'Applied filters');
  applied.append(active, activeStatus, clear);
  const panel = node('details', 'advanced-search-filter-panel');
  panel.open = true;
  panel.append(node('summary', '', 'Filter options'));
  const controls = node('fieldset', 'advanced-search-filter-controls');
  controls.append(node('legend', 'advanced-search-filter-sr-only', 'Product filters'));
  const groups = {};
  Object.entries(choiceGroups).forEach(([key, group]) => {
    const fieldset = node('fieldset', 'advanced-search-filter-group');
    fieldset.hidden = !visible.has(key);
    fieldset.disabled = !visible.has(key);
    fieldset.append(node('legend', '', config[`${key} label`] || group.label));
    const options = node('div', 'advanced-search-filter-options');
    options.id = `advanced-search-filter-options-${sequence + 1}-${key}`;
    const expand = key === 'availability' ? null : node('button', 'advanced-search-filter-expand');
    fieldset.append(options);
    if (expand) {
      expand.type = 'button';
      expand.hidden = true;
      expand.setAttribute('aria-controls', options.id);
      fieldset.append(expand);
    }
    if (key !== 'availability') controls.append(fieldset);
    groups[key] = {
      fieldset, options, expand, inputs: [],
    };
  });
  const price = node('fieldset', 'advanced-search-filter-group');
  price.hidden = !visible.has('price');
  price.disabled = !visible.has('price');
  const priceLegend = node('legend', '', config['price label'] || 'Price range');
  const priceInputs = {};
  sequence += 1;
  const errorId = `advanced-search-filter-price-error-${sequence}`;
  ['minPrice', 'maxPrice'].forEach((key) => {
    const label = node('label', 'ds-label', key === 'minPrice' ? 'Minimum price (USD)' : 'Maximum price (USD)');
    const input = node('input', 'ds-control');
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
  controls.append(price, groups.availability.fieldset);
  panel.append(controls);
  const doc = block.ownerDocument;
  const dialog = node('dialog', 'advanced-search-filter-dialog');
  dialog.id = `advanced-search-filter-dialog-${sequence}`;
  const dialogHeading = node('h2', '', 'Filters');
  dialogHeading.id = `${dialog.id}-title`;
  dialog.setAttribute('aria-labelledby', dialogHeading.id);
  const close = node('button', 'advanced-search-filter-close', 'x');
  close.type = 'button';
  close.title = 'Close filters';
  close.setAttribute('aria-label', 'Close filters');
  const header = node('div', 'advanced-search-filter-dialog-header');
  header.append(close, dialogHeading);
  const body = node('div', 'advanced-search-filter-dialog-body');
  const navigation = node('nav', 'advanced-search-filter-navigation');
  navigation.setAttribute('aria-label', 'Filter groups');
  const optionsArea = node('div', 'advanced-search-filter-options-area');
  body.append(navigation, optionsArea);
  const footer = node('div', 'advanced-search-filter-dialog-footer');
  const footerClear = node('button', 'advanced-search-filter-reset', 'Clear all');
  footerClear.type = 'button';
  const apply = node('button', 'advanced-search-filter-apply', 'Apply filters');
  apply.type = 'button';
  footer.append(footerClear, apply);
  dialog.append(header, body, footer);
  const opener = node('button', 'advanced-search-filter-open', 'Filters');
  opener.type = 'button';
  opener.setAttribute('aria-controls', dialog.id);
  opener.setAttribute('aria-haspopup', 'dialog');
  const mobileGroups = {
    category: groups.category,
    brand: groups.brand,
    price: { fieldset: price },
    availability: groups.availability,
  };
  const navigationButtons = [];
  let selectedGroup = [...visible].find((key) => mobileGroups[key]) || 'category';
  function selectGroup(key) {
    selectedGroup = key;
    Object.entries(mobileGroups).forEach(([name, group]) => {
      group.fieldset.dataset.mobileActive = String(name === key);
    });
    navigationButtons.forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.group === key));
    });
    optionsArea.scrollTop = 0;
  }

  Object.entries(mobileGroups).forEach(([key, group]) => {
    group.fieldset.id = `${dialog.id}-${key}`;
    group.fieldset.dataset.filterGroup = key;
    if (!visible.has(key)) return;
    const button = node('button');
    button.type = 'button';
    button.dataset.group = key;
    button.setAttribute('aria-controls', group.fieldset.id);
    const label = group.fieldset.querySelector('legend').textContent;
    button.append(node('span', '', label), node('span', 'advanced-search-filter-group-count'));
    button.addEventListener('click', () => selectGroup(key));
    button.addEventListener('keydown', (event) => {
      const index = navigationButtons.indexOf(button);
      const targets = {
        ArrowUp: Math.max(0, index - 1),
        ArrowDown: Math.min(navigationButtons.length - 1, index + 1),
        Home: 0,
        End: navigationButtons.length - 1,
      };
      if (!(event.key in targets)) return;
      event.preventDefault();
      const target = navigationButtons[targets[event.key]];
      selectGroup(target.dataset.group);
      target.focus();
    });
    navigationButtons.push(button);
    navigation.append(button);
  });
  const status = node('p', 'advanced-search-filter-status');
  status.setAttribute('role', 'status');
  const optionsDialog = node('dialog', 'advanced-search-filter-options-dialog');
  optionsDialog.id = `advanced-search-filter-all-${sequence}`;
  optionsDialog.setAttribute('aria-modal', 'false');
  const optionsHeading = node('h2');
  optionsHeading.id = `${optionsDialog.id}-title`;
  optionsDialog.setAttribute('aria-labelledby', optionsHeading.id);
  const optionsClose = node('button', 'advanced-search-filter-options-close', 'x');
  optionsClose.type = 'button';
  optionsClose.setAttribute('aria-label', 'Close filter options');
  optionsClose.title = 'Close filter options';
  optionsHeading.className = 'advanced-search-filter-sr-only';
  const optionsSearch = node('input', 'advanced-search-filter-option-search ds-control');
  optionsSearch.type = 'search';
  const alphabet = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
  const optionsHeader = node('div', 'advanced-search-filter-options-header');
  optionsHeader.append(optionsHeading, optionsSearch, optionsClose);
  const allOptions = node('div', 'advanced-search-filter-options advanced-search-filter-all-options');
  const optionColumns = node('div', 'advanced-search-filter-option-columns');
  const emptyOptions = node('p', 'advanced-search-filter-options-empty', 'No matching options.');
  emptyOptions.setAttribute('role', 'status');
  emptyOptions.hidden = true;
  allOptions.append(optionColumns, emptyOptions);
  optionsDialog.append(optionsHeader, allOptions);
  Object.values(groups).forEach((group) => {
    group.expand?.setAttribute('aria-controls', optionsDialog.id);
    group.expand?.setAttribute('aria-haspopup', 'dialog');
  });
  block.replaceChildren(...[
    authored, searchLabel, applied, opener, panel, status,
    dialog, optionsDialog,
  ]);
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
  const desktop = window.matchMedia(discoveryDesktopMedia);
  let pairedListing = null;
  let mobileDialog;
  let optionsGroup;
  let dialogInputs = [];
  let optionsEvents;
  let optionSections = [];

  function createOption(key, value, count) {
    const label = node('label');
    const input = node('input', 'ds-checkbox');
    const { field } = choiceGroups[key];
    input.type = 'checkbox';
    input.value = value;
    input.checked = getState()[field].some((item) => item.toLowerCase() === value.toLowerCase());
    input.addEventListener('change', () => {
      const selected = getState()[field].filter(
        (item) => item.toLowerCase() !== value.toLowerCase(),
      );
      applyFilters({ [field]: input.checked ? [...selected, value] : selected });
    });
    const text = key === 'availability' ? availabilityLabels[value] : value;
    label.append(input, node('span', '', text));
    if (Number.isSafeInteger(count) && count >= 0) {
      const badge = node('span', 'advanced-search-filter-option-count', `(${count})`);
      badge.title = `${count} products in the complete catalogue`;
      label.append(badge);
    }
    return input;
  }

  function closeOptions(restoreFocus = true) {
    if (!optionsGroup) return;
    const trigger = optionsGroup.expand;
    optionsGroup = null;
    if (optionsDialog.open) optionsDialog.close();
    optionsEvents?.abort();
    optionsEvents = null;
    dialogInputs = [];
    optionSections = [];
    optionsSearch.value = '';
    optionColumns.replaceChildren();
    emptyOptions.hidden = true;
    if (activeOptionsDialog?.dialog === optionsDialog) activeOptionsDialog = null;
    trigger.setAttribute('aria-expanded', 'false');
    if (!restoreFocus) return;
    if (trigger.isConnected && trigger.getClientRects().length && !trigger.matches(':disabled')) {
      trigger.focus({ preventScroll: true });
    } else if (search.isConnected && !search.disabled) search.focus({ preventScroll: true });
  }

  function positionOptions() {
    if (!optionsGroup || !optionsDialog.open) return;
    if (!block.isConnected || !desktop.matches) {
      closeOptions(false);
      return;
    }
    const win = doc.defaultView;
    const viewport = win.visualViewport;
    const width = viewport?.width ?? win.innerWidth;
    const height = viewport?.height ?? win.innerHeight;
    const offsetLeft = viewport?.offsetLeft ?? 0;
    const offsetTop = viewport?.offsetTop ?? 0;
    const margin = 12;
    const desiredWidth = Math.min(960, Math.max(720, optionSections.length * 240));
    optionsDialog.style.width = `${Math.min(desiredWidth, width - margin * 2)}px`;
    optionsDialog.style.maxHeight = `${Math.min(560, height - margin * 2)}px`;
    const anchor = optionsGroup.fieldset.getBoundingClientRect();
    const bounds = optionsDialog.getBoundingClientRect();
    let left = anchor.right + 8;
    if (left + bounds.width > offsetLeft + width - margin) {
      const before = anchor.left - bounds.width - 8;
      left = before >= offsetLeft + margin ? before : anchor.left;
    }
    left = Math.max(
      offsetLeft + margin,
      Math.min(left, offsetLeft + width - margin - bounds.width),
    );
    const top = Math.max(
      offsetTop + margin,
      Math.min(anchor.top, offsetTop + height - margin - bounds.height),
    );
    optionsDialog.style.left = `${left}px`;
    optionsDialog.style.top = `${top}px`;
  }

  function optionInitial(value) {
    const initial = value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').charAt(0).toUpperCase();
    return /^[A-Z]$/.test(initial) ? initial : '#';
  }

  function filterDialogOptions() {
    const query = optionsSearch.value.trim().toLocaleLowerCase(locale);
    dialogInputs.forEach((input) => {
      input.parentElement.hidden = !input.value.trim().toLocaleLowerCase(locale).startsWith(query);
    });
    optionSections.forEach((section) => {
      section.element.hidden = !section.inputs.some((input) => !input.parentElement.hidden);
    });
    emptyOptions.hidden = dialogInputs.some((input) => !input.parentElement.hidden);
    allOptions.scrollTop = 0;
    positionOptions();
  }

  function buildDialogOptions(key) {
    const buckets = new Map(alphabet.map((letter) => [letter, []]));
    dialogInputs = groups[key].inputs.map((original) => {
      const count = groups[key].counts.get(original.value.toLowerCase());
      const input = createOption(key, original.value, count);
      buckets.get(optionInitial(input.value)).push(input);
      return input;
    });
    optionSections = [];
    const win = doc.defaultView;
    const controlHeight = parseFloat(win.getComputedStyle(optionsClose).height) || 44;
    const spacing = parseFloat(win.getComputedStyle(block).getPropertyValue('--ds-space-4')) || 16;
    const viewportHeight = win.visualViewport?.height ?? win.innerHeight;
    const availableHeight = Math.min(560, viewportHeight - 24) - controlHeight - spacing * 4;
    const chunkSize = Math.max(1, Math.floor(availableHeight / controlHeight));
    alphabet.forEach((letter) => {
      const inputs = buckets.get(letter);
      for (let start = 0; start < inputs.length; start += chunkSize) {
        const element = node('section', 'advanced-search-filter-letter-group');
        const heading = node('h3', '', start ? `${letter} (continued)` : letter);
        heading.id = `${optionsDialog.id}-${letter === '#' ? 'other' : letter}-${start}`;
        element.setAttribute('aria-labelledby', heading.id);
        element.dataset.letter = letter;
        const choices = inputs.slice(start, start + chunkSize);
        element.append(heading, ...choices.map((input) => input.parentElement));
        optionSections.push({
          element, inputs: choices,
        });
      }
    });
    dialogInputs = optionSections.flatMap((section) => section.inputs);
    optionColumns.replaceChildren(...optionSections.map((section) => section.element));
  }

  optionsSearch.addEventListener('input', filterDialogOptions);

  function openOptions(key) {
    const group = groups[key];
    if (!group.expand || !desktop.matches || controls.disabled || group.fieldset.disabled
      || group.fieldset.hidden || group.inputs.length <= 3 || !block.isConnected
      || doc.querySelector('dialog:modal')) return;
    if (optionsGroup === group) {
      closeOptions();
      return;
    }
    activeOptionsDialog?.close();
    optionsGroup = group;
    buildDialogOptions(key);
    optionsHeading.textContent = group.fieldset.querySelector('legend').textContent;
    optionsSearch.value = '';
    optionsSearch.placeholder = `Search ${optionsHeading.textContent}`;
    optionsSearch.setAttribute('aria-label', optionsSearch.placeholder);
    optionsDialog.dataset.filterGroup = key;
    group.expand.setAttribute('aria-expanded', 'true');
    optionsDialog.show();
    activeOptionsDialog = { dialog: optionsDialog, close: closeOptions };
    filterDialogOptions();
    const win = doc.defaultView;
    optionsEvents = new win.AbortController();
    const { signal } = optionsEvents;
    doc.addEventListener('click', (event) => {
      const inside = optionsDialog.contains(event.target) || group.expand.contains(event.target);
      if (!inside) closeOptions();
    }, { capture: true, signal });
    doc.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeOptions();
    }, { capture: true, signal });
    doc.addEventListener('scroll', positionOptions, { capture: true, passive: true, signal });
    win.addEventListener('resize', positionOptions, { signal });
    win.visualViewport?.addEventListener('resize', positionOptions, { signal });
    win.visualViewport?.addEventListener('scroll', positionOptions, { signal });
    const target = dialogInputs.find((input) => input.checked) || dialogInputs[0] || optionsClose;
    target.focus({ preventScroll: true });
  }

  optionsClose.addEventListener('click', () => closeOptions());
  optionsDialog.addEventListener('close', () => {
    if (!optionsDialog.open) closeOptions();
  });

  function closePanel() {
    mobileDialog?.close();
  }

  function openPanel(trigger) {
    if (desktop.matches || controls.disabled || dialog.open) return;
    optionsArea.append(controls);
    selectGroup(selectedGroup);
    if (!mobileDialog.open(trigger, close)) {
      panel.insertBefore(controls, applied.parentElement === panel ? applied : null);
    }
  }

  function reportPresentation(count = chipKeys.length) {
    block.dispatchEvent(new CustomEvent(DISCOVERY_FILTER_STATUS_EVENT, {
      detail: {
        count, available: !controls.disabled, dialogId: dialog.id,
      },
    }));
  }

  block.addEventListener(DISCOVERY_FILTER_REQUEST_EVENT, (event) => {
    if (!pairedListing || event.detail?.listing !== pairedListing) return;
    if (event.detail.action === 'open') openPanel(event.detail.trigger);
    else reportPresentation();
  });
  opener.addEventListener('click', () => openPanel(opener));
  close.addEventListener('click', closePanel);
  apply.addEventListener('click', () => {
    if (priceError.textContent) {
      selectGroup('price');
      priceInputs.minPrice.focus();
    } else closePanel();
  });
  selectGroup(selectedGroup);

  function cancelSearch() {
    clearTimeout(searchTimer);
    searchTimer = null;
  }

  function presentOptions() {
    Object.values(groups).forEach((group) => {
      const expandable = Boolean(group.expand) && desktop.matches && group.inputs.length > 3;
      if (group.expand) {
        group.expand.hidden = !expandable;
        group.expand.textContent = 'View all';
        group.expand.setAttribute('aria-expanded', String(optionsGroup === group));
      }
      group.inputs.forEach((input, index) => {
        input.parentElement.hidden = expandable && index >= 3;
      });
    });
  }

  Object.entries(groups).forEach(([key, group]) => {
    group.expand?.addEventListener('click', () => openOptions(key));
  });

  function responsivePanel() {
    if (desktop.matches) closePanel();
    else closeOptions();
    if (desktop.matches) {
      panel.append(applied);
      applied.removeAttribute('inert');
      [...applied.querySelectorAll('button')].forEach((control) => {
        control.removeAttribute('tabindex');
      });
    } else {
      block.insertBefore(applied, opener);
      applied.setAttribute('inert', '');
      [...applied.querySelectorAll('button')].forEach((control) => {
        control.tabIndex = -1;
      });
    }
    panel.open = desktop.matches;
    opener.hidden = desktop.matches || Boolean(pairedListing);
    presentOptions();
  }

  function resetPriceDraft() {
    priceError.textContent = '';
    Object.values(priceInputs).forEach((input) => input.removeAttribute('aria-invalid'));
  }

  function updateOptions(snapshot) {
    if (catalogue === snapshot.products) return;
    closeOptions();
    catalogue = snapshot.products;
    ['category', 'brand'].forEach((key) => {
      const values = new Map();
      const counts = new Map();
      catalogue.forEach((product) => {
        const value = product[key]?.trim();
        if (!value) return;
        const normalized = value.toLowerCase();
        if (!values.has(normalized)) values.set(normalized, value);
        counts.set(normalized, (counts.get(normalized) || 0) + 1);
      });
      groups[key].counts = counts;
      groups[key].inputs = [...values.values()].sort((first, second) => first.localeCompare(second))
        .map((value) => createOption(key, value));
      const labels = groups[key].inputs.map((input) => input.parentElement);
      groups[key].options.replaceChildren(...labels);
      if (!values.size) groups[key].options.append(node('p', '', 'No options available.'));
    });
    const counts = new Map(Object.keys(availabilityLabels).map((value) => [value, 0]));
    catalogue.forEach((product) => {
      const value = selectAvailability(product);
      counts.set(value, counts.get(value) + 1);
    });
    groups.availability.inputs = Object.keys(availabilityLabels)
      .map((value) => createOption('availability', value, counts.get(value)));
    groups.availability.options.replaceChildren(
      ...groups.availability.inputs.map((input) => input.parentElement),
    );
    presentOptions();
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
    Object.entries(choiceGroups).forEach(([key, group]) => {
      const { field } = group;
      if (!visible.has(key)) return;
      snapshot[field].forEach((value) => {
        const text = key === 'availability' ? availabilityLabels[value] : value;
        items.push([`${key}:${value}`, `${group.chip}: ${text}`,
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
      button.tabIndex = desktop.matches ? 0 : -1;
    });
    const keys = items.map(([key]) => key);
    if (keys.length !== chipKeys.length || keys.some((key, index) => key !== chipKeys[index])) {
      active.replaceChildren(...keys.map((key) => chips.get(key)));
      if (focusedIndex >= 0) {
        const next = keys.includes(focused.dataset.filterKey) ? focused
          : active.children[Math.min(focusedIndex, keys.length - 1)] || clear;
        next.focus({ preventScroll: true });
      }
      chipKeys = keys;
    }
    [...chips.keys()].forEach((key) => { if (!keys.includes(key)) chips.delete(key); });
    active.hidden = !items.length;
    const message = `${items.length} active filters.`;
    if (activeStatus.textContent !== message) activeStatus.textContent = message;
    reportPresentation(items.length);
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
    [opener, footerClear, apply].forEach((button) => { button.disabled = !ready; });
    if (!ready) {
      closePanel();
      closeOptions();
    }
    if (!writingSearch && searchTimer === null) search.value = snapshot.searchQuery;
    updateOptions(snapshot);
    renderActive(snapshot);
    Object.entries(choiceGroups).forEach(([key, group]) => {
      const { field } = group;
      const inputs = [...groups[key].inputs, ...(optionsGroup === groups[key] ? dialogInputs : [])];
      inputs.forEach((input) => {
        input.checked = snapshot[field].some(
          (value) => value.toLowerCase() === input.value.toLowerCase(),
        );
      });
    });
    if (!writingPrice && !priceError.textContent) {
      Object.entries(priceInputs).forEach(([key, input]) => { input.value = snapshot[key] ?? ''; });
    }
    priceLegend.textContent = `${config['price label'] || 'Price range'} (USD)`;
    navigationButtons.forEach((button) => {
      const key = button.dataset.group;
      const count = key === 'price' ? Number(snapshot.minPrice !== null)
        + Number(snapshot.maxPrice !== null)
        : snapshot[choiceGroups[key].field].length;
      button.lastElementChild.textContent = count ? String(count) : '';
    });
    if (warning) status.textContent = warning;
    else if (snapshot.status === 'error') status.textContent = 'Filters are unavailable until products can be loaded. Use the listing to retry.';
    else if (!ready) status.textContent = 'Loading filters...';
    else status.textContent = '';
    positionOptions();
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
    }, productDiscoveryConfig.searchDebounceMs);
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
  function clearAll() {
    cancelSearch();
    resetPriceDraft();
    clearFilters();
    render(getState());
  }
  [clear, footerClear].forEach((button) => button.addEventListener('click', clearAll));
  let unsubscribe;
  let disposeContext;
  function connect() {
    if (unsubscribe) return;
    mobileDialog = createDiscoveryDialog(dialog, {
      onClose: () => panel.insertBefore(controls, applied.parentElement === panel ? applied : null),
      fallbackFocus: () => search,
    });
    disposeContext = registerDiscovery(block, {
      role: 'filter',
      group: config['discovery group'],
      sidebar: config.layout?.toLowerCase() === 'sidebar',
      onContext: (context) => {
        if (pairedListing && pairedListing !== context.listing) {
          closePanel();
          closeOptions();
        }
        pairedListing = context.listing;
        warning = context.warning;
        if (pricing !== context.pricing) {
          unsubscribePricing?.();
          pricing = context.pricing;
          unsubscribePricing = pricing.subscribe(() => render(getState()));
        }
        responsivePanel();
        render(getState());
      },
      onDisconnect: () => {
        mobileDialog.dispose();
        closeOptions(false);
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
