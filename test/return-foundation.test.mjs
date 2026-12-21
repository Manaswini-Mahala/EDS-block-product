/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createReturnService, { ReturnServiceError } from '../scripts/services/return-service.js';
import createReturnState from '../scripts/state/return-state.js';
import createReturnRecoveryService from '../scripts/services/return-recovery-service.js';
import { createReturnController } from '../scripts/controllers/return-controller.js';
import createOrderService from '../scripts/services/order-service.js';
import createCustomerHttpService from '../scripts/services/customer-http-service.js';
import { createOrderController } from '../scripts/controllers/order-controller.js';
import { selectReturnNavigation } from '../scripts/selectors/return-selectors.js';
import {
  validReturnDetails, validReturnEligibility, validReturnPreview, validRefundBreakdown,
} from '../scripts/services/return-validation.js';
import { isReturnRequestPath } from '../scripts/config/returns.js';
import { isOrderRequestPath, validateOrderQuery } from '../scripts/config/orders.js';
import createEventBus from '../scripts/events/event-bus.js';
import { applicationEventValidators, APPLICATION_EVENTS } from '../scripts/events/application-events.js';
import configuration from '../scripts/config/account.js';
import {
  customerOrder, customerId, orderId, submissionId, verifiedAuthState,
} from './customer-payment-fixtures.mjs';
import { deferred, session } from './auth-fixtures.mjs';

const returnId = '33333333-3333-4333-8333-333333333333';
const lineId = `${orderId}:0`;
const tick = () => new Promise((resolve) => { setImmediate(resolve); });
const refund = (quantity = 1) => ({
  currency: 'USD',
  fractionDigits: 2,
  subtotalMinor: 100 * quantity,
  discountMinor: 0,
  taxMinor: 0,
  shippingMinor: 0,
  merchandiseTotalMinor: 100 * quantity,
  totalMinor: 100 * quantity,
  paymentCollection: 'simulated_paid',
  simulated: true,
});
const eligibility = (id = orderId) => ({
  orderId: id,
  orderReference: `ORD-${id.replaceAll('-', '').slice(0, 12).toUpperCase()}`,
  eligible: true,
  reason: null,
  deliveredAt: 1000,
  eligibleUntil: 300000,
  products: [{
    lineId: `${id}:0`,
    productId: 'P001',
    variantId: null,
    name: 'Historical synthetic product',
    image: null,
    purchasedQuantity: 2,
    reservedQuantity: 0,
    remainingQuantity: 2,
  }],
  paymentCollection: 'simulated_paid',
  currency: 'USD',
  reasons: ['damaged', 'wrong_item'],
});
const input = () => ({
  orderId,
  items: [{
    lineId, quantity: 1, reason: 'damaged', comment: null,
  }],
  attachments: [],
});
function preview(quantity = 1) {
  return {
    orderId,
    items: [{
      ...input().items[0],
      quantity,
      reason: '',
      productId: 'P001',
      variantId: null,
      ranges: [{ start: 0, end: quantity }],
      refund: refund(quantity),
    }],
    estimatedRefund: refund(quantity),
    deliveredAt: 1000,
    eligibleUntil: 300000,
  };
}
function details(status = 'requested') {
  const chain = ['requested', 'approved', 'pickup_scheduled', 'item_received', 'refund_processing', 'completed'];
  const statuses = status === 'rejected' ? ['requested', 'rejected'] : chain.slice(0, chain.indexOf(status) + 1);
  return {
    ...preview(),
    items: [{ ...preview().items[0], reason: 'damaged' }],
    returnId,
    returnReference: `RET-${returnId.replaceAll('-', '').toUpperCase()}`,
    orderReference: 'ORD-111111111111',
    policyRevision: 1,
    requestedAt: 2000,
    attachments: [],
    status,
    approvedRefund: statuses.includes('approved') ? refund() : null,
    simulatedCompletedRefund: status === 'completed' ? refund() : null,
    events: statuses.map((value, index) => ({ status: value, recordedAt: 2000 + index * 1000 })),
  };
}
const eligibleList = () => ({
  orders: [{
    orderId,
    orderReference: 'ORD-111111111111',
    deliveredAt: 1000,
    eligibleUntil: 300000,
    currency: 'USD',
    paymentCollection: 'simulated_paid',
    remainingQuantity: 2,
  }],
  total: 1,
  page: 1,
  pageSize: 10,
});
const history = () => ({
  returns: [], total: 0, page: 1, pageSize: 10,
});
function storage() {
  const values = new Map();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}
const locks = { request: async (name, options, callback) => callback({ name }) };
function fixture(t, overrides = {}) {
  const identity = overrides.identity ?? verifiedAuthState();
  const state = createReturnState();
  const saved = overrides.storage ?? storage();
  const events = createEventBus({ validators: applicationEventValidators });
  const calls = {
    eligible: 0, history: 0, submit: [], detail: 0, lookup: 0,
  };
  const service = {
    async eligibleOrders(page) { calls.eligible += 1; return { ...eligibleList(), ...page }; },
    async eligibleOrder(id) { return eligibility(id); },
    async preview(value) { return preview(value.items[0].quantity); },
    async submit(value, key, options) {
      calls.submit.push({ value, key }); options
        .onDispatch?.(); return details();
    },
    async history(page) { calls.history += 1; return { ...history(), ...page }; },
    async detail() { calls.detail += 1; return details(); },
    async submission() { calls.lookup += 1; return details(); },
    dispose() {},
    ...overrides.service,
  };
  const controller = createReturnController({
    identity,
    state,
    service,
    navigation: { canAccess: () => true },
    events,
    uuid: () => submissionId,
    recovery: (id, current) => createReturnRecoveryService({
      customerId: id, current, getStorage: () => saved, locks,
    }),
    ...overrides.controller,
  });
  t.after(() => controller.dispose());
  return {
    controller, identity, state, saved, calls, events,
  };
}
async function review(f) {
  await f.controller.selectOrder(orderId);
  await f.controller.next();
  f.controller.setQuantity(lineId, 1);
  await f.controller.next();
  f.controller.setDetails(lineId, 'damaged');
  await f.controller.next();
  await f.controller.next();
  const unchanged = f.controller.getSnapshot();
  f.controller.setQuantity(lineId, 1);
  f.controller.setDetails(lineId, 'damaged');
  await f.controller.selectOrder(orderId);
  assert.equal(f.controller.getSnapshot(), unchanged);
}
function transport(t, responses) {
  const calls = [];
  const service = createReturnService({
    configuration,
    origin: () => 'http://localhost:3000',
    async fetchImpl(url, options) {
      calls.push({ url, options });
      const path = new URL(url).pathname;
      const body = path === '/v1/customer/auth/csrf' ? { csrfToken: 'A'.repeat(43), expiresAt: 99999 } : responses(path, options);
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: {
          'Content-Type': 'application/json', 'X-EDS-Customer-ID': customerId,
        },
      });
    },
  });
  t.after(() => service.dispose());
  return { service, calls, options: { customerId, canDispatch: () => true } };
}

test('submission lookup validates the exact response and key and only uses credentialed GET', async (t) => {
  const key = 'abcdefab-abcd-4abc-8abc-abcdefabcdef';
  let response = { idempotencyKey: key, return: details() };
  const h = transport(t, () => response);
  const result = await h.service.submission(key.toUpperCase(), h.options);
  assert.equal(result.returnId, returnId);
  assert.ok(Object.isFrozen(result));
  assert.equal(h.calls[0].url.endsWith(`/returns/submissions/${key}`), true);
  assert.equal(h.calls[0].options.method, 'GET');
  assert.equal(h.calls[0].options.credentials, 'include');
  assert.equal(h.calls[0].options.body, undefined);
  for (const invalid of [
    { return: details() },
    { idempotencyKey: submissionId, return: details() },
    { idempotencyKey: key, return: null },
    { idempotencyKey: key, return: { ...details(), events: [] } },
    { idempotencyKey: key, return: { ...details(), extra: 'private' } },
    { idempotencyKey: key, return: details(), extra: true },
  ]) {
    response = invalid;
    await assert.rejects(
      h.service.submission(key, h.options),
      (error) => error.code === 'RETURN_RESPONSE_INVALID',
    );
  }
  const count = h.calls.length;
  await assert.rejects(
    h.service.submission('not-a-uuid', h.options),
    (error) => error.code === 'INVALID_REQUEST',
  );
  assert.equal(h.calls.length, count);
  assert.ok(h.calls.every(({ options }) => options.method === 'GET'));
});

test('concurrent recovery calls coalesce one key lookup under the existing Web Lock', async (t) => {
  const saved = storage();
  saved.setItem(
    `product-discovery.return-submission.v1.${customerId}`,
    JSON.stringify({ version: 1, key: submissionId, returnId: null }),
  );
  const pending = deferred();
  let reads = 0;
  const f = fixture(t, {
    storage: saved,
    service: {
      async submission(key) {
        reads += 1; assert.equal(key, submissionId); return pending.promise;
      },
    },
  });
  f.controller.acquire();
  const first = f.controller.recover();
  const second = f.controller.recover();
  assert.equal(first, second);
  await tick();
  assert.equal(reads, 1);
  await assert.rejects(f.controller.submit(), ReturnServiceError);
  pending.resolve(details());
  await Promise.all([first, second]);
  assert.equal(f.controller.getSnapshot().recovery.status, 'clear');
  assert.equal(saved.values.size, 0);
  assert.equal(f.calls.submit.length, 0);
});

test('logout aborts pending recovery and cannot consume its receipt or publish late private results', async (t) => {
  const saved = storage();
  const name = `product-discovery.return-submission.v1.${customerId}`;
  const raw = JSON.stringify({ version: 1, key: submissionId, returnId: null });
  saved.setItem(name, raw);
  const pending = deferred();
  let request;
  const f = fixture(t, {
    storage: saved,
    service: {
      async submission(key, options) { request = options; return pending.promise; },
    },
  });
  f.controller.acquire();
  const recovery = f.controller.recover();
  await tick();
  f.identity.setIdentity('anonymous', 'logout');
  assert.equal(request.signal.aborted, true);
  pending.resolve(details());
  await recovery;
  assert.equal(f.controller.getSnapshot().owner, null);
  assert.equal(f.controller.getSnapshot().details.data, null);
  assert.equal(saved.getItem(name), raw);
  assert.equal(f.calls.submit.length, 0);
});

test('malformed results, mismatched known IDs and unavailable coordination preserve recovery locks', async (t) => {
  for (const scenario of ['malformed', 'mismatched', 'busy']) {
    const saved = storage();
    saved.setItem(`product-discovery.return-submission.v1.${customerId}`, JSON.stringify({
      version: 1, key: submissionId, returnId: scenario === 'mismatched' ? submissionId : null,
    }));
    const f = fixture(t, {
      storage: saved,
      service: scenario === 'malformed'
        ? { async submission() { return { ...details(), events: [] }; } } : {},
      controller: scenario === 'busy' ? {
        recovery: (id, current) => createReturnRecoveryService({
          customerId: id,
          current,
          getStorage: () => saved,
          locks: { request: async (name, options, callback) => callback(null) },
        }),
      } : {},
    });
    f.controller.acquire(); await f.controller.recover();
    assert.equal(f.controller.getSnapshot().recovery.status, 'blocked');
    assert.equal(f.controller.getSnapshot().details.data, null);
    assert.equal(saved.values.size, 1);
    assert.equal(f.calls.submit.length, 0);
    assert.throws(() => f.controller.startNew(), ReturnServiceError);
  }
});

test('return requests enforce the exact 65536-byte UTF-8 boundary before CSRF or dispatch', async (t) => {
  const selected = {
    orderId,
    items: Array.from({ length: 100 }, (_, index) => ({
      lineId: `${orderId}:${index}`, quantity: 1, reason: 'damaged', comment: '',
    })).sort((a, b) => a.lineId.localeCompare(b.lineId)),
    attachments: [],
  };
  let remaining = 65536 - Buffer.byteLength(JSON.stringify(selected));
  selected.items.forEach((item) => {
    const length = Math.min(remaining, 1000);
    item.comment = 'x'.repeat(length);
    remaining -= length;
  });
  assert.equal(remaining, 0);
  assert.equal(Buffer.byteLength(JSON.stringify(selected)), 65536);
  const h = transport(t, () => ({
    ...details(),
    items: selected.items.map((item) => ({
      ...item,
      productId: 'P001',
      variantId: null,
      ranges: [{ start: 0, end: 1 }],
      refund: refund(),
    })),
    estimatedRefund: refund(100),
  }));
  await h.service.submit(selected, submissionId, h.options);
  assert.equal(Buffer.byteLength(h.calls.at(-1).options.body), 65536);
  const count = h.calls.length;
  const larger = structuredClone(selected);
  larger.items.at(-1).comment += 'é';
  assert.equal(Buffer.byteLength(JSON.stringify(larger)), 65538);
  await assert.rejects(
    h.service.submit(larger, submissionId, h.options),
    (error) => error.code === 'CUSTOMER_REQUEST_TOO_LARGE' && !error.uncertain,
  );
  assert.equal(h.calls.length, count);
});

test('streamed return responses allow exactly 262144 bytes without increasing other endpoint limits', async (t) => {
  let maximum = 262144;
  let cancelled = false;
  const fetchImpl = async () => {
    const json = JSON.stringify(details());
    const body = new TextEncoder().encode(json + ' '.repeat(maximum - Buffer.byteLength(json)));
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(body.slice(0, 10000));
        controller.enqueue(body.slice(10000));
        if (maximum === 262144) controller.close();
      },
      cancel() { cancelled = true; },
    }), { headers: { 'Content-Type': 'application/json', 'X-EDS-Customer-ID': customerId } });
  };
  const service = createReturnService({ configuration, fetchImpl, origin: () => 'http://localhost:3000' });
  const ordinary = createCustomerHttpService({
    configuration: () => configuration, fetchImpl, origin: () => 'http://localhost:3000',
  });
  t.after(() => { service.dispose(); ordinary.dispose(); });
  const options = { customerId, canDispatch: () => true };
  assert.equal((await service.detail(returnId, options)).returnId, returnId);
  await assert.rejects(
    ordinary.request('/v1/customer/profile', 'GET', undefined, {}),
    (error) => error.code === 'CUSTOMER_RESPONSE_INVALID',
  );
  maximum += 1;
  await assert.rejects(
    service.detail(returnId, options),
    (error) => error.code === 'CUSTOMER_RESPONSE_INVALID' && !error.uncertain,
  );
  assert.equal(cancelled, true);
});

test('state suppresses no-ops and replaces retired notifications with the newest immutable snapshot', () => {
  const state = createReturnState();
  state.setOwner({ customerId, epoch: 1 });
  const first = [];
  const second = [];
  let started = false;
  const offFirst = state.subscribe((snapshot) => {
    first.push(snapshot.revision);
    if (started && snapshot.recovery.status === 'pending') {
      state.setRecovery({ status: 'blocked', ticket: snapshot.recovery.ticket, error: null });
    }
  });
  const offSecond = state.subscribe((snapshot) => second.push(snapshot));
  started = true;
  state.setRecovery({ status: 'pending', ticket: { version: 1, key: submissionId, returnId: null }, error: null });
  assert.equal(second.at(-1).recovery.status, 'blocked');
  assert.equal(second.some((snapshot) => snapshot.recovery.status === 'pending'), false);
  assert.ok(first.length > second.length);
  const current = state.getSnapshot();
  state.setRecovery(current.recovery);
  assert.equal(state.getSnapshot(), current);
  offFirst(); offSecond();
});

test('server authentication rejection and actual BFCache events clear private drafts and retire reads', async (t) => {
  const denied = fixture(t, {
    service: {
      async eligibleOrders() { throw new ReturnServiceError('INVALID_SESSION', 401); },
    },
  });
  denied.controller.acquire();
  await tick();
  assert.equal(denied.controller.getSnapshot().owner, null);
  assert.throws(() => denied.controller.startNew(), ReturnServiceError);
  const window = new EventTarget();
  const f = fixture(t, { controller: { document: { defaultView: window } } });
  f.controller.acquire(); await tick(); await review(f);
  window.dispatchEvent(new Event('pagehide'));
  assert.equal(f.controller.getSnapshot().owner, null);
  assert.equal(f.controller.getSnapshot().draft.items.length, 0);
  const event = new Event('pageshow');
  Object.defineProperty(event, 'persisted', { value: true });
  window.dispatchEvent(event);
  await tick();
  assert.equal(f.controller.getSnapshot().owner.customerId, customerId);
  assert.equal(f.controller.getSnapshot().draft.orderId, null);
});

test('confirmed in-memory submissions survive cleanup failures and can safely acknowledge the same receipt', async (t) => {
  const saved = storage();
  let unavailable = true;
  const originalRemove = saved.removeItem;
  saved.removeItem = (key) => {
    if (unavailable) throw new Error('Simulated storage failure');
    return originalRemove(key);
  };
  const f = fixture(t, { storage: saved });
  f.controller.acquire(); await tick(); await review(f); f.controller.confirm(true);
  assert.equal((await f.controller.submit()).returnId, returnId);
  assert.equal(f.controller.getSnapshot().submission.status, 'completed');
  assert.equal(f.controller.getSnapshot().recovery.status, 'blocked');
  assert.throws(() => f.controller.startNew(), ReturnServiceError);
  unavailable = false;
  await f.controller.recover();
  assert.equal(f.controller.getSnapshot().recovery.status, 'clear');
  assert.equal(f.calls.submit.length, 1);
  f.controller.startNew();
});

test('changed opaque recovery evidence cannot acknowledge an unrelated key during a detail lookup', async (t) => {
  const saved = storage();
  const name = `product-discovery.return-submission.v1.${customerId}`;
  saved.setItem(name, JSON.stringify({ version: 1, key: submissionId, returnId }));
  const pending = deferred();
  const f = fixture(t, {
    storage: saved, service: { async submission() { return pending.promise; } },
  });
  f.controller.acquire(); await tick();
  saved.setItem(name, JSON.stringify({ version: 1, key: orderId, returnId }));
  pending.resolve(details()); await tick();
  assert.equal(f.controller.getSnapshot().recovery.error.code, 'RETURN_RECOVERY_SUPERSEDED');
  assert.equal(f.controller.getSnapshot().details.data, null);
  assert.equal(JSON.parse(saved.getItem(name)).key, orderId);
});

test('reentrant customer retirement during committed submission cannot publish private data into the new owner', async (t) => {
  const f = fixture(t);
  f.controller.acquire(); await tick(); await review(f); f.controller.confirm(true);
  const other = session(Date.now());
  other.customer = { ...other.customer, customerId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };
  const off = f.controller.subscribe((snapshot) => {
    if (snapshot.submission.status === 'completed' && snapshot.owner.customerId === customerId) {
      f.identity.setIdentity('authenticated', 'login', other);
    }
  });
  t.after(off);
  assert.equal(await f.controller.submit(), null);
  const current = f.controller.getSnapshot();
  assert.equal(current.owner.customerId, other.customer.customerId);
  assert.equal(current.details.data, null);
  assert.equal(current.selectedReturnId, null);
  assert.equal(current.submission.key, null);
  assert.equal(current.recovery.ticket, null);
  assert.equal(f.saved.values.size, 1);
});

test('reentrant order and return selections cannot dispatch or restore the superseded selection', async (t) => {
  const selected = [];
  const f = fixture(t, {
    service: {
      async eligibleOrder(id) { selected.push(id); return eligibility(id); },
    },
  });
  f.controller.acquire(); await tick();
  let replace = true;
  const off = f.controller.subscribe((snapshot) => {
    if (replace && snapshot.draft.orderId === orderId) {
      replace = false;
      f.controller.selectOrder(submissionId);
    }
  });
  await f.controller.selectOrder(orderId); await tick(); off();
  assert.deepEqual(selected, [submissionId]);
  assert.equal(f.controller.getSnapshot().selectedOrder.data.orderId, submissionId);
  const reads = [];
  const g = fixture(t, {
    service: {
      async detail(id) {
        reads.push(id);
        return { ...details(), returnId: id, returnReference: `RET-${id.replaceAll('-', '').toUpperCase()}` };
      },
    },
  });
  g.controller.acquire(); await tick();
  let switchReturn = true;
  const offReturn = g.controller.subscribe((snapshot) => {
    if (switchReturn && snapshot.selectedReturnId === returnId) {
      switchReturn = false;
      g.controller.selectReturn(submissionId);
    }
  });
  await g.controller.selectReturn(returnId); await tick(); offReturn();
  assert.deepEqual(reads, [submissionId]);
  assert.equal(g.controller.getSnapshot().details.data.returnId, submissionId);
});

test('Order History and Details refresh independently on validated return events and stop after release', async (t) => {
  const f = fixture(t);
  let lists = 0;
  let reads = 0;
  const orders = createOrderController({
    identity: f.identity,
    events: f.events,
    navigation: { canAccess: () => true },
    state: { getState: () => ({}) },
    pricing: { getSnapshot: () => ({}) },
    commerce: {},
    service: {
      async list(query) { lists += 1; return { orders: [], total: 0, ...query }; },
      async detail() { reads += 1; return { order: customerOrder(), delivery: { status: 'confirmed', events: [] } }; },
      dispose() {},
    },
  });
  t.after(() => orders.dispose());
  const release = orders.acquire();
  await tick(); await orders.select(orderId);
  const before = { lists, reads };
  f.events.publish(APPLICATION_EVENTS.RETURN_CREATED, {
    revision: 1, returnId, orderId, status: 'requested',
  });
  await tick();
  assert.equal(lists, before.lists + 1);
  assert.equal(reads, before.reads + 1);
  release();
  f.events.publish(APPLICATION_EVENTS.RETURN_STATUS_CHANGED, {
    revision: 2, returnId, orderId, status: 'approved',
  });
  await tick();
  assert.equal(lists, before.lists + 1);
  assert.equal(reads, before.reads + 1);
});

test('all six service endpoints reuse credentialed transport, CSRF, attestation and immutable validated results', async (t) => {
  const h = transport(t, (path) => {
    if (path.endsWith('/eligible-orders')) return eligibleList();
    if (path.endsWith(`/eligible-orders/${orderId}`)) return eligibility();
    if (path.endsWith('/preview')) return preview();
    if (path.endsWith(`/${returnId}`)) return details();
    if (path === '/v1/customer/returns') return h.calls.at(-1).options.method === 'POST' ? details() : history();
    throw new Error('Unexpected path.');
  });
  const page = { page: 1, pageSize: 10 };
  const results = await Promise.all([h.service.eligibleOrders(page, h.options), h.service
    .eligibleOrder(orderId, h.options),
  h.service.preview({ orderId, items: [{ lineId, quantity: 1 }] }, h.options),
  h.service.submit(input(), submissionId, h.options), h.service.history(page, h.options), h
    .service.detail(returnId, h.options)]);
  assert.ok(results.every(Object.isFrozen));
  assert.equal(h.calls.length, 8);
  h.calls.forEach(({ options }) => {
    assert.equal(options.credentials, 'include'); assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store'); assert.equal(options.headers['X-EDS-Customer'], '1');
  });
  const submitted = h.calls.find(({ url, options }) => url.endsWith('/returns') && options.method === 'POST');
  assert.equal(submitted.options.headers['Idempotency-Key'], submissionId);
  assert.equal(submitted.options.headers['X-EDS-CSRF'], 'A'.repeat(43));
});

test('response validation rejects financial, tracking, quantity, variant, unknown-field and unpaid-money contradictions', () => {
  assert.equal(validReturnDetails(details('completed')), true);
  assert.equal(validReturnEligibility(eligibility()), true);
  assert.equal(validReturnPreview(preview()), true);
  for (const value of [
    { ...details(), extra: true }, { ...details(), shipping: 1 },
    { ...details(), estimatedRefund: { ...refund(), shippingMinor: 1 } },
    { ...details(), status: 'completed' }, { ...details(), approvedRefund: refund() },
    { ...details(), events: [{ status: 'requested', recordedAt: 1999 }] },
    { ...details(), items: [{ ...details().items[0], quantity: 2 }] },
    {
      ...details(),
      items: [{
        ...details().items[0],
        ranges: [{ start: 0, end: 1 }, { start: 0, end: 1 }],
      }],
    },
  ]) assert.equal(validReturnDetails(value), false);
  assert.equal(validRefundBreakdown({ ...refund(), paymentCollection: 'not_evidenced' }), false);
  assert.equal(validRefundBreakdown({ ...refund(), paymentCollection: 'not_evidenced', totalMinor: 0 }), true);
  assert.equal(validReturnEligibility({
    ...eligibility(),
    products: [{
      ...eligibility()
        .products[0],
      remainingQuantity: 3,
    }],
  }), false);
  assert.equal(validReturnEligibility({ ...eligibility(), products: [{ ...eligibility().products[0], lineId: `${orderId}:1` }] }), false);
});

test('strict response matching accepts equivalent refund and attachment properties in any JSON field order', async (t) => {
  const reordered = Object.fromEntries(Object.entries(refund()).reverse());
  const response = {
    ...details('completed'),
    approvedRefund: reordered,
    simulatedCompletedRefund: reordered,
    attachments: [{ kind: 'image', simulated: true, name: 'synthetic.jpg' }],
  };
  assert.equal(validReturnDetails(response), true);
  const h = transport(t, () => response);
  const selected = { ...input(), attachments: [{ name: 'synthetic.jpg', kind: 'image', simulated: true }] };
  assert.equal((await h.service.submit(selected, submissionId, h.options)).returnId, returnId);
});

test('size limits apply only to return requests/responses and wrong owners/cancellation fail closed', async (t) => {
  let calls = 0;
  const service = createReturnService({
    configuration,
    origin: () => 'http://localhost:3000',
    async fetchImpl() {
      calls += 1;
      return new Response(JSON.stringify(details()), { headers: { 'Content-Type': 'application/json', 'X-EDS-Customer-ID': 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' } });
    },
  });
  t.after(() => service.dispose());
  const options = { customerId, canDispatch: () => true };
  await assert.rejects(service.detail(returnId, options), (error) => error.code === 'CUSTOMER_SUPERSEDED');
  const abort = new AbortController(); abort.abort();
  await assert.rejects(service.detail(returnId, { ...options, signal: abort.signal }), (error) => error.code === 'CUSTOMER_CANCELLED');
  assert.equal(calls, 1);
  assert.equal(isReturnRequestPath('/v1/customer/returns?page=1&pageSize=20'), true);
  for (const path of ['/v1/customer/returns?pageSize=21', '/v1/customer/returns?page=1&page=2',
    '/v1/customer/profile?page=1', '/v1/customer/returns?owner=other']) assert.equal(isReturnRequestPath(path), false);
  assert.equal(isOrderRequestPath('/v1/customer/orders?includeReturns=1'), true);
  assert.equal(isOrderRequestPath(`/v1/customer/orders/${orderId}?view=history&includeReturns=1`), true);
  assert.equal(isOrderRequestPath('/v1/customer/orders?includeReturns=0'), false);
});

test('five-step wizard validates historical quantities, backend reasons and explicit confirmation before dispatch', async (t) => {
  const f = fixture(t); f.controller.acquire(); await tick();
  assert.throws(() => f.controller.setQuantity(lineId, 1), TypeError);
  await f.controller.selectOrder(orderId); await f.controller.next();
  assert.equal(f.controller.getSnapshot().draft.step, 'select_products');
  assert.throws(() => f.controller.setQuantity(lineId, 3), TypeError);
  f.controller.setQuantity(lineId, 1); await f.controller.next();
  assert.throws(() => f.controller.setDetails(lineId, 'invented'), TypeError);
  f.controller.setDetails(lineId, 'damaged'); await f.controller.next();
  assert.equal(f.controller.getSnapshot().draft.step, 'refund_summary');
  assert.equal(f.controller.getSnapshot().preview.data.estimatedRefund.totalMinor, 100);
  await f.controller.next();
  await assert.rejects(f.controller.submit(), (error) => error.code === 'RETURN_SUBMISSION_BLOCKED');
  f.controller.confirm(true);
  assert.equal(selectReturnNavigation(f.controller.getSnapshot()).canSubmit, true);
  const one = f.controller.submit(); const two = f.controller.submit();
  assert.equal((await one).returnId, (await two).returnId);
  assert.equal(f.calls.submit.length, 1);
  assert.equal(f.calls.submit[0].key, submissionId);
  assert.equal(f.saved.values.size, 0);
  assert.equal(f.controller.getSnapshot().submission.status, 'completed');
  f.controller.startNew();
  assert.equal(f.controller.getSnapshot().draft.step, 'select_order');
  assert.equal(f.controller.getSnapshot().draft.orderId, null);
  assert.equal(f.controller.getSnapshot().submission.key, null);
});

test('draft snapshots are detached/frozen, no-op/reentrant subscriptions are ordered and ownership retirement clears private data', async (t) => {
  const f = fixture(t); const release = f.controller.acquire(); await tick(); await review(f);
  const snapshot = f.controller.getSnapshot();
  assert.ok(Object.isFrozen(snapshot.draft.items[0]));
  assert.throws(() => { snapshot.draft.items[0].quantity = 100; }, TypeError);
  assert.equal(f.saved.values.size, 0);
  f.controller.back(); f.controller.setAttachments([{ name: 'synthetic.jpg', kind: 'image', simulated: true }]);
  assert.throws(() => f.controller.setAttachments([{
    name: 'real.jpg', kind: 'image', simulated: true, contents: 'private',
  }]), TypeError);
  const other = session(Date.now()); other.customer = { ...other.customer, customerId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };
  f.identity.setIdentity('authenticated', 'login', other);
  assert.equal(f.controller.getSnapshot().draft.orderId, null);
  assert.equal(f.controller.getSnapshot().preview.data, null);
  assert.deepEqual(f.controller.getSnapshot().draft.attachments, []);
  f.identity.setIdentity('anonymous', 'logout');
  assert.equal(f.controller.getSnapshot().owner, null);
  release();
});

test('new selections and edits abort old reads and invalidate previews, including late non-cooperative responses', async (t) => {
  const pending = deferred(); let request;
  const f = fixture(t, {
    service: {
      async preview(value, options) {
        request = options;
        return pending.promise;
      },
    },
  });
  f.controller.acquire(); await tick(); await f.controller.selectOrder(orderId); f.controller.setQuantity(lineId, 1); f.controller.setDetails(lineId, 'damaged');
  const read = f.controller.preview(); await tick();
  f.controller.setQuantity(lineId, 2);
  assert.equal(request.signal.aborted, true);
  pending.resolve(preview()); await read;
  assert.equal(f.controller.getSnapshot().preview.data, null);
  assert.equal(f.controller.getSnapshot().draft.items[0].quantity, 2);
  assert.equal(f.controller.getSnapshot().draft.confirmed, false);
});

test('preview errors do not advance to Refund Summary and BFCache/auth rejection retire late private data', async (t) => {
  const f = fixture(t, { service: { async preview() { throw new ReturnServiceError('RETURN_NOT_ELIGIBLE', 409); } } });
  f.controller.acquire(); await tick(); await f.controller.selectOrder(orderId); await f
    .controller.next();
  f.controller.setQuantity(lineId, 1); await f.controller.next(); f.controller.setDetails(lineId, 'damaged');
  await assert.rejects(f.controller.next(), (error) => error.code === 'RETURN_STEP_INVALID');
  assert.equal(f.controller.getSnapshot().draft.step, 'return_details');
  f.controller.suspend(); assert.equal(f.controller.getSnapshot().owner, null);
  f.controller.resume(); await tick(); assert.ok(f.controller.getSnapshot().owner);
  const pending = deferred();
  const g = fixture(t, { service: { async eligibleOrder() { return pending.promise; } } });
  g.controller.acquire(); await tick();
  const selected = g.controller.selectOrder(orderId);
  g.controller.suspend(); pending.resolve(eligibility()); await selected;
  assert.equal(g.controller.getSnapshot().selectedOrder.data, null);
});

test('lost submission responses recover by their original key on reload without replaying POST', async (t) => {
  const saved = storage();
  const f = fixture(t, {
    storage: saved,
    service: {
      async submit(value, key, options) {
        options.onDispatch(); throw new ReturnServiceError('CUSTOMER_NETWORK_ERROR', 0, true);
      },
    },
  });
  f.controller.acquire(); await tick(); await review(f); f.controller.confirm(true);
  assert.equal(await f.controller.submit(), null);
  const raw = [...saved.values.values()][0];
  assert.deepEqual(JSON.parse(raw), { version: 1, key: submissionId, returnId: null });
  assert.equal(f.controller.getSnapshot().submission.status, 'uncertain');
  await assert.rejects(f.controller.submit(), (error) => error.code === 'RETURN_SUBMISSION_BLOCKED');
  f.controller.dispose();
  const g = fixture(t, { storage: saved });
  g.controller.acquire(); await tick(); await g.controller.recover();
  assert.equal(g.controller.getSnapshot().submission.status, 'completed');
  assert.equal(g.controller.getSnapshot().submission.key, submissionId);
  assert.equal(g.controller.getSnapshot().details.data.returnId, returnId);
  assert.equal(g.controller.getSnapshot().recovery.status, 'clear');
  assert.equal(g.calls.submit.length, 0);
  assert.equal(g.calls.detail, 0);
  assert.equal(g.calls.lookup, 1);
  assert.equal(saved.values.size, 0);
  await assert.rejects(g.controller.submit(), (error) => error.code === 'RETURN_SUBMISSION_BLOCKED');
  g.controller.startNew();
  assert.equal(g.controller.getSnapshot().submission.key, null);
});

test('key-correlated recovery resolves known IDs but missing records alone never unlock submission', async (t) => {
  const saved = storage(); saved.setItem(`product-discovery.return-submission.v1.${customerId}`, JSON.stringify({ version: 1, key: submissionId, returnId }));
  const f = fixture(t, { storage: saved }); f.controller.acquire(); await tick(); await f
    .controller.recover();
  assert.equal(f.controller.getSnapshot().submission.status, 'completed');
  assert.equal(f.controller.getSnapshot().details.data.returnId, returnId);
  assert.equal(f.controller.getSnapshot().recovery.status, 'clear');
  assert.equal(f.calls.submit.length, 0); assert.equal(saved.values.size, 0);
  saved.setItem(`product-discovery.return-submission.v1.${customerId}`, JSON.stringify({ version: 1, key: submissionId, returnId }));
  const g = fixture(t, {
    storage: saved,
    service: {
      async submission() { throw new ReturnServiceError('NOT_FOUND', 404); },
    },
  });
  g.controller.acquire(); await tick(); await g.controller.loadHistory(); await g.controller
    .recover();
  assert.equal(g.controller.getSnapshot().recovery.status, 'blocked');
  assert.equal(g.controller.getSnapshot().recovery.error.code, 'NOT_FOUND');
  assert.throws(() => g.controller.startNew(), ReturnServiceError);
  await assert.rejects(g.controller.submit(), ReturnServiceError);
  assert.equal(saved.values.size, 1); assert.equal(g.calls.submit.length, 0);
});

test('durable preparation and coordination failure prevent dispatch; definitive rejection clears only its own marker', async (t) => {
  const saved = storage(); saved.setItem = () => { throw new Error('Unavailable'); };
  const f = fixture(t, { storage: saved }); f.controller.acquire(); await tick();
  await review(f); f.controller.confirm(true);
  assert.equal(await f.controller.submit(), null); assert.equal(f.calls.submit.length, 0);
  const g = fixture(t, { service: { async submit() { throw new ReturnServiceError('RETURN_NOT_ELIGIBLE', 409); } } });
  g.controller.acquire(); await tick(); await review(g); g.controller.confirm(true); await g
    .controller.submit();
  assert.equal(g.saved.values.size, 0); assert.equal(g.controller.getSnapshot().submission.status, 'error');
});

test('validated creation/status events refresh independent history without publishing draft or financial data', async (t) => {
  let current = details();
  const f = fixture(t, { service: { async detail() { return current; } } });
  const emitted = [];
  f.events.subscribe(APPLICATION_EVENTS.RETURN_CREATED, (value) => emitted.push(value));
  f.events.subscribe(APPLICATION_EVENTS.RETURN_STATUS_CHANGED, (value) => emitted.push(value));
  f.controller.acquire(); await tick(); await review(f); f.controller.confirm(true);
  await f.controller.submit(); await tick();
  assert.equal(emitted.length, 1); assert.deepEqual(Object.keys(emitted[0]).sort(), ['orderId', 'returnId', 'revision', 'status']);
  current = details('approved'); await f.controller.selectReturn(returnId); await tick();
  assert.equal(emitted.length, 2); assert.equal(emitted[1].status, 'approved');
  const count = f.calls.history;
  await f.controller.selectReturn(returnId); await tick();
  assert.equal(emitted.length, 2); assert.equal(f.calls.history, count);
  assert.throws(() => f.events.publish(APPLICATION_EVENTS.RETURN_CREATED, { ...emitted[0], comment: 'private' }), TypeError);
});

test('Order Service opt-in validates pending/completed coverage while legacy consumers remain unchanged', async (t) => {
  const order = customerOrder();
  const summary = {
    orderId,
    orderReference: order.orderReference,
    source: order.source,
    completedAt: order.completedAt,
    itemCount: 2,
    lineCount: 1,
    thumbnails: [{ name: order.lines[0].name, image: null }],
    total: order.displayedTotals.total,
    paymentStatus: order.paymentStatus,
    deliveryStatus: 'delivered',
  };
  const returns = {
    eligible: true,
    reason: null,
    eligibleUntil: 300000,
    coverage: 'none',
    completedQuantity: 0,
    pendingQuantity: 1,
    requests: [{
      returnId, returnReference: details().returnReference, status: 'requested', requestedAt: 2000,
    }],
  };
  let invalid = false;
  const service = createOrderService({
    configuration,
    origin: () => 'http://localhost:3000',
    async fetchImpl(url) {
      const target = new URL(url); const include = target.searchParams.get('includeReturns') === '1';
      const info = invalid ? { ...returns, coverage: 'full' } : returns;
      const body = target.pathname === '/v1/customer/orders' ? {
        orders: [{ ...summary, ...(include ? { returns: info } : {}) }],
        total: 1,
        page: 1,
        pageSize: 10,
      }
        : {
          order,
          delivery: { status: 'delivered', events: [{ status: 'delivered', recordedAt: 1000 }] },
          ...(include ? {
            returns: {
              eligibility: eligibility(),
              coverage: info.coverage,
              completedQuantity: 0,
              pendingQuantity: 1,
              requests: info.requests,
            },
          } : {}),
        };
      return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', 'X-EDS-Customer-ID': customerId } });
    },
  });
  t.after(() => service.dispose());
  const options = { customerId, canDispatch: () => true };
  assert.equal((await service.list(validateOrderQuery(), options)).orders[0].returns, undefined);
  assert.equal((await service.list(validateOrderQuery(), {
    ...options,
    includeReturns: true,
  })).orders[0].returns.pendingQuantity, 1);
  assert.equal((await service.detail(orderId, { ...options, includeReturns: true })).returns.coverage, 'none');
  invalid = true;
  await assert.rejects(service.list(validateOrderQuery(), { ...options, includeReturns: true }));
  await assert.rejects(service.detail(orderId, { ...options, includeReturns: true }));
});
