/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import decorateRequest from '../blocks/return-request/return-request.js';
import decorateHistory from '../blocks/return-history/return-history.js';
import { createReturnController } from '../scripts/controllers/return-controller.js';
import createReturnRecovery from '../scripts/services/return-recovery-service.js';
import { ReturnServiceError } from '../scripts/services/return-service.js';
import { verifiedAuthState, orderId } from './customer-payment-fixtures.mjs';
import { dom, tick } from './account-ui-fixtures.mjs';
import { deferred, session } from './auth-fixtures.mjs';

const line = `${orderId}:0`;
const second = `${orderId}:1`;
const reference = 'ORD-111111111111';
function eligible() {
  return {
    orderId,
    orderReference: reference,
    eligible: true,
    reason: null,
    deliveredAt: 1000,
    eligibleUntil: 300000,
    currency: 'USD',
    paymentCollection: 'simulated_paid',
    reasons: ['damaged', 'wrong_item'],
    products: [line, second].map((lineId, index) => ({
      lineId,
      productId: 'shirt',
      variantId: index ? 'large' : 'small',
      name: 'Historical shirt',
      image: null,
      purchasedQuantity: 3,
      remainingQuantity: index ? 2 : 3,
      reservedQuantity: index ? 1 : 0,
    })),
  };
}
function refund(quantity, unpaid = false) {
  return {
    currency: 'USD',
    fractionDigits: 2,
    subtotalMinor: 100 * quantity,
    discountMinor: 10 * quantity,
    taxMinor: 5 * quantity,
    shippingMinor: 0,
    merchandiseTotalMinor: 95 * quantity,
    totalMinor: unpaid ? 0 : 95 * quantity,
    paymentCollection: unpaid ? 'not_evidenced' : 'simulated_paid',
    simulated: true,
  };
}
function preview(input) {
  return {
    orderId,
    deliveredAt: 1000,
    eligibleUntil: 300000,
    estimatedRefund: refund(input.items.reduce((sum, item) => sum + item.quantity, 0)),
    items: input.items.map((item) => ({
      ...item,
      reason: item.reason ?? '',
      comment: item.comment ?? null,
      productId: 'shirt',
      variantId: item.lineId === line ? 'small' : 'large',
      ranges: [{ start: 0, end: item.quantity }],
      refund: refund(item.quantity),
    })),
  };
}
function returned(input, status = 'requested', unpaid = false) {
  const value = preview(input);
  const chain = ['requested', 'approved', 'pickup_scheduled', 'item_received', 'refund_processing', 'completed'];
  const statuses = status === 'rejected' ? ['requested', 'rejected'] : chain.slice(0, chain.indexOf(status) + 1);
  const returnId = randomUUID();
  const total = input.items.reduce((sum, item) => sum + item.quantity, 0);
  return {
    ...value,
    returnId,
    returnReference: `RET-${returnId.replaceAll('-', '').toUpperCase()}`,
    orderReference: reference,
    policyRevision: 1,
    requestedAt: 2000,
    items: value.items.map((item) => ({ ...item, refund: refund(item.quantity, unpaid) })),
    attachments: input.attachments ?? [],
    status,
    estimatedRefund: refund(input.items.reduce((sum, item) => sum + item.quantity, 0), unpaid),
    approvedRefund: statuses.includes('approved') ? refund(total, unpaid) : null,
    simulatedCompletedRefund: status === 'completed' ? refund(total, unpaid) : null,
    events: statuses.map((phase, index) => ({ status: phase, recordedAt: 2000 + index * 1000 })),
  };
}
function fixture(t, options = {}) {
  const identity = verifiedAuthState();
  const { document, window, Event } = dom();
  document.location.pathname = '/account/return-request';
  const records = new Map();
  const receipts = new Map();
  const calls = { posts: 0, lookups: 0 };
  const storage = {
    getItem: (key) => receipts.get(key) ?? null,
    setItem: (key, value) => receipts.set(key, value),
    removeItem: (key) => receipts.delete(key),
  };
  const service = {
    async eligibleOrders(page) {
      return {
        ...page,
        total: options.empty ? 0 : 1,
        orders: options.empty ? [] : [{
          orderId,
          orderReference: reference,
          deliveredAt: 1000,
          eligibleUntil: 300000,
          currency: 'USD',
          remainingQuantity: 5,
          paymentCollection: 'simulated_paid',
        }],
      };
    },
    async eligibleOrder() { return eligible(); },
    async preview(input) { return preview(input); },
    async submit(input, key, request) {
      request.onDispatch?.(); calls.posts += 1;
      const value = returned(input); records.set(key, value);
      if (options.lost) throw new ReturnServiceError('RETURN_NETWORK_ERROR', 0, true);
      return value;
    },
    async history(page) {
      return {
        ...page,
        total: records.size,
        returns: [...records.values()].map((value) => ({
          returnId: value.returnId,
          returnReference: value.returnReference,
          orderId,
          status: value.status,
          requestedAt: value.requestedAt,
          quantity: value.items.reduce((sum, item) => sum + item.quantity, 0),
          estimatedRefund: value.estimatedRefund,
          approvedRefund: value.approvedRefund,
          simulatedCompletedRefund: value.simulatedCompletedRefund,
        })),
      };
    },
    async detail(id) { return [...records.values()].find((value) => value.returnId === id); },
    async submission(key) {
      calls.lookups += 1;
      if (!records.has(key)) throw new ReturnServiceError('NOT_FOUND', 404);
      return records.get(key);
    },
    dispose() {},
    ...options.service,
  };
  const makeController = () => createReturnController({
    identity,
    service,
    navigation: { canAccess: () => true },
    recovery: (customerId, current) => createReturnRecovery({
      customerId,
      current,
      getStorage: () => storage,
      locks: { request: async (name, settings, callback) => callback({ name }) },
    }),
  });
  const controller = makeController();
  const block = document.createElement('div'); block.className = 'return-request';
  document.querySelector('main').append(block);
  t.after(() => controller.dispose());
  return {
    identity,
    document,
    window,
    Event,
    records,
    receipts,
    calls,
    controller,
    makeController,
    block,
  };
}
async function click(f, action, root = f.block) {
  const button = root.querySelector(`button[data-action="${action}"]`);
  assert.ok(button, `Missing ${action}`);
  assert.equal(button.disabled, false, `${action} disabled`);
  button.click(); await tick(); await tick();
}
async function change(f, control, value) {
  const field = f.block.querySelector(`[data-control="${control}"]`);
  assert.ok(field, `Missing ${control}`);
  if (field.tagName === 'SELECT') {
    [...field.options].forEach((option) => { option.selected = false; });
    [...field.options].find((option) => option.value === value).selected = true;
  } else if (field.type === 'checkbox') field.checked = value;
  else field.value = String(value);
  field.dispatchEvent(new f.Event('change', { bubbles: true })); await tick();
}
async function review(f) {
  await tick(); await tick();
  await click(f, 'order'); await click(f, 'next');
  await change(f, `select:${line}`, true);
  await change(f, `quantity:${line}`, 2);
  await change(f, `select:${second}`, true);
  await click(f, 'next');
  await change(f, `reason:${line}`, 'damaged');
  await change(f, `reason:${second}`, 'wrong_item');
  await change(f, `comment:${line}`, '<private text, not markup>');
  await click(f, 'next'); await click(f, 'next');
}

test('Return Request completes five steps with partial quantities, variants and explicit confirmation', async (t) => {
  const f = fixture(t);
  const view = decorateRequest(f.block, { controller: f.controller }); t.after(view.destroy);
  assert.equal(decorateRequest(f.block, { controller: f.controller }), view);
  await review(f);
  assert.equal(f.block.querySelectorAll('.return-request-progress li').length, 5);
  assert.equal(f.block.querySelector('button[data-action="submit"]').disabled, true);
  assert.match(f.block.textContent, /Small|small/);
  assert.match(f.block.textContent, /large/);
  assert.match(f.block.textContent, /Shipping charges are excluded/);
  assert.equal(f.block.querySelector('private'), null);
  await change(f, 'confirm', true);
  f.block.querySelector('button[data-action="submit"]').click();
  f.block.querySelector('button[data-action="submit"]').click();
  await tick(); await tick();
  assert.equal(f.calls.posts, 1);
  assert.match(f.block.querySelector('.return-request-outcome').textContent, /RET-[A-F0-9]{32}/);
  assert.equal(f.controller.getSnapshot().details.data.items[0].quantity, 2);
  assert.equal(f.controller.getSnapshot().details.data.items[1].quantity, 1);
});

test('invalid quantities cannot advance with an earlier valid draft; relevant edits invalidate previews', async (t) => {
  const f = fixture(t);
  const view = decorateRequest(f.block, { controller: f.controller }); t.after(view.destroy);
  await tick(); await click(f, 'order'); await click(f, 'next');
  await change(f, `select:${line}`, true); await change(f, `quantity:${line}`, 4);
  assert.equal(f.controller.getSnapshot().draft.items[0].quantity, 1);
  assert.equal(f.block.querySelector('button[data-action="next"]').disabled, true);
  await change(f, `quantity:${line}`, 0);
  assert.equal(f.controller.getSnapshot().draft.items[0].quantity, 1);
  assert.equal(f.block.querySelector('button[data-action="next"]').disabled, true);
  await change(f, `quantity:${line}`, 1);
  await click(f, 'next'); await change(f, `reason:${line}`, 'damaged');
  await click(f, 'next');
  assert.ok(f.controller.getSnapshot().preview.data);
  await click(f, 'back'); await change(f, `comment:${line}`, 'Changed comment');
  assert.equal(f.controller.getSnapshot().preview.data, null);
  assert.equal(f.controller.getSnapshot().draft.confirmed, false);
});

test('uncertain UI submissions recover on reload with GET only and no private browser storage', async (t) => {
  const f = fixture(t, { lost: true });
  const first = decorateRequest(f.block, { controller: f.controller });
  await review(f); await change(f, 'confirm', true); await click(f, 'submit');
  assert.match(f.block.textContent, /unresolved/);
  assert.equal(f.controller.getSnapshot().submission.status, 'uncertain');
  const saved = [...f.receipts.values()][0];
  assert.equal(saved.includes('private'), false); assert.equal(saved.includes('items'), false);
  first.destroy(); f.controller.dispose();
  f.document.location.search = `?orderId=${orderId}`;
  const reloaded = f.makeController(); t.after(() => reloaded.dispose());
  const next = decorateRequest(f.block, { controller: reloaded }); t.after(() => next.destroy());
  await tick(); await tick(); await reloaded.recover();
  assert.match(f.block.textContent, /Return request submitted/);
  assert.equal(f.block.querySelector('p[role="alert"]').hidden, true);
  assert.equal(f.calls.posts, 1); assert.ok(f.calls.lookups >= 1);
  assert.equal(f.receipts.size, 0);
});

test('missing recovery outcomes remain locked and expose only a GET recovery action', async (t) => {
  const f = fixture(t, {
    lost: true,
    service: {
      async submission() {
        throw new ReturnServiceError('NOT_FOUND', 404);
      },
    },
  });
  const view = decorateRequest(f.block, { controller: f.controller }); t.after(view.destroy);
  await review(f); await change(f, 'confirm', true); await click(f, 'submit');
  await click(f, 'recover');
  assert.equal(f.controller.getSnapshot().recovery.status, 'blocked');
  assert.equal(f.block.querySelector('form').hidden, true);
  assert.match(f.block.textContent, /still unresolved/);
  assert.equal(f.calls.posts, 1); assert.equal(f.receipts.size, 1);
});

test('Return History renders actual tracking, rejected reservations, COD zero refund and restores focus', async (t) => {
  const f = fixture(t);
  f.document.location.pathname = '/account/returns'; f.block.className = 'return-history';
  const value = returned(
    {
      items: [{
        lineId: line, quantity: 1, reason: 'damaged', comment: null,
      }],
    },
    'rejected',
    true,
  );
  f.records.set('rejected', value);
  const view = decorateHistory(f.block, { controller: f.controller }); t.after(view.destroy);
  await tick(); await tick(); await click(f, 'select');
  assert.match(f.block.textContent, /reserved eligibility has been released/);
  assert.match(f.block.textContent, /No monetary refund is available/);
  assert.equal(f.block.querySelectorAll('.return-view-timeline time').length, 2);
  assert.equal(
    f.block.querySelector('[data-status="rejected"] time').dateTime,
    new Date(value.events[1].recordedAt).toISOString(),
  );
  assert.match(f.block.textContent, /Approved refund: Not approved/);
  assert.match(f.block.textContent, /Simulated completed refund: Not completed/);
  await click(f, 'close');
  assert.equal(f.block.querySelector('.return-history-layout').dataset.selected, 'false');
  assert.equal(f.document.activeElement.dataset.id, value.returnId);
});

test('empty, unavailable and backend-ineligible orders fail closed and expose retry', async (t) => {
  const f = fixture(t, { empty: true });
  const view = decorateRequest(f.block, { controller: f.controller }); t.after(view.destroy);
  await tick(); assert.match(f.block.textContent, /No delivered orders/);
  await f.controller.selectOrder(orderId);
  f.controller.setQuantity(line, 1);
  const unavailable = fixture(t, {
    service: {
      async eligibleOrders() { throw new ReturnServiceError('RETURN_UNAVAILABLE', 503); },
      async eligibleOrder() {
        return {
          ...eligible(),
          eligible: false,
          reason: 'not_delivered',
          deliveredAt: null,
          eligibleUntil: null,
        };
      },
    },
  });
  const secondView = decorateRequest(unavailable.block, { controller: unavailable.controller });
  t.after(() => secondView.destroy());
  await tick(); assert.equal(unavailable.block.querySelector('[data-action="retry"]').hidden, false);
  await unavailable.controller.selectOrder(orderId);
  assert.equal(unavailable.block.querySelector('[data-action="next"]').disabled, true);
  assert.match(unavailable.block.textContent, /not eligible/);
});

test('logout, owner switching and BFCache clear private presentation and retire late hydration', async (t) => {
  const waiting = deferred();
  const f = fixture(t, { service: { async eligibleOrder() { return waiting.promise; } } });
  const view = decorateRequest(f.block, { controller: f.controller }); t.after(view.destroy);
  await tick(); f.identity.setIdentity('anonymous', 'logout');
  waiting.resolve(eligible()); await tick();
  assert.equal(f.block.textContent.includes(reference), false);
  assert.equal(f.block.querySelector('form').hidden, true);
  assert.equal(f.controller.getSnapshot().owner, null);
  const fresh = fixture(t);
  const freshView = decorateRequest(fresh.block, { controller: fresh.controller });
  t.after(() => freshView.destroy()); await review(fresh);
  fresh.window.dispatchEvent(new fresh.Event('pagehide'));
  assert.equal(fresh.block.textContent.includes('private text'), false);
  assert.equal(fresh.block.textContent.includes(reference), false);
  fresh.window.dispatchEvent(new fresh.Event('pageshow')); await tick();
  assert.equal(fresh.controller.getSnapshot().draft.items.length, 0);
  await review(fresh);
  const switched = session(Date.now());
  switched.customer.customerId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  fresh.identity.setIdentity('authenticated', 'login', switched);
  assert.equal(fresh.block.textContent.includes('private text'), false);
  assert.equal(fresh.controller.getSnapshot().draft.items.length, 0);
  assert.equal(fresh.controller.getSnapshot().owner.customerId, switched.customer.customerId);
});

test('eligible order pagination retires late historical product hydration', async (t) => {
  const waiting = deferred();
  const nextId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const nextOrder = {
    ...eligible(),
    orderId: nextId,
    orderReference: 'ORD-AAAAAAAAAAAA',
    products: eligible().products.map((product, index) => ({
      ...product, lineId: `${nextId}:${index}`, name: 'Second historical order',
    })),
  };
  const f = fixture(t, {
    service: {
      async eligibleOrders(page) {
        const order = page.page === 1 ? eligible() : nextOrder;
        return {
          ...page,
          total: 2,
          orders: [{
            orderId: order.orderId,
            orderReference: order.orderReference,
            deliveredAt: 1000,
            eligibleUntil: 300000,
            currency: 'USD',
            remainingQuantity: 5,
            paymentCollection: 'simulated_paid',
          }],
        };
      },
      async eligibleOrder(id) { return id === orderId ? waiting.promise : nextOrder; },
    },
  });
  const view = decorateRequest(f.block, { controller: f.controller }); t.after(view.destroy);
  await f.controller.loadEligibleOrders({ page: 1, pageSize: 1 });
  await tick(); await click(f, 'following');
  assert.match(f.block.textContent, /Second historical order/);
  waiting.resolve(eligible()); await tick();
  assert.equal(f.block.textContent.includes(reference), false);
  assert.equal(f.controller.getSnapshot().eligibleOrders.data.page, 2);
});

test('validated return status observations independently refresh selected history tracking', async (t) => {
  const f = fixture(t);
  f.document.location.pathname = '/account/returns'; f.block.className = 'return-history';
  const value = returned({
    items: [{
      lineId: line, quantity: 1, reason: 'damaged', comment: null,
    }],
  });
  f.records.set('request', value);
  const view = decorateHistory(f.block, { controller: f.controller }); t.after(view.destroy);
  await tick(); await click(f, 'select');
  f.records.set('request', {
    ...value,
    status: 'approved',
    approvedRefund: value.estimatedRefund,
    events: [...value.events, { status: 'approved', recordedAt: 3000 }],
  });
  await f.controller.readReturn(value.returnId); await tick(); await tick();
  assert.equal(f.controller.getSnapshot().details.data.status, 'approved');
  assert.equal(f.block.querySelectorAll('.return-view-timeline time').length, 2);
  assert.equal(f.controller.getSnapshot().history.data.returns[0].status, 'approved');
});
