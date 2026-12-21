import customerHttp, { resolveCustomerHttpConfig } from './customer-http.js';

export const accountPolicy = Object.freeze({
  maximumAddresses: 20,
  maximumLabelLength: 40,
  maximumRequestBytes: 16384,
  minimumDateOfBirth: '1900-01-01',
});
export const accountErrorCodes = Object.freeze([
  'INVALID_REQUEST', 'INVALID_CUSTOMER_NAME', 'INVALID_EMAIL', 'INVALID_MOBILE',
  'INVALID_DATE_OF_BIRTH', 'INVALID_ADDRESS', 'INVALID_JSON', 'INVALID_SESSION',
  'FORBIDDEN', 'NOT_FOUND', 'METHOD_NOT_ALLOWED', 'REQUEST_TOO_LARGE', 'JSON_REQUIRED',
  'ADDRESS_LIMIT_REACHED', 'RATE_LIMITED', 'INTERNAL_ERROR', 'ACCOUNT_STORAGE_UNAVAILABLE',
  'ACCOUNT_STORAGE_INVALID', 'ACCOUNT_RESPONSE_TOO_LARGE', 'ACCOUNT_CLOCK_UNAVAILABLE',
  'CUSTOMER_STORAGE_UNAVAILABLE', 'SESSION_STORAGE_UNAVAILABLE', 'SESSION_CLOCK_UNAVAILABLE',
  'CUSTOMER_ADDRESS_INVARIANT_INVALID', 'AUTH_CONTEXT_UNAVAILABLE', 'AUTH_CONTEXT_CAPACITY',
  'AUTH_CHALLENGE_CAPACITY', 'AUTH_REQUEST_CAPACITY', 'AUTH_LIMITER_UNAVAILABLE', 'AUTH_LIMITER_CAPACITY',
]);
const local = Object.freeze({ ...customerHttp, maximumBytes: 65536 });
/** @param {string} origin */
export function resolveAccountConfig(origin) {
  const selected = resolveCustomerHttpConfig(origin);
  return selected ? Object.freeze({ ...selected, maximumBytes: local.maximumBytes }) : null;
}
export default local;
