/* eslint no-use-before-define: ["error", { "functions": false }] */
import getAccountController from '../../scripts/controllers/account-controller.js';
import { authState, captureCustomerAccess } from '../../scripts/state/auth-state.js';
import getProtectedNavigation from '../../scripts/controllers/protected-navigation.js';
import { mountFields } from '../../scripts/forms/renderer.js';
import { profileLabels, createProfileSchema } from '../../scripts/config/profile-forms.js';
import { profileFormValues, validateProfileForm, changedProfilePatch } from '../../scripts/forms/profile.js';

/** @type {WeakMap<HTMLElement, {content: HTMLElement, destroy: () => void}>} */
const instances = new WeakMap();
const authored = Object.freeze({
  'card heading': 'heading',
  'full name label': 'fullName',
  'mobile label': 'mobile',
  'email label': 'email',
  'dob label': 'dateOfBirth',
  'edit label': 'edit',
  'save label': 'save',
  'cancel label': 'cancel',
});
/** @param {HTMLElement} block */
export function readProfileSettings(block) {
  /** @type {Record<string, string>} */
  const labels = { ...profileLabels };
  const seen = new Set();
  Array.from(block.children).forEach((row) => {
    const cells = Array.from(row.children);
    const key = cells[0]?.textContent?.trim().toLowerCase();
    const value = cells[1]?.textContent?.trim();
    if (cells.length !== 2 || !key || !Object.hasOwn(authored, key) || seen.has(key)
      || !value || value.length > 200) throw new TypeError(profileLabels.authoring);
    seen.add(key);
    labels[authored[/** @type {keyof typeof authored} */ (key)]] = value;
  });
  return labels;
}
/** @param {HTMLElement} block
 * @param {{controller?: import('../../scripts/models/account').AccountController,
 * state?: import('../../scripts/models/auth').AuthState,
 * navigation?: Pick<ReturnType<typeof getProtectedNavigation>, 'canAccess'>
 * & Partial<Pick<ReturnType<typeof getProtectedNavigation>, 'subscribe'>>,
 * confirm?: (message: string) => boolean}} [dependencies] */
export default function decorate(block, dependencies = {}) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) return previous;
  previous?.destroy();
  const doc = block.ownerDocument;
  const view = doc.defaultView;
  if (!view) throw new TypeError('Profile requires a document window.');
  const win = view;
  /** @type {Record<string, string>} */
  let labels;
  try { labels = readProfileSettings(block); } catch {
    const error = doc.createElement('p');
    error.setAttribute('role', 'alert');
    error.textContent = profileLabels.authoring;
    block.replaceChildren(error);
    return undefined;
  }
  const controller = dependencies.controller ?? getAccountController(doc);
  const identity = dependencies.state ?? authState;
  const navigation = dependencies.navigation ?? getProtectedNavigation(doc);
  const confirm = dependencies.confirm ?? ((message) => win.confirm(message));
  const schema = createProfileSchema(labels);
  /** @type {Record<string, string>} */
  const instructions = { mobile: labels.mobileHelp, dateOfBirth: labels.dateHelp };
  const lifetime = new AbortController();
  let destroyed = false;
  let generation = 0;
  let editing = false;
  let pending = false;
  let reading = false;
  let reviewRequired = false;
  let submitted = false;
  let message = '';
  let scope = '';
  let active = true;
  /** @type {import('../../scripts/models/account').AccountProfile | null} */
  let baseline = null;
  /** @type {import('../../scripts/models/forms').FormValues} */
  let values = {
    fullName: '', mobile: '', email: '', dateOfBirth: '',
  };
  const dirtyFields = new Set();
  /** @type {AbortController | null} */
  let departure = null;
  /** @template {keyof HTMLElementTagNameMap} T @param {T} tag @param {string} [className] */
  function element(tag, className = '') {
    const node = doc.createElement(tag);
    node.className = className;
    return node;
  }
  const content = element('section', 'user-profile-card');
  const header = element('div', 'user-profile-header');
  const heading = element('h2');
  const icon = element('span', 'user-profile-icon user-profile-icon-user');
  icon.setAttribute('aria-hidden', 'true');
  heading.append(icon, doc.createTextNode(labels.heading));
  const edit = element('button', 'ds-button ds-button-outline');
  edit.type = 'button';
  const editIcon = element('span', 'user-profile-icon user-profile-icon-edit');
  editIcon.setAttribute('aria-hidden', 'true');
  edit.append(editIcon, doc.createTextNode(labels.edit));
  header.append(heading, edit);
  const status = element('p', 'user-profile-status');
  status.setAttribute('role', 'status'); status.setAttribute('aria-atomic', 'true');
  const error = element('p', 'user-profile-error');
  error.setAttribute('role', 'alert'); error.tabIndex = -1;
  const form = element('form');
  form.noValidate = true;
  const fields = element('div', 'user-profile-fields');
  const mount = mountFields(fields, schema, {
    values,
    onChange(id, value) {
      if (!editing || pending || id === 'email') return;
      values = { ...values, [id]: value };
      const initial = baseline ? profileFormValues(baseline) : null;
      const unchanged = initial && Object.entries(initial)
        .some(([key, entry]) => key === id && entry === value);
      if (unchanged) dirtyFields.delete(id);
      else dirtyFields.add(id);
      message = ''; render();
    },
  });
  const actions = element('div', 'user-profile-actions');
  const cancel = element('button', 'ds-button ds-button-outline');
  cancel.type = 'button'; cancel.textContent = labels.cancel;
  const save = element('button', 'ds-button ds-button-primary');
  save.type = 'submit'; save.textContent = labels.save;
  actions.append(cancel, save);
  form.append(fields, actions);
  const retry = element('button', 'ds-button ds-button-outline');
  retry.type = 'button'; retry.textContent = labels.retry;
  content.append(header, status, error, form, retry);
  block.replaceChildren(content);
  function allowed() {
    return active && !!captureCustomerAccess(identity) && navigation.canAccess();
  }
  function clearDraft() {
    editing = false; baseline = null; dirtyFields.clear(); submitted = false;
    reviewRequired = false;
    values = {
      fullName: '', mobile: '', email: '', dateOfBirth: '',
    };
    departure?.abort(); departure = null;
    mount.update({ values, errors: {} });
  }
  function isDirty() {
    if (!editing || !baseline) return false;
    return Object.entries(profileFormValues(baseline)).some(([key, value]) => (
      key !== 'email' && values[key] !== value
    ));
  }
  function guardDeparture() {
    if (!isDirty() || !allowed()) { departure?.abort(); departure = null; return; }
    if (departure) return;
    departure = new AbortController();
    const guard = departure;
    win.addEventListener('beforeunload', (event) => {
      if (guard.signal.aborted || !isDirty() || !allowed()) return;
      event.preventDefault(); event.returnValue = '';
    }, { signal: departure.signal });
    doc.addEventListener('click', (event) => {
      if (guard.signal.aborted || !isDirty() || !allowed()
        || event.defaultPrevented || event.button !== 0
        || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
        || !(event.target instanceof win.Element)) return;
      const link = event.target.closest('a[href]');
      if (!link || link.hasAttribute('download') || (link.getAttribute('target')
        && link.getAttribute('target') !== '_self')) return;
      const url = new URL(link.getAttribute('href') ?? '', doc.location.href);
      if (url.origin === doc.location.origin && url.pathname === doc.location.pathname
        && url.search === doc.location.search) return;
      if (!confirm(labels.discard)) {
        event.preventDefault(); event.stopImmediatePropagation();
      } else { departure?.abort(); departure = null; }
    }, { capture: true, signal: departure.signal });
  }
  function render() {
    if (destroyed) return;
    const snapshot = controller.getSnapshot();
    const nextScope = allowed() && snapshot.owner
      ? `${snapshot.owner.customerId}:${snapshot.owner.authEpoch}:${snapshot.owner.generation}` : '';
    if (scope !== nextScope) {
      generation += 1; scope = nextScope; pending = false; reading = false;
      message = ''; clearDraft();
    }
    const profile = scope ? snapshot.profileView : null;
    if (profile) {
      const latest = profileFormValues(profile);
      if (!editing) values = latest;
      else {
        values = {
          ...values,
          ...Object.fromEntries(Object.entries(latest)
            .filter(([key]) => key === 'email' || !dirtyFields.has(key))),
        };
      }
      baseline = profile;
    }
    const mutating = pending || snapshot.pending.profile;
    content.setAttribute('aria-busy', String(mutating || reading));
    form.hidden = !scope || (!profile && !editing);
    edit.hidden = !profile || editing;
    edit.disabled = mutating || reading;
    actions.hidden = !editing;
    cancel.disabled = pending;
    const checked = validateProfileForm(values, Date.now(), labels);
    mount.update({
      values,
      errors: submitted ? checked.errors : {},
      runtime:
      Object.fromEntries(schema.fields.map((field) => [field.id, {
        disabled: mutating || !scope,
        readOnly: !editing || field.id === 'email',
        ...(editing && Object.hasOwn(instructions, field.id)
          ? { help: instructions[field.id] } : {}),
      }])),
    });
    let changed = isDirty();
    if (checked.valid && baseline) changed = changedProfilePatch(values, baseline) !== null;
    save.disabled = mutating || reading || reviewRequired || !changed;
    save.textContent = pending ? labels.saving : labels.save;
    retry.hidden = !scope || pending || reading
      || (!reviewRequired && snapshot.profile.status !== 'error');
    retry.textContent = reviewRequired ? labels.review : labels.retry;
    error.textContent = message || (scope && snapshot.profile.status === 'error'
      ? labels.unavailable : '');
    error.hidden = !error.textContent || message === labels.saved || message === labels.reviewed;
    let feedback = '';
    if (message === labels.saved || message === labels.reviewed) feedback = message;
    else if (!scope) {
      feedback = identity.getSnapshot().status === 'unavailable'
        ? labels.unavailable : labels.checking;
    } else if (reading || snapshot.profile.status === 'loading') feedback = labels.loading;
    else if (!profile && !editing && snapshot.profile.status === 'ready') feedback = labels.empty;
    status.textContent = feedback;
    status.hidden = !status.textContent;
    guardDeparture();
  }
  function load(review = false) {
    if (destroyed || reading || pending || !allowed()) return;
    reading = true; message = '';
    const current = generation;
    render();
    controller.loadProfile().then(() => {
      if (destroyed || generation !== current) return;
      if (review) { reviewRequired = false; message = labels.reviewed; }
    }).catch(() => {
      if (!destroyed && generation === current) message = labels.unavailable;
    }).finally(() => {
      if (!destroyed && generation === current) { reading = false; render(); }
    });
  }
  edit.addEventListener('click', () => {
    const profile = controller.getSnapshot().profileView;
    if (!allowed() || !profile || pending || reading) return;
    baseline = profile; values = profileFormValues(profile); dirtyFields.clear();
    editing = true; message = ''; submitted = false; render(); mount.focusField('fullName');
  }, { signal: lifetime.signal });
  cancel.addEventListener('click', () => {
    if (pending) return;
    clearDraft(); message = ''; render(); edit.focus();
  }, { signal: lifetime.signal });
  retry.addEventListener('click', () => load(reviewRequired), { signal: lifetime.signal });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!editing || pending || controller.getSnapshot().pending.profile
      || reading || reviewRequired || !baseline || !allowed()) return;
    submitted = true;
    const checked = validateProfileForm(values, Date.now(), labels);
    if (!checked.valid) { render(); Object.keys(checked.errors).some(mount.focusField); return; }
    const patch = changedProfilePatch(values, baseline);
    if (!patch) return;
    pending = true; message = ''; const current = generation;
    const authEpoch = identity.getIdentityEpoch();
    render();
    Promise.resolve().then(() => {
      if (destroyed || generation !== current || !allowed()) return null;
      return controller.updateProfile(patch);
    }).then((result) => {
      if (destroyed || !result) return;
      if (generation !== current) {
        if (active && result.outcome === 'committed'
          && result.failure?.code === 'ACCOUNT_SESSION_RECONCILIATION_FAILED'
          && identity.getSnapshot().status === 'unavailable'
          && identity.getIdentityEpoch() === authEpoch + 1) {
          message = labels.committed; render();
        }
        return;
      }
      if (result.outcome === 'committed') {
        clearDraft(); message = result.refresh === 'succeeded' ? labels.saved : labels.committed;
      } else if (result.outcome === 'uncertain') {
        reviewRequired = true; message = labels.uncertain;
      } else message = labels.rejected;
    }).catch(() => {
      if (!destroyed && generation === current) {
        reviewRequired = true; message = labels.uncertain;
      }
    })
      .finally(() => {
        if (!destroyed && generation === current) {
          pending = false; render();
          if (!error.hidden) error.focus();
          else if (!editing) edit.focus();
        }
      });
  }, { signal: lifetime.signal });
  const offAccount = controller.subscribe(() => {
    render();
    if (scope && controller.getSnapshot().profile.status === 'idle') load();
  });
  const offIdentity = identity.subscribe(render);
  const offNavigation = navigation.subscribe?.(() => {
    render();
    if (scope && controller.getSnapshot().profile.status === 'idle') load();
  });
  win.addEventListener('pagehide', () => {
    active = false; generation += 1; scope = ''; pending = false; reading = false;
    clearDraft(); form.hidden = true; edit.hidden = true;
  }, { signal: lifetime.signal });
  win.addEventListener('pageshow', () => {
    active = true; render(); if (scope) load();
  }, { signal: lifetime.signal });
  const observer = new win.MutationObserver(() => {
    if (!block.isConnected || !block.contains(content)) destroy();
  });
  observer.observe(doc.body, { childList: true, subtree: true });
  function destroy() {
    if (destroyed) return;
    destroyed = true; generation += 1; clearDraft(); lifetime.abort();
    observer.disconnect(); offAccount(); offIdentity(); offNavigation?.();
    mount.destroy(); content.remove();
    instances.delete(block);
  }
  const instance = { content, destroy };
  instances.set(block, instance);
  render();
  return instance;
}
