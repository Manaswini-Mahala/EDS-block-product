/* eslint-env node */
import assert from 'node:assert/strict';
import test from 'node:test';
import createDraftService from '../scripts/services/checkout-draft-service.js';
import { draftLifetimeMs } from '../scripts/config/checkout.js';

const payload = () => ({
  version: 3, source: 'local', checkoutId: null,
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
test('new name fields and unsplit legacy names coexist without renewed draft expiry', () => {
  const { service, advance } = fixture();
  const value = payload();
  value.contact = {
    fieldTypes: { fullName: 'text', firstName: 'text', lastName: 'text' },
    values: { fullName: 'Unsplit legacy name', firstName: '', lastName: '' },
  };
  assert.equal(service.write('local', value).status, 'success');
  assert.deepEqual(service.read('local').data.contact.values, value.contact.values);
  advance(500);
  value.contact.values.firstName = 'Mary Jane';
  value.contact.values.lastName = 'de la Cruz';
  assert.equal(service.write('local', value).status, 'success');
  assert.equal(service.read('local').data.expiresAt, payload().expiresAt);
  assert.equal(service.read('local').data.contact.values.fullName, 'Unsplit legacy name');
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
    { ...payload(), version: 4 }, { ...payload(), source: 'dummyjson' },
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
  const key = 'product-discovery.checkout-draft.v3.local';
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

test('v1 and v2 restore without writes or renewed expiry; v3 takes precedence', () => {
  const { service, entries, writes } = fixture();
  const legacy = { ...payload(), version: 1 };
  delete legacy.checkoutId;
  delete legacy.billingAddress;
  delete legacy.billingSameAsDelivery;
  entries.set('product-discovery.checkout-draft.v1.local', JSON.stringify(legacy));
  assert.deepEqual(service.read('local').data, payload());
  assert.equal(writes(), 0);
  const versionTwo = { ...payload(), version: 2 };
  delete versionTwo.checkoutId;
  entries.delete('product-discovery.checkout-draft.v1.local');
  entries.set('product-discovery.checkout-draft.v2.local', JSON.stringify(versionTwo));
  assert.deepEqual(service.read('local').data, { ...payload(), billingSameAsDelivery: true });
  const current = { ...payload(), checkoutId: 'checkout_123', billingSameAsDelivery: false };
  assert.equal(service.write('local', current).status, 'success');
  assert.deepEqual(service.read('local').data, current);
  assert.equal(current.expiresAt, payload().expiresAt);
  entries.set('product-discovery.checkout-draft.v3.local', '{');
  assert.equal(service.read('local').status, 'invalid-data');
  assert.equal(entries.size, 0);
});