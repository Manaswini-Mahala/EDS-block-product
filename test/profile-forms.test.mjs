import assert from 'node:assert/strict';
import test from 'node:test';
import { profile } from './account-fixtures.mjs';
import { profileFormValues, changedProfilePatch, validateProfileForm } from '../scripts/forms/profile.js';
test('profile forms use changed-only canonical fields and explicit optional clearing', () => {
  const baseline = { ...profile(), mobile: '+12125550100' };
  const values = profileFormValues(baseline);
  assert.equal(changedProfilePatch(values, baseline), null);
  const patch = changedProfilePatch({ ...values, mobile: '', dateOfBirth: '', email: 'not-authority' }, baseline);
  assert.equal(JSON.stringify(patch), '{"mobile":null,"dateOfBirth":null}');
  assert.equal(changedProfilePatch({ ...values, mobile: '+1 (212) 555-0100' }, baseline), null);
});
test('shared name/contact/calendar rules reject invalid values without timezone conversion', () => {
  const values = profileFormValues(profile());
  for (const input of [{ fullName: '' }, { fullName: 'name\tcontrol' }, { mobile: '+441234567890' },
    { dateOfBirth: '2001-02-29' }, { dateOfBirth: '1899-12-31' }, { dateOfBirth: '2999-01-01' }]) {
    assert.equal(validateProfileForm({ ...values, ...input }).valid, false);
    assert.throws(() => changedProfilePatch({ ...values, ...input }, profile()), { code: 'INVALID_REQUEST' });
  }
  assert.equal(profileFormValues(profile()).dateOfBirth, '2000-02-29');
});
