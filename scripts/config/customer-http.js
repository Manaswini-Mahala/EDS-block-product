export const customerPaths = Object.freeze({
  prefix: '/v1/customer/',
  auth: '/v1/customer/auth/',
  csrf: '/v1/customer/auth/csrf',
  orders: '/v1/customer/orders',
  submissions: '/v1/customer/submissions',
  cartOrders: '/v1/customer/cart-orders',
  cartSubmissions: '/v1/customer/cart-submissions',
  upiQr: '/v1/customer/upi/qr',
  profile: '/v1/customer/profile',
  addresses: '/v1/customer/addresses',
  commerce: '/v1/customer/commerce',
});
export const CUSTOMER_ID_HEADER = 'X-EDS-Customer-Id';

export const hostedCustomerApiEnabled = false;

const local = Object.freeze({
  backendOrigin: 'http://localhost:3003',
  allowedOrigins: Object.freeze(['http://localhost:3000', 'http://localhost:4191']),
  timeoutMs: 15000,
  maximumBytes: 16384,
});

const hosted = Object.freeze({
  ...local,
  backendOrigin: 'https://skillful-dedication-production-d1764fa4.up.railway.app',
  allowedOrigins: Object.freeze([
    'https://main--eds-block-product--manaswini-mahala.aem.page',
    'https://main--eds-block-product--manaswini-mahala.aem.live',
  ]),
});

/** @param {string} origin */
export function resolveCustomerHttpConfig(origin) {
  if (local.allowedOrigins.includes(origin)) return local;
  if (hostedCustomerApiEnabled && hosted.allowedOrigins.includes(origin)) return hosted;
  return null;
}

export default local;
