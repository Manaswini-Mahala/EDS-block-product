import * as store from '../../scripts/state/app-state.js';
import readProductSource from '../../scripts/config/product-source.js';
import loadConfiguration, { resolveConfigurationUrl } from '../../scripts/forms/loader.js';
import { mountFields } from '../../scripts/forms/renderer.js';
import { dialCountryOptions } from '../../scripts/config/countries.js';
import { validateContactDetails } from '../../scripts/checkout/contact.js';
import { readCommerceRoute } from '../../scripts/utils/product-navigation.js';
import locationService, { LocationServiceError } from '../../scripts/services/location-service.js';
import { isProductSource } from '../../scripts/config/product-sources.js';
import connectContactPrefill from '../../scripts/checkout/contact-prefill.js';

const instances = new WeakMap();
let sequence = 0;

function readSettings(block) {
  const rows = new Map();
  [...block.children].forEach((row) => {
    const cells = [...row.children];
    const key = cells[0]?.textContent.trim().toLowerCase();
    if (cells.length !== 2 || !['heading', 'description', 'schema version', 'fields'].includes(key)
      || rows.has(key)) throw new TypeError('Invalid Contact authoring rows.');
    rows.set(key, cells[1]);
  });
  const link = rows.get('fields')?.querySelector('a[href]');
  if (!rows.get('heading')?.textContent.trim() || !rows.get('description')
    || rows.get('schema version')?.textContent.trim() !== '1'
    || rows.get('fields')?.querySelectorAll('a[href]').length !== 1) {
    throw new TypeError('Contact requires a heading, description, schema version 1 and Fields link.');
  }
  return {
    heading: rows.get('heading').textContent.trim(),
    description: [...rows.get('description').childNodes].map((node) => node.cloneNode(true)),
    fields: resolveConfigurationUrl(link.getAttribute('href'), block.ownerDocument.location.href),
  };
}

export function validateContactInformation(block) {
  return instances.get(block)?.validate(true) ?? null;
}

export function resetContactInformation(block) {
  instances.get(block)?.reset();
}

export default function decorate(block) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) { previous.connect(); return; }
  previous?.disconnect();
  const doc = block.ownerDocument;
  const win = doc.defaultView;
  const owner = Symbol('Contact instance');
  let settings;
  let authoringError = false;
  try { settings = readSettings(block); } catch { authoringError = true; }
  function element(tag, name, text) {
    const node = doc.createElement(tag);
    node.className = `contact-information-${name}`;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const content = element('section', 'content');
  if (settings) {
    sequence += 1;
    const heading = element('h2', 'heading', settings.heading);
    heading.id = `contact-information-heading-${sequence}`;
    content.setAttribute('aria-labelledby', heading.id);
    const description = element('div', 'description');
    description.append(...settings.description);
    content.append(heading, description);
  }
  const status = element('p', 'status');
  status.setAttribute('role', 'status');
  const retry = element('button', 'retry', 'Retry loading contact fields');
  retry.type = 'button';
  retry.classList.add('ds-button', 'ds-button-outline');
  const form = element('form', 'form');
  form.noValidate = true;
  const legacyName = element('p', 'legacy-name');
  legacyName.hidden = true;
  const profileStatus = element('p', 'profile-status');
  profileStatus.setAttribute('role', 'status');
  profileStatus.hidden = true;
  content.append(status, retry, legacyName, profileStatus, form);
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
  let lastLegacyName;
  let registration;
  let dialDisplay;
  let dialFlag;
  let dialFallback;
  let dialCode;
  let disposePrefill;

  function updateCountries() {
    const values = store.getState().checkoutDetails.contact;
    const countries = locationService.peekCountries();
    handle?.update({
      runtime: {
        dialCountry: {
          options: countries?.map((country) => ({
            value: country.iso2, label: `${country.name} (${country.dialCode})`,
          })) ?? (values.dialCountry ? [{
            value: String(values.dialCountry), label: String(values.dialCountry),
          }] : []),
          disabled: !countries,
        },
      },
    });
    const selected = countries?.find((country) => country.iso2 === values.dialCountry);
    if (!dialDisplay) return;
    dialCode.textContent = selected?.dialCode ?? 'Code';
    dialFallback.textContent = selected?.iso2 ?? '';
    if (selected && dialFlag.getAttribute('src') !== selected.flagUrl) {
      dialFlag.hidden = false;
      dialFallback.hidden = true;
      dialFlag.src = selected.flagUrl;
    } else if (!selected) {
      dialFlag.hidden = true;
      dialFallback.hidden = false;
      dialFlag.removeAttribute('src');
    }
  }

  function validate(focus = false) {
    if (!schema || !handle || !connected) return null;
    const result = validateContactDetails(store.getState().checkoutDetails.contact, schema);
    const errors = Object.fromEntries(Object.entries(result.errors).filter(([id]) => (
      focus || touched.has(id)
    )));
    if (focus) schema.fields.forEach((field) => touched.add(field.id));
    handle.update({ errors });
    if (focus && !result.valid) Object.keys(result.errors).some((id) => handle.focusField(id));
    return result;
  }

  async function loadCountries() {
    const current = generation;
    block.dataset.contactStatus = 'loading';
    registration?.update('loading');
    status.textContent = 'Loading countries...';
    status.hidden = false;
    retry.hidden = true;
    try {
      await locationService.getCountries();
      if (!connected || !block.isConnected || current !== generation) return;
      updateCountries();
      validate();
      block.dataset.contactStatus = 'ready';
      registration?.update('ready');
      status.hidden = true;
      const route = readCommerceRoute(doc.location.href, readProductSource(doc));
      if (!disposePrefill && route.status === 'selected' && route.step === 'checkout') {
        disposePrefill = connectContactPrefill({
          document: doc,
          onStatus(message) {
            if (profileStatus.textContent !== message) profileStatus.textContent = message;
            profileStatus.hidden = !message;
          },
        });
      }
    } catch (error) {
      if (!connected || !block.isConnected || current !== generation) return;
      block.dataset.contactStatus = 'error';
      registration?.update('error');
      status.textContent = error instanceof LocationServiceError
        ? `${error.message} Your contact details have been kept.`
        : 'Country options could not be loaded. Your contact details have been kept. Please retry.';
      retry.textContent = 'Retry loading countries';
      retry.hidden = false;
    }
  }

  function groupPhone() {
    const dial = form.querySelector('[data-field-id="dialCountry"]');
    const mobile = form.querySelector('[data-field-id="mobile"]');
    if (dial?.nextElementSibling !== mobile) return;
    const group = element('div', 'phone');
    const spans = schema.fields.filter((field) => ['dialCountry', 'mobile'].includes(field.id))
      .reduce((sum, field) => sum + field.span, 0);
    group.style.setProperty('--form-span', String(Math.min(12, spans)));
    dial.before(group);
    group.append(dial, mobile);
    group.prepend(mobile.querySelector('label'));
    dial.querySelector('label').classList.add('ds-visually-hidden');
    dialDisplay = element('div', 'dial-display');
    dialDisplay.setAttribute('aria-hidden', 'true');
    dialFlag = element('img', 'dial-flag');
    dialFlag.alt = '';
    dialFlag.referrerPolicy = 'no-referrer';
    dialFlag.hidden = true;
    dialFallback = element('span', 'dial-fallback');
    dialCode = element('span', 'dial-code', 'Code');
    dialFlag.addEventListener('error', () => {
      dialFlag.hidden = true;
      dialFallback.hidden = false;
    }, { signal: events.signal });
    dialDisplay.append(dialFlag, dialFallback, dialCode);
    dial.querySelector('.generic-form-choices').append(dialDisplay);
  }
  async function load() {
    generation += 1;
    const current = generation;
    block.dataset.contactStatus = 'loading';
    registration?.update('loading');
    content.setAttribute('aria-busy', 'true');
    status.textContent = 'Loading contact fields...';
    status.hidden = false;
    retry.hidden = true;
    try {
      if (authoringError) throw new TypeError('Invalid authored Contact configuration.');
      const metadata = readProductSource(doc);
      if (metadata.count !== 1 || !isProductSource(metadata.value)) {
        throw new TypeError('Explicit catalogue source metadata is required.');
      }
      const source = store.resolveProductSourceSelection();
      if (!source.explicit || source.source !== metadata.value) throw new TypeError('Source conflict.');
      const loaded = await loadConfiguration(settings.fields, {
        optionProviders: dialCountryOptions,
      });
      if (!connected || !block.isConnected || current !== generation) return;
      store.initializeContactDetails(loaded, owner);
      schema = store.getContactSchema();
      handle?.destroy();
      form.replaceChildren();
      handle = mountFields(form, schema, {
        errorSummary: false,
        values: store.getState().checkoutDetails.contact,
        runtime: { dialCountry: { options: [], disabled: true } },
        onChange(id, value) { store.setContactDetails({ [id]: value }); },
      });
      groupPhone();
      unsubscribe?.();
      lastValues = null;
      unsubscribe = store.subscribe((snapshot) => {
        const values = snapshot.checkoutDetails.contact;
        const savedName = store.getLegacyContactName();
        if (!connected || !block.isConnected
          || (lastValues === values && savedName === lastLegacyName)) return;
        lastValues = snapshot.checkoutDetails.contact;
        lastLegacyName = savedName;
        legacyName.hidden = !savedName
          || !!(lastValues.firstName.trim() && lastValues.lastName.trim());
        legacyName.textContent = savedName
          ? `Previously entered name: ${savedName}. Please complete First Name and Last Name.` : '';
        handle.update({ values: lastValues });
        updateCountries();
        validate();
      });
      await loadCountries();
    } catch (error) {
      if (!connected || !block.isConnected || current !== generation) return;
      block.dataset.contactStatus = 'error';
      registration?.update('error');
      status.textContent = error instanceof TypeError && /Conflicting Contact/.test(error.message)
        ? 'Conflicting Contact configurations are active. Use the same configuration for each instance.'
        : 'Contact fields could not be loaded. Check the authored link, field configuration and source metadata, then retry.';
      retry.hidden = false;
    } finally {
      if (connected && current === generation) content.setAttribute('aria-busy', 'false');
    }
  }
  function disconnect() {
    if (!connected) return;
    connected = false;
    generation += 1;
    disposePrefill?.();
    disposePrefill = undefined;
    unsubscribe?.();
    observer?.disconnect();
    events?.abort();
    handle?.destroy();
    handle = null;
    store.releaseContactDetails(owner);
    registration?.dispose();
  }
  function connect() {
    if (connected) return;
    connected = true;
    events = new win.AbortController();
    const connection = events;
    const route = readCommerceRoute(doc.location.href, readProductSource(doc));
    if (route.status === 'selected' && route.step === 'checkout') {
      import('../../scripts/controllers/order-context.js').then(({ registerCheckoutSection }) => {
        if (connection.signal.aborted || !block.isConnected || !block.contains(content)) return;
        registration = registerCheckoutSection(block, 'contact', {
          reveal(errors) {
            schema?.fields.forEach((field) => touched.add(field.id));
            handle?.update({ errors });
          },
          focus(errors) { return Object.keys(errors).some((id) => handle?.focusField(id)); },
        });
        registration.update(block.dataset.contactStatus ?? 'loading');
      }).catch(() => {});
    }
    retry.addEventListener('click', () => (schema ? loadCountries() : load()), { signal: events.signal });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      validate(true);
    }, { signal: events.signal });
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
    store.resetContactDetails();
    legacyName.hidden = true;
    legacyName.textContent = '';
    handle?.update({ errors: {} });
  }
  instances.set(block, {
    content, connect, disconnect, validate, reset,
  });
  connect();
}
