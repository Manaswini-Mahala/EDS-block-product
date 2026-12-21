/* eslint-env node, es2021 */
import { getState } from '../scripts/state/app-state.js';
import createAuthState, { captureCustomerAccess } from '../scripts/state/auth-state.js';
import createCommerceCommands from '../scripts/state/internal/commerce-commands.js';
import createCommerceController from '../scripts/controllers/commerce-controller.js';
import createRecovery from '../scripts/services/commerce-recovery-service.js';
import { CommerceServiceError } from '../scripts/services/commerce-service.js';
import { initialCommerceLifecycle } from '../scripts/config/commerce.js';
import { session } from './auth-fixtures.mjs';

export const now = Date.now();
export const operationId = '22222222-2222-4222-8222-222222222222';
export const otherId = '44444444-4444-4444-8444-444444444444';
export const entryId = '33333333-3333-4333-8333-333333333333';
export const input = { productId: 'synthetic', variantId: null, quantity: 1 };
export const empty = (revision = 0) => ({
  source: 'local', revision, cart: [], wishlist: [], savedForLater: [],
});
export const snapshot = (revision = 1, quantity = 1) => ({
  ...empty(revision),
  cart: [{
    ...input, quantity, entryId, reservedQuantity: 0,
  }],
});
export const receipt = (id = operationId, kind = 'cart-add', revision = 1) => ({
  source: 'local',
  operationId: id,
  status: 201,
  revision,
  outcome: 'committed',
  body: {
    operation: {
      operationId: id, kind, outcome: 'committed', revision,
    },
    entry: { ...input, entryId, reservedQuantity: 0 },
    items: [{
      productId: 'synthetic',
      variantId: null,
      addedQuantity: 1,
      previousQuantity: 0,
      resultingQuantity: 1,
    }],
    warnings: [],
  },
});
export function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
export async function tick() { await new Promise((resolve) => { setImmediate(resolve); }); }
export function memoryStorage() {
  const records = new Map();
  return {
    getItem: (key) => records.get(key) ?? null,
    setItem: (key, value) => { records.set(key, value); },
  };
}
export function fakeCoordination() {
  const held = new Set();
  return {
    async acquireGuest(source) {
      if (held.has(source)) throw new CommerceServiceError('COMMERCE_COORDINATION_BUSY');
      held.add(source);
      let active = true;
      return {
        source,
        isCurrent: () => active,
        release() { active = false; held.delete(source); },
      };
    },
    async updateRegistry(action) { return action(); },
    held,
  };
}
export function fixture(t, overrides = {}, guest = {}, environment = {}) {
  const identity = createAuthState({ events: { publish() {} } });
  const verified = session(now);
  const identityValue = environment.customerId
    ? { ...verified, customer: { ...verified.customer, customerId: environment.customerId } }
    : verified;
  identity.setIdentity('authenticated', 'restored', identityValue);
  let value = Object.freeze({
    ...getState(),
    status: environment.status ?? getState().status,
    commerce: initialCommerceLifecycle(),
    cart: guest.cart ?? [],
    wishlistIds: guest.wishlistIds ?? [],
    commercePersistence: guest.diagnostics ?? { readStatus: 'empty', writeStatus: 'idle' },
  });
  const guestStorage = environment.guestStorage ?? { value: { status: 'empty', data: null } };
  const registryStorage = environment.registryStorage ?? memoryStorage();
  const coordination = environment.coordination ?? fakeCoordination();
  const recovery = environment.recovery ?? createRecovery({
    getStorage: () => registryStorage, coordination,
  });
  const listeners = new Set();
  const committed = [];
  const getSource = () => environment.sourceSelection ?? { source: 'local', explicit: true };
  let writerInstalled = false;
  const commands = createCommerceCommands({
    getState: () => value,
    publish(changes) {
      value = Object.freeze({ ...value, ...changes });
      committed.push(value);
      [...listeners].forEach((listener) => listener(value));
      return value;
    },
    getSource,
    captureAccess: () => captureCustomerAccess(identity, () => now),
    isAnonymous: () => identity.getSnapshot().status === 'anonymous',
    canUseEstablishedSource: () => writerInstalled,
    readGuest: () => guestStorage.value,
    writeGuest(source, data) {
      guestStorage.value = { status: 'success', data };
      return { status: 'success' };
    },
  });
  const calls = [];
  let authoritative = empty();
  const service = {
    async readSnapshot(source, options) {
      calls.push({ method: 'read', source, options });
      return overrides.readSnapshot ? overrides.readSnapshot(source, options) : authoritative;
    },
    async getOperation(source, id, options) {
      calls.push({
        method: 'recover', source, id, options,
      });
      return overrides.getOperation ? overrides.getOperation(source, id, options) : receipt(id);
    },
    dispose() {},
  };
  function mutationMethod(method) {
    return async (...args) => {
      const options = args.at(-1);
      calls.push({ method, args, options });
      if (overrides[method]) return overrides[method](...args);
      options.onDispatch?.();
      authoritative = snapshot(method === 'mergeGuestCart' ? authoritative.revision + 1 : options.revision + 1);
      const kinds = {
        addCartEntry: 'cart-add',
        updateCartEntry: 'cart-update',
        removeCartEntry: 'cart-remove',
        addWishlistEntry: 'wishlist-add',
        removeWishlistEntry: 'wishlist-remove',
        saveCartEntry: 'save',
        restoreSavedEntry: 'restore',
        removeSavedEntry: 'saved-remove',
        mergeGuestCart: 'merge',
      };
      const result = receipt(options.operationId, kinds[method], options.revision + 1);
      if (['removeCartEntry', 'removeWishlistEntry', 'removeSavedEntry'].includes(method)) {
        return { ...result, status: 204, body: null };
      }
      if (method === 'updateCartEntry') {
        return {
          ...result,
          status: 200,
          body: { ...result.body, entry: { ...result.body.entry, quantity: args[2].quantity } },
        };
      }
      if (method === 'addWishlistEntry') {
        return {
          ...result,
          body: { ...result.body, entry: { entryId, productId: args[1].productId, addedAt: now } },
        };
      }
      if (method === 'mergeGuestCart') {
        const items = args[1].items.map((item) => ({
          ...item,
          addedQuantity: item.quantity,
          previousQuantity: 0,
          resultingQuantity: item.quantity,
        }));
        return {
          ...result,
          status: 200,
          revision: authoritative.revision,
          body: {
            ...result.body,
            entry: null,
            items,
            operation: { ...result.body.operation, revision: authoritative.revision },
          },
        };
      }
      return result;
    };
  }
  ['addCartEntry', 'updateCartEntry', 'removeCartEntry', 'addWishlistEntry',
    'removeWishlistEntry', 'saveCartEntry', 'restoreSavedEntry', 'removeSavedEntry', 'mergeGuestCart']
    .forEach((method) => { service[method] = mutationMethod(method); });
  const state = {
    ...commands,
    getState: () => value,
    getProductSourceSelection: getSource,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    installCommerceWriter(guard) {
      writerInstalled = true;
      state.canWriteGuest = guard;
      return () => { state.canWriteGuest = () => false; writerInstalled = false; };
    },
  };
  const controller = createCommerceController({
    state,
    identity,
    service: environment.service ?? service,
    now: () => now,
    recovery,
    coordination,
    guestCommands: environment.guestCommands,
    operationId: environment.operationId ?? (() => operationId),
  });
  t.after(() => controller.dispose());
  return {
    controller,
    commands,
    state,
    identity,
    calls,
    committed,
    recovery,
    registryStorage,
    guestStorage,
    coordination,
    setStorage(next) { guestStorage.value = next; },
    setStatus(status) {
      value = Object.freeze({ ...value, status });
      [...listeners].forEach((listener) => listener(value));
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    setSnapshot(next) { authoritative = next; },
    activate: () => controller.activateAccount('local'),
  };
}
