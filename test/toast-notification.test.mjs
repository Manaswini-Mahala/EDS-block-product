/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';

const require = createRequire(new URL('../../EDS-payment-backend/package.json', import.meta.url));
// eslint-disable-next-line import/no-unresolved
const { parseHTML } = require('linkedom');

const url = new URL('../scripts/utils/toast-notification.js', import.meta.url);
const source = await readFile(url, 'utf8');

async function fixture() {
  const { document, Event } = parseHTML('<html><body></body></html>');
  Object.defineProperty(document, 'baseURI', { value: 'http://localhost:3000/' });
  let active = document.body;
  Object.defineProperty(document, 'activeElement', { get: () => active });
  const createElement = document.createElement.bind(document);
  document.createElement = (tag) => {
    const node = createElement(tag);
    node.focus = () => { active = node; };
    return node;
  };
  const resizeListeners = new Set();
  const observers = [];
  function MutationObserver(callback) {
    const observer = {
      callback,
      disconnected: false,
      observe() {},
      disconnect() { this.disconnected = true; },
    };
    observers.push(observer);
    return observer;
  }
  Object.defineProperty(document, 'defaultView', {
    value: {
      MutationObserver,
      addEventListener: (name, listener) => resizeListeners.add(listener),
      removeEventListener: (name, listener) => resizeListeners.delete(listener),
    },
  });
  const context = createContext({
    URL, Date, setTimeout, clearTimeout, console,
  });
  const module = new SourceTextModule(source, {
    context,
    identifier: url.href,
    initializeImportMeta: (meta) => { meta.url = url.href; },
  });
  await module.link(() => new SyntheticModule(['loadCSS'], function evaluate() {
    this.setExport('loadCSS', async () => {});
  }, { context }));
  await module.evaluate();
  return {
    document,
    Event,
    create: (options) => module.namespace.default(document, options),
    node: () => document.querySelector('.toast-notification'),
    resize: () => [...resizeListeners].forEach((listener) => listener()),
    listenerCount: () => resizeListeners.size,
    observerCount: () => observers.filter((observer) => !observer.disconnected).length,
  };
}

test('toast safely renders a generic success, action and live announcement without moving focus', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const setup = await fixture();
  const toast = setup.create();
  const focus = setup.document.activeElement;
  toast.show({
    title: 'Saved', message: '<img src=x> has been saved.', action: { label: 'Review', href: '/review' },
  });
  await new Promise((resolve) => { setImmediate(resolve); });
  const node = setup.node();
  assert.equal(node.hidden, false);
  assert.equal(node.querySelector('img'), null);
  assert.equal(node.querySelector('p').textContent, '<img src=x> has been saved.');
  assert.equal(node.querySelector('[role="status"]').getAttribute('aria-live'), 'polite');
  assert.equal(node.querySelector('a').getAttribute('href'), '/review');
  assert.equal(setup.document.activeElement, focus);
  context.mock.timers.tick(4999);
  assert.equal(node.dataset.leaving, undefined);
  context.mock.timers.tick(1);
  assert.equal(node.dataset.leaving, 'true');
  context.mock.timers.tick(180);
  assert.equal(setup.node(), null);
  assert.equal(setup.listenerCount(), 0);
  assert.equal(setup.observerCount(), 0);
});

test('hover and keyboard focus pause the remaining timeout; manual close restores supplied focus', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const setup = await fixture();
  const trigger = setup.document.createElement('button');
  setup.document.body.append(trigger);
  const toast = setup.create();
  toast.show({ title: 'Saved', message: 'Changes saved.', returnFocus: () => trigger });
  await new Promise((resolve) => { setImmediate(resolve); });
  const node = setup.node();
  context.mock.timers.tick(2000);
  node.dispatchEvent(new setup.Event('pointerenter'));
  context.mock.timers.tick(10000);
  assert.equal(node.dataset.leaving, undefined);
  node.dispatchEvent(new setup.Event('focusin'));
  node.dispatchEvent(new setup.Event('pointerleave'));
  context.mock.timers.tick(10000);
  assert.equal(node.dataset.leaving, undefined);
  node.querySelector('button').focus();
  node.querySelector('button').click();
  assert.equal(setup.document.activeElement, trigger);
  context.mock.timers.tick(180);
  assert.equal(setup.node(), null);
  assert.equal(setup.listenerCount(), 0);
});

test('focus departure resumes the remaining timeout rather than starting another five seconds', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const setup = await fixture();
  const toast = setup.create();
  toast.show({ title: 'Saved', message: 'Changes saved.' });
  await new Promise((resolve) => { setImmediate(resolve); });
  const node = setup.node();
  context.mock.timers.tick(4000);
  node.dispatchEvent(new setup.Event('focusin'));
  context.mock.timers.tick(10000);
  const event = new setup.Event('focusout');
  event.relatedTarget = setup.document.body;
  node.dispatchEvent(event);
  context.mock.timers.tick(999);
  assert.equal(node.dataset.leaving, undefined);
  context.mock.timers.tick(1);
  assert.equal(node.dataset.leaving, 'true');
  toast.dispose();
  assert.equal(setup.node(), null);
});

test('replacement resets timers, keeps one toast and isolates lifecycle ownership', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const setup = await fixture();
  const first = setup.create();
  const second = setup.create();
  first.show({ title: 'First', message: 'First operation.' });
  await new Promise((resolve) => { setImmediate(resolve); });
  context.mock.timers.tick(4000);
  second.show({
    type: 'error', title: 'Error', message: 'Existing validation message.', duration: 8000,
  });
  await new Promise((resolve) => { setImmediate(resolve); });
  first.dispose();
  assert.equal(setup.document.querySelectorAll('.toast-notification').length, 1);
  assert.equal(setup.node().querySelector('[role="alert"]').getAttribute('aria-live'), 'assertive');
  context.mock.timers.tick(5000);
  assert.equal(setup.node().dataset.leaving, undefined);
  second.dispose();
  context.mock.timers.tick(10000);
  assert.equal(setup.node(), null);
  assert.equal(setup.listenerCount(), 0);
  assert.equal(setup.observerCount(), 0);
});

test('generic position callbacks update the toast without catalogue or cart knowledge', async () => {
  const setup = await fixture();
  let position = { placement: 'top', offset: 72 };
  const toast = setup.create({ getPosition: () => position });
  toast.show({ title: 'Saved', message: 'Changes saved.', duration: 0 });
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(setup.node().dataset.placement, 'top');
  assert.equal(setup.node().style.getPropertyValue('--toast-offset'), '72px');
  position = { placement: 'bottom', offset: 120 };
  setup.resize();
  assert.equal(setup.node().dataset.placement, 'bottom');
  assert.equal(setup.node().style.getPropertyValue('--toast-offset'), '120px');
  toast.dispose();
});
