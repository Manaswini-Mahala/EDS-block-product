import assert from 'node:assert/strict';
import test from 'node:test';
import { validateAccountNavigation, createAccountNavigationLoader } from '../scripts/config/account-navigation.js';
import decorate from '../blocks/account-navigation/account-navigation.js';
import { uiFixture, dom, tick } from './account-ui-fixtures.mjs';
import { session } from './auth-fixtures.mjs';

const sheet = (data) => ({
  ':type': 'sheet', columns: ['Label', 'Route ID', 'Enabled'], data, total: data.length, offset: 0, limit: data.length,
});
test('navigation sheet cannot enable unavailable routes, URLs or ambiguous fields', () => {
  const rows = [{ Label: 'Profile', 'Route ID': 'profile', Enabled: 'true' },
    { Label: 'Addresses', 'Route ID': 'addresses', Enabled: true }];
  assert.deepEqual(validateAccountNavigation(sheet(rows)).map((item) => item.id), ['profile', 'addresses']);
  assert.equal(validateAccountNavigation(sheet(rows))[1].icon, 'location');
  assert.equal(validateAccountNavigation(sheet([
    ...rows, { Label: 'Returns', 'Route ID': 'returns', Enabled: true },
  ])).length, 3);
  assert.equal(validateAccountNavigation(sheet([
    ...rows, { Label: 'Order History', 'Route ID': 'orders', Enabled: true },
  ]))[2].icon, 'package');
  for (const invalid of [[{ ...rows[0], 'Route ID': 'security' }], [rows[0], rows[0]],
    [{ ...rows[0], Enabled: 'yes' }], [{ ...rows[0], href: 'https://example.test' }]]) {
    assert.throws(() => validateAccountNavigation(sheet(invalid)), TypeError);
  }
});
test('loader uses the central same-origin document and coalesces compatible reads', async () => {
  let calls = 0;
  const load = createAccountNavigationLoader({
    fetchImpl: async (url) => {
      calls += 1; assert.equal(url, 'http://localhost:3000/data/account-navigation.json');
      return new Response(JSON.stringify(sheet([{ Label: 'Profile', 'Route ID': 'profile', Enabled: true }])));
    },
  });
  await Promise.all([load('http://localhost:3000/account/profile'), load('http://localhost:3000/account/profile')]);
  assert.equal(calls, 1);
});

test('mobile disclosure follows authored active pages and closes with keyboard and navigation', async (t) => {
  const f = await uiFixture(t);
  const listeners = new Set();
  const media = {
    matches: false,
    addEventListener(type, listener) { listeners.add(listener); },
    removeEventListener(type, listener) { listeners.delete(listener); },
  };
  const block = f.document.createElement('div');
  f.document.querySelector('main').append(block);
  const items = validateAccountNavigation(sheet([
    { Label: 'Profile', 'Route ID': 'profile', Enabled: true },
    { Label: 'Addresses', 'Route ID': 'addresses', Enabled: true },
    { Label: 'Saved Items', 'Route ID': 'wishlist', Enabled: true },
  ]));
  const view = decorate(block, {
    state: f.identity,
    controller: f.authentication,
    media,
    loader: async () => items,
    initialize: async () => {},
  });
  t.after(() => view.destroy());
  await tick();
  const trigger = block.querySelector('.account-navigation-trigger');
  const panel = block.querySelector('.account-navigation-panel');
  const nav = block.querySelector('nav');
  assert.equal(trigger.getAttribute('aria-controls'), panel.id);
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(panel.hidden, true);
  assert.equal(trigger.hidden, false);
  assert.equal(trigger.textContent, 'Profile');
  assert.equal(nav.querySelector('[href="/account/addresses"] span').classList
    .contains('account-navigation-icon-location'), true);
  assert.equal(nav.querySelector('[href="/account/wishlist"] span').classList
    .contains('account-navigation-icon-heart'), true);
  trigger.click();
  assert.equal(panel.hidden, false);
  const escape = new f.Event('keydown', { bubbles: true, cancelable: true });
  escape.key = 'Escape';
  nav.querySelector('a').dispatchEvent(escape);
  assert.equal(escape.defaultPrevented, true);
  assert.equal(panel.hidden, true);
  assert.equal(f.document.activeElement, trigger);
  trigger.click();
  nav.querySelector('[href="/account/addresses"]').click();
  assert.equal(panel.hidden, true);
  f.document.location.pathname = '/account/wishlist';
  media.matches = true;
  listeners.forEach((listener) => listener());
  assert.equal(panel.hidden, false);
  assert.equal(trigger.hidden, true);
  assert.equal(trigger.textContent, 'Saved Items');
  assert.equal(nav.querySelector('[aria-current="page"]').getAttribute('href'), '/account/wishlist');
  assert.equal(trigger.querySelector('span').classList.contains('account-navigation-icon-heart'), true);
  nav.querySelector('a').focus();
  media.matches = false;
  listeners.forEach((listener) => listener());
  assert.equal(panel.hidden, true);
  assert.equal(f.document.activeElement, trigger);
  trigger.click();
  f.window.dispatchEvent(new f.Event('pagehide'));
  assert.equal(block.querySelector('strong').textContent, '');
  assert.equal(block.querySelector('.account-navigation-greeting').textContent, '');
  assert.equal(trigger.hidden, true);
  f.window.dispatchEvent(new f.Event('pageshow'));
  assert.equal(panel.hidden, true);
  f.identity.setIdentity('anonymous', 'logout');
  assert.equal(nav.querySelector('a'), null);
  assert.equal(block.querySelector('strong').textContent, '');
  view.destroy();
  assert.equal(listeners.size, 0);
});

test('collapsed mobile navigation still exposes logout when the sheet fails', async (t) => {
  const f = await uiFixture(t);
  const block = f.document.createElement('div');
  f.document.querySelector('main').append(block);
  let calls = 0;
  const view = decorate(block, {
    state: f.identity,
    controller: { async logout() { calls += 1; f.identity.setIdentity('anonymous', 'logout'); } },
    media: { matches: false, addEventListener() {}, removeEventListener() {} },
    loader: async () => { throw new Error('offline'); },
    initialize: async () => {},
  });
  t.after(() => view.destroy());
  await tick();
  const trigger = block.querySelector('.account-navigation-trigger');
  assert.equal(trigger.textContent, 'My Account');
  trigger.click();
  assert.equal(block.querySelector('.account-navigation-panel').hidden, false);
  block.querySelector('.account-navigation-logout').click();
  assert.equal(calls, 1);
  assert.equal(block.querySelector('.account-navigation-identity').hidden, true);
  assert.equal(block.querySelector('a[aria-current="page"]'), null);
});
test('navigation reflects canonical identity, highlights Profile and retires private presentation', async (t) => {
  const f = await uiFixture(t);
  const link = f.navigation.querySelector('a[aria-current="page"]');
  assert.equal(link.getAttribute('href'), '/account/profile');
  f.identity.setIdentity('authenticated', 'restored', {
    ...session(Date.now()),
    customer: {
      ...session(Date.now()).customer, fullName: 'Synthetic Changed',
    },
  });
  assert.equal(f.navigation.querySelector('strong').textContent === 'Synthetic Changed', true);
  assert.equal(f.navigation.querySelector('a[aria-current="page"]'), link);
  f.identity.setIdentity('unavailable', 'unavailable');
  assert.equal(f.navigation.querySelector('strong').textContent, '');
  assert.equal(f.navigation.querySelector('.account-navigation-email').textContent, '');
});
test('sheet failures do not block profile or authenticated logout; repeated decoration is safe', async (t) => {
  const f = await uiFixture(t);
  const { document } = dom();
  const block = document.createElement('div');
  document.querySelector('main').append(block);
  let calls = 0;
  const dependencies = {
    state: f.identity,
    controller: { logout: async () => { calls += 1; } },
    initialize: async () => {},
    loader: async () => { throw new Error('synthetic'); },
  };
  const instance = decorate(block, dependencies);
  t.after(() => instance.destroy());
  await tick();
  assert.equal(decorate(block, dependencies), instance);
  assert.equal(f.profile.querySelector('form').hidden, false);
  block.querySelector('.account-navigation-logout').click();
  await tick();
  assert.equal(calls, 1);
});

test('account sign-in retains Orders and Returns and rejects disabled destinations', async (t) => {
  const f = await uiFixture(t);
  f.identity.setIdentity('anonymous', 'logout');
  for (const path of ['/account/orders', '/account/returns', '/account/security']) {
    f.document.location.pathname = path;
    const block = f.document.createElement('div');
    f.document.querySelector('main').append(block);
    const view = decorate(block, {
      state: f.identity,
      controller: f.authentication,
      initialize: async () => {},
      loader: async () => [],
    });
    t.after(() => view.destroy());
    const link = block.querySelector('a.ds-button');
    const expected = path === '/account/security' ? '/account/profile' : path;
    const url = new URL(link.getAttribute('href'), f.document.location);
    assert.equal(url.searchParams.get('returnTo'), expected);
  }
});
