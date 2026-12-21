/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import decorate, { readAuthenticationSettings } from '../blocks/authentication/authentication.js';
import createAuthState from '../scripts/state/auth-state.js';
import { createAuthController } from '../scripts/controllers/auth-controller.js';
import { AuthServiceError } from '../scripts/services/auth-service.js';
import createEventBus from '../scripts/events/event-bus.js';
import { applicationEventValidators } from '../scripts/events/application-events.js';
import { deferred, session } from './auth-fixtures.mjs';

const require = createRequire(new URL('../../EDS-payment-backend/package.json', import.meta.url));
// eslint-disable-next-line import/no-unresolved
const { parseHTML } = require('linkedom');

const settle = () => new Promise((resolve) => { setImmediate(resolve); });
const secret = 'SyntheticPass123';

async function fixture(t, mode = 'login', overrides = {}) {
  const { document, window, Event } = parseHTML('<html><body><main></main></body></html>');
  Object.defineProperty(document, 'location', { value: new URL(`http://localhost:3000/${mode}?returnTo=%2Flocal%2Fcart`) });
  let active = document.body;
  Object.defineProperty(document, 'activeElement', { get: () => active });
  const createElement = document.createElement.bind(document);
  document.createElement = (tag) => {
    const element = createElement(tag);
    element.focus = () => { active = element; };
    if (tag === 'input') {
      let value = '';
      Object.defineProperty(element, 'value', {
        get: () => value, set: (next) => { value = String(next); }, configurable: true,
      });
      element.setSelectionRange = () => {};
    }
    return element;
  };
  const events = createEventBus({ validators: applicationEventValidators });
  const state = createAuthState({ events });
  const calls = [];
  const published = [];
  events.subscribe('auth.operation.changed', (value) => published.push(value));
  events.subscribe('auth.state.changed', (value) => published.push(value));
  let authenticated = false;
  const service = {
    async restoreSession() {
      if (!authenticated) throw new AuthServiceError('INVALID_SESSION', 401);
      return session(Date.now());
    },
    async login(credentials) { calls.push({ operation: 'login', rememberMe: credentials.rememberMe }); authenticated = true; return session(Date.now()); },
    async register() { calls.push({ operation: 'register' }); return { accepted: true }; },
    async requestPasswordReset() { calls.push({ operation: 'forgot' }); return { accepted: true }; },
    async resetPassword() { calls.push({ operation: 'reset' }); authenticated = false; return { reset: true }; },
    async logout() { authenticated = false; calls.push({ operation: 'logout' }); },
    dispose() {},
    ...overrides,
  };
  const controller = createAuthController({ state, service });
  const block = document.createElement('div');
  block.className = 'authentication';
  block.innerHTML = `<div><div>Mode</div><div>${mode}</div></div>`;
  document.querySelector('main').append(block);
  const destinations = [];
  const options = {
    controller,
    state,
    events,
    initialize: () => controller.initialize(),
    navigate: (value) => destinations.push(value),
    resetToken: () => 'r'.repeat(43),
  };
  const instance = decorate(block, options);
  t.after(() => { instance?.destroy(); controller.dispose(); });
  await settle();
  function input(id, value) {
    const control = block.querySelector(`[data-field-id="${id}"] input`);
    if (control.type === 'checkbox') control.checked = value;
    else control.value = value;
    control.dispatchEvent(new Event(control.type === 'checkbox' ? 'change' : 'input', { bubbles: true }));
    return control;
  }
  const submit = () => block.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  return {
    block,
    document,
    window,
    Event,
    state,
    controller,
    calls,
    published,
    destinations,
    input,
    submit,
    options,
    instance,
  };
}

['login', 'register'].forEach((mode) => {
  test(`verified ${mode} entry redirects home rather than consuming returnTo`, async (t) => {
    const setup = await fixture(t, mode, {
      async restoreSession() { return session(Date.now()); },
    });
    assert.deepEqual(setup.destinations, ['/']);
    assert.equal(setup.block.querySelector('form').hidden, true);
  });
});

test('authentication entry hides forms while session verification is unresolved', async (t) => {
  const gate = deferred();
  const setup = await fixture(t, 'login', {
    async restoreSession() { await gate.promise; throw new AuthServiceError('INVALID_SESSION', 401); },
  });
  assert.equal(setup.block.querySelector('form').hidden, true);
  assert.deepEqual(setup.destinations, []);
  gate.resolve();
  await settle();
  assert.equal(setup.block.querySelector('form').hidden, false);
  assert.deepEqual(setup.destinations, []);
});

test('login validates fields, preserves controls, toggles visibility and submits once with Remember Me', async (t) => {
  const gate = deferred();
  let attempts = 0;
  const setup = await fixture(t, 'login', {
    async login() {
      attempts += 1;
      await gate.promise;
      throw new AuthServiceError('INVALID_CREDENTIALS', 401);
    },
  });
  setup.submit();
  assert.equal(setup.document.activeElement, setup.block.querySelector('[data-field-id="email"] input'));
  setup.input('email', 'synthetic@example.test');
  const input = setup.input('password', secret);
  const toggle = setup.block.querySelector('.generic-form-password-toggle');
  toggle.click();
  assert.equal(input.type, 'text');
  assert.match(toggle.textContent, /Hide Password/);
  toggle.click();
  assert.equal(input.type, 'password');
  assert.equal(input.getAttribute('value'), null, 'Secrets must not become DOM value attributes');
  setup.input('rememberMe', true);
  setup.submit();
  setup.submit();
  await settle();
  assert.equal(setup.state.getSnapshot().operation.phase, 'pending');
  assert.equal(attempts, 1);
  assert.equal(setup.block.querySelector('[data-field-id="password"] input'), input);
  gate.resolve();
  await settle();
  assert.match(setup.block.querySelector('.authentication-view-error').textContent, /email or password is incorrect/);
  assert.equal(setup.document.activeElement, setup.block.querySelector('.authentication-view-error'));
  assert.deepEqual(setup.destinations, []);
  assert.equal(attempts, 1);
  assert.ok(setup.published.every((event) => !JSON.stringify(event).includes(secret)));
  assert.equal(decorate(setup.block, setup.options), setup.instance);
});

test('rate limits prevent another submission until the operation cooldown expires', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  let attempts = 0;
  const setup = await fixture(t, 'login', {
    async login() { attempts += 1; throw new AuthServiceError('RATE_LIMITED', 429, false, 2); },
  });
  setup.input('email', 'synthetic@example.test');
  setup.input('password', secret);
  setup.submit();
  await settle();
  assert.match(setup.block.querySelector('.authentication-view-error').textContent, /Too many attempts/);
  assert.equal(setup.block.querySelector('.authentication-view-submit').disabled, true);
  setup.submit();
  assert.equal(attempts, 1);
  t.mock.timers.tick(2000);
  assert.equal(setup.block.querySelector('.authentication-view-submit').disabled, false);
});

test('backend unavailability requires explicit verification without fabricated anonymity', async (t) => {
  let unavailable = true;
  const setup = await fixture(t, 'login', {
    async restoreSession() {
      if (unavailable) throw new AuthServiceError('AUTH_NETWORK_ERROR');
      throw new AuthServiceError('INVALID_SESSION', 401);
    },
  });
  assert.equal(setup.state.getSnapshot().status, 'unavailable');
  assert.equal(setup.block.querySelector('.authentication-view-submit').disabled, true);
  assert.equal(setup.block.querySelector('.authentication-view-retry').hidden, false);
  unavailable = false;
  setup.block.querySelector('.authentication-view-retry').click();
  await settle();
  assert.equal(setup.state.getSnapshot().status, 'anonymous');
  assert.equal(setup.block.querySelector('.authentication-view-submit').disabled, false);
});

test('independent instances have unique fields and cleanup does not retire shared authentication', async (t) => {
  const setup = await fixture(t);
  const second = setup.document.createElement('div');
  second.innerHTML = '<div><div>Mode</div><div>register</div></div>';
  setup.document.querySelector('main').append(second);
  const instance = decorate(second, setup.options);
  t.after(() => instance.destroy());
  assert.notEqual(setup.block.querySelector('input').id, second.querySelector('input').id);
  setup.instance.destroy();
  await setup.controller.restoreSession();
  assert.equal(setup.state.getSnapshot().status, 'anonymous');
  assert.ok(second.querySelector('form'));
});

test('authorable pictures preserve safe sources and discard executable attributes', async (t) => {
  const setup = await fixture(t);
  const authored = setup.document.createElement('div');
  authored.innerHTML = '<div><div>Mode</div><div>login</div></div><div><div>Illustration</div><div><picture><source srcset="/icons/laptop.svg 1x" media="(min-width: 900px)"><img src="/icons/laptop.svg" alt="" onload="alert(1)"></picture></div></div>';
  const settings = readAuthenticationSettings(authored);
  assert.equal(settings.artwork.querySelector('source').srcset, 'http://localhost:3000/icons/laptop.svg 1x');
  assert.equal(settings.artwork.querySelector('img').getAttribute('onload'), null);
});

test('authentication values never enter application-managed storage or named events', async (t) => {
  const setup = await fixture(t, 'register');
  const writes = [];
  const storage = {
    getItem() { return null; },
    setItem(key, value) { writes.push({ key, value }); },
    removeItem() {},
  };
  ['localStorage', 'sessionStorage'].forEach((name) => {
    Object.defineProperty(setup.window, name, { value: storage, configurable: true });
    t.after(() => { delete setup.window[name]; });
  });
  setup.input('fullName', 'Synthetic Customer');
  setup.input('email', 'synthetic@example.test');
  setup.input('password', secret);
  setup.input('confirmPassword', secret);
  setup.submit();
  await settle();
  assert.deepEqual(writes, []);
  assert.ok(setup.published.every((event) => !JSON.stringify(event).includes(secret)
    && !JSON.stringify(event).includes('synthetic@example.test')));
});

test('verified login navigates to the intended cart, clears secrets and supports explicit logout', async (t) => {
  const setup = await fixture(t);
  setup.input('email', 'synthetic@example.test');
  const password = setup.input('password', secret);
  setup.input('rememberMe', true);
  setup.submit();
  await settle();
  assert.deepEqual(setup.calls, [{ operation: 'login', rememberMe: true }]);
  assert.deepEqual(setup.destinations, ['/local/cart']);
  assert.equal(password.value, '');
  assert.equal(setup.block.querySelector('.authentication-view-form').hidden, true);
  setup.block.querySelector('.authentication-view-logout').click();
  await settle();
  assert.equal(setup.state.getSnapshot().status, 'anonymous');
});

test('registration acknowledges generically without login and revalidates confirmation', async (t) => {
  const setup = await fixture(t, 'register');
  setup.input('fullName', 'Synthetic Customer');
  setup.input('email', 'synthetic@example.test');
  setup.input('password', secret);
  const confirmation = setup.input('confirmPassword', 'DifferentPass123');
  setup.submit();
  assert.equal(setup.document.activeElement, confirmation);
  setup.input('confirmPassword', secret);
  setup.input('password', `${secret}X`);
  assert.match(setup.block.querySelector('[data-field-id="confirmPassword"] .generic-form-error').textContent, /match/);
  setup.input('password', secret);
  setup.submit();
  await settle();
  assert.deepEqual(setup.calls, [{ operation: 'register' }]);
  assert.equal(setup.state.getSnapshot().status, 'anonymous');
  assert.match(setup.block.querySelector('.authentication-view-success').textContent, /Registration request received/);
  assert.equal(confirmation.value, '');
  assert.deepEqual(setup.destinations, []);
  setup.submit();
  await settle();
  assert.equal(setup.calls.length, 1);
});

test('uncertain login offers verification, clears passwords and never navigates', async (t) => {
  const setup = await fixture(t, 'login', { async login() { throw new AuthServiceError('AUTH_NETWORK_ERROR', 0, true); } });
  setup.input('email', 'synthetic@example.test');
  const password = setup.input('password', secret);
  setup.submit();
  await settle();
  assert.equal(setup.state.getSnapshot().status, 'unknown');
  assert.match(setup.block.querySelector('.authentication-view-error').textContent, /could not be confirmed/);
  assert.equal(password.value, '');
  assert.equal(setup.block.querySelector('.authentication-view-retry').hidden, false);
  assert.deepEqual(setup.destinations, []);
});

test('pagehide clears and masks passwords; retired registration cannot announce success', async (t) => {
  const gate = deferred();
  const setup = await fixture(t, 'register', { async register() { await gate.promise; return { accepted: true }; } });
  setup.input('fullName', 'Synthetic Customer');
  setup.input('email', 'synthetic@example.test');
  const password = setup.input('password', secret);
  setup.input('confirmPassword', secret);
  setup.block.querySelector('.generic-form-password-toggle').click();
  setup.submit();
  await settle();
  const hide = new setup.Event('pagehide');
  Object.defineProperty(hide, 'persisted', { value: true });
  setup.window.dispatchEvent(hide);
  assert.equal(password.value, '');
  assert.equal(password.type, 'password');
  gate.resolve();
  await settle();
  assert.equal(setup.block.querySelector('.authentication-view-success').hidden, true);
  setup.instance.destroy();
  assert.equal(setup.block.childElementCount, 0);
});

test('invalid authoring fails visibly while omitted artwork and defaults remain usable', async (t) => {
  const setup = await fixture(t);
  assert.equal(setup.block.querySelector('img'), null);
  const second = setup.document.createElement('div');
  second.innerHTML = '<div><div>Mode</div><div>unsupported</div></div>';
  setup.document.querySelector('main').append(second);
  assert.equal(decorate(second, setup.options), undefined);
  assert.match(second.textContent, /configuration is invalid/);
  second.innerHTML = '<div><div>Mode</div><div>login</div></div><div><div>Success redirect</div><div>//external.test</div></div>';
  assert.throws(() => readAuthenticationSettings(second));
});

test('Forgot Password is a real link and its form acknowledges without changing identity', async (t) => {
  const login = await fixture(t);
  assert.equal(
    login.block.querySelector('.authentication-view-forgot').getAttribute('href'),
    '/forgot-password?returnTo=%2Flocal%2Fcart',
  );
  const f = await fixture(t, 'forgot-password');
  f.state.setIdentity('authenticated', 'restored', session(Date.now()));
  f.input('email', 'synthetic@example.test');
  f.submit();
  f.submit();
  await settle();
  assert.deepEqual(f.calls, [{ operation: 'forgot' }]);
  assert.equal(f.state.getSnapshot().status, 'authenticated');
  assert.match(f.block.querySelector('.authentication-view-success').textContent, /If eligible/);
  assert.deepEqual(f.destinations, []);
});

test('Reset Password validates confirmation, clears sensitive fields and permits unrelated sessions', async (t) => {
  const f = await fixture(t, 'reset-password');
  f.window.dispatchEvent(new f.Event('pageshow'));
  assert.equal(f.block.querySelector('.authentication-view-submit').disabled, false);
  f.state.setIdentity('authenticated', 'restored', session(Date.now()));
  f.input('newPassword', secret);
  f.input('confirmPassword', 'DifferentPass123');
  f.submit();
  assert.equal(f.calls.length, 0);
  assert.equal(f.document.activeElement, f.block.querySelector('[data-field-id="confirmPassword"] input'));
  f.input('confirmPassword', secret);
  f.submit();
  f.submit();
  await settle();
  assert.deepEqual(f.calls, [{ operation: 'reset' }]);
  assert.equal(f.state.getSnapshot().status, 'anonymous');
  assert.equal(f.block.querySelector('[data-field-id="newPassword"] input').value, '');
  assert.match(f.block.querySelector('.authentication-view-success').textContent, /password has been updated/);
  assert.equal(
    f.block.querySelector('.authentication-view-alternate-link').getAttribute('href'),
    '/login?returnTo=%2Flocal%2Fcart',
  );
  assert.ok(f.published.every((event) => !JSON.stringify(event).includes('r'.repeat(43))));
});

test('BFCache departure retires the reset token instead of resurrecting a consumed capability', async (t) => {
  const f = await fixture(t, 'reset-password');
  const hide = new f.Event('pagehide');
  Object.defineProperty(hide, 'persisted', { value: true });
  f.window.dispatchEvent(hide);
  const show = new f.Event('pageshow');
  Object.defineProperty(show, 'persisted', { value: true });
  f.window.dispatchEvent(show);
  assert.equal(f.block.querySelector('.authentication-view-submit').disabled, true);
  assert.match(f.block.querySelector('.authentication-view-error').textContent, /reopen the original link/);
});

test('same-document fragment navigation retires an existing reset capability', async (t) => {
  const f = await fixture(t, 'reset-password');
  f.input('newPassword', secret);
  f.window.dispatchEvent(new f.Event('hashchange'));
  assert.equal(f.block.querySelector('.authentication-view-submit').disabled, true);
  assert.equal(f.block.querySelector('[data-field-id="newPassword"] input').value, '');
});

[
  new AuthServiceError('INVALID_RESET_TOKEN', 400),
  new AuthServiceError('AUTH_TIMEOUT', 0, true),
].forEach((error) => {
  test(`${error.code} resets retire the token and never automatically replay`, async (t) => {
    let attempts = 0;
    const f = await fixture(t, 'reset-password', {
      async resetPassword() { attempts += 1; throw error; },
    });
    f.input('newPassword', secret);
    f.input('confirmPassword', secret);
    f.submit();
    await settle();
    assert.equal(f.block.querySelector('.authentication-view-submit').disabled, true);
    assert.equal(f.block.querySelector('[data-field-id="newPassword"] input').value, '');
    f.submit();
    await settle();
    assert.equal(attempts, 1);
    assert.match(f.block.querySelector('.authentication-view-error').textContent, /invalid|could not be confirmed/);
  });
});
