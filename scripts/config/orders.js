export const deliveryStatuses = Object.freeze([
  /** @type {const} */ ('confirmed'), /** @type {const} */ ('processing'),
  /** @type {const} */ ('out_for_delivery'), /** @type {const} */ ('delivered'),
  /** @type {const} */ ('cancelled'), /** @type {const} */ ('returned'),
]);
/** @param {unknown} value @returns {value is import('../models/order-history').DeliveryStatus} */
export function isDeliveryStatus(value) {
  return deliveryStatuses.some((status) => status === value);
}
export const orderPolicy = Object.freeze({
  maximumPageSize: 20, maximumPage: 100000, maximumResponseBytes: 262144, searchDelayMs: 250,
});
export const orderLabels = Object.freeze({
  heading: 'Order History',
  description: 'View and manage your orders.',
  search: 'Search by order reference or product name',
  searchPlaceholder: 'Search orders',
  status: 'Delivery status',
  all: 'All Orders',
  from: 'From date',
  to: 'To date',
  dateRange: 'Date range',
  dateTimezone: 'From and To dates use UTC calendar days.',
  sort: 'Sort by',
  recent: 'Most Recent',
  oldest: 'Oldest First',
  count: '{count} Orders Found',
  loading: 'Loading orders...',
  empty: 'You have no orders yet.',
  noResults: 'No orders match your search or filters.',
  error: 'Orders could not be loaded. Please retry.',
  retry: 'Retry',
  previous: 'Previous',
  next: 'Next',
  page: 'Page {page} of {pages}',
  details: 'Order Details',
  close: 'Close details',
  back: 'Back to Orders',
  tracking: 'Order Tracking',
  items: 'Order Items',
  delivery: 'Delivery Information',
  payment: 'Payment Information',
  total: 'Order Total',
  buy: 'Buy Again',
  buySuccess: '{count} item(s) added to Cart at current prices.',
  buyUnavailable: 'Unavailable items were not added: ',
  buyStopped: 'Further additions stopped. Review Cart and recovery before retrying.',
  buyRefresh: 'Some additions were confirmed, but Cart refresh failed. Recover Cart before another action.',
  buyError: 'Items could not be added. Check the current catalogue, Cart and recovery state.',
  due: 'Due on Delivery',
  paid: 'Simulated Paid',
  paidBadge: 'Paid',
  card: 'Card (simulated)',
  upi: 'UPI (simulated)',
  cod: 'Cash on Delivery',
  confirmed: 'Confirmed',
  processing: 'Processing',
  out_for_delivery: 'Out for Delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  returned: 'Returned',
  configuration: 'Order block configuration is invalid.',
  signedOut: 'Sign in to view your orders.',
  invalidDates: 'Choose a valid date range.',
  pagination: 'Order pagination',
});
/** @param {HTMLElement} block */
export function readOrderSettings(block) {
  /** @type {{-readonly [Key in keyof typeof orderLabels]: string}} */
  const labels = { ...orderLabels };
  /** @type {Readonly<Record<string, keyof typeof orderLabels>>} */
  const settings = {
    heading: 'heading',
    description: 'description',
    'search label': 'search',
    'status label': 'status',
    'sort label': 'sort',
    'buy again label': 'buy',
    'back label': 'back',
    'details heading': 'details',
  };
  const seen = new Set();
  Array.from(block.children).forEach((row) => {
    const cells = Array.from(row.children);
    const key = cells[0]?.textContent?.trim().toLowerCase() ?? '';
    const value = cells[1]?.textContent?.trim() ?? '';
    if (cells.length !== 2 || seen.has(key) || !Object.hasOwn(settings, key)
      || !value || value.length > 200) throw new TypeError(orderLabels.configuration);
    seen.add(key); labels[settings[key]] = value;
  });
  return labels;
}
/** @param {unknown} value */
function date(value) {
  return typeof value === 'string' && (value === '' || (/^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value));
}
/** @param {Partial<import('../models/order-history').OrderQuery>} [input]
 * @returns {import('../models/order-history').OrderQuery} */
export function validateOrderQuery(input = {}) {
  const keys = ['search', 'status', 'from', 'to', 'sort', 'page', 'pageSize'];
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Reflect.ownKeys(input).some((key) => typeof key !== 'string' || !keys.includes(key))) {
    throw new TypeError('Invalid order query.');
  }
  const {
    search = '', status = 'all', from = '', to = '', sort = 'recent', page = 1, pageSize = 10,
  } = input;
  if (typeof search !== 'string' || search.length > 100 || /\p{Cc}/u.test(search)
    || !['all', ...deliveryStatuses].some((value) => value === status)
    || !date(from) || !date(to) || (from && to && from > to)
    || !['recent', 'oldest'].includes(sort) || !Number.isSafeInteger(page) || page < 1
    || page > orderPolicy.maximumPage || !Number.isSafeInteger(pageSize) || pageSize < 1
    || pageSize > orderPolicy.maximumPageSize) throw new TypeError('Invalid order query.');
  return Object.freeze({
    search, status, from, to, sort, page, pageSize,
  });
}
/** @param {URLSearchParams} params @returns {import('../models/order-history').OrderQuery} */
export function parseOrderQuery(params) {
  /** @type {Partial<{-readonly [Key in keyof import('../models/order-history').OrderQuery]:
   * import('../models/order-history').OrderQuery[Key]}>} */
  const values = {};
  const seen = new Set();
  params.forEach((value, key) => {
    if (seen.has(key)) throw new TypeError('Duplicate order query.');
    seen.add(key);
    if (key === 'page' || key === 'pageSize') {
      if (!/^[1-9][0-9]{0,5}$/.test(value)) throw new TypeError('Invalid pagination.');
      values[key] = Number(value);
    } else if (key === 'search' || key === 'from' || key === 'to') values[key] = value;
    else if (key === 'status' && ['all', ...deliveryStatuses].some((status) => status === value)) {
      values.status = /** @type {import('../models/order-history').OrderQuery['status']} */ (value);
    } else if (key === 'sort' && (value === 'recent' || value === 'oldest')) values.sort = value;
    else throw new TypeError('Invalid order query.');
  });
  return validateOrderQuery(values);
}
/** Only order read routes may use these additional query parameters. @param {string} path */
export function isOrderRequestPath(path) {
  if (path.length > 2048) return false;
  if (/^\/v1\/customer\/orders\/[0-9a-f-]{36}\?view=history(?:&includeReturns=1)?$/.test(path)) return true;
  if (!path.startsWith('/v1/customer/orders?')) return false;
  try {
    const params = new URL(path, 'https://example.test').searchParams;
    if (params.has('includeReturns') && (params.getAll('includeReturns').length !== 1 || params.get('includeReturns') !== '1')) return false;
    params.delete('includeReturns');
    parseOrderQuery(params); return true;
  } catch { return false; }
}
