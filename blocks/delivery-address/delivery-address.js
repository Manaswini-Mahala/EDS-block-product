import * as store from '../../scripts/state/app-state.js';
import readProductSource from '../../scripts/config/product-source.js';
import loadConfiguration, { resolveConfigurationUrl } from '../../scripts/forms/loader.js';
import { mountFields } from '../../scripts/forms/renderer.js';
import { addressOptionProviders } from '../../scripts/config/address-geography.js';
import {
  resolveAddressRuntime, validateAddressDetails, loadAddressLocations,
} from '../../scripts/checkout/address.js';
import { readCommerceRoute } from '../../scripts/utils/product-navigation.js';
import { LocationServiceError } from '../../scripts/services/location-service.js';
import { isProductSource } from '../../scripts/config/product-sources.js';
import {
  createCheckoutAddressSelection, checkoutAddressLabels,
} from '../../scripts/checkout/saved-addresses.js';

const instances = new WeakMap();
let sequence = 0;

function readSettings(block) {
  const rows = new Map();
  [...block.children].forEach((row) => {
    const cells = [...row.children];
    const key = cells[0]?.textContent.trim().toLowerCase();
    if (cells.length !== 2 || !['heading', 'description', 'schema version', 'fields', 'address type'].includes(key)
      || rows.has(key)) throw new TypeError('Invalid Address authoring rows.');
    rows.set(key, cells[1]);
  });
  const link = rows.get('fields')?.querySelector('a[href]');
  const type = rows.has('address type') ? rows.get('address type').textContent.trim() : 'delivery';
  if (!rows.get('heading')?.textContent.trim() || !rows.get('description')
    || !['delivery', 'billing'].includes(type)
    || rows.get('schema version')?.textContent.trim() !== '1'
    || rows.get('fields')?.querySelectorAll('a[href]').length !== 1) {
    throw new TypeError('Address requires a heading, description, version 1 and Fields link.');
  }
  return {
    type,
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
  const type = settings?.type ?? 'delivery';
  const billing = type === 'billing';
  const branch = billing ? 'billingAddress' : 'deliveryAddress';
  const valuesFrom = (snapshot) => snapshot.checkoutDetails[branch];
  block.dataset.addressType = authoringError ? 'invalid' : type;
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
  const selectionBox = element('fieldset', 'selection');
  selectionBox.setAttribute('aria-label', checkoutAddressLabels.selection);
  selectionBox.hidden = true;
  const selectionLabel = element('label', 'selection-label', checkoutAddressLabels.saved);
  const selectionInput = element('select', 'selection-input');
  sequence += 1;
  selectionInput.id = `delivery-address-selection-${sequence}`;
  selectionInput.classList.add('ds-control');
  selectionLabel.htmlFor = selectionInput.id;
  const manual = element('button', 'manual', checkoutAddressLabels.manual);
  manual.type = 'button';
  manual.classList.add('ds-button', 'ds-button-outline');
  const selectionStatus = element('p', 'selection-status');
  selectionStatus.setAttribute('role', 'status');
  const selectionRetry = element('button', 'selection-retry', checkoutAddressLabels.retry);
  selectionRetry.type = 'button';
  selectionRetry.classList.add('ds-button', 'ds-button-outline');
  selectionBox.append(selectionLabel, selectionInput, manual, selectionStatus, selectionRetry);
  const sameLabel = element('label', 'same-label');
  const same = element('input', 'same');
  same.type = 'checkbox';
  same.checked = true;
  sameLabel.append(same, doc.createTextNode('Same as delivery address'));
  if (billing) content.append(sameLabel);
  content.append(status, retry, selectionBox, form);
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
  let lastSame;
  let registration;
  let locationGeneration = 0;
  let locationKey;
  let locationFailed = false;
  let locationRequest;
  let selection;
  let checkoutDelivery = false;

  function renderSelection(view) {
    selectionBox.hidden = view.status === 'retired';
    selectionInput.replaceChildren();
    const empty = doc.createElement('option');
    empty.value = '';
    empty.textContent = checkoutAddressLabels.manual;
    selectionInput.append(empty);
    view.addresses.forEach((address) => {
      const option = doc.createElement('option');
      option.value = address.addressId;
      option.textContent = `${address.label} - ${address.deliveryAddress.line1}, ${address.deliveryAddress.city}`;
      selectionInput.append(option);
    });
    selectionInput.value = view.selectedAddressId ?? '';
    selectionInput.disabled = view.disabled;
    selectionStatus.textContent = view.message;
    selectionStatus.hidden = !view.message;
    selectionRetry.hidden = view.status !== 'error';
  }

  function updateRegistration(sectionStatus) {
    registration?.update(sectionStatus);
  }

  function reviewedErrors(result) {
    return Object.fromEntries(Object.entries(result.errors).filter(([id]) => touched.has(id)));
  }
  function validate(focus = false) {
    if (!schema || !handle || !connected) return null;
    const snapshot = store.getState();
    const inherited = billing && snapshot.checkoutDetails.billingSameAsDelivery;
    const result = validateAddressDetails(inherited
      ? snapshot.checkoutDetails.deliveryAddress : valuesFrom(snapshot), schema);
    if (focus) schema.fields.forEach((field) => touched.add(field.id));
    handle.update({ errors: inherited ? {} : reviewedErrors(result) });
    if (focus && !result.valid && !inherited) {
      Object.keys(result.errors).some((id) => handle.focusField(id));
    }
    return result;
  }

  async function loadLocations() {
    locationRequest?.abort();
    locationRequest = new win.AbortController();
    const { signal } = locationRequest;
    locationGeneration += 1;
    const current = locationGeneration;
    const snapshot = store.getState();
    const inherited = billing && snapshot.checkoutDetails.billingSameAsDelivery;
    const values = inherited ? snapshot.checkoutDetails.deliveryAddress : valuesFrom(snapshot);
    locationKey = JSON.stringify([values.country, values.state, inherited]);
    locationFailed = false;
    block.dataset.addressStatus = 'loading';
    updateRegistration('loading');
    status.textContent = 'Loading location options...';
    status.hidden = false;
    retry.hidden = true;
    handle?.update({ runtime: resolveAddressRuntime(schema, valuesFrom(snapshot)) });
    try {
      await loadAddressLocations(values, () => {
        if (!connected || !block.isConnected || current !== locationGeneration) return;
        handle.update({ runtime: resolveAddressRuntime(schema, valuesFrom(store.getState())) });
        validate();
      }, { signal });
      if (!connected || !block.isConnected || current !== locationGeneration) return;
      handle.update({ runtime: resolveAddressRuntime(schema, valuesFrom(store.getState())) });
      validate();
      block.dataset.addressStatus = 'ready';
      updateRegistration('ready');
      status.hidden = true;
    } catch (error) {
      if (!connected || !block.isConnected || current !== locationGeneration) return;
      locationFailed = true;
      handle.update({ runtime: resolveAddressRuntime(schema, valuesFrom(store.getState()), true) });
      block.dataset.addressStatus = 'error';
      updateRegistration('error');
      status.textContent = error instanceof LocationServiceError
        ? `${error.message} Your address details have been kept.`
        : 'Location options could not be loaded. Your address details have been kept. Please retry.';
      retry.textContent = 'Retry loading location options';
      retry.hidden = false;
    }
  }

  async function load() {
    locationRequest?.abort();
    generation += 1;
    locationGeneration += 1;
    locationKey = null;
    const current = generation;
    block.dataset.addressStatus = 'loading';
    updateRegistration('loading');
    content.setAttribute('aria-busy', 'true');
    status.textContent = 'Loading address fields...';
    status.hidden = false;
    retry.hidden = true;
    try {
      if (authoringError) throw new TypeError('Invalid authored Address configuration.');
      const metadata = readProductSource(doc);
      if (metadata.count !== 1 || !isProductSource(metadata.value)) {
        throw new TypeError('Explicit catalogue source metadata is required.');
      }
      const source = store.resolveProductSourceSelection();
      if (!source.explicit || source.source !== metadata.value) throw new TypeError('Source conflict.');
      const loaded = await loadConfiguration(settings.fields, {
        optionProviders: addressOptionProviders,
      });
      if (!connected || !block.isConnected || current !== generation) return;
      store.initializeDeliveryAddressDetails(loaded, owner, type);
      schema = store.getDeliveryAddressSchema(type);
      handle?.destroy();
      form.replaceChildren();
      const initial = valuesFrom(store.getState());
      handle = mountFields(form, schema, {
        errorSummary: false,
        values: initial,
        runtime: resolveAddressRuntime(schema, initial),
        onChange(id, value) {
          selection?.enterManually();
          store.setDeliveryAddressDetails({ [id]: value }, type);
        },
      });
      unsubscribe?.();
      lastValues = null;
      lastSame = null;
      unsubscribe = store.subscribe((snapshot) => {
        const values = valuesFrom(snapshot);
        const inherited = billing && snapshot.checkoutDetails.billingSameAsDelivery;
        const selected = inherited ? snapshot.checkoutDetails.deliveryAddress : values;
        const selectedKey = JSON.stringify([selected.country, selected.state, inherited]);
        if (!connected || !block.isConnected
          || (values === lastValues && inherited === lastSame
            && selectedKey === locationKey)) return;
        if (billing && inherited !== lastSame) touched.clear();
        lastValues = values;
        lastSame = inherited;
        same.checked = inherited;
        form.hidden = inherited;
        const focused = form.contains(doc.activeElement)
          ? doc.activeElement.closest('[data-field-id]')?.dataset.fieldId : undefined;
        const runtime = resolveAddressRuntime(schema, values, locationFailed);
        const result = validateAddressDetails(values, schema);
        handle.update({ values, runtime, errors: inherited ? {} : reviewedErrors(result) });
        if (focused && runtime[focused]?.disabled) {
          handle.focusField(focused === 'city' && !runtime.state.disabled ? 'state' : 'country');
        }
        if (locationKey !== selectedKey) loadLocations();
      });
      if (checkoutDelivery && !selection) {
        selection = createCheckoutAddressSelection({ schema, onChange: renderSelection });
        selection.load();
      }
    } catch (error) {
      if (!connected || !block.isConnected || current !== generation) return;
      block.dataset.addressStatus = 'error';
      updateRegistration('error');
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
    locationGeneration += 1;
    locationRequest?.abort();
    selection?.dispose();
    selection = null;
    selectionBox.hidden = true;
    selectionInput.replaceChildren();
    unsubscribe?.();
    observer?.disconnect();
    events?.abort();
    handle?.destroy();
    handle = null;
    store.releaseDeliveryAddressDetails(owner, type);
    registration?.dispose();
  }
  function connect() {
    if (connected) return;
    connected = true;
    events = new win.AbortController();
    const connection = events;
    const route = readCommerceRoute(doc.location.href, readProductSource(doc));
    checkoutDelivery = route.status === 'selected' && route.step === 'checkout' && !billing;
    if (route.status === 'selected' && ((route.step === 'checkout' && !billing)
      || (route.step === 'payment' && billing))) {
      import('../../scripts/controllers/order-context.js').then(({ registerCheckoutSection }) => {
        if (connection.signal.aborted || !block.isConnected || !block.contains(content)) return;
        registration = registerCheckoutSection(block, billing ? 'billing' : 'address', {
          reveal(errors) {
            schema?.fields.forEach((field) => touched.add(field.id));
            handle?.update({ errors });
          },
          focus(errors) { return Object.keys(errors).some((id) => handle?.focusField(id)); },
        });
        registration.update(block.dataset.addressStatus ?? 'loading');
      }).catch(() => {});
    }
    retry.addEventListener('click', () => (schema ? loadLocations() : load()), { signal: events.signal });
    selectionRetry.addEventListener('click', () => { selection?.load(); }, { signal: events.signal });
    manual.addEventListener('click', () => { selection?.enterManually(); }, { signal: events.signal });
    selectionInput.addEventListener('change', () => {
      const addressId = selectionInput.value;
      if (!addressId) { selection?.enterManually(); return; }
      const values = valuesFrom(store.getState());
      const hasValues = Object.values(values).some((value) => value !== '' && value !== false);
      if (hasValues && !win.confirm(checkoutAddressLabels.replace)) {
        selection?.enterManually();
        return;
      }
      selection?.select(addressId);
    }, { signal: events.signal });
    same.addEventListener('change', () => store.setBillingSameAsDelivery(same.checked), {
      signal: events.signal,
    });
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
    store.resetDeliveryAddressDetails(type);
    handle?.update({ errors: {} });
  }
  instances.set(block, {
    content, connect, disconnect, validate, reset,
  });
  connect();
}
