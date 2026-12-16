const local = Object.freeze({
  mode: 'mock',
  backendOrigin: 'http://localhost:3002',
  allowedOrigins: Object.freeze(['http://localhost:3000', 'http://localhost:4191']),
  timeoutMs: 45000,
  maximumBytes: 1048576,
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
export function resolvePaymentConfig(origin) {
  if (local.allowedOrigins.includes(origin)) return local;
  if (hosted.allowedOrigins.includes(origin)) return hosted;
  return null;
}

export default local;
