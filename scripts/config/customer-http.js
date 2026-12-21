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

export default Object.freeze({
  backendOrigin: 'http://localhost:3003',
  allowedOrigins: Object.freeze(['http://localhost:3000', 'http://localhost:4191']),
  timeoutMs: 15000,
  maximumBytes: 16384,
});
