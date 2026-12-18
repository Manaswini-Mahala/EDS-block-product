/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import createSwatchGroup from '../components/swatch/swatch.js';

const require = createRequire(new URL('../../EDS-payment-backend/package.json', import.meta.url));
// eslint-disable-next-line import/no-unresolved
const { parseHTML } = require('linkedom');

const group = {
  id: 'choice',
  label: 'Configuration',
  options: [
    { id: 'text', label: '8 GB' },
    {
      id: 'color', label: 'Red', presentation: { kind: 'color', value: '#C62828' },
    },
    {
      id: 'image', label: 'Photo', presentation: { kind: 'image', src: 'https://example.test/photo.png' },
    },
  ],
};

function fixture(extra = {}) {
  const { document, Event } = parseHTML('<html><head><base href="https://example.test/"></head><body></body></html>');
  const calls = [];
  const view = createSwatchGroup(group, {
    document,
    selectedOptionId: 'text',
    onSelect: (...args) => calls.push(args),
    ...extra,
  });
  document.body.append(view.element);
  return {
    document, Event, calls, view, inputs: [...view.element.querySelectorAll('input')],
  };
}

test('text, color and image choices use named native radios and descriptive group semantics', () => {
  const { view, inputs } = fixture({ describedBy: 'disclosure' });
  assert.equal(view.element.tagName, 'FIELDSET');
  assert.equal(view.element.querySelector('legend').textContent, 'Configuration: 8 GB');
  assert.equal(view.element.getAttribute('aria-describedby'), 'disclosure');
  assert.deepEqual(inputs.map((input) => input.type), ['radio', 'radio', 'radio']);
  assert.deepEqual(inputs.map((input) => input.getAttribute('aria-label')), ['8 GB', 'Red', 'Photo']);
  assert.equal(new Set(inputs.map((input) => input.name)).size, 1);
  assert.equal(inputs[0].checked, true);
  assert.equal(view.element.querySelector('.swatch-color').getAttribute('aria-hidden'), 'true');
  assert.equal(view.element.querySelector('img').alt, '');
});

test('updates retain controls and presentation nodes without firing selection callbacks', () => {
  const {
    view, inputs, calls, Event,
  } = fixture();
  const image = view.element.querySelector('img');
  inputs[1].checked = true;
  inputs[1].dispatchEvent(new Event('change'));
  assert.deepEqual(calls, [['choice', 'color']]);
  view.update({ selectedOptionId: 'color' });
  assert.deepEqual([...view.element.querySelectorAll('input')], inputs);
  assert.equal(view.element.querySelector('img'), image);
  assert.equal(view.element.querySelector('legend').textContent, 'Configuration: Red');
  assert.equal(inputs[0].checked, false);
  assert.equal(inputs[1].checked, true);
  view.update({ selectedOptionId: null });
  assert.equal(inputs.some((input) => input.checked), false);
  assert.equal(calls.length, 1);
  assert.throws(() => view.update({ selectedOptionId: 'unknown' }), RangeError);
});

test('disabled and unavailable are separate states; updates can remove both', () => {
  const {
    view, inputs, calls, Event,
  } = fixture({
    optionStates: { color: { disabled: true }, image: { unavailable: true } },
  });
  assert.equal(inputs[1].disabled, true);
  inputs[1].checked = true;
  inputs[1].dispatchEvent(new Event('change'));
  assert.equal(calls.length, 0);
  assert.equal(inputs[2].disabled, false);
  const description = inputs[2].getAttribute('aria-describedby');
  assert.equal(view.element.querySelector(`[id="${description}"]`).textContent, 'Unavailable');
  inputs[2].checked = true;
  inputs[2].dispatchEvent(new Event('change'));
  assert.deepEqual(calls, [['choice', 'image']]);
  view.update({ optionStates: {} });
  assert.equal(inputs[1].disabled, false);
  assert.equal(inputs[2].getAttribute('aria-describedby'), null);
});

test('independent instances never share native radio names or callbacks', () => {
  const first = fixture();
  const secondCalls = [];
  const second = createSwatchGroup(group, {
    document: first.document,
    selectedOptionId: 'image',
    onSelect: (...args) => secondCalls.push(args),
  });
  first.document.body.append(second.element);
  const radio = second.element.querySelector('input');
  assert.notEqual(radio.name, first.inputs[0].name);
  radio.checked = true;
  radio.dispatchEvent(new first.Event('change'));
  assert.deepEqual(secondCalls, [['choice', 'text']]);
  assert.equal(first.calls.length, 0);
  assert.equal(first.inputs[0].checked, true);
});

test('failed images keep visible accessible text and reconcile completion after reconnect', () => {
  const { view, Event } = fixture();
  const image = view.element.querySelector('img');
  image.dispatchEvent(new Event('error'));
  assert.equal(image.hidden, true);
  assert.equal(image.parentElement.querySelector('.swatch-text').textContent, 'Photo');
  view.disconnect();
  Object.defineProperties(image, {
    complete: { value: true },
    naturalWidth: { value: 32 },
  });
  view.connect();
  assert.equal(image.hidden, false);
});

test('disconnect removes selection and image listeners; reconnect binds each once', () => {
  const {
    view, inputs, calls, Event,
  } = fixture();
  const image = view.element.querySelector('img');
  view.disconnect();
  view.disconnect();
  inputs[1].checked = true;
  inputs[1].dispatchEvent(new Event('change'));
  image.dispatchEvent(new Event('error'));
  assert.equal(calls.length, 0);
  assert.equal(image.hidden, false);
  view.connect();
  view.connect();
  inputs[1].dispatchEvent(new Event('change'));
  image.dispatchEvent(new Event('error'));
  assert.deepEqual(calls, [['choice', 'color']]);
  assert.equal(image.hidden, true);
});

test('invalid presentation references and ambiguous options fail explicitly', () => {
  const { document } = fixture();
  const options = { document, onSelect() {} };
  const one = (presentation) => ({
    id: 'one',
    label: 'One',
    options: [{ id: 'one', label: 'One', presentation }],
  });
  assert.throws(() => createSwatchGroup(one({ kind: 'color', value: 'url(unsafe)' }), options), TypeError);
  assert.throws(() => createSwatchGroup(one({ kind: 'image', src: 'data:text/html,unsafe' }), options), TypeError);
  assert.throws(() => createSwatchGroup({
    ...group, options: [group.options[0], group.options[0]],
  }, options), TypeError);
});
