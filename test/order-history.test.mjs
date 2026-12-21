/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createOrderController } from '../scripts/controllers/order-controller.js';
import createOrderService, { OrderServiceError, validDelivery } from '../scripts/services/order-service.js';
import { selectBuyAgain } from '../scripts/selectors/order-history-selectors.js';
import { validateOrderQuery, isOrderRequestPath } from '../scripts/config/orders.js';
import configuration from '../scripts/config/account.js';
import * as appState from '../scripts/state/app-state.js';
import decorateHistory from '../blocks/order-history/order-history.js';
import decorateDetails from '../blocks/order-details/order-details.js';
import { dom } from './account-ui-fixtures.mjs';
import {
  customerOrder, customerId, orderId, verifiedAuthState,
} from './customer-payment-fixtures.mjs';
import { deferred, session } from './auth-fixtures.mjs';

const detail = () => ({ order: customerOrder(), delivery: { status: 'confirmed', events: [] } });
const summary = () => ({
  orderId,
  orderReference: 'ORD-111111111111',
  source: 'local',
  completedAt: new Date(1000).toISOString(),
  itemCount: 2,
  lineCount: 1,
  thumbnails: [{ name: 'Historical synthetic product', image: null }],
  total: { currency: 'USD', fractionDigits: 2, minorUnits: 200 },
  paymentStatus: 'simulated_paid',
  deliveryStatus: 'confirmed',
});
const result = () => ({
  orders: [summary()], total: 1, page: 1, pageSize: 10,
});
const tick = () => new Promise((resolve) => { setImmediate(resolve); });
function fixture(t, overrides = {}) {
  const identity = verifiedAuthState();
  let state = {
    ...appState.getState(),
    status: 'ready',
    products: [{
      id: 'P001', name: 'Current product', price: 7, availability: true, stock: 10,
    }],
    catalogueRefresh: { status: 'ready', error: null },
    commerce: {
      ...appState.getState().commerce,
      mode: 'account',
      status: 'ready',
      source: 'local',
      owner: { customerId, authEpoch: identity.getIdentityEpoch(), source: 'local' },
      stale: false,
      operation: null,
      backendRevision: 1,
      recoveryStatus: 'clear',
    },
  };
  const pricing = {
    status: 'ready',
    targetCurrency: 'USD',
    revision: 1,
    amounts: { P001: { currency: 'USD', fractionDigits: 2, minorUnits: 700 } },
    configurationAmounts: {},
  };
  const calls = { list: 0, detail: 0, add: [] };
  const controller = createOrderController({
    identity,
    navigation: { canAccess: () => true },
    state: { getState: () => state },
    pricing: { getSnapshot: () => pricing },
    service: {
      async list() { calls.list += 1; return result(); },
      async detail() { calls.detail += 1; return detail(); },
      dispose() {},
      ...overrides.service,
    },
    commerce: {
      async addToCart(...args) {
        calls.add.push(args); return { outcome: 'committed', refresh: 'succeeded', durability: 'durable' };
      },
      ...overrides.commerce,
    },
  });
  t.after(() => controller.dispose());
  return {
    controller,
    identity,
    calls,
    pricing,
    get state() { return state; },
    patch(value) { state = { ...state, ...value }; },
  };
}

test('Order Details hides return summaries and replaces the payment badge only for completed full returns', async (t) => {
  let coverage = 'none';
  let eligible = true;
  let paymentMethod = 'card';
  const f = fixture(t, {
    service: {
      async detail(id, options) {
        assert.equal(options.includeReturns, true);
        return {
          ...detail(),
          order: customerOrder(paymentMethod),
          delivery: {
            status: 'delivered',
            events: [
              { status: 'confirmed', recordedAt: 1000 }, { status: 'processing', recordedAt: 1000 },
              { status: 'out_for_delivery', recordedAt: 1000 }, { status: 'delivered', recordedAt: 1000 },
            ],
          },
          returns: {
            eligibility: { eligible },
            coverage,
            completedQuantity: coverage === 'none' ? 0 : 1,
            pendingQuantity: coverage === 'none' ? 1 : 0,
            requests: [{
              returnId: '11111111-1111-4111-8111-111111111111',
              returnReference: 'RET-SYNTHETIC',
              status: 'requested',
            }],
          },
        };
      },
    },
  });
  const d = dom();
  const block = d.document.createElement('div'); block.className = 'order-details';
  d.document.querySelector('main').append(block);
  const view = decorateDetails(block, { controller: f.controller }); t.after(view.destroy);
  await f.controller.select(orderId);
  assert.equal(block.querySelector('.order-details-returns'), null);
  assert.doesNotMatch(block.textContent, /Pending return items|No completed returns/);
  assert.doesNotMatch(block.textContent, /RET-SYNTHETIC/);
  assert.equal(block.querySelector('.order-details-payment-status').textContent, 'Paid');
  assert.equal(f.controller.getSnapshot().detail.delivery.status, 'delivered');
  assert.deepEqual(f.controller.getSnapshot().detail.order, customerOrder());
  coverage = 'partial'; await f.controller.select(null); await f.controller.select(orderId);
  assert.equal(block.querySelector('.order-details-payment-status').textContent, 'Paid');
  assert.doesNotMatch(block.textContent, /Completed partial return/);
  eligible = false; coverage = 'full';
  await f.controller.select(null); await f.controller.select(orderId);
  assert.equal(block.querySelector('.order-details-payment-status').textContent, 'Returned');
  assert.equal(block.querySelector('.order-details-payment-status').dataset.paid, 'false');
  assert.equal(block.querySelector('a.ds-button-primary'), null);
  assert.deepEqual(f.controller.getSnapshot().detail.order, customerOrder());
  paymentMethod = 'cod'; coverage = 'partial';
  await f.controller.select(null); await f.controller.select(orderId);
  assert.equal(block.querySelector('.order-details-payment-status').textContent, 'Due on Delivery');
  coverage = 'full';
  await f.controller.select(null); await f.controller.select(orderId);
  assert.equal(block.querySelector('.order-details-payment-status').textContent, 'Returned');
  assert.deepEqual(f.controller.getSnapshot().detail.order, customerOrder('cod'));
});

[
  ['none', 'simulated_paid', 'Paid'],
  ['partial', 'simulated_paid', 'Paid'],
  ['full', 'simulated_paid', 'Returned'],
  ['none', 'due_on_delivery', 'Due on Delivery'],
  ['partial', 'due_on_delivery', 'Due on Delivery'],
  ['full', 'due_on_delivery', 'Returned'],
].forEach(([coverage, paymentStatus, expected]) => {
  test(`Order History return badge: ${coverage} with ${paymentStatus}`, async (t) => {
    const order = {
      ...summary(),
      paymentStatus,
      returns: {
        coverage,
        completedQuantity: coverage === 'full' ? 2 : 0,
        pendingQuantity: coverage === 'full' ? 0 : 1,
      },
    };
    const f = fixture(t, {
      service: { async list() { return { ...result(), orders: [order] }; } },
    });
    const d = dom();
    const create = d.document.createElement.bind(d.document);
    d.document.createElement = (tag) => {
      const element = create(tag);
      if (tag === 'select') Object.defineProperty(element, 'value', { writable: true, value: '' });
      return element;
    };
    const block = d.document.createElement('div'); block.className = 'order-history';
    d.document.querySelector('main').append(block);
    const view = decorateHistory(block, { controller: f.controller }); t.after(view.destroy);
    await f.controller.load();
    assert.equal(block.querySelector('.order-history-payment').textContent, expected);
    assert.equal(block.querySelector('.order-history-delivery').textContent, 'Confirmed');
    assert.doesNotMatch(block.querySelector('.order-history-info').textContent, /return/i);
    assert.equal(f.controller.getSnapshot().list.orders[0].paymentStatus, paymentStatus);
    assert.equal(f.controller.getSnapshot().list.orders[0].returns.coverage, coverage);
  });
});

test('query validation bounds filters/pages and limits transport query routes', () => {
  assert.equal(validateOrderQuery({ search: 'wireless ' }).search, 'wireless ');
  for (const input of [{ page: 0 }, { pageSize: 21 }, { status: 'paid' },
    { from: '2026-02-30' }, { from: '2026-12-22', to: '2026-12-21' }]) {
    assert.throws(() => validateOrderQuery(input), TypeError);
  }
  assert.equal(isOrderRequestPath('/v1/customer/orders?page=1&search=laptop+bag'), true);
  assert.equal(isOrderRequestPath('/v1/customer/orders?page=1&page=2'), false);
  assert.equal(isOrderRequestPath('/v1/customer/profile?search=private'), false);
  assert.equal(validDelivery({ status: 'confirmed', events: [] }), true);
  assert.equal(validDelivery({
    status: 'confirmed',
    events: [{ status: 'confirmed', recordedAt: Number.MAX_SAFE_INTEGER }],
  }), false);
  assert.equal(validDelivery({ status: 'returned', events: [{ status: 'confirmed', recordedAt: 1000 }] }), false);
});

test('shared controller coalesces reads/selections and preserves query and list on Back to Orders', async (t) => {
  const f = fixture(t);
  const one = f.controller.acquire(); const two = f.controller.acquire();
  await f.controller.load();
  assert.equal(f.calls.list, 1);
  await Promise.all([f.controller.select(orderId), f.controller.select(orderId)]);
  assert.equal(f.calls.detail, 1);
  assert.equal(f.controller.getSnapshot().detail.order.lines[0].unitPrice.minorUnits, 100);
  await f.controller.select(null);
  assert.equal(f.calls.list, 1);
  assert.equal(f.controller.getSnapshot().list.total, 1);
  one(); assert.ok(f.controller.getSnapshot().owner);
  two(); assert.equal(f.controller.getSnapshot().owner, null);
});

test('retired reads cannot publish after customer switching and logout', async (t) => {
  const pending = deferred();
  const f = fixture(t, { service: { list: () => pending.promise } });
  f.controller.acquire();
  const other = session(Date.now());
  other.customer = { ...other.customer, customerId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };
  f.identity.setIdentity('authenticated', 'login', other);
  f.identity.setIdentity('anonymous', 'logout');
  pending.resolve(result()); await tick();
  assert.equal(f.controller.getSnapshot().owner, null);
  assert.equal(f.controller.getSnapshot().list, null);
  assert.equal(f.controller.getSnapshot().selectedId, null);
});

test('new query aborts old read and retires its late completion', async (t) => {
  const pending = deferred();
  let first = true; let oldOptions;
  const f = fixture(t, {
    service: {
      async list(query, options) {
        if (first) { first = false; oldOptions = options; return pending.promise; }
        return {
          orders: [], total: 0, page: query.page, pageSize: query.pageSize,
        };
      },
    },
  });

  f.controller.acquire(); f.controller.setQuery({ status: 'delivered' }); await f.controller.load();
  assert.equal(oldOptions.signal.aborted, true);
  pending.resolve(result()); await tick();
  assert.equal(f.controller.getSnapshot().list.total, 0);
  assert.equal(f.controller.getSnapshot().query.status, 'delivered');
});

test('closed details and BFCache suspension retire late responses and private data', async (t) => {
  const pending = deferred(); let request;
  const f = fixture(t, {
    service: {
      async detail(id, options) { request = options; return pending.promise; },
    },
  });
  f.controller.acquire(); await f.controller.load();
  const selected = f.controller.select(orderId);
  await f.controller.select(null);
  assert.equal(request.signal.aborted, true);
  pending.resolve(detail()); await selected;
  assert.equal(f.controller.getSnapshot().detail, null);
  f.controller.suspend();
  assert.equal(f.controller.getSnapshot().owner, null);
  assert.equal(f.controller.getSnapshot().list, null);
  f.controller.resume(); await f.controller.load();
  assert.equal(f.controller.getSnapshot().list.total, 1);
});

test('Buy Again cannot bypass pending commerce, recovery or stale catalogue guards', async (t) => {
  const f = fixture(t);
  f.controller.acquire(); await f.controller.load(); await f.controller.select(orderId);
  const { commerce } = f.state;
  for (const change of [{ status: 'loading' }, { recoveryStatus: 'pending' }, { stale: true },
    { operation: { outcome: 'pending', refresh: 'pending' } }]) {
    f.patch({ commerce: { ...commerce, ...change } });
    assert.equal(f.controller.canBuyAgain(), false);
    assert.equal((await f.controller.buyAgain()).added, 0);
  }
  f.patch({ commerce, catalogueRefresh: { status: 'loading', error: null } });
  assert.equal(f.controller.canBuyAgain(), false);
  assert.equal(f.calls.add.length, 0);
});

test('server session rejection clears private reads and blocks admission until identity changes', async (t) => {
  const f = fixture(t, { service: { async detail() { throw new OrderServiceError('INVALID_SESSION', 401); } } });
  f.controller.acquire(); await f.controller.load(); await f.controller.select(orderId);
  assert.equal(f.controller.getSnapshot().owner, null);
  assert.equal(f.controller.getSnapshot().list, null);
  assert.equal(f.controller.getSnapshot().detail, null);
  await f.controller.load(); assert.equal(f.calls.list, 1);
});

test('cookie-switched owner attestation retires existing details before another read', async (t) => {
  let switched = false;
  const f = fixture(t, {
    service: {
      async list() {
        if (switched) throw new OrderServiceError('CUSTOMER_SUPERSEDED', 200);
        return result();
      },
    },
  });
  f.controller.acquire(); await f.controller.load(); await f.controller.select(orderId);
  switched = true;
  await f.controller.load();
  assert.equal(f.controller.getSnapshot().owner, null);
  assert.equal(f.controller.getSnapshot().detail, null);
  assert.equal(f.controller.getSnapshot().selectedId, null);
});

test('Buy Again uses current prices and exact identities; stock, variants and source stay guarded', async (t) => {
  const f = fixture(t);
  f.controller.acquire(); await f.controller.load(); await f.controller.select(orderId);
  const principal = { customerId, epoch: f.identity.getIdentityEpoch() };
  const eligible = selectBuyAgain(detail().order, f.state, f.pricing, principal);
  assert.equal(eligible[0].money.minorUnits, 700);
  assert.equal((await f.controller.buyAgain()).added, 2);
  assert.deepEqual(f.calls.add, [['P001', 2, undefined]]);
  assert.equal(f.controller.getSnapshot().detail.order.lines[0].unitPrice.minorUnits, 100);
  f.patch({ products: [{ ...f.state.products[0], stock: 1 }] });
  assert.equal((await f.controller.buyAgain()).added, 0);
  const { order } = detail();
  order.lines = [{ ...order.lines[0], variantId: 'missing' }];
  assert.equal(selectBuyAgain(order, f.state, f.pricing, principal)[0].eligible, false);
  f.patch({ commerce: { ...f.state.commerce, source: 'dummyjson' } });
  assert.equal(f.controller.canBuyAgain(), false);
});

test('Buy Again preserves partial commits, refresh failures and uncertainty', async (t) => {
  const order = detail();
  order.order.lines = [...order.order.lines,
    { ...order.order.lines[0], productId: 'missing', name: 'Unavailable product' }];
  const f = fixture(t, { service: { async detail() { return order; } } });
  f.controller.acquire(); await f.controller.load(); await f.controller.select(orderId);
  const partial = await f.controller.buyAgain();
  assert.equal(partial.added, 2); assert.deepEqual(partial.unavailable, ['Unavailable product']);
  const refresh = fixture(t, {
    commerce: {
      async addToCart() { return { outcome: 'committed', refresh: 'failed' }; },
    },
  });
  refresh.controller.acquire(); await refresh.controller.load();
  await refresh.controller.select(orderId);
  assert.deepEqual(await refresh.controller.buyAgain(), {
    added: 2, unavailable: [], stopped: true, refreshFailed: true, retired: false,
  });
  const uncertain = fixture(t, { commerce: { async addToCart() { return { outcome: 'uncertain' }; } } });
  uncertain.controller.acquire(); await uncertain.controller.load();
  await uncertain.controller.select(orderId);
  assert.equal((await uncertain.controller.buyAgain()).stopped, true);
});

test('duplicate Buy Again and owner-retired completions never start another addition', async (t) => {
  const pending = deferred();
  const f = fixture(t, { commerce: { addToCart: () => pending.promise } });
  f.controller.acquire(); await f.controller.load(); await f.controller.select(orderId);
  const operation = f.controller.buyAgain();
  assert.equal(await f.controller.buyAgain(), null);
  f.identity.setIdentity('anonymous', 'logout');
  pending.resolve({ outcome: 'committed', refresh: 'succeeded' });
  assert.equal((await operation).retired, true);
  assert.equal(f.controller.getSnapshot().buying, false);
});

test('service validates owner headers, immutable details and exact summaries', async (t) => {
  let body = result(); let owner = customerId;
  const service = createOrderService({
    configuration,
    origin: () => 'http://localhost:3000',
    async fetchImpl(url, options) {
      assert.equal(options.credentials, 'include'); assert.equal(options.method, 'GET');
      return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', 'X-EDS-Customer-Id': owner } });
    },
  });
  t.after(() => service.dispose());
  const options = { customerId, canDispatch: () => true };
  assert.equal((await service.list(validateOrderQuery(), options)).total, 1);
  body = detail();
  assert.equal((await service.detail(orderId, options)).order.lines[0].unitPrice.minorUnits, 100);
  body = { ...body, private: 'unexpected' };
  await assert.rejects(service.detail(orderId, options), (error) => error.code === 'ORDER_RESPONSE_INVALID');
  body = result(); owner = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  await assert.rejects(service.list(validateOrderQuery(), options), (error) => error.code === 'CUSTOMER_SUPERSEDED');
});

test('independent blocks select, close and immediately clear private presentation', async (t) => {
  const f = fixture(t); const d = dom();
  d.document.location.pathname = '/account/orders';
  const create = d.document.createElement.bind(d.document);
  d.document.createElement = (tag) => {
    const element = create(tag);
    if (tag === 'input') { element.setCustomValidity = () => {}; element.reportValidity = () => true; }
    if (tag === 'select') Object.defineProperty(element, 'value', { writable: true, value: '' });
    return element;
  };
  d.window.matchMedia = () => ({ matches: false });
  const history = create('div'); history.className = 'order-history';
  const details = create('div'); details.className = 'order-details';
  d.document.querySelector('main').append(history, details);
  const notices = [];
  const historyView = decorateHistory(history, { controller: f.controller });
  const detailView = decorateDetails(details, {
    controller: f.controller,
    notification: { show: (notice) => notices.push(notice), dispose() {} },
  });
  assert.equal(decorateHistory(history, { controller: f.controller }), historyView);
  assert.equal(decorateDetails(details, { controller: f.controller }), detailView);
  t.after(() => { historyView.destroy(); detailView.destroy(); });
  await f.controller.load();
  assert.equal(details.hidden, true);
  const card = history.querySelector('.order-history-card');
  assert.equal(history.querySelector('input[type="search"]').placeholder, 'Search orders');
  assert.equal(history.querySelectorAll('.order-history-date-range input').length, 2);
  const to = history.querySelectorAll('input[type="date"]')[1];
  assert.equal(to.title, 'To date');
  assert.match(history.querySelector(`#${to.getAttribute('aria-describedby')}`).textContent, /UTC/);
  assert.equal(history.querySelector('.order-history-payment').textContent, 'Paid');
  assert.equal(history.querySelector('.order-history-status-icon').getAttribute('aria-hidden'), 'true');
  assert.doesNotMatch(card.querySelector('.order-history-info').textContent, /\d{1,2}:\d{2}:\d{2}/);
  card.click(); await tick();
  assert.equal(details.hidden, false);
  assert.equal(card.getAttribute('aria-pressed'), 'true');
  assert.match(details.textContent, /Historical synthetic product/);
  assert.match(details.querySelector('.order-details-payment-info').textContent, /Paid/);
  assert.equal(details.querySelector('.order-details-payment-status').title, 'Simulated Paid');
  assert.equal(details.querySelector('.order-details-cart-icon').getAttribute('aria-hidden'), 'true');
  assert.equal(details.querySelectorAll('.order-details-timeline [data-reached="true"]').length, 1);
  assert.equal(details.querySelector('.order-details-quantity').textContent, 'Qty: 2');
  assert.equal(details.querySelectorAll('time').length, 0);
  details.querySelector('.order-details-buy').click(); await tick();
  assert.equal(notices.length, 1);
  assert.equal(details.querySelector('.order-details-feedback').textContent, '');
  details.querySelector('.order-details-back').click(); await tick();
  assert.equal(details.hidden, true);
  assert.equal(history.querySelector('.order-history-card'), card);
  assert.equal(f.calls.list, 1);
  f.identity.setIdentity('anonymous', 'logout');
  assert.equal(history.querySelector('.order-history-card'), null);
  assert.equal(details.textContent.includes('Historical synthetic product'), false);
  historyView.destroy(); assert.equal(history.children.length, 0);
});
