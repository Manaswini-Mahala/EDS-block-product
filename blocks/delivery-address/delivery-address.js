import * as store from '../../scripts/state/app-state.js';
import readProductSource from '../../scripts/config/product-source.js';
import loadConfiguration, { resolveConfigurationUrl } from '../../scripts/forms/loader.js';
import { mountFields } from '../../scripts/forms/renderer.js';
import { addressOptionProviders } from '../../scripts/config/address-geography.js';
import { resolveAddressRuntime, validateAddressDetails } from '../../scripts/checkout/address.js';
import { readCommerceRoute } from '../../scripts/utils/product-navigation.js';

const instances = new WeakMap();
let sequence = 0;

function readSettings(block) {
  const rows = new Map();
  [...block.children].forEach((row) => {
    const cells = [...row.children];
    const key = cells[0]?.textContent.trim().toLowerCase();
    if (cells.length !== 2 || !['heading', 'description', 'schema version', 'fields'].includes(key)
      || rows.has(key)) throw new TypeError('Invalid Address authoring rows.');
    rows.set(key, cells[1]);
  });
  const link = rows.get('fields')?.querySelector('a[href]');
  if (!rows.get('heading')?.textContent.trim() || !rows.get('description')
    || rows.get('schema version')?.textContent.trim() !== '1'
    || rows.get('fields')?.querySelectorAll('a[href]').length !== 1) {
    throw new TypeError('Address requires a heading, description, version 1 and Fields link.');
  }
  return {
    heading: rows.get('heading').textContent.trim(),
    description: [...rows.get('description').childNodes].map((node) => node.cloneNode(true)),
    fields: resolveConfigurationUrl(link.getAttribute('href'), block.ownerDocument.location.href),
  };
}

export function validateDeliveryAddress(block) {
  return instances.get(block)?.validate(true) ?? null;
}
export function resetDeliveryAddress(block) { instances.get(block)?.reset(); }

export default function decorate(block) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) { previous.connect(); return; }
  previous?.disconnect();
  const doc = block.ownerDocument;
  const win = doc.defaultView;
  const owner = Symbol('Address instance');
  let settings;
  let authoringError = false;
  try { settings = readSettings(block); } catch { authoringError = true; }
  function element(tag, name, text) {
    const node = doc.createElement(tag);
    node.className = `delivery-address-${name}`;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const content = element('section', 'content');
  if (settings) {
    sequence += 1;
    const heading = element('h2', 'heading', settings.heading);
    heading.id = `delivery-address-heading-${sequence}`;
    content.setAttribute('aria-labelledby', heading.id);
    const description = element('div', 'description');
    description.append(...settings.description);
    content.append(heading, description);
  }
  const status = element('p', 'status');
  status.setAttribute('role', 'status');
  const retry = element('button', 'retry', 'Retry loading address fields');
  retry.type = 'button';
  retry.classList.add('ds-button', 'ds-button-outline');
  const form = element('form', 'form');
  form.noValidate = true;
  content.append(status, retry, form);
  block.replaceChildren(content);
  const touched = new Set();
  let connected = false;
  let generation = 0;
  let events;
  let observer;
  let unsubscribe;
  let handle;
  let schema;
  let lastValues;
  let registration;

  function reviewedErrors(result) {
    return Object.fromEntries(Object.entries(result.errors).filter(([id]) => touched.has(id)));
  }
  function validate(focus = false) {
    if (!schema || !handle || !connected) return null;
    const result = validateAddressDetails(store.getState().checkoutDetails.deliveryAddress, schema);
    if (focus) schema.fields.forEach((field) => touched.add(field.id));
    handle.update({ errors: reviewedErrors(result) });
    if (focus && !result.valid) Object.keys(result.errors).some((id) => handle.focusField(id));
    return result;
  }
  async function load() {
    generation += 1;
    const current = generation;
    block.dataset.addressStatus = 'loading';
    registration?.update('loading');
    content.setAttribute('aria-busy', 'true');
    status.textContent = 'Loading address fields...';
    status.hidden = false;
    retry.hidden = true;
    try {
      if (authoringError) throw new TypeError('Invalid authored Address configuration.');
      const metadata = readProductSource(doc);
      if (metadata.count !== 1 || !['local', 'dummyjson'].includes(metadata.value)) {
        throw new TypeError('Explicit catalogue source metadata is required.');
      }
      const source = store.resolveProductSourceSelection();
      if (!source.explicit || source.source !== metadata.value) throw new TypeError('Source conflict.');
      const loaded = await loadConfiguration(settings.fields, {
        optionProviders: addressOptionProviders,
      });
      if (!connected || !block.isConnected || current !== generation) return;
      store.initializeDeliveryAddressDetails(loaded, owner);
      schema = store.getDeliveryAddressSchema();
      handle?.destroy();
      form.replaceChildren();
      const initial = store.getState().checkoutDetails.deliveryAddress;
      handle = mountFields(form, schema, {
        values: initial,
        runtime: resolveAddressRuntime(schema, initial),
        onChange(id, value) { store.setDeliveryAddressDetails({ [id]: value }); },
      });
      unsubscribe?.();
      lastValues = null;
      unsubscribe = store.subscribe((snapshot) => {
        const values = snapshot.checkoutDetails.deliveryAddress;
        if (!connected || !block.isConnected || values === lastValues) return;
        lastValues = values;
        const focused = form.contains(doc.activeElement)
          ? doc.activeElement.closest('[data-field-id]')?.dataset.fieldId : undefined;
        const runtime = resolveAddressRuntime(schema, values);
        const result = validateAddressDetails(values, schema);
        handle.update({ values, runtime, errors: reviewedErrors(result) });
        if (focused && runtime[focused]?.disabled) {
          handle.focusField(focused === 'city' && !runtime.state.disabled ? 'state' : 'country');
        }
      });
      block.dataset.addressStatus = 'ready';
      status.hidden = true;
      registration?.update('ready');
    } catch (error) {
      if (!connected || !block.isConnected || current !== generation) return;
      block.dataset.addressStatus = 'error';
      registration?.update('error');
      status.textContent = error instanceof TypeError && /Conflicting Address/.test(error.message)
        ? 'Conflicting Address configurations are active. Use the same configuration for each instance.'
        : 'Address fields could not be loaded. Check the authored link, field configuration and source metadata, then retry.';
      retry.hidden = false;
    } finally {
      if (connected && current === generation) content.setAttribute('aria-busy', 'false');
    }
  }
  function disconnect() {
    if (!connected) return;
    connected = false;
    generation += 1;
    unsubscribe?.();
    observer?.disconnect();
    events?.abort();
    handle?.destroy();
    handle = null;
    store.releaseDeliveryAddressDetails(owner);
    registration?.dispose();
  }
  function connect() {
    if (connected) return;
    connected = true;
    events = new win.AbortController();
    const connection = events;
    const route = readCommerceRoute(doc.location.href, readProductSource(doc));
    if (route.status === 'selected' && route.step === 'checkout') {
      import('../../scripts/utils/order-context.js').then(({ registerCheckoutSection }) => {
        if (connection.signal.aborted || !block.isConnected || !block.contains(content)) return;
        registration = registerCheckoutSection(block, 'address', {
          reveal(errors) {
            schema?.fields.forEach((field) => touched.add(field.id));
            handle?.update({ errors });
          },
          focus(errors) { return Object.keys(errors).some((id) => handle?.focusField(id)); },
        });
        registration.update(block.dataset.addressStatus ?? 'loading');
      }).catch(() => {});
    }
    retry.addEventListener('click', load, { signal: events.signal });
    form.addEventListener('submit', (event) => { event.preventDefault(); validate(true); }, {
      signal: events.signal,
    });
    form.addEventListener('focusout', (event) => {
      const field = event.target.closest('[data-field-id]');
      if (!field) return;
      touched.add(field.dataset.fieldId);
      validate();
    }, { signal: events.signal });
    win.addEventListener('pagehide', (event) => { if (!event.persisted) disconnect(); }, {
      signal: events.signal,
    });
    observer = new win.MutationObserver(() => {
      if (!block.isConnected || !block.contains(content)) disconnect();
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    load();
  }
  function reset() {
    touched.clear();
    store.resetDeliveryAddressDetails();
    handle?.update({ errors: {} });
  }
  instances.set(block, {
    content, connect, disconnect, validate, reset,
  });
  connect();
}
