import { normalizeConfiguration } from '../scripts/forms/schema.js';
import { mountFields } from '../scripts/forms/renderer.js';
import { validateValues } from '../scripts/forms/validation.js';
import { examples, ready } from './forms-preview.js';

async function run() {
  const results = [];
  const fixture = document.getElementById('test-fixture');
  document.getElementById('forms-tests').hidden = false;
  function assert(condition, message) {
    if (!condition) throw new Error(message);
  }
  function test(name, callback) {
    const item = document.createElement('li');
    try {
      callback();
      results.push({ name, passed: true });
      item.textContent = `PASS: ${name}`;
    } catch (error) {
      results.push({ name, passed: false, error: error.message });
      item.textContent = `FAIL: ${name}: ${error.message}`;
    }
    document.getElementById('test-results').append(item);
  }
  const field = (overrides = {}) => ({
    id: 'subject', label: 'Subject', type: 'text', required: true, order: 10, ...overrides,
  });
  function mount(fields = [field()], settings = {}) {
    const schema = normalizeConfiguration({
      version: 1, fields, optionSets: settings.optionSets ?? {},
    });
    const root = document.createElement('div');
    fixture.append(root);
    const changes = [];
    const options = { onChange: (id, value) => changes.push([id, value]), ...settings };
    delete options.optionSets;
    const handle = mountFields(root, schema, options);
    return {
      schema, root, handle, changes, options,
    };
  }

  await ready;

  test('runtime options and guidance update atomically without replacing controls or authored help', () => {
    const { root, handle, schema } = mount([
      field(), field({
        id: 'choice', type: 'select', optionsRef: 'topics', order: 20, help: 'Authored help.',
      }),
    ], { optionSets: { topics: [{ value: 'help', label: 'Support' }] } });
    const input = root.querySelector('input');
    const select = root.querySelector('select');
    input.focus();
    input.value = 'Draft text';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.setSelectionRange(2, 5);
    handle.update({ runtime: { choice: { options: [], disabled: true, help: 'Select a parent first.' } } });
    assert(select.disabled && select.options.length === 1, 'Empty runtime set and native disabling');
    const help = root.querySelector('[data-field-id="choice"] .generic-form-help');
    assert(help.textContent === 'Authored help. Select a parent first.', 'Authored help preserved');
    assert(select.getAttribute('aria-describedby').includes(help.id), 'Guidance associated');
    assert(document.activeElement === input && input.selectionStart === 2 && input.selectionEnd === 5, 'Unrelated caret preserved');
    assert(schema.optionSets.topics.length === 1, 'Static schema unchanged');
    handle.update({ runtime: {} });
    assert(root.querySelector('select') === select && !select.disabled, 'Control retained and enabled');
    assert(help.textContent === 'Authored help.', 'Stale runtime guidance removed');
    let rejected = false;
    try { handle.update({ values: { subject: 'Must not apply' }, runtime: { missing: {} } }); } catch { rejected = true; }
    assert(rejected && input.value === 'Draft text', 'Invalid runtime update is atomic');
    handle.destroy();
  });

  test('non-checkout previews load local JSON and independent referenced options', () => {
    assert(examples.size === 2, 'Both forms loaded');
    const contact = examples.get('contact-example');
    const feedback = examples.get('feedback-example');
    assert(contact.form.querySelector('input[type="tel"]'), 'Telephone exists');
    assert(contact.form.querySelector('select'), 'Select exists');
    assert(contact.form.querySelector('input[type="checkbox"]'), 'Checkbox exists');
    assert(feedback.form.querySelectorAll('input[type="radio"]').length === 3, 'Radio options loaded');
    assert(feedback.getValues().subject === 'Website', 'Non-sensitive configured default applied');
    const order = [...contact.form.querySelectorAll('[data-field-id]')].map((node) => node.dataset.fieldId);
    assert(order.join(',') === 'fullName,email,topic,telephone,details,copy', 'Author ordering controls DOM order');
  });

  test('all controls have unique labels, native required state and group legends', () => {
    const controls = [...document.querySelectorAll('.forms-preview-main .generic-form input, .forms-preview-main .generic-form select')];
    assert(new Set(controls.map((control) => control.id)).size === controls.length, 'Unique IDs');
    controls.forEach((control) => assert(control.labels.length > 0, 'Control has native label'));
    const radio = examples.get('feedback-example').form.querySelector('fieldset');
    assert(radio.querySelector('legend').textContent.includes('How was'), 'Group has legend');
    assert(radio.querySelector('input').required, 'Required radio uses native required');
  });

  test('supplied errors have inline and summary associations; summary link focuses radio', () => {
    const { root, handle } = mount([field({ type: 'radio', optionsRef: 'topics', help: 'Choose one' })], {
      optionSets: { topics: [{ value: 'help', label: 'Support' }] }, errors: { subject: 'Choose a topic' },
    });
    const input = root.querySelector('input');
    const ids = input.getAttribute('aria-describedby').split(' ');
    assert(ids.every((id) => document.getElementById(id)), 'Descriptions resolve');
    assert(input.getAttribute('aria-invalid') === 'true', 'Invalid state');
    root.querySelector('.generic-form-error-link').click();
    assert(document.activeElement === input, 'Summary radio link works');
    assert(root.querySelector('[role="status"]').textContent.includes('Choose a topic'), 'Error announced');
    handle.update({ errors: {} });
    assert(input.getAttribute('aria-invalid') === 'false', 'Error cleared');
    assert(root.querySelector('.generic-form-error-summary').hidden, 'Summary hidden');
    handle.destroy();
  });

  test('unrelated updates and repeated mounting preserve node, focus, selection and edits', () => {
    const {
      root, handle, schema, options, changes,
    } = mount();
    const input = root.querySelector('input');
    input.value = 'Customer edit';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
    input.setSelectionRange(2, 7);
    handle.update({ errors: { subject: 'Review this' } });
    assert(root.querySelector('input') === input, 'Same input');
    assert(document.activeElement === input && input.selectionStart === 2 && input.selectionEnd === 7, 'Selection and focus preserved');
    assert(input.value === 'Customer edit', 'Value preserved');
    const repeated = mountFields(root, schema, options);
    assert(repeated === handle && root.querySelectorAll('.generic-form').length === 1, 'Idempotent mount');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    assert(changes.length === 2, 'Single listener');
    handle.destroy();
  });

  test('visibility disables hidden controls, omits values/errors and restores retained drafts', () => {
    const { root, handle, schema } = mount([
      field({ id: 'show', type: 'checkbox', required: false }),
      field({ id: 'note', order: 20, visibleWhen: { field: 'show', equals: true } }),
    ], { values: { show: true, note: 'Retained' }, errors: { note: 'Review note' } });
    const note = root.querySelector('[data-field-id="note"] input');
    note.focus();
    handle.update({ values: { show: false } });
    assert(note.disabled && note.closest('[data-field-id]').hidden, 'Hidden and disabled');
    assert(document.activeElement === root.querySelector('[data-field-id="show"] input'), 'Focus moved to dependency');
    assert(root.querySelector('.generic-form-error-summary').hidden, 'Hidden error excluded');
    const validation = validateValues(schema, { show: false, note: 'Retained' });
    assert(validation.valid && !Object.hasOwn(validation.values, 'note'), 'Payload excludes hidden draft');
    handle.update({ values: { show: true }, errors: {} });
    assert(note.value === 'Retained' && !note.disabled, 'Retained draft restored');
    handle.destroy();
  });

  test('authored labels, help, options and errors are rendered as text, never HTML', () => {
    const markup = '<img src=x onerror="window.formInjected=true">';
    const { root, handle } = mount([field({
      type: 'select', label: markup, help: markup, optionsRef: 'topics',
    })], {
      optionSets: { topics: [{ value: 'help', label: markup }] }, errors: { subject: markup },
    });
    assert(!root.querySelector('img, script'), 'No injected elements');
    assert(root.textContent.includes(markup), 'Literal authored text retained');
    assert(!window.formInjected, 'No script execution');
    handle.destroy();
  });

  test('multiple instances remain independent and destruction makes stale handles inert', () => {
    const first = mount();
    const second = mount();
    const input = first.root.querySelector('input');
    input.value = 'First only';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    assert(second.root.querySelector('input').value === '', 'Second form unchanged');
    first.handle.destroy();
    first.handle.destroy();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    first.handle.update({ values: { subject: 'Late update' } });
    assert(first.changes.length === 1 && !first.root.children.length, 'Listeners removed; late update ignored');
    assert(!first.handle.focusField('subject'), 'Destroyed handle cannot focus');
    const remounted = mountFields(first.root, first.schema, first.options);
    assert(first.root.querySelector('input'), 'Can mount after destroy');
    remounted.destroy();
    second.handle.destroy();
  });

  test('updated option providers preserve unchanged controls and maintain radio error links', () => {
    const { root, handle } = mount([field({ type: 'radio', optionsRef: 'topics' })], {
      optionSets: { topics: [{ value: 'help', label: 'Support' }] }, errors: { subject: 'Choose' },
    });
    const original = root.querySelector('input');
    handle.update({ optionProviders: { topics: [{ value: 'help', label: 'Support' }] } });
    assert(root.querySelector('input') === original, 'Equivalent options do not rebuild');
    handle.update({ optionProviders: { topics: [{ value: 'new', label: 'New choice' }] } });
    root.querySelector('.generic-form-error-link').click();
    assert(document.activeElement === root.querySelector('input'), 'Link survives provider change');
    handle.destroy();
  });

  test('author spans use desktop grid tracks and mobile full-width rules without CSS ordering', () => {
    const { root, handle } = mount([field({ span: 4 }), field({ id: 'other', order: 20, span: 8 })]);
    const wrappers = [...root.querySelectorAll('[data-field-id]')];
    const desktop = matchMedia('(min-width: 900px)').matches;
    assert(wrappers[0].style.getPropertyValue('--form-span') === '4', 'Authored first span');
    assert(getComputedStyle(wrappers[0]).gridColumnStart === (desktop ? 'span 4' : '1'), 'Responsive grid placement');
    assert(wrappers.every((node) => getComputedStyle(node).order === '0'), 'No CSS reading-order override');
    handle.destroy();
  });

  test('preview validation focuses the first invalid field without submitting customer data', () => {
    const example = examples.get('contact-example');
    example.form.querySelector('[type="submit"]').click();
    const first = example.form.querySelector('[data-field-id="fullName"] input');
    assert(document.activeElement === first, 'First error focused');
    assert(first.getAttribute('aria-invalid') === 'true', 'Error associated');
    example.form.querySelector('[type="reset"]').click();
    assert(!example.form.querySelector('[aria-invalid="true"]'), 'Reset clears errors');
  });

  fixture.replaceChildren();
  window.testResults = {
    passed: results.filter((result) => result.passed).length,
    failed: results.filter((result) => !result.passed).length,
    results,
  };
  document.title = `Forms: ${window.testResults.passed} passed, ${window.testResults.failed} failed`;
}

if (new URL(window.location.href).searchParams.has('test')) run();
