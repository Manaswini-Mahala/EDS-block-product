import getAccountController from '../../scripts/controllers/account-controller.js';
import { authState, captureCustomerAccess } from '../../scripts/state/auth-state.js';
import getProtectedNavigation from '../../scripts/controllers/protected-navigation.js';
import loadConfiguration, { resolveConfigurationUrl } from '../../scripts/forms/loader.js';
import { mountFields } from '../../scripts/forms/renderer.js';
import { initializeValues } from '../../scripts/forms/validation.js';
import { addressOptionProviders } from '../../scripts/config/address-geography.js';
import {
  prepareAddressSchema, applyAddressPatch, loadAddressLocations, resolveAddressRuntime,
  resolveDeliveryAddressValues,
} from '../../scripts/checkout/address.js';
import {
  savedAddressLabels, savedAddressPolicy, savedAddressAuthoring,
} from '../../scripts/config/saved-addresses.js';
import {
  createSavedAddressSchema, validateSavedAddressForm, savedAddressInput, changedSavedAddressPatch,
  savedAddressDetailsValues,
} from '../../scripts/forms/saved-addresses.js';

/** @type {WeakMap<HTMLElement, {content: HTMLElement, destroy: () => void}>} */
const instances = new WeakMap();
let sequence = 0;

/** @template T @param {Promise<T>} promise @param {AbortSignal} signal @returns {Promise<T>} */
function editorWait(promise, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException('Editor retired.', 'AbortError'));
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** @param {HTMLElement} block */
export function readSavedAddressSettings(block) {
  /** @type {Record<string, string>} */
  const labels = { ...savedAddressLabels };
  const seen = new Set();
  let fields = '/data/forms/address-fields.json';
  Array.from(block.children).forEach((row) => {
    const cells = Array.from(row.children);
    const key = cells[0]?.textContent?.trim().toLowerCase() ?? '';
    const value = cells[1]?.textContent?.trim() ?? '';
    const setting = Object.entries(savedAddressAuthoring).find(([name]) => name === key);
    if (cells.length !== 2 || seen.has(key) || (!setting && !['schema version', 'fields'].includes(key))) {
      throw new TypeError(savedAddressLabels.authoring);
    }
    seen.add(key);
    if (key === 'schema version') {
      if (value !== '1') throw new TypeError(savedAddressLabels.authoring);
    } else if (key === 'fields') {
      const links = cells[1].querySelectorAll('a[href]');
      if (links.length !== 1) throw new TypeError(savedAddressLabels.authoring);
      fields = resolveConfigurationUrl(
        links[0].getAttribute('href') ?? '',
        block.ownerDocument.location.href,
      );
      const url = new URL(fields, block.ownerDocument.location.href);
      if (url.pathname !== '/data/forms/address-fields.json'
        || url.search || url.hash) {
        throw new TypeError(savedAddressLabels.authoring);
      }
    } else if (setting) {
      if (!value || Array.from(value).length > 200) {
        throw new TypeError(savedAddressLabels.authoring);
      }
      labels[setting[1]] = value;
    }
  });
  return { labels, fields };
}

/** @param {HTMLElement} block
 * @param {{controller?: import('../../scripts/models/account').AccountController,
 * state?: import('../../scripts/models/auth').AuthState,
 * navigation?: Pick<ReturnType<typeof getProtectedNavigation>, 'canAccess'>
 * & Partial<Pick<ReturnType<typeof getProtectedNavigation>, 'subscribe'>>,
 * loader?: typeof loadConfiguration, confirm?: (message: string) => boolean}} [dependencies] */
export default function decorate(block, dependencies = {}) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) return previous;
  previous?.destroy();
  const doc = block.ownerDocument;
  const view = doc.defaultView;
  if (!view) throw new TypeError('Saved Addresses requires a window.');
  const win = view;
  /** @type {ReturnType<typeof readSavedAddressSettings>} */
  let settings;
  try { settings = readSavedAddressSettings(block); } catch {
    const error = doc.createElement('p');
    error.setAttribute('role', 'alert'); error.textContent = savedAddressLabels.authoring;
    block.replaceChildren(error);
    return undefined;
  }
  const { labels } = settings;
  const controller = dependencies.controller ?? getAccountController(doc);
  const identity = dependencies.state ?? authState;
  const navigation = dependencies.navigation ?? getProtectedNavigation(doc);
  const loader = dependencies.loader ?? loadConfiguration;
  const confirm = dependencies.confirm ?? ((message) => win.confirm(message));
  const lifetime = new AbortController();
  let rowLifetime = new AbortController();
  let destroyed = false;
  let active = true;
  let scope = '';
  let generation = 0;
  let pending = false;
  let reading = false;
  let reviewRequired = false;
  let message = '';
  let confirmation = '';
  let editing = false;
  let editorLoading = false;
  let locationFailed = false;
  let submitted = false;
  let editingId = '';
  /** @type {import('../../scripts/models/forms').FormSchema | null} */
  let addressSchema = null;
  /** @type {import('../../scripts/models/forms').FormSchema | null} */
  let schema = null;
  /** @type {import('../../scripts/models/forms').FieldMount | null} */
  let mount = null;
  /** @type {import('../../scripts/models/forms').FormValues} */
  let values = {};
  /** @type {import('../../scripts/models/account').SavedAddress | null} */
  let baseline = null;
  /** @type {AbortController | null} */
  let editorWork = null;
  /** @type {AbortController | null} */
  let locations = null;
  /** @type {AbortController | null} */
  let departure = null;
  const dirty = new Set();
  let baselineRevision = -1;
  /** @template {keyof HTMLElementTagNameMap} T @param {T} tag
   * @param {string} [name] @param {string} [text] */
  function element(tag, name = '', text = '') {
    const node = doc.createElement(tag);
    node.className = name ? `saved-addresses-${name}` : '';
    node.textContent = text;
    return node;
  }
  /** @param {string} text @param {() => void} action @param {string} [icon]
   * @param {AbortSignal} [signal] */
  function button(text, action, icon = '', signal = lifetime.signal) {
    const node = element('button');
    node.type = 'button'; node.className = 'ds-button ds-button-outline';
    if (icon) {
      const image = element('span', `icon saved-addresses-icon-${icon}`);
      image.setAttribute('aria-hidden', 'true');
      node.prepend(image);
    }
    node.append(doc.createTextNode(text));
    node.addEventListener('click', action, { signal });
    return node;
  }
  const content = element('section', 'card');
  const header = element('div', 'header');
  const heading = element('h2', 'heading', labels.heading);
  sequence += 1;
  heading.id = `saved-addresses-heading-${sequence}`;
  content.setAttribute('aria-labelledby', heading.id);
  const status = element('p', 'status');
  status.setAttribute('role', 'status'); status.setAttribute('aria-atomic', 'true');
  const error = element('p', 'error');
  error.setAttribute('role', 'alert'); error.tabIndex = -1;
  const list = element('fieldset', 'list');
  const legend = element('legend', 'legend', labels.defaultSelection);
  list.append(legend);
  const rows = element('div', 'rows');
  list.append(rows);
  const form = element('form', 'form');
  form.noValidate = true;
  const fields = element('div', 'fields');
  const actions = element('div', 'actions');
  const save = element('button', 'save', labels.save);
  save.type = 'submit'; save.className = 'ds-button ds-button-primary';
  /** @type {() => void} */
  let render = () => {};

  function allowed() {
    return !destroyed && active && block.isConnected
      && !!captureCustomerAccess(identity) && navigation.canAccess();
  }
  function clearEditor() {
    editorWork?.abort(); locations?.abort(); departure?.abort();
    editorWork = null; locations = null; departure = null;
    mount?.destroy(); mount = null; fields.replaceChildren();
    values = {}; baseline = null; dirty.clear(); editingId = '';
    editing = false; editorLoading = false; submitted = false;
    locationFailed = false; baselineRevision = -1;
  }
  /** @param {number} current */
  function currentOwner(current) {
    return allowed() && generation === current;
  }
  function busy() {
    return pending || reading || controller.getSnapshot().pending.addresses;
  }
  function guardDeparture() {
    if (!editing || !dirty.size || !allowed()) { departure?.abort(); departure = null; return; }
    if (departure) return;
    departure = new AbortController();
    win.addEventListener('beforeunload', (event) => {
      if (!allowed() || !editing || !dirty.size) return;
      event.preventDefault(); event.returnValue = '';
    }, { signal: departure.signal });
    doc.addEventListener('click', (event) => {
      if (!allowed() || !editing || !dirty.size || event.defaultPrevented || event.button !== 0
        || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
        || !(event.target instanceof win.Element)) return;
      const link = event.target.closest('a[href]');
      if (!link || link.hasAttribute('download')
        || (link.getAttribute('target') && link.getAttribute('target') !== '_self')) return;
      const url = new URL(link.getAttribute('href') ?? '', doc.location.href);
      if (url.origin === doc.location.origin && url.pathname === doc.location.pathname
        && url.search === doc.location.search) return;
      if (!confirm(labels.discard)) {
        event.preventDefault(); event.stopImmediatePropagation();
      } else { departure?.abort(); departure = null; }
    }, { capture: true, signal: departure.signal });
  }
  function updateFields() {
    if (!mount || !schema || !addressSchema) return;
    const checked = validateSavedAddressForm(values, addressSchema, labels);
    const runtime = resolveAddressRuntime(addressSchema, values, locationFailed);
    mount.update({
      values,
      errors: submitted ? checked.errors : {},
      runtime: Object.fromEntries(schema.fields.map((field) => [field.id, {
        ...runtime[field.id],
        disabled: busy() || editorLoading || !scope
          || runtime[field.id]?.disabled === true,
      }])),
    });
    save.disabled = busy() || editorLoading || !scope || reviewRequired
      || !controller.getSnapshot().addressesView || (!dirty.size && !!editingId);
  }
  async function loadLocations() {
    locations?.abort();
    const work = new AbortController();
    locations = work;
    const current = generation;
    locationFailed = false;
    if (message === labels.locationError) message = '';
    try {
      await loadAddressLocations(values, () => {
        if (currentOwner(current) && locations === work) updateFields();
      }, { signal: work.signal });
    } catch {
      if (currentOwner(current) && locations === work && !work.signal.aborted) {
        locationFailed = true; message = labels.locationError;
      }
    } finally {
      if (currentOwner(current) && locations === work && !work.signal.aborted) render();
    }
  }
  /** @param {import('../../scripts/models/account').SavedAddress | null} address */
  async function openEditor(address) {
    if (!allowed() || busy() || editing || reviewRequired
      || !controller.getSnapshot().addressesView) return;
    clearEditor(); editing = true; editorLoading = true;
    editingId = address?.addressId ?? ''; baseline = address;
    confirmation = ''; message = '';
    const work = new AbortController();
    editorWork = work;
    const current = generation;
    render();
    try {
      if (!addressSchema) {
        addressSchema = prepareAddressSchema(await editorWait(loader(settings.fields, {
          schemaVersion: 1, optionProviders: addressOptionProviders,
        }), work.signal));
      }
      if (!currentOwner(current) || editorWork !== work || work.signal.aborted) return;
      schema = createSavedAddressSchema(addressSchema, labels.label);
      const restored = address
        ? await resolveDeliveryAddressValues(address.deliveryAddress, addressSchema, {
          signal: work.signal,
        }) : initializeValues(addressSchema);
      if (!currentOwner(current) || editorWork !== work || work.signal.aborted) return;
      values = {
        ...initializeValues(addressSchema), ...restored, savedAddressLabel: address?.label ?? '',
      };
      mount = mountFields(fields, schema, {
        values,
        onChange(id, value) {
          if (!editing || busy() || editorLoading || !allowed() || !addressSchema) return;
          const previousValues = values;
          values = id === 'savedAddressLabel' ? { ...values, [id]: value }
            : {
              ...applyAddressPatch(
                addressSchema,
                savedAddressDetailsValues(values),
                { [id]: value },
                false,
              ),
              savedAddressLabel: values.savedAddressLabel ?? '',
            };
          Object.entries(values).forEach(([key, entry]) => {
            if (previousValues[key] !== entry) dirty.add(key);
          });
          message = ''; render();
          if (id === 'country' || id === 'state') loadLocations();
        },
      });
      editorLoading = false; render(); mount.focusField('savedAddressLabel');
      loadLocations();
    } catch {
      if (currentOwner(current) && editorWork === work && !work.signal.aborted) {
        editorLoading = false; message = labels.locationError; render();
      }
    }
  }
  /** @param {boolean} [review] */
  async function load(review = false) {
    if (!allowed() || busy()) return;
    reading = true; message = '';
    const current = generation;
    render();
    const addresses = controller.loadAddresses();
    controller.loadProfile().catch(() => {}).finally(() => {
      if (currentOwner(current)) render();
    });
    let failed = false;
    try { await addresses; } catch { failed = true; }
    if (!currentOwner(current)) return;
    reading = false;
    if (failed) message = labels.unavailable;
    else if (review) {
      reviewRequired = false; clearEditor(); confirmation = ''; message = labels.reviewed;
    }
    render();
  }
  const add = button(labels.add, () => { openEditor(null); });
  /** @param {() => Promise<import('../../scripts/models/account').MutationResult>} execute */
  async function mutate(execute) {
    if (!allowed() || busy() || reviewRequired) return;
    pending = true; message = '';
    const current = generation;
    const authEpoch = identity.getIdentityEpoch();
    render();
    try {
      if (!currentOwner(current)) return;
      const result = await execute();
      if (!currentOwner(current)) {
        if (!destroyed && active && block.isConnected && result.outcome === 'committed'
          && result.failure?.code === 'ACCOUNT_SESSION_RECONCILIATION_FAILED'
          && identity.getSnapshot().status === 'unavailable'
          && generation === current + 1
          && identity.getIdentityEpoch() > authEpoch
          && identity.getIdentityEpoch() <= authEpoch + 2) {
          message = labels.committed; render();
        }
        return;
      }
      if (result.outcome === 'committed') {
        clearEditor(); confirmation = '';
        message = result.refresh === 'succeeded' ? labels.saved : labels.committed;
      } else if (result.outcome === 'uncertain') {
        reviewRequired = true; message = labels.uncertain;
      } else message = labels.rejected;
    } catch {
      if (currentOwner(current)) { reviewRequired = true; message = labels.uncertain; }
    } finally {
      if (currentOwner(current)) {
        pending = false; render();
        if (!error.hidden) error.focus();
        else if (!editing) add.focus();
      }
    }
  }
  const cancel = button(labels.cancel, () => {
    if (pending) return;
    clearEditor(); message = ''; render(); add.focus();
  });
  const retry = button(labels.retry, () => {
    if (editing && !mount && !reviewRequired) {
      const address = baseline;
      clearEditor(); openEditor(address);
    } else if (locationFailed && !reviewRequired) loadLocations();
    else load(reviewRequired);
  });
  actions.append(cancel, save); form.append(fields, actions);
  header.append(heading, add); content.append(header, status, error, list, form, retry);
  block.replaceChildren(content);

  /** @param {import('../../scripts/models/account').SavedAddress} address
   * @param {string | null} mobile */
  function addressRow(address, mobile) {
    const row = element('article', 'row');
    row.classList.toggle('saved-addresses-default', address.isDefault);
    const title = element('h3', 'title', address.label);
    const icon = element('span', 'icon saved-addresses-icon-location');
    icon.setAttribute('aria-hidden', 'true');
    const iconBox = element('span', 'location');
    iconBox.setAttribute('aria-hidden', 'true'); iconBox.append(icon);
    if (address.isDefault) title.append(element('span', 'badge', labels.default));
    const detail = element('p', 'detail');
    const dto = address.deliveryAddress;
    const lines = [dto.line1, dto.line2, dto.city, dto.region, dto.postalCode, dto.countryCode];
    detail.textContent = lines
      .filter(Boolean).join(', ');
    const controls = element('div', 'row-actions');
    const selection = element('label', 'selection');
    const radio = element('input');
    radio.type = 'radio'; radio.name = `${heading.id}-default`;
    radio.checked = address.isDefault;
    radio.disabled = busy() || editing || reviewRequired;
    radio.addEventListener('change', () => {
      if (radio.checked && !editing && controller.getSnapshot().addressesView
        ?.some((entry) => entry.addressId === address.addressId && !entry.isDefault)) {
        mutate(() => controller.setDefault(address.addressId));
      }
    }, { signal: rowLifetime.signal });
    const selectionText = element('span', 'selection-text', `${labels.defaultSelection}: ${address.label}`);
    selection.append(radio, selectionText);
    const edit = button(labels.edit, () => { openEditor(address); }, 'edit', rowLifetime.signal);
    const remove = button(labels.delete, () => {
      if (!allowed() || busy() || editing || reviewRequired) return;
      confirmation = address.addressId; render();
    }, 'trash', rowLifetime.signal);
    edit.setAttribute('aria-label', `${labels.edit}: ${address.label}`);
    remove.setAttribute('aria-label', `${labels.delete}: ${address.label}`);
    edit.disabled = busy() || editing || reviewRequired;
    remove.disabled = edit.disabled;
    const leading = element('div', 'leading');
    leading.append(selection, iconBox);
    const summary = element('div', 'summary');
    summary.append(title, detail);
    if (mobile) summary.append(element('p', 'phone', mobile));
    controls.append(edit, remove);
    row.append(leading, summary, controls);
    if (confirmation === address.addressId) {
      const question = element('div', 'confirmation');
      question.append(element('p', '', labels.deleteQuestion));
      const yes = button(labels.confirmDelete, () => {
        if (!editing && controller.getSnapshot().addressesView
          ?.some((entry) => entry.addressId === address.addressId)) {
          mutate(() => controller.deleteAddress(address.addressId));
        }
      }, '', rowLifetime.signal);
      const no = button(labels.cancelDelete, () => {
        confirmation = ''; render();
      }, '', rowLifetime.signal);
      yes.disabled = busy() || reviewRequired; no.disabled = busy();
      question.append(yes, no); row.append(question);
    }
    return row;
  }
  /** @param {import('../../scripts/models/account').SavedAddress} latest
   * @param {number} revision */
  async function mergeBaseline(latest, revision) {
    if (!addressSchema || !editorWork || baselineRevision === revision) return;
    baselineRevision = revision;
    const work = editorWork;
    const current = generation;
    try {
      const restored = await resolveDeliveryAddressValues(latest.deliveryAddress, addressSchema, {
        signal: work.signal,
      });
      if (!currentOwner(current) || editorWork !== work || baselineRevision !== revision) return;
      values = {
        ...values,
        ...Object.fromEntries(Object.entries({ ...restored, savedAddressLabel: latest.label })
          .filter(([key]) => !dirty.has(key))),
      };
      baseline = latest; updateFields();
    } catch {
      if (currentOwner(current) && editorWork === work) {
        locationFailed = true; message = labels.locationError; render();
      }
    }
  }
  render = () => {
    if (destroyed) return;
    const snapshot = controller.getSnapshot();
    const nextScope = allowed() && snapshot.owner
      ? `${snapshot.owner.customerId}:${snapshot.owner.authEpoch}:${snapshot.owner.generation}` : '';
    if (scope !== nextScope) {
      generation += 1; scope = nextScope; pending = false; reading = false;
      reviewRequired = false; confirmation = ''; message = ''; clearEditor();
    }
    const addresses = scope ? snapshot.addressesView : null;
    const latest = addresses?.find((address) => address.addressId === editingId);
    if (editingId && addresses && !latest && !pending) clearEditor();
    else if (latest && mount && !pending) mergeBaseline(latest, snapshot.revision);
    const focused = doc.activeElement;
    const focusRow = focused?.closest('.saved-addresses-row');
    const rowIndex = focusRow ? Array.from(rows.children).indexOf(focusRow) : -1;
    const controlIndex = focusRow && focused
      ? Array.from(focusRow.querySelectorAll('button, input')).indexOf(focused) : -1;
    rowLifetime.abort(); rowLifetime = new AbortController();
    rows.replaceChildren(...(addresses ?? []).map((address) => (
      addressRow(address, scope ? snapshot.profileView?.mobile ?? null : null)
    )));
    if (rowIndex >= 0 && controlIndex >= 0 && allowed()) {
      const next = rows.children[rowIndex]?.querySelectorAll('button, input')[controlIndex];
      if (next instanceof win.HTMLElement) next.focus();
    }
    list.hidden = !addresses?.length;
    form.hidden = !scope || !editing;
    add.hidden = !scope || editing;
    add.disabled = busy() || reviewRequired || !addresses
      || addresses.length >= savedAddressPolicy.maximumAddresses;
    cancel.disabled = pending;
    content.setAttribute('aria-busy', String(busy() || editorLoading));
    updateFields();
    const success = [labels.saved, labels.committed, labels.reviewed].includes(message);
    error.textContent = success ? '' : message || (scope && snapshot.addresses.status === 'error'
      ? labels.unavailable : '');
    error.hidden = !error.textContent;
    let feedback = '';
    if (success) feedback = message;
    else if (!scope) feedback = labels.checking;
    else if (editorLoading) feedback = labels.fieldsLoading;
    else if (reading || snapshot.addresses.status === 'loading') feedback = labels.loading;
    else if (addresses?.length === 0) feedback = labels.empty;
    else if (addresses && addresses.length >= savedAddressPolicy.maximumAddresses) {
      feedback = labels.limit;
    } else if (snapshot.profile.status === 'error') feedback = labels.profileUnavailable;
    status.textContent = feedback;
    status.hidden = !status.textContent;
    retry.textContent = reviewRequired ? labels.review : labels.retry;
    retry.hidden = !scope || busy() || (!reviewRequired && !locationFailed
      && !(editing && !mount) && snapshot.addresses.status !== 'error'
      && snapshot.profile.status !== 'error');
    guardDeparture();
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const snapshot = controller.getSnapshot();
    if (!allowed() || busy() || reviewRequired || !editing || editorLoading
      || !addressSchema || !mount || !snapshot.addressesView) return;
    submitted = true;
    const checked = validateSavedAddressForm(values, addressSchema, labels);
    if (!checked.valid) {
      render(); Object.keys(checked.errors).some((id) => mount?.focusField(id)); return;
    }
    const latest = snapshot.addressesView.find((address) => address.addressId === editingId);
    if (editingId) {
      if (!latest || latest !== baseline) { render(); return; }
      const patch = changedSavedAddressPatch(values, latest);
      if (patch) mutate(() => controller.updateAddress(latest.addressId, patch));
    } else if (snapshot.addressesView.length < savedAddressPolicy.maximumAddresses) {
      const input = savedAddressInput(values);
      mutate(() => controller.createAddress(input));
    }
  }, { signal: lifetime.signal });
  function synchronize() {
    render();
    const snapshot = controller.getSnapshot();
    if (scope && !busy() && (snapshot.addresses.status === 'idle'
      || snapshot.profile.status === 'idle')) load();
  }
  const offAccount = controller.subscribe(synchronize);
  const offIdentity = identity.subscribe(synchronize);
  const offNavigation = navigation.subscribe?.(synchronize);
  win.addEventListener('pagehide', () => {
    active = false; render();
  }, { signal: lifetime.signal });
  win.addEventListener('pageshow', () => { active = true; synchronize(); }, { signal: lifetime.signal });
  let disconnect = () => {};
  function destroy() {
    if (destroyed) return;
    destroyed = true; generation += 1; scope = ''; confirmation = ''; message = '';
    clearEditor(); rows.replaceChildren(); lifetime.abort(); rowLifetime.abort();
    disconnect(); offAccount(); offIdentity(); offNavigation?.(); content.remove();
    instances.delete(block);
  }
  const observer = new win.MutationObserver(() => {
    if (!block.isConnected || !block.contains(content)) destroy();
  });
  disconnect = () => observer.disconnect();
  observer.observe(doc.body, { childList: true, subtree: true });
  const instance = { content, destroy };
  instances.set(block, instance);
  synchronize();
  return instance;
}
