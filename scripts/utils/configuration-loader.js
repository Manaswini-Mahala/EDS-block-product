const MAX_CONFIGURATION_DOCUMENT_BYTES = 262144;

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

/** @param {string} reference @param {string | URL} base */
export function resolveConfigurationUrl(reference, base) {
  const origin = new URL(base);
  if (typeof reference !== 'string' || reference !== reference.trim()
    || !reference || reference.includes('\\') || reference.startsWith('//')
    || /%(2f|5c)/i.test(reference)) throw new TypeError('Unsafe configuration reference.');
  const url = new URL(reference, origin);
  if (!['http:', 'https:'].includes(origin.protocol) || url.origin !== origin.origin
    || url.username || url.password || url.search || url.hash || !url.pathname.endsWith('.json')) {
    throw new TypeError('Configuration must be same-origin JSON without credentials, query or fragment.');
  }
  return url.href;
}

/** @param {unknown} input @param {readonly string[]} allowed
 * @param {readonly string[]} required @param {number} maximum */
export function sheetRows(input, allowed, required, maximum) {
  if (!isRecord(input)) throw new TypeError('Invalid sheet envelope.');
  if (input[':type'] !== 'sheet' || !Array.isArray(input.data)
    || !Number.isSafeInteger(input.total) || !Number.isSafeInteger(input.limit)
    || input.offset !== 0 || input.total !== input.data.length
    || Number(input.total) > maximum || Number(input.limit) < Number(input.total)
    || Reflect.ownKeys(input).some((key) => ![':type', 'columns', 'data', 'total', 'offset', 'limit'].includes(String(key)))) {
    throw new TypeError('Invalid, incomplete or unsupported single-sheet envelope.');
  }
  const columns = Object.hasOwn(input, 'columns') ? input.columns
    : [...new Set(input.data.flatMap((row) => (isRecord(row) ? Object.keys(row) : [])))];
  if (!Array.isArray(columns) || new Set(columns).size !== columns.length
    || columns.some((column) => typeof column !== 'string' || !allowed.includes(column))
    || !required.every((column) => columns.includes(column))) {
    throw new TypeError('Invalid or missing sheet columns.');
  }
  return Array.from(input.data, (row) => {
    if (!isRecord(row) || Reflect.ownKeys(row).some((key) => !columns.includes(key))
      || !required.every((column) => Object.hasOwn(row, column))) {
      throw new TypeError('Invalid sheet row.');
    }
    return row;
  });
}

/** @param {{fetchImpl?: typeof fetch, timeoutMs?: number}} [settings] */
export function createConfigurationReader({
  fetchImpl = (...args) => fetch(...args), timeoutMs = 10000,
} = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) {
    throw new TypeError('Invalid configuration request timeout.');
  }
  /** @type {Map<string, Promise<unknown>>} */
  const pending = new Map();
  /** @param {string} url */
  async function read(url) {
    const controller = new AbortController();
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const deadline = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('Configuration request timed out.'));
      }, timeoutMs);
    });
    try {
      return await Promise.race([deadline, (async () => {
        const response = await fetchImpl(url, {
          signal: controller.signal, credentials: 'same-origin', redirect: 'error',
        });
        if (!response.ok || (response.url && resolveConfigurationUrl(response.url, url) !== url)) {
          throw new Error('Configuration is unavailable.');
        }
        if (Number(response.headers.get('content-length')) > MAX_CONFIGURATION_DOCUMENT_BYTES) throw new TypeError('Configuration is too large.');
        const body = await response.text();
        if (new TextEncoder().encode(body).byteLength > MAX_CONFIGURATION_DOCUMENT_BYTES) {
          throw new TypeError('Configuration is too large.');
        }
        return JSON.parse(body);
      })()]);
    } finally { clearTimeout(timer); }
  }
  /** @param {string} reference @param {string | URL} base */
  return function fetchDocument(reference, base) {
    const url = resolveConfigurationUrl(reference, base);
    let request = pending.get(url);
    if (!request) {
      request = Promise.resolve().then(() => read(url)).finally(() => { pending.delete(url); });
      pending.set(url, request);
    }
    return request;
  };
}
