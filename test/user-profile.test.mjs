import assert from 'node:assert/strict';
import test from 'node:test';
import { uiFixture, tick, dom } from './account-ui-fixtures.mjs';
import { deferred, profile } from './account-fixtures.mjs';
import { AccountServiceError } from '../scripts/services/account-service.js';
import { session } from './auth-fixtures.mjs';
import decorate from '../blocks/user-profile/user-profile.js';
import { mountFields } from '../scripts/forms/renderer.js';
import { createProfileSchema } from '../scripts/config/profile-forms.js';

test('the generic engine rejects readonly text and calendar callbacks rather than changing values', (t) => {
  const { document, Event } = dom();
  const root = document.createElement('div');
  document.querySelector('main').append(root);
  let changes = 0;
  const mount = mountFields(root, createProfileSchema(), {
    values: { fullName: 'Synthetic Name', email: '', mobile: '', dateOfBirth: '2000-02-29' },
    runtime: { fullName: { readOnly: true }, dateOfBirth: { readOnly: true } },
    onChange() { changes++; },
  });
  t.after(() => mount.destroy());
  for (const [id, type] of [['fullName', 'input'], ['dateOfBirth', 'change']]) {
    const input = root.querySelector(`[data-field-id="${id}"] input`);
    input.value = id === 'fullName' ? 'Synthetic Attempt' : '2001-01-01';
    input.dispatchEvent(new Event(type, { bubbles: true }));
  }
  assert.equal(changes, 0);
  mount.update({ runtime: { fullName: { readOnly: false } } });
  const input = root.querySelector('[data-field-id="fullName"] input');
  assert.equal(input.value, 'Synthetic Name');
  input.value = 'Synthetic Edit'; input.dispatchEvent(new Event('input', { bubbles: true }));
  assert.equal(changes, 1);
});
test('profile loads readonly, edits through the existing engine, clears optional values and synchronizes navigation', async (t) => {
  const f = await uiFixture(t);
  const email = f.profile.querySelector('[data-field-id="email"] input');
  assert.equal(email.readOnly, true);
  f.edit();
  f.input('email', 'not-authority');
  f.input('fullName', 'Synthetic Updated');
  f.input('dateOfBirth', '');
  f.submit(); f.submit();
  await tick();
  assert.equal(f.calls.filter((call) => call === 'updateProfile').length, 1);
  assert.equal(f.identity.getSnapshot().customer.fullName === 'Synthetic Updated', true);
  assert.equal(f.navigation.querySelector('strong').textContent === 'Synthetic Updated', true);
  assert.equal(f.state.getSnapshot().profile.data.dateOfBirth, null);
  assert.equal(f.profile.querySelector('.user-profile-actions').hidden, true);
});
test('editing instructions and accessible descriptions exist only during editing', async (t) => {
  const f = await uiFixture(t);
  const help = [...f.profile.querySelectorAll('.generic-form-help')];
  const mobile = f.profile.querySelector('[data-field-id="mobile"] input');
  assert.equal(help.every((node) => node.hidden), true);
  assert.equal(mobile.hasAttribute('aria-describedby'), false);
  f.edit();
  assert.equal(help.filter((node) => !node.hidden).length, 2);
  assert.equal(mobile.hasAttribute('aria-describedby'), true);
  f.input('mobile', '+12125550101');
  f.profile.querySelector('.user-profile-actions button').click();
  assert.equal(help.every((node) => node.hidden), true);
  assert.equal(mobile.hasAttribute('aria-describedby'), false);
  f.edit(); f.input('mobile', '+12125550101'); f.submit(); await tick();
  assert.equal(help.every((node) => node.hidden), true);
  assert.equal(mobile.hasAttribute('aria-describedby'), false);
});
test('dirty fields survive same-owner authoritative changes without patching untouched old values', async (t) => {
  let patch;
  const f = await uiFixture(t, { async updateProfile(value) { patch = value; return profile(); } });
  f.edit();
  f.input('mobile', '+12125550100');
  f.setProfile({ ...profile(), fullName: 'Synthetic New Name' });
  await f.controller.loadProfile();
  f.submit();
  await tick();
  assert.equal(Object.hasOwn(patch, 'fullName'), false);
  assert.equal(patch.mobile === '+12125550100', true);
});
test('rejected writes retain edits; uncertain writes require authoritative review before another explicit save', async (t) => {
  let attempts = 0;
  const f = await uiFixture(t, { async updateProfile(input, options) {
    attempts++;
    if (attempts === 1) throw new AccountServiceError('INVALID_MOBILE', 400);
    options.onDispatch();
    throw new AccountServiceError('ACCOUNT_NETWORK_ERROR', 0, true);
  } });
  f.edit(); f.input('mobile', '+12125550100'); f.submit(); await tick();
  assert.equal(f.profile.querySelector('[data-field-id="mobile"] input').value === '+12125550100', true);
  f.submit(); await tick();
  f.submit(); await tick();
  assert.equal(attempts, 2);
  assert.equal(f.profile.querySelector('[type="submit"]').disabled, true);
  f.profile.querySelector('.user-profile-card > button').click(); await tick();
  assert.equal(f.profile.querySelector('[type="submit"]').disabled, false);
  assert.equal(attempts, 2);
});
test('cancel and logout discard drafts and remove departure guards; late responses cannot resurrect them', async (t) => {
  const gate = deferred();
  const f = await uiFixture(t, { async updateProfile(input, options) {
    options.onDispatch(); await gate.promise; return profile();
  } });
  f.edit(); f.input('fullName', 'Synthetic Draft');
  f.profile.querySelector('.user-profile-actions button').click();
  assert.equal(f.profile.querySelector('.user-profile-actions').hidden, true);
  f.edit(); f.input('fullName', 'Synthetic Draft'); f.submit(); await tick();
  f.identity.setIdentity('anonymous', 'logout');
  gate.resolve(); await tick();
  assert.equal(f.profile.querySelector('form').hidden, true);
  assert.equal(f.profile.querySelector('[data-field-id="fullName"] input').value, '');
  assert.equal(f.prompts.length, 0);
});
test('required-name feedback, readonly event rejection and owner switching retire controls safely', async (t) => {
  const f = await uiFixture(t);
  const name = f.profile.querySelector('[data-field-id="fullName"] input');
  f.input('fullName', 'Not Editable');
  f.edit();
  assert.equal(name.value === profile().fullName, true);
  f.input('fullName', ''); f.submit();
  assert.equal(f.calls.includes('updateProfile'), false);
  assert.equal(name.getAttribute('aria-invalid'), 'true');
  f.identity.setIdentity('unknown', 'initial');
  assert.equal(name.value, '');
  assert.equal(f.profile.querySelector('form').hidden, true);
});

test('unsaved departures are guarded but Cancel and authentication retirement remove protection', async (t) => {
  const f = await uiFixture(t);
  const link = f.document.createElement('a');
  link.href = '/';
  f.document.body.append(link);
  const departure = () => {
    const event = new f.Event('click', { bubbles: true, cancelable: true });
    event.button = 0;
    link.dispatchEvent(event);
    return event.defaultPrevented;
  };
  f.edit(); f.input('fullName', 'Synthetic Unsaved');
  assert.equal(departure(), true);
  const unload = new f.Event('beforeunload', { cancelable: true });
  f.window.dispatchEvent(unload);
  assert.equal(unload.defaultPrevented, true);
  f.profile.querySelector('.user-profile-actions button').click();
  assert.equal(departure(), false);
  f.edit(); f.input('fullName', 'Synthetic Unsaved');
  f.identity.setIdentity('unknown', 'initial');
  assert.equal(departure(), false);
  assert.equal(f.profile.querySelector('[data-field-id="fullName"] input').value, '');
});

test('committed saves retain confirmed success when a subsequent profile refresh fails', async (t) => {
  let reads = 0;
  const f = await uiFixture(t, { async profile() {
    if (++reads > 1) throw new AccountServiceError('ACCOUNT_NETWORK_ERROR');
    return profile();
  } });
  f.edit(); f.input('mobile', '+12125550100'); f.submit(); await tick();
  assert.match(f.profile.querySelector('.user-profile-error').textContent, /were saved/);
  assert.equal(f.profile.querySelector('.user-profile-actions').hidden, true);
  assert.equal(f.state.getSnapshot().profile.stale, true);
  assert.equal(f.calls.filter((call) => call === 'updateProfile').length, 1);
});

test('committed save followed by unavailable identity clears private data without losing safe feedback', async (t) => {
  const f = await uiFixture(t, {}, { authentication: { async restoreSession() {
    throw new Error('synthetic unavailable');
  } } });
  f.edit(); f.input('mobile', '+12125550100'); f.submit(); await tick();
  assert.equal(f.identity.getSnapshot().status, 'unavailable');
  assert.equal(f.profile.querySelector('[data-field-id="fullName"] input').value, '');
  assert.match(f.profile.querySelector('.user-profile-error').textContent, /were saved/);
});

test('failed uncertain review preserves drafts and never unlocks or automatically replays Save', async (t) => {
  let reads = 0;
  let writes = 0;
  const f = await uiFixture(t, {
    async profile() {
      if (++reads > 1) throw new AccountServiceError('ACCOUNT_NETWORK_ERROR');
      return profile();
    },
    async updateProfile(input, options) {
      writes++; options.onDispatch();
      throw new AccountServiceError('ACCOUNT_NETWORK_ERROR', 0, true);
    },
  });
  f.edit(); f.input('mobile', '+12125550100'); f.submit(); await tick();
  f.profile.querySelector('.user-profile-card > button').click(); await tick();
  f.submit(); await tick();
  assert.equal(writes, 1);
  assert.equal(f.profile.querySelector('[type="submit"]').disabled, true);
  assert.equal(f.profile.querySelector('[data-field-id="mobile"] input').value, '+12125550100');
});

test('protected decision changes activate on demand and retirement before dispatch cannot mutate another owner', async (t) => {
  let allowed = false;
  let listener;
  const f = await uiFixture(t, {}, { navigation: {
    canAccess: () => allowed,
    subscribe(callback) { listener = callback; callback(); return () => { listener = null; }; },
  } });
  assert.equal(f.calls.includes('profile'), false);
  allowed = true; listener(); await tick();
  f.edit(); f.input('fullName', 'Synthetic Previous Owner'); f.submit();
  const next = session(Date.now());
  f.identity.setIdentity('authenticated', 'restored', { ...next, customer: {
    ...next.customer, customerId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  } });
  await tick();
  assert.equal(f.calls.includes('updateProfile'), false);
  assert.equal(f.profile.querySelector('[data-field-id="fullName"] input').value
    === 'Synthetic Previous Owner', false);
});

test('repeated profile decoration and disconnection release subscriptions without disposing shared controllers', async (t) => {
  const f = await uiFixture(t);
  assert.equal(decorate(f.profile), f.instance);
  f.edit(); f.input('fullName', 'Synthetic Draft');
  f.profile.remove(); await tick();
  assert.equal(f.profile.children.length, 0);
  assert.equal(f.controller.getSnapshot().owner !== null, true);
});
