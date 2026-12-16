import loadConfiguration from '../scripts/forms/loader.js';
import { mountFields } from '../scripts/forms/renderer.js';
import { initializeValues, validateValues } from '../scripts/forms/validation.js';

export const examples = new Map();

async function setup(form) {
  const root = form.querySelector('.forms-preview-fields');
  const status = form.querySelector('.forms-preview-status');
  const retry = form.querySelector('.forms-preview-retry');
  const actions = [...form.querySelectorAll('button:not(.forms-preview-retry)')];
  const events = new AbortController();
  let disposed = false;
  let generation = 0;
  let handle;
  let schema;
  let values;
  let attempted = false;
  const touched = new Set();
  function updateErrors() {
    const result = validateValues(schema, values);
    const errors = Object.fromEntries(Object.entries(result.errors)
      .filter(([id]) => attempted || touched.has(id)));
    handle.update({ values, errors });
    return result;
  }
  function destroy() {
    disposed = true;
    generation += 1;
    handle?.destroy();
    events.abort();
    examples.delete(form.id);
  }
  async function load() {
    generation += 1;
    const revision = generation;
    retry.hidden = true;
    status.textContent = 'Loading configuration...';
    try {
      const options = form.dataset.options ? { optionsRef: form.dataset.options } : {};
      const result = await loadConfiguration(form.dataset.fields, options);
      if (disposed || generation !== revision || !form.isConnected) return;
      schema = result;
      values = initializeValues(schema);
      handle = mountFields(root, schema, {
        values,
        onChange(id, value) {
          values = Object.freeze({ ...values, [id]: value });
          status.textContent = '';
          updateErrors();
        },
      });
      actions.forEach((action) => { action.disabled = false; });
      status.textContent = '';
      examples.set(form.id, {
        form, schema, handle, getValues: () => values, destroy,
      });
    } catch {
      if (disposed || generation !== revision || !form.isConnected) return;
      status.textContent = 'Configuration could not be loaded. Please retry.';
      retry.hidden = false;
    }
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!handle || disposed) return;
    attempted = true;
    const result = updateErrors();
    if (!result.valid) handle.focusField(Object.keys(result.errors)[0]);
    else status.textContent = 'Details are valid. Nothing was sent.';
  }, { signal: events.signal });
  form.addEventListener('reset', (event) => {
    event.preventDefault();
    if (!handle || disposed) return;
    values = initializeValues(schema);
    attempted = false;
    touched.clear();
    handle.update({ values, errors: {} });
    status.textContent = '';
  }, { signal: events.signal });
  form.addEventListener('focusout', (event) => {
    if (!handle || disposed) return;
    const wrapper = event.target.closest('[data-field-id]');
    if (!wrapper || wrapper.contains(event.relatedTarget)) return;
    touched.add(wrapper.dataset.fieldId);
    updateErrors();
  }, { signal: events.signal });
  retry.addEventListener('click', load, { signal: events.signal });
  window.addEventListener('pagehide', (event) => { if (!event.persisted) destroy(); }, { signal: events.signal });
  await load();
}

export const ready = Promise.all([...document.querySelectorAll('form[data-fields]')].map(setup));
