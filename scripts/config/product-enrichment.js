import { deepFreeze, ProductServiceError } from '../services/product-service.js';

/** @typedef {import('../models/product').ProductEnrichmentConfiguration} Configuration */

const enrichmentUrl = new URL('../../data/product-enrichment.json', import.meta.url);
const unavailableConfiguration = deepFreeze({ local: {}, dummyjson: {} });
/** @type {Promise<Configuration> | null} */
let configurationRequest = null;
/** @type {Configuration | null} */
let cachedConfiguration = null;

export const enrichmentBaseUrl = enrichmentUrl.href;

/** @param {string} reason @returns {Configuration} */
function unavailable(reason) {
  const developerConsole = console;
  developerConsole.warn(`Product enrichment unavailable (${reason}); using API-only product data.`);
  return unavailableConfiguration;
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** @returns {Promise<Configuration>} */
async function fetchConfiguration() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    let response;
    try {
      response = await fetch(enrichmentUrl, { signal: controller.signal });
    } catch {
      return unavailable(controller.signal.aborted ? 'timeout' : 'network failure');
    }
    if (!response.ok) return unavailable(`HTTP ${response.status}`);
    if (response.bodyUsed === true || response.body?.locked === true) {
      throw new TypeError('Product enrichment response body is already consumed or locked.');
    }
    /** @type {unknown} */
    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      if (controller.signal.aborted) return unavailable('timeout');
      if (error instanceof TypeError) return unavailable('network failure');
      if (!(error instanceof SyntaxError)) throw error;
      throw new ProductServiceError('INVALID_JSON', 'Product enrichment is not valid JSON.');
    }
    if (!isRecord(payload) || Object.keys(payload).length !== 2
      || !isRecord(payload.local) || !isRecord(payload.dummyjson)
      || Object.keys(payload.local).length !== 0
      || Object.keys(payload.dummyjson).some((id) => !id.trim() || id !== id.trim())) {
      throw new ProductServiceError('INVALID_DATA', 'Product enrichment has an invalid source envelope.');
    }
    return deepFreeze(/** @type {Configuration} */ (payload));
  } finally {
    clearTimeout(timeout);
  }
}

/** @param {Configuration} configuration */
export function invalidateProductEnrichment(configuration) {
  if (cachedConfiguration === configuration) {
    configurationRequest = null;
    cachedConfiguration = null;
  }
}

/** @returns {Promise<Configuration>} */
export default function loadProductEnrichment() {
  if (!configurationRequest) {
    configurationRequest = fetchConfiguration().then((configuration) => {
      cachedConfiguration = configuration;
      return configuration;
    }).catch((error) => {
      configurationRequest = null;
      throw error;
    });
  }
  return configurationRequest;
}
