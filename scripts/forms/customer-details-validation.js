import { isRecord } from './validation.js';
import {
  customerIdentityLimits, deliveryAddressLimits, nationalMobilePatterns, postalCodePatterns,
} from '../config/customer-details.js';
import { accountPolicy } from '../config/account.js';
import { supportedCountryCodes } from '../config/countries.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** @param {unknown} value @param {readonly string[]} keys
 * @returns {value is Record<string, unknown>} */
export function exactCustomerObject(value, keys) {
  return isRecord(value) && Reflect.ownKeys(value).length === keys.length
    && keys.every((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
    });
}
/** @param {unknown} value @returns {value is string} */
export function isCustomerName(value) {
  return typeof value === 'string' && value.trim().length > 0
    && Array.from(value.trim().replace(/\s+/g, ' ')).length <= customerIdentityLimits.maximumNameLength
    && !/\p{Cc}/u.test(value);
}
/** @param {unknown} value @returns {value is string} */
export function isCustomerEmail(value) {
  if (typeof value !== 'string') return false;
  const email = value.trim().toLowerCase();
  const local = email.split('@')[0];
  return email.length <= customerIdentityLimits.maximumEmailLength && emailPattern.test(email)
    && local.length <= customerIdentityLimits.maximumEmailLocalLength
    && !local.startsWith('.') && !local.endsWith('.') && !local.includes('..');
}
/** @param {unknown} value @returns {value is number} */
export const isAccountTimestamp = (value) => typeof value === 'number'
  && Number.isSafeInteger(value) && value >= 0;
/** @param {unknown} value @returns {value is string} */
export const isAccountId = (value) => typeof value === 'string' && uuid.test(value);
/** @param {unknown} value @param {number} maximum @param {boolean} [empty]
 * @returns {value is string} */
function text(value, maximum, empty = false) {
  return typeof value === 'string' && value === value.trim() && (empty || value.length > 0)
    && value.length <= maximum && !/\p{Cc}/u.test(value);
}
/** Unrestricted two-letter countries preserve the existing payment contract.
 * @param {unknown} value
 * @returns {value is import('../models/customer-payment').Fulfillment['deliveryAddress']} */
export function isDeliveryAddress(value) {
  return exactCustomerObject(value, Object.keys(deliveryAddressLimits))
    && text(value.line1, deliveryAddressLimits.line1)
    && text(value.line2, deliveryAddressLimits.line2, true)
    && text(value.city, deliveryAddressLimits.city)
    && text(value.region, deliveryAddressLimits.region)
    && text(value.postalCode, deliveryAddressLimits.postalCode)
    && /^[A-Za-z0-9][A-Za-z0-9 -]{1,19}$/.test(value.postalCode)
    && text(value.countryCode, deliveryAddressLimits.countryCode) && /^[A-Z]{2}$/.test(value.countryCode);
}
/** @param {unknown} value
 * @returns {value is import('../models/account').AddressInput['deliveryAddress']} */
export function isSavedDeliveryAddress(value) {
  return isDeliveryAddress(value) && supportedCountryCodes.includes(value.countryCode)
    && postalCodePatterns[/** @type {keyof typeof postalCodePatterns} */ (value.countryCode)]
      .test(value.postalCode);
}
/** @param {unknown} value @returns {value is string | null} */
export function isProfileMobile(value) {
  return value === null || (typeof value === 'string'
    && ((value.startsWith('+91') && nationalMobilePatterns.IN.test(value.slice(3)))
      || (value.startsWith('+1') && nationalMobilePatterns.US.test(value.slice(2)))));
}
/** @param {unknown} value @param {number} now @returns {value is string | null} */
export function isDateOfBirth(value, now) {
  if (value === null) return true;
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
    && value >= accountPolicy.minimumDateOfBirth && time <= now;
}
/** @param {unknown} value @param {number} now
 * @returns {value is import('../models/account').AccountProfile} */
export function isAccountProfile(value, now) {
  return exactCustomerObject(value, [
    'customerId', 'fullName', 'email', 'createdAt', 'mobile', 'dateOfBirth',
  ])
    && isAccountId(value.customerId) && isCustomerName(value.fullName)
    && value.fullName === value.fullName.trim().replace(/\s+/g, ' ')
    && isCustomerEmail(value.email) && value.email === value.email.trim().toLowerCase()
    && isAccountTimestamp(value.createdAt) && isProfileMobile(value.mobile)
    && isDateOfBirth(value.dateOfBirth, now);
}
/** @param {unknown} value @returns {value is string} */
export function isAddressLabel(value) {
  return typeof value === 'string' && value.trim().length > 0
    && Array.from(value.trim().replace(/\s+/g, ' ')).length <= accountPolicy.maximumLabelLength
    && !/\p{Cc}/u.test(value);
}
/** @param {unknown} value @returns {value is import('../models/account').SavedAddress} */
export function isSavedAddress(value) {
  return exactCustomerObject(value, [
    'addressId', 'label', 'deliveryAddress', 'isDefault', 'createdAt', 'updatedAt',
  ])
    && isAccountId(value.addressId) && isAddressLabel(value.label)
    && value.label === value.label.trim().replace(/\s+/g, ' ')
    && isSavedDeliveryAddress(value.deliveryAddress)
    && typeof value.isDefault === 'boolean' && isAccountTimestamp(value.createdAt)
    && isAccountTimestamp(value.updatedAt) && value.updatedAt >= value.createdAt;
}
/** @param {unknown} value
 * @returns {value is readonly import('../models/account').SavedAddress[]} */
export function isSavedAddressList(value) {
  return Array.isArray(value) && value.length <= accountPolicy.maximumAddresses
    && Array.from(value).every(isSavedAddress)
    && new Set(value.map((address) => address.addressId)).size === value.length
    && value.filter((address) => address.isDefault).length === (value.length ? 1 : 0);
}
