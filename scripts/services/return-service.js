import createCustomerHttpService, { CustomerHttpError } from './customer-http-service.js';
import { resolveAccountConfig } from '../config/account.js';
import { exactCustomerObject as exact, isAccountId } from '../forms/customer-details-validation.js';
import { freezeAccountData } from './account-service.js';
import { returnLimits, validateReturnPage } from '../config/returns.js';
import {
  validReturnEligibility, validEligibleReturnList, validReturnPreview, validReturnDetails,
  validReturnHistory, validReturnSubmission, validateReturnInput,
} from './return-validation.js';

export class ReturnServiceError extends Error {
  /** @param {string} code @param {number} [httpStatus] @param {boolean} [uncertain] @param
  * {number} [retryAfter] */
  constructor(code, httpStatus = 0, uncertain = false, retryAfter = 0) {
    super('Return request could not be completed.');
    this.name = 'ReturnServiceError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.uncertain = uncertain;
    this.retryAfter = retryAfter;
  }
}
/** @param {import('../models/returns').ReturnServiceOptions} [settings] @returns
* {import('../models/returns').ReturnService} */
export default function createReturnService({
  configuration, origin = () => window.location.origin, fetchImpl,
} = {}) {
  const transport = createCustomerHttpService({
    configuration: () => configuration ?? resolveAccountConfig(origin()),
    origin,
    ...(fetchImpl ? { fetchImpl } : {}),
  });
  /** @param {string} path @param {'GET'|'POST'} method @param {unknown} input
   * @param {import('../models/returns').ReturnRequestOptions} options @param {string} [key] */
  async function request(path, method, input, options, key) {
    if (!isAccountId(options.customerId) || !options.canDispatch()) throw new ReturnServiceError('RETURN_AUTHENTICATION_REQUIRED');
    try {
      const response = await transport.request(path, method, input, {
        ...options,
        maximumRequestBytes: returnLimits.maximumRequestBytes,
        maximumResponseBytes: returnLimits.maximumResponseBytes,
        canUseResponse: (owner) => owner === options.customerId && options.canDispatch(),
      }, key);
      if (!response.ok) {
        const code = exact(response.data, ['code']) && typeof response.data.code === 'string' && /^[A-Z][A-Z0-9_]{0,99}$/.test(response.data.code)
          ? response.data.code : 'RETURN_RESPONSE_INVALID';
        throw new ReturnServiceError(
          response.status === 401 ? 'INVALID_SESSION' : code,
          response.status,
          response.dispatchedMutation && (response.status >= 500 || code === 'IDEMPOTENCY_CONFLICT' || code === 'RETURN_RESPONSE_INVALID'),
          response.retryAfter,
        );
      }
      if (response.status !== 200 || !options.canDispatch()) throw new ReturnServiceError('RETURN_RESPONSE_INVALID', response.status, response.dispatchedMutation);
      return response.data;
    } catch (error) {
      if (!(error instanceof CustomerHttpError)) throw error;
      throw new ReturnServiceError(error.code, error.httpStatus, error.uncertain);
    }
  }
  /** @param {import('../models/returns').ReturnPage} page */
  const query = (page) => new URLSearchParams({
    page: String(page.page),
    pageSize: String(page.pageSize),
  });
  /** @param {import('../models/returns').ReturnPreview} value @param
  * {import('../models/returns').ReturnInput} input */
  const matches = (value, input) => value.orderId === input.orderId && value.items
    .length === input.items.length
    && value.items.every((item) => input.items.some((selected) => selected.lineId === item
      .lineId && selected.quantity === item.quantity));
  /** @type {import('../models/returns').ReturnService} */
  const service = {
    async eligibleOrders(input, options) {
      const page = validateReturnPage(input);
      const value = await request(`/v1/customer/returns/eligible-orders?${query(page)}`, 'GET', undefined, options);
      if (!validEligibleReturnList(value) || value.page !== page.page || value.pageSize !== page.pageSize) throw new ReturnServiceError('RETURN_RESPONSE_INVALID');
      return freezeAccountData(value);
    },
    async eligibleOrder(id, options) {
      if (!isAccountId(id)) throw new ReturnServiceError('INVALID_REQUEST');
      const value = await request(`/v1/customer/returns/eligible-orders/${id}`, 'GET', undefined, options);
      if (!validReturnEligibility(value) || value.orderId !== id) throw new ReturnServiceError('RETURN_RESPONSE_INVALID');
      return freezeAccountData(value);
    },
    async preview(input, options) {
      const selected = validateReturnInput(input, true);
      const body = {
        orderId: selected.orderId,
        items: selected.items.map(({
          lineId,
          quantity,
        }) => ({ lineId, quantity })),
      };
      const value = await request('/v1/customer/returns/preview', 'POST', body, options);
      if (!validReturnPreview(value) || !matches(value, selected)) throw new ReturnServiceError('RETURN_RESPONSE_INVALID');
      return freezeAccountData(value);
    },
    async submit(input, key, options) {
      if (!isAccountId(key)) throw new ReturnServiceError('INVALID_REQUEST');
      const selected = validateReturnInput(input);
      const value = await request('/v1/customer/returns', 'POST', selected, options, key);
      if (!validReturnDetails(value) || !matches(value, selected)
        || !value.items.every((item) => selected.items.some((original) => (
          original.lineId === item.lineId && original.reason === item.reason
            && original.comment === item.comment
        )))
        || value.attachments.length !== selected.attachments.length
        || !value.attachments.every((attachment, index) => (
          attachment.name === selected.attachments[index].name
            && attachment.kind === selected.attachments[index].kind
        ))) throw new ReturnServiceError('RETURN_RESPONSE_INVALID', 200, true);
      return freezeAccountData(value);
    },
    async history(input, options) {
      const page = validateReturnPage(input);
      const value = await request(`/v1/customer/returns?${query(page)}`, 'GET', undefined, options);
      if (!validReturnHistory(value) || value.page !== page.page || value.pageSize !== page.pageSize) throw new ReturnServiceError('RETURN_RESPONSE_INVALID');
      return freezeAccountData(value);
    },
    async detail(id, options) {
      if (!isAccountId(id)) throw new ReturnServiceError('INVALID_REQUEST');
      const value = await request(`/v1/customer/returns/${id}`, 'GET', undefined, options);
      if (!validReturnDetails(value) || value.returnId !== id) throw new ReturnServiceError('RETURN_RESPONSE_INVALID');
      return freezeAccountData(value);
    },
    async submission(key, options) {
      if (typeof key !== 'string' || !isAccountId(key.toLowerCase())) {
        throw new ReturnServiceError('INVALID_REQUEST');
      }
      const normalizedKey = key.toLowerCase();
      const value = await request(`/v1/customer/returns/submissions/${normalizedKey}`, 'GET', undefined, options);
      if (!validReturnSubmission(value) || value.idempotencyKey !== normalizedKey) {
        throw new ReturnServiceError('RETURN_RESPONSE_INVALID');
      }
      return freezeAccountData(value.return);
    },
    dispose: () => transport.dispose(),
  };
  return Object.freeze(service);
}
