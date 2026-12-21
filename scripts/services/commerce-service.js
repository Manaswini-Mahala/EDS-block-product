import {
  resolveCommerceConfig, commercePolicy, commerceErrorCodes, commerceRetryableCodes, commerceKinds,
} from '../config/commerce.js';
import { customerPaths } from '../config/customer-http.js';
import { isProductSource } from '../config/product-sources.js';
import { exactCustomerObject as exact } from '../forms/customer-details-validation.js';
import { isRecord } from '../forms/validation.js';
import createCustomerHttpService, { CustomerHttpError } from './customer-http-service.js';
import {
  CommerceValidationError, validateCommerceId, validateCartInput, validateQuantityInput,
  validateWishlistInput, validateGuestCartMergeInput, validateCommerceSnapshot,
  validateCommerceReceipt, readCommerceRevisionTag, validateCommandReceipt,
} from './commerce-validation.js';
import { deepFreeze } from './product-service.js';

export {
  validateCartInput, validateQuantityInput, validateWishlistInput, validateGuestCartMergeInput,
  validateCommerceSnapshot, validateCommerceReceipt,
} from './commerce-validation.js';

export class CommerceServiceError extends Error {
  /** @param {string} code @param {number} [httpStatus]
   * @param {boolean} [uncertain] @param {number} [retryAfter] */
  constructor(code, httpStatus = 0, uncertain = false, retryAfter = 0) {
    super('Commerce request could not be completed.');
    this.name = 'CommerceServiceError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.uncertain = uncertain;
    this.retryAfter = retryAfter;
    this.retryable = commerceRetryableCodes.includes(code);
  }
}
/** @template T @param {() => T} work */
function validatedInput(work) {
  try { return work(); } catch (error) {
    if (!(error instanceof CommerceValidationError)) throw error;
    throw new CommerceServiceError(error.code);
  }
}
/** @param {number} status @param {unknown} data */
function privateError(status, data) {
  return status === 409 && isRecord(data) && (
    data.code === 'COMMERCE_CONFLICT' || data.code === 'COMMERCE_REVISION_CONFLICT'
    || ['operationId', 'revision', 'conflicts', 'warnings'].some((key) => Object.hasOwn(data, key))
  );
}
/** @param {import('../models/commerce').CustomerCommerceRequestOptions} options
 * @param {number} [status] @param {boolean} [uncertain] */
function assertAccess(options, status = 0, uncertain = false) {
  if (!options || typeof options.canDispatch !== 'function' || options.canDispatch() !== true) {
    throw new CommerceServiceError('COMMERCE_SUPERSEDED', status, uncertain);
  }
}
/** @param {import('../models/commerce').CustomerCommerceServiceSettings} [settings]
 * @returns {import('../models/commerce').CustomerCommerceService} */
export default function createCommerceService({
  fetchImpl = (...args) => fetch(...args), configuration,
  origin = () => window.location.origin,
} = {}) {
  const transport = createCustomerHttpService({
    fetchImpl, origin, configuration: () => configuration ?? resolveCommerceConfig(origin()),
  });
  /** @param {import('../models/product').ProductSource} source */
  function basePath(source) {
    if (!isProductSource(source)) throw new CommerceServiceError('INVALID_REQUEST');
    return `${customerPaths.commerce}/${source}`;
  }
  /** @param {string} path @param {import('../models/customer-http').CustomerHttpMethod} method
   * @param {unknown} body
   * @param {import('../models/commerce').CustomerCommerceRequestOptions} options
   * @param {string} [operationId] @param {string} [ifMatch] @param {boolean} [merge] */
  async function send(path, method, body, options, operationId, ifMatch, merge = false) {
    assertAccess(options);
    const customerId = validatedInput(() => validateCommerceId(options.customerId));
    let ownerMismatch = false;
    try {
      const response = await transport.request(path, method, body, {
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        ...(options.onDispatch === undefined ? {} : { onDispatch: options.onDispatch }),
        canDispatch: options.canDispatch,
        canUseResponse(owner) {
          ownerMismatch = owner !== customerId;
          return !ownerMismatch && options.canDispatch() === true;
        },
        requiresOwnerOnError: privateError,
        maximumRequestBytes: merge
          ? commercePolicy.maximumMergeBytes : commercePolicy.maximumMutationBytes,
        maximumResponseBytes: commercePolicy.maximumResponseBytes,
        ...(ifMatch === undefined ? {} : { ifMatch }),
      }, operationId);
      assertAccess(options, response.status, response.dispatchedMutation);
      if (!response.ok && !privateError(response.status, response.data)) {
        if (!exact(response.data, ['code']) || typeof response.data.code !== 'string'
          || !commerceErrorCodes.includes(response.data.code)) {
          throw new CommerceServiceError('COMMERCE_RESPONSE_INVALID', response.status, response.dispatchedMutation);
        }
        // Final session verification can fail after a durable mutation has committed.
        const uncertain = response.dispatchedMutation
          && (response.status >= 500 || response.status === 401);
        throw new CommerceServiceError(
          response.data.code,
          response.status,
          uncertain,
          response.retryAfter,
        );
      }
      if (response.ownerCustomerId !== customerId) {
        throw new CommerceServiceError('COMMERCE_IDENTITY_CHANGED', response.status, response.dispatchedMutation);
      }
      return response;
    } catch (error) {
      if (!(error instanceof CustomerHttpError)) throw error;
      const codes = {
        CUSTOMER_DISABLED: 'COMMERCE_DISABLED',
        CUSTOMER_CONFIGURATION_INVALID: 'COMMERCE_CONFIGURATION_INVALID',
        CUSTOMER_TIMEOUT: 'COMMERCE_TIMEOUT',
        CUSTOMER_CANCELLED: 'COMMERCE_CANCELLED',
        CUSTOMER_SUPERSEDED: 'COMMERCE_SUPERSEDED',
        CUSTOMER_RESPONSE_INVALID: 'COMMERCE_RESPONSE_INVALID',
        CUSTOMER_REQUEST_TOO_LARGE: 'REQUEST_TOO_LARGE',
        CUSTOMER_REQUEST_INVALID: 'INVALID_REQUEST',
      };
      const code = ownerMismatch ? 'COMMERCE_IDENTITY_CHANGED'
        : Object.getOwnPropertyDescriptor(codes, error.code)?.value ?? 'COMMERCE_UNAVAILABLE';
      throw new CommerceServiceError(code, error.httpStatus, error.uncertain);
    }
  }
  /** @template T @param {import('../models/customer-http').CustomerHttpResponse} response
   * @param {() => T} work */
  function validatedResponse(response, work) {
    try { return work(); } catch (error) {
      if (!(error instanceof CommerceValidationError)) throw error;
      throw new CommerceServiceError('COMMERCE_RESPONSE_INVALID', response.status, response.dispatchedMutation);
    }
  }
  /** @param {import('../models/customer-http').CustomerHttpResponse} response
   * @param {import('../models/product').ProductSource} source @param {string} operationId
   * @param {import('../models/commerce').CustomerCommerceKind} [kind] @param {boolean} [lookup]
   * @returns {import('../models/commerce').CustomerCommerceResult} */
  function result(response, source, operationId, kind, lookup = false) {
    return validatedResponse(response, () => {
      const revision = readCommerceRevisionTag(response.etag, source);
      if (lookup && response.status !== 200) throw new CommerceValidationError('COMMERCE_RESPONSE_INVALID');
      const receipt = validateCommerceReceipt(lookup ? response.data : {
        status: response.status, revision, body: response.status === 204 ? null : response.data,
      }, operationId, kind);
      if (receipt.revision !== revision) throw new CommerceValidationError('COMMERCE_RESPONSE_INVALID');
      if (receipt.status === 409) {
        return deepFreeze({
          ...receipt, source, operationId, outcome: /** @type {const} */ ('rejected'),
        });
      }
      return deepFreeze({
        ...receipt, source, operationId, outcome: /** @type {const} */ ('committed'),
      });
    });
  }
  /** @param {import('../models/product').ProductSource} source @param {string} suffix
   * @param {import('../models/customer-http').CustomerHttpMethod} method
   * @param {unknown} body @param {import('../models/commerce').CustomerCommerceKind} kind
   * @param {import('../models/commerce').CustomerCommerceMutationOptions} options */
  async function mutate(source, suffix, method, body, kind, options) {
    assertAccess(options);
    const path = basePath(source) + suffix;
    const operationId = validatedInput(() => validateCommerceId(options.operationId));
    if (!Number.isSafeInteger(options.revision) || options.revision < 0) {
      throw new CommerceServiceError('INVALID_REQUEST');
    }
    const response = await send(
      path,
      method,
      body,
      options,
      operationId,
      `"commerce-${source}-${options.revision}"`,
    );
    const receipt = result(response, source, operationId, kind);
    return validatedResponse(response, () => {
      if (receipt.status === 409) {
        if (receipt.body.code === 'COMMERCE_CONFLICT' && receipt.revision !== options.revision) {
          throw new CommerceValidationError('COMMERCE_RESPONSE_INVALID');
        }
        return receipt;
      }
      const revisionChange = receipt.revision - options.revision;
      if (revisionChange < 0 || revisionChange > 1
        || (receipt.status === 204 && revisionChange !== 1)) {
        throw new CommerceValidationError('COMMERCE_RESPONSE_INVALID');
      }
      if (receipt.status !== 200 && receipt.status !== 201) return receipt;
      /** @type {import('../models/commerce').CommerceMutationCommand} */
      let command;
      if (kind === 'cart-add') command = { kind, input: validateCartInput(body) };
      else if (kind === 'cart-update') {
        command = { kind, entryId: suffix.split('/')[2], input: validateQuantityInput(body) };
      } else if (kind === 'wishlist-add') command = { kind, input: validateWishlistInput(body) };
      else if (kind !== 'merge') command = { kind, entryId: suffix.split('/')[2] };
      else throw new CommerceValidationError('COMMERCE_RESPONSE_INVALID');
      return validateCommandReceipt(command, receipt, operationId, source, options.revision);
    });
  }
  const entryId = (/** @type {string} */ value) => validatedInput(() => validateCommerceId(value));
  /** @type {import('../models/commerce').CustomerCommerceService} */
  const service = {
    async readSnapshot(source, options) {
      const response = await send(basePath(source), 'GET', undefined, options);
      return validatedResponse(response, () => {
        if (response.status !== 200) throw new CommerceValidationError('COMMERCE_RESPONSE_INVALID');
        const snapshot = validateCommerceSnapshot(response.data, source);
        if (snapshot.revision !== readCommerceRevisionTag(response.etag, source)) {
          throw new CommerceValidationError('COMMERCE_RESPONSE_INVALID');
        }
        return snapshot;
      });
    },
    async addCartEntry(source, input, options) {
      return mutate(source, '/cart', 'POST', validatedInput(() => validateCartInput(input)), 'cart-add', options);
    },
    async updateCartEntry(source, id, input, options) {
      return mutate(
        source,
        `/cart/${entryId(id)}`,
        'PATCH',
        validatedInput(() => validateQuantityInput(input)),
        'cart-update',
        options,
      );
    },
    async removeCartEntry(source, id, options) {
      return mutate(source, `/cart/${entryId(id)}`, 'DELETE', undefined, 'cart-remove', options);
    },
    async addWishlistEntry(source, input, options) {
      return mutate(
        source,
        '/wishlist',
        'POST',
        validatedInput(() => validateWishlistInput(input)),
        'wishlist-add',
        options,
      );
    },
    async removeWishlistEntry(source, id, options) {
      return mutate(source, `/wishlist/${entryId(id)}`, 'DELETE', undefined, 'wishlist-remove', options);
    },
    async saveCartEntry(source, id, options) {
      return mutate(source, `/cart/${entryId(id)}/save-for-later`, 'POST', undefined, 'save', options);
    },
    async restoreSavedEntry(source, id, options) {
      return mutate(source, `/saved-for-later/${entryId(id)}/restore`, 'POST', undefined, 'restore', options);
    },
    async removeSavedEntry(source, id, options) {
      return mutate(source, `/saved-for-later/${entryId(id)}`, 'DELETE', undefined, 'saved-remove', options);
    },
    async mergeGuestCart(source, input, options) {
      assertAccess(options);
      if (Object.hasOwn(options, 'revision')) throw new CommerceServiceError('INVALID_REQUEST');
      const body = validatedInput(() => validateGuestCartMergeInput(input));
      const operationId = entryId(options.operationId);
      const response = await send(
        `${basePath(source)}/guest-cart-merges`,
        'POST',
        body,
        options,
        operationId,
        undefined,
        true,
      );
      const receipt = result(response, source, operationId, 'merge');
      return validatedResponse(response, () => {
        if (receipt.status !== 200) return receipt;
        return validateCommandReceipt(
          { kind: 'merge', input: body },
          receipt,
          operationId,
          source,
          null,
        );
      });
    },
    async getOperation(source, id, options) {
      assertAccess(options);
      if (options.kind !== undefined && !commerceKinds.includes(options.kind)) {
        throw new CommerceServiceError('INVALID_REQUEST');
      }
      const operationId = entryId(id);
      return result(await send(
        `${basePath(source)}/operations/${operationId}`,
        'GET',
        undefined,
        options,
      ), source, operationId, options.kind, true);
    },
    dispose: transport.dispose,
  };
  return Object.freeze(service);
}
