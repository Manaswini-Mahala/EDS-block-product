import { isCustomerName, isProfileMobile, isDateOfBirth } from './customer-details-validation.js';
import { validateProfilePatch, AccountServiceError } from '../services/account-service.js';
import { profileLabels } from '../config/profile-forms.js';

/** @param {import('../models/account').AccountProfile} profile */
export function profileFormValues(profile) {
  return Object.freeze({
    fullName: profile.fullName,
    email: profile.email,
    mobile: profile.mobile ?? '',
    dateOfBirth: profile.dateOfBirth ?? '',
  });
}
/** @param {import('../models/forms').FormValues} values */
function editable(values) {
  return {
    fullName: typeof values.fullName === 'string' ? values.fullName.trim().replace(/\s+/g, ' ') : '',
    mobile: typeof values.mobile === 'string'
      ? values.mobile.trim().replace(/[\s()-]/g, '') || null : null,
    dateOfBirth: typeof values.dateOfBirth === 'string' ? values.dateOfBirth || null : null,
  };
}
/** @param {import('../models/forms').FormValues} values @param {number} [now]
 * @param {typeof profileLabels | Record<string, string>} [labels] */
export function validateProfileForm(values, now = Date.now(), labels = profileLabels) {
  const value = editable(values);
  /** @type {Record<string, string>} */
  const errors = {};
  if (!isCustomerName(values.fullName)) errors.fullName = labels.invalidName;
  if (typeof values.mobile !== 'string' || !isProfileMobile(value.mobile)) {
    errors.mobile = labels.invalidMobile;
  }
  if (typeof values.dateOfBirth !== 'string' || !isDateOfBirth(value.dateOfBirth, now)) {
    errors.dateOfBirth = labels.invalidDate;
  }
  return Object.freeze({ valid: !Object.keys(errors).length, errors: Object.freeze(errors) });
}
/** @param {import('../models/forms').FormValues} values
 * @param {import('../models/account').AccountProfile} baseline @param {number} [now]
 * @returns {import('../models/account').ProfilePatch | null} */
export function changedProfilePatch(values, baseline, now = Date.now()) {
  if (!validateProfileForm(values, now).valid) throw new AccountServiceError('INVALID_REQUEST');
  const next = editable(values);
  /** @type {import('../models/account').ProfilePatch} */
  const patch = {
    ...(next.fullName !== baseline.fullName ? { fullName: next.fullName } : {}),
    ...(next.mobile !== baseline.mobile ? { mobile: next.mobile } : {}),
    ...(next.dateOfBirth !== baseline.dateOfBirth ? { dateOfBirth: next.dateOfBirth } : {}),
  };
  return Object.keys(patch).length ? validateProfilePatch(patch, now) : null;
}
