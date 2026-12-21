/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createEventBus from '../scripts/events/event-bus.js';
import {
  APPLICATION_EVENTS, applicationEvents, applicationEventValidators,
} from '../scripts/events/application-events.js';

const validPayloads = [
  [APPLICATION_EVENTS.ACCOUNT_PROFILE_CHANGED, { revision: 1 }],
  [APPLICATION_EVENTS.ACCOUNT_ADDRESSES_CHANGED, { revision: 2 }],
  [APPLICATION_EVENTS.FILTER_REQUESTED, { scopeId: 'section-1:default', action: 'open', triggerId: 'filter-1' }],
  [APPLICATION_EVENTS.FILTER_REQUESTED, { scopeId: 'section-1:default', action: 'status' }],
  [APPLICATION_EVENTS.COMPARISON_REQUESTED, { scopeId: 'section-1:default', triggerId: 'compare-1' }],
  [APPLICATION_EVENTS.FILTER_STATUS_CHANGED, {
    scopeId: 'section-1:default', count: 0, available: false, dialogId: 'filter-dialog-1',
  }],
  [APPLICATION_EVENTS.FILTERS_CHANGED, { source: 'local', changedKeys: ['searchQuery', 'minPrice'] }],
  [APPLICATION_EVENTS.CART_CHANGED, { source: 'dummyjson' }],
  [APPLICATION_EVENTS.SHIPPING_CHANGED, { source: 'local', methodId: 'express' }],
  [APPLICATION_EVENTS.PAYMENT_STATE_CHANGED, { source: 'dummyjson', status: 'successful' }],
  [APPLICATION_EVENTS.AUTH_STATE_CHANGED, { revision: 1, status: 'authenticated', reason: 'login' }],
  [APPLICATION_EVENTS.AUTH_OPERATION_CHANGED, { revision: 2, operation: 'login', phase: 'succeeded' }],
];

test('account events reject personal information, invalid revisions and accessor-shaped metadata', () => {
  const bus = createEventBus({ validators: applicationEventValidators });
  for (const name of [APPLICATION_EVENTS.ACCOUNT_PROFILE_CHANGED, APPLICATION_EVENTS.ACCOUNT_ADDRESSES_CHANGED]) {
    for (const key of ['fullName', 'email', 'mobile', 'dateOfBirth', 'deliveryAddress', 'customerId', 'response']) {
      assert.throws(() => bus.publish(name, { revision: 1, [key]: 'synthetic' }), TypeError);
    }
    for (const revision of [0, -1, NaN, 1.5, '1']) assert.throws(() => bus.publish(name, { revision }), TypeError);
    assert.throws(() => bus.publish(name, { get revision() { return 1; } }), TypeError);
  }
});

test('registered application contracts accept minimal values without replay', () => {
  const bus = createEventBus({ validators: applicationEventValidators });
  const calls = [];
  Object.values(APPLICATION_EVENTS).forEach((name) => {
    bus.subscribe(name, (payload, context) => calls.push([context.eventName, payload]));
  });
  assert.equal(calls.length, 0);
  validPayloads.forEach(([name, payload]) => bus.publish(name, payload));
  assert.deepEqual(calls, validPayloads);
});

test('application contracts reject extra fields, DOM/callback-shaped values and invalid sources', () => {
  const bus = createEventBus({ validators: applicationEventValidators });
  validPayloads.forEach(([name, payload]) => {
    [null, [], {}, { ...payload, extra: true }, { ...payload, snapshot: {} },
      { ...payload, callback() {} }].forEach((value) => {
      assert.throws(() => bus.publish(name, value), TypeError);
    });
    if (Object.hasOwn(payload, 'source')) {
      ['unknown', ' local', 'local ', 'constructor', false].forEach((source) => {
        assert.throws(() => bus.publish(name, { ...payload, source }), TypeError);
      });
    }
  });
});

test('discovery actions, identifiers, counts and nested filter keys are allowlisted', () => {
  const bus = createEventBus({ validators: applicationEventValidators });
  const rejected = [
    [APPLICATION_EVENTS.FILTER_REQUESTED, { scopeId: 'scope', action: 'open' }],
    [APPLICATION_EVENTS.FILTER_REQUESTED, { scopeId: 'scope', action: 'close', triggerId: 'button' }],
    [APPLICATION_EVENTS.FILTER_REQUESTED, { scopeId: 'scope', action: 'status', triggerId: 'button' }],
    [APPLICATION_EVENTS.COMPARISON_REQUESTED, { scopeId: 'scope', triggerId: { nodeType: 1 } }],
    [APPLICATION_EVENTS.COMPARISON_REQUESTED, { scopeId: 'scope with spaces', triggerId: 'button' }],
    [APPLICATION_EVENTS.COMPARISON_REQUESTED, { scopeId: 'scope', triggerId: 'x'.repeat(129) }],
    ...[-1, 0.5, '1', NaN, Number.MAX_SAFE_INTEGER + 1].map((count) => [
      APPLICATION_EVENTS.FILTER_STATUS_CHANGED,
      {
        scopeId: 'scope', count, available: true, dialogId: 'dialog',
      },
    ]),
    ...[[], ['sort'], ['searchQuery', 'searchQuery'], [null], [['searchQuery']], Array(1)]
      .map((changedKeys) => [APPLICATION_EVENTS.FILTERS_CHANGED, { source: 'local', changedKeys }]),
  ];
  rejected.forEach(([name, payload]) => assert.throws(() => bus.publish(name, payload), TypeError));
});

test('shipping and payment use only current supported identifiers and statuses', () => {
  const bus = createEventBus({ validators: applicationEventValidators });
  ['standard', 'express', 'same-day'].forEach((methodId) => {
    bus.publish(APPLICATION_EVENTS.SHIPPING_CHANGED, { source: 'local', methodId });
  });
  ['idle', 'processing', 'successful', 'failed', 'timed_out', 'unknown'].forEach((status) => {
    bus.publish(APPLICATION_EVENTS.PAYMENT_STATE_CHANGED, { source: 'dummyjson', status });
  });
  assert.throws(() => bus.publish(APPLICATION_EVENTS.SHIPPING_CHANGED, {
    source: 'local', methodId: 'free-shipping',
  }), TypeError);
  ['success', 'refunded', 'timed-out', '', null].forEach((status) => {
    assert.throws(() => bus.publish(APPLICATION_EVENTS.PAYMENT_STATE_CHANGED, {
      source: 'local', status,
    }), TypeError);
  });
});

test('shared application instance is usable and rejects speculative events', () => {
  let calls = 0;
  const off = applicationEvents.subscribe(APPLICATION_EVENTS.CART_CHANGED, () => { calls += 1; });
  try {
    applicationEvents.publish(APPLICATION_EVENTS.CART_CHANGED, { source: 'local' });
    ['order.created', 'auth.session.changed', 'return.created', 'ai.filters.validated'].forEach((name) => {
      assert.throws(() => applicationEvents.publish(name, {}), TypeError);
    });
    assert.equal(calls, 1);
  } finally { off(); }
});
