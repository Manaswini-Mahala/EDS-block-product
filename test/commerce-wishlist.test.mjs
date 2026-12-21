/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import decorate from '../blocks/wishlist/wishlist.js';
import { selectWishlist } from '../scripts/selectors/wishlist-selectors.js';
import { buildWishlistShare, shareWishlist } from '../scripts/utils/wishlist-sharing.js';
import createAuthState from '../scripts/state/auth-state.js';
import * as appState from '../scripts/state/app-state.js';
import { dom } from './account-ui-fixtures.mjs';
import { customerId, session, deferred } from './auth-fixtures.mjs';
import { normalizeLocalCatalogue } from '../scripts/services/product-normalizer.js';

const principal = { customerId, epoch: 1 };
const product = (id, name, price, extra = {}) => ({
  id, name, price, sourceCurrency: 'USD', availability: true, stock: 5, ...extra,
});
const products = [product('a', 'Beta', 10), product('b', 'Alpha', 0),
  product('c', 'Gamma', 20, { availability: false })];
const pricing = {
  status: 'ready',
  targetCurrency: 'USD',
  revision: 1,
  amounts: Object.fromEntries(products.map((item) => [
    item.id, { currency: 'USD', minorUnits: item.price * 100, fractionDigits: 2 },
  ])),
  configurationAmounts: {},
};
function snapshot(patch = {}) {
  const state = appState.getState();
  return {
    ...state,
    status: 'ready',
    products,
    wishlistIds: ['a', 'b', 'missing', 'c'],
    catalogueRefresh: { status: 'ready', error: null },
    commerce: {
      ...state.commerce,
      mode: 'account',
      status: 'ready',
      source: 'local',
      stale: false,
      owner: { customerId, authEpoch: principal.epoch, source: 'local' },
      backendRevision: 1,
      recoveryStatus: 'clear',
      operation: null,
      wishlistMetadata: Object.fromEntries(['a', 'b', 'missing', 'c'].map((id, index) => [
        id, { entryId: `private-entry-${id}`, addedAt: index * 100 },
      ])),
    },
    ...patch,
  };
}
const tick = () => new Promise((resolve) => { setImmediate(resolve); });

test('Wishlist resolves the full catalogue, searches names and preserves total count and missing entries', () => {
  const state = snapshot({ keyword: 'unrelated Listing filter', category: 'different category' });
  const all = selectWishlist(state, pricing, principal);
  assert.equal(all.total, 4);
  assert.deepEqual(all.rows.map((row) => row.id), ['c', 'missing', 'b', 'a']);
  assert.equal(all.all.find((row) => row.id === 'missing').product, null);
  assert.equal(all.all.find((row) => row.id === 'missing').canRemove, true);
  assert.equal(all.all.find((row) => row.id === 'c').canAdd, false);
  const filtered = selectWishlist(state, pricing, principal, '  ALPHA ');
  assert.equal(filtered.total, 4);
  assert.deepEqual(filtered.rows.map((row) => row.id), ['b']);
  assert.equal(filtered.all.length, 4);
  assert.equal(selectWishlist(state, pricing, principal, 'none').rows.length, 0);
});

test('Wishlist sorting uses authoritative addedAt and shared prices, including free and unavailable products', () => {
  for (const [sort, expected] of [
    ['name', ['b', 'a', 'c', 'missing']],
    ['low', ['b', 'a', 'c', 'missing']],
    ['high', ['c', 'a', 'b', 'missing']],
  ]) assert.deepEqual(selectWishlist(snapshot(), pricing, principal, '', sort).rows.map((row) => row.id), expected);
  assert.throws(() => selectWishlist(snapshot(), pricing, principal, '', 'random'), TypeError);
  const state = snapshot();
  state.commerce.wishlistMetadata = { a: { entryId: 'private', addedAt: 900 } };
  assert.equal(selectWishlist(state, pricing, principal).rows[0].id, 'a');
  const pendingPrices = { ...pricing, status: 'loading' };
  assert.equal(selectWishlist(state, pendingPrices, principal).all[0].money, null);
});

test('Wishlist suppresses guest and wrong-owner data and honors recovery, reservations and stock capacity', () => {
  const state = snapshot();
  for (const [commerce, access] of [
    [{ ...state.commerce, mode: 'guest' }, principal],
    [state.commerce, null],
    [state.commerce, { ...principal, customerId: 'different' }],
    [state.commerce, { ...principal, epoch: 2 }],
    [{ ...state.commerce, source: 'dummyjson' }, principal],
  ]) assert.equal(selectWishlist({ ...state, commerce }, pricing, access).total, 0);
  for (const commerce of [
    { ...state.commerce, stale: true },
    { ...state.commerce, recoveryStatus: 'unresolved' },
    { ...state.commerce, operation: { outcome: 'pending' } },
    { ...state.commerce, operation: { outcome: 'uncertain' } },
    { ...state.commerce, operation: { outcome: 'committed', refresh: 'failed' } },
  ]) {
    const selected = selectWishlist({ ...state, commerce }, pricing, principal);
    assert.equal(selected.all[0].canAdd, false);
    assert.equal(selected.all[0].canRemove, false);
  }
  state.cart = [{
    productId: 'a', quantity: 5, reservedQuantity: 2, entryId: 'cart-private',
  }];
  const selected = selectWishlist(state, pricing, principal);
  assert.equal(selected.all[0].canAdd, false);
  assert.equal(selected.all[0].canRemove, true);
  assert.equal(selectWishlist({ ...state, payment: { status: 'unknown' } }, pricing, principal).all[1].canAdd, false);
});

test('Wishlist sharing includes the complete catalogue-resolved list and public source links only', () => {
  const selected = selectWishlist(snapshot(), pricing, principal, 'alpha');
  const data = buildWishlistShare(selected.all, 'local', 'https://store.example/account/wishlist?private=secret', 'Saved Items');
  assert.match(data.text, /Beta\nhttps:\/\/store.example\/product\?productId=a&source=local/);
  assert.match(data.text, /Alpha/);
  assert.match(data.text, /Gamma/);
  assert.doesNotMatch(JSON.stringify(data), /private|secret|entry|customer|aaaaaaaa|missing/);
  assert.match(buildWishlistShare(selected.all, 'dummyjson', 'https://store.example', 'Saved Items').text, /source=dummyjson/);
  assert.equal(buildWishlistShare([{ product: null }], 'local', 'https://store.example', 'Saved Items'), null);
  assert.throws(() => buildWishlistShare(selected.all, 'local', 'file:///untrusted-origin', 'Saved Items'), TypeError);
});

test('native sharing, cancellation, clipboard fallback, failures and retired completions remain distinct', async () => {
  const data = { title: 'Saved Items', text: 'Beta\nhttps://store.example/product?productId=a&source=local' };
  let native;
  let copied;
  assert.equal(await shareWishlist(data, { navigator: { async share(value) { native = value; } } }), 'shared');
  assert.equal(native, data);
  assert.equal(await shareWishlist(data, {
    navigator: {
      async share() { throw new DOMException('Cancelled', 'AbortError'); },
    },
  }), 'cancelled');
  assert.equal(await shareWishlist(data, {
    navigator: {
      share() { throw new Error('Must not call native sharing'); },
      canShare: () => false,
      clipboard: { async writeText(value) { copied = value; } },
    },
  }), 'copied');
  assert.equal(copied, data.text);
  await assert.rejects(shareWishlist(data, { navigator: {} }), /Clipboard unavailable/);
  await assert.rejects(shareWishlist(data, {
    navigator: {
      async share() { throw new Error('Permission denied'); },
    },
  }), /Permission denied/);
  let current = true;
  assert.equal(await shareWishlist(data, {
    isCurrent: () => current,
    navigator: {
      async share() { current = false; },
    },
  }), 'retired');
});

function ui(t, options = {}) {
  const d = dom();
  d.document.location.href = 'http://localhost:3000/account/wishlist';
  const metadata = d.document.createElement('meta');
  metadata.name = 'custom-meta-key';
  metadata.content = 'product-source';
  const metadataValue = d.document.createElement('meta');
  metadataValue.name = 'custom-meta-value';
  metadataValue.content = 'local';
  d.document.head.append(metadata, metadataValue);
  const identity = createAuthState();
  identity.setIdentity('authenticated', 'restored', session(Date.now()));
  let state = snapshot();
  state.commerce.owner = { ...state.commerce.owner, authEpoch: identity.getIdentityEpoch() };
  const listeners = new Set();
  const navigationListeners = new Set();
  const pricingListeners = new Set();
  const calls = [];
  const notifications = [];
  const subscribe = (collection) => (listener) => {
    collection.add(listener); listener(); return () => collection.delete(listener);
  };
  const publish = (patch) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  };
  const committed = {
    outcome: 'committed', code: null, durability: 'durable', refresh: 'succeeded',
  };
  const controller = {
    async addToCart(...args) { calls.push(['add', ...args]); return committed; },
    async setWishlistSelected(id, selected) {
      calls.push(['remove', id, selected]);
      publish({ wishlistIds: state.wishlistIds.filter((value) => value !== id) });
      return committed;
    },
    async recoverCommerce() { calls.push(['recover']); return committed; },
    async refreshCommerce() { calls.push(['refresh']); return committed; },
    async retryGuestMerge() { calls.push(['merge']); return committed; },
    ...options.controller,
  };
  const block = d.document.createElement('div');
  block.className = 'wishlist';
  block.innerHTML = options.authoring ?? '';
  d.document.querySelector('main').append(block);
  const instance = decorate(block, {
    state: {
      getState: () => state,
      subscribe: subscribe(listeners),
      getProductSourceSelection: () => ({ source: 'local', explicit: true }),
      resolveProductSourceSelection: () => ({ source: 'local', explicit: true }),
      initialize: async () => state,
      refreshProducts: async () => state,
    },
    identity,
    controller,
    navigation: { canAccess: () => true, subscribe: subscribe(navigationListeners) },
    pricing: { getSnapshot: () => pricing, subscribe: subscribe(pricingListeners), refresh() {} },
    notification: { show: (notice) => notifications.push(notice), dispose() {} },
    ...options.dependencies,
  });
  t.after(() => instance?.destroy());
  return {
    ...d,
    block,
    instance,
    identity,
    calls,
    notifications,
    publish,
    getState: () => state,
    listeners,
    navigationListeners,
    pricingListeners,
  };
}

test('Wishlist block adds one, retains Wishlist, removes by heart and permits unavailable entry removal', async (t) => {
  const f = ui(t);
  const row = () => f.block.querySelector('[data-presentation="wishlist"]');
  assert.equal(f.block.querySelectorAll('.product-card-view').length, 4);
  assert.equal(row().querySelector('button.product-card-view-add').disabled, true);
  const beta = Array.from(f.block.querySelectorAll('.product-card-view'))
    .find((card) => card.textContent.includes('Beta'));
  beta.querySelector('.product-card-view-add').click();
  await tick();
  assert.deepEqual(f.calls[0], ['add', 'a', 1, undefined]);
  assert.equal(f.notifications.length, 1);
  assert.equal(f.block.querySelector('.wishlist-feedback').textContent, '');
  assert.equal(f.getState().wishlistIds.includes('a'), true);
  beta.querySelector('.product-card-view-heart').click();
  await tick();
  assert.deepEqual(f.calls[1], ['remove', 'a', false]);
  assert.equal(f.notifications.length, 2);
  assert.equal(f.block.querySelectorAll('.product-card-view').length, 3);
  f.block.querySelector('.wishlist-unavailable button').click();
  await tick();
  assert.deepEqual(f.calls[2], ['remove', 'missing', false]);
  assert.equal(f.notifications.length, 3);
});

test('Wishlist block prevents duplicate clicks, shares all rows and announces rejected operations', async (t) => {
  const pending = deferred();
  let requests = 0;
  let shared;
  const f = ui(t, {
    controller: { addToCart() { requests += 1; return pending.promise; } },
    dependencies: { share: async (value) => { shared = value; return 'copied'; } },
  });
  const beta = Array.from(f.block.querySelectorAll('.product-card-view'))
    .find((card) => card.textContent.includes('Beta'));
  const add = beta.querySelector('.product-card-view-add');
  add.click(); add.click();
  assert.equal(requests, 1);
  assert.equal(add.disabled, true);
  assert.equal(add.getAttribute('aria-busy'), 'true');
  pending.resolve({ outcome: 'rejected', code: 'COMMERCE_STOCK_EXCEEDED' });
  await tick();
  assert.match(f.block.querySelector('.wishlist-feedback').textContent, /stock/);
  const search = f.block.querySelector('input');
  search.value = 'alpha'; search.dispatchEvent(new f.Event('input'));
  assert.equal(f.getState().wishlistIds.length, 4);
  assert.equal(f.block.querySelectorAll('[data-presentation="wishlist"]').length, 1);
  const shareButton = f.block.querySelector('[data-action="share"]');
  assert.equal(shareButton.getAttribute('aria-label'), 'Share Wishlist');
  assert.equal(shareButton.title, 'Share Wishlist');
  assert.equal(shareButton.textContent, '');
  assert.equal(shareButton.querySelector('.wishlist-share-icon').getAttribute('aria-hidden'), 'true');
  assert.equal(shareButton.previousElementSibling.className, 'wishlist-sort');
  assert.equal(f.block.querySelector('.wishlist-toolbar'), null);
  shareButton.click();
  await tick();
  assert.match(shared.text, /Beta/);
  assert.match(shared.text, /Gamma/);
  assert.equal(f.block.querySelector('.wishlist-feedback').textContent, '');
  assert.equal(f.notifications.at(-1).message, 'Wishlist copied to clipboard.');
});

test('Wishlist clears private cards immediately on identity retirement, BFCache hiding and teardown', async (t) => {
  const pending = deferred();
  const f = ui(t, { controller: { addToCart: () => pending.promise } });
  const beta = Array.from(f.block.querySelectorAll('.product-card-view'))
    .find((card) => card.textContent.includes('Beta'));
  beta.querySelector('.product-card-view-add').click();
  f.identity.setIdentity('anonymous', 'logout');
  assert.equal(f.block.querySelectorAll('.product-card-view').length, 0);
  assert.equal(f.block.querySelector('h1'), null);
  assert.equal(f.block.querySelector('[data-action="share"]').disabled, true);
  pending.resolve({ outcome: 'committed', refresh: 'succeeded', durability: 'durable' });
  await tick();
  assert.equal(f.block.querySelector('.wishlist-feedback').textContent, '');
  assert.equal(f.notifications.length, 0);
  f.instance.destroy();
  assert.equal(f.listeners.size + f.navigationListeners.size + f.pricingListeners.size, 0);
  assert.equal(f.block.children.length, 0);
  const restored = ui(t);
  restored.window.dispatchEvent(new restored.Event('pagehide'));
  assert.equal(restored.block.querySelectorAll('.product-card-view').length, 0);
  restored.window.dispatchEvent(new restored.Event('pageshow'));
  assert.equal(restored.block.querySelectorAll('.product-card-view').length, 4);
});

test('Wishlist exposes empty, no-results, catalogue errors and account recovery without guest fallback', (t) => {
  const f = ui(t);
  f.publish({ wishlistIds: [] });
  assert.match(f.block.querySelector('.wishlist-status').textContent, /empty/);
  assert.equal(f.block.querySelector('[data-action="share"]').disabled, true);
  f.publish({ wishlistIds: ['a'] });
  const search = f.block.querySelector('input');
  search.value = 'none'; search.dispatchEvent(new f.Event('input'));
  assert.match(f.block.querySelector('.wishlist-status').textContent, /No saved items/);
  f.publish({ catalogueRefresh: { status: 'error', error: 'unavailable' } });
  assert.equal(f.block.querySelector('[data-action="retry"]').hidden, false);
  const state = f.getState();
  f.publish({ commerce: { ...state.commerce, stale: true } });
  assert.equal(f.block.querySelector('[data-action="refresh"]').hidden, false);
  f.publish({ commerce: { ...state.commerce, mode: 'guest', owner: null }, wishlistIds: ['a'] });
  assert.equal(f.block.querySelectorAll('.product-card-view').length, 0);
});

test('Wishlist retires account switching, source changes and removed blocks without stale selections', async (t) => {
  const f = ui(t);
  const other = session(Date.now());
  other.customer = { ...other.customer, customerId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };
  f.identity.setIdentity('authenticated', 'login', other);
  assert.equal(f.block.querySelector('h1'), null);
  assert.equal(f.block.querySelectorAll('.product-card-view-heart').length, 0);
  f.publish({
    commerce: {
      ...f.getState().commerce,
      owner: { customerId: other.customer.customerId, authEpoch: f.identity.getIdentityEpoch(), source: 'local' },
    },
  });
  assert.equal(f.block.querySelectorAll('.product-card-view').length, 4);
  f.publish({ commerce: { ...f.getState().commerce, source: 'dummyjson' } });
  assert.equal(f.block.querySelectorAll('.product-card-view').length, 0);
  f.block.remove();
  await tick();
  assert.equal(f.listeners.size + f.navigationListeners.size + f.pricingListeners.size, 0);
});

test('Wishlist sharing cancellation is silent and failed sharing remains retryable and accessible', async (t) => {
  let outcome = 'cancelled';
  const f = ui(t, {
    dependencies: {
      share: async () => {
        if (outcome === 'error') throw new Error('Permission denied');
        return outcome;
      },
    },
  });
  const share = f.block.querySelector('[data-action="share"]');
  share.click();
  await tick();
  assert.equal(f.block.querySelector('.wishlist-feedback').textContent, '');
  assert.equal(share.disabled, false);
  outcome = 'error';
  share.click();
  await tick();
  assert.match(f.block.querySelector('.wishlist-feedback').textContent, /could not be shared/);
  assert.equal(f.block.querySelector('.wishlist-feedback').getAttribute('aria-live'), 'off');
  assert.equal(f.notifications.at(-1).type, 'error');
  assert.equal(share.disabled, false);
});

test('Wishlist preserves default variant identity, inventory capacity and shared Money authority', async () => {
  const records = JSON.parse(await readFile(new URL('../data/products.json', import.meta.url), 'utf8'));
  const catalogue = normalizeLocalCatalogue(records.map((record) => ({ ...record, stock: 3 })));
  const laptop = catalogue.find((item) => (
    item.variantGroups?.length && item.availability !== false && item.stock > 0
  ));
  assert.ok(laptop);
  const group = laptop.variantGroups[0];
  const option = group.options.find((item) => item.id === group.defaultVariantId);
  const money = { currency: 'EUR', minorUnits: 12345, fractionDigits: 2 };
  const state = snapshot({
    products: catalogue,
    wishlistIds: [laptop.id],
    cart: [],
  });
  state.commerce.wishlistMetadata = { [laptop.id]: { entryId: 'private-default', addedAt: 1 } };
  const prices = { ...pricing, targetCurrency: 'EUR', amounts: { [laptop.id]: money } };
  const row = selectWishlist(state, prices, principal).rows[0];
  assert.equal(row.variantId, undefined);
  assert.equal(row.product.sku, option.sku);
  assert.equal(row.product.price, option.overrides.price ?? laptop.price);
  assert.equal(row.money, money);
  assert.equal(row.canAdd, true);
  assert.ok(Number.isSafeInteger(row.product.stock) && row.product.stock > 0);
  state.cart = [{ productId: laptop.id, quantity: row.product.stock }];
  assert.equal(selectWishlist(state, prices, principal).rows[0].canAdd, false);
});

test('Wishlist handles catalogue loading and retries failed prices without inventing prices', async (t) => {
  let prices = { ...pricing, status: 'error' };
  let attempts = 0;
  const listeners = new Set();
  const f = ui(t, {
    dependencies: {
      pricing: {
        getSnapshot: () => prices,
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        refresh() { attempts += 1; prices = pricing; listeners.forEach((listener) => listener()); },
      },
    },
  });

  assert.match(f.block.querySelector('.wishlist-status').textContent, /Prices could not be loaded/);
  assert.equal(f.block.querySelector('.product-card-view-price').textContent, 'Price unavailable');
  f.block.querySelector('[data-action="retry"]').click();
  await tick();
  assert.equal(attempts, 1);
  assert.equal(f.block.querySelector('[data-action="retry"]').hidden, true);
  f.publish({ catalogueRefresh: { status: 'loading', error: null } });
  assert.match(f.block.querySelector('.wishlist-status').textContent, /Loading/);
  assert.equal(f.block.querySelector('.product-card-view-add').disabled, true);
});

test('Wishlist leaves the heading to authored content and renders no duplicate description', (t) => {
  const f = ui(t, {
    authoring: '<div><div>Heading</div><div>Saved Items</div></div><div><div>Description</div><div>Old description</div></div>',
  });
  const authored = f.document.createElement('h1');
  authored.textContent = 'Saved Items';
  f.document.querySelector('main').prepend(authored);
  assert.equal(f.block.querySelectorAll('h1').length, 0);
  assert.equal(f.block.querySelectorAll('.wishlist-description').length, 0);
  assert.equal(f.block.querySelector('nav'), null);
  assert.equal(authored.hidden, false);
  assert.equal(f.block.querySelector('select').className, 'ds-control');
});
