import assert from 'node:assert/strict';
import test from 'node:test';
import connectContactPrefill, { contactPrefillUnavailable } from '../scripts/checkout/contact-prefill.js';
import {
  fixture, deferred, profile, tick,
} from './account-fixtures.mjs';
import { session } from './auth-fixtures.mjs';
import { AccountServiceError } from '../scripts/services/account-service.js';

function connect(t, account, options = {}) {
  const patches = [];
  const notices = [];
  let allowed = true;
  let notify = () => {};
  const dispose = connectContactPrefill({
    document: {},
    account: account.controller,
    identity: account.identity,
    commerce: {
      captureContactTarget: () => ({ isCurrent: () => true }),
      populateContactDetails: (patch) => { patches.push(patch); return 'applied'; },
    },
    navigation: {
      canAccess: () => allowed,
      subscribe(listener) { notify = listener; return () => { notify = () => {}; }; },
    },
    onStatus: (notice) => notices.push(notice),
    ...options,
  });
  t.after(dispose);
  return {
    patches,
    notices,
    dispose,
    allow(value) { allowed = value; notify(); },
  };
}

test('identity populates before a delayed profile; shared reads remain coalesced', async (t) => {
  const gate = deferred();
  let reads = 0;
  const account = fixture(t, {
    profile() { reads += 1; return gate.promise; },
  }, {}, Date.now());
  const first = connect(t, account);
  const second = connect(t, account);
  await tick();
  assert.equal(reads, 1);
  assert.equal(first.patches[0].firstName, 'Synthetic');
  assert.equal(first.patches[0].lastName, 'Customer');
  assert.equal(first.patches[0].mobile, undefined);
  gate.resolve({ ...profile(), mobile: '+919876543210' });
  await tick();
  assert.equal(first.patches.at(-1).mobile, '9876543210');
  assert.equal(second.patches.at(-1).dialCountry, 'IN');
  assert.equal(reads, 1);
});

test('profile failure is explicit while identity remains available for manual entry', async (t) => {
  const account = fixture(t, {
    async profile() { throw new AccountServiceError('ACCOUNT_NETWORK_ERROR'); },
  }, {}, Date.now());
  const setup = connect(t, account);
  await tick();
  assert.equal(setup.patches[0].email, 'synthetic@example.test');
  assert.equal(setup.notices.at(-1), contactPrefillUnavailable);
  assert.equal(account.controller.getSnapshot().profile.status, 'error');
});

test('logout, disposal and unavailable checkout admission suppress delayed profile writes', async (t) => {
  const gate = deferred();
  const account = fixture(t, { profile: () => gate.promise }, {}, Date.now());
  const setup = connect(t, account);
  await tick();
  setup.allow(false);
  const count = setup.patches.length;
  account.identity.setIdentity('anonymous', 'logout');
  gate.resolve({ ...profile(), mobile: '+14155552671' });
  await tick();
  assert.equal(setup.patches.length, count);
  setup.dispose();
  account.identity.setIdentity('authenticated', 'restored', session(Date.now()));
  await tick();
  assert.equal(setup.patches.length, count);
});

test('account switching never applies the retired customer profile', async (t) => {
  const gate = deferred();
  let reads = 0;
  const switched = {
    ...session(Date.now()),
    customer: {
      ...session(Date.now()).customer,
      customerId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      fullName: 'Other Customer',
    },
  };
  const account = fixture(t, {
    profile() {
      reads += 1;
      return reads === 1 ? gate.promise
        : Promise.resolve({ ...switched.customer, mobile: null, dateOfBirth: null });
    },
  }, {}, Date.now());
  const setup = connect(t, account);
  await tick();
  account.identity.setIdentity('authenticated', 'restored', switched);
  await tick();
  const count = setup.patches.length;
  gate.resolve({ ...profile(), mobile: '+919876543210' });
  await tick();
  assert.equal(setup.patches.length, count);
  assert.equal(setup.patches.at(-1).firstName, 'Other');
  assert.equal(setup.patches.at(-1).mobile, undefined);
});
