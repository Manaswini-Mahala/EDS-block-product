import customerHttp, { customerPaths, resolveCustomerHttpConfig } from './customer-http.js';

export const authStatuses = Object.freeze(['unknown', 'anonymous', 'authenticated', 'unavailable']);
export const authOperations = Object.freeze(['restore', 'register', 'login', 'rotate', 'logout', 'forgot', 'reset']);
export const authPhases = Object.freeze(['pending', 'succeeded', 'failed']);
export const authReasons = Object.freeze(['initial', 'restored', 'login', 'rotation', 'logout', 'expired', 'unavailable', 'reset']);
export const authErrorCodes = Object.freeze([
  'INVALID_REQUEST', 'INVALID_EMAIL', 'INVALID_PASSWORD', 'PASSWORD_MISMATCH',
  'INVALID_CUSTOMER_NAME', 'INVALID_RESET_TOKEN', 'INVALID_CREDENTIALS', 'INVALID_SESSION',
  'FORBIDDEN', 'NOT_FOUND', 'METHOD_NOT_ALLOWED', 'SESSION_ALREADY_ACTIVE',
  'REQUEST_TOO_LARGE', 'JSON_REQUIRED', 'RATE_LIMITED', 'AUTHENTICATION_UNAVAILABLE', 'INTERNAL_ERROR',
]);

const local = Object.freeze({
  ...customerHttp,
  prefix: customerPaths.auth,
  restorationIntervalMs: 30000,
});

/** @param {string} origin */
export function resolveAuthConfig(origin) {
  const selected = resolveCustomerHttpConfig(origin);
  return selected ? Object.freeze({ ...local, ...selected }) : null;
}

export default local;
