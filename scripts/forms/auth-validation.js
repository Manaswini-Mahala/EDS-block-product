import { authFormPolicy as policy, authSchemas, authValidationLabels as labels } from '../config/auth-forms.js';
import { validateValues } from './validation.js';
import { isCustomerName, isCustomerEmail } from './customer-details-validation.js';

/** @param {string} password */
export function inspectPasswordRequirements(password) {
  return Object.freeze({
    length: Array.from(password).length >= policy.minimumPasswordLength,
    uppercase: /[A-Z]/.test(password),
    lowercase: /[a-z]/.test(password),
    number: /[0-9]/.test(password),
  });
}

/** @param {keyof typeof authSchemas} mode @param {import('../models/forms').FormValues} input
 * @returns {import('../models/forms').ValidationResult} */
export function validateAuthForm(mode, input) {
  const values = {
    ...input,
    ...(mode !== 'reset-password' ? {
      email: typeof input.email === 'string' ? input.email.trim().toLowerCase() : '',
    } : {}),
    ...(mode === 'register' ? {
      fullName: typeof input.fullName === 'string' ? input.fullName.trim().replace(/\s+/g, ' ') : '',
    } : {}),
  };
  const checked = validateValues(authSchemas[mode], values);
  const errors = { ...checked.errors };
  const email = String(values.email ?? '');
  if (email && !isCustomerEmail(email)) errors.email = labels.email;
  const passwordField = mode === 'reset-password' ? 'newPassword' : 'password';
  const password = typeof input[passwordField] === 'string' ? input[passwordField] : '';
  const requiresPolicy = mode === 'register' || mode === 'reset-password';
  const bounded = Array.from(password).length <= policy.maximumPasswordLength
    && new TextEncoder().encode(password).length <= policy.maximumPasswordBytes
    && !/[\uD800-\uDFFF]/u.test(password);
  if (password && (!bounded || (requiresPolicy
    && !Object.values(inspectPasswordRequirements(password)).every(Boolean)))) {
    errors[passwordField] = requiresPolicy
      ? labels.registrationPassword : labels.loginPassword;
  }
  if (mode === 'register') {
    if (values.fullName && !isCustomerName(input.fullName)) {
      errors.fullName = labels.name;
    }
  }
  if (requiresPolicy && input.confirmPassword && input.confirmPassword !== password) {
    errors.confirmPassword = labels.confirmation;
  }
  return Object.freeze({
    valid: Object.keys(errors).length === 0,
    errors: Object.freeze(errors),
    values: checked.values,
  });
}
