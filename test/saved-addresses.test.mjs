import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import decorate, { readSavedAddressSettings } from '../blocks/saved-addresses/saved-addresses.js';
import {
  fixture, address, profile, tick, deferred,
} from './account-fixtures.mjs';
import { dom } from './account-ui-fixtures.mjs';
import { normalizeConfigurationDocuments } from '../scripts/forms/loader.js';
import { addressOptionProviders } from '../scripts/config/address-geography.js';
import { AccountServiceError } from '../scripts/services/account-service.js';
import { seedLocationOptions } from './fixtures/location-options.js';
import { session } from './auth-fixtures.mjs';

await seedLocationOptions();
const raw = JSON.parse(await readFile(new URL('./fixtures/forms-address-extended.json', import.meta.url)));
const schema = normalizeConfigurationDocuments(raw, undefined, 1, addressOptionProviders);
const saved = (index = 0) => ({
  ...address(index),
  label: index ? 'Custom label' : 'My place',
  deliveryAddress: {
    line1: '12 Synthetic Street',
    line2: 'Suite 2',
    city: 'San Francisco',
    region: 'California',
    postalCode: '01234',
    countryCode: 'US',
  },
});
async function ui(t, overrides = {}, options = {}) {
  let records = [saved()];
  const calls = [];
  const f = fixture(t, {
    async addresses() { return records; },
    async updateAddress(id, patch, request) {
      calls.push({ operation: 'update', id, patch }); request.onDispatch();
      records = records.map((entry) => (entry.addressId === id ? { ...entry, ...patch } : entry));
      return records.find((entry) => entry.addressId === id);
    },
    async createAddress(input, request) {
      calls.push({ operation: 'create', input }); request.onDispatch();
      const next = { ...saved(records.length), ...input };
      records = [...records, next]; return next;
    },
    async deleteAddress(id, request) {
      calls.push({ operation: 'delete', id }); request.onDispatch();
      records = records.filter((entry) => entry.addressId !== id);
    },
    async setDefault(id, request) {
      calls.push({ operation: 'default', id }); request.onDispatch();
      records = records.map((entry) => ({ ...entry, isDefault: entry.addressId === id }));
      return records.find((entry) => entry.addressId === id);
    },
    ...overrides,
  }, options.authentication ?? {}, Date.now());
  const d = dom();
  const create = d.document.createElement.bind(d.document);
  d.document.createElement = (tag) => {
    const node = create(tag);
    if (tag === 'select') {
      Object.defineProperty(node, 'value', {
        get() { return [...node.options].find((option) => option.hasAttribute('selected'))?.value ?? ''; },
        set(value) {
          [...node.options].forEach((option) => {
            if (option.value === value) option.setAttribute('selected', '');
            else option.removeAttribute('selected');
          });
        },
      });
    }
    return node;
  };
  const block = d.document.createElement('div');
  block.className = 'saved-addresses';
  d.document.querySelector('main').append(block);
  const instance = decorate(block, {
    controller: f.controller,
    state: f.identity,
    navigation: { canAccess: () => true },
    loader: async () => schema,
    confirm: () => false,
    ...options,
  });
  t.after(() => instance?.destroy());
  await tick();
  const input = (id, value) => {
    const node = block.querySelector(`[data-field-id="${id}"] input`);
    node.value = value; node.dispatchEvent(new d.Event('input', { bubbles: true }));
  };
  const submit = () => block.querySelector('form').dispatchEvent(new d.Event('submit', {
    bubbles: true, cancelable: true,
  }));
  const edit = async () => {
    block.querySelector('.saved-addresses-row-actions button').click(); await tick();
  };
  const retry = async () => {
    block.querySelector('.saved-addresses-card > button').click(); await tick();
  };
  return {
    ...f,
    ...d,
    block,
    instance,
    input,
    submit,
    edit,
    retry,
    writes: calls,
    setRecords(next) { records = next; },
  };
}

test('optional authoring reads real Fields hyperlinks, rejects duplicate and unsafe rows', () => {
  const { document } = dom();
  const block = document.createElement('div');
  assert.equal(readSavedAddressSettings(block).fields, '/data/forms/address-fields.json');
  const row = (key, value) => {
    const line = document.createElement('div');
    const first = document.createElement('div'); first.textContent = key;
    const second = document.createElement('div'); second.append(value);
    line.append(first, second); block.append(line);
  };
  const link = document.createElement('a'); link.setAttribute('href', '/data/forms/address-fields.json');
  row('Fields', link); row('Schema version', '1'); row('Card Heading', 'My Addresses');
  assert.equal(readSavedAddressSettings(block).labels.heading, 'My Addresses');
  row('Card Heading', 'Duplicate');
  assert.throws(() => readSavedAddressSettings(block));
  block.replaceChildren(); row('Fields', '/data/forms/address-fields.json');
  assert.throws(() => readSavedAddressSettings(block));
  block.replaceChildren(); row('Address Type', 'Home');
  assert.throws(() => readSavedAddressSettings(block));
});

test('parallel reads show authoritative cards without blocking on profile and never use identity phone', async (t) => {
  const gate = deferred();
  const f = await ui(t, { async profile() { await gate.promise; throw new AccountServiceError('ACCOUNT_NETWORK_ERROR'); } });
  assert.equal(f.block.querySelectorAll('.saved-addresses-row').length, 1);
  assert.equal(f.block.querySelector('.saved-addresses-header button').disabled, false);
  assert.equal(f.block.querySelector('.saved-addresses-phone'), null);
  gate.resolve(); await tick();
  assert.equal(f.block.querySelectorAll('.saved-addresses-row').length, 1);
  assert.match(f.block.querySelector('.saved-addresses-status').textContent, /Phone details/);
});

test('profile-derived phone, native radios, badge and inline deletion remain accessible', async (t) => {
  const f = await ui(t, { async profile() { return { ...profile(), mobile: '+12125550100' }; } });
  assert.equal(f.block.querySelector('.saved-addresses-phone').textContent, '+12125550100');
  assert.equal(f.block.querySelector('input[type="radio"]').checked, true);
  assert.match(f.block.querySelector('.saved-addresses-badge').textContent, /Default/);
  f.block.querySelectorAll('.saved-addresses-row-actions button')[1].click();
  assert.equal(f.writes.length, 0);
  assert.equal(f.block.querySelectorAll('.saved-addresses-confirmation button').length, 2);
  f.block.querySelector('.saved-addresses-confirmation button').click(); await tick();
  assert.equal(f.writes[0].operation, 'delete');
  assert.equal(f.block.querySelectorAll('.saved-addresses-row').length, 0);
});

test('shared form clears optional line and sends only changed complete delivery details once', async (t) => {
  const f = await ui(t);
  await f.edit();
  assert.equal(f.block.querySelector('[data-field-id="landmark"] input').value, '');
  f.input('addressLine2', ''); f.submit(); f.submit(); await tick();
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].patch.deliveryAddress.line2, '');
  assert.equal(Object.hasOwn(f.writes[0].patch, 'label'), false);
  assert.equal(f.block.querySelector('form').hidden, true);
});

test('dirty edits survive same-owner refresh; untouched delivery is never patched from an old baseline', async (t) => {
  const f = await ui(t);
  await f.edit(); f.input('savedAddressLabel', 'My custom draft');
  f.setRecords([{ ...saved(), deliveryAddress: { ...saved().deliveryAddress, line1: 'Fresh Synthetic Street' } }]);
  await f.controller.loadAddresses(); await tick();
  assert.equal(f.block.querySelector('[data-field-id="addressLine1"] input').value, 'Fresh Synthetic Street');
  assert.equal(f.block.querySelector('[data-field-id="savedAddressLabel"] input').value, 'My custom draft');
  f.submit(); await tick();
  assert.deepEqual(f.writes[0].patch, { label: 'My custom draft' });
});

test('rejected retains edits, authoritative retry unlocks changed-only submission', async (t) => {
  let attempts = 0;
  const f = await ui(t, {
    async updateAddress() {
      attempts += 1; throw new AccountServiceError('INVALID_REQUEST', 400);
    },
  });
  await f.edit(); f.input('savedAddressLabel', 'Retained draft'); f.submit(); await tick();
  assert.equal(f.block.querySelector('[data-field-id="savedAddressLabel"] input').value, 'Retained draft');
  assert.equal(f.block.querySelectorAll('.saved-addresses-row').length, 0);
  await f.retry(); f.submit(); await tick();
  assert.equal(attempts, 2);
});

test('uncertain creation demands explicit review and never infers or replays matching content', async (t) => {
  let writes = 0;
  const f = await ui(t, {
    async createAddress(input, request) {
      writes += 1; request.onDispatch();
      throw new AccountServiceError('ACCOUNT_NETWORK_ERROR', 0, true);
    },
  });
  f.block.querySelector('.saved-addresses-header button').click(); await tick();
  Object.entries({
    savedAddressLabel: 'New label',
    addressLine1: 'New Synthetic Street',
    postalCode: '01234',
  }).forEach(([id, value]) => f.input(id, value));
  const geography = [['country', 'US'], ['state', 'California'], ['city', 'San Francisco']];
  await geography.reduce(async (previous, [id, value]) => {
    await previous;
    const node = f.block.querySelector(`[data-field-id="${id}"] select`);
    node.value = value; node.dispatchEvent(new f.Event('change', { bubbles: true })); await tick();
  }, Promise.resolve());
  f.submit(); await tick(); f.submit(); await tick();
  assert.equal(writes, 1);
  assert.equal(f.block.querySelector('[type="submit"]').disabled, true);
  await f.retry();
  assert.equal(f.block.querySelector('form').hidden, true);
  assert.equal(writes, 1);
});

test('confirmed commit followed by refresh failure keeps success but no stale cards', async (t) => {
  let reads = 0;
  const f = await ui(t, {
    async addresses() {
      reads += 1;
      if (reads > 1) throw new AccountServiceError('ACCOUNT_NETWORK_ERROR');
      return [saved()];
    },
  });
  await f.edit(); f.input('savedAddressLabel', 'Confirmed label'); f.submit(); await tick();
  assert.match(f.block.querySelector('.saved-addresses-status').textContent, /was saved/);
  assert.equal(f.block.querySelectorAll('.saved-addresses-row').length, 0);
  assert.equal(f.block.querySelector('form').hidden, true);
});

test('identity loss, owner switch, pagehide and disconnect retire drafts and late editor completions', async (t) => {
  const f = await ui(t);
  await f.edit(); f.input('savedAddressLabel', 'Private draft');
  f.window.dispatchEvent(new f.Event('pagehide'));
  assert.equal(f.block.querySelector('[data-field-id="savedAddressLabel"]'), null);
  assert.equal(f.block.querySelectorAll('.saved-addresses-row').length, 0);
  f.window.dispatchEvent(new f.Event('pageshow')); await tick();
  await f.edit();
  f.identity.setIdentity('unavailable', 'initial');
  assert.equal(f.block.querySelector('[data-field-id="savedAddressLabel"]'), null);
  assert.equal(f.block.querySelectorAll('.saved-addresses-row').length, 0);
  const next = session(Date.now());
  f.identity.setIdentity('authenticated', 'restored', {
    ...next,
    customer: {
      ...next.customer, customerId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    },
  }); await tick();
  assert.equal(f.block.querySelector('form').hidden, true);
  f.block.remove(); await tick();
  assert.equal(f.block.children.length, 0);
});

test('late schema resolution after owner loss cannot mount or focus private editor fields', async (t) => {
  const gate = deferred();
  const f = await ui(t, {}, { loader: () => gate.promise });
  f.block.querySelector('.saved-addresses-header button').click();
  f.identity.setIdentity('anonymous', 'logout');
  gate.resolve(schema); await tick();
  assert.equal(f.block.querySelector('[data-field-id="savedAddressLabel"]'), null);
  assert.equal(f.block.querySelectorAll('.saved-addresses-row').length, 0);
});

test('native default changes use controller receipts, and address limit excludes additions', async (t) => {
  const f = await ui(t);
  f.setRecords([saved(), saved(1)]); await f.controller.loadAddresses(); await tick();
  const radios = f.block.querySelectorAll('input[type="radio"]');
  radios[1].checked = true; radios[1].dispatchEvent(new f.Event('change', { bubbles: true }));
  await tick();
  assert.equal(f.writes[0].operation, 'default');
  assert.equal(f.block.querySelectorAll('input[type="radio"]')[1].checked, true);
  f.setRecords(Array.from({ length: 20 }, (_, index) => saved(index)));
  await f.controller.loadAddresses(); await tick();
  assert.equal(f.block.querySelector('.saved-addresses-header button').disabled, true);
});

test('failed uncertain review preserves drafts and never unlocks or replays a write', async (t) => {
  let reads = 0;
  let writes = 0;
  const f = await ui(t, {
    async addresses() {
      reads += 1;
      if (reads > 1) throw new AccountServiceError('ACCOUNT_NETWORK_ERROR');
      return [saved()];
    },
    async updateAddress(id, patch, request) {
      writes += 1; request.onDispatch();
      throw new AccountServiceError('ACCOUNT_NETWORK_ERROR', 0, true);
    },
  });
  await f.edit(); f.input('savedAddressLabel', 'Uncertain private draft'); f.submit(); await tick();
  await f.retry(); f.submit(); await tick();
  assert.equal(writes, 1);
  assert.equal(f.block.querySelector('[type="submit"]').disabled, true);
  assert.equal(f.block.querySelector('[data-field-id="savedAddressLabel"] input').value, 'Uncertain private draft');
});

test('repeated decoration is idempotent and multiple instances have independent radio groups', async (t) => {
  const f = await ui(t);
  assert.equal(decorate(f.block), f.instance);
  const second = f.document.createElement('div');
  second.className = 'saved-addresses'; f.document.querySelector('main').append(second);
  const instance = decorate(second, {
    controller: f.controller,
    state: f.identity,
    navigation: { canAccess: () => true },
    loader: async () => schema,
  });
  t.after(() => instance.destroy()); await tick();
  assert.notEqual(
    second.querySelector('input[type="radio"]').name,
    f.block.querySelector('input[type="radio"]').name,
  );
  await f.edit(); f.input('savedAddressLabel', 'Private draft');
  f.block.querySelector('.saved-addresses-actions button').click();
  assert.equal(f.block.querySelector('[data-field-id="savedAddressLabel"]'), null);
  assert.equal(second.querySelectorAll('.saved-addresses-row').length, 1);
});

test('confirmed save followed by unavailable identity clears private data but keeps safe success', async (t) => {
  let reads = 0;
  const f = await ui(t, {
    async addresses() {
      reads += 1;
      if (reads > 1) throw new AccountServiceError('ACCOUNT_IDENTITY_CHANGED', 401);
      return [saved()];
    },
  }, {
    authentication: {
      async restoreSession() { throw new Error('Synthetic unavailable session.'); },
    },
  });
  await f.edit(); f.input('savedAddressLabel', 'Confirmed private label'); f.submit(); await tick();
  assert.equal(f.identity.getSnapshot().status, 'unavailable');
  assert.equal(f.block.querySelector('[data-field-id="savedAddressLabel"]'), null);
  assert.equal(f.block.querySelectorAll('.saved-addresses-row').length, 0);
  assert.match(f.block.querySelector('.saved-addresses-status').textContent, /was saved/);
});

test('pending mutations exclude duplicate submit and other address actions', async (t) => {
  const gate = deferred();
  let attempts = 0;
  const f = await ui(t, {
    async updateAddress(id, patch, request) {
      attempts += 1; request.onDispatch(); await gate.promise;
      return { ...saved(), ...patch };
    },
  });
  await f.edit(); f.input('savedAddressLabel', 'Pending label'); f.submit(); f.submit(); await tick();
  assert.equal(attempts, 1);
  assert.equal(f.block.querySelector('[type="submit"]').disabled, true);
  gate.resolve(); await tick();
  assert.equal(f.block.querySelector('form').hidden, true);
});
