import { shippingMethods } from '../config/checkout.js';

const validSource = (source) => source === 'local' || source === 'dummyjson';
const keyFor = (source) => `product-discovery.checkout-preferences.v1.${source}`;

function validate(value, source) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const fields = ['version', 'source', 'shippingMethodId', 'couponCode'];
  if (Reflect.ownKeys(value).length !== fields.length
    || !fields.every((field) => Object.hasOwn(value, field))) return null;
  if (value.version !== 1 || value.source !== source
    || !shippingMethods.some((method) => method.id === value.shippingMethodId)
    || (value.couponCode !== null && (typeof value.couponCode !== 'string'
      || !/^[A-Z0-9_-]{1,64}$/.test(value.couponCode)))) return null;
  return Object.freeze({ ...value });
}

export default function createCheckoutPersistenceService({
  getStorage = () => window.localStorage,
} = {}) {
  function read(source) {
    const failure = (status) => Object.freeze({ status, data: null });
    if (!validSource(source)) return failure('invalid-data');
    let storage;
    try { storage = getStorage(); } catch { return failure('storage-unavailable'); }
    if (!storage) return failure('storage-unavailable');
    let raw;
    try { raw = storage.getItem(keyFor(source)); } catch { return failure('storage-error'); }
    if (raw === null) return failure('empty');
    try {
      if (typeof raw !== 'string') return failure('invalid-data');
      const data = validate(JSON.parse(raw), source);
      return data ? Object.freeze({ status: 'success', data }) : failure('invalid-data');
    } catch { return failure('invalid-data'); }
  }
  function write(source, value) {
    let data;
    try { data = validSource(source) ? validate(value, source) : null; } catch {
      return Object.freeze({ status: 'invalid-data' });
    }
    if (!data) return Object.freeze({ status: 'invalid-data' });
    let storage;
    try { storage = getStorage(); } catch { return Object.freeze({ status: 'storage-unavailable' }); }
    if (!storage) return Object.freeze({ status: 'storage-unavailable' });
    try {
      storage.setItem(keyFor(source), JSON.stringify(data));
      return Object.freeze({ status: 'success' });
    } catch { return Object.freeze({ status: 'storage-error' }); }
  }
  return { read, write };
}
