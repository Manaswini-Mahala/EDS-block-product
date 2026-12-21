import { createAuthController } from '../scripts/controllers/auth-controller.js';
import createAuthState from '../scripts/state/auth-state.js';
import createAccountState from '../scripts/state/account-state.js';
import { createAccountController } from '../scripts/controllers/account-controller.js';
import createEventBus from '../scripts/events/event-bus.js';
import { applicationEventValidators } from '../scripts/events/application-events.js';
import { session, deferred, customerId } from './auth-fixtures.mjs';

export { deferred, customerId };
export const now = Date.parse('2026-12-20T00:00:00Z');
export const profile = () => ({ ...session(now).customer, mobile: null, dateOfBirth: '2000-02-29' });
export const address = (index = 0) => ({
  addressId: `${index.toString(16).padStart(8, '0')}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
  label: 'Home', isDefault: index === 0, createdAt: now, updatedAt: now,
  deliveryAddress: { line1: '1 Synthetic Street', line2: '', city: 'Synthetic City', region: 'Synthetic Region',
    postalCode: '12345', countryCode: 'US' },
});
export const tick = () => new Promise((resolve) => { setImmediate(resolve); });
export function fixture(t, overrides = {}, authOverrides = {}, initialTime = now) {
  let time = initialTime;
  let value = profile();
  let values = [address()];
  const calls = [];
  const events = createEventBus({ validators: applicationEventValidators });
  const identity = createAuthState({ events });
  identity.setIdentity('authenticated', 'restored', session(time));
  const authentication = createAuthController({ state: identity, now: () => time, service: {
    async restoreSession() { calls.push('session'); return { ...session(time), customer: {
      ...session(time).customer, fullName: value.fullName,
    } }; },
    dispose() {},
    ...authOverrides,
  } });
  const state = createAccountState({ events, now: () => time });
  const service = {
    async profile() { calls.push('profile'); return value; },
    async addresses() { calls.push('addresses'); return values; },
    async updateProfile(patch, options) {
      calls.push('updateProfile'); options.onDispatch?.(); value = { ...value, ...patch }; return value;
    },
    async createAddress(input, options) {
      calls.push('createAddress'); options.onDispatch?.();
      const created = { ...address(values.length), ...input }; values = [...values, created]; return created;
    },
    async updateAddress(id, input, options) {
      calls.push('updateAddress'); options.onDispatch?.();
      values = values.map((entry) => (entry.addressId === id ? { ...entry, ...input } : entry));
      return values.find((entry) => entry.addressId === id);
    },
    async deleteAddress(id, options) {
      calls.push('deleteAddress'); options.onDispatch?.();
      values = values.filter((entry) => entry.addressId !== id).map((entry, index) => ({ ...entry, isDefault: index === 0 }));
    },
    async setDefault(id, options) {
      calls.push('setDefault'); options.onDispatch?.();
      values = values.map((entry) => ({ ...entry, isDefault: entry.addressId === id }));
      return values.find((entry) => entry.addressId === id);
    },
    dispose() {},
    ...overrides,
  };
  const controller = createAccountController({ state, identity, authentication, service, now: () => time });
  t.after(() => { controller.dispose(); authentication.dispose(); });
  return { state, identity, authentication, controller, events, calls,
    advance(ms) { time += ms; },
    setProfile(next) { value = next; },
  };
}
