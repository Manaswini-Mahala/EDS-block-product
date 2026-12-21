import { resolveAccountConfig } from '../config/account.js';
import { validateOrderQuery, orderPolicy, isDeliveryStatus } from '../config/orders.js';
import { validCustomerOrder } from './payment-service.js';
import { exactCustomerObject as exact, isAccountId } from '../forms/customer-details-validation.js';
import { freezeAccountData } from './account-service.js';
import createCustomerHttpService, { CustomerHttpError } from './customer-http-service.js';
import { validOrderReturnInfo, validOrderReturnSummary } from './return-validation.js';

export class OrderServiceError extends Error {
  /** @param {string} code @param {number} [httpStatus] */
  constructor(code, httpStatus = 0) {
    super('Orders could not be loaded.');
    this.name = 'OrderServiceError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}
/** @param {unknown} value @returns {value is number} */
const integer = (value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
/** @param {unknown} value @returns {value is string} */
const text = (value) => typeof value === 'string' && value.length > 0
  && value.length <= 500 && !/\p{Cc}/u.test(value);
/** @param {unknown} value @returns {value is import('../models/order-history').Delivery} */
export function validDelivery(value) {
  if (!exact(value, ['status', 'events']) || !isDeliveryStatus(value.status)
    || !Array.isArray(value.events) || value.events.length > 32) return false;
  let last = -1;
  return value.events.every((event) => {
    if (!exact(event, ['status', 'recordedAt']) || !isDeliveryStatus(event.status)
      || !integer(event.recordedAt) || !Number.isFinite(new Date(event.recordedAt).getTime())
      || event.recordedAt < last) return false;
    last = event.recordedAt;
    return true;
  }) && (!value.events.length || value.events.at(-1).status === value.status);
}
/** @param {unknown} value @returns {value is import('../models/order-history').OrderSummary} */
export function validOrderSummary(value, includeReturns = false) {
  if (includeReturns) {
    if (!exact(value, ['orderId', 'orderReference', 'source', 'completedAt', 'itemCount',
      'lineCount', 'thumbnails', 'total', 'paymentStatus', 'deliveryStatus', 'returns'])
      || !validOrderReturnSummary(value.returns)
      || typeof value.itemCount !== 'number' || value.returns.completedQuantity + value.returns.pendingQuantity > value.itemCount
      || (value.returns.coverage === 'full' ? value.returns.completedQuantity !== value.itemCount
        : value.returns.completedQuantity >= value.itemCount)) return false;
    const { returns, ...base } = value;
    return validOrderSummary(base);
  }
  return exact(value, ['orderId', 'orderReference', 'source', 'completedAt', 'itemCount',
    'lineCount', 'thumbnails', 'total', 'paymentStatus', 'deliveryStatus'])
    && isAccountId(value.orderId)
    && value.orderReference === `ORD-${value.orderId.replaceAll('-', '').slice(0, 12).toUpperCase()}`
    && (value.source === 'local' || value.source === 'dummyjson')
    && typeof value.completedAt === 'string' && Number.isFinite(Date.parse(value.completedAt))
    && new Date(value.completedAt).toISOString() === value.completedAt
    && integer(value.itemCount) && value.itemCount > 0
    && integer(value.lineCount) && value.lineCount > 0 && value.lineCount <= 100
    && value.itemCount >= value.lineCount && Array.isArray(value.thumbnails)
    && value.thumbnails.length === Math.min(2, value.lineCount)
    && value.thumbnails.every((item) => exact(item, ['name', 'image']) && text(item.name)
      && (item.image === null || (typeof item.image === 'string' && item.image.length <= 2048
        && /^https?:\/\//.test(item.image))))
    && exact(value.total, ['currency', 'fractionDigits', 'minorUnits'])
    && ['USD', 'INR', 'EUR', 'GBP'].includes(String(value.total.currency))
    && value.total.fractionDigits === 2 && integer(value.total.minorUnits)
    && ['simulated_paid', 'due_on_delivery'].includes(String(value.paymentStatus))
    && isDeliveryStatus(value.deliveryStatus);
}
/** @param {{configuration?: import('../models/customer-http').CustomerHttpConfiguration,
 * origin?: () => string, fetchImpl?: typeof fetch}} [settings]
 * @returns {import('../models/order-history').OrderService} */
export default function createOrderService({
  configuration, origin = () => window.location.origin, fetchImpl,
} = {}) {
  const transport = createCustomerHttpService({
    configuration: () => configuration ?? resolveAccountConfig(origin()),
    origin,
    ...(fetchImpl ? { fetchImpl } : {}),
  });
  /** @param {string} path @param {import('../models/order-history').OrderRequestOptions} options */
  async function read(path, options) {
    if (!isAccountId(options.customerId) || !options.canDispatch()) {
      throw new OrderServiceError('ORDER_AUTHENTICATION_REQUIRED');
    }
    try {
      const response = await transport.request(path, 'GET', undefined, {
        ...options,
        maximumResponseBytes: orderPolicy.maximumResponseBytes,
        canUseResponse: (owner) => owner === options.customerId && options.canDispatch(),
      });
      if (!response.ok) {
        let code = 'ORDER_UNAVAILABLE';
        if (response.status === 401) code = 'INVALID_SESSION';
        else if (response.status === 404) code = 'NOT_FOUND';
        throw new OrderServiceError(code, response.status);
      }
      if (response.status !== 200 || !options.canDispatch()) throw new OrderServiceError('ORDER_RESPONSE_INVALID');
      return response.data;
    } catch (error) {
      if (!(error instanceof CustomerHttpError)) throw error;
      throw new OrderServiceError(error.code, error.httpStatus);
    }
  }
  /** @type {import('../models/order-history').OrderService} */
  const service = {
    async list(input, options) {
      const query = validateOrderQuery(input);
      const params = new URLSearchParams();
      Object.entries(query).forEach(([key, value]) => { if (value !== '') params.set(key, String(value)); });
      if (options.includeReturns) params.set('includeReturns', '1');
      const value = await read(`/v1/customer/orders?${params}`, options);
      if (!exact(value, ['orders', 'total', 'page', 'pageSize'])
        || !integer(value.total) || value.page !== query.page || value.pageSize !== query.pageSize
        || !Array.isArray(value.orders) || value.orders.length > query.pageSize
        || value.orders.length !== Math.min(
          query.pageSize,
          Math.max(0, value.total - (query.page - 1) * query.pageSize),
        )
        || !value.orders.every((order) => validOrderSummary(order, options.includeReturns))
        || new Set(value.orders.map((order) => order.orderId)).size !== value.orders.length) {
        throw new OrderServiceError('ORDER_RESPONSE_INVALID');
      }
      return freezeAccountData({
        orders: value.orders, total: value.total, page: query.page, pageSize: query.pageSize,
      });
    },
    async detail(id, options) {
      if (!isAccountId(id)) throw new OrderServiceError('INVALID_REQUEST');
      const value = await read(`/v1/customer/orders/${id}?view=history${options.includeReturns ? '&includeReturns=1' : ''}`, options);
      if (!exact(value, ['order', 'delivery', ...(options.includeReturns ? ['returns'] : [])]) || !validCustomerOrder(value.order)
        || value.order.orderId !== id || !validDelivery(value.delivery)
        || (options.includeReturns && (!validOrderReturnInfo(value.returns) || value.returns
          .eligibility.orderId !== id))) {
        throw new OrderServiceError('ORDER_RESPONSE_INVALID');
      }
      if (options.includeReturns && validOrderReturnInfo(value.returns)) {
        const info = value.returns;
        const purchased = value.order.lines.reduce((sum, line) => sum + line.quantity, 0);
        if (value.returns.completedQuantity + value.returns.pendingQuantity > purchased
          || (value.returns.coverage === 'full' ? value.returns.completedQuantity !== purchased : value.returns.completedQuantity >= purchased)
          || value.returns.eligibility.products.length !== value.order.lines.length
          || !value.order.lines.every((line, index) => {
            const product = info.eligibility.products[index];
            return product.productId === line.productId && product.variantId === (line
              .variantId ?? null) && product.purchasedQuantity === line.quantity;
          })) throw new OrderServiceError('ORDER_RESPONSE_INVALID');
        return freezeAccountData({
          order: value.order,
          delivery: value.delivery,
          returns: value.returns,
        });
      }
      return freezeAccountData({ order: value.order, delivery: value.delivery });
    },
    dispose: () => transport.dispose(),
  };
  return Object.freeze(service);
}
