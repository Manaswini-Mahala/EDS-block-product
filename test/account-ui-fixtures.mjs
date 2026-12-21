import { createRequire } from 'node:module';
import { fixture, tick } from './account-fixtures.mjs';
import decorateProfile from '../blocks/user-profile/user-profile.js';
import decorateNavigation from '../blocks/account-navigation/account-navigation.js';
export { tick };
const require = createRequire(new URL('../../EDS-payment-backend/package.json', import.meta.url));
const { parseHTML } = require('linkedom');
export function dom() {
  const { document, window, Event } = parseHTML('<html><body><main></main></body></html>');
  Object.defineProperty(document, 'location', { value: new URL('http://localhost:3000/account/profile') });
  let active = document.body;
  Object.defineProperty(document, 'activeElement', { get: () => active });
  const create = document.createElement.bind(document);
  document.createElement = (tag) => {
    const node = create(tag);
    node.focus = () => { active = node; };
    return node;
  };
  return { document, window, Event };
}
export async function uiFixture(t, service = {}, options = {}) {
  const f = fixture(t, service, options.authentication ?? {}, Date.now());
  const { document, window, Event } = dom();
  const navigation = document.createElement('div');
  navigation.className = 'account-navigation';
  const profile = document.createElement('div');
  profile.className = 'user-profile';
  document.querySelector('main').append(navigation, profile);
  const prompts = [];
  const nav = decorateNavigation(navigation, { state: f.identity, controller: f.authentication,
    initialize: async () => {}, loader: async () => [{ id: 'profile', path: '/account/profile', label: 'Profile', icon: 'user' }] });
  const instance = decorateProfile(profile, { state: f.identity, controller: f.controller,
    navigation: options.navigation ?? { canAccess: () => true },
    confirm: (message) => { prompts.push(message); return false; } });
  t.after(() => { instance.destroy(); nav.destroy(); });
  await tick();
  const input = (id, value) => {
    const control = profile.querySelector(`[data-field-id="${id}"] input`);
    control.value = value;
    control.dispatchEvent(new Event(id === 'dateOfBirth' ? 'change' : 'input', { bubbles: true }));
    return control;
  };
  const submit = () => profile.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  const edit = () => profile.querySelector('.user-profile-header button').click();
  return { ...f, document, window, Event, profile, navigation, instance, nav, input, edit, submit, prompts };
}
