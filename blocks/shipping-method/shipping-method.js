import * as store from '../../scripts/state/app-state.js';
import readProductSource from '../../scripts/config/product-source.js';
import loadShippingPresentation from '../../scripts/config/shipping-presentation.js';
import { resolveConfigurationUrl } from '../../scripts/utils/configuration-loader.js';
import { getDiscoveryPricing } from '../../scripts/controllers/product-discovery-context.js';
import createCurrencyService from '../../scripts/services/currency-service.js';
import { shippingMethods } from '../../scripts/config/checkout.js';
import { decorateIcons } from '../../scripts/aem.js';
import { registerCheckoutSection } from '../../scripts/controllers/order-context.js';
import {
  PRODUCT_PRICE_LOADING_TEXT, PRODUCT_PRICE_UNAVAILABLE_TEXT,
} from '../../scripts/constants/product-constants.js';
import { isProductSource } from '../../scripts/config/product-sources.js';
import subscribeCommerceView from '../../scripts/controllers/commerce-subscriptions.js';
import { APPLICATION_EVENTS } from '../../scripts/events/application-events.js';

const instances = new WeakMap();
const currency = createCurrencyService();
const iconNames = Object.freeze({ truck: 'truck', zap: 'zap', clock: 'clock' });
let sequence = 0;

function readSettings(block) {
  const rows = new Map();
  [...block.children].forEach((row) => {
    const cells = [...row.children];
    const key = cells[0]?.textContent.trim().toLowerCase();
    if (cells.length !== 2 || !['heading', 'description', 'schema version', 'methods'].includes(key)
      || rows.has(key)) throw new TypeError('Invalid Shipping Method authoring.');
    rows.set(key, cells[1]);
  });
  const links = rows.get('methods')?.querySelectorAll('a[href]');
  if (!rows.get('heading')?.textContent.trim() || !rows.get('description')
    || rows.get('schema version')?.textContent.trim() !== '1' || links?.length !== 1) {
    throw new TypeError('Shipping Method requires heading, description, version 1 and Methods link.');
  }
  return {
    heading: rows.get('heading').textContent.trim(),
    description: [...rows.get('description').childNodes].map((node) => node.cloneNode(true)),
    methods: resolveConfigurationUrl(links[0].getAttribute('href'), block.ownerDocument.location.href),
  };
}

export default function decorate(block) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) { previous.connect(); return; }
  previous?.disconnect();
  const doc = block.ownerDocument;
  const win = doc.defaultView;
  const locale = doc.documentElement.lang || undefined;
  sequence += 1;
  const prefix = `shipping-method-${sequence}`;
  function element(tag, name, text) {
    const node = doc.createElement(tag);
    node.className = `shipping-method-${name}`;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(name, text) {
    const node = element('button', name, text);
    node.type = 'button';
    node.classList.add('ds-button', 'ds-button-outline');
    node.hidden = true;
    return node;
  }
  let settings;
  try { settings = readSettings(block); } catch { settings = null; }
  const content = element('section', 'content');
  if (settings) {
    const heading = element('h2', 'heading', settings.heading);
    heading.id = `${prefix}-heading`;
    content.setAttribute('aria-labelledby', heading.id);
    const description = element('div', 'description');
    description.append(...settings.description);
    content.append(heading, description);
  }
  const status = element('p', 'status');
  status.setAttribute('role', 'status');
  const configRetry = button('retry-configuration', 'Retry loading shipping methods');
  const catalogueRetry = button('retry-catalogue', 'Retry loading preferences');
  const fieldset = element('fieldset', 'options');
  const legend = element('legend', 'legend', settings?.heading ?? 'Shipping Method');
  fieldset.append(legend);
  fieldset.hidden = true;
  const priceStatus = element('p', 'price-status');
  priceStatus.setAttribute('role', 'status');
  const priceRetry = button('retry-pricing', 'Retry shipping prices');
  const saveStatus = element('p', 'save-status');
  saveStatus.setAttribute('role', 'status');
  const saveRetry = button('retry-save', 'Retry saving preferences');
  content.append(
    status,
    configRetry,
    catalogueRetry,
    fieldset,
    priceStatus,
    priceRetry,
    saveStatus,
    saveRetry,
  );
  block.replaceChildren(content);
  const options = new Map();
  let connected = false;
  let generation = 0;
  let events;
  let observer;
  let offState;
  let offPricing;
  let pricing;
  let replaceUnreadable = false;
  let registration;

  function current(revision) {
    return connected && block.isConnected && revision === generation;
  }
  function renderPricing(snapshot) {
    if (!connected || !block.isConnected) return;
    let prices;
    if (snapshot.status === 'ready') {
      try {
        if (snapshot.quote.target !== snapshot.targetCurrency) throw new Error('Unavailable quote');
        prices = new Map(shippingMethods.map((method) => [method.id, currency.formatMoney(
          currency.convertMoney({ currency: 'USD', fractionDigits: 2, minorUnits: method.priceMinor }, snapshot.quote),
          locale,
        )]));
      } catch { prices = null; }
    }
    const catalogueFailed = store.getState().status === 'error';
    const failed = catalogueFailed || snapshot.status === 'error'
      || (snapshot.status === 'ready' && !prices);
    options.forEach((view, id) => {
      const method = shippingMethods.find((entry) => entry.id === id);
      view.charge.textContent = method.priceMinor === 0 ? 'Free'
        : prices?.get(id) ?? (failed ? PRODUCT_PRICE_UNAVAILABLE_TEXT : PRODUCT_PRICE_LOADING_TEXT);
    });
    priceStatus.hidden = !!prices;
    priceStatus.textContent = failed ? 'Shipping prices are unavailable. Your selection is retained.'
      : 'Loading shipping prices...';
    priceRetry.hidden = !failed || catalogueFailed;
  }
  function renderState(snapshot) {
    if (!connected || !block.isConnected) return;
    const ready = snapshot.status === 'ready';
    if (block.dataset.shippingStatus === 'ready') {
      const pending = snapshot.status === 'error' ? 'error' : 'loading';
      registration?.update(ready ? 'ready' : pending);
    }
    block.dataset.preferencesStatus = ready ? 'ready' : snapshot.status;
    options.forEach((view, id) => {
      view.radio.disabled = !ready;
      view.radio.checked = ready && snapshot.checkout.shippingMethodId === id;
    });
    status.hidden = ready;
    status.textContent = snapshot.status === 'error'
      ? 'Shipping preferences could not be initialized. Your selection is retained.'
      : 'Loading shipping preferences...';
    catalogueRetry.hidden = snapshot.status !== 'error';
    content.setAttribute('aria-busy', String(!ready));
    const diagnostics = snapshot.checkout.persistence;
    replaceUnreadable = !['empty', 'success', 'idle'].includes(diagnostics.readStatus)
      && diagnostics.writeStatus !== 'success';
    const failed = replaceUnreadable || !['idle', 'success'].includes(diagnostics.writeStatus);
    saveStatus.hidden = !failed;
    saveRetry.hidden = !ready || !failed;
    saveStatus.textContent = replaceUnreadable
      ? 'Saved checkout preferences could not be read. Replacing them discards the previous preferences. Current selections remain in this session.'
      : 'Checkout preferences could not be saved. Current selections remain in this session.';
    saveRetry.textContent = replaceUnreadable ? 'Replace unreadable preferences' : 'Retry saving preferences';
  }
  function initialize() {
    store.initialize().catch(() => {});
  }
  async function load() {
    generation += 1;
    const revision = generation;
    offState?.();
    offPricing?.();
    fieldset.hidden = true;
    priceStatus.hidden = true;
    saveStatus.hidden = true;
    [configRetry, catalogueRetry, priceRetry, saveRetry].forEach((node) => { node.hidden = true; });
    block.dataset.shippingStatus = 'loading';
    registration?.update('loading');
    content.setAttribute('aria-busy', 'true');
    status.hidden = false;
    status.textContent = 'Loading shipping methods...';
    try {
      if (!settings) throw new TypeError('Invalid Shipping Method configuration.');
      const metadata = readProductSource(doc);
      if (metadata.count !== 1 || !isProductSource(metadata.value)) {
        throw new TypeError('Explicit catalogue metadata is required.');
      }
      const source = store.resolveProductSourceSelection();
      if (!source.explicit || source.source !== metadata.value) throw new TypeError('Source conflict.');
      const presentation = await loadShippingPresentation(settings.methods);
      if (!current(revision)) return;
      options.clear();
      fieldset.replaceChildren(legend);
      presentation.forEach((method) => {
        const label = element('label', 'option');
        const radio = element('input', 'radio');
        radio.type = 'radio';
        radio.name = prefix;
        radio.value = method.id;
        radio.id = `${prefix}-${method.id}`;
        radio.disabled = true;
        const icon = doc.createElement('span');
        icon.className = `icon icon-${iconNames[method.icon]}`;
        icon.setAttribute('aria-hidden', 'true');
        const text = element('span', 'text');
        const title = element('span', 'label', method.label);
        title.id = `${radio.id}-label`;
        const description = element('span', 'method-description', method.description);
        description.id = `${radio.id}-description`;
        text.append(title, description);
        const charge = element('span', 'charge');
        charge.id = `${radio.id}-charge`;
        radio.setAttribute('aria-labelledby', `${title.id} ${charge.id}`);
        radio.setAttribute('aria-describedby', description.id);
        label.append(radio, icon, text, charge);
        fieldset.append(label);
        options.set(method.id, { radio, charge });
      });
      decorateIcons(fieldset);
      fieldset.hidden = false;
      block.dataset.shippingStatus = 'ready';
      pricing = getDiscoveryPricing(doc);
      offPricing = pricing.subscribe(renderPricing);
      offState = subscribeCommerceView((snapshot) => {
        if (!current(revision)) return;
        if (snapshot.status === 'ready' && snapshot.checkout.persistence.readStatus === 'idle') {
          store.initializeCheckoutPreferences();
          return;
        }
        renderState(snapshot);
      }, ['status', 'checkout'], [APPLICATION_EVENTS.SHIPPING_CHANGED]);
      initialize();
    } catch {
      if (!current(revision)) return;
      block.dataset.shippingStatus = 'error';
      registration?.update('error');
      content.setAttribute('aria-busy', 'false');
      status.textContent = 'Shipping methods could not be loaded. Check the Methods hyperlink, presentation sheet and source metadata, then retry.';
      configRetry.hidden = false;
    }
  }
  function disconnect() {
    if (!connected) return;
    connected = false;
    generation += 1;
    offState?.();
    offPricing?.();
    observer?.disconnect();
    events?.abort();
    registration?.dispose();
  }
  function connect() {
    if (connected) return;
    connected = true;
    registration = registerCheckoutSection(block, 'shipping');
    events = new win.AbortController();
    const settingsForEvents = { signal: events.signal };
    configRetry.addEventListener('click', load, settingsForEvents);
    catalogueRetry.addEventListener('click', initialize, settingsForEvents);
    priceRetry.addEventListener('click', () => pricing?.refresh(), settingsForEvents);
    saveRetry.addEventListener('click', () => {
      try { store.retryCheckoutPersistence(replaceUnreadable); } catch {
        saveStatus.hidden = false;
        saveStatus.textContent = 'Preferences could not be saved. Retry when they are available.';
      }
    }, settingsForEvents);
    fieldset.addEventListener('change', (event) => {
      if (!connected || !block.isConnected || !event.target.matches('input[type=radio]')) return;
      try { store.setShippingMethod(event.target.value); } catch {
        renderState(store.getState());
      }
    }, settingsForEvents);
    win.addEventListener('pagehide', (event) => { if (!event.persisted) disconnect(); }, settingsForEvents);
    observer = new win.MutationObserver(() => {
      if (!block.isConnected || !block.contains(content)) disconnect();
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    load();
  }
  instances.set(block, { content, connect, disconnect });
  connect();
}
