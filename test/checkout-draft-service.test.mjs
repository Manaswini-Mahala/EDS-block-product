/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import createDraftService from '../scripts/services/checkout-draft-service.js';
import { draftLifetimeMs } from '../scripts/config/checkout.js';

const customerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const payload = () => ({
  version: 4, ownerCustomerId: customerId, source: 'local', checkoutId: null,
  createdAt: 100, expiresAt: 100 + draftLifetimeMs,
  contact: { fieldTypes: { fullName: 'text' }, values: { fullName: 'Incomplete' } },
  deliveryAddress: null,
  billingAddress: null, billingSameAsDelivery: true,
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
  assert.equal(service.read('local', customerId).status, 'empty');
  assert.equal(service.write('local', payload()).status, 'success');
  assert.equal(service.read('dummyjson', customerId).status, 'empty');
  const result = service.read('local', customerId);
  assert.deepEqual(result.data, payload());
  assert(Object.isFrozen(result.data.contact.values));
  assert.equal(writes(), 1);
  assert.equal(service.clear('local').status, 'success');
  assert.equal(service.read('local', customerId).status, 'empty');
});
test('new name fields and unsplit legacy names coexist without renewed draft expiry', () => {
  const { service, advance } = fixture();
  const value = payload();
  value.contact = {
    fieldTypes: { fullName: 'text', firstName: 'text', lastName: 'text' },
    values: { fullName: 'Unsplit legacy name', firstName: '', lastName: '' },
  };
  assert.equal(service.write('local', value).status, 'success');
  assert.deepEqual(service.read('local', customerId).data.contact.values, value.contact.values);
  advance(500);
  value.contact.values.firstName = 'Mary Jane';
  value.contact.values.lastName = 'de la Cruz';
  assert.equal(service.write('local', value).status, 'success');
  assert.equal(service.read('local', customerId).data.expiresAt, payload().expiresAt);
  assert.equal(service.read('local', customerId).data.contact.values.fullName, 'Unsplit legacy name');
});
test('fixed expiry is not extended by writes and expires at the exact boundary', () => {
  const { service, advance, entries } = fixture();
  service.write('local', payload());
  advance(500);
  service.write('local', payload());
  assert.equal(service.read('local', customerId).data.expiresAt, payload().expiresAt);
  advance(payload().expiresAt);
  assert.equal(service.read('local', customerId).status, 'expired');
  assert.equal(entries.size, 0);
});
test('unreviewed dynamic fields, wrong types, versions, sources and timestamps never persist', () => {
  const { service, writes } = fixture();
  const invalid = [
    { ...payload(), version: 3 }, { ...payload(), source: 'dummyjson' },
    { ...payload(), ownerCustomerId: '' }, { ...payload(), session: 'private' },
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
  const key = 'product-discovery.checkout-draft.v4.local';
  ['{', JSON.stringify({ ...payload(), extra: true }), 'x'.repeat(65537)].forEach((raw) => {
    entries.set(key, raw);
    assert.deepEqual(service.read('local', customerId), { status: 'invalid-data', data: null });
    assert.equal(entries.size, 0);
  });
});
test('storage denial is nonthrowing and diagnostics contain no customer values', () => {
  const service = createDraftService({ getStorage() { throw new Error('Denied'); }, now: () => 100 });
  assert.deepEqual(service.read('local', customerId), { status: 'storage-error', data: null });
  assert.deepEqual(service.write('local', payload()), { status: 'storage-error' });
  assert.deepEqual(service.clear('local'), { status: 'storage-error' });
});

test('legacy unowned drafts are discarded without assigning their values to a customer', () => {
  const { service, entries, writes } = fixture();
  for (const version of [1, 2, 3]) {
    const legacy = { ...payload(), version };
    delete legacy.ownerCustomerId;
    entries.set(`product-discovery.checkout-draft.v${version}.local`, JSON.stringify(legacy));
    assert.deepEqual(service.read('local', customerId), { status: 'ownership-mismatch', data: null });
    assert.equal(entries.size, 0);
  }
  assert.equal(writes(), 0);
});

test('owned v4 takes precedence; mismatched ownership and failed removal never return customer values', () => {
  const { service, entries } = fixture();
  entries.set('product-discovery.checkout-draft.v3.local', '{}');
  const current = { ...payload(), checkoutId: 'checkout_123', billingSameAsDelivery: false };
  assert.equal(service.write('local', current).status, 'success');
  assert.deepEqual(service.read('local', customerId).data, current);
  assert.equal(current.expiresAt, payload().expiresAt);
  assert.deepEqual(service.read('local', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), {
    status: 'ownership-mismatch', data: null,
  });
  assert.equal(entries.size, 0);
  const denied = createDraftService({
    getStorage: () => ({ getItem: () => JSON.stringify(current), removeItem() { throw new Error('Denied'); } }),
    now: () => 100,
  });
  assert.deepEqual(denied.read('local', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), {
    status: 'storage-error', data: null,
  });
  assert.deepEqual(service.read('local', ''), { status: 'invalid-data', data: null });
});