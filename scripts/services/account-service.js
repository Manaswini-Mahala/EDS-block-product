import { resolveAccountConfig, accountErrorCodes, accountPolicy } from '../config/account.js';
import { customerPaths } from '../config/customer-http.js';
import { isRecord } from '../forms/validation.js';
import createCustomerHttpService, { CustomerHttpError } from './customer-http-service.js';
import {
  exactCustomerObject as exact, isAccountId, isAccountProfile, isSavedAddress,
  isSavedAddressList, isCustomerName, isProfileMobile, isDateOfBirth, isAddressLabel,
  isSavedDeliveryAddress,
} from '../forms/customer-details-validation.js';

export class AccountServiceError extends Error {
  /** @param {string} code @param {number} [httpStatus]
   * @param {boolean} [uncertain] @param {number} [retryAfter] */
  constructor(code, httpStatus = 0, uncertain = false, retryAfter = 0) {
    super('Account request could not be completed.');
    this.name = 'AccountServiceError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.uncertain = uncertain;
    this.retryAfter = retryAfter;
  }
}
/** @template T @param {T} value @returns {T} */
export function freezeAccountData(value) {
  if (value && typeof value === 'object') Object.values(value).forEach(freezeAccountData);
  return Object.freeze(value);
}
/** @param {unknown} input @param {readonly string[]} allowed */
function patchShape(input, allowed) {
  if (!isRecord(input) || !exact(input, Reflect.ownKeys(input).filter((key) => typeof key === 'string'))
    || !Object.keys(input).length || Object.keys(input).some((key) => !allowed.includes(key))) {
    throw new AccountServiceError('INVALID_REQUEST');
  }
  return input;
}
/** @param {unknown} input @param {number} [now]
 * @returns {import('../models/account').ProfilePatch} */
export function validateProfilePatch(input, now = Date.now()) {
  const value = patchShape(input, ['fullName', 'mobile', 'dateOfBirth']);
  if ((Object.hasOwn(value, 'fullName') && !isCustomerName(value.fullName))
    || (Object.hasOwn(value, 'mobile') && !isProfileMobile(value.mobile))
    || (Object.hasOwn(value, 'dateOfBirth') && !isDateOfBirth(value.dateOfBirth, now))) {
    throw new AccountServiceError('INVALID_REQUEST');
  }
  return {
    ...(typeof value.fullName === 'string' ? { fullName: value.fullName.trim().replace(/\s+/g, ' ') } : {}),
    ...(Object.hasOwn(value, 'mobile') && isProfileMobile(value.mobile) ? { mobile: value.mobile } : {}),
    ...(Object.hasOwn(value, 'dateOfBirth') && isDateOfBirth(value.dateOfBirth, now)
      ? { dateOfBirth: value.dateOfBirth } : {}),
  };
}
/** @param {unknown} input @param {boolean} [complete]
 * @returns {import('../models/account').AddressPatch} */
export function validateAddressPatch(input, complete = false) {
  const value = patchShape(input, ['label', 'deliveryAddress']);
  if ((complete && (!Object.hasOwn(value, 'label') || !Object.hasOwn(value, 'deliveryAddress')))
    || (Object.hasOwn(value, 'label') && !isAddressLabel(value.label))
    || (Object.hasOwn(value, 'deliveryAddress') && !isSavedDeliveryAddress(value.deliveryAddress))) {
    throw new AccountServiceError('INVALID_REQUEST');
  }
  return {
    ...(typeof value.label === 'string' ? { label: value.label.trim().replace(/\s+/g, ' ') } : {}),
    ...(isSavedDeliveryAddress(value.deliveryAddress)
      ? { deliveryAddress: { ...value.deliveryAddress } } : {}),
  };
}

/** @param {{fetchImpl?: typeof fetch,
 * configuration?: import('../models/customer-http').CustomerHttpConfiguration,
 * origin?: () => string, now?: () => number}} [settings]
 * @returns {import('../models/account').AccountService} */
export default function createAccountService({
  fetchImpl = (...args) => fetch(...args), configuration,
  origin = () => window.location.origin, now = Date.now,
} = {}) {
  const transport = createCustomerHttpService({
    fetchImpl,
    origin,
    configuration: () => configuration ?? resolveAccountConfig(origin()),
  });
  /** @param {string} path @param {import('../models/customer-http').CustomerHttpMethod} method
   * @param {unknown} input @param {import('../models/account').AccountRequestOptions} options */
  async function send(path, method, input, options) {
    if (!isAccountId(options.customerId) || !options.canDispatch?.()) {
      throw new AccountServiceError('ACCOUNT_AUTHENTICATION_REQUIRED');
    }
    if (input !== undefined) {
      const bytes = new TextEncoder().encode(JSON.stringify(input)).length;
      if (bytes > accountPolicy.maximumRequestBytes) throw new AccountServiceError('INVALID_REQUEST');
    }
    let ownerMismatch = false;
    try {
      const response = await transport.request(path, method, input, {
        ...options,
        canUseResponse(owner) {
          ownerMismatch = owner !== options.customerId;
          return !ownerMismatch && options.canDispatch?.() === true;
        },
      });
      if (!options.canDispatch?.()) throw new AccountServiceError('ACCOUNT_SUPERSEDED', 0, response.dispatchedMutation);
      if (!response.ok) {
        const code = exact(response.data, ['code']) && typeof response.data.code === 'string'
          && accountErrorCodes.includes(response.data.code) ? response.data.code : 'ACCOUNT_RESPONSE_INVALID';
        throw new AccountServiceError(
          code,
          response.status,
          response.dispatchedMutation && (response.status === 401 || response.status >= 500
            || code === 'ACCOUNT_RESPONSE_INVALID'),
          response.retryAfter,
        );
      }
      return response;
    } catch (error) {
      if (!(error instanceof CustomerHttpError)) throw error;
      throw new AccountServiceError(ownerMismatch ? 'ACCOUNT_IDENTITY_CHANGED'
        : error.code.replace('CUSTOMER_', 'ACCOUNT_'), error.httpStatus, error.uncertain);
    }
  }
  /** @param {unknown} value */
  function id(value) {
    if (!isAccountId(value)) throw new AccountServiceError('INVALID_REQUEST');
    return value;
  }
  /** @param {import('../models/customer-http').CustomerHttpResponse} response
   * @param {number} status
   * @param {'profile'|'address'|'addresses'} key */
  function decode(response, status, key) {
    if (response.status !== status || !exact(response.data, [key])) {
      throw new AccountServiceError(
        'ACCOUNT_RESPONSE_INVALID',
        response.status,
        response.dispatchedMutation,
      );
    }
    return response.data[key];
  }
  /** @param {import('../models/customer-http').CustomerHttpResponse} response
   * @param {number} status
   * @param {import('../models/account').AccountRequestOptions} options */
  function profile(response, status, options) {
    const value = decode(response, status, 'profile');
    if (!isAccountProfile(value, now()) || value.customerId !== options.customerId) {
      throw new AccountServiceError(
        'ACCOUNT_RESPONSE_INVALID',
        response.status,
        response.dispatchedMutation,
      );
    }
    return freezeAccountData({ ...value });
  }
  /** @param {import('../models/customer-http').CustomerHttpResponse} response
   * @param {number} status */
  function address(response, status) {
    const value = decode(response, status, 'address');
    if (!isSavedAddress(value)) {
      throw new AccountServiceError(
        'ACCOUNT_RESPONSE_INVALID',
        response.status,
        response.dispatchedMutation,
      );
    }
    return freezeAccountData({ ...value, deliveryAddress: { ...value.deliveryAddress } });
  }
  /** @type {import('../models/account').AccountService} */
  const service = {
    async profile(options) {
      return profile(await send(customerPaths.profile, 'GET', undefined, options), 200, options);
    },
    async updateProfile(input, options) {
      return profile(await send(customerPaths.profile, 'PATCH', validateProfilePatch(input, now()), options), 200, options);
    },
    async addresses(options) {
      const response = await send(customerPaths.addresses, 'GET', undefined, options);
      const value = decode(response, 200, 'addresses');
      if (!isSavedAddressList(value)) {
        throw new AccountServiceError(
          'ACCOUNT_RESPONSE_INVALID',
          response.status,
          response.dispatchedMutation,
        );
      }
      return freezeAccountData(value.map((entry) => ({
        ...entry, deliveryAddress: { ...entry.deliveryAddress },
      })));
    },
    async createAddress(input, options) {
      return address(await send(customerPaths.addresses, 'POST', validateAddressPatch(input, true), options), 201);
    },
    async updateAddress(addressId, input, options) {
      return address(await send(
        `${customerPaths.addresses}/${id(addressId)}`,
        'PATCH',
        validateAddressPatch(input),
        options,
      ), 200);
    },
    async deleteAddress(addressId, options) {
      const response = await send(`${customerPaths.addresses}/${id(addressId)}`, 'DELETE', undefined, options);
      if (response.status !== 204 || response.data !== undefined) {
        throw new AccountServiceError('ACCOUNT_RESPONSE_INVALID', response.status, true);
      }
    },
    async setDefault(addressId, options) {
      return address(await send(`${customerPaths.addresses}/${id(addressId)}/default`, 'PUT', undefined, options), 200);
    },
    dispose: transport.dispose,
  };
  return Object.freeze(service);
}
