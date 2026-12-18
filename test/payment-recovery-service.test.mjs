/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import createRecovery from '../scripts/services/payment-recovery-service.js';

const first = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';
const key = 'product-discovery.payment-submission.v1.local';
function fixture() {
  const values = new Map();
  let failure = '';
  const service = createRecovery({
    source: 'local',
    getStorage: () => ({
      getItem: (name) => {
        if (failure === 'read') throw new Error('Denied');
        return values.get(name) ?? null;
      },
      setItem: (name, value) => {
        if (failure === 'write') throw new Error('Denied');
        values.set(name, value);
      },
      removeItem: (name) => {
        if (failure === 'remove') throw new Error('Denied');
        values.delete(name);
      },
    }),
  });
  return { service, values, fail: (value) => { failure = value; } };
}

test('recovery distinguishes empty, absent, inaccessible and malformed storage', () => {
  assert.equal(fixture().service.read().status, 'empty');
  assert.equal(createRecovery({ source: 'local', getStorage: () => null }).read().status, 'storage-unavailable');
  assert.equal(createRecovery({ source: 'local', getStorage: () => { throw new Error('Denied'); } }).read().status, 'storage-error');
  const setup = fixture();
  setup.values.set(key, JSON.stringify(first));
  assert.equal(setup.service.read().status, 'invalid-data');
  assert.equal(setup.service.remember(second).status, 'invalid-data');
  assert.equal(setup.values.get(key), JSON.stringify(first));
});

test('recovery preserves the source-scoped key and raw UUID value', () => {
  const setup = fixture();
  const saved = setup.service.remember(first);
  assert.equal(setup.values.get(key), first);
  assert.equal(saved.durable, true);
  assert.equal(setup.service.owns(saved.ticket), true);
  assert.equal(setup.service.read().ticket, saved.ticket);
  assert.equal(setup.service.acknowledge(saved.ticket).ticket, null);
  assert.equal(setup.values.has(key), false);
  assert.throws(() => createRecovery({ source: 'other' }), TypeError);
  assert.throws(() => setup.service.remember('order-id'), TypeError);
});

test('recovery memory survives denied storage and is not displaced by another persisted marker', () => {
  const setup = fixture();
  setup.fail('write');
  const saved = setup.service.remember(first);
  assert.equal(saved.durable, false);
  assert.equal(saved.status, 'storage-error');
  setup.values.set(key, second);
  assert.equal(setup.service.read().ticket, saved.ticket);
  assert.equal(setup.service.owns(saved.ticket), true);
  assert.equal(setup.service.acknowledge(saved.ticket).status, 'superseded');
  assert.equal(setup.service.acknowledge(saved.ticket, { allowMemoryOnly: true }).status, 'superseded');
  assert.equal(setup.values.get(key), second);
});

test('denied-storage memory acknowledgement requires explicit opt-in', () => {
  const setup = fixture();
  setup.fail('read');
  const saved = setup.service.remember(first);
  assert.equal(saved.durable, false);
  assert.equal(setup.service.acknowledge(saved.ticket).ticket, saved.ticket);
  assert.equal(setup.service.acknowledge(saved.ticket, { allowMemoryOnly: true }).ticket, null);
  assert.equal(setup.values.size, 0);
});

test('recovery never overwrites a marker discovered between read and remember', () => {
  const setup = fixture();
  setup.service.read();
  setup.values.set(key, second);
  assert.equal(setup.service.remember(first).status, 'superseded');
  assert.equal(setup.values.get(key), second);
  assert.equal(setup.service.read().ticket.submissionId, second);
});

test('recovery retires old tickets and adopts newer evidence on explicit read', () => {
  const setup = fixture();
  const old = setup.service.remember(first).ticket;
  setup.values.set(key, second);
  assert.equal(setup.service.owns(old), false);
  assert.equal(setup.service.acknowledge(old).status, 'superseded');
  const current = setup.service.read().ticket;
  assert.equal(current.submissionId, second);
  assert.equal(setup.service.owns(old), false);
  setup.service.acknowledge(old);
  assert.equal(setup.values.get(key), second);
  assert.equal(setup.service.owns(current), true);
});

for (const failure of ['read', 'remove']) {
  test(`failed marker acknowledgement (${failure}) retains retryable evidence`, () => {
    const setup = fixture();
    const ticket = setup.service.remember(first).ticket;
    setup.fail(failure);
    assert.equal(setup.service.acknowledge(ticket).ticket, ticket);
    assert.equal(setup.service.acknowledge(ticket, { allowMemoryOnly: true }).ticket, ticket);
    assert.equal(setup.service.peek().status, 'storage-error');
    setup.fail('');
    assert.equal(setup.service.acknowledge(ticket).ticket, null);
  });
}

test('source adapters never consume or remove another source marker', () => {
  const setup = fixture();
  setup.values.set(key, first);
  const foreign = createRecovery({
    source: 'dummyjson',
    getStorage: () => ({
      getItem: (name) => setup.values.get(name) ?? null,
      setItem: (name, value) => setup.values.set(name, value),
      removeItem: (name) => setup.values.delete(name),
    }),
  });
  assert.equal(foreign.read().ticket, null);
  foreign.acknowledge(foreign.remember(second).ticket);
  assert.equal(setup.values.get(key), first);
});
