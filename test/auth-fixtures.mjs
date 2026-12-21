import { AuthServiceError } from '../scripts/services/auth-service.js';
import createAuthState from '../scripts/state/auth-state.js';
import { createAuthController } from '../scripts/controllers/auth-controller.js';

export const customerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export function session(now = 1000) {
  return {
    authenticated: true,
    customer: {
      customerId, fullName: 'Synthetic Customer', email: 'synthetic@example.test', createdAt: 0,
    },
    session: {
      rememberMe: false,
      createdAt: 1000,
      lastSeenAt: now,
      idleExpiresAt: now + 60000,
      absoluteExpiresAt: now + 120000,
    },
  };
}

export function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

export function fixture(t, overrides = {}, options = {}) {
  const calls = [];
  const service = {
    async register() { calls.push('register'); return { accepted: true }; },
    async login() { calls.push('login'); return session(); },
    async restoreSession() { calls.push('restore'); throw new AuthServiceError('INVALID_SESSION', 401); },
    async rotateSession() { calls.push('rotate'); return session(); },
    async logout() { calls.push('logout'); },
    async requestPasswordReset() { calls.push('forgot'); return { accepted: true }; },
    async resetPassword() { calls.push('reset'); return { reset: true }; },
    dispose() {},
    ...overrides,
  };
  const state = createAuthState();
  const controller = createAuthController({
    state, service, now: () => 1000, ...options,
  });
  t.after(() => controller.dispose());
  return { calls, controller, state };
}
