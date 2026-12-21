/* eslint-env es2021 */
import customerHttp, { resolveCustomerHttpConfig } from './customer-http.js';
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
  const selected = resolveCustomerHttpConfig(origin);
  return selected ? Object.freeze({
    ...selected,
    mode: local.mode,
    accountCartEnabled: true,
    timeoutMs: local.timeoutMs,
    maximumBytes: local.maximumBytes,
  }) : null;
}

export default local;
