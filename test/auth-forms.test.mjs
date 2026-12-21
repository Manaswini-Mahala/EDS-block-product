/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { authSchemas } from '../scripts/config/auth-forms.js';
import { normalizeConfiguration } from '../scripts/forms/schema.js';
import { validateValues } from '../scripts/forms/validation.js';
import { validateAuthForm } from '../scripts/forms/auth-validation.js';
import { buildAuthModeUrl, readAuthDestination, validateAuthDestination } from '../scripts/utils/auth-navigation.js';

const registration = {
  fullName: 'Synthetic Customer',
  email: 'synthetic@example.test',
  password: 'SyntheticPass123',
  confirmPassword: 'SyntheticPass123',
};

test('password schemas reject public defaults and preserve whitespace exactly', () => {
  assert.equal(authSchemas.login.fields[1].autocomplete, 'current-password');
  assert.equal(authSchemas.register.fields[2].autocomplete, 'new-password');
  assert.throws(() => normalizeConfiguration({
    ...authSchemas.login,
    fields: authSchemas.login.fields.map((field) => (field.type === 'password'
      ? { ...field, defaultValue: 'PublicPassword123' } : field)),
  }));
  const checked = validateValues(authSchemas.login, {
    email: 'synthetic@example.test', password: ' ', rememberMe: true,
  });
  assert.equal(checked.values.password, ' ');
  assert.equal(checked.valid, true);
});

test('authentication validation is mode-specific with exact confirmation and Unicode bounds', () => {
  assert.equal(validateAuthForm('login', { email: registration.email, password: 'x' }).valid, true);
  assert.equal(validateAuthForm('register', registration).valid, true);
  assert.equal(validateAuthForm('register', {
    ...registration, confirmPassword: `${registration.password} `,
  }).errors.confirmPassword, 'Passwords must match.');
  ['Ab1', 'AAAAAAAA1', 'aaaaaaaa1', 'Passwordonly', 'Ab1\ud800xxxx', `Ab1${'x'.repeat(254)}`].forEach((password) => {
    assert.ok(validateAuthForm('register', {
      ...registration, password, confirmPassword: password,
    }).errors.password);
  });
  const unicode = `Ab1${'\ud83d\ude00'.repeat(253)}`;
  assert.equal(validateAuthForm('register', {
    ...registration, password: unicode, confirmPassword: unicode,
  }).valid, true);
  const normalized = validateAuthForm('register', {
    ...registration, email: ' Synthetic@Example.Test ', fullName: ' Synthetic   Customer ',
  });
  assert.equal(normalized.values.email, registration.email);
  assert.equal(normalized.values.fullName, registration.fullName);
  assert.ok(validateAuthForm('register', { ...registration, fullName: 'Synthetic\nCustomer' }).errors.fullName);
  ['..name@example.test', 'name..two@example.test', 'name@localhost', 'name@-domain.test'].forEach((email) => {
    assert.ok(validateAuthForm('register', { ...registration, email }).errors.email);
  });
});

test('successful navigation defaults to root and preserves only implemented safe destinations', () => {
  const base = 'http://localhost:3000/login';
  assert.equal(readAuthDestination(base), '/');
  assert.equal(readAuthDestination(`${base}?returnTo=%2Flocal%2Fcart`), '/local/cart');
  assert.equal(readAuthDestination(`${base}?returnTo=/cart&returnTo=/local/cart`, '/local/'), '/local/');
  assert.equal(buildAuthModeUrl('register', '/local/cart', base), '/register?returnTo=%2Flocal%2Fcart');
  assert.equal(validateAuthDestination('/product?productId=synthetic&source=local', base), '/product?productId=synthetic&source=local');
  [
    '//external.test', 'https://external.test', '/login', '/register', '/reset-password',
    '/v1/customer/auth/session', '/checkout?token=private', '/local/cart?token=private', '/%5cexternal',
    '/local/cart#private', '/product?productId=synthetic&source=local&token=private',
  ].forEach((invalid) => assert.equal(validateAuthDestination(invalid, base), null));
});

test('Forgot and Reset reuse email and authoritative registration password policies', () => {
  assert.equal(validateAuthForm('forgot-password', { email: registration.email }).valid, true);
  assert.ok(validateAuthForm('forgot-password', { email: 'bad' }).errors.email);
  ['Ab1', 'AAAAAAAA1', 'aaaaaaaa1', 'Passwordonly', 'Ab1\ud800xxxx',
    registration.password, `Ab1${'\ud83d\ude00'.repeat(253)}`].forEach((password) => {
    const reset = validateAuthForm('reset-password', { newPassword: password, confirmPassword: password });
    const register = validateAuthForm('register', { ...registration, password, confirmPassword: password });
    assert.equal(reset.valid, register.valid);
    assert.equal(Object.hasOwn(reset.values, 'email'), false);
  });
  assert.ok(validateAuthForm('reset-password', {
    newPassword: registration.password, confirmPassword: `${registration.password} `,
  }).errors.confirmPassword);
});
