import { customerPaths, CUSTOMER_ID_HEADER } from '../config/customer-http.js';
import { isRecord } from '../forms/validation.js';
import { isOrderRequestPath } from '../config/orders.js';
import { isReturnRequestPath } from '../config/returns.js';

export class CustomerHttpError extends Error {
  /** @param {string} code @param {number} [httpStatus] @param {boolean} [uncertain] */
  constructor(code, httpStatus = 0, uncertain = false) {
    super('Customer request could not be completed.');
    this.name = 'CustomerHttpError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.uncertain = uncertain;
  }
}

/** @param {{fetchImpl?: typeof fetch,
 * configuration: () => import('../models/customer-http').CustomerHttpConfiguration | null,
 * origin?: () => string}} settings
 * @returns {import('../models/customer-http').CustomerHttpService} */
export default function createCustomerHttpService({
  fetchImpl = (...args) => fetch(...args), configuration, origin = () => window.location.origin,
}) {
  /** @type {Set<AbortController>} */
  const controllers = new Set();
  let disposed = false;

  /** @param {import('../models/customer-http').CustomerHttpOptions} options
   * @param {number} [status] @param {boolean} [uncertain] */
  function assertCurrent(options, status = 0, uncertain = false) {
    if (disposed || options.signal?.aborted) {
      throw new CustomerHttpError('CUSTOMER_CANCELLED', status, uncertain);
    }
    if (options.canDispatch && !options.canDispatch()) {
      throw new CustomerHttpError('CUSTOMER_SUPERSEDED', status, uncertain);
    }
  }

  /** @param {string} path @param {import('../models/customer-http').CustomerHttpMethod} method
   * @param {unknown} body
   * @param {import('../models/customer-http').CustomerHttpOptions} options
   * @param {string} [csrf] @param {string} [submissionId] @param {string} [preparedBody]
   * @returns {Promise<import('../models/customer-http').CustomerHttpResponse>} */
  async function send(path, method, body, options, csrf, submissionId, preparedBody) {
    const selected = configuration();
    if (disposed || !selected || !selected.allowedOrigins.includes(origin())) {
      throw new CustomerHttpError('CUSTOMER_DISABLED');
    }
    let backend;
    try { backend = new URL(selected.backendOrigin); } catch {
      throw new CustomerHttpError('CUSTOMER_CONFIGURATION_INVALID');
    }
    if (backend.origin !== selected.backendOrigin || backend.username || backend.password
      || !['http:', 'https:'].includes(backend.protocol)
      || (backend.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(backend.hostname))
      || !Number.isSafeInteger(selected.timeoutMs) || selected.timeoutMs < 1
      || !Number.isSafeInteger(selected.maximumBytes) || selected.maximumBytes < 1
      || (!/^\/v1\/customer\/[A-Za-z0-9/-]+(?:\?source=(?:local|dummyjson))?$/.test(path)
        && !isOrderRequestPath(path) && !isReturnRequestPath(path))
      || path.includes('//') || new URL(path, backend).pathname !== path.split('?')[0]) {
      throw new CustomerHttpError('CUSTOMER_CONFIGURATION_INVALID');
    }
    if (options.signal?.aborted) throw new CustomerHttpError('CUSTOMER_CANCELLED');
    if (options.canDispatch && !options.canDispatch()) throw new CustomerHttpError('CUSTOMER_SUPERSEDED');
    const maximumBytes = options.maximumResponseBytes ?? selected.maximumBytes;
    if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1
      || (options.ifMatch !== undefined && (typeof options.ifMatch !== 'string'
        || options.ifMatch.length > 256 || options.ifMatch.split('').some((character) => (
        character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
      ))))) {
      throw new CustomerHttpError('CUSTOMER_CONFIGURATION_INVALID');
    }
    const mutation = method !== 'GET';
    const controller = new AbortController();
    controllers.add(controller);
    let dispatched = false;
    let timedOut = false;
    let completed = false;
    const abort = () => controller.abort();
    options.signal?.addEventListener('abort', abort, { once: true });
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    /** @type {Promise<never>} */
    const deadline = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        abort();
        reject(new CustomerHttpError('CUSTOMER_TIMEOUT', 0, mutation && dispatched));
      }, selected.timeoutMs);
      controller.signal.addEventListener('abort', () => {
        if (!timedOut) reject(new CustomerHttpError('CUSTOMER_CANCELLED', 0, mutation && dispatched));
      }, { once: true });
    });
    try {
      const result = await Promise.race([deadline, (async () => {
        if (controller.signal.aborted) throw new CustomerHttpError('CUSTOMER_CANCELLED');
        if (options.canDispatch && !options.canDispatch()) throw new CustomerHttpError('CUSTOMER_SUPERSEDED');
        const url = selected.backendOrigin + path;
        const serialized = preparedBody ?? (body === undefined ? undefined : JSON.stringify(body));
        if (mutation && options.onDispatch && !options.onDispatch()) {
          throw new CustomerHttpError('CUSTOMER_SUPERSEDED');
        }
        if (options.canDispatch && !options.canDispatch()) throw new CustomerHttpError('CUSTOMER_SUPERSEDED');
        dispatched = true;
        const response = await fetchImpl(url, {
          method,
          credentials: 'include',
          redirect: 'error',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          signal: controller.signal,
          headers: {
            'X-EDS-Customer': '1',
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
            ...(csrf === undefined ? {} : { 'X-EDS-CSRF': csrf }),
            ...(submissionId === undefined ? {} : { 'Idempotency-Key': submissionId }),
            ...(options.ifMatch === undefined ? {} : { 'If-Match': options.ifMatch }),
          },
          ...(serialized === undefined ? {} : { body: serialized }),
        });
        const invalid = () => new CustomerHttpError('CUSTOMER_RESPONSE_INVALID', response.status, mutation);
        assertCurrent(options, response.status, mutation && dispatched);
        const metadata = {
          etag: response.headers.get('etag'),
          ownerCustomerId: response.headers.get(CUSTOMER_ID_HEADER),
        };
        if (response.redirected || (response.url && response.url !== url)) throw invalid();
        if (response.ok && options.canUseResponse
          && !options.canUseResponse(response.headers.get(CUSTOMER_ID_HEADER))) {
          throw new CustomerHttpError('CUSTOMER_SUPERSEDED', response.status, mutation && dispatched);
        }
        if (response.status === 204 && method === 'DELETE') {
          return {
            status: 204,
            ok: true,
            data: undefined,
            retryAfter: 0,
            dispatchedMutation: mutation,
            ...metadata,
          };
        }
        if (response.headers.get('content-type')?.split(';')[0].trim() !== 'application/json'
          || Number(response.headers.get('content-length') ?? 0) > maximumBytes
          || !response.body) throw invalid();
        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8', { fatal: true });
        let text = '';
        let bytes = 0;
        try {
          let chunk = await reader.read();
          while (!chunk.done) {
            assertCurrent(options, response.status, mutation && dispatched);
            bytes += chunk.value.byteLength;
            if (bytes > maximumBytes) throw invalid();
            try {
              text += decoder.decode(chunk.value, { stream: true });
            } catch { throw invalid(); }
            // eslint-disable-next-line no-await-in-loop
            chunk = await reader.read();
          }
          try { text += decoder.decode(); } catch { throw invalid(); }
        } finally { await reader.cancel(); }
        /** @type {unknown} */
        let data;
        try { data = JSON.parse(text); } catch { throw invalid(); }
        assertCurrent(options, response.status, mutation && dispatched);
        if (!response.ok && options.requiresOwnerOnError?.(response.status, data)) {
          if (!options.canUseResponse || !options.canUseResponse(metadata.ownerCustomerId)) {
            throw new CustomerHttpError('CUSTOMER_SUPERSEDED', response.status, mutation && dispatched);
          }
        }
        if (response.ok && options.canUseResponse
          && !options.canUseResponse(metadata.ownerCustomerId)) {
          throw new CustomerHttpError('CUSTOMER_SUPERSEDED', response.status, mutation && dispatched);
        }
        const retry = response.headers.get('retry-after') ?? '';
        const retryAfter = /^[0-9]{1,4}$/.test(retry) ? Math.min(Number(retry), 3600) : 0;
        return {
          status: response.status,
          ok: response.ok,
          data,
          retryAfter,
          dispatchedMutation: mutation,
          ...metadata,
        };
      })()]);
      completed = true;
      return result;
    } catch (error) {
      if (error instanceof CustomerHttpError) throw error;
      throw new CustomerHttpError('CUSTOMER_NETWORK_ERROR', 0, mutation && dispatched);
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      controllers.delete(controller);
      if (!completed) controller.abort();
    }
  }

  /** @type {import('../models/customer-http').CustomerHttpService} */
  const service = {
    async request(path, method, body, options, submissionId) {
      const requestOptions = options === undefined ? {} : options;
      let preparedBody;
      if (requestOptions.maximumRequestBytes !== undefined) {
        assertCurrent(requestOptions);
        const maximum = requestOptions.maximumRequestBytes;
        if (!Number.isSafeInteger(maximum) || maximum < 1) {
          throw new CustomerHttpError('CUSTOMER_CONFIGURATION_INVALID');
        }
        try { preparedBody = body === undefined ? undefined : JSON.stringify(body); } catch {
          throw new CustomerHttpError('CUSTOMER_REQUEST_INVALID');
        }
        if (body !== undefined && preparedBody === undefined) throw new CustomerHttpError('CUSTOMER_REQUEST_INVALID');
        if (new TextEncoder().encode(preparedBody ?? '').length > maximum) {
          throw new CustomerHttpError('CUSTOMER_REQUEST_TOO_LARGE');
        }
      }
      let csrf;
      if (method !== 'GET') {
        const challengeOptions = {
          ...(requestOptions.signal === undefined ? {} : { signal: requestOptions.signal }),
          ...(requestOptions.canDispatch === undefined
            ? {} : { canDispatch: requestOptions.canDispatch }),
          ...(requestOptions.onDispatch === undefined
            ? {} : { onDispatch: requestOptions.onDispatch }),
          ...(requestOptions.canUseResponse === undefined
            ? {} : { canUseResponse: requestOptions.canUseResponse }),
        };
        const challenge = await send(customerPaths.csrf, 'GET', undefined, challengeOptions);
        const { data } = challenge;
        if (!challenge.ok) return challenge;
        if (challenge.status !== 200 || !isRecord(data) || Reflect.ownKeys(data).length !== 2
          || typeof data.csrfToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(data.csrfToken)
          || typeof data.expiresAt !== 'number' || !Number.isSafeInteger(data.expiresAt)
          || data.expiresAt < 0) throw new CustomerHttpError('CUSTOMER_RESPONSE_INVALID');
        csrf = data.csrfToken;
      }
      return send(path, method, body, requestOptions, csrf, submissionId, preparedBody);
    },
    dispose() { disposed = true; controllers.forEach((controller) => controller.abort()); },
  };
  return Object.freeze(service);
}
