/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import createRecovery from '../scripts/services/payment-recovery-service.js';
import { customerId, submissionId, purchasedLines, recoveryKey, recoveryRaw } from './customer-payment-fixtures.mjs';

const second = '33333333-3333-4333-8333-333333333333';
function fixture() {
  const values = new Map();
  let failure = '';
  let current = true;
  const storage = {
    getItem: (key) => { if (failure === 'read') throw new Error('Denied'); return values.get(key) ?? null; },
    setItem: (key, value) => { if (failure === 'write') throw new Error('Denied'); values.set(key, value); },
    removeItem: (key) => { if (failure === 'remove') throw new Error('Denied'); values.delete(key); },
  };
  const service = createRecovery({ source: 'local', customerId,
    isCurrent: () => current, getStorage: () => storage });
  return { service, values, storage, fail: (value) => { failure = value; },
    retire: () => { current = false; } };
}

test('owner/source version 2 provenance survives refresh without adopting legacy references', () => {
  const f = fixture();
  f.values.set('product-discovery.payment-submission.v1.local', second);
  assert.equal(f.service.read().ticket, null);
  const saved = f.service.remember(submissionId, purchasedLines);
  assert.deepEqual(JSON.parse(f.values.get(recoveryKey())), JSON.parse(recoveryRaw()));
  assert.ok(Object.isFrozen(saved.ticket.purchasedLines[0]));
  const restored = createRecovery({ source: 'local', customerId, isCurrent: () => true, getStorage: () => f.storage });
  assert.deepEqual(restored.read().ticket, saved.ticket);
  restored.acknowledge(restored.read().ticket);
  assert.equal(f.values.get('product-discovery.payment-submission.v1.local'), second);
});

test('logout, expiry and customer switching hide recovery and never remove an unresolved reference', () => {
  const f = fixture();
  const ticket = f.service.remember(submissionId, purchasedLines).ticket;
  f.retire();
  assert.equal(f.service.peek().ticket, null);
  assert.equal(f.service.read().status, 'unauthorized');
  assert.equal(f.service.owns(ticket), false);
  assert.equal(f.service.acknowledge(ticket).status, 'unauthorized');
  assert.equal(f.service.remember(second).status, 'unauthorized');
  assert.equal(f.values.get(recoveryKey()), recoveryRaw());
  const other = createRecovery({ source: 'local', customerId: second, isCurrent: () => true, getStorage: () => f.storage });
  assert.equal(other.read().ticket, null);
  const source = createRecovery({ source: 'dummyjson', customerId, isCurrent: () => true, getStorage: () => f.storage });
  assert.equal(source.read().ticket, null);
});

test('discovered references explicitly have no purchased-cart provenance', () => {
  const f = fixture();
  assert.equal(f.service.remember(submissionId).ticket.purchasedLines, null);
  assert.equal(JSON.parse(f.values.get(recoveryKey())).purchasedLines, null);
});

test('malformed, foreign, oversized and sensitive recovery payloads are retained but never adopted', () => {
  for (const raw of [submissionId, JSON.stringify(submissionId), '{', 'x'.repeat(32769),
    recoveryRaw(submissionId, purchasedLines, 'dummyjson'), recoveryRaw(submissionId, purchasedLines, 'local', second),
    JSON.stringify({ ...JSON.parse(recoveryRaw()), password: 'synthetic-forbidden' }),
    recoveryRaw(submissionId, [{ ...purchasedLines[0], email: 'synthetic@example.test' }]),
    recoveryRaw(submissionId, [purchasedLines[0], purchasedLines[0]])]) {
    const f = fixture();
    f.values.set(recoveryKey(), raw);
    assert.equal(f.service.read().status, 'invalid-data');
    assert.equal(f.service.remember(second).status, 'invalid-data');
    assert.equal(f.values.get(recoveryKey()), raw);
  }
});

test('storage absence and denied writes retain memory evidence but never claim durability', () => {
  const absent = createRecovery({ source: 'local', customerId, isCurrent: () => true, getStorage: () => null });
  assert.equal(absent.read().status, 'storage-unavailable');
  assert.equal(absent.remember(submissionId).durable, false);
  const f = fixture();
  f.fail('write');
  const saved = f.service.remember(submissionId, purchasedLines);
  assert.equal(saved.status, 'storage-error');
  assert.equal(saved.durable, false);
  assert.equal(f.service.read().ticket, saved.ticket);
});

test('a newer owner-scoped marker cannot be overwritten or acknowledged by an old operation', () => {
  const f = fixture();
  const ticket = f.service.remember(submissionId, purchasedLines).ticket;
  f.values.set(recoveryKey(), recoveryRaw(second));
  assert.equal(f.service.owns(ticket), false);
  assert.equal(f.service.acknowledge(ticket).status, 'superseded');
  assert.equal(f.service.read().ticket.submissionId, second);
  assert.equal(f.service.remember(submissionId).ticket.submissionId, second);
  assert.equal(f.values.get(recoveryKey()), recoveryRaw(second));
});

for (const failure of ['read', 'remove']) {
  test(`durable acknowledgement failure (${failure}) retains the original reference`, () => {
    const f = fixture();
    const ticket = f.service.remember(submissionId, purchasedLines).ticket;
    f.fail(failure);
    assert.equal(f.service.acknowledge(ticket).ticket, ticket);
    assert.equal(f.service.acknowledge(ticket, { allowMemoryOnly: true }).ticket, ticket);
    f.fail('');
    assert.equal(f.service.acknowledge(ticket).ticket, null);
  });
}
