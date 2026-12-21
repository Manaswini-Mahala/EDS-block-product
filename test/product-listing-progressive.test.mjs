/* eslint-env node, es2021 */
/* eslint-disable no-await-in-loop, no-restricted-syntax */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';
import { normalizeLocalCatalogue, normalizeDummyJSONCatalogue } from '../scripts/services/product-normalizer.js';
import { selectAvailability, selectProducts } from '../scripts/selectors/product-selectors.js';
import { selectAddCapacity } from '../scripts/selectors/cart-selectors.js';
import { buildCartUrl, buildProductUrl } from '../scripts/utils/product-navigation.js';
import productDiscoveryConfig, { discoveryDesktopMedia } from '../scripts/config/product-discovery.js';
import * as productConstants from '../scripts/constants/product-constants.js';
import createProductCard from '../components/product-card/product-card.js';
import createResultCount from '../components/result-count/result-count.js';
import createFilterSummary from '../components/filter-summary/filter-summary.js';
import { APPLICATION_EVENTS } from '../scripts/events/application-events.js';
import createConsumerCommands from '../scripts/controllers/internal/commerce-consumer-commands.js';
import createCommerceInteraction, { commerceInteractionScope } from '../scripts/utils/commerce-interaction.js';
import { selectCommerceReadiness } from '../scripts/selectors/commerce-selectors.js';
import { initialCommerceLifecycle, commerceNotice } from '../scripts/config/commerce.js';
import createAuthState from '../scripts/state/auth-state.js';

const require = createRequire(new URL('../../EDS-payment-backend/package.json', import.meta.url));
// eslint-disable-next-line import/no-unresolved
const { parseHTML } = require('linkedom');

const listingUrl = new URL('../blocks/product-listing/product-listing.js', import.meta.url);
const listingSource = await readFile(listingUrl, 'utf8');
const filterUrl = new URL('../blocks/advanced-search-filter/advanced-search-filter.js', import.meta.url);
const filterSource = await readFile(filterUrl, 'utf8');
const comparisonUrl = new URL('../blocks/product-comparison/product-comparison.js', import.meta.url);
const comparisonSource = await readFile(comparisonUrl, 'utf8');
const dialogUrl = new URL('../scripts/utils/product-discovery-dialog.js', import.meta.url);
const dialogSource = await readFile(dialogUrl, 'utf8');
const toastUrl = new URL('../scripts/utils/toast-notification.js', import.meta.url);
const toastSource = await readFile(toastUrl, 'utf8');
const subscriptionsSource = await readFile(new URL('../scripts/controllers/discovery-subscriptions.js', import.meta.url), 'utf8');

async function settleCommerce() {
  for (let index = 0; index < 12; index += 1) await Promise.resolve();
}

function commerceClock() {
  let time = 0;
  let sequence = 0;
  const timers = new Map();
  return {
    Date: { now: () => time },
    setTimeout(callback, delay) {
      sequence += 1;
      const id = sequence;
      timers.set(id, { callback, at: time + delay });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    tick(duration) {
      const end = time + duration;
      for (;;) {
        const next = [...timers].filter(([, timer]) => timer.at <= end)
          .sort((first, second) => first[1].at - second[1].at)[0];
        if (!next) break;
        time = next[1].at;
        timers.delete(next[0]);
        next[1].callback();
      }
      time = end;
    },
  };
}

async function fixture({
  source = 'local', size = 21, mobile = true, observer = true,
  status = 'ready', width, cartError, clock,
} = {}) {
  const records = Array.from({ length: size }, (unused, index) => ({
    id: source === 'local' ? `P${index}` : index + 1,
    name: `Product ${index}`,
    title: `Product ${index}`,
    price: index + 1,
    rating: 4.25,
    stock: 10,
    availability: true,
    category: index % 2 ? 'Laptop' : 'Monitor',
    brand: index % 2 ? 'Brand A' : 'Brand B',
    image: 'https://images.example.test/product.png',
    thumbnail: 'https://images.example.test/product.png',
  }));
  const products = source === 'local' ? normalizeLocalCatalogue(records)
    : normalizeDummyJSONCatalogue({
      products: records, total: size, skip: 0, limit: size,
    });
  let snapshot = {
    products,
    status,
    sort: 'price-asc',
    searchQuery: '',
    selectedCategories: [],
    selectedBrands: [],
    selectedAvailability: [],
    minPrice: null,
    maxPrice: null,
    comparisonIds: [],
    comparisonLimit: 3,
    cart: [],
    wishlistIds: [],
    commerce: { ...initialCommerceLifecycle(), status: 'ready', source },
    commercePersistence: { writeStatus: 'success' },
  };
  const { document, CustomEvent, Event } = parseHTML('<html lang="en"><body></body></html>');
  const view = document.defaultView;
  function BrowserMutationObserver(callback) {
    return new view.MutationObserver((mutations, owner) => {
      // Linkedom reports attribute nodes as child-list changes; browsers do not.
      const changes = mutations.filter((record) => (record.type === 'attributes'
        ? record.attributeName === 'hidden'
        : [...record.addedNodes, ...record.removedNodes].some((node) => node.nodeType !== 2)));
      if (changes.length) callback(changes, owner);
    });
  }
  Object.defineProperty(document, 'defaultView', {
    value: new Proxy(view, {
      get: (target, name) => (name === 'MutationObserver'
        ? BrowserMutationObserver : Reflect.get(target, name)),
    }),
  });
  Object.defineProperty(document, 'baseURI', { value: 'http://localhost:3000/' });
  document.documentElement.style.overflow = '';
  let active = document.body;
  Object.defineProperty(document, 'activeElement', { get: () => active });
  const createElement = document.createElement.bind(document);
  document.createElement = (tag) => {
    const node = createElement(tag);
    node.focus = () => { active = node; };
    node.getClientRects = () => [{}];
    node.getBoundingClientRect = () => ({ height: 64 });
    Object.defineProperty(node, 'tabIndex', {
      get: () => {
        const attribute = node.getAttribute('tabindex');
        if (attribute !== null) return Number(attribute);
        return ['button', 'input', 'select', 'a'].includes(tag) ? 0 : -1;
      },
      set: (value) => { node.setAttribute('tabindex', String(value)); },
    });
    if (tag === 'dialog') {
      node.open = false;
      node.showModal = () => { node.open = true; };
      node.close = () => { node.open = false; };
    }
    if (tag === 'select') {
      let value = '';
      Object.defineProperty(node, 'value', {
        get: () => value,
        set: (next) => { value = next; },
      });
    }
    return node;
  };
  const querySelector = document.querySelector.bind(document);
  document.querySelector = (selector) => (selector === 'dialog:modal'
    ? [...document.querySelectorAll('dialog')].find((dialog) => dialog.open) ?? null
    : querySelector(selector));
  const listeners = new Set();
  const priceListeners = new Set();
  const mediaQueries = new Map();
  let viewportWidth = width ?? (mobile ? 375 : 1280);
  const observers = [];
  const resizeObservers = [];
  const disposers = new Map();
  const registrations = new Map();
  let initializeCalls = 0;
  let currency = 'USD';
  function matchMedia(query) {
    if (!mediaQueries.has(query)) {
      const match = query.match(/^\(min-width: (\d+)px\)$/);
      assert(match, `Unsupported media query: ${query}`);
      const listenersForQuery = new Set();
      mediaQueries.set(query, {
        get matches() { return viewportWidth >= Number(match[1]); },
        listeners: listenersForQuery,
        addEventListener: (name, callback) => listenersForQuery.add(callback),
        removeEventListener: (name, callback) => listenersForQuery.delete(callback),
      });
    }
    return mediaQueries.get(query);
  }
  function setWidth(nextWidth) {
    const previous = new Map([...mediaQueries].map(([query, media]) => [query, media.matches]));
    viewportWidth = nextWidth;
    mediaQueries.forEach((media, query) => {
      if (media.matches !== previous.get(query)) {
        [...media.listeners].forEach((listener) => listener());
      }
    });
  }
  class Observer {
    constructor(callback, options) {
      this.callback = callback;
      this.options = options;
      this.disconnected = false;
      observers.push(this);
    }

    observe(target) { this.target = target; }

    unobserve() { this.observing = false; }

    disconnect() { this.disconnected = true; }

    intersect() { this.callback([{ target: this.target, isIntersecting: true }]); }
  }
  function ResizeObserver(callback) {
    const entry = {
      callback,
      disconnected: false,
      observe(target) { this.target = target; },
      disconnect() { this.disconnected = true; },
    };
    resizeObservers.push(entry);
    return entry;
  }
  const eventListeners = new Map();
  const applicationEvents = {
    publish(name, payload) { [...(eventListeners.get(name) ?? [])].forEach((fn) => fn(payload)); },
    subscribe(name, listener) {
      if (!eventListeners.has(name)) eventListeners.set(name, new Set());
      eventListeners.get(name).add(listener);
      return () => eventListeners.get(name).delete(listener);
    },
  };
  function publish(changes) {
    const changedKeys = productConstants.DISCOVERY_FILTER_KEYS.filter((key) => (
      key in changes && changes[key] !== snapshot[key]
    ));
    snapshot = { ...snapshot, ...changes };
    [...listeners].forEach((listener) => listener(snapshot));
    if (changedKeys.length) {
      applicationEvents.publish(APPLICATION_EVENTS.FILTERS_CHANGED, {
        source, changedKeys,
      });
    }
  }
  const state = {
    getState: () => snapshot,
    getProductSourceSelection: () => ({ source, explicit: true }),
    initialize: async () => { initializeCalls += 1; },
    subscribe: (listener) => {
      listeners.add(listener);
      listener(snapshot);
      return () => listeners.delete(listener);
    },
    setSort: (sort) => publish({ sort }),
    setComparisonSelected: (id, checked) => {
      const ids = snapshot.comparisonIds.filter((value) => value !== id);
      if (checked && ids.length >= snapshot.comparisonLimit) throw new RangeError('Select up to 3.');
      publish({ comparisonIds: checked ? [...ids, id] : ids });
    },
    clearComparison: () => publish({ comparisonIds: [] }),
    addToCart: (id, quantity) => {
      if (cartError) throw cartError;
      const product = snapshot.products.find((entry) => entry.id === id);
      if (selectAddCapacity(snapshot, product) < quantity) {
        throw new RangeError('Cart quantity exceeds product stock.');
      }
      const existing = snapshot.cart.find((entry) => entry.productId === id);
      const cart = snapshot.cart.filter((entry) => entry.productId !== id);
      cart.push({ productId: id, quantity: (existing?.quantity ?? 0) + quantity });
      publish({ cart });
      return snapshot;
    },
    applyFilters: publish,
    clearFilters: () => publish({
      searchQuery: '',
      selectedCategories: [],
      selectedBrands: [],
      selectedAvailability: [],
      minPrice: null,
      maxPrice: null,
    }),
  };
  let priceSnapshot = { status: 'ready' };
  const pricing = {
    formatPrice: (id) => `${currency} ${products.find((product) => product.id === id).price}`,
    getSnapshot: () => priceSnapshot,
    subscribe: (listener) => {
      priceListeners.add(listener);
      listener();
      return () => priceListeners.delete(listener);
    },
  };
  function notifyContexts() {
    const filter = [...registrations].find(([, options]) => options.role === 'filter')?.[0] ?? null;
    const listing = [...registrations].find(([, options]) => options.role === 'listing')?.[0] ?? null;
    const comparison = [...registrations].find(([, options]) => options.role === 'comparison')?.[0] ?? null;
    registrations.forEach((options) => {
      options.onContext({
        scopeId: 'fixture-discovery',
        filter,
        listing,
        comparison,
        comparisonListing: listing,
        pricing,
        warning: '',
        listingWarning: '',
      });
    });
  }
  const discovery = {
    createPriceFormatter: () => ({}),
    registerDiscovery: (block, options) => {
      registrations.set(block, options);
      notifyContexts();
      const dispose = () => {
        if (!disposers.delete(block)) return;
        registrations.delete(block);
        options.onDisconnect();
        notifyContexts();
      };
      disposers.set(block, dispose);
      return dispose;
    },
  };
  const consumer = createConsumerCommands({
    state,
    guest: state,
    account: () => { throw new Error('Guest fixture cannot access account operations.'); },
    identity: createAuthState(),
    now: Date.now,
    operationId: () => { throw new Error('Guest fixture cannot create operation IDs.'); },
  });
  const dependencies = {
    '../../scripts/controllers/commerce-controller.js': { getCommerceController: () => consumer },
    '../../scripts/utils/commerce-interaction.js': { default: createCommerceInteraction, commerceInteractionScope },
    '../../scripts/selectors/commerce-selectors.js': { selectCommerceReadiness },
    '../../scripts/config/commerce.js': { commerceNotice },
    '../../components/product-card/product-card.js': { default: createProductCard },
    '../../components/result-count/result-count.js': { default: createResultCount },
    '../../components/filter-summary/filter-summary.js': { default: createFilterSummary },
    '../../scripts/events/application-events.js': { applicationEvents, APPLICATION_EVENTS },
    '../../scripts/constants/product-constants.js': productConstants,
    '../../scripts/state/app-state.js': state,
    '../../scripts/selectors/cart-selectors.js': { selectAddCapacity },
    '../../scripts/selectors/product-selectors.js': { selectAvailability, selectProducts },
    '../../scripts/controllers/product-discovery-context.js': discovery,
    '../../scripts/utils/product-navigation.js': { buildCartUrl, buildProductUrl },
    '../../scripts/config/product-discovery.js': { default: productDiscoveryConfig, discoveryDesktopMedia },
  };
  const context = createContext({
    console,
    document,
    CustomEvent,
    URL,
    setTimeout: clock?.setTimeout ?? setTimeout,
    clearTimeout: clock?.clearTimeout ?? clearTimeout,
    Date: clock?.Date ?? Date,
    window: { matchMedia, ResizeObserver, ...(observer ? { IntersectionObserver: Observer } : {}) },
  });
  const module = new SourceTextModule(listingSource, {
    context,
    identifier: listingUrl.href,
    initializeImportMeta: (meta) => { meta.url = listingUrl.href; },
  });
  const subscriptionsModule = new SourceTextModule(subscriptionsSource, { context });
  const dialogModule = new SourceTextModule(dialogSource, {
    context, identifier: dialogUrl.href,
  });
  await dialogModule.link(() => { throw new Error('Unexpected dialog dependency'); });
  const toastModule = new SourceTextModule(toastSource, {
    context,
    identifier: toastUrl.href,
    initializeImportMeta: (meta) => { meta.url = toastUrl.href; },
  });
  await toastModule.link((specifier) => {
    assert.equal(specifier, '../aem.js');
    return new SyntheticModule(['loadCSS'], function evaluate() {
      this.setExport('loadCSS', async () => {});
    }, { context });
  });
  function linkDependency(specifier) {
    if (specifier === '../../scripts/controllers/discovery-subscriptions.js') return subscriptionsModule;
    if (specifier === '../../scripts/utils/product-discovery-dialog.js') return dialogModule;
    if (specifier === '../../scripts/utils/toast-notification.js') return toastModule;
    const exports = dependencies[specifier];
    assert(exports, `Unexpected dependency: ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function evaluate() {
      Object.entries(exports).forEach(([name, value]) => this.setExport(name, value));
    }, { context });
  }
  await subscriptionsModule.link((specifier) => linkDependency(`../../scripts/${specifier.substring(3)}`));
  await module.link(linkDependency);
  await module.evaluate();
  function mount() {
    const block = document.createElement('div');
    block.className = 'product-listing';
    document.body.append(block);
    module.namespace.default(block);
    return block;
  }
  const block = mount();
  async function mountFilter() {
    const filterModule = new SourceTextModule(filterSource, {
      context, identifier: filterUrl.href,
    });
    await filterModule.link(linkDependency);
    await filterModule.evaluate();
    const filter = document.createElement('div');
    filter.className = 'advanced-search-filter';
    const row = document.createElement('div');
    row.append(document.createElement('div'), document.createElement('div'));
    row.children[0].textContent = 'Layout';
    row.children[1].textContent = 'Sidebar';
    filter.append(row);
    document.body.prepend(filter);
    filterModule.namespace.default(filter);
    return filter;
  }
  let comparisonModule;
  async function mountComparison() {
    if (!comparisonModule) {
      comparisonModule = new SourceTextModule(comparisonSource, {
        context,
        identifier: comparisonUrl.href,
        initializeImportMeta: (meta) => { meta.url = comparisonUrl.href; },
      });
      await comparisonModule.link(linkDependency);
      await comparisonModule.evaluate();
    }
    const comparison = document.createElement('div');
    comparison.className = 'product-comparison';
    document.body.append(comparison);
    comparisonModule.namespace.default(comparison);
    return comparison;
  }
  return {
    block,
    document,
    Event,
    observers,
    mount,
    mountFilter,
    mountComparison,
    publish,
    snapshot: () => snapshot,
    initializeCalls: () => initializeCalls,
    subscriptionCount: () => listeners.size,
    priceSubscriptionCount: () => priceListeners.size,
    mediaListenerCount: () => [...mediaQueries.values()]
      .reduce((total, media) => total + media.listeners.size, 0),
    activeResizeCount: () => resizeObservers.filter((entry) => !entry.disconnected).length,
    resizeActions: () => resizeObservers.filter((entry) => !entry.disconnected)
      .forEach((entry) => entry.callback()),
    redecorate: () => module.namespace.default(block),
    dispose: (target = block) => disposers.get(target)(),
    resize: (isMobile) => setWidth(isMobile ? 375 : 1280),
    setWidth,
    changeCurrency: () => {
      currency = 'EUR';
      priceSnapshot = { status: 'ready' };
      [...priceListeners].forEach((listener) => listener());
    },
  };
}

const cards = (block) => [...block.querySelectorAll('.product-listing-item')];
const ids = (block) => cards(block).map((card) => card.dataset.productId);
const activeObserver = (setup, block = setup.block) => setup.observers.find((observer) => (
  !observer.disconnected && block.contains(observer.target)
));

['local', 'dummyjson'].forEach((source) => {
  test(`${source}: discovery stays progressive through 1064px and paginates at 1065px`, async () => {
    for (const width of [449, 450, 900, 1064, 1065]) {
      const setup = await fixture({ source, width });
      const progressive = width <= 1064;
      assert.equal(cards(setup.block).length, progressive ? 8 : 6);
      if (!progressive) {
        const sort = setup.block.querySelector('select');
        assert.equal(sort.value, 'price-asc');
        assert.deepEqual([...sort.querySelectorAll('option')].map((option) => [
          option.value, option.textContent,
        ]), [
          ['price-asc', 'Price: low to high'],
          ['price-desc', 'Price: high to low'],
          ['name-asc', 'Name: A to Z'],
          ['name-desc', 'Name: Z to A'],
          ['rating-desc', 'Highest rated'],
        ]);
      }
      assert.equal(setup.block.querySelector('.product-listing-pagination').hidden, progressive);
      assert.equal(Boolean(activeObserver(setup)), progressive);
      setup.dispose();
    }
    const setup = await fixture({ source, width: 450 });
    activeObserver(setup).intersect();
    const original = cards(setup.block);
    const observer = activeObserver(setup);
    setup.setWidth(1064);
    assert.equal(cards(setup.block).length, original.length);
    assert(cards(setup.block).every((card, index) => card === original[index]));
    assert.equal(activeObserver(setup), observer);
    setup.setWidth(1065);
    assert.equal(cards(setup.block).length, 6);
    assert.equal(observer.disconnected, true);
    setup.dispose();
  });
});

['local', 'dummyjson'].forEach((source) => {
  test(`${source}: comparison expands, collapses and reopens at the three-product limit`, async () => {
    const setup = await fixture({ source, width: 1064 });
    const comparison = await setup.mountComparison();
    const bar = comparison.querySelector('.product-comparison-bar');
    const dialog = comparison.querySelector('dialog');
    const expand = comparison.querySelector('.product-comparison-expand');
    const reopen = setup.block.querySelector('.product-listing-comparison-action');
    const select = (index) => {
      const input = cards(setup.block)[index].querySelector('input');
      input.checked = true;
      input.dispatchEvent(new setup.Event('change'));
    };
    assert.equal(bar.hidden, true);
    assert.equal(bar.querySelectorAll('button').length, 1);
    assert.equal(comparison.querySelector('.product-comparison-dismiss'), null);
    assert.equal(reopen.hidden, true);
    assert.equal(comparison.querySelector('.product-comparison-panel').hidden, true);
    for (const index of [0, 1, 2]) {
      select(index);
      assert.equal(bar.hidden, false);
      assert.match(expand.textContent, new RegExp(`Compare \\(${index + 1}/3\\)`));
      assert.equal(comparison.querySelectorAll('[data-remove-id]').length, index + 1);
    }
    assert.equal(cards(setup.block)[3].querySelector('input').disabled, true);
    expand.focus();
    expand.click();
    assert.equal(dialog.open, true);
    assert.equal(bar.hidden, true);
    assert.equal(dialog.querySelectorAll('table').length, 1);
    assert.equal(setup.document.documentElement.style.overflow, 'hidden');
    assert.equal(setup.document.activeElement, dialog.querySelector('.product-comparison-close'));
    const cancel = new setup.Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancel);
    assert.equal(cancel.defaultPrevented, true);
    assert.equal(dialog.open, false);
    assert.equal(setup.document.activeElement, expand);
    assert.equal(setup.document.documentElement.style.overflow, '');
    assert.equal(bar.hidden, false);
    setup.publish({ comparisonIds: [...setup.snapshot().comparisonIds], sort: 'price-desc' });
    setup.changeCurrency();
    assert.equal(bar.hidden, false);
    assert.equal(reopen.hidden, false);
    reopen.focus();
    reopen.click();
    assert.equal(dialog.open, true);
    assert.equal(setup.snapshot().comparisonIds.length, 3);
    const selectedIds = [...setup.snapshot().comparisonIds];
    dialog.querySelector('.product-comparison-close').click();
    assert.equal(dialog.open, false);
    assert.equal(bar.hidden, false);
    assert.equal(setup.document.activeElement, reopen);
    assert.deepEqual(setup.snapshot().comparisonIds, selectedIds);
    setup.publish({ comparisonIds: setup.snapshot().comparisonIds.slice(1) });
    assert.equal(bar.hidden, false);
    assert.match(expand.textContent, /Compare \(2\/3\)/);
    setup.dispose(comparison);
    setup.dispose();
  });

  test(`${source}: comparison uses the full catalogue across batches, filters, sorting and currency`, async () => {
    const setup = await fixture({ source });
    const comparison = await setup.mountComparison();
    activeObserver(setup).intersect();
    for (const index of [0, 12]) {
      const input = cards(setup.block)[index].querySelector('input');
      input.checked = true;
      input.dispatchEvent(new setup.Event('change'));
    }
    const selected = [...setup.snapshot().comparisonIds];
    const removeIds = () => [...comparison.querySelectorAll('[data-remove-id]')]
      .map((button) => button.dataset.removeId);
    assert.deepEqual(removeIds(), selected);
    const table = comparison.querySelector('table');
    setup.publish({ searchQuery: 'nothing matches', sort: 'price-desc' });
    assert.equal(cards(setup.block).length, 0);
    assert.deepEqual(removeIds(), selected);
    assert.equal(comparison.querySelector('table'), table);
    setup.changeCurrency();
    assert.deepEqual(removeIds(), selected);
    assert.match(comparison.querySelector('.product-comparison-price').textContent, /^EUR/);
    comparison.querySelector('.product-comparison-expand').click();
    const buttons = [...comparison.querySelectorAll('[data-remove-id]')];
    buttons[0].focus();
    buttons[0].click();
    assert.equal(comparison.querySelector('dialog').open, true);
    assert.deepEqual(removeIds(), selected.slice(1));
    assert.equal(setup.document.activeElement.dataset.removeId, selected[1]);
    comparison.querySelector('[data-remove-id]').click();
    assert.equal(comparison.querySelector('dialog').open, false);
    assert.equal(comparison.querySelector('.product-comparison-bar').hidden, true);
    assert.equal(setup.document.documentElement.style.overflow, '');
    assert.equal(setup.document.activeElement, setup.block.querySelector('.product-listing-products'));
    setup.publish({ comparisonIds: selected });
    comparison.querySelector('.product-comparison-expand').click();
    comparison.querySelector('.product-comparison-clear').focus();
    comparison.querySelector('.product-comparison-clear').click();
    assert.equal(setup.snapshot().comparisonIds.length, 0);
    assert.equal(comparison.querySelector('dialog').open, false);
    assert.equal(comparison.querySelector('.product-comparison-bar').hidden, true);
    assert.equal(setup.document.activeElement, setup.block.querySelector('.product-listing-products'));
    setup.dispose(comparison);
    setup.dispose();
  });
});

test('comparison and Filter coordinate dialogs, trap focus and restore scroll on transitions and disposal', async () => {
  const setup = await fixture({ width: 1064 });
  const filter = await setup.mountFilter();
  const comparison = await setup.mountComparison();
  setup.document.documentElement.style.overflow = 'auto';
  setup.publish({ comparisonIds: [setup.snapshot().products[0].id] });
  const comparisonDialog = comparison.querySelector('dialog');
  const filterDialog = filter.querySelector('.advanced-search-filter-dialog');
  const filterTrigger = setup.block.querySelector('.product-listing-filter-action');
  const reopen = setup.block.querySelector('.product-listing-comparison-action');
  assert.equal(comparison.style.getPropertyValue('--comparison-bottom'), '64px');
  setup.block.querySelector('.product-listing-mobile-actions').getBoundingClientRect = () => ({ height: 80 });
  setup.resizeActions();
  assert.equal(comparison.style.getPropertyValue('--comparison-bottom'), '80px');
  assert.equal(setup.block.style.getPropertyValue('--listing-comparison-space'), '56px');
  filterTrigger.click();
  assert.equal(filterDialog.open, true);
  reopen.click();
  assert.equal(filterDialog.open, false);
  assert.equal(comparisonDialog.open, true);
  assert.equal(setup.document.documentElement.style.overflow, 'hidden');
  const last = comparison.querySelector('.product-comparison-clear');
  const first = comparison.querySelector('.product-comparison-close');
  const tab = new setup.Event('keydown', { cancelable: true });
  tab.key = 'Tab';
  last.focus();
  comparisonDialog.dispatchEvent(tab);
  assert.equal(tab.defaultPrevented, true);
  assert.equal(setup.document.activeElement, first);
  const shiftTab = new setup.Event('keydown', { cancelable: true });
  shiftTab.key = 'Tab';
  shiftTab.shiftKey = true;
  comparisonDialog.dispatchEvent(shiftTab);
  assert.equal(setup.document.activeElement, last);
  filterTrigger.click();
  assert.equal(comparisonDialog.open, false);
  assert.equal(filterDialog.open, true);
  filter.querySelector('.advanced-search-filter-close').click();
  assert.equal(filterDialog.open, false);
  assert.equal(setup.document.documentElement.style.overflow, 'auto');
  reopen.click();
  setup.setWidth(1065);
  assert.equal(comparisonDialog.open, false);
  assert.equal(comparison.querySelector('.product-comparison-panel').hidden, false);
  assert.equal(comparison.querySelector('.product-comparison-bar').hidden, true);
  assert.equal(reopen.hidden, true);
  assert.equal(setup.document.documentElement.style.overflow, 'auto');
  assert.equal(setup.document.activeElement, comparison.querySelector('.product-comparison-content'));
  setup.setWidth(1064);
  reopen.click();
  setup.dispose(comparison);
  assert.equal(comparisonDialog.open, false);
  assert.equal(setup.document.documentElement.style.overflow, 'auto');
  assert.equal(setup.block.style.getPropertyValue('--listing-comparison-space') ?? '', '');
  assert.equal(setup.activeResizeCount(), 0);
  filterTrigger.click();
  assert.equal(filterDialog.open, true);
  setup.dispose(filter);
  assert.equal(filterDialog.open, false);
  assert.equal(setup.document.documentElement.style.overflow, 'auto');
  setup.dispose();
  assert.equal(setup.subscriptionCount(), 0);
  assert.equal(setup.priceSubscriptionCount(), 0);
  assert.equal(setup.mediaListenerCount(), 0);
});

test('desktop comparison retains ordered accessible table sections and missing-value handling', async () => {
  const setup = await fixture({ width: 1065 });
  const comparison = await setup.mountComparison();
  const products = setup.snapshot().products.map((product, index) => ({
    ...product,
    specifications: index === 0 ? { RAM: '16GB', Display: '4K' } : { RAM: '8GB' },
  }));
  setup.publish({ products, comparisonIds: [products[1].id, products[0].id] });
  const table = comparison.querySelector('table');
  assert.deepEqual(
    [...table.querySelectorAll('thead th')].map((cell) => cell.dataset.productId),
    [products[1].id, products[0].id],
  );
  assert.equal(table.querySelector('tbody[data-section="Performance"] th').scope, 'rowgroup');
  assert.deepEqual([...table.querySelectorAll('[data-attribute="spec:Display"] td')]
    .map((cell) => cell.textContent), ['Not available', '4K']);
  assert.ok(table.querySelector('td').getAttribute('headers'));
  assert.equal(comparison.querySelector('.product-comparison-panel').hidden, false);
  assert.equal(comparison.querySelector('.product-comparison-bar').hidden, true);
  assert.equal(comparison.querySelector('.product-comparison-clear').hidden, true);
  setup.dispose(comparison);
  setup.dispose();
});

test('multiple comparison instances use one mobile host and release ownership on disconnection', async () => {
  const setup = await fixture({ width: 1064 });
  const first = await setup.mountComparison();
  const second = await setup.mountComparison();
  setup.publish({ comparisonIds: [setup.snapshot().products[0].id] });
  assert.equal(first.querySelector('.product-comparison-bar').hidden, false);
  assert.equal(second.querySelector('.product-comparison-bar').hidden, true);
  first.querySelector('.product-comparison-expand').click();
  setup.dispose(first);
  assert.equal(first.querySelector('dialog').open, false);
  assert.equal(second.querySelector('.product-comparison-bar').hidden, false);
  assert.equal(setup.block.style.getPropertyValue('--listing-comparison-space'), '56px');
  setup.block.querySelector('.product-listing-comparison-action').click();
  assert.equal(second.querySelector('dialog').open, true);
  setup.setWidth(1065);
  assert.equal(second.querySelector('.product-comparison-panel').hidden, false);
  assert.equal(second.querySelector('dialog').open, false);
  setup.dispose(second);
  setup.dispose();
  assert.equal(setup.activeResizeCount(), 0);
  assert.equal(setup.mediaListenerCount(), 0);
});

['local', 'dummyjson'].forEach((source) => {
  test(`${source}: Sort/Filter bar and filter dialog share the 1065px transition`, async () => {
    const setup = await fixture({ source, width: 1064 });
    const filter = await setup.mountFilter();
    const bar = setup.block.querySelector('.product-listing-mobile-actions');
    const trigger = setup.block.querySelector('.product-listing-filter-action');
    const panel = filter.querySelector('.advanced-search-filter-panel');
    const controls = filter.querySelector('.advanced-search-filter-controls');
    const dialog = filter.querySelector('.advanced-search-filter-dialog');
    assert.equal(bar.hidden, false);
    assert.equal(panel.open, false);
    assert.equal(trigger.disabled, false);
    trigger.click();
    assert.equal(dialog.open, true);
    assert.equal(dialog.contains(controls), true);
    setup.publish({ selectedCategories: ['Laptop'], comparisonIds: [setup.snapshot().products[0].id] });
    setup.setWidth(1065);
    assert.equal(bar.hidden, true);
    assert.equal(dialog.open, false);
    assert.equal(panel.open, true);
    assert.equal(panel.contains(controls), true);
    assert.equal(setup.document.documentElement.style.overflow, '');
    assert.equal(cards(setup.block).length, 6);
    setup.setWidth(1064);
    assert.equal(bar.hidden, false);
    assert.equal(panel.open, false);
    assert.equal(cards(setup.block).length, 8);
    trigger.click();
    assert.equal(dialog.open, true);
    assert.equal(setup.snapshot().comparisonIds.length, 1);
    assert.deepEqual(setup.snapshot().selectedCategories, ['Laptop']);
    setup.dispose(filter);
    setup.dispose();
    assert.equal(setup.mediaListenerCount(), 0);
  });

  test(`${source}: mobile appends 8, 8 and a final partial batch without replacing cards`, async () => {
    const setup = await fixture({ source });
    const { block } = setup;
    assert.equal(cards(block).length, 8);
    assert.equal(block.querySelector('.product-listing-pagination').hidden, true);
    const first = cards(block)[0];
    const checkbox = first.querySelector('input');
    checkbox.focus();
    checkbox.checked = true;
    checkbox.dispatchEvent(new setup.Event('change'));
    const observer = activeObserver(setup);
    assert.equal(observer.options.rootMargin, '0px 0px 400px 0px');
    observer.intersect();
    assert.equal(cards(block).length, 16);
    assert.equal(cards(block)[0], first);
    assert.equal(setup.document.activeElement, checkbox);
    const nextCheckbox = cards(block)[12].querySelector('input');
    nextCheckbox.checked = true;
    nextCheckbox.dispatchEvent(new setup.Event('change'));
    observer.intersect();
    assert.equal(cards(block).length, 21);
    assert.equal(new Set(ids(block)).size, 21);
    assert.equal(checkbox.checked, true);
    assert.equal(nextCheckbox.checked, true);
    assert.equal(setup.snapshot().comparisonIds.length, 2);
    assert.equal(setup.snapshot().products.length, 21);
    assert.equal(observer.disconnected, true);
    assert.equal(block.querySelector('.product-listing-end').hidden, false);
    assert.match(block.querySelector('.product-listing-batch-status').textContent, /5 more products/);
    assert.equal(setup.initializeCalls(), 1);
    assert.deepEqual(
      cards(block).slice(0, 3).map((card) => card.querySelector('img').loading),
      ['eager', 'eager', 'lazy'],
    );
    assert.equal(cards(block)[12].querySelector('img').loading, 'lazy');
    assert.equal(first.querySelector('img').alt, setup.snapshot().products[0].name);
    assert.equal(first.querySelector('img').width, 480);
    assert.equal(first.querySelector('img').height, 360);
    setup.dispose();
  });
});

test('compact ratings expose one complete accessible name beside a decorative star', async () => {
  for (const source of ['local', 'dummyjson']) {
    const setup = await fixture({ source, size: 1 });
    const rating = setup.block.querySelector('.product-listing-rating');
    assert.equal(rating.textContent, '4.25');
    assert.equal(rating.getAttribute('role'), 'img');
    assert.equal(rating.getAttribute('aria-label'), 'Rating: 4.25 out of 5');
    assert.equal(rating.classList.contains('ds-rating'), true);
    assert.equal(rating.children.length, 1);
    assert.equal(rating.firstElementChild.getAttribute('aria-hidden'), 'true');
    assert.equal(rating.firstElementChild.textContent, '');
    assert.equal(rating.firstElementChild.classList.contains('ds-rating-star'), true);
    setup.dispose();
  }
});

test('short and empty catalogues need no observer and preserve empty-result status', async () => {
  for (const size of [0, 4, 8]) {
    const setup = await fixture({ size });
    assert.equal(cards(setup.block).length, size);
    assert.equal(setup.observers.length, 0);
    assert.equal(setup.block.querySelector('.product-listing-progress').hidden, size === 0);
    if (!size) assert.match(setup.block.querySelector('.product-listing-status').textContent, /No products/);
    setup.dispose();
  }
});

test('search, categories, brands, price and sort reset to the correct first batch', async () => {
  const setup = await fixture({ size: 32 });
  const { block } = setup;
  setup.publish({ comparisonIds: [setup.snapshot().products[20].id] });
  for (const changes of [
    { searchQuery: 'Product' }, { selectedCategories: ['Laptop'] },
    { selectedCategories: [] }, { selectedBrands: ['Brand B'] }, { selectedBrands: [] },
    { minPrice: 5 }, { maxPrice: 25 }, { minPrice: null, maxPrice: null },
    { sort: 'price-desc' },
  ]) {
    const previous = activeObserver(setup);
    previous.intersect();
    assert.equal(cards(block).length, 16);
    setup.publish(changes);
    assert.deepEqual(ids(block), selectProducts(setup.snapshot()).slice(0, 8)
      .map((product) => product.id));
    assert.equal(previous.disconnected, true);
    previous.intersect();
    assert.equal(cards(block).length, 8);
    assert.equal(setup.snapshot().comparisonIds.length, 1);
  }
  activeObserver(setup).intersect();
  setup.publish({ searchQuery: '  PRODUCT  ' });
  assert.equal(cards(block).length, 16);
  setup.publish({ searchQuery: 'nothing matches' });
  assert.equal(cards(block).length, 0);
  assert.match(block.querySelector('.product-listing-status').textContent, /No products match/);
  assert.equal(block.querySelector('.product-listing-progress').hidden, true);
  setup.dispose();
});

test('availability resets desktop pages and mobile batches for both sources', async () => {
  for (const source of ['local', 'dummyjson']) {
    const setup = await fixture({ source, size: 64 });
    const products = setup.snapshot().products.map((product, index) => ({
      ...product, stock: index % 2 ? 0 : 10, availability: index % 2 === 0,
    }));
    setup.publish({ products, comparisonIds: [products[1].id] });
    for (const selectedAvailability of [
      ['in-stock'], ['out-of-stock'], ['in-stock', 'out-of-stock'],
    ]) {
      const previous = activeObserver(setup);
      previous.intersect();
      assert.equal(cards(setup.block).length, 16);
      setup.publish({ selectedAvailability });
      assert.deepEqual(ids(setup.block), selectProducts(setup.snapshot()).slice(0, 8)
        .map((product) => product.id));
      assert.equal(previous.disconnected, true);
      assert.deepEqual(setup.snapshot().comparisonIds, [products[1].id]);
    }
    activeObserver(setup).intersect();
    setup.publish({ selectedAvailability: [] });
    assert.equal(cards(setup.block).length, 16, 'Both and neither have the same effective filter');
    setup.dispose();

    const desktop = await fixture({ source, mobile: false, size: 24 });
    desktop.publish({ products: products.slice(0, 24), comparisonIds: [products[1].id] });
    desktop.block.querySelector('[data-action="next"]').click();
    assert.equal(desktop.block.querySelector('[aria-current="page"]').dataset.page, '2');
    desktop.publish({ selectedAvailability: ['in-stock'] });
    assert.equal(desktop.block.querySelector('[aria-current="page"]').dataset.page, '1');
    assert.deepEqual(ids(desktop.block), products.filter((product) => product.availability)
      .slice(0, 6).map((product) => product.id));
    assert.deepEqual(desktop.snapshot().comparisonIds, [products[1].id]);
    desktop.dispose();
  }
});

test('comparison, cart, wishlist and currency updates preserve visible count and card identity', async () => {
  const setup = await fixture();
  activeObserver(setup).intersect();
  const original = cards(setup.block);
  const observer = activeObserver(setup);
  setup.publish({
    comparisonIds: original.slice(0, 3).map((card) => card.dataset.productId),
    cart: [{ productId: original[0].dataset.productId, quantity: 1 }],
    wishlistIds: ['saved'],
  });
  setup.changeCurrency();
  assert.equal(cards(setup.block).length, original.length);
  assert(cards(setup.block).every((card, index) => card === original[index]));
  assert.equal(activeObserver(setup), observer);
  assert.equal(original[0].querySelector('input').checked, true);
  assert.equal(original[12].querySelector('input').disabled, true);
  assert.match(original[0].querySelector('.product-listing-price').textContent, /^EUR/);
  setup.dispose();
});

test('desktop pagination and responsive transitions never run alongside progressive loading', async () => {
  const setup = await fixture({ mobile: false });
  const { block } = setup;
  assert.equal(cards(block).length, 6);
  assert.equal(setup.observers.length, 0);
  assert.equal(block.querySelector('.product-listing-pagination').hidden, false);
  block.querySelector('[data-action="next"]').click();
  assert.deepEqual(ids(block), setup.snapshot().products.slice(6, 12).map((product) => product.id));
  setup.publish({ comparisonIds: [setup.snapshot().products[8].id] });
  assert.equal(block.querySelector('[aria-current="page"]').dataset.page, '2');
  setup.resize(true);
  assert.equal(cards(block).length, 8);
  assert.equal(block.querySelector('.product-listing-pagination').hidden, true);
  const observer = activeObserver(setup);
  observer.intersect();
  assert.equal(cards(block).length, 16);
  setup.resize(false);
  assert.equal(observer.disconnected, true);
  observer.intersect();
  assert.equal(cards(block).length, 6);
  assert.equal(block.querySelector('.product-listing-progress').hidden, true);
  assert.equal(block.querySelector('.product-listing-pagination').hidden, false);
  setup.resize(true);
  assert.equal(cards(block).length, 8);
  setup.dispose();
  assert.equal(activeObserver(setup), undefined);
  assert.equal(setup.subscriptionCount(), 0);
  assert.equal(setup.priceSubscriptionCount(), 0);
  assert.equal(setup.mediaListenerCount(), 0);
});

test('Load more fallback appends synchronously and announces results without moving focus', async () => {
  const setup = await fixture({ observer: false, size: 9 });
  const button = setup.block.querySelector('.product-listing-load-more');
  assert.equal(button.hidden, false);
  const first = cards(setup.block)[0];
  first.querySelector('a').focus();
  const focused = setup.document.activeElement;
  button.click();
  assert.equal(cards(setup.block).length, 9);
  assert.equal(cards(setup.block)[0], first);
  assert.equal(setup.document.activeElement, focused);
  assert.equal(button.hidden, true);
  assert.match(setup.block.querySelector('.product-listing-batch-status').textContent, /1 more products/);
  setup.dispose();
});

test('multiple instances, repeat decoration and disconnected callbacks remain isolated', async () => {
  const setup = await fixture();
  const second = setup.mount();
  setup.redecorate();
  assert.equal(setup.subscriptionCount(), 4);
  assert.equal(setup.observers.length, 2);
  const observer = activeObserver(setup);
  observer.intersect();
  assert.equal(cards(setup.block).length, 16);
  assert.equal(cards(second).length, 8);
  setup.block.remove();
  observer.intersect();
  assert.equal(cards(setup.block).length, 16);
  setup.dispose();
  assert.equal(setup.subscriptionCount(), 2);
  activeObserver(setup, second).intersect();
  assert.equal(cards(second).length, 16);
  setup.dispose(second);
  assert.equal(setup.subscriptionCount(), 0);
  assert.equal(setup.mediaListenerCount(), 0);
});

test('loading and error states hide progressive controls and release the observer', async () => {
  const setup = await fixture({ status: 'loading' });
  assert.equal(cards(setup.block).length, 0);
  assert.equal(setup.block.querySelector('.product-listing-count').textContent, '');
  assert.equal(setup.observers.length, 0);
  assert.match(setup.block.querySelector('.product-listing-status').textContent, /Loading/);
  setup.publish({ status: 'ready' });
  assert.equal(cards(setup.block).length, 8);
  assert.equal(setup.block.querySelector('.product-listing-count').textContent, '1-8 of 21 products');
  const observer = activeObserver(setup);
  setup.publish({ status: 'error' });
  assert.equal(setup.block.querySelector('.product-listing-count').textContent, '');
  assert.equal(observer.disconnected, true);
  assert.equal(setup.block.querySelector('.product-listing-progress').hidden, true);
  assert.equal(setup.block.querySelector('.product-listing-retry').hidden, false);
  assert.match(setup.block.querySelector('.product-listing-status').textContent, /could not be loaded/);
  setup.dispose();
});

['local', 'dummyjson'].forEach((source) => {
  test(`${source}: cart additions use one source-aware toast and temporary button feedback`, async () => {
    const clock = commerceClock();
    const setup = await fixture({ source, clock });
    const original = cards(setup.block);
    const button = original[0].querySelector('.product-listing-add');
    button.focus();
    button.click();
    await settleCommerce();
    const toast = setup.document.querySelector('.toast-notification');
    assert.equal(toast.querySelector('strong').textContent, 'Added to cart');
    assert.equal(toast.querySelector('p').textContent, 'Product 0 has been added to your cart.');
    assert.equal(toast.querySelector('a').getAttribute('href'), buildCartUrl(source));
    assert.equal(setup.block.querySelector('.product-listing-feedback').textContent, '');
    assert.equal(button.dataset.added, 'true');
    assert.equal(button.querySelector('.product-listing-add-success').hidden, false);
    assert.equal(button.querySelector('.product-listing-add-label').textContent, 'Add to cart');
    assert.equal(setup.document.activeElement, button);
    assert.equal(setup.snapshot().cart[0].quantity, 1);
    assert.equal(cards(setup.block).length, original.length);
    assert(cards(setup.block).every((card, index) => card === original[index]));
    clock.tick(1999);
    assert.equal(button.dataset.added, 'true');
    clock.tick(1);
    assert.equal(button.dataset.added, undefined);
    assert.equal(button.querySelector('.product-listing-add-success').hidden, true);
    assert.equal(setup.document.activeElement, button);
    clock.tick(3000);
    assert.equal(toast.dataset.leaving, 'true');
    clock.tick(180);
    assert.equal(setup.document.querySelector('.toast-notification'), null);
    setup.dispose();
  });
});

test('consecutive additions preserve independent button timers, card identity and cart quantities', async () => {
  const clock = commerceClock();
  const setup = await fixture({ clock });
  setup.block.querySelector('.product-listing-views button:last-child').click();
  activeObserver(setup).intersect();
  const original = cards(setup.block);
  const first = original[0].querySelector('.product-listing-add');
  const next = original[12].querySelector('.product-listing-add');
  first.click();
  await settleCommerce();
  clock.tick(1000);
  next.click();
  await settleCommerce();
  assert.equal(setup.document.querySelectorAll('.toast-notification').length, 1);
  assert.match(setup.document.querySelector('.toast-notification-message').textContent, /Product 12/);
  clock.tick(1000);
  assert.equal(first.dataset.added, undefined);
  assert.equal(next.dataset.added, 'true');
  next.click();
  await settleCommerce();
  clock.tick(1000);
  assert.equal(next.dataset.added, 'true');
  const cartEntry = setup.snapshot().cart.find(
    (entry) => entry.productId === original[12].dataset.productId,
  );
  assert.equal(cartEntry.quantity, 2);
  assert.equal(setup.snapshot().cart.reduce((total, entry) => total + entry.quantity, 0), 3);
  assert.equal(cards(setup.block).length, original.length);
  assert(cards(setup.block).every((card, index) => card === original[index]));
  assert.equal(setup.block.dataset.view, 'list');
  setup.dispose();
  assert.equal(next.dataset.added, undefined);
  clock.tick(10000);
  assert.equal(setup.document.querySelector('.toast-notification'), null);
});

test('existing stock errors create an error toast without cart mutations or successful button feedback', async () => {
  const clock = commerceClock();
  const setup = await fixture({ clock, cartError: new RangeError('Cart quantity exceeds product stock.') });
  const button = cards(setup.block)[0].querySelector('.product-listing-add');
  button.click();
  await settleCommerce();
  const toast = setup.document.querySelector('.toast-notification');
  assert.equal(toast.dataset.type, 'error');
  assert.equal(toast.querySelector('p').textContent, 'Cart quantity exceeds product stock.');
  assert.equal(toast.querySelector('[role="alert"]').getAttribute('aria-live'), 'assertive');
  assert.equal(button.dataset.added, undefined);
  assert.equal(button.querySelector('.product-listing-add-success').hidden, true);
  assert.equal(setup.snapshot().cart.length, 0);
  assert.equal(setup.block.querySelector('.product-listing-feedback').textContent, '');
  clock.tick(5000);
  assert.equal(toast.dataset.leaving, undefined);
  setup.dispose();
});

test('toast positioning follows desktop Header and mobile discovery bars across the shared breakpoint', async () => {
  const clock = commerceClock();
  const setup = await fixture({ width: 1064, clock });
  const filter = await setup.mountFilter();
  const comparison = await setup.mountComparison();
  setup.publish({ comparisonIds: [setup.snapshot().products[0].id] });
  const button = cards(setup.block)[1].querySelector('.product-listing-add');
  button.click();
  await settleCommerce();
  const toast = setup.document.querySelector('.toast-notification');
  assert.equal(toast.dataset.placement, 'bottom');
  assert.equal(toast.style.getPropertyValue('--toast-offset'), '128px');
  setup.dispose(comparison);
  setup.dispose(filter);
  setup.dispose();
  assert.equal(setup.document.querySelector('.toast-notification'), null);
  const desktopSetup = await fixture({ width: 1065, clock });
  const header = desktopSetup.document.createElement('header');
  header.getBoundingClientRect = () => ({ bottom: 72 });
  desktopSetup.document.body.prepend(header);
  cards(desktopSetup.block)[0].querySelector('.product-listing-add').click();
  await settleCommerce();
  const desktopToast = desktopSetup.document.querySelector('.toast-notification');
  assert.equal(desktopToast.dataset.placement, 'top');
  assert.equal(desktopToast.style.getPropertyValue('--toast-offset'), '72px');
  desktopSetup.dispose();
});
