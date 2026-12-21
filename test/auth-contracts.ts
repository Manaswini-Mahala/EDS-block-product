import createAuthService from '../scripts/services/auth-service.js';
import createAuthState from '../scripts/state/auth-state.js';
import { createAuthController } from '../scripts/controllers/auth-controller.js';
import { applicationEvents, APPLICATION_EVENTS } from '../scripts/events/application-events.js';
import type { AuthService, AuthSnapshot } from '../scripts/models/auth';
import type { AuthenticationMode, AuthenticationDisplay } from '../components/authentication-view/authentication-view.types';
import createAuthenticationView from '../components/authentication-view/authentication-view.js';
import { validateAuthForm } from '../scripts/forms/auth-validation.js';

const service: AuthService = createAuthService();
const state = createAuthState();
const snapshot: AuthSnapshot = state.getSnapshot();
const controller = createAuthController({ state, service });
void [snapshot, controller];
applicationEvents.publish(APPLICATION_EVENTS.AUTH_STATE_CHANGED, {
  revision: 1, status: 'authenticated', reason: 'login',
});
// @ts-expect-error Authentication payloads cannot carry customer identity.
applicationEvents.publish(APPLICATION_EVENTS.AUTH_STATE_CHANGED, { revision: 1, status: 'authenticated', reason: 'login', email: 'synthetic@example.test' });
// @ts-expect-error Invalid authentication status.
state.setIdentity('guest', 'restored');
// @ts-expect-error Client supplied identity is not a login input.
void service.login({ email: 'synthetic@example.test', password: 'Synthetic123', customerId: 'unverified' });
// @ts-expect-error Readonly state cannot be changed by consumers.
snapshot.status = 'authenticated';
const mode: AuthenticationMode = 'register';
void [mode, createAuthenticationView];
validateAuthForm('forgot-password', {});
validateAuthForm('reset-password', {});
// @ts-expect-error Unknown authored mode.
validateAuthForm('unsupported', {});
// @ts-expect-error Loading presentation is a boolean, not a transport status.
const invalidDisplay: AuthenticationDisplay = { pending: 'processing' };
void invalidDisplay;
