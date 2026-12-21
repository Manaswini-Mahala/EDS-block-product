/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createLocalAuthentication } from '../../EDS-payment-backend/src/auth-composition.mjs';
import { openPocDatabase } from '../../EDS-payment-backend/src/poc-database.mjs';
import { readConfig } from '../../EDS-payment-backend/src/config.mjs';
import { createHealthServer } from '../../EDS-payment-backend/src/server.mjs';
import createAuthService from '../scripts/services/auth-service.js';
import createAuthState from '../scripts/state/auth-state.js';
import { createAuthController } from '../scripts/controllers/auth-controller.js';
import config from '../scripts/config/auth.js';
import { authFormPolicy } from '../scripts/config/auth-forms.js';
import { validateAuthForm } from '../scripts/forms/auth-validation.js';
import { customerPolicy, passwordPolicy } from '../../EDS-payment-backend/src/customer-config.mjs';
import { validateCustomerRegistration } from '../../EDS-payment-backend/src/customer-validation.mjs';

test('authentication form feedback matches authoritative backend policy', () => {
  assert.equal(authFormPolicy.minimumPasswordLength, passwordPolicy.minimumLength);
  assert.equal(authFormPolicy.maximumPasswordLength, passwordPolicy.maximumLength);
  assert.equal(authFormPolicy.maximumPasswordBytes, passwordPolicy.maximumBytes);
  assert.equal(authFormPolicy.maximumNameLength, customerPolicy.maximumNameLength);
  assert.equal(authFormPolicy.maximumEmailLength, customerPolicy.maximumEmailLength);
  assert.equal(authFormPolicy.maximumEmailLocalLength, customerPolicy.maximumEmailLocalLength);
  ['ValidPass123', 'short1A', 'missingupper123', 'MISSINGLOWER123', 'MissingNumber', `Ab1${'\ud83d\ude00'.repeat(253)}`, 'Ab1\ud800xxxx'].forEach((password) => {
    const input = {
      fullName: 'Synthetic Customer', email: 'synthetic@example.test', password, confirmPassword: password,
    };
    let accepted = true;
    try { validateCustomerRegistration(input); } catch { accepted = false; }
    assert.equal(validateAuthForm('register', input).valid, accepted);
  });
});

test('real HTTP foundation completes synthetic login/rotation/private reset/logout without commerce coupling', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'eds-auth-client-test-'));
  const db = openPocDatabase(join(directory, 'synthetic.sqlite'));
  const backend = createLocalAuthentication({ db });
  const serverConfig = readConfig({
    PAYMENT_MODE: 'mock',
    MOCKAPI_BASE_URL: 'https://api.mockapi.com',
    MOCKAPI_API_KEY: 'synthetic-client-only',
  });
  const server = createHealthServer(serverConfig, null, { customerHttp: backend.http });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const jar = new Map();
  const state = createAuthState();
  const service = createAuthService({
    configuration: { ...config, backendOrigin: `http://127.0.0.1:${server.address().port}` },
    origin: () => 'http://localhost:3000',
    fetchImpl(url, options) {
      return new Promise((resolve, reject) => {
        const headers = { ...options.headers, Host: 'localhost:3002', Origin: 'http://localhost:3000' };
        if (jar.size) headers.Cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
        const incoming = request(url, { method: options.method, headers }, (response) => {
          const chunks = [];
          response.on('data', (chunk) => chunks.push(chunk));
          response.once('error', reject);
          response.once('end', () => {
            (response.headers['set-cookie'] ?? []).forEach((cookie) => {
              const [pair] = cookie.split(';');
              const index = pair.indexOf('=');
              if (/;\s*Max-Age=0(?:;|$)/.test(cookie)) jar.delete(pair.slice(0, index));
              else jar.set(pair.slice(0, index), pair.slice(index + 1));
            });
            const outgoing = new Headers();
            response.rawHeaders.forEach((value, index) => {
              if (index % 2 === 0) outgoing.append(value, response.rawHeaders[index + 1]);
            });
            resolve(new Response(
              response.statusCode === 204 ? null : Buffer.concat(chunks),
              { status: response.statusCode, headers: outgoing },
            ));
          });
        });
        incoming.once('error', reject);
        const abort = () => incoming.destroy(new Error('Synthetic request cancelled.'));
        options.signal.addEventListener('abort', abort, { once: true });
        incoming.once('close', () => options.signal.removeEventListener('abort', abort));
        incoming.end(options.body);
      });
    },
  });
  const controller = createAuthController({ state, service });
  t.after(async () => {
    controller.dispose();
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
    backend.close();
    db.close();
    await rm(directory, { recursive: true, force: true });
  });
  const credentials = { email: 'synthetic-client@example.test', password: 'SyntheticPass123' };
  await controller.initialize();
  assert.equal(state.getSnapshot().status, 'anonymous');
  await controller.register({
    ...credentials,
    fullName: 'Synthetic Client',
    confirmPassword: credentials.password,
  });
  assert.equal(state.getSnapshot().status, 'anonymous');
  await controller.login({ ...credentials, rememberMe: true });
  assert.equal(state.getSnapshot().session.rememberMe, true);
  const { customerId } = state.getSnapshot().customer;
  await controller.rotateSession();
  await controller.requestPasswordReset({ email: credentials.email });
  const delivery = backend.delivery.takeForTest(credentials.email);
  assert.ok(delivery);
  const newPassword = 'UpdatedSynthetic123';
  await controller.resetPassword({
    token: delivery.token, newPassword, confirmPassword: newPassword,
  });
  assert.equal(state.getSnapshot().status, 'anonymous');
  await controller.login({ email: credentials.email, password: newPassword });
  assert.equal(state.getSnapshot().customer.customerId, customerId);
  await controller.logout();
  assert.equal(state.getSnapshot().status, 'anonymous');
  assert.equal(jar.size, 0);
});
