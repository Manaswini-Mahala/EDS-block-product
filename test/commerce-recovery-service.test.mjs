/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import createRecovery from '../scripts/services/commerce-recovery-service.js';
import {
  decodeRecoveryRegistry, fingerprintGuest,
} from '../scripts/services/commerce-recovery-validation.js';
import { commerceRecoveryKey } from '../scripts/config/commerce.js';
import { customerId } from './auth-fixtures.mjs';
import {
  memoryStorage, fakeCoordination, operationId, otherId, input,
} from './commerce-controller-fixtures.mjs';

const owner = { customerId, source: 'local' };
const ticket = (changes = {}) => ({
  ...owner,
  operationId,
  originalRevision: 0,
  command: { kind: 'cart-add', input },
  createdAt: 0,
  phase: 'prepared',
  confirmedOutcome: null,
  guest: null,
  ...changes,
});
function fixture(storage = memoryStorage()) {
  return {
    storage,
    service: createRecovery({
      getStorage: () => storage, coordination: fakeCoordination(),
    }),
  };
}
test('durable registry preserves exact minimal inputs without process-local or private state', async () => {
  const f = fixture();
  const original = await f.service.prepare(ticket(), () => true);
  assert.deepEqual(f.service.read(owner), original);
  const raw = f.storage.getItem(commerceRecoveryKey);
  assert.equal(/authEpoch|generation|receipt|password|profile|snapshot/.test(raw), false);
  const loaded = createRecovery({ getStorage: () => f.storage });
  assert.deepEqual(loaded.read(owner), original);
  assert.equal(loaded.read({ ...owner, customerId: otherId }), null);
});
test('registry updates preserve other customers and sources and bind exact ticket identity', async () => {
  const f = fixture();
  const first = await f.service.prepare(ticket(), () => true);
  const secondInput = ticket({ customerId: otherId, operationId: otherId });
  const second = await f.service.prepare(secondInput, () => true);
  await f.service.retire(first, () => true);
  assert.deepEqual(f.service.read({ ...owner, customerId: otherId }), second);
  await assert.rejects(f.service.retire(first, () => true), { code: 'COMMERCE_RECOVERY_SUPERSEDED' });
});
test('one outstanding operation per owner/source is durable and never evicted', async () => {
  const f = fixture();
  await f.service.prepare(ticket(), () => true);
  await assert.rejects(
    f.service.prepare(ticket({ operationId: otherId }), () => true),
    { code: 'COMMERCE_RECOVERY_CONFLICT' },
  );
  assert.equal(f.service.read(owner).operationId, operationId);
});
test('eight tickets are retained indefinitely; a ninth is refused without eviction', async () => {
  const f = fixture();
  for (let index = 0; index < 8; index += 1) {
    const id = `${index + 1}aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
    await f.service.prepare(ticket({ customerId: id, operationId: id }), () => true);
  }
  await assert.rejects(f.service.prepare(ticket(), () => true), { code: 'COMMERCE_RECOVERY_CAPACITY' });
  assert.equal(decodeRecoveryRegistry(f.storage.getItem(commerceRecoveryKey)).length, 8);
});
test('a merge fences its source across customers but never discloses a foreign ticket', async () => {
  const f = fixture();
  const merge = ticket({
    originalRevision: null,
    command: { kind: 'merge', input: { items: [input] } },
    guest: { cartFingerprint: 'a'.repeat(64), cleanup: null },
  });
  await f.service.prepare(merge, () => true);
  assert.equal(f.service.fenced('local'), true);
  assert.equal(f.service.fenced('dummyjson'), false);
  assert.equal(f.service.read({ ...owner, customerId: otherId }), null);
  await assert.rejects(f.service.prepare(
    { ...merge, customerId: otherId, operationId: otherId },
    () => true,
  ), { code: 'COMMERCE_RECOVERY_CAPACITY' });
});
[
  '', '{', '{"version":2,"tickets":[]}', '{"version":1,"tickets":[],"secret":true}',
  JSON.stringify({ version: 1, tickets: [ticket({ authEpoch: 1 })] }),
  JSON.stringify({ version: 1, tickets: [ticket(), ticket()] }),
  JSON.stringify({ version: 1, tickets: [ticket({ originalRevision: null })] }),
  JSON.stringify({ version: 1, tickets: [ticket({ createdAt: -1 })] }),
  ' '.repeat(262145),
].forEach((raw, index) => {
  test(`malformed or oversized registry fails closed (${index})`, async () => {
    const f = fixture();
    f.storage.setItem(commerceRecoveryKey, raw);
    assert.throws(() => f.service.read(owner), { code: 'COMMERCE_RECOVERY_INVALID' });
    await assert.rejects(f.service.prepare(ticket(), () => true), { code: 'COMMERCE_RECOVERY_INVALID' });
    assert.equal(f.storage.getItem(commerceRecoveryKey), raw);
  });
});
test('unavailable and ambiguous storage writes never produce successful preparation', async () => {
  const absent = fixture(undefined);
  const service = createRecovery({ getStorage: () => undefined, coordination: fakeCoordination() });
  await assert.rejects(service.prepare(ticket(), () => true), { code: 'COMMERCE_RECOVERY_STORAGE_UNAVAILABLE' });
  absent.storage.setItem = () => {};
  await assert.rejects(absent.service.prepare(ticket(), () => true), { code: 'COMMERCE_RECOVERY_SUPERSEDED' });
});
test('retired ownership cannot write or retire registry evidence', async () => {
  const f = fixture();
  await assert.rejects(f.service.prepare(ticket(), () => false), { code: 'COMMERCE_SUPERSEDED' });
  const prepared = await f.service.prepare(ticket(), () => true);
  await assert.rejects(f.service.retire(prepared, () => false), { code: 'COMMERCE_SUPERSEDED' });
  assert.equal(f.service.owns(prepared), true);
});
test('fingerprints are deterministic, canonical, source-bound and bounded', async () => {
  assert.equal(
    await fingerprintGuest('local', [{ quantity: 2, productId: 'B' }, input]),
    await fingerprintGuest('local', [input, { productId: 'B', quantity: 2 }]),
  );
  assert.notEqual(await fingerprintGuest('local', [input]), await fingerprintGuest('dummyjson', [input]));
  assert.notEqual(await fingerprintGuest('local', [input]), await fingerprintGuest('local', [{ ...input, quantity: 2 }]));
  await assert.rejects(fingerprintGuest('local', 'a'.repeat(262145)), { code: 'COMMERCE_GUEST_DATA_TOO_LARGE' });
  const cycle = {}; cycle.self = cycle;
  await assert.rejects(fingerprintGuest('local', cycle), { code: 'COMMERCE_GUEST_DATA_TOO_LARGE' });
});
