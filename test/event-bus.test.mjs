/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createEventBus from '../scripts/events/event-bus.js';

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const validators = { alpha: isNumber, beta: isNumber, gamma: isNumber };
const tick = () => new Promise((resolve) => { setImmediate(resolve); });

function fixture(options = {}) {
  const failures = [];
  const bus = createEventBus({
    validators, onError: (failure) => { failures.push(failure); }, ...options,
  });
  return { bus, failures };
}

test('registry and publication reject invalid names and payloads without damaging channels', () => {
  const hidden = Object.defineProperty({}, 'alpha', { value: isNumber });
  [null, {}, { '': isNumber }, { 'has space': isNumber }, { alpha: true },
    hidden, { [Symbol('event')]: isNumber }].forEach((registry) => {
    assert.throws(() => createEventBus({ validators: registry }), TypeError);
  });
  const { bus } = fixture();
  const delivered = [];
  bus.subscribe('alpha', (value) => delivered.push(value));
  ['', 'unknown', 'toString', ' alpha', 'alpha ', null, 1, Symbol('alpha')].forEach((name) => {
    assert.throws(() => bus.publish(name, 1), TypeError);
    assert.throws(() => bus.subscribe(name, () => {}), TypeError);
    assert.throws(() => bus.unsubscribe(name, () => {}), TypeError);
  });
  ['1', null, NaN, Infinity, {}, () => {}].forEach((value) => {
    assert.throws(() => bus.publish('alpha', value), TypeError);
  });
  assert.throws(() => bus.subscribe('alpha', null), TypeError);
  assert.throws(() => bus.unsubscribe('alpha', null), TypeError);
  bus.publish('alpha', 0);
  assert.deepEqual(delivered, [0]);
  const invalidGuard = createEventBus({ validators: { alpha: () => 'truthy' } });
  assert.throws(() => invalidGuard.publish('alpha', 1), TypeError);
});

test('multiple subscribers retain registration order and independent channels never replay', () => {
  const { bus } = fixture();
  const calls = [];
  bus.publish('alpha', 0);
  bus.subscribe('alpha', (value) => calls.push(`first:${value}`));
  bus.subscribe('beta', (value) => calls.push(`beta:${value}`));
  bus.subscribe('alpha', (value) => calls.push(`second:${value}`));
  assert.deepEqual(calls, []);
  bus.publish('alpha', 1);
  bus.publish('beta', 2);
  bus.publish('alpha', 1);
  assert.deepEqual(calls, ['first:1', 'second:1', 'beta:2', 'first:1', 'second:1']);
});

test('explicit and returned unsubscribe handles are idempotent and do not remove new owners', () => {
  const { bus } = fixture();
  let calls = 0;
  const listener = () => { calls += 1; };
  const oldOff = bus.subscribe('alpha', listener);
  bus.unsubscribe('alpha', listener);
  bus.unsubscribe('alpha', listener);
  const newOff = bus.subscribe('alpha', listener);
  oldOff();
  bus.publish('alpha', 1);
  assert.equal(calls, 1);
  newOff();
  newOff();
  bus.publish('alpha', 2);
  assert.equal(calls, 1);
});

test('duplicate subscriptions throw without transferring ownership to another signal', () => {
  const { bus } = fixture();
  const first = new AbortController();
  const duplicate = new AbortController();
  let calls = 0;
  const listener = () => { calls += 1; };
  bus.subscribe('alpha', listener, { signal: first.signal });
  assert.throws(() => bus.subscribe('alpha', listener, { signal: duplicate.signal }), /Duplicate/);
  duplicate.abort();
  bus.publish('alpha', 1);
  assert.equal(calls, 1);
  first.abort();
  bus.publish('alpha', 2);
  assert.equal(calls, 1);
});

test('AbortSignal cleanup detaches handlers and already-aborted registrations own nothing', (context) => {
  const { bus } = fixture();
  const controller = new AbortController();
  const remove = context.mock.method(controller.signal, 'removeEventListener');
  let calls = 0;
  const listener = () => { calls += 1; };
  const off = bus.subscribe('alpha', listener, { signal: controller.signal });
  controller.abort();
  off();
  assert.equal(remove.mock.callCount(), 1);
  bus.publish('alpha', 1);
  const activeOff = bus.subscribe('alpha', listener);
  const abortedOff = bus.subscribe('alpha', listener, { signal: controller.signal });
  abortedOff();
  bus.publish('alpha', 2);
  assert.equal(calls, 1);
  activeOff();
  assert.throws(() => bus.subscribe('alpha', listener, { signal: {} }), TypeError);
});

test('removing and re-registering a listener during dispatch does not join that dispatch', () => {
  const { bus } = fixture();
  const calls = [];
  const second = () => calls.push('second');
  let changed = false;
  bus.subscribe('alpha', () => {
    calls.push('first');
    if (changed) return;
    changed = true;
    bus.unsubscribe('alpha', second);
    bus.subscribe('alpha', second);
    bus.subscribe('alpha', () => calls.push('third'));
  });
  bus.subscribe('alpha', second);
  bus.publish('alpha', 1);
  assert.deepEqual(calls, ['first']);
  bus.publish('alpha', 2);
  assert.deepEqual(calls, ['first', 'first', 'second', 'third']);
});

test('payload snapshots are recursively immutable and isolated before queued delivery', () => {
  const { bus, failures } = fixture({
    validators: { alpha: isNumber, beta: (value) => value?.items?.[0]?.quantity > 0 },
  });
  const input = { items: [{ quantity: 1 }] };
  let delivered;
  bus.subscribe('alpha', () => {
    bus.publish('beta', input);
    input.items[0].quantity = 9;
  });
  bus.subscribe('beta', (payload) => {
    delivered = payload;
    payload.items[0].quantity = 5;
  });
  bus.subscribe('beta', (payload) => assert.equal(payload.items[0].quantity, 1));
  bus.publish('alpha', 1);
  assert.notEqual(delivered, input);
  assert.equal(delivered.items[0].quantity, 1);
  assert.equal(input.items[0].quantity, 9);
  assert(Object.isFrozen(delivered.items));
  assert(Object.isFrozen(delivered.items[0]));
  assert.equal(failures.length, 1);
  assert(failures[0].error instanceof TypeError);
});

test('plain-data boundary rejects cycles, accessors, sparse arrays and mutable built-ins', () => {
  const { bus } = fixture({ validators: { alpha: () => true } });
  const cyclic = {};
  cyclic.self = cyclic;
  let reads = 0;
  const accessor = { get value() { reads += 1; return 1; } };
  const disguisedSparse = Array(1);
  disguisedSparse[4294967295] = 1;
  [cyclic, accessor, Array(1), disguisedSparse, new Date(), new Map(),
    { [Symbol('key')]: 1 }, { fn() {} }, { amount: Infinity }].forEach((payload) => {
    assert.throws(() => bus.publish('alpha', payload), TypeError);
  });
  assert.equal(reads, 0);
  const nullRecord = Object.create(null);
  Object.defineProperty(nullRecord, '__proto__', { value: { safe: true }, enumerable: true });
  let delivered;
  bus.subscribe('alpha', (payload) => { delivered = payload; });
  bus.publish('alpha', nullRecord);
  assert.equal(Object.getPrototypeOf(delivered), Object.prototype);
  assert.equal(Object.hasOwn(delivered, '__proto__'), true);
  assert.equal(Object.getOwnPropertyDescriptor(delivered, '__proto__').value.safe, true);
});

test('synchronous and asynchronous subscriber failures never interrupt other listeners', async () => {
  const { bus, failures } = fixture();
  const calls = [];
  bus.subscribe('alpha', () => { throw new Error('sync failure'); });
  bus.subscribe('alpha', async () => { await Promise.resolve(); throw new Error('async failure'); });
  bus.subscribe('alpha', () => calls.push('healthy'));
  bus.publish('alpha', 1);
  await tick();
  assert.deepEqual(calls, ['healthy']);
  assert.deepEqual(failures.map(({ error }) => error.message), ['sync failure', 'async failure']);
  assert.equal(failures[0].eventName, 'alpha');
  assert.equal(failures[0].eventId, failures[1].eventId);
  assert.equal(Object.hasOwn(failures[0], 'payload'), false);
});

test('reporter throws, rejected reporting promises and failed console sinks remain isolated', async (context) => {
  const logged = context.mock.method(console, 'error', () => {});
  const cases = [
    () => { throw new Error('reporter failure'); },
    async () => { throw new Error('async reporter failure'); },
  ];
  cases.forEach((onError) => {
    const { bus } = fixture({ onError });
    let healthy = 0;
    bus.subscribe('alpha', () => { throw new Error('listener failure'); });
    bus.subscribe('alpha', () => { healthy += 1; });
    bus.publish('alpha', 1);
    assert.equal(healthy, 1);
  });
  await tick();
  assert.equal(logged.mock.callCount(), 2);
  logged.mock.mockImplementation(() => { throw new Error('console failure'); });
  const { bus } = fixture({ onError: cases[0] });
  let healthy = false;
  bus.subscribe('alpha', () => { throw new Error('listener failure'); });
  bus.subscribe('alpha', () => { healthy = true; });
  assert.doesNotThrow(() => bus.publish('alpha', 1));
  assert.equal(healthy, true);
});

test('nested publications drain FIFO after the current event without recursive invocation', () => {
  const { bus } = fixture();
  const calls = [];
  let parent;
  let child;
  bus.subscribe('alpha', (_, context) => {
    parent = context;
    calls.push('alpha:start');
    bus.publish('beta', 2);
    context.publish('gamma', 3);
    calls.push('alpha:end');
  });
  bus.subscribe('alpha', () => calls.push('alpha:second'));
  bus.subscribe('beta', (_, context) => {
    calls.push('beta');
    child = context;
  });
  bus.subscribe('gamma', () => calls.push('gamma'));
  bus.publish('alpha', 1);
  assert.deepEqual(calls, ['alpha:start', 'alpha:end', 'alpha:second', 'beta', 'gamma']);
  assert.equal(child.rootEventId, parent.eventId);
  assert.notEqual(child.eventId, parent.eventId);
  assert(Object.isFrozen(child));
});

test('direct and indirect causal cycles reject only the rejected publication', () => {
  const { bus, failures } = fixture();
  const calls = [];
  bus.subscribe('alpha', (_, context) => {
    assert.throws(() => context.publish('alpha', 2), /causal cycle/);
    context.publish('beta', 2);
  });
  bus.subscribe('beta', () => bus.publish('alpha', 3));
  bus.subscribe('beta', () => calls.push('beta:healthy'));
  bus.publish('alpha', 1);
  assert.equal(failures.length, 1);
  assert.match(failures[0].error.message, /causal cycle/);
  assert.deepEqual(calls, ['beta:healthy']);
  bus.publish('beta', 4);
  assert.equal(failures.length, 2);
  assert.equal(calls.length, 2);
});

test('asynchronous context publication preserves ancestry and isolates a rejected cycle', async () => {
  const { bus, failures } = fixture();
  const contexts = [];
  bus.subscribe('alpha', async (_, context) => {
    contexts.push(context);
    await Promise.resolve();
    context.publish('beta', 2);
  });
  bus.subscribe('beta', async (_, context) => {
    contexts.push(context);
    await Promise.resolve();
    context.publish('alpha', 3);
  });
  bus.publish('alpha', 1);
  await tick();
  assert.equal(contexts.length, 2);
  assert.equal(contexts[0].rootEventId, contexts[1].rootEventId);
  assert.equal(failures.length, 1);
  assert.match(failures[0].error.message, /causal cycle/);
});

test('chain limits include asynchronous sibling publications and independent roots recover', async () => {
  const { bus, failures } = fixture({ limits: { maxEventsPerChain: 2 } });
  const calls = [];
  bus.subscribe('alpha', async (_, context) => {
    context.publish('beta', 1);
    await Promise.resolve();
    context.publish('beta', 2);
  });
  bus.subscribe('beta', (value) => calls.push(value));
  bus.publish('alpha', 0);
  await tick();
  assert.equal(failures.length, 1);
  assert.match(failures[0].error.message, /processing limit/);
  bus.publish('beta', 3);
  assert.deepEqual(calls, [1, 3]);
});

test('independent async roots stay independent while captured contexts retain their original root', async () => {
  const { bus, failures } = fixture();
  const roots = [];
  const children = [];
  bus.subscribe('alpha', async (value, context) => {
    roots.push(context);
    await Promise.resolve();
    context.publish('beta', value);
    if (value === 1) bus.publish('alpha', 2);
  });
  bus.subscribe('beta', (value, context) => children.push([value, context.rootEventId]));
  bus.publish('alpha', 1);
  await tick();
  assert.equal(roots.length, 2);
  assert.notEqual(roots[0].rootEventId, roots[1].rootEventId);
  assert.deepEqual(children, [[1, roots[0].eventId], [2, roots[1].eventId]]);
  assert.deepEqual(failures, []);
});

test('queue exhaustion preserves accepted work and permits subsequent independent publication', () => {
  const { bus, failures } = fixture({ limits: { maxQueuedEvents: 1 } });
  const calls = [];
  bus.subscribe('alpha', (_, context) => {
    context.publish('beta', 1);
    context.publish('gamma', 2);
  });
  bus.subscribe('beta', () => calls.push('beta'));
  bus.subscribe('gamma', () => calls.push('gamma'));
  bus.publish('alpha', 0);
  assert.match(failures[0].error.message, /queue limit/);
  assert.deepEqual(calls, ['beta']);
  bus.publish('gamma', 3);
  assert.deepEqual(calls, ['beta', 'gamma']);
});

test('invalid publications consume no causal budget and payload limits recover cleanly', () => {
  const { bus } = fixture({ limits: { maxEventsPerChain: 2 } });
  let calls = 0;
  bus.subscribe('alpha', (_, context) => {
    assert.throws(() => context.publish('beta', 'invalid'), TypeError);
    context.publish('beta', 1);
  });
  bus.subscribe('beta', () => { calls += 1; });
  bus.publish('alpha', 0);
  assert.equal(calls, 1);
  const bounded = createEventBus({
    validators: { data: () => true },
    limits: { maxPayloadNodes: 3, maxPayloadDepth: 1 },
  });
  const delivered = [];
  bounded.subscribe('data', (payload) => delivered.push(payload));
  bounded.publish('data', { first: 1, second: 2 });
  assert.throws(() => bounded.publish('data', { first: 1, second: 2, third: 3 }), RangeError);
  assert.throws(() => bounded.publish('data', { nested: { value: 1 } }), RangeError);
  bounded.publish('data', null);
  assert.equal(delivered.length, 2);
});

test('invalid processing configuration fails explicitly', () => {
  const hidden = Object.defineProperty({}, 'maxEventsPerChain', { value: 0 });
  const accessor = { get maxEventsPerChain() { throw new Error('Must not execute'); } };
  [null, { unknown: 1 }, { maxQueuedEvents: 0 }, { maxEventsPerChain: Infinity },
    { maxPayloadDepth: -1 }, { maxPayloadNodes: 1.5 }, hidden, accessor].forEach((limits) => {
    assert.throws(() => fixture({ limits }));
  });
  assert.throws(() => fixture({ onError: null }), TypeError);
});

test('instances and registry ownership are independent, including prototype-named channels', () => {
  const definitions = { constructor: isNumber };
  const first = createEventBus({ validators: definitions });
  const second = createEventBus({ validators: definitions });
  definitions.constructor = () => false;
  const calls = [];
  const listener = (value) => calls.push(value);
  first.subscribe('constructor', listener);
  second.subscribe('constructor', listener);
  first.publish('constructor', 1);
  second.publish('constructor', 2);
  first.unsubscribe('constructor', listener);
  second.publish('constructor', 3);
  assert.deepEqual(calls, [1, 2, 3]);
});

test('public nested publication is bounded by causal ancestry and chain admission', () => {
  const { bus, failures } = fixture({ limits: { maxEventsPerChain: 2, maxQueuedEvents: 1 } });
  const calls = [];
  bus.subscribe('alpha', () => bus.publish('beta', 1));
  bus.subscribe('beta', () => {
    calls.push('beta');
    bus.publish('gamma', 2);
  });
  bus.subscribe('gamma', () => calls.push('gamma'));
  bus.publish('alpha', 0);
  assert.equal(failures.length, 1);
  assert.match(failures[0].error.message, /processing limit/);
  assert.deepEqual(calls, ['beta']);
  bus.publish('gamma', 3);
  assert.deepEqual(calls, ['beta', 'gamma']);
});

test('observer regression: synchronous dispatch drain is bounded across retained independent contexts', () => {
  const { bus, failures } = fixture({ limits: { maxEventsPerChain: 2, maxQueuedEvents: 1 } });
  const parents = [];
  const off = bus.subscribe('alpha', (_, context) => parents.push(context));
  for (let index = 0; index < 120; index += 1) bus.publish('alpha', index);
  off();
  let delivered = 0;
  bus.subscribe('beta', () => {
    delivered += 1;
    if (delivered < parents.length) parents[delivered].publish('beta', delivered);
  });
  parents[0].publish('beta', 0);
  assert.equal(delivered, 100);
  assert.equal(failures.length, 1);
  assert.match(failures[0].error.message, /dispatch.*limit/);
  bus.publish('gamma', 0);
});

test('dispatch admission limits preserve queued siblings and independent drains recover', () => {
  const { bus, failures } = fixture({
    limits: { maxEventsPerDispatch: 3, maxEventsPerChain: 10, maxQueuedEvents: 10 },
  });
  const calls = [];
  bus.subscribe('alpha', () => {
    bus.publish('beta', 1);
    bus.publish('beta', 2);
    bus.publish('gamma', 3);
  });
  bus.subscribe('beta', (value) => calls.push(value));
  bus.subscribe('gamma', (value) => calls.push(value));
  bus.publish('alpha', 0);
  assert.deepEqual(calls, [1, 2]);
  assert.equal(failures.length, 1);
  assert.match(failures[0].error.message, /dispatch.*limit/);
  bus.publish('gamma', 4);
  assert.deepEqual(calls, [1, 2, 4]);
  assert.throws(() => fixture({ limits: { maxEventsPerDispatch: 0 } }), RangeError);
});
