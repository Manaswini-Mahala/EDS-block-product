/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import createDraftService from '../scripts/services/checkout-draft-service.js';
import { draftLifetimeMs } from '../scripts/config/checkout.js';

const payload = () => ({
  version: 1, source: 'local', createdAt: 100, expiresAt: 100 + draftLifetimeMs,
  contact: { fieldTypes: { fullName: 'text' }, values: { fullName: 'Incomplete' } },
  deliveryAddress: null,
});
function fixture() {
  const entries = new Map();
  let time = 100;
  let writes = 0;
  const storage = {
    getItem: (key) => entries.get(key) ?? null,
    setItem(key, value) { writes += 1; entries.set(key, value); },
    removeItem(key) { entries.delete(key); },
  };
  return {
    entries, service: createDraftService({ getStorage: () => storage, now: () => time }),
    advance(value) { time = value; }, writes: () => writes,
  };
}
test('drafts preserve incomplete values with source isolation and immutable reads', () => {
  const { service, writes } = fixture();
  assert.equal(service.read('local').status, 'empty');
  assert.equal(service.write('local', payload()).status, 'success');
  assert.equal(service.read('dummyjson').status, 'empty');
  const result = service.read('local');
  assert.deepEqual(result.data, payload());
  assert(Object.isFrozen(result.data.contact.values));
  assert.equal(writes(), 1);
  assert.equal(service.clear('local').status, 'success');
  assert.equal(service.read('local').status, 'empty');
});
test('fixed expiry is not extended by writes and expires at the exact boundary', () => {
  const { service, advance, entries } = fixture();
  service.write('local', payload());
  advance(500);
  service.write('local', payload());
  assert.equal(service.read('local').data.expiresAt, payload().expiresAt);
  advance(payload().expiresAt);
  assert.equal(service.read('local').status, 'expired');
  assert.equal(entries.size, 0);
});
test('unreviewed dynamic fields, wrong types, versions, sources and timestamps never persist', () => {
  const { service, writes } = fixture();
  const invalid = [
    { ...payload(), version: 2 }, { ...payload(), source: 'dummyjson' },
    { ...payload(), createdAt: 101 }, { ...payload(), expiresAt: 200 },
    { ...payload(), total: 1 },
    { ...payload(), contact: { fieldTypes: { secret: 'text' }, values: { secret: 'No' } } },
    { ...payload(), contact: { fieldTypes: { email: 'tel' }, values: { email: '123' } } },
    { ...payload(), contact: { fieldTypes: { fullName: 'text' }, values: { fullName: true } } },
    { ...payload(), contact: { fieldTypes: { fullName: 'text' }, values: { fullName: 'a'.repeat(4097) } } },
  ];
  invalid.forEach((value) => assert.equal(service.write('local', value).status, 'invalid-data'));
  assert.equal(writes(), 0);
});
test('malformed stored drafts are discarded without returning their values', () => {
  const { service, entries } = fixture();
  const key = 'product-discovery.checkout-draft.v1.local';
  ['{', JSON.stringify({ ...payload(), extra: true }), 'x'.repeat(65537)].forEach((raw) => {
    entries.set(key, raw);
    assert.deepEqual(service.read('local'), { status: 'invalid-data', data: null });
    assert.equal(entries.size, 0);
  });
});
test('storage denial is nonthrowing and diagnostics contain no customer values', () => {
  const service = createDraftService({ getStorage() { throw new Error('Denied'); }, now: () => 100 });
  assert.deepEqual(service.read('local'), { status: 'storage-error', data: null });
  assert.deepEqual(service.write('local', payload()), { status: 'storage-error' });
  assert.deepEqual(service.clear('local'), { status: 'storage-error' });
});