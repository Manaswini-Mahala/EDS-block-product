/* eslint no-use-before-define: ["error", { "functions": false }] */
import { normalizeConfiguration } from './schema.js';
import { initializeValues, isRecord, visibleFields } from './validation.js';
import normalizeFieldRuntime from './runtime.js';
import { PASSWORD_TOGGLE_LABELS } from '../constants/form-constants.js';

/** @typedef {import('../models/forms').FormSchema} FormSchema */
/** @typedef {import('../models/forms').FormField} FormField */
/** @typedef {import('../models/forms').FormErrors} FormErrors */
/** @typedef {import('../models/forms').FieldMount} FieldMount */
/** @typedef {import('../models/forms').MountOptions} MountOptions */
/** @typedef {HTMLInputElement | HTMLSelectElement} Control */
/** @typedef {{field: FormField, wrapper: HTMLElement, controls: Control[],
 * choices: HTMLElement, error: HTMLElement, errorItem: HTMLLIElement,
 * errorLink: HTMLAnchorElement, help: HTMLElement, optionKey: string,
 * events: AbortController, toggle: HTMLButtonElement | null}} FieldView */

/** @type {WeakMap<HTMLElement, {schema: FormSchema, content: HTMLElement, api: FieldMount,
 * setChange: (callback: MountOptions['onChange']) => void}>} */
const mounts = new WeakMap();
let sequence = 0;

/** @param {HTMLElement} root @param {FormSchema} source @param {MountOptions} options
 * @returns {FieldMount} */
export function mountFields(root, source, options) {
  if (typeof options.onChange !== 'function') throw new TypeError('An external change handler is required.');
  const previous = mounts.get(root);
  if (previous?.schema === source && previous.content.parentElement === root) {
    previous.api.update(options);
    previous.setChange(options.onChange);
    return previous.api;
  }
  const schema = normalizeConfiguration(source, options.optionProviders);
  const toggleLabels = options.passwordToggleLabels ?? PASSWORD_TOGGLE_LABELS;
  if (!toggleLabels.show?.trim() || !toggleLabels.hide?.trim()) {
    throw new TypeError('Password visibility labels are required.');
  }
  let values = initializeValues(schema, options.values);
  let errors = readErrors(options.errors ?? {}, schema);
  let runtime = normalizeFieldRuntime(schema, options.runtime);
  previous?.api.destroy();
  let currentSchema = schema;
  let { onChange } = options;
  let destroyed = false;
  const doc = root.ownerDocument;
  const lifetime = new AbortController();
  sequence += 1;
  const prefix = `generic-form-${sequence}`;
  /** @template {keyof HTMLElementTagNameMap} Tag
   * @param {Tag} tag @param {string} className @param {string} [text] */
  function element(tag, className, text) {
    const node = doc.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const content = element('div', 'generic-form');
  const summary = element('div', 'generic-form-error-summary');
  summary.tabIndex = -1;
  summary.setAttribute('role', 'region');
  const heading = element('h3', 'generic-form-error-heading', 'Check these fields');
  heading.id = `${prefix}-errors`;
  summary.setAttribute('aria-labelledby', heading.id);
  const errorList = element('ul', 'generic-form-error-list');
  summary.append(heading, errorList);
  const announcement = element('p', 'ds-visually-hidden');
  announcement.setAttribute('role', 'status');
  announcement.setAttribute('aria-atomic', 'true');
  const fields = element('div', 'generic-form-fields');
  if (options.errorSummary !== false) content.append(summary);
  content.append(announcement, fields);
  /** @type {Map<string, FieldView>} */
  const views = new Map();
  let lastAnnouncement = '';

  /** @param {string} id */
  function focusField(id) {
    if (destroyed || !root.isConnected) return false;
    const view = views.get(id);
    if (!view || view.wrapper.hidden) return false;
    const control = view.controls.find((item) => item.type === 'radio' && isInput(item) && item.checked)
      ?? view.controls[0];
    if (!control || control.disabled) return false;
    control.focus();
    return doc.activeElement === control;
  }

  /** @param {FieldView} view @param {Control} control */
  function listen(view, control) {
    const eventName = ['text', 'email', 'tel', 'password'].includes(view.field.type) ? 'input' : 'change';
    control.addEventListener(eventName, () => {
      if (destroyed || !root.isConnected || control.disabled
        || (isInput(control) && control.readOnly)) return;
      if (view.field.type === 'radio'
        && isInput(control) && !control.checked) return;
      const value = view.field.type === 'checkbox'
        ? /** @type {HTMLInputElement} */ (control).checked : control.value;
      values = Object.freeze({ ...values, [view.field.id]: value });
      render();
      onChange(view.field.id, value);
    }, { signal: view.events.signal });
  }

  /** @param {FieldView} view */
  function renderOptions(view) {
    const { field } = view;
    if (!field.optionsRef) return;
    const choices = runtime[field.id]?.options ?? currentSchema.optionSets[field.optionsRef];
    const key = JSON.stringify(choices);
    if (view.optionKey === key) return;
    view.optionKey = key;
    const focused = view.controls.find((control) => doc.activeElement === control);
    const focusedValue = focused?.value;
    if (field.type === 'select') {
      const select = /** @type {HTMLSelectElement} */ (view.controls[0]);
      const placeholder = element('option', '', field.placeholder ?? 'Select an option');
      placeholder.value = '';
      select.replaceChildren(placeholder, ...choices.map((choice) => {
        const option = element('option', '', choice.label);
        option.value = choice.value;
        return option;
      }));
      return;
    }
    view.events.abort();
    view.events = new AbortController();
    view.controls = [];
    view.choices.replaceChildren(...choices.map((choice, index) => {
      const label = element('label', 'generic-form-choice');
      const input = element('input', 'ds-checkbox');
      input.type = 'radio';
      input.name = `${prefix}-${field.id}`;
      input.id = `${prefix}-${field.id}-${index}`;
      input.value = choice.value;
      input.required = field.required;
      label.htmlFor = input.id;
      label.append(input, element('span', 'generic-form-choice-label', choice.label));
      view.controls.push(input);
      listen(view, input);
      return label;
    }));
    if (focused && root.isConnected) {
      view.controls.find((control) => control.value === focusedValue)?.focus();
    }
  }

  currentSchema.fields.forEach((field) => {
    const radio = field.type === 'radio';
    const wrapper = element(radio ? 'fieldset' : 'div', 'generic-form-field');
    wrapper.dataset.fieldId = field.id;
    wrapper.style.setProperty('--form-span', String(field.span));
    const label = element(radio ? 'legend' : 'label', 'ds-label', field.label);
    if (field.required) {
      const required = element('span', 'generic-form-required', ' *');
      required.setAttribute('aria-hidden', 'true');
      label.append(required);
    }
    const choices = element('div', 'generic-form-choices');
    const error = element('p', 'generic-form-error');
    error.id = `${prefix}-${field.id}-error`;
    const help = element('p', 'generic-form-help', field.help ?? '');
    help.id = `${prefix}-${field.id}-help`;
    help.hidden = !field.help;
    const errorItem = element('li', 'generic-form-error-item');
    const errorLink = element('a', 'generic-form-error-link');
    errorLink.href = `#${prefix}-${field.id}${radio ? '-0' : ''}`;
    errorItem.append(errorLink);
    errorList.append(errorItem);
    const view = {
      field,
      wrapper,
      controls: /** @type {Control[]} */ ([]),
      choices,
      error,
      errorItem,
      errorLink,
      help,
      optionKey: '',
      events: new AbortController(),
      toggle: /** @type {HTMLButtonElement | null} */ (null),
    };
    views.set(field.id, view);
    errorLink.addEventListener('click', (event) => {
      event.preventDefault();
      focusField(field.id);
    }, { signal: lifetime.signal });
    if (!radio) {
      const control = field.type === 'select'
        ? element('select', 'ds-control') : element('input', field.type === 'checkbox' ? 'ds-checkbox' : 'ds-control');
      if (isInput(control)) {
        control.type = field.type;
        if (field.placeholder !== undefined) control.placeholder = field.placeholder;
        if (field.minLength !== undefined) control.minLength = field.minLength;
        if (field.maxLength !== undefined) control.maxLength = field.maxLength;
      }
      control.id = `${prefix}-${field.id}`;
      control.name = `${prefix}-${field.id}`;
      control.required = field.required;
      if (field.autocomplete) control.setAttribute('autocomplete', field.autocomplete);
      label.setAttribute('for', control.id);
      view.controls.push(control);
      listen(view, control);
      if (field.type === 'checkbox') {
        const row = element('div', 'generic-form-checkbox-row');
        row.append(control, label);
        choices.append(row);
        wrapper.append(choices, help, error);
      } else {
        choices.append(control);
        if (field.type === 'password') {
          choices.classList.add('generic-form-password');
          const toggle = element('button', 'generic-form-password-toggle', `${toggleLabels.show} ${field.label}`);
          toggle.type = 'button';
          toggle.setAttribute('aria-controls', control.id);
          toggle.addEventListener('click', () => {
            if (control.disabled || destroyed || !isInput(control)) return;
            const { selectionStart, selectionEnd } = control;
            control.type = control.type === 'password' ? 'text' : 'password';
            toggle.textContent = `${control.type === 'password' ? toggleLabels.show : toggleLabels.hide} ${field.label}`;
            toggle.dataset.visible = String(control.type === 'text');
            if (selectionStart !== null && selectionEnd !== null) {
              control.setSelectionRange(selectionStart, selectionEnd);
            }
          }, { signal: lifetime.signal });
          view.toggle = toggle;
          choices.append(toggle);
        }
        wrapper.append(label, choices, help, error);
      }
    } else {
      wrapper.append(label, choices, help, error);
    }
    fields.append(wrapper);
  });

  function render() {
    const visible = new Set(visibleFields(currentSchema, values).map((field) => field.id));
    /** @type {string[]} */
    const messages = [];
    /** @type {string | undefined} */
    let refocus;
    views.forEach((view, id) => {
      const active = visible.has(id);
      if (!active && view.controls.some((control) => doc.activeElement === control)) {
        refocus = view.field.visibleWhen?.field;
      }
      view.wrapper.hidden = !active;
      renderOptions(view);
      view.help.textContent = [view.field.help, runtime[id]?.help].filter(Boolean).join(' ');
      view.help.hidden = !view.help.textContent;
      const message = active && runtime[id]?.disabled !== true ? errors[id] ?? '' : '';
      view.error.textContent = message;
      view.error.hidden = !message;
      view.errorItem.hidden = !message;
      const { label } = view.field;
      const labeled = message.startsWith(`${label} `) || message.startsWith(`${label}:`);
      view.errorLink.textContent = message && !labeled ? `${label}: ${message}` : message;
      if (message) messages.push(view.errorLink.textContent);
      view.controls.forEach((control) => {
        control.disabled = !active || runtime[id]?.disabled === true;
        if (isInput(control)) control.readOnly = runtime[id]?.readOnly === true;
        if (view.toggle) view.toggle.disabled = control.disabled;
        if (isInput(control) && view.field.type === 'password' && values[id] === '') {
          control.type = 'password';
          if (view.toggle) {
            view.toggle.textContent = `${toggleLabels.show} ${view.field.label}`;
            view.toggle.dataset.visible = 'false';
          }
        }
        control.setAttribute('aria-invalid', String(!!message));
        const describedBy = [view.help.hidden ? '' : view.help.id, message ? view.error.id : '']
          .filter(Boolean).join(' ');
        if (describedBy) control.setAttribute('aria-describedby', describedBy);
        else control.removeAttribute('aria-describedby');
        if (isInput(control) && view.field.type === 'checkbox') {
          control.checked = values[id] === true;
        } else if (isInput(control) && view.field.type === 'radio') {
          control.checked = control.value === values[id];
        } else if (control.value !== values[id]) {
          control.value = String(values[id]);
        }
      });
    });
    summary.hidden = !messages.length;
    const nextAnnouncement = messages.length ? `${messages.length} fields need attention. ${messages.join(' ')}` : '';
    if (nextAnnouncement !== lastAnnouncement) announcement.textContent = nextAnnouncement;
    lastAnnouncement = nextAnnouncement;
    if (refocus && !focusField(refocus)) {
      const first = currentSchema.fields.find((field) => visible.has(field.id));
      if (first) focusField(first.id);
    }
  }

  /** @type {FieldMount} */
  const api = {
    update(update) {
      if (destroyed) return;
      const nextSchema = update.optionProviders === undefined
        ? currentSchema : normalizeConfiguration(source, update.optionProviders);
      const nextValues = update.values === undefined ? values
        : initializeValues(nextSchema, { ...values, ...update.values });
      const nextErrors = update.errors === undefined
        ? errors : readErrors(update.errors, nextSchema);
      const nextRuntime = update.runtime === undefined
        ? runtime : normalizeFieldRuntime(nextSchema, update.runtime);
      currentSchema = nextSchema;
      values = nextValues;
      errors = nextErrors;
      runtime = nextRuntime;
      render();
    },
    focusField,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      lifetime.abort();
      views.forEach((view) => {
        view.events.abort();
        if (view.field.type === 'password') view.controls.forEach((control) => { control.value = ''; });
      });
      values = initializeValues(currentSchema);
      views.clear();
      content.remove();
      if (mounts.get(root)?.api === api) mounts.delete(root);
    },
  };
  root.append(content);
  mounts.set(root, {
    schema: source, content, api, setChange: (callback) => { onChange = callback; },
  });
  render();
  return api;
}

/** @param {Control} control @returns {control is HTMLInputElement} */
function isInput(control) {
  return control.tagName === 'INPUT';
}

/** @param {unknown} errors @param {FormSchema} schema @returns {FormErrors} */
function readErrors(errors, schema) {
  if (!isRecord(errors)) throw new TypeError('Invalid form errors.');
  /** @type {Record<string, string>} */
  const result = {};
  Object.entries(errors).forEach(([id, message]) => {
    if (!schema.fields.some((field) => field.id === id)
      || typeof message !== 'string' || message.length > 1000) {
      throw new TypeError('Invalid form errors.');
    }
    result[id] = message;
  });
  return Object.freeze(result);
}

export default mountFields;
