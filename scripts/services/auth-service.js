import { authErrorCodes, resolveAuthConfig } from '../config/auth.js';
import { isRecord } from '../forms/validation.js';
import createCustomerHttpService, { CustomerHttpError } from './customer-http-service.js';
import { customerPaths } from '../config/customer-http.js';

export class AuthServiceError extends Error {
  /** @param {string} code @param {number} [httpStatus] @param {boolean} [uncertain]
   * @param {number} [retryAfter] */
  constructor(code, httpStatus = 0, uncertain = false, retryAfter = 0) {
    super('Authentication request could not be completed.');
    this.name = 'AuthServiceError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.uncertain = uncertain;
    this.retryAfter = retryAfter;
  }
}

/** @param {unknown} value @param {readonly string[]} keys
 * @returns {value is Record<string, unknown>} */
function exact(value, keys) {
  return isRecord(value) && Reflect.ownKeys(value).length === keys.length
    && keys.every((key) => Object.hasOwn(value, key));
}

/** @param {unknown} value @returns {value is number} */
const timestamp = (value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** @param {unknown} value @returns {value is import('../models/auth').AuthSessionResponse} */
export function isAuthSessionResponse(value) {
  if (!exact(value, ['authenticated', 'customer', 'session']) || value.authenticated !== true
    || !exact(value.customer, ['customerId', 'fullName', 'email', 'createdAt'])
    || !exact(value.session, ['rememberMe', 'createdAt', 'lastSeenAt', 'idleExpiresAt', 'absoluteExpiresAt'])) return false;
  const { customer, session } = value;
  return typeof customer.customerId === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(customer.customerId)
    && typeof customer.fullName === 'string' && customer.fullName.length > 0 && customer.fullName.length <= 400
    && typeof customer.email === 'string' && customer.email.length <= 254
    && customer.email === customer.email.trim().toLowerCase() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)
    && timestamp(customer.createdAt) && typeof session.rememberMe === 'boolean'
    && timestamp(session.createdAt) && timestamp(session.lastSeenAt)
    && timestamp(session.idleExpiresAt) && timestamp(session.absoluteExpiresAt)
    && session.lastSeenAt >= session.createdAt && session.idleExpiresAt > session.lastSeenAt
    && session.absoluteExpiresAt >= session.idleExpiresAt;
}

/** @param {import('../models/auth').AuthSessionResponse} value */
export function freezeAuthSession(value) {
  return Object.freeze({
    authenticated: /** @type {const} */ (true),
    customer: Object.freeze({ ...value.customer }),
    session: Object.freeze({ ...value.session }),
  });
}

/** @param {{fetchImpl?: typeof fetch, configuration?: import('../models/auth').AuthConfiguration,
 * origin?: () => string}} [settings] @returns {import('../models/auth').AuthService} */
export default function createAuthService({
  fetchImpl = (...args) => fetch(...args), configuration, origin = () => window.location.origin,
} = {}) {
  const transport = createCustomerHttpService({
    fetchImpl,
    origin,
    configuration: () => configuration ?? resolveAuthConfig(origin()),
  });

  /** @param {string} path @param {'GET'|'POST'|'DELETE'} method @param {unknown} body
   * @param {import('../models/auth').AuthRequestOptions} options */
  async function request(path, method, body, options) {
    try {
      if (configuration && configuration.prefix !== customerPaths.auth) {
        throw new AuthServiceError('AUTH_CONFIGURATION_INVALID');
      }
      const response = await transport.request(customerPaths.auth + path, method, body, options);
      if (!response.ok) {
        if (!exact(response.data, ['code']) || typeof response.data.code !== 'string'
          || !authErrorCodes.includes(response.data.code)) {
          throw new AuthServiceError('AUTH_RESPONSE_INVALID', response.status, response.dispatchedMutation);
        }
        throw new AuthServiceError(
          response.data.code,
          response.status,
          response.dispatchedMutation && response.status >= 500,
          response.retryAfter,
        );
      }
      return response.status === 204 ? undefined : response;
    } catch (error) {
      if (!(error instanceof CustomerHttpError)) throw error;
      const code = error.code === 'CUSTOMER_DISABLED' ? 'AUTHENTICATION_DISABLED'
        : error.code.replace('CUSTOMER_', 'AUTH_');
      throw new AuthServiceError(code, error.httpStatus, error.uncertain);
    }
  }

  /** @param {unknown} input @param {readonly string[]} keys
   * @param {readonly string[]} [optional] */
  function inputShape(input, keys, optional = []) {
    if (!isRecord(input) || Reflect.ownKeys(input).some((key) => (
      typeof key !== 'string' || ![...keys, ...optional].includes(key)
    )) || keys.some((key) => typeof input[key] !== 'string')
      || (Object.hasOwn(input, 'rememberMe') && typeof input.rememberMe !== 'boolean')) {
      throw new AuthServiceError('INVALID_REQUEST');
    }
  }

  /** @param {string} path @param {'GET'|'POST'} method @param {unknown} body
   * @param {import('../models/auth').AuthRequestOptions} options */
  async function sessionRequest(path, method, body, options) {
    const response = await request(path, method, body, options);
    if (response?.status !== 200 || !isAuthSessionResponse(response.data)) {
      throw new AuthServiceError('AUTH_RESPONSE_INVALID', response?.status, method === 'POST');
    }
    return freezeAuthSession(response.data);
  }

  /** @param {string} path @param {unknown} body
   * @param {import('../models/auth').AuthRequestOptions} options @param {'accepted'|'reset'} key */
  async function acknowledgement(path, body, options, key) {
    const response = await request(path, 'POST', body, options);
    if (response?.status !== (key === 'accepted' ? 202 : 200)
      || !exact(response.data, [key]) || response.data[key] !== true) {
      throw new AuthServiceError('AUTH_RESPONSE_INVALID', response?.status, true);
    }
  }

  /** @type {import('../models/auth').AuthService} */
  const service = {
    async register(input, options = {}) {
      inputShape(input, ['fullName', 'email', 'password', 'confirmPassword']);
      await acknowledgement('register', input, options, 'accepted');
      return Object.freeze({ accepted: /** @type {const} */ (true) });
    },
    async login(input, options = {}) {
      inputShape(input, ['email', 'password'], ['rememberMe']);
      return sessionRequest('login', 'POST', input, options);
    },
    restoreSession(options = {}) { return sessionRequest('session', 'GET', undefined, options); },
    rotateSession(options = {}) { return sessionRequest('session/rotate', 'POST', {}, options); },
    async logout(options = {}) {
      const response = await request('session', 'DELETE', undefined, options);
      if (response !== undefined) throw new AuthServiceError('AUTH_RESPONSE_INVALID', response.status, true);
    },
    async requestPasswordReset(input, options = {}) {
      inputShape(input, ['email']);
      await acknowledgement('forgot-password', input, options, 'accepted');
      return Object.freeze({ accepted: /** @type {const} */ (true) });
    },
    async resetPassword(input, options = {}) {
      inputShape(input, ['token', 'newPassword', 'confirmPassword']);
      await acknowledgement('reset-password', input, options, 'reset');
      return Object.freeze({ reset: /** @type {const} */ (true) });
    },
    dispose: transport.dispose,
  };
  return Object.freeze(service);
}
