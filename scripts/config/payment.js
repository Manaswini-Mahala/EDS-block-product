/* eslint-env es2021 */
import customerHttp from './customer-http.js';
import { commerceLifecycleEnabled } from './commerce.js';

export const accountCartPaymentsEnabled = commerceLifecycleEnabled;

const local = Object.freeze({
  ...customerHttp,
  mode: 'mock',
  accountCartEnabled: accountCartPaymentsEnabled,
  timeoutMs: 45000,
  maximumBytes: 1048576,
});

/** @param {string} origin */
export function resolvePaymentConfig(origin) {
  if (local.allowedOrigins.includes(origin)) return local;
  return null;
}

export default local;
